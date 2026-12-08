"use client";

import { type CommitRecord, Journal, type Kit, LookupError, QueryError, lookup } from "@rootlatch/sdk";
import { useRouter } from "next/navigation";
import { useEffect, useId, useState } from "react";
import { Button, ButtonLink } from "@/components/Button";
import { DoneCard } from "@/components/DoneCard";
import fieldStyles from "@/components/Field.module.css";
import { InlineError } from "@/components/InlineError";
import { Page } from "@/components/Page";
import { Summary } from "@/components/Summary";
import { Working } from "@/components/Working";
import { afterPaint } from "@/lib/accounts";
import { formatDate, formatGnotExact, formatMoment, shortAddress } from "@/lib/format";
import { network } from "@/lib/network";
import {
  DEFAULT_TICKET_DAYS,
  type StopTicket,
  TICKET_PERIODS,
  keepTicket,
  makeTicket,
  ticketDeadline,
  ticketFile,
  ticketFileName,
} from "@/lib/ticket";
import { NoVault } from "@/lib/vault";
import { type Holding, readHolding } from "@/lib/vault2";
import { useWallet } from "@/lib/wallet";
import { AccountStep } from "../shared/AccountStep";
import styles from "../shared/steps.module.css";
import { WordsStep } from "../shared/WordsStep";
import vaultStyles from "./vault.module.css";

const STEPS = ["Account", "Words", "Ticket"] as const;
const TITLES = ["Make a stop ticket", "Enter the 24 words", "Make the ticket", "Ticket made"] as const;

const nowSeconds = () => Math.floor(Date.now() / 1000);

/** Hands a file to the browser, which saves it with the person's other downloads. */
function download(name: string, text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: "application/json" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** Signs a stop of the vault ahead of time with one of the account's one-time keys, and saves it as a file. */
export function MakeTicketFlow() {
  const wallet = useWallet();
  const connected = wallet.status === "connected" && wallet.account !== null ? wallet.account.address : "";
  const [step, setStep] = useState(0);
  const [record, setRecord] = useState<CommitRecord | null>(null);
  const [kit, setKit] = useState<Kit | null>(null);
  const [made, setMade] = useState<StopTicket | null>(null);

  const restart = () => {
    setStep(0);
    setRecord(null);
    setKit(null);
    setMade(null);
  };

  if (network.vault2 === "") {
    return (
      <Page title={TITLES[0]}>
        <InlineError>There is no vault on this network.</InlineError>
      </Page>
    );
  }

  return (
    <Page title={TITLES[step] ?? TITLES[0]} steps={{ labels: STEPS, current: step }}>
      {step === 0 && (
        <>
          <p className={`${styles.note} ${styles.noteDefault} ${vaultStyles.gateNote}`}>
            A stop ticket lets you, or someone you trust, stop a withdrawal from your vault without your 24 words: from any
            wallet, with the ticket file alone. It cannot move GNOT.
          </p>
          <AccountStep
            initialAddress={connected}
            minKeys={2}
            tooFewKeys="Only the key kept for renewing is left. Renew the keys first, then make a ticket."
            onContinue={(found) => {
              setRecord(found);
              setStep(1);
            }}
          />
        </>
      )}
      {step === 1 && record !== null && (
        <WordsGate
          record={record}
          onRestart={restart}
          onContinue={(secret) => {
            setKit(secret);
            setStep(2);
          }}
        />
      )}
      {step === 2 && record !== null && kit !== null && (
        <TicketStep
          record={record}
          kit={kit}
          onDone={(ticket) => {
            setMade(ticket);
            // The one-time keys are not needed once the ticket is signed: they leave memory.
            setKit(null);
            setStep(3);
          }}
          onRestart={restart}
        />
      )}
      {step === 3 && made !== null && <TicketMade ticket={made} />}
    </Page>
  );
}

/** The vault must hold something for the account, unstopped, before the words are asked for. */
function WordsGate({ record, onContinue, onRestart }: { record: CommitRecord; onContinue(kit: Kit): void; onRestart(): void }) {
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

  const again = (
    <div className={styles.actions}>
      <Button variant="secondary" onClick={onRestart}>
        Start again
      </Button>
    </div>
  );

  if (unreadable !== null) {
    return (
      <>
        <InlineError>{unreadable}</InlineError>
        {again}
      </>
    );
  }
  if (holding === undefined) return <Working>Reading the vault…</Working>;
  if (holding === null) {
    return (
      <>
        <InlineError>This account never deposited in the vault, so a ticket would have nothing to stop.</InlineError>
        {again}
      </>
    );
  }
  if (holding.stopped) {
    return (
      <>
        <p className={vaultStyles.checkText}>
          This vault is stopped already, so a ticket would have nothing to stop. Only your 24 words can take GNOT out.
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
          ? `Waiting now: ${formatGnotExact(pending.amount)} to ${shortAddress(pending.to)}, paid from ${formatMoment(pending.releaseAt)}. If you did not ask for it, stop it now with your 24 words instead.`
          : "Once sent, the ticket stops this vault: any withdrawal waiting is called off, and your wallet key can ask for no more."}
      </p>
      <WordsStep record={record} onContinue={(secret) => onContinue(secret.kit)} />
    </>
  );
}

/** What went wrong while making the ticket, in words a person can act on. */
function explain(cause: unknown): string {
  if (cause instanceof NoVault) return "There is no vault on this network yet.";
  // A node that did not answer, or answered something else than expected.
  if (cause instanceof QueryError || cause instanceof LookupError || cause instanceof TypeError) {
    return "The network could not be read. Try again in a moment.";
  }
  if (!(cause instanceof Error)) return "Something went wrong.";
  const message = cause.message;
  if (/kept for a rotation/i.test(message)) return "Only the key kept for renewing is left. Renew the keys first.";
  if (/journal .* damaged/i.test(message)) return "This browser's record of the one-time keys it used is damaged, so it cannot sign safely.";
  return message.endsWith(".") ? message : `${message}.`;
}

/** The ticket, signed: the file to give, and the stop ticket page to watch from. */
function TicketMade({ ticket }: { ticket: StopTicket }) {
  const router = useRouter();
  return (
    <DoneCard
      actions={
        <>
          <Button onClick={() => download(ticketFileName(ticket), ticketFile(ticket))}>Download again</Button>
          <Button
            variant="secondary"
            onClick={() => {
              keepTicket(ticket);
              router.push("/vault/ticket/");
            }}
          >
            Watch from this device
          </Button>
          <ButtonLink variant="secondary" href="/vault/">
            Done
          </ButtonLink>
        </>
      }
    >
      The ticket is in your downloads, good until the end of {formatDate(ticket.validUntil)}, UTC. Give it to someone you
      trust, or keep it on another device: whoever loads it on the stop ticket page can stop this vault from any wallet.
    </DoneCard>
  );
}

function TicketStep({
  record,
  kit,
  onDone,
  onRestart,
}: {
  record: CommitRecord;
  kit: Kit;
  onDone(ticket: StopTicket): void;
  onRestart(): void;
}) {
  const periodId = useId();
  const [days, setDays] = useState(DEFAULT_TICKET_DAYS);
  // restart: the only way on is to start again from the account.
  const [error, setError] = useState<{ text: string; restart: boolean } | null>(null);
  const [making, setMaking] = useState(false);
  const until = ticketDeadline(nowSeconds(), days);

  const make = async () => {
    if (making) return;
    setMaking(true);
    setError(null);
    try {
      const [fresh, holding] = await Promise.all([lookup(network.rpc, network.registry, record.account), readHolding(record.account)]);
      if (fresh === null || fresh.generation !== record.generation) {
        setError({ text: "The keys of this account changed since you started, so the words you entered no longer sign for it.", restart: true });
        return;
      }
      if (holding === null) throw new Error("This account never deposited in the vault.");
      if (holding.stopped) throw new Error("This vault is stopped already, so a ticket would have nothing to stop.");
      await afterPaint();
      const made = makeTicket({ record: fresh, kit, journal: new Journal(window.localStorage), nonce: holding.nonce, days });
      // The vault is not stopped, so this ticket's own stop did not land: something else spent its key.
      if (made.landed) {
        setError({
          text: "Another device used the one-time key this ticket would be signed with. Choose another period, or make the ticket again after midnight UTC.",
          restart: false,
        });
        return;
      }
      download(ticketFileName(made.ticket), ticketFile(made.ticket));
      onDone(made.ticket);
    } catch (cause) {
      setError({ text: explain(cause), restart: false });
    } finally {
      setMaking(false);
    }
  };

  return (
    <div>
      <label className={fieldStyles.label} htmlFor={periodId}>
        Good for
      </label>
      <select
        id={periodId}
        className={`${fieldStyles.input} ${vaultStyles.select}`}
        value={days}
        onChange={(event) => setDays(Number(event.target.value))}
        disabled={making}
      >
        {TICKET_PERIODS.map((period) => (
          <option key={period.days} value={period.days}>
            {period.label}
          </option>
        ))}
      </select>
      <div className={styles.after24}>
        <Summary
          rows={[
            { label: "Account", value: shortAddress(record.account), title: record.account },
            { label: "Good until", value: `${formatDate(until)}, end of day UTC` },
            { label: "It can", value: "Stop this vault, sent from any wallet" },
          ]}
        />
      </div>
      <p className={`${styles.note} ${styles.noteDefault}`}>
        Whoever holds the ticket can stop this vault without your words. It cannot move GNOT. It stops working once a stop
        or a withdrawal with your 24 words goes through, once you renew your keys, or after its last day. Making it sends
        nothing and costs nothing: it is signed on this device.
      </p>
      {error !== null && (
        <div className={styles.after24}>
          <InlineError>{error.text}</InlineError>
        </div>
      )}
      <div className={styles.after24}>
        {error?.restart ? (
          <Button onClick={onRestart}>Start again</Button>
        ) : (
          <Button onClick={() => void make()} disabled={making}>
            {making ? "Making" : "Make the ticket"}
          </Button>
        )}
      </div>
    </div>
  );
}
