"use client";

import { type ReactNode, useId, useState } from "react";
import { Icon } from "./icons";
import styles from "./Explain.module.css";

/**
 * How a page works, in a few sentences. Wide screens show them above its
 * cards. On phones they come after the cards, folded under a title, so that
 * what can be done on the page is what the person sees first.
 */
export function Explain({ title, children }: { title: string; children: ReactNode }) {
  const panel = useId();
  const [open, setOpen] = useState(false);
  return (
    <div className={`${styles.explain} ${open ? styles.open : ""} rim`}>
      <button
        type="button"
        className={styles.title}
        aria-expanded={open}
        aria-controls={panel}
        onClick={() => setOpen((value) => !value)}
      >
        <span>{title}</span>
        <Icon name="chevron-down" size={16} className={styles.chevron} />
      </button>
      <div id={panel} className={styles.panel}>
        <div className={styles.inner}>
          <div className={styles.text}>{children}</div>
        </div>
      </div>
    </div>
  );
}
