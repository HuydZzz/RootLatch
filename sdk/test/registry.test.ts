import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { sha256 } from "@noble/hashes/sha2.js";
import {
  type CommitID,
  type CommitRecord,
  type Registry,
  Journal,
  JournalError,
  Kit,
  LATEST_KEPT,
  LookupError,
  MAX_KEY_SIZE,
  MemoryStorage,
  bytesToHex,
  checkAuthorization,
  checkKey,
  checkKeyType,
  commitIDFor,
  fromBase64,
  hexToBytes,
  isLeafUsed,
  keysLeft,
  kitMatches,
  leaves,
  parseLatest,
  parseLookup,
  prepareAuthorize,
  prepareBind,
  prepareRotate,
  registerCall,
  utf8,
} from "../src/index.js";

interface SignatureVector {
  action: string;
  leaf: number;
  keyType?: string;
  key?: string;
  app?: string;
  payload?: string;
  proofSHA256: { sha256: string };
  proofKeccak256: { sha256: string };
}

const vectors = JSON.parse(readFileSync(new URL("../../vectors/v1.json", import.meta.url), "utf8")) as {
  commits: { entropy: string; id: CommitID; height: number; signatures: SignatureVector[] }[];
};
const first = vectors.commits[0]!;
const second = vectors.commits[1]!;
const entropy = hexToBytes(first.entropy);
const registry: Registry = { chainID: first.id.chainID, path: first.id.registry };
const kit = Kit.derive(entropy, first.id, first.height);
const nextKit = Kit.derive(hexToBytes(second.entropy), second.id, second.height);

/** The record the registry would hold for kit, with the given keys spent. */
function recordFor(k: Kit, used: number[] = []): CommitRecord {
  const roots = k.roots();
  const bitmap = new Uint8Array(leaves(k.height) / 8);
  for (const leaf of used) bitmap[leaf >> 3]! |= 1 << (leaf & 7);
  return {
    account: k.id.account,
    rank: 1,
    registeredAt: 10,
    registeredTime: 1764806400,
    generation: k.id.generation,
    rotatedAt: 0,
    height: k.height,
    rootSHA256: roots.sha256,
    rootKeccak256: roots.keccak256,
    used: bitmap,
    usedCount: used.length,
    key: null,
  };
}

function proofHashes(args: string[], at: number): string[] {
  return [bytesToHex(sha256(fromBase64(args[at]!))), bytesToHex(sha256(fromBase64(args[at + 1]!)))];
}

/** Only the given properties of value. */
function pick<T extends object, K extends keyof T>(value: T, ...keys: K[]): Pick<T, K> {
  return Object.fromEntries(keys.map((key) => [key, value[key]])) as Pick<T, K>;
}

const bindVector = first.signatures.find((s) => s.action === "bind")!;
const rotateVector = first.signatures.find((s) => s.action === "rotate")!;
const authorizeVector = first.signatures.find((s) => s.action === "authorize")!;
const bindKey = hexToBytes(bindVector.key!);

describe("Lookup answers", () => {
  const roots = kit.roots();
  const answer = {
    account: first.id.account,
    rank: 3,
    registeredAt: 120,
    registeredTime: 1764806400,
    generation: 0,
    rotatedAt: 0,
    height: 6,
    rootSHA256: bytesToHex(roots.sha256),
    rootKeccak256: bytesToHex(roots.keccak256),
    used: "0300000000000080",
    usedCount: 3,
    keyType: "ML-DSA-65",
    keySize: 1952,
    keySHA256: "ab".repeat(32),
    keyLeaf: 1,
    keyAt: 130,
    keyBinds: 2,
  };

  it("are read as the registry writes them", () => {
    const record = parseLookup(JSON.stringify(answer))!;
    assert.equal(record.account, first.id.account);
    assert.equal(record.rank, 3);
    assert.equal(bytesToHex(record.rootSHA256), answer.rootSHA256);
    assert.deepEqual(
      [0, 1, 2, 62, 63].map((leaf) => isLeafUsed(record, leaf)),
      [true, true, false, false, true],
    );
    assert.equal(keysLeft(record), 61);
    assert.deepEqual(record.key, { type: "ML-DSA-65", size: 1952, sha256: "ab".repeat(32), leaf: 1, at: 130, binds: 2 });
    assert.equal(parseLookup(JSON.stringify({ ...answer, keyType: undefined }))!.key, null);
    assert.equal(parseLookup("null"), null);
  });

  it("are refused when they are not what the registry writes", () => {
    for (const bad of [
      "",
      "[]",
      '"text"',
      JSON.stringify({ ...answer, account: "g1nope" }),
      JSON.stringify({ ...answer, height: 5 }),
      JSON.stringify({ ...answer, rank: -1 }),
      JSON.stringify({ ...answer, rank: 1.5 }),
      JSON.stringify({ ...answer, generation: 2 ** 32 }),
      JSON.stringify({ ...answer, rootSHA256: answer.rootSHA256.slice(2) }),
      JSON.stringify({ ...answer, rootKeccak256: answer.rootKeccak256.toUpperCase() }),
      JSON.stringify({ ...answer, used: "03" }),
      JSON.stringify({ ...answer, usedCount: 2 }),
      JSON.stringify({ ...answer, keySize: "1952" }),
    ]) {
      assert.throws(() => parseLookup(bad), LookupError, JSON.stringify(bad));
    }
  });
});

describe("Latest answers", () => {
  const other = "g1us8428u2a5satrlxzagqqa5m6vmuze025anjlj";
  const list = [
    { account: first.id.account, rank: 12, height: 6, usedCount: 1, generation: 0, keyType: "ML-DSA-65" },
    { account: other, rank: 11, height: 16, usedCount: 0, generation: 2 },
  ];

  it("are read as the registry writes them, newest first", () => {
    assert.deepEqual(parseLatest(JSON.stringify(list)), [
      { account: first.id.account, rank: 12, height: 6, usedCount: 1, generation: 0, keyType: "ML-DSA-65" },
      { account: other, rank: 11, height: 16, usedCount: 0, generation: 2, keyType: null },
    ]);
    assert.deepEqual(parseLatest("[]"), []);
  });

  it("are refused when they are not what the registry writes", () => {
    const [newest, older] = list;
    for (const bad of [
      "",
      "null",
      "{}",
      JSON.stringify([newest, "text"]),
      JSON.stringify([[newest]]),
      JSON.stringify([{ ...newest, account: "g1nope" }]),
      JSON.stringify([{ ...newest, height: 17 }]),
      JSON.stringify([{ ...newest, usedCount: 65 }]),
      JSON.stringify([{ ...newest, rank: "12" }]),
      JSON.stringify([{ ...newest, generation: -1 }]),
      JSON.stringify([{ ...newest, keyType: "" }]),
      JSON.stringify([{ ...newest, keyType: "[link](https://example.com)" }]),
      JSON.stringify([{ ...newest, keyType: 7 }]),
      JSON.stringify([older, newest]),
      JSON.stringify([newest, newest]),
      JSON.stringify(Array.from({ length: LATEST_KEPT + 1 }, (_, i) => ({ ...older, rank: 100 - i }))),
    ]) {
      assert.throws(() => parseLatest(bad), LookupError, JSON.stringify(bad));
    }
  });
});

describe("calls", () => {
  it("register the first commit of the account that sends them", () => {
    const call = registerCall(registry, first.id.account, kit);
    const roots = kit.roots();
    assert.deepEqual(call, {
      pkgPath: registry.path,
      func: "Register",
      args: [bytesToHex(roots.sha256), bytesToHex(roots.keccak256), "6"],
    });
    assert.throws(() => registerCall(registry, vectors.commits[2]!.id.account, kit), RangeError);
    assert.throws(() => registerCall({ ...registry, chainID: "onyx-1" }, first.id.account, kit), RangeError);
    assert.throws(() => registerCall(registry, first.id.account, nextKit), RangeError);
  });

  it("bind a key with exactly the proofs of the test vectors", () => {
    const journal = new Journal(new MemoryStorage());
    const prepared = prepareBind({ registry, record: recordFor(kit), kit, journal, keyType: "ML-DSA-65", key: bindKey, strategy: "lowest" });
    assert.deepEqual(pick(prepared, "leaf", "reused", "landed"), { leaf: 0, reused: false, landed: false });
    assert.equal(prepared.call.func, "Bind");
    assert.equal(prepared.call.pkgPath, registry.path);
    assert.deepEqual(prepared.call.args.slice(0, 3), [first.id.account, "0", "ML-DSA-65"]);
    assert.equal(bytesToHex(fromBase64(prepared.call.args[3]!)), bindVector.key);
    assert.deepEqual(proofHashes(prepared.call.args, 4), [bindVector.proofSHA256.sha256, bindVector.proofKeccak256.sha256]);
  });

  it("rotate with exactly the proofs of the test vectors", () => {
    const journal = new Journal(new MemoryStorage());
    const prepared = prepareRotate({ registry, record: recordFor(kit, [0]), kit, next: nextKit, journal, strategy: "lowest" });
    const roots = nextKit.roots();
    assert.equal(prepared.leaf, rotateVector.leaf);
    assert.equal(prepared.call.func, "Rotate");
    assert.deepEqual(prepared.call.args.slice(0, 5), [
      first.id.account,
      String(rotateVector.leaf),
      bytesToHex(roots.sha256),
      bytesToHex(roots.keccak256),
      "6",
    ]);
    assert.deepEqual(proofHashes(prepared.call.args, 5), [rotateVector.proofSHA256.sha256, rotateVector.proofKeccak256.sha256]);
  });

  it("approve a payload with exactly the proofs of the test vectors", () => {
    // The vector signs with the last of the 64 keys: a journal that picks the
    // last free key, while one more is left for a rotation, takes it.
    const record = recordFor(kit);
    const journal = new Journal(new MemoryStorage(), { random: (bound) => bound - 1 });
    const app = authorizeVector.app!;
    const approval = prepareAuthorize({ registry, record, kit, journal, app, payload: hexToBytes(authorizeVector.payload!) });
    assert.deepEqual(pick(approval, "leaf", "reused", "landed"), { leaf: authorizeVector.leaf, reused: false, landed: false });
    assert.deepEqual(
      [bytesToHex(sha256(approval.proofs.sha256)), bytesToHex(sha256(approval.proofs.keccak256))],
      [authorizeVector.proofSHA256.sha256, authorizeVector.proofKeccak256.sha256],
    );
  });

  it("check an approval signed earlier against the commit as it is now", () => {
    const record = recordFor(kit);
    const app = "gno.land/r/demo/vault";
    const payload = utf8("stop nonce 0 valid until 1767225600");
    const approval = prepareAuthorize({ registry, record, kit, journal: new Journal(new MemoryStorage()), app, payload });
    const check = { registry, record, app, payload, leaf: approval.leaf, proofs: approval.proofs };
    assert.equal(checkAuthorization(check), "ok");

    // Another payload, another realm, another registry: the proofs no longer hold.
    assert.equal(checkAuthorization({ ...check, payload: utf8("stop nonce 1 valid until 1767225600") }), "mismatch");
    assert.equal(checkAuthorization({ ...check, app: "gno.land/r/demo/other" }), "mismatch");
    assert.equal(checkAuthorization({ ...check, registry: { ...registry, path: "gno.land/r/other/qrcregistry/v1" } }), "mismatch");
    // Another key's proofs, or a damaged proof.
    assert.equal(checkAuthorization({ ...check, leaf: (approval.leaf + 1) % 64 }), "mismatch");
    const damaged = approval.proofs.sha256.slice();
    damaged[100]! ^= 1;
    assert.equal(checkAuthorization({ ...check, proofs: { ...approval.proofs, sha256: damaged } }), "mismatch");
    assert.equal(checkAuthorization({ ...check, proofs: { ...approval.proofs, keccak256: approval.proofs.sha256 } }), "mismatch");
    // The key spent since, or the account on new keys since.
    assert.equal(checkAuthorization({ ...check, record: recordFor(kit, [approval.leaf]) }), "spent");
    assert.equal(checkAuthorization({ ...check, record: recordFor(nextKit) }), "mismatch");
    assert.equal(checkAuthorization({ ...check, leaf: 64 }), "leaf-out-of-range");
    assert.equal(checkAuthorization({ ...check, leaf: -1 }), "leaf-out-of-range");
  });

  it("approve nothing for words that do not hold the current commit, or for no realm", () => {
    const record = recordFor(kit);
    const journal = new Journal(new MemoryStorage());
    const otherWords = Kit.derive(new Uint8Array(32).fill(9), first.id, first.height);
    assert.throws(() => prepareAuthorize({ registry, record, kit: otherWords, journal, app: authorizeVector.app!, payload: utf8("x") }), {
      message: /these words do not hold the current commit/,
    });
    assert.throws(() => prepareAuthorize({ registry, record, kit, journal, app: "", payload: utf8("x") }), RangeError);
    assert.deepEqual(journal.entries(first.id), []);
  });

  it("refuse words that do not hold the current commit", () => {
    const record = recordFor(kit);
    assert.equal(kitMatches(kit, registry, record), true);
    const otherWords = Kit.derive(new Uint8Array(32).fill(9), first.id, first.height);
    const staleGeneration = Kit.derive(entropy, second.id, second.height);
    for (const wrong of [otherWords, staleGeneration]) {
      assert.equal(kitMatches(wrong, registry, record), false);
      const journal = new Journal(new MemoryStorage());
      assert.throws(() => prepareBind({ registry, record, kit: wrong, journal, keyType: "ML-DSA-65", key: bindKey }), {
        message: /these words do not hold the current commit/,
      });
    }
    assert.equal(kitMatches(kit, { ...registry, path: "gno.land/r/other/qrcregistry/v1" }, record), false);
  });

  it("only rotate to the next generation of the same commit", () => {
    const journal = new Journal(new MemoryStorage());
    const record = recordFor(kit);
    for (const next of [kit, Kit.derive(entropy, { ...first.id, generation: 2 }, 6), Kit.derive(entropy, { ...second.id, account: vectors.commits[2]!.id.account }, 6)]) {
      assert.throws(() => prepareRotate({ registry, record, kit, next, journal }), RangeError);
    }
  });

  it("refuse key types and keys the registry refuses", () => {
    for (const ok of ["ML-DSA-65", "SLH-DSA-SHA2-128s", "x", "a/b+c_d.e-f", "9".repeat(64)]) {
      assert.doesNotThrow(() => checkKeyType(ok), ok);
    }
    for (const bad of ["", "x".repeat(65), "-abc", ".abc", "/abc", "ML DSA", "é", "a\n", "`x`", "[x](y)"]) {
      assert.throws(() => checkKeyType(bad), RangeError, JSON.stringify(bad));
    }
    assert.throws(() => checkKey(new Uint8Array(0)), RangeError);
    assert.doesNotThrow(() => checkKey(new Uint8Array(MAX_KEY_SIZE)));
    assert.throws(() => checkKey(new Uint8Array(MAX_KEY_SIZE + 1)), RangeError);
    const journal = new Journal(new MemoryStorage());
    assert.throws(() => prepareBind({ registry, record: recordFor(kit), kit, journal, keyType: "bad type", key: bindKey }), RangeError);
    assert.deepEqual(journal.entries(first.id), []);
  });
});

describe("the journal", () => {
  const id = commitIDFor(registry, recordFor(kit));
  const bind = (journal: Journal, record: CommitRecord, key = bindKey, strategy: "lowest" | "random" = "lowest") =>
    prepareBind({ registry, record, kit, journal, keyType: "ML-DSA-65", key, strategy });

  it("signs a request again with the key that signed it before", () => {
    const journal = new Journal(new MemoryStorage());
    const once = bind(journal, recordFor(kit));
    const again = bind(journal, recordFor(kit));
    assert.deepEqual(again, { ...once, reused: true });
    const landed = bind(journal, recordFor(kit, [0]));
    assert.deepEqual(pick(landed, "leaf", "reused", "landed"), { leaf: 0, reused: true, landed: true });
  });

  it("never signs a different request with a key that signed before", () => {
    const journal = new Journal(new MemoryStorage());
    assert.equal(bind(journal, recordFor(kit)).leaf, 0);
    const other = bindKey.slice();
    other[0]! ^= 1;
    assert.equal(bind(journal, recordFor(kit), other).leaf, 1);
    assert.equal(bind(journal, recordFor(kit, [2, 3]), other.subarray(1)).leaf, 4);
    assert.deepEqual(
      journal.entries(id).map((entry) => entry.leaf),
      [0, 1, 4],
    );
  });

  it("is kept in its storage", () => {
    const storage = new MemoryStorage();
    bind(new Journal(storage, { now: () => 1234 }), recordFor(kit));
    const entries = new Journal(storage).entries(id);
    assert.equal(entries.length, 1);
    assert.deepEqual(pick(entries[0]!, "leaf", "at"), { leaf: 0, at: 1234 });
    const other = bindKey.slice();
    other[5]! ^= 1;
    assert.equal(bind(new Journal(storage), recordFor(kit), other).leaf, 1);
  });

  it("refuses to work from a damaged journal", () => {
    for (const damaged of ["{", "null", "[]", '{"v":2,"entries":[]}', '{"v":1,"entries":[{"leaf":0,"message":"00","at":1}]}', '{"v":1,"entries":[{"leaf":0,"message":"' + "0".repeat(64) + '","at":1},{"leaf":0,"message":"' + "1".repeat(64) + '","at":2}]}']) {
      const storage = new MemoryStorage();
      storage.setItem(Journal.storageKey(id), damaged);
      assert.throws(() => bind(new Journal(storage), recordFor(kit)), JournalError, damaged);
    }
  });

  it("keeps the last key for a rotation", () => {
    const allButLast = Array.from({ length: 63 }, (_, leaf) => leaf);
    const journal = new Journal(new MemoryStorage());
    assert.throws(() => bind(journal, recordFor(kit, allButLast)), { message: /renew the keys first/ });
    const rotation = prepareRotate({ registry, record: recordFor(kit, allButLast), kit, next: nextKit, journal });
    assert.equal(rotation.leaf, 63);
    const all = [...allButLast, 63];
    assert.throws(() => prepareRotate({ registry, record: recordFor(kit, all), kit, next: nextKit, journal: new Journal(new MemoryStorage()) }), {
      message: /no one-time key is left/,
    });
  });

  it("takes approvals as requests like any other", () => {
    const journal = new Journal(new MemoryStorage());
    const app = authorizeVector.app!;
    const approve = (payload: string, record = recordFor(kit), realm = app) =>
      prepareAuthorize({ registry, record, kit, journal, app: realm, payload: utf8(payload), strategy: "lowest" });
    assert.equal(approve("withdraw 1ugnot").leaf, 0);
    assert.deepEqual(pick(approve("withdraw 1ugnot"), "leaf", "reused", "landed"), { leaf: 0, reused: true, landed: false });
    assert.deepEqual(pick(approve("withdraw 1ugnot", recordFor(kit, [0])), "leaf", "reused", "landed"), { leaf: 0, reused: true, landed: true });
    assert.equal(approve("withdraw 2ugnot").leaf, 1);
    assert.equal(approve("withdraw 1ugnot", recordFor(kit), "gno.land/r/other/app").leaf, 2);
    assert.equal(bind(journal, recordFor(kit)).leaf, 3);
    const allButLast = Array.from({ length: 63 }, (_, leaf) => leaf);
    assert.throws(() => approve("withdraw 3ugnot", recordFor(kit, allButLast)), { message: /renew the keys first/ });
  });

  it("picks keys at random by default", () => {
    const record = recordFor(kit, [5, 9]);
    const last = new Journal(new MemoryStorage(), { random: (bound) => bound - 1 });
    assert.equal(bind(last, record, bindKey, "random").leaf, 63);
    const picks = new Set<number>();
    for (let i = 0; i < 40; i++) {
      const leaf = prepareBind({ registry, record, kit, journal: new Journal(new MemoryStorage()), keyType: "ML-DSA-65", key: bindKey }).leaf;
      assert.equal(isLeafUsed(record, leaf), false);
      picks.add(leaf);
    }
    assert.ok(picks.size > 1);
  });
});
