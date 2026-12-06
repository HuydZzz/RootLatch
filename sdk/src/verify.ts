import { equal } from "./bytes.js";
import { DIGEST_BITS, HASH_SIZE, PUBLIC_KEY_SIZE, SIGNATURE_SIZE, isHeight, leaves, proofSize } from "./constants.js";
import { type HashName, isHashName, sum } from "./hash.js";

/** What verify found. Anything but "ok" is a refusal. */
export type Verdict =
  | "ok"
  | "unknown-hash"
  | "height-out-of-range"
  | "leaf-out-of-range"
  | "wrong-proof-size"
  | "mismatch";

/**
 * Checks a proof against a commit, exactly as the registry does on chain.
 *
 * The verdict is "ok" when proof shows that msg was signed by the Lamport key
 * stored at leaf of the Merkle tree of the given height whose root is root,
 * everything hashed with the named function.
 *
 * A wallet runs this on its own proofs before sending them: a proof the chain
 * would refuse then costs nothing.
 */
export function verify(
  hash: HashName,
  root: Uint8Array,
  height: number,
  leaf: number,
  msg: Uint8Array,
  proof: Uint8Array,
): Verdict {
  if (!isHashName(hash)) return "unknown-hash";
  if (!isHeight(height)) return "height-out-of-range";
  if (!Number.isInteger(leaf) || leaf < 0 || leaf >= leaves(height)) return "leaf-out-of-range";
  if (proof.length !== proofSize(height)) return "wrong-proof-size";

  // A signature is the public key with, in every pair, the hash selected by
  // the digest bit replaced by its secret. Hashing each of these secrets
  // where it stands gives the public key back.
  const digest = sum(hash, msg);
  const leafInput = new Uint8Array(1 + PUBLIC_KEY_SIZE);
  leafInput[0] = 0x00;
  leafInput.set(proof.subarray(0, SIGNATURE_SIZE), 1);
  for (let bit = 0; bit < DIGEST_BITS; bit++) {
    const selected = (digest[bit >> 3]! >> (7 - (bit & 7))) & 1;
    const at = 1 + (2 * bit + selected) * HASH_SIZE;
    leafInput.set(sum(hash, leafInput.subarray(at, at + HASH_SIZE)), at);
  }

  // Up the tree, one sibling per level, bottom first.
  let node = sum(hash, leafInput);
  const inner = new Uint8Array(1 + 2 * HASH_SIZE);
  inner[0] = 0x01;
  let index = leaf;
  for (let level = 0; level < height; level++) {
    const at = SIGNATURE_SIZE + level * HASH_SIZE;
    const sibling = proof.subarray(at, at + HASH_SIZE);
    if ((index & 1) === 0) {
      inner.set(node, 1);
      inner.set(sibling, 1 + HASH_SIZE);
    } else {
      inner.set(sibling, 1);
      inner.set(node, 1 + HASH_SIZE);
    }
    node = sum(hash, inner);
    index >>= 1;
  }
  return root.length === HASH_SIZE && equal(node, root) ? "ok" : "mismatch";
}
