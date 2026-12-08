import { abciQuery, leaves } from "@rootlatch/sdk";
import type { Fee } from "./adena";
import { network } from "./network";

// What a call to the registry costs: a fee for the gas it burns, plus a
// deposit for the bytes it adds to the chain's storage (100 ugnot a byte on
// gno.land). The numbers below come from real transactions on a gno.land
// node (go/chain_test.go), with room to spare. Both grow a little as
// accounts pile up, so the larger figure is the one measured with 64.

const STORAGE_PRICE = 100; // ugnot per byte

/** Gas the call may burn: measured use, plus half again. */
const GAS = {
  register: 16_000_000, // 6.3 to 10.5 million measured for 64 keys, 7.4 for 65,536
  bindBase: 27_000_000, // 16.4 to 18.0 million measured with a 1,952-byte key
  bindPerKilobyte: 100_000, // 21.5 million with a 65,536-byte key
  rotate: 29_000_000, // 17.2 to 18.8 million measured
  deposit: 25_000_000, // 11.1 to 16.0 million measured, the first deposit of an account
  withdraw: 42_000_000, // 23.9 to 27.4 million measured with 64 keys
  // The vault with a waiting period.
  request: 18_000_000, // 10.8 million measured
  cancel: 8_000_000, // 4.3 million measured
  release: 10_000_000, // 5.5 million measured
  stop: 40_000_000, // 23.7 million measured
  withdrawAtOnce: 50_000_000, // 30.3 million measured: it also checks the spelling of the address paid
};

/** Bytes the call adds to storage: measured, rounded up. */
const STORAGE = {
  registerBase: 4_700, // 3,966 to 4,689 measured with 64 keys; the spent-key bitmap is added per height
  bindBase: 500, // 2,330 to 2,421 measured with a 1,952-byte key
  rotateBase: 500, // 373 to 378 measured
  deposit: 3_000, // 1,908 to 2,933 measured for the first deposit of an account, less after
  withdraw: 200, // 20 to 108 measured
  request: 1_400, // 887 to 907 measured
  cancel: 100, // nothing measured
  release: 100, // nothing measured
  stop: 200, // 35 measured
};

export interface GasPrice {
  /** ugnot per `gas` units of gas. */
  ugnot: number;
  gas: number;
}

const FALLBACK_PRICE: GasPrice = { ugnot: 1, gas: 1000 };

/** The gas price the chain asks for now. */
export async function gasPrice(signal?: AbortSignal): Promise<GasPrice> {
  try {
    const bytes = await abciQuery(network.rpc, "auth/gasprice", "", signal !== undefined ? { signal } : {});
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

/** A deposit to the vault: the fee and deposit only, not the GNOT put in. */
export function depositEstimate(price: GasPrice): Estimate {
  return estimate(GAS.deposit, STORAGE.deposit, price);
}

export function withdrawEstimate(price: GasPrice): Estimate {
  return estimate(GAS.withdraw, STORAGE.withdraw, price);
}

/** The vault with a waiting period: a withdrawal asked for with the account's own key. */
export function requestEstimate(price: GasPrice): Estimate {
  return estimate(GAS.request, STORAGE.request, price);
}

export function cancelEstimate(price: GasPrice): Estimate {
  return estimate(GAS.cancel, STORAGE.cancel, price);
}

export function releaseEstimate(price: GasPrice): Estimate {
  return estimate(GAS.release, STORAGE.release, price);
}

export function stopEstimate(price: GasPrice): Estimate {
  return estimate(GAS.stop, STORAGE.stop, price);
}

/** The vault with a waiting period: a withdrawal at once, approved with a one-time key. */
export function withdrawAtOnceEstimate(price: GasPrice): Estimate {
  return estimate(GAS.withdrawAtOnce, STORAGE.withdraw, price);
}
