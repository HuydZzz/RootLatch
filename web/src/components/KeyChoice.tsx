"use client";

import { useId } from "react";
import { KEY_TYPES } from "@/lib/keys";
import fieldStyles from "./Field.module.css";
import { Icon } from "./icons";
import { InlineError } from "./InlineError";
import styles from "./KeyChoice.module.css";

export type KeySource = "derived" | "own";

interface KeyChoiceProps {
  source: KeySource;
  onSource(source: KeySource): void;
  /** "ML-DSA-65 · 7f3a…91c2", the key the recovery words give. */
  derivedSummary: string;
  ownType: string;
  onOwnType(type: string): void;
  ownKey: string;
  onOwnKey(text: string): void;
  ownProblem: string | null;
}

/** The two ways to pick the new public key of an account. */
export function KeyChoice(props: KeyChoiceProps) {
  const name = useId();
  const typeId = useId();
  const keyId = useId();
  const own = props.source === "own";

  return (
    <div className={styles.choices} role="radiogroup" aria-label="New key">
      <label className={`${styles.card} rim ${!own ? styles.selected : ""}`}>
        <input
          type="radio"
          name={name}
          className={styles.radioInput}
          checked={!own}
          onChange={() => props.onSource("derived")}
        />
        <span className={styles.radio} aria-hidden="true" />
        <span className={styles.text}>
          <span className={styles.title}>Create from my recovery words</span>
          <span className={styles.detail}>{props.derivedSummary}</span>
        </span>
      </label>

      <div className={`${styles.card} rim ${styles.ownCard} ${own ? styles.selected : ""}`}>
        <label className={styles.ownHead}>
          <input
            type="radio"
            name={name}
            className={styles.radioInput}
            checked={own}
            onChange={() => props.onSource("own")}
          />
          <span className={styles.radio} aria-hidden="true" />
          <span className={styles.title}>Use a public key I already have</span>
        </label>

        <div className={styles.fields}>
          <label className={fieldStyles.label} htmlFor={typeId}>
            Type
          </label>
          <div className={styles.selectWrap}>
            <select
              id={typeId}
              className={`${fieldStyles.input} ${styles.select}`}
              value={props.ownType}
              onChange={(event) => {
                props.onOwnType(event.target.value);
                props.onSource("own");
              }}
              onFocus={() => props.onSource("own")}
            >
              {KEY_TYPES.map((entry) => (
                <option key={entry.type} value={entry.type}>
                  {entry.type}
                </option>
              ))}
            </select>
            <Icon name="chevron-down" className={styles.chevron} />
          </div>

          <label className={`${fieldStyles.label} ${styles.keyLabel}`} htmlFor={keyId}>
            Public key
          </label>
          <textarea
            id={keyId}
            className={`${fieldStyles.input} ${fieldStyles.textarea} ${own && props.ownProblem !== null && props.ownKey !== "" ? fieldStyles.invalid : ""}`}
            value={props.ownKey}
            spellCheck={false}
            autoComplete="off"
            onChange={(event) => {
              props.onOwnKey(event.target.value);
              props.onSource("own");
            }}
            onFocus={() => props.onSource("own")}
          />
          {own && props.ownProblem !== null && props.ownKey !== "" && (
            <div className={fieldStyles.error}>
              <InlineError>{props.ownProblem}</InlineError>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
