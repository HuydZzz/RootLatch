"use client";

import { type ReactNode, useEffect, useId, useRef } from "react";
import { Icon, type IconName } from "./icons";
import styles from "./Modal.module.css";

interface ModalProps {
  icon: IconName;
  title: string;
  onClose(): void;
  children: ReactNode;
}

/** A dialog over a dimmed page. Escape and the close button dismiss it. */
export function Modal({ icon, title, onClose, children }: ModalProps) {
  const titleId = useId();
  const dialog = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const first = dialog.current?.querySelector<HTMLElement>("a[href], button:not([disabled])");
    first?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
      if (event.key === "Tab" && dialog.current !== null) {
        const focusable = [...dialog.current.querySelectorAll<HTMLElement>("a[href], button:not([disabled])")];
        if (focusable.length === 0) return;
        const head = focusable[0]!;
        const tail = focusable[focusable.length - 1]!;
        if (event.shiftKey && document.activeElement === head) {
          event.preventDefault();
          tail.focus();
        } else if (!event.shiftKey && document.activeElement === tail) {
          event.preventDefault();
          head.focus();
        }
      }
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      previous?.focus?.();
    };
  }, [onClose]);

  return (
    <div className={styles.scrim} onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <div ref={dialog} className={`${styles.modal} rim`} role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <div className={styles.head}>
          <span className={styles.badge}>
            <Icon name={icon} />
          </span>
          <button type="button" className={styles.close} onClick={onClose} aria-label="Close">
            <Icon name="x" size={18} />
          </button>
        </div>
        <h2 id={titleId} className={styles.title}>
          {title}
        </h2>
        <div className={styles.body}>{children}</div>
      </div>
    </div>
  );
}
