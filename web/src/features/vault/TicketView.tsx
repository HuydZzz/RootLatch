"use client";

import { isLeafUsed, lookup } from "@rootlatch/sdk";
import { type ReactNode, useCallback, useEffect, useId, useRef, useState } from "react";
import { Button, ButtonLink, TextLink } from "@/components/Button";
import buttonStyles from "@/components/Button.module.css";
import { DoneCard } from "@/components/DoneCard";
import { Explain } from "@/components/Explain";
import { FoldCard } from "@/components/FoldCard";
import { FundsNote } from "@/components/FundsNote";
import { InlineError } from "@/components/InlineError";
import { Links } from "@/components/Links";
import { Page } from "@/components/Page";
import { TxStatus } from "@/components/TxStatus";
import {
  type NotificationAccess,
  alertsWanted,
  armSound,
  askNotifications,
  notificationAccess,
  notify,
  onSoundChange,
  ring,
  setAlertsWanted,
  soundReady,
} from "@/lib/alarm";
import { type Estimate, gasPrice, stopEstimate } from "@/lib/fees";
import { formatCountdown, formatDate, formatGnot, formatGnotExact, formatMoment, mediumAddress, shortAddress } from "@/lib/format";
import { network, transactionUrl, vaultPageUrl } from "@/lib/network";
import { useNow } from "@/lib/now";
import {
  type StopTicket,
  type TicketState,
  TicketError,
  checkTicketNetwork,
  forgetTicket,
  keepTicket,
  parseTicket,
  readTicketState,
  savedTickets,
  ticketCall,
} from "@/lib/ticket";
import { useTransaction } from "@/lib/transaction";
import { type Holding, type Pending, readHolding } from "@/lib/vault2";
import { useWallet } from "@/lib/wallet";
import stepStyles from "../shared/steps.module.css";
import styles from "./ticket.module.css";
import vaultStyles from "./vault.module.css";

const TITLE = "Stop ticket";

/** How often the page reads the vault while it stays open, in milliseconds. */
const WATCH_EVERY = 6_000;

/** How often it checks a ticket again, keys and proofs, when the vault did not change. */
const CHECK_EVERY = 60_000;

/** How long a reading of the chain may take before the page says it could not read the vault. */
const READ_TIMEOUT = 10_000;

/** What the title of the tab starts with while a withdrawal waits. */
const WAITING_TITLE = "Withdrawal waiting · ";

/** What a stop does, said before it is sent: it cannot be undone. */
const FOR_GOOD =
  "A stop is for good: the account's wallet key can no longer ask for withdrawals from this vault, and only the 24 words can take GNOT out.";

/** The withdrawals this page rang for, so that each one rings once. */
const rung = new Set<string>();

/** The withdrawals this page showed a notification for, so that each one shows once. */
const notified = new Set<string>();

/** What a person does that lets a browser give a page sound: a tap counts on its release, a click and a key on their press. */
const ARMING_EVENTS = ["pointerdown", "pointerup", "touchend", "click", "keydown"] as const;

/** Why a ticket cannot stop the vault now, or what it can do, in a sentence. */
function stateSentence(state: TicketState, ticket: StopTicket): string {
  switch (state.kind) {
    case "ready":
      return "This ticket can stop the vault now.";
    case "stopped":
      return "The vault is stopped: its wallet key can no longer ask for withdrawals, and only the 24 words can take GNOT out.";
    case "used":
      return "This ticket no longer works: a stop or a withdrawal with the 24 words went through after it was made. The owner can make a new one.";
    case "renewed":
      return "This ticket no longer works: the account renewed its keys after it was made. The owner can make a new one.";
    case "expired":
      return `This ticket expired at the end of ${formatDate(ticket.validUntil)}, UTC. The owner can make a new one.`;
    case "spent":
      return "This ticket no longer works: its one-time key was used. The owner can make a new one.";
    case "no-keys":
      return "Only the key kept for renewing is left on this account, so the vault would refuse the stop. The owner must renew the keys first.";
    case "never-deposited":
      return "This account has nothing in the vault, so there is nothing to stop.";
    case "not-protected":
      return "This account has no commit in the registry.";
    case "not-valid":
      return "This file does not hold a valid stop for this account.";
  }
}

/** What a stop that went through did. */
interface StopOutcome {
  /** The withdrawal it called off. */
  calledOff: Pending | null;
  /** The withdrawal paid out before it landed, which it could not call off. */
  paid: Pending | null;
}

/**
 * What the stop did, from the vault as the page showed it when the stop was
 * asked for, as read again just before it was sent, and as read once it
 * went through. Only a release takes GNOT out of the vault without moving
 * the nonce the ticket was signed for, so a lower balance after the stop
 * means the withdrawal was paid out first.
 */
function outcome(shown: Holding | null, before: Holding | null, after: Holding | null): StopOutcome {
  // The reading closest to the stop tells best what it met.
  const start = before !== null && before.pending !== null ? before : shown;
  const asked = start?.pending ?? null;
  if (start === null || asked === null || after === null) return { calledOff: asked, paid: null };
  return after.balance < start.balance ? { calledOff: null, paid: asked } : { calledOff: asked, paid: null };
}

/** Stop tickets loaded on this device: each watched while the page is open, and sent from any wallet. */
export function TicketView() {
  // null until this device's storage is read: it is not read on the server.
  const [tickets, setTickets] = useState<StopTicket[] | null>(null);
  const [alerts, setAlerts] = useState(false);
  const [sound, setSound] = useState(false);
  const [waiting, setWaiting] = useState<Record<string, boolean>>({});
  // The withdrawal waiting for each account, as a key that changes with the withdrawal.
  const waitingKeys = useRef(new Map<string, string>());
  const [announcement, setAnnouncement] = useState("");

  useEffect(() => {
    setTickets(savedTickets());
    setAlerts(alertsWanted());
    setSound(soundReady());
    return onSoundChange(() => setSound(soundReady()));
  }, []);

  // After a load, the browser lets the page make sound once the person does something on it.
  useEffect(() => {
    if (!alerts || sound) return;
    const arm = () => void armSound();
    for (const name of ARMING_EVENTS) window.addEventListener(name, arm);
    return () => {
      for (const name of ARMING_EVENTS) window.removeEventListener(name, arm);
    };
  }, [alerts, sound]);

  /** Rings for the withdrawals waiting that it did not ring for yet, if the browser lets it. */
  const ringForWaiting = useCallback(() => {
    if (!alertsWanted()) return;
    const due = [...waitingKeys.current.values()].filter((key) => !rung.has(key));
    if (due.length > 0 && ring()) for (const key of due) rung.add(key);
  }, []);

  // A withdrawal asked for while the page could not make sound rings as soon as it can.
  useEffect(() => {
    if (alerts && sound) ringForWaiting();
  }, [alerts, sound, ringForWaiting]);

  // A page left in a tab says in its title when a withdrawal waits.
  const anyWaiting = Object.values(waiting).some(Boolean);
  useEffect(() => {
    const base = document.title.startsWith(WAITING_TITLE) ? document.title.slice(WAITING_TITLE.length) : document.title;
    document.title = anyWaiting ? `${WAITING_TITLE}${base}` : base;
    return () => {
      if (document.title.startsWith(WAITING_TITLE)) document.title = document.title.slice(WAITING_TITLE.length);
    };
  }, [anyWaiting]);

  const onWaiting = useCallback(
    (account: string, pending: Pending | null) => {
      setWaiting((now) => (now[account] === (pending !== null) ? now : { ...now, [account]: pending !== null }));
      if (pending === null) {
        waitingKeys.current.delete(account);
        return;
      }
      const key = `${account} ${pending.amount} ${pending.to} ${pending.releaseAt}`;
      if (waitingKeys.current.get(account) === key) return;
      waitingKeys.current.set(account, key);
      const what = `${formatGnotExact(pending.amount)} from the vault of ${shortAddress(account)} to ${shortAddress(pending.to)}, paid from ${formatMoment(pending.releaseAt)}.`;
      setAnnouncement(`A withdrawal is waiting: ${what}`);
      if (!alertsWanted()) return;
      ringForWaiting();
      if (!notified.has(key)) {
        notified.add(key);
        notify("A withdrawal is waiting", `${what} Open RootLatch to stop it.`, `rootlatch-${account}`);
      }
    },
    [ringForWaiting],
  );

  const reload = () => setTickets(savedTickets());

  if (network.vault2 === "") {
    return (
      <Page title={TITLE}>
        <div className={`${vaultStyles.card} ${vaultStyles.message} rim`}>
          <p className={vaultStyles.messageText}>There is no vault on this network.</p>
        </div>
      </Page>
    );
  }

  return (
    <Page title={TITLE}>
      <Explain title="How a stop ticket works">
        <p>
          A stop ticket is a stop of the vault, signed ahead of time with the 24 words of an account. With the ticket on
          this page, you can stop that vault from any wallet, without the words. A ticket cannot move GNOT.
        </p>
        <p>While this page stays open, it reads the vault every few seconds and shows any withdrawal waiting.</p>
      </Explain>
      {/* Read out at once by screen readers when a withdrawal comes. */}
      <div className="visually-hidden" role="alert">
        {announcement}
      </div>
      {tickets !== null && (
        <div className={styles.stack}>
          {tickets.map((ticket) => (
            <TicketCard
              // A ticket that takes the place of another for the same account gets a card of its own, read afresh.
              key={`${ticket.account}/${ticket.generation}/${ticket.nonce}/${ticket.leaf}/${ticket.validUntil}`}
              ticket={ticket}
              onWaiting={onWaiting}
              onForget={() => {
                forgetTicket(ticket);
                waitingKeys.current.delete(ticket.account);
                setWaiting((now) => {
                  const next = { ...now };
                  delete next[ticket.account];
                  return next;
                });
                reload();
              }}
            />
          ))}
          {tickets.length > 0 && <AlertsCard on={alerts} sound={sound} waiting={anyWaiting} onChange={setAlerts} />}
          <LoadCard
            first={tickets.length === 0}
            onLoaded={(ticket) => {
              keepTicket(ticket);
              reload();
            }}
          />
        </div>
      )}
      <Links>
        <TextLink href="/vault/ticket/make/">Make a stop ticket</TextLink>
        <TextLink href="/vault/">Vault</TextLink>
      </Links>
    </Page>
  );
}

/**
 * Reads a ticket file chosen or dropped, checks it against the network, and
 * hands it on. Only a ticket that can stop the vault now is taken: one that
 * can never work again would take the place of one that does.
 */
function LoadCard({ first, onLoaded }: { first: boolean; onLoaded(ticket: StopTicket): void }) {
  const input = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const [over, setOver] = useState(false);

  const load = async (file: File | undefined) => {
    if (file === undefined || checking) return;
    setError(null);
    setNote(null);
    setChecking(true);
    try {
      const ticket = parseTicket(await file.text());
      checkTicketNetwork(ticket);
      const state = await readTicketState(ticket);
      if (state.kind !== "ready") throw new TicketError(stateSentence(state, ticket));
      const kept = savedTickets().find((other) => other.account === ticket.account);
      if (kept !== undefined && kept.validUntil > ticket.validUntil && (await readTicketState(kept)).kind === "ready") {
        setNote(`The ticket kept here for this account lasts longer, until the end of ${formatDate(kept.validUntil)}, UTC, so it stays.`);
        return;
      }
      onLoaded(ticket);
    } catch (cause) {
      setError(
        cause instanceof TicketError ? cause.message : "The ticket could not be checked against the network. Try again in a moment.",
      );
    } finally {
      setChecking(false);
      if (input.current !== null) input.current.value = "";
    }
  };

  return (
    <FoldCard
      // Once a ticket is here, the card for another starts folded.
      key={first ? "first" : "another"}
      className={`${vaultStyles.card} ${styles.card} ${over ? styles.over : ""} rim`}
      title={first ? "Load a ticket" : "Load another ticket"}
      titleClassName={vaultStyles.label}
      folds={!first}
      onDragOver={(event) => {
        event.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(event) => {
        event.preventDefault();
        setOver(false);
        void load(event.dataTransfer.files[0]);
      }}
    >
      <p className={vaultStyles.checkText}>
        {first ? (
          <>
            Choose the ticket file the owner gave you<span className={styles.broad}>, or drop it here</span>. It is checked against
            the network, then kept on this device.
          </>
        ) : (
          "A ticket for another account goes next to this one. For the same account, the page keeps the ticket that works and lasts longest."
        )}
      </p>
      <input
        ref={input}
        type="file"
        accept=".json,application/json"
        className={styles.file}
        tabIndex={-1}
        aria-label="Ticket file"
        onChange={(event) => void load(event.target.files?.[0])}
      />
      <div className={stepStyles.after24}>
        <Button variant={first ? "primary" : "secondary"} onClick={() => input.current?.click()} disabled={checking}>
          {checking ? "Checking" : "Choose the ticket file"}
        </Button>
      </div>
      {error !== null && (
        <div className={stepStyles.after24}>
          <InlineError>{error}</InlineError>
        </div>
      )}
      {note !== null && <p className={`${vaultStyles.checkText} ${stepStyles.after24}`}>{note}</p>}
    </FoldCard>
  );
}

/** One ticket: the vault it stops, read every few seconds, and the stop, ready to send. */
function TicketCard({
  ticket,
  onWaiting,
  onForget,
}: {
  ticket: StopTicket;
  onWaiting(account: string, pending: Pending | null): void;
  onForget(): void;
}) {
  const wallet = useWallet();
  const { state: tx, run, reset } = useTransaction();
  // undefined while reading for the first time.
  const [holding, setHolding] = useState<Holding | null | undefined>(undefined);
  const [state, setState] = useState<TicketState | undefined>(undefined);
  const [unreadable, setUnreadable] = useState(false);
  // Unix seconds of the last reading that went through.
  const [lastRead, setLastRead] = useState<number | null>(null);
  const [estimate, setEstimate] = useState<Estimate | null>(null);
  const [done, setDone] = useState<StopOutcome | null>(null);
  const seen = useRef({ holding: "", at: 0 });
  const busy = useRef(false);

  const pending = holding?.stopped === false ? holding.pending : null;
  const now = useNow(pending !== null);
  const vaultOf = `vault of ${shortAddress(ticket.account)}`;

  const check = useCallback(async () => {
    if (busy.current) return;
    busy.current = true;
    try {
      // A node that never answers would leave the page on its last reading, saying nothing.
      const options = { signal: AbortSignal.timeout(READ_TIMEOUT) };
      const fresh = await readHolding(ticket.account, options);
      const key = JSON.stringify(fresh);
      if (key !== seen.current.holding || Date.now() - seen.current.at >= CHECK_EVERY) {
        const next = await readTicketState(ticket, fresh, options);
        seen.current = { holding: key, at: Date.now() };
        setHolding(fresh);
        setState(next);
      }
      setUnreadable(false);
      setLastRead(Math.floor(Date.now() / 1000));
    } catch {
      setUnreadable(true);
    } finally {
      busy.current = false;
    }
  }, [ticket]);

  useEffect(() => {
    void check();
    const timer = setInterval(() => void check(), WATCH_EVERY);
    return () => clearInterval(timer);
  }, [check]);

  useEffect(() => {
    onWaiting(ticket.account, pending);
  }, [ticket.account, pending, onWaiting]);

  useEffect(() => {
    let live = true;
    // The price falls back to a known one when the node does not answer in time.
    void gasPrice(AbortSignal.timeout(READ_TIMEOUT)).then((price) => live && setEstimate(stopEstimate(price)));
    return () => {
      live = false;
    };
  }, []);

  /** The ticket's stop went through: its key is spent and the vault is stopped. read gets the vault as read then. */
  const wentThrough = async (read: { holding: Holding | null }): Promise<boolean> => {
    const [record, after] = await Promise.all([lookup(network.rpc, network.registry, ticket.account), readHolding(ticket.account)]);
    read.holding = after;
    return (
      record !== null &&
      record.generation === ticket.generation &&
      isLeafUsed(record, ticket.leaf) &&
      after !== null &&
      after.stopped &&
      after.nonce > ticket.nonce
    );
  };

  const stop = async () => {
    if (estimate === null) return;
    // The vault as the page showed it when the stop was asked for.
    const shown = holding ?? null;
    const before: { holding: Holding | null } = { holding: null };
    const after: { holding: Holding | null } = { holding: null };
    // A copy sent before may have gone through while the page waited for it.
    if (await wentThrough(after).catch(() => false)) {
      setDone(outcome(shown, before.holding, after.holding));
      return;
    }
    const ok = await run({
      cost: estimate.expected,
      async prepare() {
        const current = await readTicketState(ticket);
        if (current.kind !== "ready") throw new Error(stateSentence(current, ticket));
        before.holding = current.holding;
        return { call: ticketCall(ticket), fee: estimate.fee };
      },
      confirm: () => wentThrough(after),
    });
    if (ok) {
      setDone(outcome(shown, before.holding, after.holding));
      seen.current.at = 0;
      void check();
    }
  };

  if (done !== null) {
    return (
      <DoneCard
        actions={
          <>
            <ButtonLink variant="secondary" href={vaultPageUrl(ticket.account)} external>
              View vault page
            </ButtonLink>
            <Button
              variant="secondary"
              onClick={() => {
                reset();
                setDone(null);
              }}
            >
              Done
            </Button>
          </>
        }
      >
        {done.paid !== null
          ? `The withdrawal of ${formatGnotExact(done.paid.amount)} was paid out before the stop went through, so it was not called off. The vault is stopped.`
          : done.calledOff !== null
            ? `The withdrawal of ${formatGnotExact(done.calledOff.amount)} is called off and the vault is stopped.`
            : "The vault is stopped."}{" "}
        Its wallet key can no longer ask for withdrawals: only the 24 words can take GNOT out now.
      </DoneCard>
    );
  }

  const ready = state?.kind === "ready";
  const payer = wallet.status === "connected" && wallet.account !== null && !wallet.wrongNetwork ? wallet.account : null;
  const stopLabel = pending !== null ? "Stop the vault" : "Stop now";
  const facts = (
    <div className={styles.facts}>
      <span>Good until {formatDate(ticket.validUntil)}, end of day UTC</span>
      <span>Signed with one-time key {ticket.leaf}</span>
      <button type="button" className={`${buttonStyles.link} ${styles.plain}`} onClick={onForget} aria-label={`Forget this ticket, ${vaultOf}`}>
        <span className={buttonStyles.linkText}>Forget this ticket</span>
      </button>
    </div>
  );
  const stale = unreadable && (
    <p className={vaultStyles.fieldWarn}>
      The vault could not be read just now.{lastRead !== null ? ` What shows was read at ${formatMoment(lastRead)}.` : ""} Trying again.
    </p>
  );

  const sendArea = ready && (
    <>
      <p className={`${stepStyles.note} ${stepStyles.noteDefault}`}>
        {FOR_GOOD} Any wallet can pay for this
        {payer !== null ? `: ${shortAddress(payer.address)} pays` : ""}
        {estimate !== null ? `, about ${formatGnot(estimate.expected)}.` : "."}
      </p>
      <FundsNote need={estimate !== null ? estimate.expected : null} />
      <div className={stepStyles.after24}>
        {tx.phase !== "idle" ? (
          <TxStatus
            phase={tx.phase}
            {...(tx.reason !== undefined && { reason: tx.reason })}
            href={tx.hash ? transactionUrl(tx.hash) : null}
            onRetry={() => {
              reset();
              void stop();
            }}
          />
        ) : payer === null ? (
          // Connecting is a step of its own: the stop, which is for good, waits for a press that says so.
          <Button
            variant={pending !== null ? "primary" : "secondary"}
            onClick={() => void (wallet.wrongNetwork ? wallet.switchNetwork() : wallet.connect())}
            disabled={wallet.status === "checking"}
          >
            {wallet.wrongNetwork ? "Switch network" : "Connect wallet"}
          </Button>
        ) : (
          <Button
            variant={pending !== null ? "primary" : "secondary"}
            onClick={() => void stop()}
            disabled={estimate === null}
            aria-label={`${stopLabel}, ${vaultOf}`}
          >
            {stopLabel}
          </Button>
        )}
      </div>
    </>
  );

  let heading: string;
  let body: ReactNode;
  if (holding === undefined || state === undefined) {
    heading = `Vault of ${mediumAddress(ticket.account)}`;
    body = <p className={vaultStyles.detail}>{unreadable ? "The vault could not be read. Trying again." : "Reading the vault…"}</p>;
  } else if (pending !== null) {
    const due = pending.releaseAt - now <= 0;
    heading = "Withdrawal waiting";
    body = (
      <>
        <p className={vaultStyles.value}>{formatGnotExact(pending.amount)}</p>
        <p className={vaultStyles.detail}>
          From the vault of{" "}
          <span className={styles.mono} title={ticket.account}>
            {mediumAddress(ticket.account)}
          </span>{" "}
          to{" "}
          <span className={styles.mono} title={pending.to}>
            {mediumAddress(pending.to)}
          </span>
        </p>
        <p className={vaultStyles.when}>
          {due
            ? "The waiting period is over: anyone can release it now. Until someone does, a stop still calls it off."
            : `It can be paid out from ${formatMoment(pending.releaseAt)}, in\u00a0${formatCountdown(pending.releaseAt - now)}.`}
        </p>
        <p className={vaultStyles.warn}>
          {ready
            ? "Did the owner not ask for it? Stop it now."
            : `${stateSentence(state, ticket)} The owner can still stop it with the 24 words.`}
        </p>
        {stale}
        {sendArea}
        {!ready && (
          <div className={stepStyles.after24}>
            <ButtonLink href="/vault/stop/">Stop with the 24 words</ButtonLink>
          </div>
        )}
      </>
    );
  } else {
    heading = holding?.stopped ? "Stopped" : ready ? "Watching" : "Ticket";
    body = (
      <>
        <p className={vaultStyles.value}>{holding !== null ? formatGnot(holding.balance) : "…"}</p>
        <p className={vaultStyles.detail}>
          In the vault of{" "}
          <span className={styles.mono} title={ticket.account}>
            {mediumAddress(ticket.account)}
          </span>
          . {ready ? "No withdrawal is waiting." : stateSentence(state, ticket)}
        </p>
        {stale}
        {sendArea}
      </>
    );
  }

  return (
    <section
      className={`${vaultStyles.card} ${styles.card} ${pending !== null ? styles.alarm : ""} rim`}
      // Each card says which vault it is about, for when the page holds several.
      aria-label={heading.startsWith("Vault of") ? heading : `${heading}, ${vaultOf}`}
    >
      <h2 className={vaultStyles.label}>{heading}</h2>
      {body}
      {facts}
    </section>
  );
}

/** Sound and notifications of the system, when a withdrawal is asked for while the page is open. */
function AlertsCard({
  on,
  sound,
  waiting,
  onChange,
}: {
  on: boolean;
  /** Whether the browser lets the page make sound now. */
  sound: boolean;
  /** Whether a withdrawal waits on one of the vaults: it rings by itself, so turning alerts on does not test the sound. */
  waiting: boolean;
  onChange(on: boolean): void;
}) {
  const headingId = useId();
  const [access, setAccess] = useState<NotificationAccess>("unsupported");
  // After a test notification: whether the browser took it.
  const [tested, setTested] = useState<boolean | null>(null);

  useEffect(() => {
    // Read again when the person comes back: they may have changed the site's settings meanwhile.
    const read = () => setAccess(notificationAccess());
    read();
    document.addEventListener("visibilitychange", read);
    window.addEventListener("focus", read);
    return () => {
      document.removeEventListener("visibilitychange", read);
      window.removeEventListener("focus", read);
    };
  }, []);

  const allow = async () => {
    const next = await askNotifications();
    setAccess(next);
    // One notification right away, so that the person sees how an alert comes, or learns that none can.
    if (next === "granted") {
      setTested(notify("Alerts are on", "A withdrawal asked for will show like this while the stop ticket page stays open.", "rootlatch-alerts-on", false));
    }
  };

  const turnOn = async () => {
    // Started within the press, so that the browser lets the page make sound.
    const sounding = armSound();
    await allow();
    setAlertsWanted(true);
    onChange(true);
    // A short ring, to hear what an alert sounds like.
    if ((await sounding) && !waiting) ring();
  };

  return (
    <section className={`${vaultStyles.card} ${styles.card} rim`} aria-labelledby={headingId}>
      <div className={vaultStyles.head}>
        <h2 id={headingId} className={vaultStyles.label}>
          Alerts
        </h2>
        {on ? (
          <Button
            variant="secondary"
            onClick={() => {
              setAlertsWanted(false);
              setTested(null);
              onChange(false);
            }}
          >
            Turn off
          </Button>
        ) : (
          <Button onClick={() => void turnOn()}>Turn on</Button>
        )}
      </div>
      <p className={vaultStyles.checkText}>
        {on
          ? "On: when a withdrawal is asked for, this page rings and shows a notification."
          : "Turn alerts on to hear a sound and see a notification when a withdrawal is asked for."}{" "}
        The page reads the vault while it stays open. A closed page warns nobody.
      </p>
      {on && !sound && (
        <p className={vaultStyles.fieldWarn}>
          Click or tap anywhere on this page so that it can ring: a browser keeps a page silent until someone does something on it.
        </p>
      )}
      {on && access === "default" && (
        <>
          <p className={vaultStyles.fieldWarn}>Notifications are not allowed for this site yet, so none will show.</p>
          <div className={stepStyles.after24}>
            <Button variant="secondary" onClick={() => void allow()}>
              Allow notifications
            </Button>
          </div>
        </>
      )}
      {on && access === "denied" && (
        <p className={vaultStyles.fieldWarn}>
          This browser blocks notifications from this site: allow them in its settings for the site. The page still rings while it
          is open.
        </p>
      )}
      {on && (access === "unsupported" || (access === "granted" && tested === false)) && (
        <p className={vaultStyles.fieldWarn}>This browser cannot show notifications from this page. The page still rings while it is open.</p>
      )}
      {on && access === "granted" && tested === true && (
        <p className={vaultStyles.checkText}>
          A test notification was just sent. If none showed, let this browser show notifications in the settings of this{" "}
          <span className={styles.broad}>computer</span>
          <span className={styles.narrow}>device</span>.
        </p>
      )}
    </section>
  );
}
