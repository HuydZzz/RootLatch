"use client";

import type { Call } from "@rootlatch/sdk";
import { useCallback, useRef, useState } from "react";
import type { TxPhase } from "@/components/TxStatus";
import { type Account, type Fee, WalletError, canSignOnly, sendCall, signCall } from "./adena";
import { readBalance } from "./balance";
import { BroadcastTimeout, broadcastCommit } from "./broadcast";
import { useWallet } from "./wallet";

const NOT_ENOUGH_GNOT = "The paying wallet does not hold enough GNOT.";

export interface TxState {
  phase: TxPhase | "idle";
  reason?: string;
  hash?: string;
}

export interface TxTask {
  /** What the paying wallet must hold, in ugnot: the fee, the storage deposit and any GNOT sent along. */
  cost?: number;
  /** Builds the call once the paying account is known; may throw to stop. */
  prepare(payer: Account): Promise<{ call: Call; fee: Fee }>;
  /** Reads the chain and tells whether the change is there. */
  confirm(): Promise<boolean>;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** What a refusal from the registry means for the person, when it says more than the raw text. */
function explain(reason: string): string {
  if (/already used/i.test(reason)) return "That one-time key was already used. Try again: another one will sign.";
  if (/proof rejected/i.test(reason)) return "The network did not accept the signature. Try again.";
  if (/already has a commit/i.test(reason)) return "This account is already protected.";
  if (/insufficient|not enough|funds/i.test(reason)) return NOT_ENOUGH_GNOT;
  if (/session key/i.test(reason)) return "Register with the account's own key, not a session key.";
  // The vault's refusals.
  if (/must carry nonce/i.test(reason)) return "Another withdrawal went through since this one was signed. Check the vault before trying again.";
  if (/approval was valid until/i.test(reason)) return "This approval has expired. Start again.";
  if (/kept for a renewal/i.test(reason)) return "Only the key kept for renewing is left. Renew the keys first.";
  if (/holds nothing for this account|amount must be between/i.test(reason)) return "The vault holds less than that for this account.";
  if (/no commit in the registry/i.test(reason)) return "This account is not protected. Protect it first.";
  if (/every one-time key of this account is spent/i.test(reason)) return "This account has no one-time key left, so nothing could take GNOT out of the vault for it.";
  if (/cannot pay itself/i.test(reason)) return "The vault cannot send GNOT to itself. Choose another address.";
  return reason.endsWith(".") ? reason : `${reason}.`;
}

/** Polls the chain until the change shows, for up to timeoutMs. */
async function waitFor(confirm: () => Promise<boolean>, timeoutMs: number): Promise<boolean> {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    try {
      if (await confirm()) return true;
    } catch {
      // A failed read says nothing; read again.
    }
    await sleep(2500);
  }
  return false;
}

/**
 * Runs one transaction from the wallet prompt to the block: "waiting" while
 * the wallet asks the person, "sending" until the chain shows the change,
 * then "done", or "failed" with a reason a person can act on.
 */
export function useTransaction() {
  const wallet = useWallet();
  const [state, setState] = useState<TxState>({ phase: "idle" });
  const running = useRef(false);

  const run = useCallback(
    async (task: TxTask): Promise<boolean> => {
      if (running.current) return false;
      running.current = true;
      try {
        const payer = await wallet.ready();
        if (payer === null) return false;
        // A wallet short of GNOT hears it here, before its prompt opens for a
        // transaction the chain would refuse. A failed read decides nothing.
        if (task.cost !== undefined) {
          const held = await readBalance(payer.address).catch(() => null);
          if (held !== null && held < BigInt(task.cost)) {
            setState({ phase: "failed", reason: NOT_ENOUGH_GNOT });
            return false;
          }
        }
        setState({ phase: "waiting" });
        const { call, fee } = await task.prepare(payer);

        let hash = "";
        if (canSignOnly()) {
          const signed = await signCall(call, payer.address, fee);
          setState({ phase: "sending" });
          try {
            hash = (await broadcastCommit(signed)).hash;
          } catch (cause) {
            if (!(cause instanceof BroadcastTimeout)) throw cause;
            if (!(await waitFor(task.confirm, 90_000))) {
              setState({
                phase: "failed",
                reason: "The network has not confirmed it yet. Look the account up before trying again.",
              });
              return false;
            }
          }
        } else {
          hash = (await sendCall(call, payer.address, fee)).hash;
          setState({ phase: "sending" });
        }

        if (!(await waitFor(task.confirm, 30_000))) {
          setState({ phase: "failed", reason: "The transaction went through, but the change does not show yet." });
          return false;
        }
        setState({ phase: "done", hash });
        void wallet.refresh();
        return true;
      } catch (cause) {
        const reason =
          cause instanceof WalletError
            ? cause.problem === "rejected"
              ? "The wallet rejected the transaction."
              : explain(cause.message)
            : cause instanceof Error
              ? explain(cause.message)
              : "Something went wrong.";
        setState({ phase: "failed", reason });
        return false;
      } finally {
        running.current = false;
      }
    },
    [wallet],
  );

  const reset = useCallback(() => setState({ phase: "idle" }), []);

  return { state, run, reset };
}
