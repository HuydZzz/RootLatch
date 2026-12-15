"use client";

import { type CommitRecord, Journal, type Kit, isLeafUsed, lookup } from "@rootlatch/sdk";
import { useEffect, useRef, useState } from "react";
import { Button, ButtonLink, TextLink } from "@/components/Button";
import { DoneCard } from "@/components/DoneCard";
import { FundsNote } from "@/components/FundsNote";
import { InlineError } from "@/components/InlineError";
import { Links } from "@/components/Links";
import { Page } from "@/components/Page";
import { Summary } from "@/components/Summary";
import { TxStatus } from "@/components/TxStatus";
import { Working } from "@/components/Working";
import { type Estimate, gasPrice, stopEstimate } from "@/lib/fees";
import { formatGnot, formatGnotExact, formatMoment, shortAddress } from "@/lib/format";
import { network, transactionUrl, vaultPageUrl } from "@/lib/network";
import { useTransaction } from "@/lib/transaction";
import { NoVault } from "@/lib/vault";
import { APPROVAL_LIFETIME, type Holding, type Pending, prepareStop, readHolding } from "@/lib/vault2";
import { useWallet } from "@/lib/wallet";
import { AccountStep } from "../shared/AccountStep";
import styles from "../shared/steps.module.css";
import { WordsStep } from "../shared/WordsStep";
import vaultStyles from "./vault.module.css";

const STEPS = ["Account", "Words", "Send"] as const;
const TITLES = ["Stop a withdrawal", "Enter the 24 words", "Send", "Stopped"] as const;

/** What a stop does, said before it is sent: it cannot be undone. */
const FOR_GOOD =
  "A stop is for good. From then on, your wallet key can no longer ask for withdrawals from this vault, and only your 24 words can take GNOT out.";

const nowSeconds = () => Math.floor(Date.now() / 1000);

/** Stops the account's own key with one of its one-time keys, and calls off what it asked for. */
export function StopFlow() {
  const wallet = useWallet();
  const connected = wallet.status === "connected" && wallet.account !== null ? wallet.account.address : "";
  const [step, setStep] = useState(0);
  const [record, setRecord] = useState<CommitRecord | null>(null);
  const [kit, setKit] = useState<Kit | null>(null);
  const [waiting, setWaiting] = useState<Pending | null>(null);

  const restart = () => {
    setStep(0);
    setRecord(null);
    setKit(null);
    setWaiting(null);
  };

  if (network.vault2 === "") {
    return (
      <Page title={TITLES[0]}>
        <InlineError>There is no vault on this network.</InlineError>
      </Page>
    );
  }

  return (
    <Page title={TITLES[step] ?? TITLES[0]} steps={{ labels: STEPS, current: step }} sends>
      {step === 0 && (
        <>
          <AccountStep
            initialAddress={connected}
            minKeys={2}
            tooFewKeys="Only the key kept for renewing is left. Renew the keys first, then stop."
            onContinue={(found) => {
              setRecord(found);
              setStep(1);
            }}
          />
          <Links>
            <TextLink href="/vault/ticket/">Have a stop ticket? Stop without the words</TextLink>
          </Links>
        </>
      )}
      {step === 1 && record !== null && (
        <WordsGate
          record={record}
          onRestart={restart}
          onContinue={(secret, pending) => {
            setKit(secret);
            setWaiting(pending);
            setStep(2);
          }}
        />
      )}
      {(step === 2 || step === 3) && record !== null && kit !== null && (
        <SendStep
          record={record}
          kit={kit}
          waiting={waiting}
          done={step === 3}
          onDone={() => setStep(3)}
          onRestart={restart}
        />
      )}
    </Page>
  );
}

/** The vault must hold something for the account, unstopped, before the words are asked for. */
function WordsGate({
  record,
  onContinue,
  onRestart,
}: {
  record: CommitRecord;
  onContinue(kit: Kit, pending: Pending | null): void;
  onRestart(): void;
}) {
  // undefined while reading.
  const [holding, setHolding] = useState<Holding | null | undefined>(undefined);
  const [unreadable, setUnreadable] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    readHolding(record.account).then(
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
  }, [record.account]);

  if (unreadable !== null) {
    return (
      <>
        <InlineError>{unreadable}</InlineError>
        <div className={styles.actions}>
          <Button variant="secondary" onClick={onRestart}>
            Start again
          </Button>
        </div>
      </>
    );
  }
  if (holding === undefined) return <Working>Reading the vault…</Working>;
  if (holding === null) {
    return (
      <>
        <InlineError>This account never deposited in the vault, so there is nothing to stop.</InlineError>
        <div className={styles.actions}>
          <Button variant="secondary" onClick={onRestart}>
            Start again
          </Button>
        </div>
      </>
    );
  }
  if (holding.stopped) {
    return (
      <>
        <p className={vaultStyles.checkText}>
          This vault is stopped already. Your wallet key cannot ask for withdrawals, and only your 24 words can take GNOT
          out.
        </p>
        <div className={styles.actions}>
          {holding.balance > 0 && <ButtonLink href="/vault/withdraw/">Withdraw with your 24 words</ButtonLink>}
          <Button variant="secondary" onClick={onRestart}>
            Start again
          </Button>
        </div>
      </>
    );
  }

  const pending = holding.pending;
  return (
    <>
      <p className={`${styles.note} ${styles.noteDefault} ${vaultStyles.gateNote}`}>
        {pending !== null
          ? `Waiting: ${formatGnotExact(pending.amount)} to ${shortAddress(pending.to)}, paid from ${formatMoment(pending.releaseAt)}. The stop calls it off.`
          : "No withdrawal is waiting. A stop still takes away your wallet key's power to ask for one."}
      </p>
      <WordsStep record={record} onContinue={(secret) => onContinue(secret.kit, pending)} />
    </>
  );
}

function SendStep({
  record,
  kit,
  waiting,
  done,
  onDone,
  onRestart,
}: {
  record: CommitRecord;
  kit: Kit;
  waiting: Pending | null;
  done: boolean;
  onDone(): void;
  onRestart(): void;
}) {
  const wallet = useWallet();
  const { state, run, reset } = useTransaction();
  const [estimate, setEstimate] = useState<Estimate | null>(null);
  // As for a withdrawal, the approval is settled at the first press and a
  // retry sends that very approval again: one copy at most can go through.
  const approval = useRef<{ nonce: number; validUntil: number } | null>(null);
  const leaf = useRef(-1);

  useEffect(() => {
    let live = true;
    void gasPrice().then((price) => live && setEstimate(stopEstimate(price)));
    return () => {
      live = false;
    };
  }, []);

  /** The approval settled on went through: its key is spent and the vault is stopped. */
  const wentThrough = async (): Promise<boolean> => {
    const settled = approval.current;
    if (settled === null || leaf.current < 0) return false;
    const [after, holding] = await Promise.all([lookup(network.rpc, network.registry, record.account), readHolding(record.account)]);
    return (
      after !== null &&
      after.generation === record.generation &&
      isLeafUsed(after, leaf.current) &&
      holding !== null &&
      holding.stopped &&
      holding.nonce > settled.nonce
    );
  };

  const send = async () => {
    if (estimate === null) return;
    // A copy sent before may have gone through while the page waited for it.
    if (approval.current !== null && (await wentThrough().catch(() => false))) {
      onDone();
      return;
    }
    // Once it has run out, with ten minutes more for a chain clock behind this
    // one, a new approval may be signed: a second stop would be refused anyway.
    if (approval.current !== null && nowSeconds() > approval.current.validUntil + 600) approval.current = null;
    const ok = await run({
      cost: estimate.expected,
      async prepare() {
        const fresh = await lookup(network.rpc, network.registry, record.account);
        if (fresh === null || fresh.generation !== record.generation) {
          throw new Error("The keys of this account changed since you started. Start again.");
        }
        if (approval.current === null) {
          const holding = await readHolding(record.account);
          if (holding === null) throw new Error("This account never deposited in the vault.");
          if (holding.stopped) throw new Error("This vault is already stopped.");
          approval.current = { nonce: holding.nonce, validUntil: nowSeconds() + APPROVAL_LIFETIME };
        }
        const prepared = prepareStop({ record: fresh, kit, journal: new Journal(window.localStorage), ...approval.current });
        leaf.current = prepared.leaf;
        if (prepared.landed) throw new Error("This stop already went through. Look at the vault.");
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
            <ButtonLink href="/vault/withdraw/">Withdraw with your 24 words</ButtonLink>
            <ButtonLink variant="secondary" href={vaultPageUrl(record.account)} external>
              View vault page
            </ButtonLink>
            <Button
              variant="secondary"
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
        {waiting !== null ? "The withdrawal is called off and the vault is stopped." : "The vault is stopped."} Only your 24
        words can take GNOT out now. If your wallet key leaked, send it to a new address.
      </DoneCard>
    );
  }

  const payer = wallet.status === "connected" && wallet.account !== null && !wallet.wrongNetwork ? wallet.account : null;

  return (
    <div>
      <Summary
        rows={[
          { label: "Account", value: shortAddress(record.account), title: record.account },
          {
            label: "Calls off",
            value: waiting !== null ? `${formatGnotExact(waiting.amount)} to ${shortAddress(waiting.to)}` : "Nothing is waiting",
            ...(waiting !== null && { title: waiting.to }),
          },
          {
            label: "Paid by",
            value: payer !== null ? shortAddress(payer.address) : "Connect a wallet",
            ...(payer !== null && { title: payer.address }),
          },
          { label: "Cost", value: estimate !== null ? formatGnot(estimate.expected) : "…" },
        ]}
      />
      <p className={`${styles.note} ${styles.noteDefault}`}>
        {FOR_GOOD} Any wallet can pay for this. The account&apos;s key is not needed.
      </p>
      <FundsNote need={estimate !== null ? estimate.expected : null} />
      <div className={styles.after24}>
        {state.phase === "idle" ? (
          <Button onClick={() => void send()} disabled={estimate === null || wallet.status === "checking"}>
            {payer !== null ? "Stop" : "Connect wallet"}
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
