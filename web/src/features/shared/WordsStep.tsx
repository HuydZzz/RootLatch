"use client";

import type { CommitRecord, Kit } from "@rootlatch/sdk";
import { useState } from "react";
import { Button } from "@/components/Button";
import { InlineError } from "@/components/InlineError";
import { WordGrid, allWordsValid, emptyWords } from "@/components/WordGrid";
import { afterPaint, checkWords } from "@/lib/accounts";
import styles from "./steps.module.css";

interface WordsStepProps {
  record: CommitRecord;
  onContinue(secret: { entropy: Uint8Array; kit: Kit; words: string[] }): void;
  initialWords?: string[];
}

/** The 24 recovery words, checked on this device against the account's commit. */
export function WordsStep({ record, onContinue, initialWords }: WordsStepProps) {
  const [words, setWords] = useState<string[]>(() => initialWords ?? emptyWords());
  const [error, setError] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const ready = allWordsValid(words);

  const submit = async () => {
    if (!ready || checking) return;
    setChecking(true);
    setError(null);
    await afterPaint();
    const result = checkWords(words, record);
    setChecking(false);
    switch (result.kind) {
      case "ok":
        onContinue({ entropy: result.entropy, kit: result.kit, words });
        return;
      case "mismatch":
        setError("These words do not match this account.");
        return;
      case "checksum":
        setError("These words do not belong together. Check each one.");
        return;
      case "unknown-word":
        setError(`Word ${result.position} is not in the word list.`);
        return;
    }
  };

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <WordGrid
        words={words}
        onChange={(next) => {
          setWords(next);
          setError(null);
        }}
        onSubmit={() => void submit()}
      />
      <p className={styles.note}>Your words never leave this device.</p>
      {error !== null && (
        <div className={styles.after24}>
          <InlineError>{error}</InlineError>
        </div>
      )}
      <div className={styles.after24}>
        <Button type="submit" disabled={!ready || checking}>
          {checking ? "Checking" : "Continue"}
        </Button>
      </div>
    </form>
  );
}
