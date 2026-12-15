"use client";

import {
  type CommitRecord,
  Journal,
  type Kit,
  NEW_KEY_TYPE,
  type NewKey,
  bytesToHex,
  deriveNewKey,
  fingerprint,
  isLeafUsed,
  lookup,
  prepareBind,
  sum,
} from "@rootlatch/sdk";
import { useEffect, useMemo, useState } from "react";
import { Button, ButtonLink } from "@/components/Button";
import { DoneCard } from "@/components/DoneCard";
import { FundsNote } from "@/components/FundsNote";
import { InlineError } from "@/components/InlineError";
import { KeyChoice, type KeySource } from "@/components/KeyChoice";
import { Page } from "@/components/Page";
import { Summary } from "@/components/Summary";
import { TxStatus } from "@/components/TxStatus";
import { type Estimate, bindEstimate, gasPrice } from "@/lib/fees";
import { formatGnot, shortAddress } from "@/lib/format";
import { parsePublicKey } from "@/lib/keys";
import { accountPageUrl, network, registry, transactionUrl } from "@/lib/network";
import { useTransaction } from "@/lib/transaction";
import { useWallet } from "@/lib/wallet";
import { AccountStep } from "../shared/AccountStep";
import styles from "../shared/steps.module.css";
import { WordsStep } from "../shared/WordsStep";

const STEPS = ["Account", "Words", "New key", "Send"] as const;
const TITLES = ["Recover: bind a new key", "Enter the 24 words", "Choose the new key", "Send", "New key bound"] as const;

interface Secret {
  entropy: Uint8Array;
  kit: Kit;
}

interface Chosen {
  type: string;
  key: Uint8Array;
}

function sameKey(record: CommitRecord, key: Uint8Array): boolean {
  return record.key !== null && record.key.sha256 === bytesToHex(sum("sha256", key));
}

export function RecoverFlow() {
  const [step, setStep] = useState(0);
  const [record, setRecord] = useState<CommitRecord | null>(null);
  const [secret, setSecret] = useState<Secret | null>(null);
  const [chosen, setChosen] = useState<Chosen | null>(null);

  const title = TITLES[step] ?? TITLES[0];
  const restart = () => {
    setStep(0);
    setRecord(null);
    setSecret(null);
    setChosen(null);
  };

  return (
    <Page title={title} steps={{ labels: STEPS, current: step }} sends>
      {step === 0 && (
        <AccountStep
          minKeys={2}
          tooFewKeys="Only the key kept for renewing is left. Renew the keys first."
          onContinue={(found) => {
            setRecord(found);
            setStep(1);
          }}
        />
      )}
      {step === 1 && record !== null && (
        <WordsStep
          record={record}
          onContinue={({ entropy, kit }) => {
            setSecret({ entropy, kit });
            setStep(2);
          }}
        />
      )}
      {step === 2 && record !== null && secret !== null && (
        <NewKeyStep
          record={record}
          entropy={secret.entropy}
          onContinue={(next) => {
            setChosen(next);
            setStep(3);
          }}
        />
      )}
      {(step === 3 || step === 4) && record !== null && secret !== null && chosen !== null && (
        <SendStep
          record={record}
          kit={secret.kit}
          chosen={chosen}
          done={step === 4}
          onDone={() => setStep(4)}
          onRestart={restart}
        />
      )}
    </Page>
  );
}

function NewKeyStep({
  record,
  entropy,
  onContinue,
}: {
  record: CommitRecord;
  entropy: Uint8Array;
  onContinue(chosen: Chosen): void;
}) {
  const derived: NewKey = useMemo(() => deriveNewKey(entropy, record.account), [entropy, record.account]);
  const [source, setSource] = useState<KeySource>("derived");
  const [ownType, setOwnType] = useState(NEW_KEY_TYPE as string);
  const [ownKey, setOwnKey] = useState("");

  const parsed = parsePublicKey(ownKey, ownType);
  const derivedOnRecord = sameKey(record, derived.publicKey);
  const ownOnRecord = parsed.ok && sameKey(record, parsed.key);

  let problem: string | null = null;
  if (source === "derived" && derivedOnRecord) problem = "This key is already on record for this account.";
  if (source === "own" && ownOnRecord) problem = "This key is already on record for this account.";
  const canContinue = source === "derived" ? !derivedOnRecord : parsed.ok && !ownOnRecord;

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        if (!canContinue) return;
        if (source === "derived") onContinue({ type: NEW_KEY_TYPE, key: derived.publicKey });
        else if (parsed.ok) onContinue({ type: ownType, key: parsed.key });
      }}
    >
      <KeyChoice
        source={source}
        onSource={setSource}
        derivedSummary={`${NEW_KEY_TYPE} · ${fingerprint(derived.publicKey)}`}
        ownType={ownType}
        onOwnType={setOwnType}
        ownKey={ownKey}
        onOwnKey={setOwnKey}
        ownProblem={parsed.ok ? null : parsed.problem}
      />
      {problem !== null && (
        <div className={styles.after24}>
          <InlineError>{problem}</InlineError>
        </div>
      )}
      <div className={styles.after24}>
        <Button type="submit" disabled={!canContinue}>
          Continue
        </Button>
      </div>
    </form>
  );
}

function SendStep({
  record,
  kit,
  chosen,
  done,
  onDone,
  onRestart,
}: {
  record: CommitRecord;
  kit: Kit;
  chosen: Chosen;
  done: boolean;
  onDone(): void;
  onRestart(): void;
}) {
  const wallet = useWallet();
  const { state, run, reset } = useTransaction();
  const [estimate, setEstimate] = useState<Estimate | null>(null);

  useEffect(() => {
    let live = true;
    void gasPrice().then((price) => live && setEstimate(bindEstimate(chosen.key.length, price)));
    return () => {
      live = false;
    };
  }, [chosen.key.length]);

  const send = async () => {
    if (estimate === null) return;
    let leaf = -1;
    const ok = await run({
      cost: estimate.expected,
      async prepare() {
        // Read the account again: the keys spent since step 1 must not sign.
        const fresh = await lookup(network.rpc, network.registry, record.account);
        if (fresh === null || fresh.generation !== record.generation) {
          throw new Error("The keys of this account changed since you started. Start again.");
        }
        const prepared = prepareBind({
          registry,
          record: fresh,
          kit,
          journal: new Journal(window.localStorage),
          keyType: chosen.type,
          key: chosen.key,
        });
        leaf = prepared.leaf;
        return { call: prepared.call, fee: estimate.fee };
      },
      async confirm() {
        const after = await lookup(network.rpc, network.registry, record.account);
        return after !== null && leaf >= 0 && isLeafUsed(after, leaf) && sameKey(after, chosen.key);
      },
    });
    if (ok) onDone();
  };

  if (done) {
    return (
      <DoneCard
        actions={
          <>
            <ButtonLink variant="secondary" href={accountPageUrl(record.account)} external>
              View public page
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
        {shortAddress(record.account)} now has {/^[AEFHILMNORSX]/.test(chosen.type) ? "an" : "a"} {chosen.type} key on record.
      </DoneCard>
    );
  }

  const payer = wallet.status === "connected" && wallet.account !== null && !wallet.wrongNetwork ? wallet.account : null;

  return (
    <div>
      <Summary
        rows={[
          { label: "Account", value: shortAddress(record.account), title: record.account },
          { label: "New key", value: `${chosen.type} · ${fingerprint(chosen.key)}` },
          {
            label: "Paid by",
            value: payer !== null ? shortAddress(payer.address) : "Connect a wallet",
            ...(payer !== null && { title: payer.address }),
          },
          { label: "Cost", value: estimate !== null ? formatGnot(estimate.expected) : "…" },
        ]}
      />
      <p className={`${styles.note} ${styles.noteDefault}`}>
        Any wallet can pay for this. The chain records the new key for your account, ready for the day Gno.land can use
        it. You can replace it later.
      </p>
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
