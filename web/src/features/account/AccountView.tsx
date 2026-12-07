"use client";

import { type CommitRecord, bytesToHex, keysLeft, leaves, shortDigest } from "@rootlatch/sdk";
import { type ReactNode, useId, useState } from "react";
import { AddressLine } from "@/components/AddressLine";
import { Button, ButtonLink, TextLink } from "@/components/Button";
import { CopyChip } from "@/components/CopyChip";
import { Icon } from "@/components/icons";
import { Page } from "@/components/Page";
import { formatDate, formatNumber, mediumAddress, plural } from "@/lib/format";
import { accountExplorerUrl, accountPageUrl } from "@/lib/network";
import { useWallet } from "@/lib/wallet";
import styles from "./account.module.css";

const TITLE = "My account";

/** With this many one-time keys left or fewer, the page asks to renew them. */
const FEW_KEYS = 8;

/** What the connected account holds in the registry, and the ways on from there. */
export function AccountView() {
  const wallet = useWallet();
  const account = wallet.status === "connected" ? wallet.account : null;

  // Nothing to say until the wallet answers: no card that is gone a moment later.
  if (wallet.status === "checking") return <Page title={TITLE}>{null}</Page>;

  if (account === null) {
    return (
      <Page title={TITLE}>
        <Message
          action={<Button onClick={() => void wallet.connect()}>Connect wallet</Button>}
        >
          Connect a wallet to see your account.
        </Message>
      </Page>
    );
  }

  const record = wallet.record;
  if (record === undefined) {
    return (
      <Page title={TITLE} width="wide">
        {wallet.readFailed && (
          <Message
            action={
              <Button variant="secondary" onClick={() => void wallet.refresh()}>
                Try again
              </Button>
            }
          >
            This account could not be read from the registry.
          </Message>
        )}
      </Page>
    );
  }

  if (record === null) {
    return (
      <Page title={TITLE} width="wide">
        <AddressLine
          address={account.address}
          text={mediumAddress(account.address)}
          status="not-protected"
          className={styles.addressLine}
        />
        <Message action={<ButtonLink href="/protect/">Protect my account</ButtonLink>}>
          This account is not protected yet.
        </Message>
      </Page>
    );
  }

  return (
    <Page title={TITLE} width="wide">
      <Protected record={record} />
    </Page>
  );
}

function Message({ children, action }: { children: ReactNode; action: ReactNode }) {
  return (
    <div className={`${styles.card} ${styles.message} rim`}>
      <p className={styles.messageText}>{children}</p>
      <div className={styles.messageAction}>{action}</div>
    </div>
  );
}

function Protected({ record }: { record: CommitRecord }) {
  const total = leaves(record.height);
  const left = keysLeft(record);
  const few = left <= FEW_KEYS;
  // Renewing spends one of the keys: with none left, there is no way to.
  const canRenew = left > 0;

  return (
    <>
      {few && (
        <div className={`${styles.card} ${styles.banner} rim`} role="status">
          <Icon name="alert" size={16} className={styles.bannerIcon} />
          <p className={styles.bannerText}>
            {left === 0 ? "No keys left." : `Only ${plural(left, "key", "keys")} left.`}
          </p>
          {canRenew && (
            <ButtonLink href="/renew/" variant="secondary">
              Renew keys
            </ButtonLink>
          )}
        </div>
      )}

      <AddressLine
        address={record.account}
        text={mediumAddress(record.account)}
        status={record.key === null ? "protected" : "bound"}
        className={styles.addressLine}
      />

      <section className={`${styles.card} ${styles.keys} rim`} aria-labelledby="one-time-keys">
        <div className={styles.keysHead}>
          <h2 id="one-time-keys" className={styles.label}>
            One-time keys
          </h2>
          {canRenew && (
            <ButtonLink href="/renew/" variant="secondary">
              Renew keys
            </ButtonLink>
          )}
        </div>
        <p className={styles.usage}>
          {formatNumber(record.usedCount)} of {formatNumber(total)} used
        </p>
        <Meter used={record.usedCount} total={total} few={few} />
      </section>

      <div className={styles.pair}>
        <section className={`${styles.card} ${styles.fact} rim`} aria-labelledby="new-key">
          <h2 id="new-key" className={styles.label}>
            New key
          </h2>
          {record.key === null ? (
            <p className={`${styles.value} ${styles.none}`}>None yet</p>
          ) : (
            <>
              <p className={styles.value}>{record.key.type}</p>
              <p className={styles.detail}>{record.key.size} bytes</p>
              <div className={styles.fingerprint}>
                <CopyChip value={record.key.sha256} text={shortDigest(record.key.sha256)} label="SHA-256 of the new key" />
              </div>
            </>
          )}
        </section>

        <section className={`${styles.card} ${styles.fact} rim`} aria-labelledby="registered">
          <h2 id="registered" className={styles.label}>
            Registered
          </h2>
          <p className={styles.value}>{formatDate(record.registeredTime)}</p>
          <p className={styles.detail}>Block {formatNumber(record.registeredAt)}</p>
          <p className={styles.detail}>Renewed {plural(record.generation, "time", "times")}</p>
        </section>
      </div>

      <Details record={record} />

      <div className={styles.links}>
        <TextLink href={accountPageUrl(record.account)} external>
          Public page
        </TextLink>
        <TextLink href={accountExplorerUrl(record.account)} external>
          View on chain
        </TextLink>
      </div>
    </>
  );
}

/**
 * The one-time keys as a row of segments, those spent first. It repeats the
 * line above it for the eye only. Past 64 keys, a segment stands for several.
 */
function Meter({ used, total, few }: { used: number; total: number; few: boolean }) {
  const count = Math.min(total, 64);
  const spent = used === 0 ? 0 : Math.max(1, Math.round((used / total) * count));
  return (
    <div className={`${styles.meter} ${few ? styles.meterFew : ""}`} aria-hidden="true">
      {Array.from({ length: count }, (_, i) => (
        <span key={i} className={`${styles.segment} ${i < spent ? styles.spent : ""}`} />
      ))}
    </div>
  );
}

function Details({ record }: { record: CommitRecord }) {
  const [open, setOpen] = useState(false);
  const panel = useId();
  const sha = bytesToHex(record.rootSHA256);
  const keccak = bytesToHex(record.rootKeccak256);
  return (
    <section className={`${styles.card} ${styles.details} ${open ? styles.open : ""} rim`}>
      <h2 className={styles.detailsHeading}>
        <button
          type="button"
          className={styles.summary}
          aria-expanded={open}
          aria-controls={panel}
          onClick={() => setOpen((value) => !value)}
        >
          <span>Details</span>
          <Icon name="chevron-down" size={16} className={styles.chevron} />
        </button>
      </h2>
      <div id={panel} className={styles.panel} inert={!open}>
        <div className={styles.panelInner}>
          <div className={styles.rows}>
            <div className={styles.row}>
              <span className={styles.rowLabel}>SHA-256 root</span>
              <CopyChip value={sha} text={shortDigest(sha)} label="SHA-256 root" />
            </div>
            <div className={styles.row}>
              <span className={styles.rowLabel}>Keccak-256 root</span>
              <CopyChip value={keccak} text={shortDigest(keccak)} label="Keccak-256 root" />
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
