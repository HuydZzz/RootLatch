"use client";

import { type CommitRecord, type LatestEntry, latest, leaves, shortDigest } from "@rootlatch/sdk";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { AddressLine } from "@/components/AddressLine";
import { Button } from "@/components/Button";
import fieldStyles from "@/components/Field.module.css";
import { InlineError } from "@/components/InlineError";
import { KeyMeter } from "@/components/KeyMeter";
import { Page } from "@/components/Page";
import { type AccountCheck, checkAccount } from "@/lib/accounts";
import { formatDate, formatNumber, shortAddress } from "@/lib/format";
import { network } from "@/lib/network";
import styles from "./lookup.module.css";

const COPIED_FOR = 1600;

/** The link that opens this page on an account. */
function lookupLink(address: string): string {
  return `${window.location.origin}/lookup/?address=${encodeURIComponent(address)}`;
}

/** Anyone's account, as the registry holds it, and the accounts that registered last. */
export function LookupView() {
  const inputId = useId();
  const errorId = useId();
  const [address, setAddress] = useState("");
  const [result, setResult] = useState<AccountCheck | null>(null);
  const [searching, setSearching] = useState(false);
  const ticket = useRef(0);

  const search = useCallback(async (value: string) => {
    const query = value.trim();
    if (query === "") return;
    const mine = ++ticket.current;
    setSearching(true);
    const found = await checkAccount(query);
    if (mine !== ticket.current) return;
    setResult(found);
    setSearching(false);
    // The address of an account found goes in the link, to share or come back to.
    const url = found.kind === "found" ? `?address=${encodeURIComponent(found.record.account)}` : window.location.pathname;
    window.history.replaceState(null, "", url);
  }, []);

  // An address in the link is looked up straight away.
  useEffect(() => {
    const given = new URLSearchParams(window.location.search).get("address");
    if (given === null || given.trim() === "") return;
    setAddress(given);
    void search(given);
  }, [search]);

  let error: string | null = null;
  if (result?.kind === "not-protected") error = "This account is not protected.";
  else if (result?.kind === "invalid") error = "This is not a valid address.";
  else if (result?.kind === "unreachable") error = "The network did not answer. Try again in a moment.";

  return (
    <Page title="Look up an address" width="wide">
      <form
        className={styles.search}
        role="search"
        onSubmit={(event) => {
          event.preventDefault();
          void search(address);
        }}
      >
        <label className="visually-hidden" htmlFor={inputId}>
          Address to look up
        </label>
        <input
          id={inputId}
          className={`${fieldStyles.input} ${fieldStyles.prominent} ${fieldStyles.mono} ${styles.input} ${error !== null ? fieldStyles.invalid : ""}`}
          value={address}
          placeholder="g1…"
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="none"
          spellCheck={false}
          aria-invalid={error !== null || undefined}
          aria-describedby={error !== null ? errorId : undefined}
          onChange={(event) => {
            setAddress(event.target.value);
            if (result !== null && result.kind !== "found") setResult(null);
          }}
        />
        <Button type="submit" disabled={address.trim() === "" || searching}>
          Look up
        </Button>
      </form>

      {error !== null && (
        <div className={styles.error}>
          <InlineError id={errorId}>{error}</InlineError>
        </div>
      )}
      {result?.kind === "found" && <Result record={result.record} />}

      <Latest
        onPick={(account) => {
          setAddress(account);
          void search(account);
        }}
      />
    </Page>
  );
}

function Result({ record }: { record: CommitRecord }) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const card = useRef<HTMLElement>(null);
  const total = leaves(record.height);

  // An account picked further down the page shows above what was pressed: bring it into view.
  useEffect(() => {
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    card.current?.scrollIntoView({ block: "nearest", behavior: still ? "auto" : "smooth" });
  }, [record]);

  useEffect(
    () => () => {
      if (timer.current !== null) clearTimeout(timer.current);
    },
    [],
  );

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(lookupLink(record.account));
    } catch {
      return;
    }
    setCopied(true);
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = setTimeout(() => setCopied(false), COPIED_FOR);
  };

  return (
    <section ref={card} className={`${styles.card} ${styles.result} rim`} aria-label="Result">
      <div className={styles.resultHead}>
        <AddressLine
          address={record.account}
          text={shortAddress(record.account)}
          status={record.key === null ? "protected" : "bound"}
        />
        <button type="button" className={`${styles.copyLink} press`} onClick={() => void copy()}>
          {copied ? "Copied" : "Copy link"}
        </button>
      </div>
      <div className={styles.meter}>
        <KeyMeter used={record.usedCount} total={total} />
      </div>
      {/* One sentence on wide screens, a row for each fact on phones. */}
      <p className={styles.facts}>
        <span className={styles.fact}>
          <span className={styles.factValue}>
            {formatNumber(record.usedCount)} of {formatNumber(total)}
          </span>{" "}
          <span className={styles.factLabel}>keys used</span>
        </span>
        <span className={styles.between}> · </span>
        <span className={styles.fact}>
          <span className={styles.factLabel}>Registered</span>{" "}
          <span className={styles.factValue}>{formatDate(record.registeredTime)}</span>
        </span>
      </p>
      <p className={styles.newKey}>
        <span className={styles.newKeyLabel}>New key</span>
        {record.key === null ? (
          <span className={styles.none}>None yet</span>
        ) : (
          <span>
            {record.key.type} · {shortDigest(record.key.sha256)}
          </span>
        )}
      </p>
    </section>
  );
}

function Latest({ onPick }: { onPick(account: string): void }) {
  const [entries, setEntries] = useState<LatestEntry[] | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let live = true;
    latest(network.rpc, network.registry).then(
      (found) => live && setEntries(found),
      () => live && setFailed(true),
    );
    return () => {
      live = false;
    };
  }, []);

  return (
    <section className={styles.latest} aria-labelledby="latest">
      <h2 id="latest" className={styles.latestTitle}>
        Latest
      </h2>
      <div className={`${styles.card} ${styles.table} rim`} role="table" aria-labelledby="latest">
        <div className={`${styles.row} ${styles.head}`} role="row">
          <span className={styles.rank} role="columnheader">
            #
          </span>
          <span role="columnheader">Account</span>
          <span role="columnheader">Keys used</span>
          <span role="columnheader">New key</span>
        </div>
        {(entries === null || entries.length === 0) && (
          <div className={styles.row} role="row">
            <span className={styles.empty} role="cell">
              {failed ? "The registry could not be read." : entries === null ? "Loading" : "No account is protected yet."}
            </span>
          </div>
        )}
        {entries?.map((entry) => (
          <div key={entry.account} className={styles.row} role="row">
            <span className={styles.rank} role="cell">
              {entry.rank}
            </span>
            <span className={styles.accountCell} role="cell">
              <button type="button" className={styles.account} title={entry.account} onClick={() => onPick(entry.account)}>
                {shortAddress(entry.account)}
              </button>
            </span>
            {/* Phones show no headings over the rows, so each cell says what it is. */}
            <span className={`${styles.usedCell} ${styles.secondary}`} role="cell">
              {formatNumber(entry.usedCount)} of {formatNumber(leaves(entry.height))}
              <span className={styles.narrow}> keys used</span>
            </span>
            <span className={`${styles.keyCell} ${entry.keyType === null ? styles.secondary : ""}`} role="cell">
              {entry.keyType ?? (
                <>
                  <span className={styles.broad}>None</span>
                  <span className={styles.narrow}>No new key</span>
                </>
              )}
            </span>
          </div>
        ))}
      </div>
    </section>
  );
}
