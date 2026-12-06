import type { ReactNode } from "react";
import { Icon } from "./icons";
import styles from "./Working.module.css";

/** Work this device does before anything can be sent, such as preparing keys. */
export function Working({ children }: { children: ReactNode }) {
  return (
    <div className={`${styles.card} rim`} role="status" aria-live="polite">
      <span className={styles.badge}>
        <Icon name="spinner" className={styles.spin} />
      </span>
      <span className={styles.text}>{children}</span>
    </div>
  );
}
