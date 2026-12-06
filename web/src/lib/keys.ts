import { MAX_KEY_SIZE, checkKeyType, fromBase64, hexToBytes } from "@rootlatch/sdk";

/** Public key schemes people can pick when they bring their own key, with their key size. */
export const KEY_TYPES: { type: string; size: number | null }[] = [
  { type: "ML-DSA-65", size: 1952 },
  { type: "ML-DSA-44", size: 1312 },
  { type: "ML-DSA-87", size: 2592 },
  { type: "SLH-DSA-SHA2-128s", size: 32 },
  { type: "SLH-DSA-SHA2-128f", size: 32 },
  { type: "SLH-DSA-SHAKE-128s", size: 32 },
  { type: "FN-DSA-512", size: 897 },
];

export type ParsedKey = { ok: true; key: Uint8Array } | { ok: false; problem: string };

/**
 * Reads a public key pasted as hexadecimal (with or without 0x) or base64,
 * and checks it has the size its scheme gives it.
 */
export function parsePublicKey(text: string, type: string): ParsedKey {
  const compact = text.replace(/\s+/g, "");
  if (compact === "") return { ok: false, problem: "Paste the public key." };
  let key: Uint8Array | null = null;
  const hex = compact.replace(/^0x/i, "");
  if (/^[0-9a-fA-F]+$/.test(hex) && hex.length % 2 === 0) {
    key = hexToBytes(hex.toLowerCase());
  } else if (/^[A-Za-z0-9+/_-]+={0,2}$/.test(compact)) {
    try {
      key = fromBase64(compact.replace(/-/g, "+").replace(/_/g, "/"));
    } catch {
      key = null;
    }
  }
  if (key === null) return { ok: false, problem: "Use hexadecimal or base64." };
  if (key.length === 0 || key.length > MAX_KEY_SIZE) return { ok: false, problem: "This key is too long." };
  try {
    checkKeyType(type);
  } catch {
    return { ok: false, problem: "Pick a key type." };
  }
  const expected = KEY_TYPES.find((entry) => entry.type === type)?.size ?? null;
  if (expected !== null && key.length !== expected) {
    return { ok: false, problem: `A ${type} public key is ${expected.toLocaleString("en-US")} bytes; this one is ${key.length.toLocaleString("en-US")}.` };
  }
  return { ok: true, key };
}
