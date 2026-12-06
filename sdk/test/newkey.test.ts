import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { describe, it } from "node:test";
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import {
  DOMAIN,
  NEW_KEY_TYPE,
  bytesToHex,
  checkKey,
  checkKeyType,
  deriveNewKey,
  equal,
  fingerprint,
  shortDigest,
  sum,
} from "../src/index.js";

const ENTROPY = Uint8Array.from({ length: 32 }, (_, i) => i);
const ACCOUNT = "g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5";
const OTHER_ACCOUNT = "g1us8428u2a5satrlxzagqqa5m6vmuze025anjlj";

// Pinned from the first build of deriveNewKey (entropy 0..31, ACCOUNT, index 0),
// so that any change to the derivation shows up here.
const PINNED_SHA256 = "2ae2fc4938e502534e208c27a68c58878be290c88a594ba9ff202b8f68549009";

// The derivation written out a second way, with Node's own HMAC and the byte
// layout spelled by hand, so the test checks the formula in newkey.ts and not
// the code against itself.
function seedByHand(entropy: Uint8Array, account: string, index: number): Uint8Array {
  const accountBytes = Buffer.from(account, "utf8");
  const length = Buffer.alloc(2);
  length.writeUInt16BE(accountBytes.length);
  const counter = Buffer.alloc(4);
  counter.writeUInt32BE(index);
  const message = Buffer.concat([
    Buffer.from("QuantumRecoveryCommit/v1/new-key/ML-DSA-65", "utf8"),
    Buffer.of(0x00),
    length,
    accountBytes,
    counter,
  ]);
  return new Uint8Array(createHmac("sha256", entropy).update(message).digest());
}

describe("deriveNewKey", () => {
  const key = deriveNewKey(ENTROPY, ACCOUNT);

  it("gives an ML-DSA-65 key of the standard sizes", () => {
    assert.equal(key.type, "ML-DSA-65");
    assert.equal(key.publicKey.length, 1952);
    assert.equal(key.publicKey.length, ml_dsa65.lengths.publicKey);
    assert.equal(key.secretKey.length, ml_dsa65.lengths.secretKey);
  });

  it("matches the pinned key", () => {
    assert.equal(bytesToHex(sum("sha256", key.publicKey)), PINNED_SHA256);
    assert.equal(fingerprint(key.publicKey), "2ae2…9009");
  });

  it("follows the documented formula", () => {
    assert.equal(`${DOMAIN}/new-key/${NEW_KEY_TYPE}`, "QuantumRecoveryCommit/v1/new-key/ML-DSA-65");
    for (const [account, index] of [
      [ACCOUNT, 0],
      [ACCOUNT, 7],
      [OTHER_ACCOUNT, 0],
    ] as const) {
      const expected = ml_dsa65.keygen(seedByHand(ENTROPY, account, index));
      const derived = deriveNewKey(ENTROPY, account, index);
      assert.equal(equal(derived.publicKey, expected.publicKey), true);
      assert.equal(equal(derived.secretKey, expected.secretKey), true);
    }
  });

  it("gives the same key every time", () => {
    const again = deriveNewKey(ENTROPY.slice(), ACCOUNT);
    assert.equal(equal(again.publicKey, key.publicKey), true);
    assert.equal(equal(again.secretKey, key.secretKey), true);
  });

  it("leaves the entropy it was given untouched", () => {
    const entropy = ENTROPY.slice();
    deriveNewKey(entropy, ACCOUNT);
    assert.equal(equal(entropy, ENTROPY), true);
  });

  it("gives another key for another account, index or entropy", () => {
    const others = [
      deriveNewKey(ENTROPY, OTHER_ACCOUNT),
      deriveNewKey(ENTROPY, ACCOUNT, 1),
      deriveNewKey(ENTROPY, ACCOUNT, 0xffffffff),
      deriveNewKey(Uint8Array.from(ENTROPY, (b, i) => (i === 31 ? b ^ 1 : b)), ACCOUNT),
    ];
    const seen = new Set([bytesToHex(key.publicKey)]);
    for (const other of others) seen.add(bytesToHex(other.publicKey));
    assert.equal(seen.size, others.length + 1);
  });

  it("holds a secret key that belongs to its public key and signs", () => {
    assert.equal(equal(ml_dsa65.getPublicKey(key.secretKey), key.publicKey), true);
    const message = new TextEncoder().encode("withdraw 10 GNOT to g1us8428u2a5satrlxzagqqa5m6vmuze025anjlj");
    const signature = ml_dsa65.sign(message, key.secretKey);
    assert.equal(ml_dsa65.verify(signature, message, key.publicKey), true);

    const tampered = Uint8Array.from(message, (b, i) => (i === 0 ? b ^ 1 : b));
    assert.equal(ml_dsa65.verify(signature, tampered, key.publicKey), false);
    assert.equal(ml_dsa65.verify(signature, message, deriveNewKey(ENTROPY, ACCOUNT, 1).publicKey), false);
  });

  it("is a key the registry accepts", () => {
    assert.doesNotThrow(() => checkKeyType(NEW_KEY_TYPE));
    assert.doesNotThrow(() => checkKey(key.publicKey));
  });

  it("refuses bad input", () => {
    assert.throws(() => deriveNewKey(ENTROPY.slice(1), ACCOUNT), RangeError);
    assert.throws(() => deriveNewKey(new Uint8Array(33), ACCOUNT), RangeError);
    assert.throws(() => deriveNewKey(ENTROPY, `${ACCOUNT.slice(0, -1)}6`), RangeError);
    assert.throws(() => deriveNewKey(ENTROPY, ACCOUNT.toUpperCase()), RangeError);
    assert.throws(() => deriveNewKey(ENTROPY, ""), RangeError);
    assert.throws(() => deriveNewKey(ENTROPY, ACCOUNT, -1), RangeError);
    assert.throws(() => deriveNewKey(ENTROPY, ACCOUNT, 1.5), RangeError);
    assert.throws(() => deriveNewKey(ENTROPY, ACCOUNT, 2 ** 32), RangeError);
    assert.throws(() => deriveNewKey(ENTROPY, ACCOUNT, Number.NaN), RangeError);
  });
});

describe("shortDigest", () => {
  it("keeps the first and last four characters", () => {
    assert.equal(shortDigest(PINNED_SHA256), "2ae2…9009");
  });

  it("refuses anything but a SHA-256 digest in lowercase hex", () => {
    assert.throws(() => shortDigest(PINNED_SHA256.toUpperCase()), RangeError);
    assert.throws(() => shortDigest(PINNED_SHA256.slice(2)), RangeError);
    assert.throws(() => shortDigest(`${PINNED_SHA256}00`), RangeError);
    assert.throws(() => shortDigest(`${PINNED_SHA256.slice(1)}g`), RangeError);
    assert.throws(() => shortDigest(""), RangeError);
  });
});
