import { addressBytes } from "./address.js";
import { bytesToHex, equal, hexToBytes, toBase64 } from "./bytes.js";
import { HASH_SIZE, LATEST_KEPT, MAX_KEY_SIZE, MAX_KEY_TYPE_SIZE, isHeight, leaves } from "./constants.js";
import type { Journal, LeafStrategy } from "./journal.js";
import { type CommitID, authorizeMessage, bindMessage, rotateMessage } from "./message.js";
import type { Kit, PerHash } from "./signer.js";
import { verify } from "./verify.js";

/** Where commits are kept: a chain, and the package path of the registry realm on it. */
export interface Registry {
  /** For instance "onyx-1". */
  chainID: string;
  /** For instance "gno.land/r/<deployer address>/qrcregistry/v1". */
  path: string;
}

/** The public key last bound to an account. The key itself is served apart. */
export interface BoundKey {
  /** Label chosen when binding, for instance "ML-DSA-65". */
  type: string;
  size: number;
  /** SHA-256 of the key, hex encoded. */
  sha256: string;
  /** One-time key that signed for it. */
  leaf: number;
  /** Block height at which it was bound. */
  at: number;
  /** Number of keys the account bound so far. */
  binds: number;
}

/** What the registry holds about one account, as Lookup returns it. */
export interface CommitRecord {
  account: string;
  /** 1 for the first account that registered. */
  rank: number;
  /** Block height of the registration. */
  registeredAt: number;
  /** Block time of the registration, Unix seconds. */
  registeredTime: number;
  /** Number of rotations so far. Messages for the current commit carry it. */
  generation: number;
  /** Block height of the last rotation, 0 if none. */
  rotatedAt: number;
  height: number;
  rootSHA256: Uint8Array;
  rootKeccak256: Uint8Array;
  /** One bit per one-time key: key n is spent when bit n % 8 of byte n / 8 is set. */
  used: Uint8Array;
  usedCount: number;
  key: BoundKey | null;
}

export class LookupError extends Error {
  constructor(problem: string) {
    super(`unexpected answer from the registry: ${problem}`);
    this.name = "LookupError";
  }
}

type Fields = Record<string, unknown>;

function integer(o: Fields, name: string, max = Number.MAX_SAFE_INTEGER): number {
  const value = o[name];
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0 || value > max) {
    throw new LookupError(`${name} is not a valid number`);
  }
  return value;
}

function text(o: Fields, name: string): string {
  const value = o[name];
  if (typeof value !== "string") throw new LookupError(`${name} is not a string`);
  return value;
}

function hex(o: Fields, name: string, size: number): Uint8Array {
  const value = text(o, name);
  if (value.length !== 2 * size || !/^[0-9a-f]*$/.test(value)) throw new LookupError(`${name} is not ${size} bytes of hex`);
  return hexToBytes(value);
}

/**
 * Reads the JSON that the registry's Lookup returns. Returns null for an
 * account without commit. The answer comes from the network: anything that
 * does not look exactly as the registry writes it is refused.
 */
export function parseLookup(json: string): CommitRecord | null {
  let value: unknown;
  try {
    value = JSON.parse(json);
  } catch {
    throw new LookupError("not JSON");
  }
  if (value === null) return null;
  if (typeof value !== "object" || Array.isArray(value)) throw new LookupError("not an object");
  const o = value as Fields;

  const account = text(o, "account");
  if (addressBytes(account) === null) throw new LookupError("account is not an address");
  const height = integer(o, "height");
  if (!isHeight(height)) throw new LookupError("height out of range");

  const record: CommitRecord = {
    account,
    rank: integer(o, "rank"),
    registeredAt: integer(o, "registeredAt"),
    registeredTime: integer(o, "registeredTime"),
    generation: integer(o, "generation", 0xffffffff),
    rotatedAt: integer(o, "rotatedAt"),
    height,
    rootSHA256: hex(o, "rootSHA256", HASH_SIZE),
    rootKeccak256: hex(o, "rootKeccak256", HASH_SIZE),
    used: hex(o, "used", leaves(height) / 8),
    usedCount: integer(o, "usedCount"),
    key:
      "keyType" in o
        ? {
            type: text(o, "keyType"),
            size: integer(o, "keySize", MAX_KEY_SIZE),
            sha256: bytesToHex(hex(o, "keySHA256", HASH_SIZE)),
            leaf: integer(o, "keyLeaf"),
            at: integer(o, "keyAt"),
            binds: integer(o, "keyBinds"),
          }
        : null,
  };
  if (countUsed(record) !== record.usedCount) throw new LookupError("usedCount does not match the bitmap");
  return record;
}

/** One of the accounts that registered last, as Latest returns it. */
export interface LatestEntry {
  account: string;
  /** 1 for the first account that registered. */
  rank: number;
  height: number;
  usedCount: number;
  generation: number;
  /** Label of the key last bound to the account, null if none. */
  keyType: string | null;
}

/**
 * Reads the JSON that the registry's Latest returns: the accounts that
 * registered last, newest first. Like parseLookup, it refuses anything that
 * does not look exactly as the registry writes it.
 */
export function parseLatest(json: string): LatestEntry[] {
  let value: unknown;
  try {
    value = JSON.parse(json);
  } catch {
    throw new LookupError("not JSON");
  }
  if (!Array.isArray(value)) throw new LookupError("not a list");
  if (value.length > LATEST_KEPT) throw new LookupError("too many accounts");

  const entries = value.map((item: unknown): LatestEntry => {
    if (typeof item !== "object" || item === null || Array.isArray(item)) throw new LookupError("an entry is not an object");
    const o = item as Fields;
    const account = text(o, "account");
    if (addressBytes(account) === null) throw new LookupError("account is not an address");
    const height = integer(o, "height");
    if (!isHeight(height)) throw new LookupError("height out of range");
    const usedCount = integer(o, "usedCount", leaves(height));
    let keyType: string | null = null;
    if ("keyType" in o) {
      keyType = text(o, "keyType");
      if (keyType.length === 0 || keyType.length > MAX_KEY_TYPE_SIZE || !KEY_TYPE_PATTERN.test(keyType)) {
        throw new LookupError("keyType is not a valid label");
      }
    }
    return { account, rank: integer(o, "rank"), height, usedCount, generation: integer(o, "generation", 0xffffffff), keyType };
  });

  for (let i = 1; i < entries.length; i++) {
    if (entries[i]!.rank >= entries[i - 1]!.rank) throw new LookupError("the list is not newest first");
  }
  return entries;
}

/** Tells whether one-time key number leaf of the current commit was spent. */
export function isLeafUsed(record: CommitRecord, leaf: number): boolean {
  if (!Number.isInteger(leaf) || leaf < 0 || leaf >= leaves(record.height)) {
    throw new RangeError("leaf index out of range");
  }
  return ((record.used[leaf >> 3]! >> (leaf & 7)) & 1) === 1;
}

function countUsed(record: CommitRecord): number {
  let count = 0;
  for (let byte of record.used) {
    for (; byte !== 0; byte &= byte - 1) count++;
  }
  return count;
}

/** Number of one-time keys of the current commit not spent yet. */
export function keysLeft(record: CommitRecord): number {
  return leaves(record.height) - record.usedCount;
}

/** The ID that messages for the current commit of the account must carry. */
export function commitIDFor(registry: Registry, record: CommitRecord): CommitID {
  return { chainID: registry.chainID, registry: registry.path, account: record.account, generation: record.generation };
}

function sameID(a: CommitID, b: CommitID): boolean {
  return a.chainID === b.chainID && a.registry === b.registry && a.account === b.account && a.generation === b.generation;
}

/**
 * Tells whether kit holds the one-time keys of the current commit of the
 * account: same commit ID, same height, same roots. A kit derived from the
 * wrong words fails here, before anything is signed.
 */
export function kitMatches(kit: Kit, registry: Registry, record: CommitRecord): boolean {
  if (!sameID(kit.id, commitIDFor(registry, record)) || kit.height !== record.height) return false;
  const roots = kit.roots();
  return equal(roots.sha256, record.rootSHA256) && equal(roots.keccak256, record.rootKeccak256);
}

/** A call to a function of a realm, with its arguments as a gno.land MsgCall carries them. */
export interface Call {
  pkgPath: string;
  /** For instance "Bind". */
  func: string;
  /** Text arguments; byte arguments are base64, roots hex. */
  args: string[];
  /** Coins sent along with the call, for instance "5000000ugnot". None when left out. */
  send?: string;
}

/** A signed call, ready to send. */
export interface Prepared {
  call: Call;
  /** The one-time key it spends. */
  leaf: number;
  /** This very request was signed with this key before, on this device. */
  reused: boolean;
  /**
   * The key is already spent on chain. With reused, it means an earlier copy
   * of the request most likely went through: check the account before
   * sending it again.
   */
  landed: boolean;
}

/**
 * The call that registers the first commit of account. It must be sent by
 * account itself, with its own key, while that key is still safe.
 */
export function registerCall(registry: Registry, account: string, kit: Kit): Call {
  const expected: CommitID = { chainID: registry.chainID, registry: registry.path, account, generation: 0 };
  if (!sameID(kit.id, expected)) {
    throw new RangeError("this kit was not derived for the first commit of this account in this registry");
  }
  const roots = kit.roots();
  return {
    pkgPath: registry.path,
    func: "Register",
    args: [bytesToHex(roots.sha256), bytesToHex(roots.keccak256), String(kit.height)],
  };
}

const KEY_TYPE_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._+\/-]*$/;

/** Refuses a key type label the registry would refuse. */
export function checkKeyType(keyType: string): void {
  if (keyType.length === 0 || keyType.length > MAX_KEY_TYPE_SIZE) {
    throw new RangeError(`key type must be between 1 and ${MAX_KEY_TYPE_SIZE} characters long`);
  }
  if (!KEY_TYPE_PATTERN.test(keyType)) {
    throw new RangeError("key type may only hold letters, digits and - . _ + /, and must start with a letter or a digit");
  }
}

/** Refuses a public key the registry would refuse. */
export function checkKey(key: Uint8Array): void {
  if (key.length === 0 || key.length > MAX_KEY_SIZE) {
    throw new RangeError(`key must be between 1 and ${MAX_KEY_SIZE} bytes long`);
  }
}

function expectKit(kit: Kit, registry: Registry, record: CommitRecord): CommitID {
  if (!kitMatches(kit, registry, record)) {
    throw new RangeError("these words do not hold the current commit of this account");
  }
  return commitIDFor(registry, record);
}

/** Signs with both trees and checks both proofs the way the registry will. */
function signChecked(kit: Kit, record: CommitRecord, leaf: number, msg: Uint8Array): PerHash<Uint8Array> {
  const proofs = kit.sign(leaf, msg);
  if (
    verify("sha256", record.rootSHA256, record.height, leaf, msg, proofs.sha256) !== "ok" ||
    verify("keccak256", record.rootKeccak256, record.height, leaf, msg, proofs.keccak256) !== "ok"
  ) {
    throw new Error("the proofs do not match the commit on chain");
  }
  return proofs;
}

/** What prepareBind needs. */
export interface BindRequest {
  registry: Registry;
  /** The account, as Lookup returned it just before. */
  record: CommitRecord;
  /** The kit of its current commit. */
  kit: Kit;
  journal: Journal;
  keyType: string;
  key: Uint8Array;
  strategy?: LeafStrategy;
}

/**
 * Signs a request to bind key to the account, after checking everything the
 * registry checks. The journal records the one-time key before it signs: a
 * call that is refused on chain has still shown its signature, and that key
 * must never sign anything else.
 *
 * Anyone can send the call: the registry checks the proofs, not the sender.
 */
export function prepareBind(request: BindRequest): Prepared {
  const { registry, record, kit, keyType, key } = request;
  checkKeyType(keyType);
  checkKey(key);
  const id = expectKit(kit, registry, record);
  const claim = request.journal.claim({
    id,
    record,
    purpose: "other",
    message: (leaf) => bindMessage(id, leaf, keyType, key),
    ...(request.strategy !== undefined && { strategy: request.strategy }),
  });
  const proofs = signChecked(kit, record, claim.leaf, claim.message);
  return {
    call: {
      pkgPath: registry.path,
      func: "Bind",
      args: [record.account, String(claim.leaf), keyType, toBase64(key), toBase64(proofs.sha256), toBase64(proofs.keccak256)],
    },
    leaf: claim.leaf,
    reused: claim.reused,
    landed: claim.landed,
  };
}

/** What prepareRotate needs. */
export interface RotateRequest {
  registry: Registry;
  record: CommitRecord;
  /** The kit of the current commit. */
  kit: Kit;
  /** The kit of the next commit: same account, next generation. */
  next: Kit;
  journal: Journal;
  strategy?: LeafStrategy;
}

/**
 * Signs a request to replace the current commit of the account by the one
 * of next. The 24 words can stay the same: the commit ID, and so every
 * key, changes with the generation.
 */
export function prepareRotate(request: RotateRequest): Prepared {
  const { registry, record, kit, next } = request;
  const id = expectKit(kit, registry, record);
  const expected: CommitID = { ...id, generation: id.generation + 1 };
  if (!sameID(next.id, expected)) {
    throw new RangeError("the next kit must be derived for the next generation of the same commit");
  }
  const roots = next.roots();
  const claim = request.journal.claim({
    id,
    record,
    purpose: "rotate",
    message: (leaf) => rotateMessage(id, leaf, roots.sha256, roots.keccak256, next.height),
    ...(request.strategy !== undefined && { strategy: request.strategy }),
  });
  const proofs = signChecked(kit, record, claim.leaf, claim.message);
  return {
    call: {
      pkgPath: registry.path,
      func: "Rotate",
      args: [
        record.account,
        String(claim.leaf),
        bytesToHex(roots.sha256),
        bytesToHex(roots.keccak256),
        String(next.height),
        toBase64(proofs.sha256),
        toBase64(proofs.keccak256),
      ],
    },
    leaf: claim.leaf,
    reused: claim.reused,
    landed: claim.landed,
  };
}

/** What prepareAuthorize needs. */
export interface AuthorizeRequest {
  registry: Registry;
  /** The account, as Lookup returned it just before. */
  record: CommitRecord;
  /** The kit of its current commit. */
  kit: Kit;
  journal: Journal;
  /** Package path of the realm the approval is for: the one that passes it on to Authorize. */
  app: string;
  /** What the account approves, written the way that realm reads it. */
  payload: Uint8Array;
  strategy?: LeafStrategy;
}

/** A signed approval, for the realm it is meant for. */
export interface Approval {
  /** The one-time key it spends. */
  leaf: number;
  /** The proof of each tree, to pass on to Authorize. */
  proofs: PerHash<Uint8Array>;
  /** This very approval was signed with this key before, on this device. */
  reused: boolean;
  /** The key is already spent on chain: with reused, the approval most likely went through. */
  landed: boolean;
}

/**
 * Signs an approval of payload on behalf of the account, for the realm at
 * app. That realm passes it to the registry's Authorize through a function
 * of its own: the registry checks the proofs and spends the key, the realm
 * decides what the payload means. The registry adds no nonce and no time
 * limit; a realm that needs them reads them from the payload.
 *
 * Like a bind, the journal records the key before anything is signed, and
 * the last key is left for a rotation.
 */
export function prepareAuthorize(request: AuthorizeRequest): Approval {
  const { registry, record, kit, app, payload } = request;
  if (app === "") throw new RangeError("app is the package path of the realm the approval is for");
  const id = expectKit(kit, registry, record);
  const claim = request.journal.claim({
    id,
    record,
    purpose: "other",
    message: (leaf) => authorizeMessage(id, leaf, app, payload),
    ...(request.strategy !== undefined && { strategy: request.strategy }),
  });
  return {
    leaf: claim.leaf,
    proofs: signChecked(kit, record, claim.leaf, claim.message),
    reused: claim.reused,
    landed: claim.landed,
  };
}

/** What checkAuthorization looks at: an approval signed earlier, and the account as Lookup returns it now. */
export interface AuthorizationCheck {
  registry: Registry;
  record: CommitRecord;
  /** Package path of the realm the approval is for. */
  app: string;
  payload: Uint8Array;
  leaf: number;
  proofs: PerHash<Uint8Array>;
}

/** What checkAuthorization found. Anything but "ok" is an approval the registry would refuse. */
export type AuthorizationVerdict = "ok" | "leaf-out-of-range" | "spent" | "mismatch";

/**
 * Checks an approval made with prepareAuthorize against the current commit
 * of the account, as the registry does when the realm at app passes it to
 * Authorize. An approval signed ahead of time and handed to someone else
 * can be checked this way, with nothing but the chain, before anyone pays to
 * send it. "mismatch" covers an approval for another realm, another payload
 * or an earlier commit of the account: once it renews its keys, approvals
 * signed before no longer hold.
 */
export function checkAuthorization(check: AuthorizationCheck): AuthorizationVerdict {
  const { registry, record, app, payload, leaf, proofs } = check;
  if (!Number.isInteger(leaf) || leaf < 0 || leaf >= leaves(record.height)) return "leaf-out-of-range";
  if (isLeafUsed(record, leaf)) return "spent";
  const msg = authorizeMessage(commitIDFor(registry, record), leaf, app, payload);
  const sound =
    verify("sha256", record.rootSHA256, record.height, leaf, msg, proofs.sha256) === "ok" &&
    verify("keccak256", record.rootKeccak256, record.height, leaf, msg, proofs.keccak256) === "ok";
  return sound ? "ok" : "mismatch";
}
