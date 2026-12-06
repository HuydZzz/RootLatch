import styles from "./AddressLine.module.css";
import { type Status, StatusChip } from "./StatusChip";

/** An address, cut short, and where the account stands. */
export function AddressLine({
  address,
  text,
  status,
  className,
}: {
  address: string;
  /** The address as shown, such as a short form of it. */
  text: string;
  status: Status;
  className?: string;
}) {
  return (
    <div className={[styles.line, className ?? ""].filter(Boolean).join(" ")}>
      <span className={styles.address} title={address}>
        {text}
      </span>
      <StatusChip status={status} />
    </div>
  );
}
