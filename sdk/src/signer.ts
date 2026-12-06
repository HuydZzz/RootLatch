import { concat, utf8 } from "./bytes.js";
import {
  DIGEST_BITS,
  DOMAIN,
  ENTROPY_SIZE,
  HASH_SIZE,
  PUBLIC_KEY_SIZE,
  isHeight,
  leaves,
  proofSize,
} from "./constants.js";
import { type HashName, type Hasher, hasher, isHashName, sum } from "./hash.js";
import { type CommitID, idBytes } from "./message.js";

// Key derivation, as specified in the documentation of the Gno package
// qrcsigner. Each of the two trees first gets a seed of its own, computed
// with the hash function of the other tree:
//
//   seed(sha256)    = Keccak256("QuantumRecoveryCommit/v1/seed/sha256"    || 0x00 || entropy)
//   seed(keccak256) = SHA256(   "QuantumRecoveryCommit/v1/seed/keccak256" || 0x00 || entropy)
//
// From there on a tree only uses its own function. The secret number side
// (0 or 1) of digest bit number bit, in the one-time key number leaf, is
//
//   info              = "QuantumRecoveryCommit/v1/secret" || 0x00 || idBytes
//                       || uint32 leaf || uint16 bit || uint8 side
//   secret(sha256)    = HMAC-SHA256(key = seed, message = info)
//   secret(keccak256) = Keccak256(seed || info)

const HMAC_BLOCK_SIZE = 64;
const TAIL_SIZE = 7; // uint32 leaf || uint16 bit || uint8 side

/** Derives the secrets of one tree. Everything but the last 7 bytes of the input is hashed once. */
class SecretSource {
  private readonly inner: Hasher;
  private readonly outer: Hasher | undefined;
  private readonly tail = new Uint8Array(TAIL_SIZE);

  constructor(hash: HashName, entropy: Uint8Array, id: CommitID) {
    const seed = treeSeed(hash, entropy);
    const info = concat(utf8(`${DOMAIN}/secret`), Uint8Array.of(0x00), idBytes(id));
    if (hash === "sha256") {
      const ipad = new Uint8Array(HMAC_BLOCK_SIZE).fill(0x36);
      const opad = new Uint8Array(HMAC_BLOCK_SIZE).fill(0x5c);
      for (let i = 0; i < seed.length; i++) {
        ipad[i]! ^= seed[i]!;
        opad[i]! ^= seed[i]!;
      }
      this.inner = hasher(hash).update(ipad).update(info);
      this.outer = hasher(hash).update(opad);
      ipad.fill(0);
      opad.fill(0);
    } else {
      this.inner = hasher(hash).update(seed).update(info);
      this.outer = undefined;
    }
    seed.fill(0);
  }

  secret(leaf: number, bit: number, side: number): Uint8Array {
    const tail = this.tail;
    tail[0] = leaf >>> 24;
    tail[1] = leaf >>> 16;
    tail[2] = leaf >>> 8;
    tail[3] = leaf;
    tail[4] = bit >>> 8;
    tail[5] = bit;
    tail[6] = side;
    const digest = this.inner.clone().update(tail).digest();
    return this.outer === undefined ? digest : this.outer.clone().update(digest).digest();
  }
}

/** The seed of the tree built on hash, computed with the function of the other tree. */
function treeSeed(hash: HashName, entropy: Uint8Array): Uint8Array {
  const input = concat(utf8(`${DOMAIN}/seed/${hash}`), Uint8Array.of(0x00), entropy);
  return sum(hash === "sha256" ? "keccak256" : "sha256", input);
}

/** Options of the derivations that leave the thread free between leaves. */
export interface DeriveOptions {
  /** Called as one-time keys get derived, with the number done and the total. */
  onProgress?: (done: number, total: number) => void;
  /** Stops the derivation when aborted. */
  signal?: AbortSignal;
  /** Number of one-time keys derived between two pauses. Default 4. */
  batch?: number;
}

function pause(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

function checkArguments(hash: HashName, entropy: Uint8Array, height: number): void {
  if (!isHashName(hash)) throw new Error(`unknown hash function: ${String(hash)}`);
  if (entropy.length !== ENTROPY_SIZE) throw new RangeError("entropy must be 32 bytes long");
  if (!isHeight(height)) throw new RangeError("tree height out of range");
}

/** The one-time keys of one of the two commits of an account. */
export class Tree {
  /** Hash function the tree is built on. */
  readonly hash: HashName;
  /** Height of the tree. */
  readonly height: number;
  private readonly source: SecretSource;
  /** levels[0] holds the leaf hashes side by side, levels[height] the root. */
  private readonly levels: Uint8Array[];

  private constructor(hash: HashName, height: number, source: SecretSource, leafHashes: Uint8Array) {
    this.hash = hash;
    this.height = height;
    this.source = source;
    this.levels = [leafHashes];
    const node = new Uint8Array(1 + 2 * HASH_SIZE);
    node[0] = 0x01;
    let level = leafHashes;
    while (level.length > HASH_SIZE) {
      const next = new Uint8Array(level.length / 2);
      for (let at = 0; at < next.length; at += HASH_SIZE) {
        node.set(level.subarray(2 * at, 2 * at + 2 * HASH_SIZE), 1);
        next.set(sum(hash, node), at);
      }
      this.levels.push(next);
      level = next;
    }
  }

  /** Hash of the public key of one-time key number leaf: 512 secrets, each hashed once. */
  private static leafHash(hash: HashName, source: SecretSource, leaf: number): Uint8Array {
    const publicKey = new Uint8Array(1 + PUBLIC_KEY_SIZE);
    publicKey[0] = 0x00;
    for (let bit = 0; bit < DIGEST_BITS; bit++) {
      for (let side = 0; side < 2; side++) {
        const secret = source.secret(leaf, bit, side);
        publicKey.set(sum(hash, secret), 1 + (2 * bit + side) * HASH_SIZE);
        secret.fill(0);
      }
    }
    return sum(hash, publicKey);
  }

  /**
   * Derives the tree of commit id built on the named hash function. It
   * computes every public key of the tree and blocks the thread meanwhile:
   * about a second for 64 keys. See deriveAsync.
   */
  static derive(hash: HashName, entropy: Uint8Array, id: CommitID, height: number): Tree {
    checkArguments(hash, entropy, height);
    const source = new SecretSource(hash, entropy, id);
    const count = leaves(height);
    const leafHashes = new Uint8Array(count * HASH_SIZE);
    for (let leaf = 0; leaf < count; leaf++) {
      leafHashes.set(Tree.leafHash(hash, source, leaf), leaf * HASH_SIZE);
    }
    return new Tree(hash, height, source, leafHashes);
  }

  /** Like derive, but pauses between batches of keys so that a page stays responsive. */
  static async deriveAsync(
    hash: HashName,
    entropy: Uint8Array,
    id: CommitID,
    height: number,
    options: DeriveOptions = {},
  ): Promise<Tree> {
    checkArguments(hash, entropy, height);
    const source = new SecretSource(hash, entropy, id);
    const count = leaves(height);
    const batch = Math.max(1, options.batch ?? 4);
    const leafHashes = new Uint8Array(count * HASH_SIZE);
    for (let leaf = 0; leaf < count; leaf++) {
      leafHashes.set(Tree.leafHash(hash, source, leaf), leaf * HASH_SIZE);
      if ((leaf + 1) % batch === 0 || leaf + 1 === count) {
        options.onProgress?.(leaf + 1, count);
        await pause();
        options.signal?.throwIfAborted();
      }
    }
    return new Tree(hash, height, source, leafHashes);
  }

  /** The commit: the root of the tree. */
  root(): Uint8Array {
    return this.levels[this.height]!.slice();
  }

  /**
   * Signs msg with one-time key number leaf and returns the proof the
   * registry expects.
   *
   * A one-time key must sign a single message. Signing two different
   * messages with the same leaf gives away enough of the key for anyone to
   * forge a third signature. Use a Journal to keep track of what was signed.
   */
  sign(leaf: number, msg: Uint8Array): Uint8Array {
    if (!Number.isInteger(leaf) || leaf < 0 || leaf >= leaves(this.height)) {
      throw new RangeError("leaf index out of range");
    }
    const digest = sum(this.hash, msg);
    const proof = new Uint8Array(proofSize(this.height));
    let at = 0;
    for (let bit = 0; bit < DIGEST_BITS; bit++) {
      const selected = (digest[bit >> 3]! >> (7 - (bit & 7))) & 1;
      for (let side = 0; side < 2; side++) {
        // The secret on the side the digest bit selects, the hash of the
        // secret on the other side.
        const secret = this.source.secret(leaf, bit, side);
        proof.set(side === selected ? secret : sum(this.hash, secret), at);
        secret.fill(0);
        at += HASH_SIZE;
      }
    }
    let index = leaf;
    for (let level = 0; level < this.height; level++) {
      const sibling = index ^ 1;
      proof.set(this.levels[level]!.subarray(sibling * HASH_SIZE, (sibling + 1) * HASH_SIZE), at);
      at += HASH_SIZE;
      index >>= 1;
    }
    return proof;
  }
}

/** A pair of values, one per tree of a commit. */
export interface PerHash<T> {
  sha256: T;
  keccak256: T;
}

/** Both trees of a Quantum Recovery Commit. */
export class Kit {
  /** The commit the kit belongs to. */
  readonly id: CommitID;
  /** Height of both trees. */
  readonly height: number;
  private readonly trees: PerHash<Tree>;

  private constructor(id: CommitID, height: number, trees: PerHash<Tree>) {
    this.id = id;
    this.height = height;
    this.trees = trees;
  }

  /** Derives both trees of commit id from the kit entropy. Blocks the thread: see deriveAsync. */
  static derive(entropy: Uint8Array, id: CommitID, height: number): Kit {
    return new Kit({ ...id }, height, {
      sha256: Tree.derive("sha256", entropy, id, height),
      keccak256: Tree.derive("keccak256", entropy, id, height),
    });
  }

  /** Like derive, but pauses between batches of keys. Progress counts the keys of both trees. */
  static async deriveAsync(
    entropy: Uint8Array,
    id: CommitID,
    height: number,
    options: DeriveOptions = {},
  ): Promise<Kit> {
    const total = 2 * leaves(height);
    const first: DeriveOptions = { ...options, onProgress: (done) => options.onProgress?.(done, total) };
    const second: DeriveOptions = { ...options, onProgress: (done) => options.onProgress?.(total / 2 + done, total) };
    const sha256 = await Tree.deriveAsync("sha256", entropy, id, height, first);
    const keccak256 = await Tree.deriveAsync("keccak256", entropy, id, height, second);
    return new Kit({ ...id }, height, { sha256, keccak256 });
  }

  /** The two commits to register. */
  roots(): PerHash<Uint8Array> {
    return { sha256: this.trees.sha256.root(), keccak256: this.trees.keccak256.root() };
  }

  /**
   * Signs msg with one-time key number leaf of both trees and returns the
   * two proofs. See Tree.sign about never signing twice with one leaf.
   */
  sign(leaf: number, msg: Uint8Array): PerHash<Uint8Array> {
    return { sha256: this.trees.sha256.sign(leaf, msg), keccak256: this.trees.keccak256.sign(leaf, msg) };
  }
}
