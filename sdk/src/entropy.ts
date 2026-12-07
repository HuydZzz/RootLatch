import { randomBytes } from "@noble/hashes/utils.js";
import { entropyToMnemonic, mnemonicToEntropy } from "@scure/bip39";
import { wordlist } from "@scure/bip39/wordlists/english.js";
import { ENTROPY_SIZE } from "./constants.js";

// A kit is derived from 32 bytes of entropy. People keep them as the 24
// words of the BIP-39 English list that encode them, the last word holding a
// checksum.
//
// These words are a secret of their own. They must not be the seed phrase of
// a wallet, nor be derived from the classical key of the account they
// protect: whoever breaks that key would then hold the one-time keys too.

/** Number of words that encode the entropy of a kit. */
export const WORD_COUNT = 24;

/** Fresh entropy for a kit, from the platform's secure random generator. */
export function newEntropy(): Uint8Array {
  return randomBytes(ENTROPY_SIZE);
}

/** The 24 words that encode entropy. */
export function toWords(entropy: Uint8Array): string[] {
  if (entropy.length !== ENTROPY_SIZE) throw new RangeError("entropy must be 32 bytes long");
  return entropyToMnemonic(entropy, wordlist).split(" ");
}

/** Why a set of words was refused. Positions count from 1. */
export type WordsProblem =
  | { kind: "count"; count: number }
  | { kind: "unknown-word"; position: number; word: string }
  | { kind: "checksum" };

export class WordsError extends Error {
  readonly problem: WordsProblem;

  constructor(problem: WordsProblem) {
    super(describe(problem));
    this.problem = problem;
    this.name = "WordsError";
  }
}

function describe(problem: WordsProblem): string {
  switch (problem.kind) {
    case "count":
      return `expected ${WORD_COUNT} words, got ${problem.count}`;
    case "unknown-word":
      return `word ${problem.position} is not in the word list: ${problem.word}`;
    case "checksum":
      return "these words do not belong together: at least one of them is wrong";
  }
}

function normalize(text: string): string {
  return text.normalize("NFKD").trim().toLowerCase();
}

/**
 * Splits what a person typed or pasted into words. Anything but letters
 * separates words, so a numbered list pastes as well as a plain one.
 */
export function splitWords(text: string): string[] {
  return normalize(text)
    .split(/[^a-z]+/)
    .filter((word) => word.length > 0);
}

/**
 * Reads the 24 words back into entropy: one string holding all of them, or
 * one string per word as typed in separate boxes. Throws a WordsError that
 * says what is wrong.
 */
export function fromWords(input: string | readonly string[]): Uint8Array {
  const words = typeof input === "string" ? splitWords(input) : input.map(normalize);
  if (words.length !== WORD_COUNT) throw new WordsError({ kind: "count", count: words.length });
  words.forEach((word, i) => {
    if (!isWord(word)) throw new WordsError({ kind: "unknown-word", position: i + 1, word });
  });
  try {
    return mnemonicToEntropy(words.join(" "), wordlist);
  } catch {
    throw new WordsError({ kind: "checksum" });
  }
}

let known: Set<string> | undefined;

/** Tells whether word is one of the 2048 words of the list. */
export function isWord(word: string): boolean {
  known ??= new Set(wordlist);
  return known.has(word);
}

/** The words of the list that start with prefix, in list order, at most limit of them. */
export function suggestWords(prefix: string, limit = 5): string[] {
  const start = normalize(prefix);
  if (start.length === 0) return [];
  const found: string[] = [];
  for (const word of wordlist) {
    if (found.length >= limit) break;
    if (word.startsWith(start)) found.push(word);
  }
  return found;
}
