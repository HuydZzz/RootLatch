"use client";

import { Kit, MIN_HEIGHT, WORD_COUNT, kitMatches, leaves, lookup, newEntropy, registerCall, toWords } from "@rootlatch/sdk";
import { useEffect, useId, useMemo, useState } from "react";
import { Button, ButtonLink, TextLink } from "@/components/Button";
import { Checkbox } from "@/components/Checkbox";
import { DoneCard } from "@/components/DoneCard";
import fieldStyles from "@/components/Field.module.css";
import { FundsNote } from "@/components/FundsNote";
import { InlineError } from "@/components/InlineError";
import { Page } from "@/components/Page";
import { Summary } from "@/components/Summary";
import { TxStatus } from "@/components/TxStatus";
import { Working } from "@/components/Working";
import { afterPaint } from "@/lib/accounts";
import { type Estimate, gasPrice, registerEstimate } from "@/lib/fees";
import { formatGnot, formatNumber, shortAddress } from "@/lib/format";
import { accountPageUrl, network, registry, transactionUrl } from "@/lib/network";
import { FOREIGN_COMMIT, rememberCommit } from "@/lib/ownership";
import { useTransaction } from "@/lib/transaction";
import { useWallet } from "@/lib/wallet";
import shared from "../shared/steps.module.css";
import styles from "./protect.module.css";

const STEPS = ["Words", "Check", "Register"] as const;
const TITLES = ["Your 24 words", "Check your words", "Register", "Second key registered"] as const;

/** 64 one-time keys: each recovery or renewal spends one. */
const HEIGHT = MIN_HEIGHT;

/** Words of the list shown under the blur until the person asks to see theirs, which are not on the page before. */
const STAND_IN = [
  "abandon", "amount", "liar", "amount", "expire", "adjust", "cage", "candy",
  "arch", "gather", "drum", "bullet", "absurd", "math", "era", "live",
  "bid", "rhythm", "alien", "crouch", "range", "attend", "journey", "unaware",
];

/** How many of the words the person types back, to show they wrote them down. */
const CHECKED_WORDS = 3;

function deriveKit(entropy: Uint8Array, account: string): Kit {
  return Kit.derive(entropy, { chainID: registry.chainID, registry: registry.path, account, generation: 0 }, HEIGHT);
}

/** Distinct positions in the phrase, in order, drawn with the browser's secure random source. */
function pickPositions(count: number): number[] {
  const picked = new Set<number>();
  const random = new Uint32Array(1);
  while (picked.size < count) {
    crypto.getRandomValues(random);
    // Rejection sampling keeps every position equally likely.
    const limit = Math.floor(0x1_0000_0000 / WORD_COUNT) * WORD_COUNT;
    if (random[0]! < limit) picked.add(random[0]! % WORD_COUNT);
  }
  return [...picked].sort((a, b) => a - b);
}

export function ProtectFlow() {
  const [step, setStep] = useState(0);
  // The secret lives in this component only: never stored, gone when the page closes.
  const [entropy, setEntropy] = useState<Uint8Array | null>(null);
  const [protectedAccount, setProtectedAccount] = useState<string | null>(null);

  useEffect(() => {
    setEntropy(newEntropy());
  }, []);

  const words = useMemo(() => (entropy !== null ? toWords(entropy) : null), [entropy]);

  return (
    <Page title={TITLES[step] ?? TITLES[0]} steps={{ labels: STEPS, current: step }} sends>
      {step === 0 && <WordsStep words={words} onContinue={() => setStep(1)} />}
      {step === 1 && words !== null && <CheckStep words={words} onContinue={() => setStep(2)} />}
      {step === 2 && entropy !== null && (
        <RegisterStep
          entropy={entropy}
          onDone={(account) => {
            setProtectedAccount(account);
            setEntropy(null);
            setStep(3);
          }}
        />
      )}
      {step === 3 && protectedAccount !== null && (
        <DoneCard
          actions={
            <>
              <ButtonLink href="/account/">Go to my account</ButtonLink>
              <TextLink href={accountPageUrl(protectedAccount)} external className={styles.afterButton}>
                Public page
              </TextLink>
            </>
          }
        >
          {formatNumber(leaves(HEIGHT))} one-time keys are registered for {shortAddress(protectedAccount)}.
        </DoneCard>
      )}
    </Page>
  );
}

function WordsStep({ words, onContinue }: { words: readonly string[] | null; onContinue(): void }) {
  const [shown, setShown] = useState(false);
  const [wroteDown, setWroteDown] = useState(false);
  const visible = shown && words !== null ? words : STAND_IN;

  return (
    <div>
      <div className={`${styles.panel} rim`}>
        {/* Never machine-translated: a translated word is a wrong word. */}
        <ol
          className={`${styles.words} ${shown ? "" : styles.hidden} notranslate`}
          translate="no"
          aria-label="Your 24 words"
          aria-hidden={!shown || undefined}
        >
          {visible.map((word, index) => (
            <li key={index} className={styles.word}>
              <span className={styles.number}>{index + 1}</span>
              <span className={styles.wordText}>{word}</span>
            </li>
          ))}
        </ol>
        {!shown && (
          <div className={styles.reveal}>
            <Button variant="secondary" onClick={() => setShown(true)} disabled={words === null}>
              Show words
            </Button>
          </div>
        )}
      </div>
      <p className={`${shared.note} ${shared.noteDefault}`}>
        Write them on paper. They are not your wallet&apos;s seed phrase and never leave this device.
      </p>
      <div className={shared.after24}>
        <Checkbox checked={wroteDown} onChange={setWroteDown}>
          I wrote down all 24 words
        </Checkbox>
      </div>
      <div className={shared.after24}>
        <Button onClick={onContinue} disabled={!shown || !wroteDown}>
          Continue
        </Button>
      </div>
    </div>
  );
}

function CheckStep({ words, onContinue }: { words: readonly string[]; onContinue(): void }) {
  const base = useId();
  const positions = useMemo(() => pickPositions(CHECKED_WORDS), []);
  const [typed, setTyped] = useState<string[]>(() => positions.map(() => ""));
  const [wrong, setWrong] = useState<boolean[]>(() => positions.map(() => false));
  const filled = typed.every((value) => value.trim() !== "");

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        if (!filled) return;
        const next = positions.map((position, index) => typed[index]!.trim().toLowerCase() !== words[position]);
        setWrong(next);
        if (!next.some(Boolean)) onContinue();
      }}
    >
      {positions.map((position, index) => {
        const inputId = `${base}-${position}`;
        const errorId = `${base}-${position}-error`;
        return (
          <div key={position} className={styles.field}>
            <label className={styles.label} htmlFor={inputId}>
              Word {position + 1}
            </label>
            <input
              id={inputId}
              className={`${fieldStyles.input} ${fieldStyles.mono} ${styles.wordInput} ${wrong[index] ? fieldStyles.invalid : ""} notranslate`}
              translate="no"
              value={typed[index]}
              autoComplete="off"
              autoCorrect="off"
              autoCapitalize="none"
              spellCheck={false}
              data-1p-ignore=""
              data-lpignore="true"
              aria-invalid={wrong[index] || undefined}
              aria-describedby={wrong[index] ? errorId : undefined}
              onChange={(event) => {
                const value = event.target.value.replace(/\s+/g, "");
                setTyped((previous) => previous.map((old, at) => (at === index ? value : old)));
                setWrong((previous) => previous.map((old, at) => (at === index ? false : old)));
              }}
            />
            {wrong[index] && (
              <div className={styles.fieldError}>
                <InlineError id={errorId}>This is not word {position + 1}.</InlineError>
              </div>
            )}
          </div>
        );
      })}
      <div className={shared.after24}>
        <Button type="submit" disabled={!filled}>
          Check
        </Button>
      </div>
    </form>
  );
}

function RegisterStep({ entropy, onDone }: { entropy: Uint8Array; onDone(account: string): void }) {
  const wallet = useWallet();
  const { state, run, reset } = useTransaction();
  const [estimate, setEstimate] = useState<Estimate | null>(null);
  const [prepared, setPrepared] = useState<{ account: string; kit: Kit } | null>(null);

  const account =
    wallet.status === "connected" && wallet.account !== null && !wallet.wrongNetwork ? wallet.account.address : null;

  useEffect(() => {
    let live = true;
    void gasPrice().then((price) => live && setEstimate(registerEstimate(HEIGHT, price)));
    return () => {
      live = false;
    };
  }, []);

  // The keys depend on the account: they are prepared again if the wallet switches.
  useEffect(() => {
    if (account === null) return;
    let live = true;
    void (async () => {
      await afterPaint();
      const kit = deriveKit(entropy, account);
      if (live) setPrepared({ account, kit });
    })();
    return () => {
      live = false;
    };
  }, [entropy, account]);

  const ready = estimate !== null && (account === null || prepared?.account === account);
  if (!ready) return <Working>Preparing your keys</Working>;

  const already = account !== null && wallet.protection === "protected" && state.phase === "idle";

  const send = async () => {
    const holder: { value: { account: string; kit: Kit } | null } = { value: null };
    const ok = await run({
      cost: estimate.expected,
      async prepare(payer) {
        // Register is sent by the account itself, with its own key.
        if ((await lookup(network.rpc, network.registry, payer.address)) !== null) {
          throw new Error(FOREIGN_COMMIT);
        }
        const kit = prepared !== null && prepared.account === payer.address ? prepared.kit : deriveKit(entropy, payer.address);
        holder.value = { account: payer.address, kit };
        return { call: registerCall(registry, payer.address, kit), fee: estimate.fee };
      },
      async confirm() {
        const sent = holder.value;
        if (sent === null) return false;
        const after = await lookup(network.rpc, network.registry, sent.account);
        const mine = after !== null && kitMatches(sent.kit, registry, after);
        if (mine) rememberCommit(after);
        return mine;
      },
    });
    if (ok && holder.value !== null) onDone(holder.value.account);
  };

  return (
    <div>
      <Summary
        rows={[
          {
            label: "Account",
            value: account !== null ? shortAddress(account) : "Connect a wallet",
            ...(account !== null && { title: account }),
          },
          { label: "One-time keys", value: formatNumber(leaves(HEIGHT)) },
          { label: "Cost", value: formatGnot(estimate.expected) },
        ]}
      />
      {already && (
        <div className={shared.after24}>
          <InlineError>{FOREIGN_COMMIT}</InlineError>
        </div>
      )}
      <FundsNote need={already ? null : estimate.expected} />
      <div className={shared.after24}>
        {state.phase === "idle" ? (
          account !== null ? (
            <Button onClick={() => void send()} disabled={already}>
              Register
            </Button>
          ) : (
            <Button onClick={() => void wallet.connect()} disabled={wallet.status === "checking"}>
              Connect wallet
            </Button>
          )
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
