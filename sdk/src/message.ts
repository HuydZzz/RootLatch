import { concat, uint, utf8 } from "./bytes.js";
import { DOMAIN, HASH_SIZE, isHeight } from "./constants.js";

/**
 * Identifies one commit: the n-th commit of an account, in one registry, on
 * one chain. Messages carry it so that a signature made for one commit is
 * worthless for any other, and keys are derived from it so that no one-time
 * key is ever shared between two commits.
 */
export interface CommitID {
  /** Chain the registry runs on, for instance "onyx-1". */
  chainID: string;
  /** Package path of the realm that stores the commit. */
  registry: string;
  /** Address of the account the commit belongs to. */
  account: string;
  /** Number of times the account replaced its commit. */
  generation: number;
}

const ACTION_BIND = 1;
const ACTION_ROTATE = 2;
const ACTION_AUTHORIZE = 3;

/** A string preceded by its length in bytes as a big-endian uint16. */
function lengthPrefixedString(text: string): Uint8Array {
  const bytes = utf8(text);
  return concat(uint(bytes.length, 2), bytes);
}

/** Bytes preceded by their length as a big-endian uint32. */
function lengthPrefixedBytes(bytes: Uint8Array): Uint8Array {
  return concat(uint(bytes.length, 4), bytes);
}

/**
 * Canonical encoding of a commit ID: each string preceded by its length as a
 * big-endian uint16, then the generation as a big-endian uint32.
 */
export function idBytes(id: CommitID): Uint8Array {
  return concat(
    lengthPrefixedString(id.chainID),
    lengthPrefixedString(id.registry),
    lengthPrefixedString(id.account),
    uint(id.generation, 4),
  );
}

/** What every message starts with: Domain || 0x00 || action || id || uint32 leaf. */
function header(id: CommitID, leaf: number, action: number): Uint8Array {
  return concat(utf8(DOMAIN), Uint8Array.of(0x00, action), idBytes(id), uint(leaf, 4));
}

/**
 * The bytes to sign, with one-time key number leaf, in order to register key
 * as the new public key of the account under the label keyType.
 */
export function bindMessage(id: CommitID, leaf: number, keyType: string, key: Uint8Array): Uint8Array {
  return concat(header(id, leaf, ACTION_BIND), lengthPrefixedString(keyType), lengthPrefixedBytes(key));
}

/**
 * The bytes to sign, with one-time key number leaf, in order to replace the
 * commit id by a new one made of the two given roots and tree height.
 */
export function rotateMessage(
  id: CommitID,
  leaf: number,
  rootSHA256: Uint8Array,
  rootKeccak256: Uint8Array,
  height: number,
): Uint8Array {
  if (rootSHA256.length !== HASH_SIZE || rootKeccak256.length !== HASH_SIZE) {
    throw new RangeError("a root is 32 bytes long");
  }
  if (!isHeight(height)) throw new RangeError("tree height out of range");
  return concat(header(id, leaf, ACTION_ROTATE), rootSHA256, rootKeccak256, uint(height, 1));
}

/**
 * The bytes to sign, with one-time key number leaf, in order to approve
 * payload on behalf of the account. app is the package path of the realm the
 * approval is meant for; no other realm can use it.
 */
export function authorizeMessage(id: CommitID, leaf: number, app: string, payload: Uint8Array): Uint8Array {
  return concat(header(id, leaf, ACTION_AUTHORIZE), lengthPrefixedString(app), lengthPrefixedBytes(payload));
}
