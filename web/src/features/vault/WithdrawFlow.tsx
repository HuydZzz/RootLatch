"use client";

import { type Call, type CommitRecord, Journal, type Kit, isAddress, isLeafUsed, lookup } from "@rootlatch/sdk";
import { useEffect, useId, useRef, useState } from "react";
import { Button, ButtonLink, TextLink } from "@/components/Button";
import { DoneCard } from "@/components/DoneCard";
import fieldStyles from "@/components/Field.module.css";
import { FundsNote } from "@/components/FundsNote";
import { InlineError } from "@/components/InlineError";
import { Page } from "@/components/Page";
import { Summary } from "@/components/Summary";
import { TxStatus } from "@/components/TxStatus";
import { type Estimate, type GasPrice, gasPrice, withdrawAtOnceEstimate, withdrawEstimate } from "@/lib/fees";
import { formatGnot, formatGnotExact, parseGnot, shortAddress } from "@/lib/format";
import { network, transactionUrl, vaultPageUrl } from "@/lib/network";
import { useTransaction } from "@/lib/transaction";
import * as first from "@/lib/vault";
import * as second from "@/lib/vault2";
import { useWallet } from "@/lib/wallet";
import { AccountStep } from "../shared/AccountStep";
import styles from "../shared/steps.module.css";
import { WordsStep } from "../shared/WordsStep";
import vaultStyles from "./vault.module.css";

const STEPS = ["Account", "Amount", "Words", "Send"] as const;

const ADDRESS_LENGTH = 40;

/** What a vault holds for an account, as the flow needs it. */
interface Held {
  /** In ugnot. */
  balance: number;
  /** The nonce the next approval must carry. */
  nonce: number;
  /** A withdrawal the account's own key asked for waits. */
  waiting: boolean;
  /** The account's own key can still ask for withdrawals here. */
  askable: boolean;
}

/** What to withdraw, and where to. */
interface Order {
  /** In ugnot. */
  amount: number;
  to: string;
  /** A withdrawal waited when the amount was chosen: this one calls it off. */
  callsOff: boolean;
  /** GNOT stays behind, and the account's own key can still ask for it. */
  restAskable: boolean;
}

interface Approval {
  record: CommitRecord;
  kit: Kit;
  journal: Journal;
  amount: number;
  to: string;
  nonce: number;
  validUntil: number;
}

/** What differs between the two vaults. */
interface Version {
  pkgPath: string;
  title: string;
  read(account: string): Promise<Held>;
  prepare(approval: Approval): { call: Call; leaf: number; landed: boolean };
  estimate(price: GasPrice): Estimate;
}

const VERSIONS = {
  // The vault with a waiting period: the one the app deposits into.
  second: {
    pkgPath: network.vault2,
    title: "Withdraw with your 24 words",
    async read(account) {
      const holding = await second.readHolding(account);
      return holding === null
        ? { balance: 0, nonce: 0, waiting: false, askable: false }
        : { balance: holding.balance, nonce: holding.nonce, waiting: holding.pending !== null, askable: !holding.stopped };
    },
    prepare: second.prepareWithdraw,
    estimate: withdrawAtOnceEstimate,
  },
  // The first vault, which only gives back what is left in it.
  first: {
    pkgPath: network.vault,
    title: "Withdraw from the first vault",
    async read(account) {
      return { ...(await first.readHolding(account)), waiting: false, askable: false };
    },
    prepare: first.prepareWithdraw,
    estimate: withdrawEstimate,
  },
} satisfies Record<string, Version>;

const nowSeconds = () => Math.floor(Date.now() / 1000);

export function WithdrawFlow({ vault = "second" }: { vault?: keyof typeof VERSIONS }) {
  const version: Version = VERSIONS[vault];
  const wallet = useWallet();
  const connected = wallet.status === "connected" && wallet.account !== null ? wallet.account.address : "";
  const [step, setStep] = useState(0);
  const [record, setRecord] = useState<CommitRecord | null>(null);
  const [order, setOrder] = useState<Order | null>(null);
  const [kit, setKit] = useState<Kit | null>(null);

  const restart = () => {
    setStep(0);
    setRecord(null);
    setOrder(null);
    setKit(null);
  };

  if (version.pkgPath === "") {
    return (
      <Page title={version.title}>
        <InlineError>There is no vault on this network.</InlineError>
      </Page>
    );
  }

  const titles = [version.title, "Choose the amount", "Enter the 24 words", "Send", "Withdrawn"];

  return (
    <Page title={titles[step] ?? version.title} steps={{ labels: STEPS, current: step }} sends>
      {step === 0 && (
        <AccountStep
          initialAddress={connected}
          minKeys={2}
          tooFewKeys="Only the key kept for renewing is left. Renew the keys first."
          onContinue={(found) => {
            setRecord(found);
            setStep(1);
          }}
        />
      )}
      {step === 1 && record !== null && (
        <AmountStep
          version={version}
          account={record.account}
          onContinue={(next) => {
            setOrder(next);
            setStep(2);
          }}
        />
      )}
      {step === 2 && record !== null && (
        <WordsStep
          record={record}
          onContinue={(secret) => {
            setKit(secret.kit);
            setStep(3);
          }}
        />
      )}
      {(step === 3 || step === 4) && record !== null && order !== null && kit !== null && (
        <SendStep
          version={version}
          record={record}
          kit={kit}
          order={order}
          done={step === 4}
          onDone={() => setStep(4)}
          onRestart={restart}
        />
      )}
    </Page>
  );
}

function AmountStep({
  version,
  account,
  onContinue,
}: {
  version: Version;
  account: string;
  onContinue(order: Order): void;
}) {
  const amountId = useId();
  const toId = useId();
  const [held, setHeld] = useState<Held | null>(null);
  const [unreadable, setUnreadable] = useState<string | null>(null);
  const [amountText, setAmountText] = useState("");
  // Not the connected account: when its key may have leaked, the GNOT must go somewhere else.
  const [to, setTo] = useState("");
  const [toBlurred, setToBlurred] = useState(false);

  useEffect(() => {
    let live = true;
    version.read(account).then(
      (found) => live && setHeld(found),
      (cause) =>
        live &&
        setUnreadable(
          cause instanceof first.NoVault ? "There is no vault on this network yet." : "The vault could not be read. Try again in a moment.",
        ),
    );
    return () => {
      live = false;
    };
  }, [version, account]);

  const amount = parseGnot(amountText);
  const target = to.trim().toLowerCase();
  const targetValid = isAddress(target);

  let amountError: string | null = null;
  if (amountText.trim() !== "" && amount === null) amountError = "Write an amount in GNOT, such as 2.5.";
  else if (amount !== null && held !== null && amount > held.balance) {
    amountError = `The vault holds ${formatGnotExact(held.balance)} for this account.`;
  }
  let toError: string | null = null;
  if (target !== "" && !targetValid && (toBlurred || target.length >= ADDRESS_LENGTH)) toError = "This is not a valid address.";
  else if (targetValid && first.isAppAddress(target)) toError = "This is a vault's or the registry's own address. GNOT sent there could never come out.";
  const toSelf = targetValid && toError === null && target === account;

  let problem = unreadable;
  if (problem === null && held !== null && held.balance === 0) problem = "The vault holds nothing for this account.";

  const ready = held !== null && problem === null && amount !== null && amountError === null && targetValid && toError === null;

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        if (ready && amount !== null && held !== null) {
          onContinue({ amount, to: target, callsOff: held.waiting, restAskable: held.askable && amount < held.balance });
        }
      }}
    >
      <label className={fieldStyles.label} htmlFor={amountId}>
        Amount in GNOT
      </label>
      <input
        id={amountId}
        className={`${fieldStyles.input} ${fieldStyles.prominent} ${fieldStyles.mono} ${amountError !== null ? fieldStyles.invalid : ""}`}
        value={amountText}
        inputMode="decimal"
        autoComplete="off"
        spellCheck={false}
        aria-invalid={amountError !== null || undefined}
        onChange={(event) => setAmountText(event.target.value)}
      />
      {amountError !== null && (
        <div className={fieldStyles.error}>
          <InlineError>{amountError}</InlineError>
        </div>
      )}
      {held !== null && held.balance > 0 && amountError === null && (
        <p className={vaultStyles.fieldNote}>The vault holds {formatGnotExact(held.balance)} for this account.</p>
      )}

      <label className={`${fieldStyles.label} ${vaultStyles.nextField}`} htmlFor={toId}>
        Send to
      </label>
      <input
        id={toId}
        className={`${fieldStyles.input} ${fieldStyles.mono} ${toError !== null ? fieldStyles.invalid : ""}`}
        value={to}
        placeholder="g1…"
        autoComplete="off"
        autoCorrect="off"
        autoCapitalize="none"
        spellCheck={false}
        aria-invalid={toError !== null || undefined}
        onChange={(event) => {
          setTo(event.target.value);
          setToBlurred(false);
        }}
        onBlur={() => setToBlurred(true)}
      />
      {toError !== null && (
        <div className={fieldStyles.error}>
          <InlineError>{toError}</InlineError>
        </div>
      )}
      {toSelf && (
        <p className={vaultStyles.fieldWarn}>
          This is the protected account itself. If its wallet key may have leaked, send to a new address instead.
        </p>
      )}

      {problem !== null && (
        <div className={styles.after24}>
          <InlineError>{problem}</InlineError>
        </div>
      )}
      <div className={styles.after24}>
        <Button type="submit" disabled={!ready}>
          Continue
        </Button>
      </div>
    </form>
  );
}

function SendStep({
  version,
  record,
  kit,
  order,
  done,
  onDone,
  onRestart,
}: {
  version: Version;
  record: CommitRecord;
  kit: Kit;
  order: Order;
  done: boolean;
  onDone(): void;
  onRestart(): void;
}) {
  const wallet = useWallet();
  const { state, run, reset } = useTransaction();
  const [estimate, setEstimate] = useState<Estimate | null>(null);
  // The approval is settled at the first press, nonce and time limit, and a
  // retry sends that very approval again: of all the copies sent, one at most
  // can go through, so a person who presses twice withdraws once.
  const approval = useRef<{ nonce: number; validUntil: number } | null>(null);
  const leaf = useRef(-1);
  const [expired, setExpired] = useState(false);

  useEffect(() => {
    let live = true;
    void gasPrice().then((price) => live && setEstimate(version.estimate(price)));
    return () => {
      live = false;
    };
  }, [version]);

  /** The approval settled on went through: its key is spent and the vault counted it. */
  const wentThrough = async (): Promise<boolean> => {
    const settled = approval.current;
    if (settled === null || leaf.current < 0) return false;
    const [after, held] = await Promise.all([lookup(network.rpc, network.registry, record.account), version.read(record.account)]);
    return after !== null && after.generation === record.generation && isLeafUsed(after, leaf.current) && held.nonce > settled.nonce;
  };

  const send = async () => {
    if (estimate === null) return;
    // A copy sent before may have gone through while the page waited for it.
    if (approval.current !== null && (await wentThrough().catch(() => false))) {
      onDone();
      return;
    }
    // Once the approval has run out, and ten minutes more in case the chain's
    // clock is behind this one, no copy of it can go through. No new approval
    // is signed here: the person starts again from what the vault holds now.
    if (approval.current !== null && nowSeconds() > approval.current.validUntil + 600) {
      setExpired(true);
      return;
    }
    const ok = await run({
      cost: estimate.expected,
      async prepare() {
        // Read the account again: the keys spent since step 1 must not sign.
        const fresh = await lookup(network.rpc, network.registry, record.account);
        if (fresh === null || fresh.generation !== record.generation) {
          throw new Error("The keys of this account changed since you started. Start again.");
        }
        if (approval.current === null) {
          const held = await version.read(record.account);
          if (held.balance < order.amount) {
            throw new Error(`The vault now holds ${formatGnotExact(held.balance)} for this account. Start again.`);
          }
          approval.current = { nonce: held.nonce, validUntil: nowSeconds() + first.APPROVAL_LIFETIME };
        }
        const prepared = version.prepare({
          record: fresh,
          kit,
          journal: new Journal(window.localStorage),
          amount: order.amount,
          to: order.to,
          ...approval.current,
        });
        leaf.current = prepared.leaf;
        if (prepared.landed) throw new Error("This withdrawal already went through. Look at the vault before sending another.");
        return { call: prepared.call, fee: estimate.fee };
      },
      confirm: wentThrough,
    });
    if (ok) onDone();
  };

  if (done) {
    return (
      <DoneCard
        actions={
          <>
            <ButtonLink variant="secondary" href={vaultPageUrl(record.account, version.pkgPath)} external>
              View vault page
            </ButtonLink>
            <Button
              onClick={() => {
                reset();
                onRestart();
              }}
            >
              Done
            </Button>
          </>
        }
      >
        {formatGnotExact(order.amount)} sent to {shortAddress(order.to)}.
      </DoneCard>
    );
  }

  if (expired) {
    return (
      <div>
        <InlineError>The approval ran out before the network confirmed it. Start again to see what the vault holds now.</InlineError>
        <div className={styles.after24}>
          <Button
            onClick={() => {
              reset();
              onRestart();
            }}
          >
            Start again
          </Button>
        </div>
      </div>
    );
  }

  const payer = wallet.status === "connected" && wallet.account !== null && !wallet.wrongNetwork ? wallet.account : null;

  return (
    <div>
      <Summary
        rows={[
          { label: "Account", value: shortAddress(record.account), title: record.account },
          { label: "Amount", value: formatGnotExact(order.amount) },
          { label: "Send to", value: shortAddress(order.to), title: order.to },
          {
            label: "Paid by",
            value: payer !== null ? shortAddress(payer.address) : "Connect a wallet",
            ...(payer !== null && { title: payer.address }),
          },
          { label: "Cost", value: estimate !== null ? formatGnot(estimate.expected) : "…" },
        ]}
      />
      <p className={`${styles.note} ${styles.noteDefault}`}>
        Any wallet can pay for this. The account&apos;s key is not needed.
        {order.callsOff ? " It also calls off the withdrawal that is waiting." : ""}
      </p>
      {order.restAskable && (
        <p className={vaultStyles.fieldWarn}>
          Your wallet key can still ask for what stays in the vault. If it may have leaked,{" "}
          <TextLink href="/vault/stop/">stop the vault</TextLink> too.
        </p>
      )}
      <FundsNote need={estimate !== null ? estimate.expected : null} />
      <div className={styles.after24}>
        {state.phase === "idle" ? (
          <Button onClick={() => void send()} disabled={estimate === null || wallet.status === "checking"}>
            {payer !== null ? "Send" : "Connect wallet"}
          </Button>
        ) : (
          <TxStatus
            phase={state.phase}
            {...(state.reason !== undefined && { reason: state.reason })}
            href={state.hash ? transactionUrl(state.hash) : null}
            onRetry={() => {
              reset();
              void send();
            }}
          />
        )}
      </div>
    </div>
  );
}
