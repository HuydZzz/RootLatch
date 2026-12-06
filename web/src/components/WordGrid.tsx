"use client";

import { WORD_COUNT, isWord, splitWords, suggestWords } from "@rootlatch/sdk";
import { type ClipboardEvent, type KeyboardEvent, useEffect, useId, useRef, useState } from "react";
import { InlineError } from "./InlineError";
import styles from "./WordGrid.module.css";

interface WordGridProps {
  words: string[];
  onChange(words: string[]): void;
  /** Called when the person presses Enter in the last box. */
  onSubmit?(): void;
}

function normalize(word: string): string {
  return word.trim().toLowerCase();
}

/** Words of the list that start with what was typed; none once it is a word nothing else starts with. */
function suggestionsFor(typed: string): string[] {
  if (typed === "") return [];
  const found = suggestWords(typed, 5);
  return found.length === 1 && found[0] === typed ? [] : found;
}

/**
 * The 24 recovery words, one box each. Each box suggests words of the list as
 * the person types, a pasted phrase fills the boxes from the one pasted in,
 * and a word that is not in the list is flagged once the box is left.
 */
export function WordGrid({ words, onChange, onSubmit }: WordGridProps) {
  const base = useId();
  const inputs = useRef<(HTMLInputElement | null)[]>([]);
  const [focused, setFocused] = useState<number | null>(null);
  const [highlight, setHighlight] = useState(0);
  // Boxes the person has left at least once: only those may show an error.
  const [touched, setTouched] = useState<ReadonlySet<number>>(() => new Set());

  const typed = focused === null ? "" : normalize(words[focused] ?? "");
  const shown = suggestionsFor(typed);

  useEffect(() => setHighlight(0), [focused, typed]);

  const set = (index: number, value: string) => {
    const next = [...words];
    next[index] = value;
    onChange(next);
  };

  const focus = (index: number) => {
    const input = inputs.current[Math.max(0, Math.min(WORD_COUNT - 1, index))];
    input?.focus();
    input?.select();
  };

  const accept = (index: number, word: string) => {
    set(index, word);
    if (index < WORD_COUNT - 1) focus(index + 1);
  };

  const onKeyDown = (index: number, event: KeyboardEvent<HTMLInputElement>) => {
    const word = normalize(words[index] ?? "");
    const pick = shown[highlight];
    switch (event.key) {
      case "ArrowDown":
      case "ArrowUp":
        if (shown.length === 0) return;
        event.preventDefault();
        setHighlight((value) => (value + (event.key === "ArrowDown" ? 1 : shown.length - 1)) % shown.length);
        return;
      case "Enter":
        event.preventDefault();
        if (pick !== undefined) accept(index, pick);
        else if (index === WORD_COUNT - 1) onSubmit?.();
        else focus(index + 1);
        return;
      case " ":
        event.preventDefault();
        if (pick !== undefined && !isWord(word)) accept(index, pick);
        else if (word !== "") focus(index + 1);
        return;
      case "Tab":
        if (!event.shiftKey && pick !== undefined && !isWord(word)) {
          event.preventDefault();
          accept(index, pick);
        }
        return;
      case "Backspace":
        if (word === "" && index > 0) {
          event.preventDefault();
          focus(index - 1);
        }
        return;
    }
  };

  const onPaste = (index: number, event: ClipboardEvent<HTMLInputElement>) => {
    const pasted = splitWords(event.clipboardData.getData("text"));
    if (pasted.length <= 1) return;
    event.preventDefault();
    const next = [...words];
    const filled: number[] = [];
    pasted.slice(0, WORD_COUNT - index).forEach((word, offset) => {
      next[index + offset] = word;
      filled.push(index + offset);
    });
    onChange(next);
    setTouched((previous) => new Set([...previous, ...filled]));
    focus(index + filled.length);
  };

  // Never machine-translated, suggestions included: a translated word is a wrong word.
  return (
    <div className={`${styles.grid} notranslate`} translate="no">
      {words.map((value, index) => {
        const word = normalize(value);
        const wrong = touched.has(index) && focused !== index && word !== "" && !isWord(word);
        const open = focused === index && shown.length > 0;
        const listId = `${base}-list-${index}`;
        const errorId = `${base}-error-${index}`;
        return (
          <div key={index} className={styles.cell}>
            <label className={`${styles.box} ${wrong ? styles.wrong : ""}`}>
              <span className={styles.number} aria-hidden="true">
                {index + 1}
              </span>
              <input
                ref={(element) => {
                  inputs.current[index] = element;
                }}
                className={styles.input}
                value={value}
                role="combobox"
                aria-label={`Word ${index + 1}`}
                aria-invalid={wrong || undefined}
                aria-describedby={wrong ? errorId : undefined}
                aria-autocomplete="list"
                aria-expanded={open}
                aria-controls={open ? listId : undefined}
                aria-activedescendant={open ? `${listId}-${highlight}` : undefined}
                autoComplete="off"
                autoCorrect="off"
                autoCapitalize="none"
                spellCheck={false}
                data-1p-ignore=""
                data-lpignore="true"
                onChange={(event) => set(index, event.target.value.replace(/\s+/g, ""))}
                onKeyDown={(event) => onKeyDown(index, event)}
                onPaste={(event) => onPaste(index, event)}
                onFocus={() => setFocused(index)}
                onBlur={() => {
                  setFocused((value) => (value === index ? null : value));
                  if (word !== "") setTouched((previous) => new Set(previous).add(index));
                }}
              />
            </label>
            {open && (
              <ul id={listId} className={styles.suggestions} role="listbox" aria-label="Matching words">
                {shown.map((suggestion, position) => (
                  <li
                    key={suggestion}
                    id={`${listId}-${position}`}
                    role="option"
                    aria-selected={position === highlight}
                    className={`${styles.suggestion} ${position === highlight ? styles.highlighted : ""}`}
                    onMouseDown={(event) => {
                      event.preventDefault();
                      accept(index, suggestion);
                    }}
                    onMouseEnter={() => setHighlight(position)}
                  >
                    {suggestion}
                  </li>
                ))}
              </ul>
            )}
            {wrong && (
              <div className={styles.error}>
                <InlineError id={errorId}>Not in the word list</InlineError>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

/** True when every box holds a word of the list. */
export function allWordsValid(words: readonly string[]): boolean {
  return words.length === WORD_COUNT && words.every((word) => isWord(normalize(word)));
}

export function emptyWords(): string[] {
  return Array.from({ length: WORD_COUNT }, () => "");
}
