import type { ReactNode } from "react";
import styles from "./Summary.module.css";

/** Label and value pairs, one per row, as checked before sending. */
export function Summary({ rows }: { rows: { label: string; value: ReactNode; title?: string }[] }) {
  return (
    <dl className={`${styles.summary} rim`}>
      {rows.map((row) => (
        <div key={row.label} className={styles.row}>
          <dt className={styles.label}>{row.label}</dt>
          <dd className={styles.value} title={row.title}>
            {row.value}
          </dd>
        </div>
      ))}
    </dl>
  );
}
