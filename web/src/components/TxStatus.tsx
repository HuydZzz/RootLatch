import { Button } from "./Button";
import { Icon } from "./icons";
import styles from "./TxStatus.module.css";

export type TxPhase = "waiting" | "sending" | "done" | "failed";

interface TxStatusProps {
  phase: TxPhase;
  /** Why it failed, in a sentence. */
  reason?: string;
  /** Where the transaction can be seen, once done. */
  href?: string | null;
  onRetry?(): void;
}

const TITLES: Record<TxPhase, string> = {
  waiting: "Waiting for your wallet",
  sending: "Sending",
  done: "Done",
  failed: "Failed",
};

/** Where a transaction stands, from the wallet prompt to the block. */
export function TxStatus({ phase, reason, href, onRetry }: TxStatusProps) {
  return (
    <div className={`${styles.card} rim ${styles[phase]}`} role="status" aria-live="polite">
      <span className={styles.badge}>
        {phase === "waiting" && <Icon name="wallet" />}
        {phase === "sending" && <Icon name="spinner" className={styles.spin} />}
        {phase === "done" && <Icon name="check" />}
        {phase === "failed" && <Icon name="alert" />}
      </span>
      <span className={styles.text}>
        <span className={styles.title}>{TITLES[phase]}</span>
        {phase === "failed" && reason !== undefined && <span className={styles.reason}>{reason}</span>}
      </span>
      {phase === "done" && href && (
        <a className={styles.link} href={href} target="_blank" rel="noreferrer noopener">
          View transaction
          <Icon name="arrow-up-right" size={16} />
        </a>
      )}
      {phase === "failed" && onRetry !== undefined && (
        <Button variant="secondary" className={styles.retry} onClick={onRetry}>
          Try again
        </Button>
      )}
    </div>
  );
}
