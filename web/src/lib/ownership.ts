import { type CommitRecord, bytesToHex } from "@rootlatch/sdk";
import { network } from "./network";

// The commits this device knows to be the owner's: one it registered or
// renewed, or one whose 24 words were entered here. A commit on chain is not
// always the owner's. Whoever held the wallet key before the account was
// protected could register one first, and then everything put behind it
// would be theirs. So nothing is deposited behind a commit this device has
// not seen to be the owner's.
//
// Only what the chain shows to anyone is kept: the account, and the
// generation, height and both roots of its commit. A record kept by an
// earlier version of the app lacks some of them and matches nothing, so the
// words are asked for once more.

const KEY = "rootlatch.commits";

/** What to say of a commit that the person's words did not make, or that this device cannot vouch for. */
export const FOREIGN_COMMIT =
  "This account already has a commit. If you did not protect it yourself, someone else holds your wallet key: move your funds to a new account.";

interface Known {
  generation: number;
  height: number;
  rootSHA256: string;
  rootKeccak256: string;
}

function knownOf(record: CommitRecord): Known {
  return {
    generation: record.generation,
    height: record.height,
    rootSHA256: bytesToHex(record.rootSHA256),
    rootKeccak256: bytesToHex(record.rootKeccak256),
  };
}

function entryKey(account: string): string {
  return `${network.chainId} ${network.registry} ${account}`;
}

function readAll(): Record<string, Known> {
  try {
    const parsed: unknown = JSON.parse(window.localStorage.getItem(KEY) ?? "{}");
    return typeof parsed === "object" && parsed !== null ? (parsed as Record<string, Known>) : {};
  } catch {
    return {};
  }
}

/** Remembers record, as it stands on chain now, as the owner's. */
export function rememberCommit(record: CommitRecord): void {
  const all = readAll();
  all[entryKey(record.account)] = knownOf(record);
  try {
    window.localStorage.setItem(KEY, JSON.stringify(all));
  } catch {
    // Storage is full or turned off: the words can show it again.
  }
}

/**
 * Tells whether this device knows record, as it stands on chain now, to be
 * the owner's. A renewal made on another device needs the words again here.
 */
export function knowsCommit(record: CommitRecord): boolean {
  const known = readAll()[entryKey(record.account)];
  if (known === undefined) return false;
  const now = knownOf(record);
  return (
    known.generation === now.generation &&
    known.height === now.height &&
    known.rootSHA256 === now.rootSHA256 &&
    known.rootKeccak256 === now.rootKeccak256
  );
}
