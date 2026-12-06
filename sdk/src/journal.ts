import { sha256 } from "@noble/hashes/sha2.js";
import { randomBytes } from "@noble/hashes/utils.js";
import { bytesToHex } from "./bytes.js";
import { leaves } from "./constants.js";
import { type CommitID, idBytes } from "./message.js";
import { type CommitRecord, isLeafUsed } from "./registry.js";

// A one-time key must sign a single message. The chain marks a key as spent
// only when a request signed with it goes through, but the signature is out
// as soon as the request is sent, even if the chain then refuses it. The
// journal is what remembers, on a device, which key signed which message,
// so that a key never signs two different ones.
//
// A device that restores a kit from its recovery words starts with an empty
// journal and does not know what another device signed. It picks keys at
// random rather than in order, which makes a clash with a key another
// device used unlikely, and it should rotate the commit soon.

/** Where a journal is kept; localStorage fits. */
export interface JournalStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

/** A journal storage that lasts as long as the page. */
export class MemoryStorage implements JournalStorage {
  private readonly items = new Map<string, string>();

  getItem(key: string): string | null {
    return this.items.get(key) ?? null;
  }

  setItem(key: string, value: string): void {
    this.items.set(key, value);
  }
}

/** One signature made on this device. */
export interface JournalEntry {
  leaf: number;
  /** SHA-256 of the message signed, hex encoded. */
  message: string;
  /** When, in milliseconds since 1970. */
  at: number;
}

/** How to pick a one-time key among those still free. */
export type LeafStrategy = "random" | "lowest";

/** What claim asks for. */
export interface ClaimRequest {
  id: CommitID;
  /** The account, as Lookup returned it. */
  record: CommitRecord;
  /**
   * The last free key is kept for a rotation, so that an account can always
   * move to new keys: only a rotation may take it.
   */
  purpose: "rotate" | "other";
  /** The message to sign, for a given one-time key. */
  message: (leaf: number) => Uint8Array;
  /** "random" unless said otherwise. */
  strategy?: LeafStrategy;
}

/** The one-time key to sign with, and the message it signs. */
export interface Claim {
  leaf: number;
  message: Uint8Array;
  /** This very message was signed with this key before. */
  reused: boolean;
  /** The key is already spent on chain. */
  landed: boolean;
}

export class JournalError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "JournalError";
  }
}

const FORMAT = 1;
const MESSAGE_HASH = /^[0-9a-f]{64}$/;

/** Secure random integer in [0, bound). */
function secureRandom(bound: number): number {
  const limit = Math.floor(0x1_0000_0000 / bound) * bound;
  for (;;) {
    const b = randomBytes(4);
    const value = ((b[0]! << 24) | (b[1]! << 16) | (b[2]! << 8) | b[3]!) >>> 0;
    if (value < limit) return value % bound;
  }
}

function digest(message: Uint8Array): string {
  return bytesToHex(sha256(message));
}

export class Journal {
  private readonly storage: JournalStorage;
  private readonly options: { now?: () => number; random?: (bound: number) => number };

  constructor(storage: JournalStorage, options: { now?: () => number; random?: (bound: number) => number } = {}) {
    this.storage = storage;
    this.options = options;
  }

  /** The storage key of the journal of one commit. */
  static storageKey(id: CommitID): string {
    return `qrc/v1/journal/${digest(idBytes(id))}`;
  }

  /**
   * The signatures recorded for commit id. A journal that cannot be read is
   * an error, never an empty journal: forgetting entries is how a key would
   * end up signing twice.
   */
  entries(id: CommitID): JournalEntry[] {
    const stored = this.storage.getItem(Journal.storageKey(id));
    if (stored === null) return [];
    let value: unknown;
    try {
      value = JSON.parse(stored);
    } catch {
      throw new JournalError("the journal of this commit is damaged");
    }
    const entries = (value as { v?: unknown; entries?: unknown } | null)?.entries;
    if ((value as { v?: unknown } | null)?.v !== FORMAT || !Array.isArray(entries)) {
      throw new JournalError("the journal of this commit is damaged");
    }
    const seen = new Set<number>();
    return entries.map((entry: unknown) => {
      const { leaf, message, at } = (entry ?? {}) as Partial<Record<keyof JournalEntry, unknown>>;
      if (
        typeof leaf !== "number" ||
        !Number.isInteger(leaf) ||
        leaf < 0 ||
        seen.has(leaf) ||
        typeof message !== "string" ||
        !MESSAGE_HASH.test(message) ||
        typeof at !== "number"
      ) {
        throw new JournalError("the journal of this commit is damaged");
      }
      seen.add(leaf);
      return { leaf, message, at };
    });
  }

  /**
   * Picks the one-time key to sign a message with and records it before
   * anything is signed. A key that already signed the same message is picked
   * again: signing it twice gives the same signature and reveals nothing new.
   * Otherwise the key is one that is free on chain and never signed anything
   * on this device.
   */
  claim(request: ClaimRequest): Claim {
    const { id, record } = request;
    const count = leaves(record.height);
    const entries = this.entries(id);

    for (const entry of entries) {
      if (entry.leaf >= count) continue;
      const message = request.message(entry.leaf);
      if (digest(message) === entry.message) {
        return { leaf: entry.leaf, message, reused: true, landed: isLeafUsed(record, entry.leaf) };
      }
    }

    const signed = new Set(entries.map((entry) => entry.leaf));
    const free: number[] = [];
    for (let leaf = 0; leaf < count; leaf++) {
      if (!signed.has(leaf) && !isLeafUsed(record, leaf)) free.push(leaf);
    }
    const kept = request.purpose === "rotate" ? 0 : 1;
    if (free.length <= kept) {
      throw new JournalError(
        request.purpose === "rotate"
          ? "no one-time key is left: this commit cannot be used any more"
          : "only the key kept for a rotation is left: renew the keys first",
      );
    }

    const random = this.options.random ?? secureRandom;
    const leaf = (request.strategy ?? "random") === "lowest" ? free[0]! : free[random(free.length)]!;
    const message = request.message(leaf);
    const now = this.options.now ?? Date.now;
    const updated: JournalEntry[] = [...entries, { leaf, message: digest(message), at: now() }];
    this.storage.setItem(Journal.storageKey(id), JSON.stringify({ v: FORMAT, entries: updated }));
    return { leaf, message, reused: false, landed: false };
  }
}
