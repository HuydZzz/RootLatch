import {
  type Call,
  type CommitRecord,
  HASH_SIZE,
  type Journal,
  type Kit,
  checkAuthorization,
  fromBase64,
  isAddress,
  isHeight,
  keysLeft,
  lookup,
  proofSize,
  type QueryOptions,
  SIGNATURE_SIZE,
  toBase64,
  utf8,
} from "@rootlatch/sdk";
import { network, registry } from "./network";
import { siteUrl } from "./site";
import { type Holding, prepareStop, readHolding, stopPayload } from "./vault2";

// A stop ticket is a stop of the vault with a waiting period, signed ahead of
// time with one of the account's one-time keys and kept in a file. Whoever
// holds the file can send the stop from any wallet, without the 24 words. It
// cannot move GNOT: the line it signs says stop, for this vault only.
//
// It holds as long as the vault takes it. It no longer does once the vault
// took another approval of the account (a stop, or a withdrawal with the 24
// words: the nonce moves), once the account renewed its keys (the commit
// changes), once its own one-time key is spent, or after its last day.

const KIND = "rootlatch-stop-ticket";
const VERSION = 1;

/** A ticket file is about 45 kB: anything much larger is not one. */
const MAX_FILE_LENGTH = 200_000;

/** The periods a ticket can be made for, in whole days after today. */
export const TICKET_PERIODS: readonly { days: number; label: string }[] = [
  { days: 7, label: "7 days" },
  { days: 30, label: "30 days" },
  { days: 90, label: "90 days" },
];

export const DEFAULT_TICKET_DAYS = 30;

const DAY = 24 * 60 * 60;

export interface StopTicket {
  chainId: string;
  registry: string;
  /** Package path of the vault the stop is for. */
  vault: string;
  account: string;
  /** The account's commit when the ticket was signed: a renewal ends the ticket. */
  generation: number;
  /** The nonce the vault expected for the account's next approval when the ticket was signed. */
  nonce: number;
  /** Unix seconds: the last second of the ticket's last day, UTC. */
  validUntil: number;
  /** The one-time key that signed it. */
  leaf: number;
  /** The proofs of the two trees, base64 encoded, as the vault's Stop takes them. */
  proofSHA256: string;
  proofKeccak256: string;
}

/** A file that is not a stop ticket for this app, with a reason a person can act on. */
export class TicketError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TicketError";
  }
}

const nowSeconds = () => Math.floor(Date.now() / 1000);

/** The last second, UTC, of the day that comes days whole days after the one of now. */
export function ticketDeadline(now: number, days: number): number {
  return (Math.floor(now / DAY) + days + 1) * DAY - 1;
}

const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;

/**
 * A proof as the vault takes it: base64 written the one way the chain reads
 * it, padding included, and as long as a proof of some height of tree.
 */
function isProof(text: string): boolean {
  if (!BASE64.test(text)) return false;
  let size: number;
  try {
    const bytes = fromBase64(text);
    // The browser also reads base64 without its padding; the chain does not.
    if (toBase64(bytes) !== text) return false;
    size = bytes.length;
  } catch {
    return false;
  }
  const levels = (size - SIGNATURE_SIZE) / HASH_SIZE;
  return isHeight(levels) && size === proofSize(levels);
}

/** A ticket from its fields, as a file or this device's storage holds them; throws TicketError. */
function readTicket(value: unknown): StopTicket {
  const damaged = () => new TicketError("This stop ticket is damaged.");
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new TicketError("This file is not a stop ticket.");
  const o = value as Record<string, unknown>;
  if (o.kind !== KIND) throw new TicketError("This file is not a stop ticket.");
  if (o.version !== VERSION) throw new TicketError("This stop ticket was made by another version of RootLatch.");

  const text = (name: string): string => {
    const field = o[name];
    if (typeof field !== "string" || field === "") throw damaged();
    return field;
  };
  const whole = (name: string, max: number): number => {
    const field = o[name];
    if (typeof field !== "number" || !Number.isSafeInteger(field) || field < 0 || field > max) throw damaged();
    return field;
  };

  const ticket: StopTicket = {
    chainId: text("chainId"),
    registry: text("registry"),
    vault: text("vault"),
    account: text("account"),
    generation: whole("generation", 0xffffffff),
    nonce: whole("nonce", Number.MAX_SAFE_INTEGER),
    validUntil: whole("validUntil", Number.MAX_SAFE_INTEGER),
    leaf: whole("leaf", 2 ** 16 - 1),
    proofSHA256: text("proofSHA256"),
    proofKeccak256: text("proofKeccak256"),
  };
  if (!isAddress(ticket.account)) throw damaged();
  if (!isProof(ticket.proofSHA256) || !isProof(ticket.proofKeccak256) || ticket.proofSHA256.length !== ticket.proofKeccak256.length) {
    throw damaged();
  }
  return ticket;
}

/** Reads a ticket file; throws TicketError. */
export function parseTicket(file: string): StopTicket {
  if (file.length > MAX_FILE_LENGTH) throw new TicketError("This file is too large to be a stop ticket.");
  let value: unknown;
  try {
    value = JSON.parse(file);
  } catch {
    throw new TicketError("This file is not a stop ticket.");
  }
  return readTicket(value);
}

/** Refuses a ticket made for another network or another vault than the app's. */
export function checkTicketNetwork(ticket: StopTicket): void {
  if (ticket.chainId !== network.chainId || ticket.registry !== network.registry || ticket.vault !== network.vault2) {
    throw new TicketError(`This stop ticket is for another network or another vault, not for the vault on ${network.name}.`);
  }
}

/** The file a ticket is kept in. Its first lines say what it is to whoever opens it. */
export function ticketFile(ticket: StopTicket): string {
  const about =
    `A stop of the RootLatch vault for ${ticket.account}, signed ahead of time with one of its one-time keys. ` +
    "Whoever holds this file can stop the vault from any wallet, without the 24 words. It cannot move GNOT. " +
    `Open it at ${siteUrl}/vault/ticket/.`;
  return `${JSON.stringify({ kind: KIND, version: VERSION, about, ...ticket }, null, 2)}\n`;
}

/** Names the file after the account and the ticket's last day, so that a newer ticket does not look like a copy of an older one. */
export function ticketFileName(ticket: StopTicket): string {
  const lastDay = new Date(ticket.validUntil * 1000).toISOString().slice(0, 10);
  return `rootlatch-stop-ticket-${ticket.account}-until-${lastDay}.json`;
}

/** What making a ticket needs: the account as Lookup returned it, the kit of its commit and this device's journal. */
export interface TicketRequest {
  record: CommitRecord;
  kit: Kit;
  journal: Journal;
  /** The nonce the vault expects now for the account's next approval. */
  nonce: number;
  days: number;
  now?: number;
}

/**
 * Signs a stop ticket. Its time limit is the end of a day, so a ticket made
 * again the same day for as many days is the very same: the journal hands
 * back the key that signed it, and no other key is spent on it.
 */
export function makeTicket(request: TicketRequest): { ticket: StopTicket; landed: boolean } {
  const { record, kit, journal, nonce, days } = request;
  const validUntil = ticketDeadline(request.now ?? nowSeconds(), days);
  const prepared = prepareStop({ record, kit, journal, nonce, validUntil });
  const [, , , , proofSHA256, proofKeccak256] = prepared.call.args;
  if (proofSHA256 === undefined || proofKeccak256 === undefined) throw new Error("the stop was not signed");
  return {
    ticket: {
      chainId: network.chainId,
      registry: network.registry,
      vault: network.vault2,
      account: record.account,
      generation: record.generation,
      nonce,
      validUntil,
      leaf: prepared.leaf,
      proofSHA256,
      proofKeccak256,
    },
    landed: prepared.landed,
  };
}

/** The call that sends the ticket's stop. Any wallet can send it. */
export function ticketCall(ticket: StopTicket): Call {
  return {
    pkgPath: ticket.vault,
    func: "Stop",
    args: [
      ticket.account,
      String(ticket.nonce),
      String(ticket.validUntil),
      String(ticket.leaf),
      ticket.proofSHA256,
      ticket.proofKeccak256,
    ],
  };
}

/** Where a ticket stands against the chain now. */
export type TicketState =
  | { kind: "ready"; holding: Holding; record: CommitRecord }
  | { kind: "stopped"; holding: Holding }
  | { kind: "used" }
  | { kind: "renewed" }
  | { kind: "expired" }
  | { kind: "spent" }
  | { kind: "no-keys" }
  | { kind: "never-deposited" }
  | { kind: "not-protected" }
  | { kind: "not-valid" };

/**
 * Reads the account and the vault, and tells whether the vault would take
 * the ticket's stop now: the checks the vault and the registry make, the
 * proofs included. holding, when given, was just read. The proofs are
 * checked before the nonce and the last day, so that a file whose nonce or
 * last day was changed reads as not valid, not as a ticket used or expired.
 */
export async function readTicketState(ticket: StopTicket, holding?: Holding | null, options: QueryOptions = {}): Promise<TicketState> {
  const [record, held] = await Promise.all([
    lookup(network.rpc, network.registry, ticket.account, options),
    holding !== undefined ? Promise.resolve(holding) : readHolding(ticket.account, options),
  ]);
  if (record === null) return { kind: "not-protected" };
  if (held === null) return { kind: "never-deposited" };
  if (held.stopped) return { kind: "stopped", holding: held };
  if (record.generation !== ticket.generation) return { kind: "renewed" };
  const verdict = checkAuthorization({
    registry,
    record,
    app: ticket.vault,
    payload: utf8(stopPayload(ticket.nonce, ticket.validUntil)),
    leaf: ticket.leaf,
    proofs: { sha256: fromBase64(ticket.proofSHA256), keccak256: fromBase64(ticket.proofKeccak256) },
  });
  if (verdict === "spent") return { kind: "spent" };
  if (verdict !== "ok") return { kind: "not-valid" };
  if (held.nonce !== ticket.nonce) return { kind: "used" };
  if (nowSeconds() > ticket.validUntil) return { kind: "expired" };
  if (keysLeft(record) < 2) return { kind: "no-keys" };
  return { kind: "ready", holding: held, record };
}

// The tickets loaded on this device. A ticket can only stop a vault, so it is
// kept as it is, in this browser's storage, for the page to be ready to send
// it at once.

const STORAGE_KEY = "rootlatch/v1/stop-tickets";

function sameTicketSlot(a: StopTicket, b: StopTicket): boolean {
  return a.chainId === b.chainId && a.vault === b.vault && a.account === b.account;
}

function readStored(): StopTicket[] {
  let value: unknown;
  try {
    value = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? "[]");
  } catch {
    return [];
  }
  if (!Array.isArray(value)) return [];
  const tickets: StopTicket[] = [];
  for (const entry of value) {
    try {
      tickets.push(readTicket({ kind: KIND, version: VERSION, ...(entry as object) }));
    } catch {
      // A damaged entry is left out.
    }
  }
  return tickets;
}

function writeStored(tickets: StopTicket[]): void {
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify(tickets));
}

/** The tickets loaded on this device for the app's network, one per account. */
export function savedTickets(): StopTicket[] {
  return readStored().filter((ticket) => ticket.chainId === network.chainId && ticket.vault === network.vault2);
}

/** Keeps ticket on this device, in place of any other for the same account. */
export function keepTicket(ticket: StopTicket): void {
  const others = readStored().filter((kept) => !sameTicketSlot(kept, ticket));
  writeStored([...others, ticket]);
}

export function forgetTicket(ticket: StopTicket): void {
  writeStored(readStored().filter((kept) => !sameTicketSlot(kept, ticket)));
}
