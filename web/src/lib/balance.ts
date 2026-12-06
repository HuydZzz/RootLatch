import { abciQuery } from "@rootlatch/sdk";
import { network } from "./network";

/**
 * What an address holds, in ugnot, read from a node. The wallet's own figure
 * can lag behind, for instance just after GNOT came from the faucet.
 */
export async function readBalance(address: string): Promise<bigint> {
  const bytes = await abciQuery(network.rpc, `bank/balances/${address}`, "");
  const text = new TextDecoder().decode(bytes).trim();
  // The node answers with the coins as a JSON string, such as "85573112ugnot".
  const coins: unknown = text === "" ? "" : JSON.parse(text);
  if (typeof coins !== "string") throw new Error("unexpected answer about the balance");
  const match = /(\d+)ugnot/.exec(coins);
  return match ? BigInt(match[1]!) : 0n;
}
