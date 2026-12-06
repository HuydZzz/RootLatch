import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  WORD_COUNT,
  WordsError,
  bytesToHex,
  fromWords,
  isWord,
  newEntropy,
  splitWords,
  suggestWords,
  toWords,
} from "../src/index.js";

function words(entropy: Uint8Array): string {
  return toWords(entropy).join(" ");
}

function problem(input: string | string[]): unknown {
  try {
    fromWords(input);
  } catch (error) {
    if (error instanceof WordsError) return error.problem;
    throw error;
  }
  throw new Error("the words were accepted");
}

describe("recovery words", () => {
  it("match the BIP-39 test vectors", () => {
    assert.equal(words(new Uint8Array(32)), `${"abandon ".repeat(23)}art`);
    assert.equal(
      words(new Uint8Array(32).fill(0x7f)),
      "legal winner thank year wave sausage worth useful legal winner thank year " +
        "wave sausage worth useful legal winner thank year wave sausage worth title",
    );
    assert.equal(words(new Uint8Array(32).fill(0xff)), `${"zoo ".repeat(23)}vote`);
  });

  it("give the entropy back", () => {
    for (let i = 0; i < 20; i++) {
      const entropy = newEntropy();
      assert.equal(toWords(entropy).length, WORD_COUNT);
      assert.equal(bytesToHex(fromWords(words(entropy))), bytesToHex(entropy));
      assert.equal(bytesToHex(fromWords(toWords(entropy))), bytesToHex(entropy));
    }
  });

  it("come from fresh entropy every time", () => {
    assert.equal(newEntropy().length, 32);
    assert.notEqual(bytesToHex(newEntropy()), bytesToHex(newEntropy()));
  });

  it("can be typed loosely", () => {
    const entropy = new Uint8Array(32).fill(0x7f);
    const list = toWords(entropy);
    const numbered = list.map((word, i) => `${i + 1}. ${word}`).join("\n");
    for (const typed of [list.join("  ").toUpperCase(), `  ${list.join("\n")}\n`, numbered]) {
      assert.equal(bytesToHex(fromWords(typed)), bytesToHex(entropy));
    }
    assert.equal(bytesToHex(fromWords(list.map((word) => ` ${word.toUpperCase()} `))), bytesToHex(entropy));
    assert.deepEqual(splitWords("1. legal, 2. winner"), ["legal", "winner"]);
  });

  it("say what is wrong with them", () => {
    const list = toWords(new Uint8Array(32).fill(0x7f));
    assert.deepEqual(problem(list.slice(1).join(" ")), { kind: "count", count: 23 });
    assert.deepEqual(problem([...list, "abandon"]), { kind: "count", count: 25 });
    const misspelt = [...list];
    misspelt[4] = "wav";
    assert.deepEqual(problem(misspelt), { kind: "unknown-word", position: 5, word: "wav" });
    assert.deepEqual(problem("abandon ".repeat(24)), { kind: "checksum" });
    const swapped = [...list];
    [swapped[0], swapped[1]] = [swapped[1]!, swapped[0]!];
    assert.deepEqual(problem(swapped), { kind: "checksum" });
  });

  it("are suggested as they are typed", () => {
    const found = suggestWords("ab");
    assert.equal(found[0], "abandon");
    assert.equal(found.length, 5);
    for (const word of found) assert.equal(word.startsWith("ab"), true, word);
    assert.deepEqual(suggestWords("ZOO"), ["zoo"]);
    assert.deepEqual(suggestWords(""), []);
    assert.deepEqual(suggestWords("xyz"), []);
    assert.equal(isWord("abandon"), true);
    assert.equal(isWord("abandons"), false);
  });
});
