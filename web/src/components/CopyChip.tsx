"use client";

import { useEffect, useRef, useState } from "react";
import styles from "./CopyChip.module.css";
import { Icon } from "./icons";

const SHOWN_FOR = 1600;

/**
 * A short form of a long value, such as "7f3a…91c2", that copies the whole
 * value when pressed. The whole value also shows on hover.
 */
export function CopyChip({ value, text, label }: { value: string; text: string; label: string }) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (timer.current !== null) clearTimeout(timer.current);
    },
    [],
  );

  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
    } catch {
      return;
    }
    setCopied(true);
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = setTimeout(() => setCopied(false), SHOWN_FOR);
  }

  return (
    <button
      type="button"
      className={`${styles.chip} ${copied ? styles.copied : ""}`}
      title={value}
      aria-label={copied ? `${label} copied` : `Copy ${label}`}
      onClick={() => void copy()}
    >
      <span className={styles.text}>{text}</span>
      <span className={styles.icons} aria-hidden="true">
        <Icon name="copy" size={16} className={styles.copy} />
        <Icon name="check" size={16} className={styles.check} />
      </span>
    </button>
  );
}
