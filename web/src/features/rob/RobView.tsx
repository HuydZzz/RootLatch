"use client";

import { type ReactNode, useEffect } from "react";
import { Button, ButtonLink, TextLink } from "@/components/Button";
import { Icon } from "@/components/icons";
import { KeyMeter } from "@/components/KeyMeter";
import { isTouchDevice } from "@/lib/device";
import { formatCountdown, formatNumber } from "@/lib/format";
import { useNow } from "@/lib/now";
import { repositoryUrl, siteUrl } from "@/lib/site";
import { SiteFooter } from "../landing/SiteFooter";
import { SiteHeader } from "../landing/SiteHeader";
import landing from "../landing/landing.module.css";
import { CHAIN } from "./chain";
import { Dial } from "./Dial";
import { type Entry, type Move, type Scene, WAIT } from "./robbery";
import styles from "./rob.module.css";
import { type Action, type Chapter, STORY, TRICKS, chapterOf, outcome, signedWith, suggested, thiefNext, worked } from "./story";
import { type Phase, useRobbery } from "./useRobbery";

const VAULT_ON_MAINNET = "https://gno.land/r/nym-rootlatch001/qrcvault/v2";
const DEMO_VIDEO = "https://www.youtube.com/watch?v=R5aPACh_fCM";
const SHARE =
  "https://x.com/intent/post?" +
  new URLSearchParams({
    text: "I had the owner's wallet key and still could not empty this vault. A whole Gno.land chain runs in the page:",
    url: `${siteUrl}/rob/`,
  }).toString();

/** The 64 one-time keys of the owner. */
const KEYS = 64;

/** What an amount shows: whole GNOT. A trick leaves a millionth of one behind. */
const whole = (ugnot: number) => String(Math.floor(ugnot / 1_000_000));

/** Rob this vault: the mainnet contracts on a chain of the page's own, robbed and saved by the reader. */
export function RobView() {
  const { state, open, start, play, again } = useRobbery();
  const { phase, scene, entries, playing } = state;

  const now = useNow(scene?.pending != null);
  // Never more than the whole wait, whatever the clock said before it began.
  const left = scene?.pending != null ? Math.min(WAIT, Math.max(0, scene.pending.releaseAt - now - scene.ahead)) : 0;
  const chapter = chapterOf(scene, left);
  const next = suggested(chapter, entries);
  const last = entries[0] ?? null;
  const ended = chapter === "saved" || chapter === "stolen";
  const ready = phase === "ready";

  // A computer starts at once. A phone asks first: the chain weighs 7 MB.
  useEffect(() => {
    if (!isTouchDevice()) open();
  }, [open]);

  const act = (action: Action) => {
    if (!ready || playing !== null) return;
    if (action === "again") again();
    else play(action);
  };

  const { title, lead } = STORY[chapter];
  const thief = thiefNext(chapter);

  return (
    <div className={`${landing.page} ${styles.page}`} data-chapter={chapter} data-phase={phase}>
      <span className={`${landing.glow} ${styles.glowThief}`} aria-hidden="true" />
      <span className={`${landing.glow} ${styles.glowOwner}`} aria-hidden="true" />
      <SiteHeader />

      <main>
        <section className={styles.robbery} aria-labelledby="rob-title">
          <div className={styles.story} key={chapter}>
            <h1 id="rob-title" className={styles.title}>
              {title}
            </h1>
            <p className={styles.lead}>{lead}</p>
          </div>

          <div className={styles.stage}>
            <section className={`${styles.side} ${styles.thief} rim`} aria-labelledby="thief-title">
              <h2 id="thief-title" className={styles.sideTitle}>
                With the stolen wallet key
              </h2>
              <p className={styles.sideText}>It signs as the owner, and the chain cannot tell.</p>
              <Button
                block
                className={styles.main}
                variant={next === thief.action ? "primary" : "secondary"}
                disabled={!ready}
                onClick={() => act(thief.action)}
              >
                <Swap id={thief.label}>{thief.label}</Swap>
              </Button>
              <ul className={styles.tricks}>
                {TRICKS.map(({ move, label }) => (
                  <Trick
                    key={move}
                    label={label}
                    answer={entries.find((entry) => entry.move === move) ?? null}
                    disabled={!ready || (move === "replay" && !entries.some((entry) => entry.side === "owner"))}
                    onClick={() => act(move)}
                  />
                ))}
              </ul>
              <Purse label="Your wallet" amount={scene?.stolen ?? 0} />
            </section>

            <div className={styles.vault}>
              <Dial state={ready ? chapter : phase} lit={litTicks(phase, state.fetched, chapter, left)} last={last}>
                <Face phase={phase} chapter={chapter} scene={scene} left={left} onSkip={() => act("wait")} onRetry={start} />
              </Dial>
              {phase === "idle" ? (
                <div className={styles.begin}>
                  <Button onClick={open}>Start the robbery</Button>
                  <p>Loads a whole Gno.land chain into this page: 7 MB.</p>
                </div>
              ) : phase === "failed" ? (
                <Failed />
              ) : (
                <Answer entry={last} />
              )}
            </div>

            <section className={`${styles.side} ${styles.owner} rim`} aria-labelledby="owner-title">
              <h2 id="owner-title" className={styles.sideTitle}>
                With the owner&apos;s 24 words
              </h2>
              <p className={styles.sideText}>They sign with one-time keys, sent from any wallet.</p>
              <Button
                block
                className={styles.main}
                variant={next === "stop" ? "primary" : "secondary"}
                disabled={!ready || scene?.stopped || ended}
                onClick={() => act("stop")}
              >
                <Swap id={scene?.stopped ? "stopped" : "stop"}>{scene?.stopped ? "Stopped" : "Stop the wallet key"}</Swap>
              </Button>
              <Button
                block
                className={styles.main}
                variant={next === "rescue" ? "primary" : "secondary"}
                disabled={!ready || ended}
                onClick={() => act("rescue")}
              >
                Move the 5 GNOT to safety
              </Button>
              <div className={styles.keys}>
                <p>{scene?.keysLeft ?? KEYS} of 64 one-time keys left</p>
                <KeyMeter used={KEYS - (scene?.keysLeft ?? KEYS)} total={KEYS} />
              </div>
              <Purse label="Owner's new wallet" amount={scene?.saved ?? 0} />
            </section>
          </div>

          <PhoneBar ready={ready} chapter={chapter} next={next} act={act} />
        </section>

        <Blocks entries={entries} block={scene?.block ?? null} />
        <Real same={state.sameAsMainnet} release={state.sameRelease} />
      </main>

      <SiteFooter />
    </div>
  );
}

/** Which ticks of the dial are lit. */
function litTicks(phase: Phase, fetched: number, chapter: Chapter, left: number): [number, number] {
  switch (phase) {
    case "idle":
    case "failed":
      return [0, 0];
    case "fetching":
      return [0, fetched * 0.6];
    case "starting":
      // The stylesheet takes about as long to get there as the chain to start.
      return [0, 0.97];
    case "ready":
      if (chapter === "asked") return [1 - Math.min(1, left / WAIT), 1];
      return chapter === "over" || chapter === "stolen" ? [1, 1] : [0, 1];
  }
}

/** What the dial says in its middle. */
function Face({
  phase,
  chapter,
  scene,
  left,
  onSkip,
  onRetry,
}: {
  phase: Phase;
  chapter: Chapter;
  scene: Scene | null;
  left: number;
  /** Moves the clock of the chain to the end of the wait: it is this page's own. */
  onSkip: () => void;
  onRetry: () => void;
}) {
  if (phase === "failed") {
    return (
      <Button variant="secondary" onClick={onRetry}>
        Try again
      </Button>
    );
  }
  if (phase === "fetching" || phase === "starting") {
    return <p className={styles.loading}>Starting a Gno.land chain in this page</p>;
  }
  if (chapter === "asked" || chapter === "over") {
    return (
      <div key="clock" className={styles.figure}>
        <span className={styles.clock} role="timer">
          {formatCountdown(left)}
        </span>
        <span className={styles.unit}>{chapter === "asked" ? "to stop you" : "5 GNOT can leave"}</span>
        {chapter === "asked" && (
          <button type="button" className={`${styles.skip} press`} onClick={onSkip}>
            Skip the wait
          </button>
        )}
      </div>
    );
  }
  const amount = scene === null ? "5" : whole(scene.balance);
  return (
    <div key={amount} className={styles.figure}>
      <span className={styles.amount}>{amount}</span>
      <span className={styles.unit}>GNOT in the vault</span>
    </div>
  );
}

/** The vault's answer to the last move: its own words when it refused, in the contract's type. */
function Answer({ entry }: { entry: Entry | null }) {
  return (
    <div className={styles.answer} role="status">
      {entry !== null && (
        <div key={entry.id} className={styles.answerIn}>
          <Verdict entry={entry} />
          {entry.refusal === null ? <p className={styles.ours}>{outcome(entry)}</p> : <p className={styles.theirs}>{entry.refusal}</p>}
        </div>
      )}
    </div>
  );
}

function Verdict({ entry }: { entry: Entry }) {
  // The clock of this chain moved: no transaction, so nothing to accept.
  if (entry.move === "wait") return null;
  const refused = entry.refusal !== null;
  return (
    <span className={`${styles.verdict} ${refused ? styles.refused : entry.side === "owner" ? styles.kept : ""}`}>
      <span aria-hidden="true" />
      {refused ? "Refused" : "Accepted"}
    </span>
  );
}

/** A trick of the thief: one press, and the vault's answer to the last try. */
function Trick({ label, answer, disabled, onClick }: { label: string; answer: Entry | null; disabled: boolean; onClick: () => void }) {
  return (
    <li className={styles.trick} data-tried={answer === null ? undefined : worked(answer) ? "worked" : "failed"}>
      <button type="button" disabled={disabled} onClick={onClick}>
        <span>{label}</span>
        <span className={styles.marks} aria-hidden="true">
          <Icon name="chevron-right" size={16} />
          <Icon name="x" size={16} />
          <Icon name="check" size={16} />
        </span>
      </button>
      {/* On phones, where the dial may be off the screen. */}
      <div className={styles.trickAnswer} aria-hidden="true">
        <p data-ours={answer?.refusal === null || undefined}>{answer === null ? "" : (answer.refusal ?? outcome(answer))}</p>
      </div>
    </li>
  );
}

/** What a wallet holds. */
function Purse({ label, amount }: { label: string; amount: number }) {
  return (
    <p className={styles.purse}>
      <span>{label}</span>
      <span key={amount} className={styles.purseAmount} data-full={amount > 0 || undefined}>
        {whole(amount)} GNOT
      </span>
    </p>
  );
}

/** The same two ways on, at the thumb of a phone. */
function PhoneBar({ ready, chapter, next, act }: { ready: boolean; chapter: Chapter; next: Action; act: (action: Action) => void }) {
  if (!ready) return null;
  const thief = thiefNext(chapter);
  const owner =
    chapter === "asked" || chapter === "over"
      ? { action: "stop" as const, label: "Stop it" }
      : chapter === "stopped"
        ? { action: "rescue" as const, label: "Move them to safety" }
        : null;
  return (
    <div className={`${styles.bar} rim`}>
      <button type="button" className={styles.way} data-next={next === thief.action || undefined} onClick={() => act(thief.action)}>
        <Swap id={thief.label}>{thief.label}</Swap>
        {owner !== null && <span>as the thief</span>}
      </button>
      {owner !== null && (
        <button type="button" className={styles.way} data-next={next === owner.action || undefined} onClick={() => act(owner.action)}>
          <Swap id={owner.label}>{owner.label}</Swap>
          <span>as the owner</span>
        </button>
      )}
    </div>
  );
}

/** Words that change in place. */
function Swap({ id, children }: { id: string; children: ReactNode }) {
  return (
    <span key={id} className={styles.swap}>
      {children}
    </span>
  );
}

/** The page could not run the chain: where to see the real thing instead. */
function Failed() {
  return (
    <div className={styles.failed} role="alert">
      <p>This browser could not run the chain. The same vault is live on mainnet, and the demo video shows it at work.</p>
      <div>
        <TextLink href={VAULT_ON_MAINNET} external>
          The vault
        </TextLink>
        <TextLink href={DEMO_VIDEO} external>
          Demo video
        </TextLink>
      </div>
    </div>
  );
}

/** What the chain of this page recorded, newest first. */
function Blocks({ entries, block }: { entries: readonly Entry[]; block: number | null }) {
  return (
    <section className={styles.blocks} aria-labelledby="blocks-title">
      <div className={styles.blocksHead}>
        <h2 id="blocks-title" className={landing.sectionTitle}>
          Every move was a transaction.
        </h2>
        {block !== null && (
          <p className={styles.height}>
            Block <span key={block}>{block}</span>
          </p>
        )}
      </div>
      <ol className={styles.ledger}>
        {entries.map((entry) => (
          <li key={entry.id}>
            <span className={styles.ledgerBlock}>{entry.block}</span>
            <span className={styles.ledgerKey} data-side={entry.side}>
              {signedWith(entry)}
            </span>
            <span className={styles.ledgerCall}>{entry.call}</span>
            <span className={styles.ledgerAnswer}>
              <Verdict entry={entry} />
              {entry.refusal === null ? <span>{outcome(entry)}</span> : <code>{entry.refusal}</code>}
            </span>
            <span className={styles.ledgerGas}>{entry.gas > 0 ? `${formatNumber(entry.gas)} gas` : ""}</span>
          </li>
        ))}
      </ol>
    </section>
  );
}

/** What was real about it, which is everything but the GNOT. */
function Real({ same, release }: { same: number | null; release: boolean }) {
  return (
    <section className={styles.real} aria-labelledby="real-title">
      <h2 id="real-title" className={landing.sectionTitle}>
        The vault you tried is live on mainnet.
      </h2>
      <dl className={styles.facts}>
        <div>
          <dt>The chain</dt>
          <dd>
            The application of gno.land {CHAIN.gno}, compiled to run in this page. It checked every signature, ran the contracts
            and counted the gas, with no server behind it.
            {release && (
              <span className={styles.same}>
                <Icon name="check" size={16} />
                Mainnet runs the same release.
              </span>
            )}
          </dd>
        </div>
        <div>
          <dt>The contracts</dt>
          <dd>
            The registry and the vault as they are published on Gno.land mainnet.
            {same !== null && (
              <span className={styles.same}>
                <Icon name="check" size={16} />
                This page just compared all {same} files with mainnet.
              </span>
            )}
          </dd>
        </div>
        <div>
          <dt>The signatures</dt>
          <dd>The owner&apos;s come from the library the app uses, and from 24 words made in this page for this round.</dd>
        </div>
      </dl>
      <div className={styles.ways}>
        <ButtonLink href="/vault/">Open a vault of your own</ButtonLink>
        <ButtonLink href={SHARE} external variant="secondary">
          Share on X
        </ButtonLink>
        <div className={styles.links}>
          <TextLink href={VAULT_ON_MAINNET} external>
            The vault on mainnet
          </TextLink>
          {repositoryUrl !== "" && (
            <TextLink href={`${repositoryUrl}/tree/main/practice`} external>
              How the chain runs here
            </TextLink>
          )}
        </div>
      </div>
    </section>
  );
}
