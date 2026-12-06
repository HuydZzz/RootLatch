import type { ReactNode } from "react";
import styles from "./DoneCard.module.css";
import { Icon } from "./icons";

/** The end of a flow: what changed, and where to go next, if anywhere. */
export function DoneCard({ children, actions }: { children: ReactNode; actions?: ReactNode }) {
  return (
    <div className={`${styles.card} rim`}>
      <span className={`${styles.badge} rim`} aria-hidden="true">
        <Icon name="check" size={28} />
      </span>
      <p className={styles.text}>{children}</p>
      {actions !== undefined && <div className={styles.actions}>{actions}</div>}
    </div>
  );
}
