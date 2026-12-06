import { sha256 } from "@noble/hashes/sha2.js";
import { keccak_256 } from "@noble/hashes/sha3.js";

/**
 * The hash function a commit is built on. A commit uses its function for
 * everything: public keys, message digests and tree nodes.
 *
 * "keccak256" is Keccak-256 with the original padding, as used by the EVM,
 * not the SHA3-256 of FIPS 202.
 */
export type HashName = "sha256" | "keccak256";

/** Both hash functions, in the order the registry takes their roots and proofs. */
export const HASHES: readonly HashName[] = ["sha256", "keccak256"];

/** A hash computation in progress. */
export interface Hasher {
  update(data: Uint8Array): Hasher;
  digest(): Uint8Array;
  clone(): Hasher;
}

/** Starts a hash computation with the named function. */
export function hasher(name: HashName): Hasher {
  switch (name) {
    case "sha256":
      return sha256.create() as unknown as Hasher;
    case "keccak256":
      return keccak_256.create() as unknown as Hasher;
  }
  throw new Error(`unknown hash function: ${String(name)}`);
}

/** Returns the digest of data under the named function. */
export function sum(name: HashName, data: Uint8Array): Uint8Array {
  switch (name) {
    case "sha256":
      return sha256(data);
    case "keccak256":
      return keccak_256(data);
  }
  throw new Error(`unknown hash function: ${String(name)}`);
}

/** Tells whether name is a supported hash function. */
export function isHashName(name: unknown): name is HashName {
  return name === "sha256" || name === "keccak256";
}

/** The other hash function of a commit. */
export function otherHash(name: HashName): HashName {
  return name === "sha256" ? "keccak256" : "sha256";
}
