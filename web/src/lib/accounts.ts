import { type CommitRecord, Kit, WordsError, fromWords, isAddress, kitMatches, lookup } from "@rootlatch/sdk";
import { network, registry } from "./network";

/** What the registry says about an address someone typed. */
export type AccountCheck =
  | { kind: "found"; record: CommitRecord }
  | { kind: "not-protected" }
  | { kind: "invalid" }
  | { kind: "unreachable"; message: string };

export async function checkAccount(address: string): Promise<AccountCheck> {
  const trimmed = address.trim();
  if (!isAddress(trimmed)) return { kind: "invalid" };
  try {
    const record = await lookup(network.rpc, network.registry, trimmed);
    return record === null ? { kind: "not-protected" } : { kind: "found", record };
  } catch (cause) {
    return { kind: "unreachable", message: cause instanceof Error ? cause.message : String(cause) };
  }
}

/** The outcome of checking the 24 recovery words against an account. */
export type WordsCheck =
  | { kind: "ok"; entropy: Uint8Array; kit: Kit }
  | { kind: "unknown-word"; position: number }
  | { kind: "checksum" }
  | { kind: "mismatch" };

/**
 * Rebuilds the one-time keys of the account's current commit from the 24
 * words and checks they are the ones on chain. Takes a fraction of a second.
 */
export function checkWords(words: readonly string[], record: CommitRecord): WordsCheck {
  let entropy: Uint8Array;
  try {
    entropy = fromWords(words);
  } catch (cause) {
    if (cause instanceof WordsError && cause.problem.kind === "unknown-word") {
      return { kind: "unknown-word", position: cause.problem.position };
    }
    return { kind: "checksum" };
  }
  const kit = Kit.derive(
    entropy,
    { chainID: registry.chainID, registry: registry.path, account: record.account, generation: record.generation },
    record.height,
  );
  if (!kitMatches(kit, registry, record)) return { kind: "mismatch" };
  return { kind: "ok", entropy, kit };
}

/** Lets the browser paint (a spinner, a disabled button) before heavy work. */
export function afterPaint(): Promise<void> {
  return new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0)));
}
