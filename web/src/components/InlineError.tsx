import type { ReactNode } from "react";
import { Icon } from "./icons";
import styles from "./InlineError.module.css";

/** A short error under the field or the form it is about. */
export function InlineError({ children, spaced, id }: { children: ReactNode; spaced?: boolean; id?: string }) {
  return (
    <p id={id} className={`${styles.error} ${spaced ? styles.spaced : ""}`} role="alert">
      <Icon name="alert" size={16} className={styles.icon} />
      <span>{children}</span>
    </p>
  );
}
