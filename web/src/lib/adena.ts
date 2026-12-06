import type { Call } from "@rootlatch/sdk";
import { network } from "./network";

// The Adena browser extension, as it shows itself to pages: window.adena.
// Only what the app uses is declared here. Every call answers with the same
// envelope, failures included.

interface AdenaResponse<D = unknown> {
  code: number;
  status: "success" | "failure";
  type: string;
  message: string;
  data: D;
}

interface AdenaAccount {
  address: string;
  chainId: string;
  /** For instance "12000000ugnot". */
  coins: string;
  status: string;
}

interface CallMessage {
  type: "/vm.m_call";
  value: {
    caller: string;
    send: string;
    max_deposit: string;
    pkg_path: string;
    func: string;
    args: string[];
  };
}

interface TxResult {
  hash?: string;
  height?: string | number;
  deliver_tx?: { ResponseBase?: { Error?: unknown; Log?: string } };
}

interface AdenaWallet {
  AddEstablish(name: string, chainIds?: string | string[]): Promise<AdenaResponse>;
  GetAccount(): Promise<AdenaResponse<AdenaAccount>>;
  SwitchNetwork(chainId: string): Promise<AdenaResponse>;
  AddNetwork(network: { chainId: string; chainName: string; rpcUrl: string }): Promise<AdenaResponse>;
  DoContract(
    params: { messages: CallMessage[]; gasFee: number; gasWanted: number; memo?: string },
    options?: { withNotification?: boolean; isVisibleResult?: boolean },
  ): Promise<AdenaResponse<TxResult>>;
  /** Signs without sending: the page sends the transaction itself. Older versions lack it. */
  SignTx?(params: {
    messages: CallMessage[];
    gasFee: number;
    gasWanted: number;
    memo?: string;
  }): Promise<AdenaResponse<{ encodedTransaction: string }>>;
  On(event: "changedAccount" | "changedNetwork", handler: (value: string) => void): void;
}

declare global {
  interface Window {
    adena?: AdenaWallet;
  }
}

/** Why the wallet could not do what was asked. */
export type WalletProblem = "absent" | "rejected" | "locked" | "no-account" | "wrong-network" | "refused" | "failed";

export class WalletError extends Error {
  constructor(
    readonly problem: WalletProblem,
    message: string,
  ) {
    super(message);
    this.name = "WalletError";
  }
}

export const ADENA_INSTALL_URL = "https://www.adena.app/";

export interface Account {
  address: string;
  chainId: string;
  /** Balance in ugnot. */
  ugnot: bigint;
}

function wallet(): AdenaWallet {
  const adena = typeof window === "undefined" ? undefined : window.adena;
  if (adena === undefined) throw new WalletError("absent", "Adena is not installed in this browser.");
  return adena;
}

/** The extension injects itself after the page starts: wait a moment for it. */
export async function detect(timeoutMs = 1500): Promise<boolean> {
  if (typeof window === "undefined") return false;
  const started = Date.now();
  while (window.adena === undefined && Date.now() - started < timeoutMs) {
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  return window.adena !== undefined;
}

function isRejection(response: AdenaResponse): boolean {
  return /REJECT/i.test(response.type) || response.code === 4000;
}

function readUgnot(coins: string): bigint {
  const match = /(\d+)ugnot/.exec(coins);
  return match ? BigInt(match[1]!) : 0n;
}

function toAccount(data: AdenaAccount): Account {
  return { address: data.address, chainId: data.chainId, ugnot: readUgnot(data.coins ?? "") };
}

/** The account the wallet has selected, or null if the page is not connected to it. */
export async function currentAccount(): Promise<Account | null> {
  const response = await wallet().GetAccount();
  if (response.status === "success" && response.data?.address) return toAccount(response.data);
  if (response.type === "WALLET_LOCKED") throw new WalletError("locked", "Unlock Adena, then try again.");
  return null;
}

/** Asks the wallet to let the app see its account. */
export async function connect(): Promise<Account> {
  const established = await wallet().AddEstablish("RootLatch");
  if (established.status !== "success" && established.type !== "ALREADY_CONNECTED") {
    if (isRejection(established)) throw new WalletError("rejected", "The connection was declined in Adena.");
    throw new WalletError("failed", established.message || "Adena could not connect.");
  }
  const account = await currentAccount();
  if (account === null) throw new WalletError("no-account", "Create or import an account in Adena first.");
  return account;
}

/** Moves the wallet to the app's chain, adding the chain to it first if needed. */
export async function switchToAppNetwork(): Promise<void> {
  const adena = wallet();
  let response = await adena.SwitchNetwork(network.chainId);
  if (response.type === "UNADDED_NETWORK") {
    const added = await adena.AddNetwork({ chainId: network.chainId, chainName: network.name, rpcUrl: network.rpc });
    if (added.status !== "success") {
      if (isRejection(added)) throw new WalletError("rejected", "Adding the network was declined in Adena.");
      throw new WalletError("failed", added.message || "Adena could not add the network.");
    }
    response = await adena.SwitchNetwork(network.chainId);
  }
  if (response.status !== "success" && response.type !== "REDUNDANT_CHANGE_REQUEST") {
    if (isRejection(response)) throw new WalletError("rejected", "The switch was declined in Adena.");
    throw new WalletError("failed", response.message || "Adena could not switch networks.");
  }
}

/** Calls back when the person picks another account or network in Adena. */
export function onWalletChange(handler: () => void): void {
  const adena = typeof window === "undefined" ? undefined : window.adena;
  if (adena === undefined) return;
  adena.On("changedAccount", handler);
  adena.On("changedNetwork", handler);
}

export interface Fee {
  gasWanted: number;
  /** In ugnot. */
  gasFee: number;
  /** Storage deposit the call may lock at most, in ugnot. */
  maxDeposit: number;
}

export interface Sent {
  hash: string;
  height: number;
}

/**
 * The reason the chain gave for refusing a transaction: the panic message of
 * the realm when there is one, which is what a person can act on.
 */
export function chainReason(text: string): string {
  const lines = text.split("\n").map((line) => line.trim());
  const panic = lines.find((line) => /^panic: /.test(line));
  if (panic !== undefined) return panic.slice("panic: ".length);
  const recovered = lines.find((line) => /recovered: /.test(line));
  if (recovered !== undefined) return recovered.slice(recovered.indexOf("recovered: ") + "recovered: ".length);
  return lines.find((line) => line !== "") ?? "";
}

function callMessage(call: Call, caller: string, fee: Fee): CallMessage {
  return {
    type: "/vm.m_call",
    value: {
      caller,
      send: call.send ?? "",
      max_deposit: `${fee.maxDeposit}ugnot`,
      pkg_path: call.pkgPath,
      func: call.func,
      args: call.args,
    },
  };
}

/** True when this Adena can sign a transaction without sending it. */
export function canSignOnly(): boolean {
  return typeof window !== "undefined" && typeof window.adena?.SignTx === "function";
}

/**
 * Has the wallet sign a call to a realm, without sending it. Resolves with
 * the signed transaction, base64 encoded, ready for broadcast.
 */
export async function signCall(call: Call, caller: string, fee: Fee): Promise<string> {
  const sign = wallet().SignTx;
  if (sign === undefined) throw new WalletError("failed", "This version of Adena cannot sign without sending.");
  const response = await sign.call(wallet(), {
    messages: [callMessage(call, caller, fee)],
    gasFee: fee.gasFee,
    gasWanted: fee.gasWanted,
    memo: "RootLatch",
  });
  if (response.status !== "success" || typeof response.data?.encodedTransaction !== "string") {
    if (isRejection(response)) throw new WalletError("rejected", "The wallet rejected the transaction.");
    throw new WalletError("failed", response.message || "Adena could not sign the transaction.");
  }
  return response.data.encodedTransaction;
}

/** Has the wallet sign and send a call to a realm, and waits for the block. */
export async function sendCall(call: Call, caller: string, fee: Fee): Promise<Sent> {
  const response = await wallet().DoContract(
    { messages: [callMessage(call, caller, fee)], gasFee: fee.gasFee, gasWanted: fee.gasWanted, memo: "RootLatch" },
    { withNotification: false, isVisibleResult: false },
  );
  if (response.status !== "success") {
    if (isRejection(response)) throw new WalletError("rejected", "The wallet rejected the transaction.");
    const log = response.data?.deliver_tx?.ResponseBase?.Log ?? "";
    const reason = chainReason(log) || chainReason(response.message ?? "");
    throw new WalletError("refused", reason || "The network refused the transaction.");
  }
  const height = Number(response.data?.height ?? 0);
  return { hash: String(response.data?.hash ?? ""), height: Number.isFinite(height) ? height : 0 };
}
