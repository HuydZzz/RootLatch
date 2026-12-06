/** Opens every message signed with a commit key. */
export const DOMAIN = "QuantumRecoveryCommit/v1";

/** Output size, in bytes, of both hash functions. */
export const HASH_SIZE = 32;

/** Number of digest bits a Lamport key signs, and so of secret pairs in a key. */
export const DIGEST_BITS = HASH_SIZE * 8;

/** Size of a Lamport public key: two hashes per digest bit. */
export const PUBLIC_KEY_SIZE = DIGEST_BITS * 2 * HASH_SIZE;

/** Size of a Lamport signature: the public key with one hash of each pair replaced by its secret. */
export const SIGNATURE_SIZE = PUBLIC_KEY_SIZE;

/** Smallest tree a commit may use: 64 one-time keys. */
export const MIN_HEIGHT = 6;

/** Largest tree a commit may use: 65536 one-time keys. */
export const MAX_HEIGHT = 16;

/** Size, in bytes, of the entropy a kit is derived from. */
export const ENTROPY_SIZE = 32;

/** Largest public key, in bytes, the registry accepts in Bind. */
export const MAX_KEY_SIZE = 1 << 16;

/** Longest key type label, in bytes, the registry accepts in Bind. */
export const MAX_KEY_TYPE_SIZE = 64;

/** Number of accounts the registry's Latest lists at most. */
export const LATEST_KEPT = 10;

/** Exact size of a proof for a tree of the given height. */
export function proofSize(height: number): number {
  return SIGNATURE_SIZE + height * HASH_SIZE;
}

/** Number of one-time keys in a tree of the given height. */
export function leaves(height: number): number {
  return 2 ** height;
}

/** Tells whether height is one a commit may use. */
export function isHeight(height: number): boolean {
  return Number.isInteger(height) && height >= MIN_HEIGHT && height <= MAX_HEIGHT;
}
