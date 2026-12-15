"use client";

import { type ComponentProps, type ReactNode, useId, useState } from "react";
import { Icon } from "./icons";
import styles from "./FoldCard.module.css";

interface FoldCardProps extends Omit<ComponentProps<"section">, "title"> {
  title: string;
  /** How the title looks on wide screens. */
  titleClassName: string | undefined;
  /** Whether it starts as a row with its title on phones: not when it is the one thing to do on the page. */
  folds: boolean;
  children: ReactNode;
}

/**
 * A card with a title. On phones, one that folds shows its title alone until
 * it is pressed, so that a page with several forms shows what each is for
 * before any of them. Wide screens always show the whole card.
 */
export function FoldCard({ title, titleClassName, folds, className, children, ...section }: FoldCardProps) {
  const heading = useId();
  const panel = useId();
  const [open, setOpen] = useState(!folds);
  return (
    <section
      {...section}
      className={`${className ?? ""} ${folds ? styles.folds : ""} ${open ? styles.open : ""}`}
      aria-labelledby={heading}
    >
      <h2 id={heading} className={titleClassName}>
        {title}
      </h2>
      {folds && (
        <button
          type="button"
          className={styles.toggle}
          aria-expanded={open}
          aria-controls={panel}
          aria-labelledby={heading}
          onClick={() => setOpen((value) => !value)}
        >
          <Icon name="chevron-down" size={16} className={styles.chevron} />
        </button>
      )}
      <div id={panel} className={styles.panel}>
        <div className={styles.inner}>
          <div className={styles.body}>{children}</div>
        </div>
      </div>
    </section>
  );
}
