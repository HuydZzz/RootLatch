"use client";

import type { CommitRecord } from "@rootlatch/sdk";
import { keysLeft } from "@rootlatch/sdk";
import { useEffect, useId, useRef, useState } from "react";
import { AccountCard } from "@/components/AccountCard";
import { Button } from "@/components/Button";
import fieldStyles from "@/components/Field.module.css";
import { InlineError } from "@/components/InlineError";
import { type AccountCheck, checkAccount } from "@/lib/accounts";
import styles from "./steps.module.css";

interface AccountStepProps {
  /**
   * The address to start with, such as the connected account's. The field
   * follows it until the person types in it: the wallet may answer late.
   */
  initialAddress?: string;
  /** Keys the account must have left for the flow to go on. */
  minKeys: number;
  /** What to say when it has fewer. */
  tooFewKeys: string;
  onContinue(record: CommitRecord): void;
}

const ADDRESS_LENGTH = 40;

/** The address of a protected account, checked against the registry as it is typed. */
export function AccountStep({ initialAddress = "", minKeys, tooFewKeys, onContinue }: AccountStepProps) {
  const inputId = useId();
  const errorId = useId();
  const [address, setAddress] = useState(initialAddress);
  const [check, setCheck] = useState<AccountCheck | null>(null);
  const [checking, setChecking] = useState(false);
  const [blurred, setBlurred] = useState(false);
  const ticket = useRef(0);
  const edited = useRef(false);

  useEffect(() => {
    if (!edited.current && initialAddress !== "") setAddress(initialAddress);
  }, [initialAddress]);

  useEffect(() => {
    const value = address.trim();
    const mine = ++ticket.current;
    setCheck(null);
    if (value === "") {
      setChecking(false);
      return;
    }
    setChecking(true);
    const timer = setTimeout(async () => {
      const result = await checkAccount(value);
      if (mine !== ticket.current) return;
      setCheck(result);
      setChecking(false);
    }, 250);
    return () => clearTimeout(timer);
  }, [address]);

  const value = address.trim();
  const found = check?.kind === "found" ? check.record : null;
  const enough = found !== null && keysLeft(found) >= minKeys;

  let error: string | null = null;
  if (check?.kind === "not-protected") error = "This account is not protected.";
  else if (check?.kind === "invalid" && (blurred || value.length >= ADDRESS_LENGTH)) error = "This is not a valid address.";
  else if (check?.kind === "unreachable") error = "The network did not answer. Try again in a moment.";
  else if (found !== null && !enough) error = tooFewKeys;

  return (
    <form
      className={styles.form}
      onSubmit={(event) => {
        event.preventDefault();
        if (found !== null && enough) onContinue(found);
      }}
    >
      <label className="visually-hidden" htmlFor={inputId}>
        Address of the account
      </label>
      <input
        id={inputId}
        className={`${fieldStyles.input} ${fieldStyles.prominent} ${fieldStyles.mono} ${error !== null ? fieldStyles.invalid : ""}`}
        value={address}
        placeholder="g1…"
        autoComplete="off"
        autoCorrect="off"
        autoCapitalize="none"
        spellCheck={false}
        aria-invalid={error !== null || undefined}
        aria-describedby={error !== null ? errorId : undefined}
        onChange={(event) => {
          edited.current = true;
          setAddress(event.target.value);
          setBlurred(false);
        }}
        onBlur={() => setBlurred(true)}
      />

      {found !== null && (
        <div className={styles.after24}>
          <AccountCard record={found} />
        </div>
      )}
      {error !== null && (
        <div className={styles.after24}>
          <InlineError id={errorId}>{error}</InlineError>
        </div>
      )}

      <div className={styles.after24}>
        <Button type="submit" disabled={!enough || checking}>
          Continue
        </Button>
      </div>
    </form>
  );
}
