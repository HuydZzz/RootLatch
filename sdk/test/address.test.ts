import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ADDRESS_LENGTH, addressBytes, isAddress } from "../src/index.js";

// Real addresses: the default test account of gno.land, the account of the
// test vectors, and two accounts seen on the Onyx testnet.
const valid = [
  "g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5",
  "g1us8428u2a5satrlxzagqqa5m6vmuze025anjlj",
  "g1t4yyanshh7uxtephg0hqu64l5g0n98zk5dx9s6",
  "g100nmpspghe9ezlvq280pt026n2unzkxyeqeq0u",
];

const CHARSET = "qpzry9x8gf2tvdw0s3jn54khce6mua7l";

describe("addresses", () => {
  it("accepts real addresses", () => {
    for (const address of valid) {
      assert.equal(address.length, ADDRESS_LENGTH);
      assert.equal(isAddress(address), true);
      assert.equal(addressBytes(address)?.length, 20);
    }
  });

  it("refuses every single changed character", () => {
    const address = valid[0]!;
    for (let at = 2; at < address.length; at++) {
      for (const char of CHARSET) {
        if (char === address[at]) continue;
        const changed = address.slice(0, at) + char + address.slice(at + 1);
        assert.equal(isAddress(changed), false, changed);
      }
    }
  });

  it("refuses what is not a lowercase gno.land address", () => {
    const address = valid[0]!;
    for (const text of [
      "",
      address.toUpperCase(),
      address.slice(0, -1),
      `${address}q`,
      ` ${address.slice(1)}`,
      `h${address.slice(1)}`,
      "cosmos1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5",
      address.replace("j", "b"),
    ]) {
      assert.equal(isAddress(text), false, JSON.stringify(text));
    }
  });
});
