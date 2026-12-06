"use client";

import { useId, useState } from "react";
import styles from "./landing.module.css";

export interface FaqItem {
  question: string;
  answer: string;
}

/**
 * Questions that open in place, the first one open as in the design. Each
 * opens and closes on its own; a closed answer is out of the tab order and
 * hidden from screen readers, while its height eases shut.
 */
export function Faq({ items }: { items: FaqItem[] }) {
  const base = useId();
  const [open, setOpen] = useState<ReadonlySet<number>>(() => new Set([0]));

  const toggle = (index: number) =>
    setOpen((previous) => {
      const next = new Set(previous);
      if (next.has(index)) next.delete(index);
      else next.add(index);
      return next;
    });

  return (
    <div className={styles.faqList}>
      {items.map((item, index) => {
        const expanded = open.has(index);
        const button = `${base}-question-${index}`;
        const panel = `${base}-answer-${index}`;
        return (
          <div key={item.question} className={`${styles.faqItem} ${expanded ? styles.faqOpen : ""}`}>
            <h3 className={styles.faqHeading}>
              <button
                id={button}
                type="button"
                className={styles.faqQuestion}
                aria-expanded={expanded}
                aria-controls={panel}
                onClick={() => toggle(index)}
              >
                <span>{item.question}</span>
                {/* A plus whose upright bar folds away into a minus. */}
                <svg className={styles.faqIcon} width="20" height="20" viewBox="0 0 20 20" fill="none" aria-hidden="true">
                  <path d="M4.16669 10H15.8334" stroke="currentColor" strokeWidth={1.33333} strokeLinecap="round" />
                  <path
                    className={styles.faqIconBar}
                    d="M10 4.16666V15.8333"
                    stroke="currentColor"
                    strokeWidth={1.33333}
                    strokeLinecap="round"
                  />
                </svg>
              </button>
            </h3>
            <div
              id={panel}
              role="region"
              aria-labelledby={button}
              className={styles.faqPanel}
              inert={!expanded}
              aria-hidden={!expanded}
            >
              <div className={styles.faqPanelInner}>
                <p className={styles.faqAnswer}>{item.answer}</p>
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}
