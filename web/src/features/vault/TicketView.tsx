"use client";

import { isLeafUsed, lookup } from "@rootlatch/sdk";
import { type ReactNode, useCallback, useEffect, useId, useRef, useState } from "react";
import { Button, ButtonLink, TextLink } from "@/components/Button";
import buttonStyles from "@/components/Button.module.css";
import { DoneCard } from "@/components/DoneCard";
import { FundsNote } from "@/components/FundsNote";
import { InlineError } from "@/components/InlineError";
import { Page } from "@/components/Page";
import { TxStatus } from "@/components/TxStatus";
import {
  type NotificationAccess,
  alertsWanted,
  armSound,
  askNotifications,
  notificationAccess,
  notify,
  ring,
  setAlertsWanted,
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

/** What the title of the tab starts with while a withdrawal waits. */
const WAITING_TITLE = "Withdrawal waiting · ";

/** What a stop does, said before it is sent: it cannot be undone. */
const FOR_GOOD =
  "A stop is for good: the account's wallet key can no longer ask for withdrawals from this vault, and only the 24 words can take GNOT out.";

/** The withdrawals this page rang for, so that each one rings once. */
const rung = new Set<string>();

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
      return `This ticket expired at the end of ${formatDate(ticket.validUntil)}. The owner can make a new one.`;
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

/** Stop tickets loaded on this device: each watched while the page is open, and sent from any wallet. */
export function TicketView() {
  // null until this device's storage is read: it is not read on the server.
  const [tickets, setTickets] = useState<StopTicket[] | null>(null);
  const [alerts, setAlerts] = useState(false);
  const [waiting, setWaiting] = useState<Record<string, boolean>>({});

  useEffect(() => {
    setTickets(savedTickets());
    setAlerts(alertsWanted());
  }, []);

  // After a reload, the browser lets the page make sound again once the person does something on it.
  useEffect(() => {
    if (!alerts) return;
    const arm = () => armSound();
    window.addEventListener("pointerdown", arm, { once: true });
    window.addEventListener("keydown", arm, { once: true });
    return () => {
      window.removeEventListener("pointerdown", arm);
      window.removeEventListener("keydown", arm);
    };
  }, [alerts]);

  // A page left in a tab says in its title when a withdrawal waits.
  const anyWaiting = Object.values(waiting).some(Boolean);
  useEffect(() => {
    const base = document.title.startsWith(WAITING_TITLE) ? document.title.slice(WAITING_TITLE.length) : document.title;
    document.title = anyWaiting ? `${WAITING_TITLE}${base}` : base;
    return () => {
      if (document.title.startsWith(WAITING_TITLE)) document.title = document.title.slice(WAITING_TITLE.length);
    };
  }, [anyWaiting]);

  const onWaiting = useCallback((account: string, pending: Pending | null) => {
    setWaiting((now) => (now[account] === (pending !== null) ? now : { ...now, [account]: pending !== null }));
    if (pending === null) return;
    const key = `${account} ${pending.amount} ${pending.to} ${pending.releaseAt}`;
    if (rung.has(key)) return;
    rung.add(key);
    if (!alertsWanted()) return;
    ring();
    notify(
      "A withdrawal is waiting",
      `${formatGnotExact(pending.amount)} from the vault of ${shortAddress(account)} to ${shortAddress(pending.to)}, paid from ${formatMoment(pending.releaseAt)}. Open RootLatch to stop it.`,
      `rootlatch-${account}`,
    );
  }, []);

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
      <div className={vaultStyles.intro}>
        <p>
          A stop ticket is a stop of the vault, signed ahead of time with the 24 words of an account. With the ticket on
          this page, you can stop that vault from any wallet, without the words. A ticket cannot move GNOT.
        </p>
        <p>While this page stays open, it reads the vault every few seconds and shows any withdrawal waiting.</p>
      </div>
      {tickets !== null && (
        <div className={styles.stack}>
          {tickets.map((ticket) => (
            <TicketCard
              key={ticket.account}
              ticket={ticket}
              onWaiting={onWaiting}
              onForget={() => {
                forgetTicket(ticket);
                setWaiting((now) => {
                  const next = { ...now };
                  delete next[ticket.account];
                  return next;
                });
                reload();
              }}
            />
          ))}
          {tickets.length > 0 && <AlertsCard on={alerts} onChange={setAlerts} />}
          <LoadCard
            first={tickets.length === 0}
            onLoaded={(ticket) => {
              keepTicket(ticket);
              reload();
            }}
          />
        </div>
      )}
      <div className={vaultStyles.links}>
        <TextLink href="/vault/ticket/make/">Make a stop ticket</TextLink>
        <TextLink href="/vault/">Vault</TextLink>
      </div>
    </Page>
  );
}

/** Reads a ticket file chosen or dropped, checks it against the network, and hands it on. */
function LoadCard({ first, onLoaded }: { first: boolean; onLoaded(ticket: StopTicket): void }) {
  const input = useRef<HTMLInputElement>(null);
  const headingId = useId();
  const [error, setError] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const [over, setOver] = useState(false);

  const load = async (file: File | undefined) => {
    if (file === undefined || checking) return;
    setError(null);
    setChecking(true);
    try {
      const ticket = parseTicket(await file.text());
      checkTicketNetwork(ticket);
      const state = await readTicketState(ticket);
      if (state.kind === "not-valid" || state.kind === "not-protected") throw new TicketError(stateSentence(state, ticket));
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
    <section
      className={`${vaultStyles.card} ${styles.card} ${over ? styles.over : ""} rim`}
      aria-labelledby={headingId}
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
      <h2 id={headingId} className={vaultStyles.label}>
        {first ? "Load a ticket" : "Load another ticket"}
      </h2>
      <p className={vaultStyles.checkText}>
        {first
          ? "Choose the ticket file the owner gave you, or drop it here. It is checked against the network, then kept on this device."
          : "A ticket for another account goes next to this one. A newer ticket for the same account takes the place of the old one."}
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
    </section>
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
  const headingId = useId();
  const { state: tx, run, reset } = useTransaction();
  // undefined while reading for the first time.
  const [holding, setHolding] = useState<Holding | null | undefined>(undefined);
  const [state, setState] = useState<TicketState | undefined>(undefined);
  const [unreadable, setUnreadable] = useState(false);
  const [estimate, setEstimate] = useState<Estimate | null>(null);
  const [done, setDone] = useState<{ calledOff: Pending | null } | null>(null);
  const seen = useRef({ holding: "", at: 0 });
  const busy = useRef(false);

  const pending = holding?.stopped === false ? holding.pending : null;
  const now = useNow(pending !== null);

  const check = useCallback(async () => {
    if (busy.current) return;
    busy.current = true;
    try {
      const fresh = await readHolding(ticket.account);
      const key = JSON.stringify(fresh);
      if (key !== seen.current.holding || Date.now() - seen.current.at >= CHECK_EVERY) {
        const next = await readTicketState(ticket, fresh);
        seen.current = { holding: key, at: Date.now() };
        setHolding(fresh);
        setState(next);
      }
      setUnreadable(false);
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
    void gasPrice().then((price) => live && setEstimate(stopEstimate(price)));
    return () => {
      live = false;
    };
  }, []);

  /** The ticket's stop went through: its key is spent and the vault is stopped. */
  const wentThrough = async (): Promise<boolean> => {
    const [record, after] = await Promise.all([lookup(network.rpc, network.registry, ticket.account), readHolding(ticket.account)]);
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
    const calledOff = pending;
    // A copy sent before may have gone through while the page waited for it.
    if (await wentThrough().catch(() => false)) {
      setDone({ calledOff });
      return;
    }
    const ok = await run({
      cost: estimate.expected,
      async prepare() {
        const current = await readTicketState(ticket);
        if (current.kind !== "ready") throw new Error(stateSentence(current, ticket));
        return { call: ticketCall(ticket), fee: estimate.fee };
      },
      confirm: wentThrough,
    });
    if (ok) {
      setDone({ calledOff });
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
        {done.calledOff !== null
          ? `The withdrawal of ${formatGnotExact(done.calledOff.amount)} is called off and the vault is stopped.`
          : "The vault is stopped."}{" "}
        Its wallet key can no longer ask for withdrawals: only the 24 words can take GNOT out now.
      </DoneCard>
    );
  }

  const ready = state?.kind === "ready";
  const payer = wallet.status === "connected" && wallet.account !== null && !wallet.wrongNetwork ? wallet.account : null;
  const facts = (
    <div className={styles.facts}>
      <span>Good until {formatDate(ticket.validUntil)}, end of day UTC</span>
      <span>Signed with one-time key {ticket.leaf}</span>
      <button type="button" className={`${buttonStyles.link} ${styles.plain}`} onClick={onForget}>
        <span className={buttonStyles.linkText}>Forget this ticket</span>
      </button>
    </div>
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
        {tx.phase === "idle" ? (
          <Button
            variant={pending !== null ? "primary" : "secondary"}
            onClick={() => void stop()}
            disabled={estimate === null || wallet.status === "checking"}
          >
            {payer === null ? "Connect wallet" : pending !== null ? "Stop the vault" : "Stop now"}
          </Button>
        ) : (
          <TxStatus
            phase={tx.phase}
            {...(tx.reason !== undefined && { reason: tx.reason })}
            href={tx.hash ? transactionUrl(tx.hash) : null}
            onRetry={() => {
              reset();
              void stop();
            }}
          />
        )}
      </div>
    </>
  );

  let body: ReactNode;
  if (holding === undefined || state === undefined) {
    body = (
      <>
        <h2 id={headingId} className={vaultStyles.label}>
          Vault of {mediumAddress(ticket.account)}
        </h2>
        <p className={vaultStyles.detail}>{unreadable ? "The vault could not be read. Trying again." : "Reading the vault…"}</p>
      </>
    );
  } else if (pending !== null) {
    const due = pending.releaseAt - now <= 0;
    body = (
      <>
        <h2 id={headingId} className={vaultStyles.label}>
          Withdrawal waiting
        </h2>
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
            : `It can be paid out from ${formatMoment(pending.releaseAt)}, in ${formatCountdown(pending.releaseAt - now)}.`}
        </p>
        <p className={vaultStyles.warn}>
          {ready
            ? "Did the owner not ask for it? Stop it now."
            : `${stateSentence(state, ticket)} The owner can still stop it with the 24 words.`}
        </p>
        {sendArea}
        {!ready && (
          <div className={stepStyles.after24}>
            <ButtonLink href="/vault/stop/">Stop with the 24 words</ButtonLink>
          </div>
        )}
      </>
    );
  } else {
    const label = holding?.stopped ? "Stopped" : ready ? "Watching" : "Ticket";
    body = (
      <>
        <h2 id={headingId} className={vaultStyles.label}>
          {label}
        </h2>
        <p className={vaultStyles.value}>{holding !== null ? formatGnot(holding.balance) : "…"}</p>
        <p className={vaultStyles.detail}>
          In the vault of{" "}
          <span className={styles.mono} title={ticket.account}>
            {mediumAddress(ticket.account)}
          </span>
          . {ready ? "No withdrawal is waiting." : stateSentence(state, ticket)}
        </p>
        {unreadable && <p className={vaultStyles.fieldWarn}>The vault could not be read just now. Trying again.</p>}
        {sendArea}
      </>
    );
  }

  return (
    <section className={`${vaultStyles.card} ${styles.card} ${pending !== null ? styles.alarm : ""} rim`} aria-labelledby={headingId}>
      {body}
      {facts}
    </section>
  );
}

/** Sound and notifications of the system, when a withdrawal is asked for while the page is open. */
function AlertsCard({ on, onChange }: { on: boolean; onChange(on: boolean): void }) {
  const headingId = useId();
  const [access, setAccess] = useState<NotificationAccess>("unsupported");
  useEffect(() => setAccess(notificationAccess()), []);

  const turnOn = async () => {
    armSound();
    setAccess(await askNotifications());
    setAlertsWanted(true);
    onChange(true);
    ring();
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
      {on && access === "denied" && (
        <p className={vaultStyles.fieldWarn}>This browser blocks notifications from this site. The page still rings while it is open.</p>
      )}
      {on && access === "unsupported" && (
        <p className={vaultStyles.fieldWarn}>This browser cannot show notifications. The page still rings while it is open.</p>
      )}
    </section>
  );
}
