"use client";

import { type CommitRecord, Journal, Kit, keysLeft, kitMatches, leaves, lookup, prepareRotate } from "@rootlatch/sdk";
import { useEffect, useState } from "react";
import { Button } from "@/components/Button";
import { DoneCard } from "@/components/DoneCard";
import { FundsNote } from "@/components/FundsNote";
import { Page } from "@/components/Page";
import { Summary } from "@/components/Summary";
import { TxStatus } from "@/components/TxStatus";
import { Working } from "@/components/Working";
import { afterPaint } from "@/lib/accounts";
import { type Estimate, gasPrice, rotateEstimate } from "@/lib/fees";
import { formatGnot, formatNumber } from "@/lib/format";
import { network, registry, transactionUrl } from "@/lib/network";
import { rememberCommit } from "@/lib/ownership";
import { useTransaction } from "@/lib/transaction";
import { useWallet } from "@/lib/wallet";
import { AccountStep } from "../shared/AccountStep";
import styles from "../shared/steps.module.css";
import { WordsStep } from "../shared/WordsStep";

const STEPS = ["Account", "Words", "Renew"] as const;
const TITLES = ["Renew keys", "Enter the 24 words", "Renew keys", "Keys renewed"] as const;

interface Secret {
  entropy: Uint8Array;
  kit: Kit;
}

/** The keys of the next commit: the same words and size, the next generation. */
function nextKit(entropy: Uint8Array, record: CommitRecord): Kit {
  return Kit.derive(
    entropy,
    { chainID: registry.chainID, registry: registry.path, account: record.account, generation: record.generation + 1 },
    record.height,
  );
}

/**
 * Replaces the one-time keys of an account by a fresh set from the same
 * 24 words. Any wallet can pay; the words never leave the device.
 */
export function RenewFlow() {
  const wallet = useWallet();
  const [step, setStep] = useState(0);
  const [record, setRecord] = useState<CommitRecord | null>(null);
  const [secret, setSecret] = useState<Secret | null>(null);

  const connected = wallet.status === "connected" && wallet.account !== null ? wallet.account.address : "";

  return (
    <Page title={TITLES[step] ?? TITLES[0]} steps={{ labels: STEPS, current: step }} sends>
      {step === 0 && (
        <AccountStep
          initialAddress={connected}
          minKeys={1}
          tooFewKeys="No keys are left: this account can no longer be renewed."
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
        <RenewStep
          record={record}
          secret={secret}
          onDone={() => {
            // The words are of no more use here: out of memory.
            setSecret(null);
            setStep(3);
          }}
        />
      )}
      {step === 3 && record !== null && (
        <DoneCard>{formatNumber(leaves(record.height))} new keys are ready. Your words stay the same.</DoneCard>
      )}
    </Page>
  );
}

function RenewStep({ record, secret, onDone }: { record: CommitRecord; secret: Secret; onDone(): void }) {
  const wallet = useWallet();
  const { state, run, reset } = useTransaction();
  const [estimate, setEstimate] = useState<Estimate | null>(null);
  const [next, setNext] = useState<Kit | null>(null);
  const total = leaves(record.height);

  useEffect(() => {
    let live = true;
    void gasPrice().then((price) => live && setEstimate(rotateEstimate(record.height, record.height, price)));
    return () => {
      live = false;
    };
  }, [record.height]);

  // The new keys take a moment to derive: after the page has shown it is working.
  useEffect(() => {
    let live = true;
    void afterPaint().then(() => live && setNext(nextKit(secret.entropy, record)));
    return () => {
      live = false;
    };
  }, [secret, record]);

  if (estimate === null || next === null) return <Working>Preparing your keys</Working>;

  const send = async () => {
    const ok = await run({
      cost: estimate.expected,
      async prepare() {
        // Read the account again: the keys spent since step 1 must not sign.
        const fresh = await lookup(network.rpc, network.registry, record.account);
        if (fresh === null || fresh.generation !== record.generation) {
          throw new Error("The keys of this account changed since you started. Start again.");
        }
        const prepared = prepareRotate({
          registry,
          record: fresh,
          kit: secret.kit,
          next,
          journal: new Journal(window.localStorage),
        });
        return { call: prepared.call, fee: estimate.fee };
      },
      async confirm() {
        const after = await lookup(network.rpc, network.registry, record.account);
        const renewed = after !== null && after.generation === record.generation + 1 && kitMatches(next, registry, after);
        if (renewed) rememberCommit(after);
        return renewed;
      },
    });
    if (ok) onDone();
  };

  const payer = wallet.status === "connected" && wallet.account !== null && !wallet.wrongNetwork ? wallet.account : null;

  return (
    <div>
      <Summary
        rows={[
          { label: "Keys left now", value: `${formatNumber(keysLeft(record))} of ${formatNumber(total)}` },
          { label: "After renewing", value: `${formatNumber(total)} new keys` },
          { label: "Your words", value: "Stay the same" },
          { label: "Cost", value: formatGnot(estimate.expected) },
        ]}
      />
      <FundsNote need={estimate.expected} />
      <div className={styles.after24}>
        {state.phase === "idle" ? (
          <Button onClick={() => void send()} disabled={wallet.status === "checking"}>
            {payer !== null ? "Renew" : "Connect wallet"}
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
