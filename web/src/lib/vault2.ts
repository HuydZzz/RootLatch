import {
  type Call,
  type CommitRecord,
  type Journal,
  type Kit,
  QueryError,
  type QueryOptions,
  type Registry,
  isAddress,
  prepareAuthorize,
  readString,
  toBase64,
  utf8,
} from "@rootlatch/sdk";
import { network, registry } from "./network";
import { askVault } from "./vault";

// The vault with a waiting period (contracts/qrcvault2, realm qrcvault/v2).
// The account's own key asks for a withdrawal, which is paid only once the
// account's waiting period is over. Until then, one of its one-time keys can
// stop it, and from then on the account's key can no longer ask. A one-time
// key can also withdraw at once. Whatever a one-time key approved, any wallet
// can send.

const DENOM = "ugnot";

/** The waiting periods an account can choose, in seconds, as the vault takes them. */
export const MIN_DELAY = 60;
export const MAX_DELAY = 30 * 24 * 60 * 60;

/** The waiting periods the app offers, longest first. */
export const DELAYS: readonly { seconds: number; label: string }[] = [
  { seconds: 7 * 24 * 60 * 60, label: "7 days" },
  { seconds: 3 * 24 * 60 * 60, label: "3 days" },
  { seconds: 24 * 60 * 60, label: "1 day" },
  { seconds: 60 * 60, label: "1 hour" },
  { seconds: 2 * 60, label: "2 minutes, to try it out" },
];

/** The waiting period offered first. */
export const DEFAULT_DELAY = 24 * 60 * 60;

/** How long an approval to stop or withdraw stays good for, in seconds. */
export const APPROVAL_LIFETIME = 60 * 60;

/** The line a one-time key signs to stop the vault for an account, the way the vault writes it. */
export function stopPayload(nonce: number, validUntil: number): string {
  return `stop nonce ${nonce} valid until ${validUntil}`;
}

/** The line a one-time key signs to withdraw at once, the way the vault writes it. */
export function withdrawPayload(amount: number, to: string, nonce: number, validUntil: number): string {
  return `withdraw ${amount}${DENOM} to ${to} nonce ${nonce} valid until ${validUntil}`;
}

/** A withdrawal asked for with the account's own key. */
export interface Pending {
  /** In ugnot. */
  amount: number;
  to: string;
  /** Unix seconds, from which anyone can release it. */
  releaseAt: number;
}

export interface Holding {
  /** What the vault holds for the account, in ugnot. */
  balance: number;
  /** The waiting period of the account, in seconds. */
  delay: number;
  /** Approvals taken so far, stops and withdrawals: the nonce the next one must carry. */
  nonce: number;
  /** A one-time key stopped the account's own key. */
  stopped: boolean;
  pending: Pending | null;
}

function field(o: Record<string, unknown>, name: string): number {
  const value = o[name];
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) {
    throw new QueryError(`unexpected answer from the vault: ${name}`);
  }
  return value;
}

/** Reads what the vault's Lookup returns: the account's holding, or null if it never deposited. */
export function parseHolding(text: string): Holding | null {
  if (text === "null") return null;
  let o: Record<string, unknown>;
  try {
    o = JSON.parse(text) as Record<string, unknown>;
  } catch {
    throw new QueryError(`unexpected answer from the vault: ${text.slice(0, 60)}`);
  }
  if (typeof o !== "object" || o === null || typeof o.stopped !== "boolean") {
    throw new QueryError(`unexpected answer from the vault: ${text.slice(0, 60)}`);
  }
  let pending: Pending | null = null;
  if (o.pendingTo !== undefined) {
    if (typeof o.pendingTo !== "string" || !isAddress(o.pendingTo)) throw new QueryError("unexpected answer from the vault: pendingTo");
    pending = { amount: field(o, "pendingAmount"), to: o.pendingTo, releaseAt: field(o, "releaseAt") };
  }
  return { balance: field(o, "balance"), delay: field(o, "delay"), nonce: field(o, "nonce"), stopped: o.stopped, pending };
}

/** What the vault holds for account, or null if it never deposited. */
export async function readHolding(account: string, options: QueryOptions = {}): Promise<Holding | null> {
  // The address goes into an expression the node evaluates: only an address may.
  if (!isAddress(account)) throw new RangeError("not a gno.land address");
  const results = await askVault(network.vault2, `Lookup("${account}")`, options);
  if (results.length !== 1) throw new QueryError("unexpected answer from the vault");
  return parseHolding(readString(results[0] ?? ""));
}

/** A deposit of amount ugnot, with the waiting period in seconds. The account itself sends it, with the coins. */
export function depositCall(amount: number, delay: number): Call {
  return { pkgPath: network.vault2, func: "Deposit", args: [String(delay)], send: `${amount}${DENOM}` };
}

/** A withdrawal of amount ugnot to the address to, asked for with the account's own key. */
export function requestCall(amount: number, to: string): Call {
  return { pkgPath: network.vault2, func: "Request", args: [String(amount), to] };
}

/** Calls off the account's waiting withdrawal, with its own key. */
export function cancelCall(): Call {
  return { pkgPath: network.vault2, func: "Cancel", args: [] };
}

/** Pays the waiting withdrawal of account, once its time has come. Any wallet can send it. */
export function releaseCall(account: string): Call {
  return { pkgPath: network.vault2, func: "Release", args: [account] };
}

/** Where an approval is meant to go: a registry, and the vault next to it. */
export interface Place {
  registry: Registry;
  /** Package path of the vault. */
  vault: string;
}

/** What a one-time key approves. */
interface ApprovalRequest {
  /** The account, as Lookup returned it just before. */
  record: CommitRecord;
  /** The kit of its current commit. */
  kit: Kit;
  journal: Journal;
  nonce: number;
  /** Unix seconds. */
  validUntil: number;
  /** The vault of this network unless given: the practice chain of /rob/ has one of its own. */
  place?: Place;
}

export interface PreparedApproval {
  call: Call;
  /** The one-time key it spends. */
  leaf: number;
  /** This very approval was signed before on this device, and its key is spent on chain. */
  landed: boolean;
}

function approve(request: ApprovalRequest, payload: string, func: string, args: (leaf: number, proofs: [string, string]) => string[]): PreparedApproval {
  const place = request.place ?? { registry, vault: network.vault2 };
  const approval = prepareAuthorize({
    registry: place.registry,
    record: request.record,
    kit: request.kit,
    journal: request.journal,
    app: place.vault,
    payload: utf8(payload),
  });
  const proofs: [string, string] = [toBase64(approval.proofs.sha256), toBase64(approval.proofs.keccak256)];
  return {
    call: { pkgPath: place.vault, func, args: args(approval.leaf, proofs) },
    leaf: approval.leaf,
    landed: approval.reused && approval.landed,
  };
}

/** Signs a stop with a one-time key of the account, and the call that carries it. */
export function prepareStop(request: ApprovalRequest): PreparedApproval {
  const { record, nonce, validUntil } = request;
  return approve(request, stopPayload(nonce, validUntil), "Stop", (leaf, [sha, keccak]) => [
    record.account,
    String(nonce),
    String(validUntil),
    String(leaf),
    sha,
    keccak,
  ]);
}

/** Signs a withdrawal at once with a one-time key of the account, and the call that carries it. */
export function prepareWithdraw(request: ApprovalRequest & { amount: number; to: string }): PreparedApproval {
  const { record, amount, to, nonce, validUntil } = request;
  return approve(request, withdrawPayload(amount, to, nonce, validUntil), "Withdraw", (leaf, [sha, keccak]) => [
    record.account,
    String(amount),
    to,
    String(nonce),
    String(validUntil),
    String(leaf),
    sha,
    keccak,
  ]);
}
