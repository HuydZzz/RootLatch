import styles from "./StatusChip.module.css";

export type Status = "protected" | "not-protected" | "warning" | "bound";

const LABELS: Record<Status, string> = {
  protected: "Protected",
  "not-protected": "Not protected",
  warning: "Few keys left",
  bound: "New key bound",
};

/** A small pill with a colored dot that says where an account stands. */
export function StatusChip({ status, label }: { status: Status; label?: string }) {
  return (
    <span className={`${styles.chip} ${styles[status]}`}>
      <span className={styles.dot} aria-hidden="true" />
      {label ?? LABELS[status]}
    </span>
  );
}
