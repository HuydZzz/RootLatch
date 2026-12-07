import { hmac } from "@noble/hashes/hmac.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import { addressBytes } from "./address.js";
import { bytesToHex, concat, uint, utf8 } from "./bytes.js";
import { DOMAIN, ENTROPY_SIZE } from "./constants.js";

// The public key an account binds with Recover. By default it comes from the
// same 32 bytes of entropy as the one-time keys, so that the 24 words remain
// the only thing to back up:
//
//   seed = HMAC-SHA256(key = entropy,
//                      message = "QuantumRecoveryCommit/v1/new-key/ML-DSA-65" || 0x00
//                                || lp16(account) || uint32 index)
//   (publicKey, secretKey) = ML-DSA-65 key generation from seed (FIPS 204)
//
// The one-time keys come from other seeds, computed over other labels (see
// signer.ts): knowing one tells nothing about the others. The key does not
// depend on the generation of the commit, so an account keeps the same new
// key across rotations; index is there to replace it if it ever leaks.
//
// Whoever holds the 24 words can compute this secret key, exactly as they can
// sign with the one-time keys: deriving it from the words adds no new risk.

/** Label under which the registry stores a key from deriveNewKey. */
export const NEW_KEY_TYPE = "ML-DSA-65";

export interface NewKey {
  type: typeof NEW_KEY_TYPE;
  /** 1952 bytes, what Bind registers. */
  publicKey: Uint8Array;
  /** Never leaves the device; recomputed from the words when needed. */
  secretKey: Uint8Array;
}

/** The ML-DSA-65 key that account binds by default, derived from the kit entropy. */
export function deriveNewKey(entropy: Uint8Array, account: string, index = 0): NewKey {
  if (entropy.length !== ENTROPY_SIZE) throw new RangeError("entropy must be 32 bytes long");
  if (addressBytes(account) === null) throw new RangeError("not a gno.land address");
  if (!Number.isInteger(index) || index < 0 || index > 0xffffffff) throw new RangeError("key index out of range");

  const label = utf8(`${DOMAIN}/new-key/${NEW_KEY_TYPE}`);
  const accountBytes = utf8(account);
  const message = concat(label, Uint8Array.of(0x00), uint(accountBytes.length, 2), accountBytes, uint(index, 4));
  const seed = hmac(sha256, entropy, message);
  const { publicKey, secretKey } = ml_dsa65.keygen(seed);
  seed.fill(0);
  return { type: NEW_KEY_TYPE, publicKey, secretKey };
}

/** Short form of a SHA-256 digest given in hex, for people to compare: "7f3a…91c2". */
export function shortDigest(hex: string): string {
  if (!/^[0-9a-f]{64}$/.test(hex)) throw new RangeError("not a SHA-256 digest in hex");
  return `${hex.slice(0, 4)}…${hex.slice(-4)}`;
}

/** Short form of a public key: the start and end of its SHA-256, as the registry reports it. */
export function fingerprint(key: Uint8Array): string {
  return shortDigest(bytesToHex(sha256(key)));
}
