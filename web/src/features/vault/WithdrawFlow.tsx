"use client";

import { type CommitRecord, Journal, type Kit, isAddress, isLeafUsed, lookup } from "@rootlatch/sdk";
import { useEffect, useId, useRef, useState } from "react";
import { Button, ButtonLink } from "@/components/Button";
import { DoneCard } from "@/components/DoneCard";
import fieldStyles from "@/components/Field.module.css";
import { FundsNote } from "@/components/FundsNote";
import { InlineError } from "@/components/InlineError";
import { Page } from "@/components/Page";
import { Summary } from "@/components/Summary";
import { TxStatus } from "@/components/TxStatus";
import { type Estimate, gasPrice, withdrawEstimate } from "@/lib/fees";
import { formatGnot, formatGnotExact, parseGnot, shortAddress } from "@/lib/format";
import { network, transactionUrl, vaultPageUrl } from "@/lib/network";
import { useTransaction } from "@/lib/transaction";
import { APPROVAL_LIFETIME, type Holding, NoVault, isAppAddress, prepareWithdraw, readHolding } from "@/lib/vault";
import { useWallet } from "@/lib/wallet";
import { AccountStep } from "../shared/AccountStep";
import styles from "../shared/steps.module.css";
import { WordsStep } from "../shared/WordsStep";
import vaultStyles from "./vault.module.css";

const STEPS = ["Account", "Amount", "Words", "Send"] as const;
const TITLES = ["Withdraw from the vault", "Choose the amount", "Enter the 24 words", "Send", "Withdrawn"] as const;

const ADDRESS_LENGTH = 40;

/** What to withdraw, and where to. */
interface Order {
  /** In ugnot. */
  amount: number;
  to: string;
}

const nowSeconds = () => Math.floor(Date.now() / 1000);

export function WithdrawFlow() {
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

  if (network.vault === "") {
    return (
      <Page title={TITLES[0]}>
        <InlineError>There is no vault on this network.</InlineError>
      </Page>
    );
  }

  return (
    <Page title={TITLES[step] ?? TITLES[0]} steps={{ labels: STEPS, current: step }}>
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
          account={record.account}
          initialTo={connected}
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
  account,
  initialTo,
  onContinue,
}: {
  account: string;
  initialTo: string;
  onContinue(order: Order): void;
}) {
  const amountId = useId();
  const toId = useId();
  const [holding, setHolding] = useState<Holding | null>(null);
  const [unreadable, setUnreadable] = useState<string | null>(null);
  const [amountText, setAmountText] = useState("");
  const [to, setTo] = useState(initialTo);
  const [toBlurred, setToBlurred] = useState(false);

  useEffect(() => {
    let live = true;
    readHolding(account).then(
      (found) => live && setHolding(found),
      (cause) =>
        live &&
        setUnreadable(
          cause instanceof NoVault ? "There is no vault on this network yet." : "The vault could not be read. Try again in a moment.",
        ),
    );
    return () => {
      live = false;
    };
  }, [account]);

  const amount = parseGnot(amountText);
  const target = to.trim().toLowerCase();
  const targetValid = isAddress(target);

  let amountError: string | null = null;
  if (amountText.trim() !== "" && amount === null) amountError = "Write an amount in GNOT, such as 2.5.";
  else if (amount !== null && holding !== null && amount > holding.balance) {
    amountError = `The vault holds ${formatGnotExact(holding.balance)} for this account.`;
  }
  let toError: string | null = null;
  if (target !== "" && !targetValid && (toBlurred || target.length >= ADDRESS_LENGTH)) toError = "This is not a valid address.";
  else if (targetValid && isAppAddress(target)) toError = "This is the vault's or the registry's own address. GNOT sent there could never come out.";

  let problem = unreadable;
  if (problem === null && holding !== null && holding.balance === 0) problem = "The vault holds nothing for this account.";

  const ready = holding !== null && problem === null && amount !== null && amountError === null && targetValid && toError === null;

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        if (ready && amount !== null) onContinue({ amount, to: target });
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
      {holding !== null && holding.balance > 0 && amountError === null && (
        <p className={vaultStyles.fieldNote}>The vault holds {formatGnotExact(holding.balance)} for this account.</p>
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
  record,
  kit,
  order,
  done,
  onDone,
  onRestart,
}: {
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

  useEffect(() => {
    let live = true;
    void gasPrice().then((price) => live && setEstimate(withdrawEstimate(price)));
    return () => {
      live = false;
    };
  }, []);

  /** The approval settled on went through: its key is spent and the vault counted it. */
  const wentThrough = async (): Promise<boolean> => {
    const settled = approval.current;
    if (settled === null || leaf.current < 0) return false;
    const [after, holding] = await Promise.all([
      lookup(network.rpc, network.registry, record.account),
      readHolding(record.account),
    ]);
    return after !== null && after.generation === record.generation && isLeafUsed(after, leaf.current) && holding.nonce > settled.nonce;
  };

  const send = async () => {
    if (estimate === null) return;
    // Once the approval has run out, and ten minutes more in case the chain's
    // clock is behind this one, no copy of it can go through: a new one may be signed.
    if (approval.current !== null && nowSeconds() > approval.current.validUntil + 600) approval.current = null;
    // A copy sent before may have gone through while the page waited for it.
    if (approval.current !== null && (await wentThrough().catch(() => false))) {
      onDone();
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
          const holding = await readHolding(record.account);
          if (holding.balance < order.amount) {
            throw new Error(`The vault now holds ${formatGnotExact(holding.balance)} for this account. Start again.`);
          }
          approval.current = { nonce: holding.nonce, validUntil: nowSeconds() + APPROVAL_LIFETIME };
        }
        const prepared = prepareWithdraw({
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
            <ButtonLink variant="secondary" href={vaultPageUrl(record.account)} external>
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
      <p className={`${styles.note} ${styles.noteDefault}`}>Any wallet can pay for this. The account&apos;s key is not needed.</p>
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
