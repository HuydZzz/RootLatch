// Addresses of gno.land accounts are bech32 (BIP-173) strings: the prefix
// "g", the separator "1", then 20 bytes and a 6 character checksum written
// with 32 symbols. That is 40 characters, all lowercase.

const CHARSET = "qpzry9x8gf2tvdw0s3jn54khce6mua7l";
const GENERATOR = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3] as const;

const PREFIX = "g";
const ADDRESS_SIZE = 20;
const DATA_SYMBOLS = (ADDRESS_SIZE * 8) / 5;
const CHECKSUM_SYMBOLS = 6;

/** Length of every gno.land address. */
export const ADDRESS_LENGTH = PREFIX.length + 1 + DATA_SYMBOLS + CHECKSUM_SYMBOLS;

function polymod(values: readonly number[]): number {
  let checksum = 1;
  for (const value of values) {
    const top = checksum >>> 25;
    checksum = ((checksum & 0x1ffffff) << 5) ^ value;
    for (let i = 0; i < 5; i++) {
      if ((top >>> i) & 1) checksum ^= GENERATOR[i]!;
    }
  }
  return checksum;
}

/** The 20 bytes an address stands for, or null if text is not a valid gno.land address. */
export function addressBytes(text: string): Uint8Array | null {
  if (text.length !== ADDRESS_LENGTH || !text.startsWith(`${PREFIX}1`)) return null;

  const symbols: number[] = [];
  for (const char of text.slice(PREFIX.length + 1)) {
    const symbol = CHARSET.indexOf(char);
    if (symbol < 0) return null;
    symbols.push(symbol);
  }

  const expanded: number[] = [];
  for (const char of PREFIX) expanded.push(char.charCodeAt(0) >> 5);
  expanded.push(0);
  for (const char of PREFIX) expanded.push(char.charCodeAt(0) & 31);
  if (polymod([...expanded, ...symbols]) !== 1) return null;

  // 32 symbols of 5 bits are exactly the 160 bits of the address.
  const bytes = new Uint8Array(ADDRESS_SIZE);
  let buffer = 0;
  let bits = 0;
  let at = 0;
  for (const symbol of symbols.slice(0, DATA_SYMBOLS)) {
    buffer = ((buffer << 5) | symbol) & 0xfff;
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      bytes[at++] = (buffer >> bits) & 0xff;
    }
  }
  return bytes;
}

/** Tells whether text is a valid gno.land address. */
export function isAddress(text: string): boolean {
  return addressBytes(text) !== null;
}
