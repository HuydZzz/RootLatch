import { abciQuery, leaves } from "@rootlatch/sdk";
import type { Fee } from "./adena";
import { network } from "./network";

// What a call to the registry costs: a fee for the gas it burns, plus a
// deposit for the bytes it adds to the chain's storage (100 ugnot a byte on
// gno.land). The numbers below come from real transactions on a gno.land
// node (go/chain_test.go), with room to spare.

const STORAGE_PRICE = 100; // ugnot per byte

/** Gas the call may burn: measured use, plus half again. */
const GAS = {
  register: 11_000_000, // 6.3 to 6.7 million measured for 64 keys, 7.4 for 65,536
  bindBase: 25_000_000, // 16.4 million measured with a 1,952-byte key
  bindPerKilobyte: 100_000, // 21.5 million with a 65,536-byte key
  rotate: 26_000_000, // 17.2 million measured
};

/** Bytes the call adds to storage: measured, rounded up. */
const STORAGE = {
  registerBase: 4_700, // 3,966 to 4,638 measured with 64 keys; the spent-key bitmap is added per height
  bindBase: 400, // 2,330 measured with a 1,952-byte key
  rotateBase: 500, // 373 measured
};

export interface GasPrice {
  /** ugnot per `gas` units of gas. */
  ugnot: number;
  gas: number;
}

const FALLBACK_PRICE: GasPrice = { ugnot: 1, gas: 1000 };

/** The gas price the chain asks for now. */
export async function gasPrice(): Promise<GasPrice> {
  try {
    const bytes = await abciQuery(network.rpc, "auth/gasprice", "");
    const value = JSON.parse(new TextDecoder().decode(bytes)) as { gas?: string; price?: string };
    const gas = Number(value.gas);
    const match = /^(\d+)ugnot$/.exec(value.price ?? "");
    const ugnot = match ? Number(match[1]) : NaN;
    if (Number.isSafeInteger(gas) && gas > 0 && Number.isSafeInteger(ugnot) && ugnot > 0) return { ugnot, gas };
  } catch {
    // Fall through: the price was 1 ugnot per 1,000 gas on Onyx in December 2026.
  }
  return FALLBACK_PRICE;
}

export interface Estimate {
  fee: Fee;
  /** What the person should expect to pay, fee and deposit, in ugnot. */
  expected: number;
}

function estimate(gasWanted: number, storageBytes: number, price: GasPrice): Estimate {
  // A fifth more than the current price, in case it rises before the block.
  const gasFee = Math.ceil((gasWanted * price.ugnot * 1.2) / price.gas);
  const deposit = storageBytes * STORAGE_PRICE;
  return { fee: { gasWanted, gasFee, maxDeposit: deposit * 2 }, expected: gasFee + deposit };
}

export function registerEstimate(height: number, price: GasPrice): Estimate {
  return estimate(GAS.register, STORAGE.registerBase + leaves(height) / 8, price);
}

export function bindEstimate(keySize: number, price: GasPrice): Estimate {
  return estimate(GAS.bindBase + Math.ceil(keySize / 1024) * GAS.bindPerKilobyte, STORAGE.bindBase + keySize, price);
}

export function rotateEstimate(fromHeight: number, toHeight: number, price: GasPrice): Estimate {
  const grows = Math.max(0, leaves(toHeight) / 8 - leaves(fromHeight) / 8);
  return estimate(GAS.rotate, STORAGE.rotateBase + grows, price);
}
