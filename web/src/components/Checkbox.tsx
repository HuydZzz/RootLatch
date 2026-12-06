import type { ReactNode } from "react";
import styles from "./Checkbox.module.css";
import { Icon } from "./icons";

interface CheckboxProps {
  checked: boolean;
  onChange(checked: boolean): void;
  disabled?: boolean;
  children: ReactNode;
}

/** A box to tick, with its sentence. The native input stays, for the keyboard and screen readers. */
export function Checkbox({ checked, onChange, disabled, children }: CheckboxProps) {
  return (
    <label className={`${styles.checkbox} ${disabled ? styles.disabled : ""}`}>
      <input
        type="checkbox"
        className={styles.input}
        checked={checked}
        disabled={disabled}
        onChange={(event) => onChange(event.target.checked)}
      />
      <span className={styles.box} aria-hidden="true">
        <Icon name="check" size={16} strokeWidth={2} className={styles.tick} />
      </span>
      <span>{children}</span>
    </label>
  );
}
