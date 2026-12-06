// The Adena browser extension, as it shows itself to pages: window.adena.
// Every call answers with the same envelope, failures included:
// {code, status: "success" | "failure", type, message, data}.

/** Why the wallet could not do what was asked. */
export class WalletError extends Error {
  /**
   * @param {"absent" | "rejected" | "locked" | "no-account" | "failed"} problem
   * @param {string} message
   */
  constructor(problem, message) {
    super(message);
    this.name = "WalletError";
    this.problem = problem;
  }
}

export const INSTALL_URL = "https://www.adena.app/";

function adena() {
  if (window.adena === undefined) throw new WalletError("absent", "Adena is not installed in this browser.");
  return window.adena;
}

/** The extension puts itself in the page a moment after it starts. */
export async function detect(timeoutMs = 1500) {
  const started = Date.now();
  while (window.adena === undefined && Date.now() - started < timeoutMs) {
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  return window.adena !== undefined;
}

function isRejection(response) {
  return /REJECT/i.test(response?.type ?? "") || response?.code === 4000;
}

/** What the wallet said went wrong, in its own words when it gave some. */
function said(response, fallback) {
  const detail = response?.data?.error?.message ?? response?.data?.error ?? response?.message;
  return typeof detail === "string" && detail.trim() !== "" ? detail.trim() : fallback;
}

/** The account the wallet has selected, or null if the page is not connected to it. */
export async function currentAccount() {
  const response = await adena().GetAccount();
  if (response?.status === "success" && typeof response.data?.address === "string" && response.data.address !== "") {
    return { address: response.data.address, chainId: String(response.data.chainId ?? "") };
  }
  if (response?.type === "WALLET_LOCKED") throw new WalletError("locked", "Unlock Adena, then try again.");
  return null;
}

/** Asks the wallet to let this page see its account. */
export async function connect() {
  const established = await adena().AddEstablish("RootLatch publish");
  if (established?.status !== "success" && established?.type !== "ALREADY_CONNECTED") {
    if (isRejection(established)) throw new WalletError("rejected", "The connection was declined in Adena.");
    throw new WalletError("failed", said(established, "Adena could not connect."));
  }
  const account = await currentAccount();
  if (account === null) throw new WalletError("no-account", "Create or import an account in Adena first.");
  return account;
}

/** Moves the wallet to a chain, adding the chain to it first if it does not know it. */
export async function switchNetwork({ chainId, name, rpc }) {
  let response = await adena().SwitchNetwork(chainId);
  if (response?.type === "UNADDED_NETWORK") {
    const added = await adena().AddNetwork({ chainId, chainName: name, rpcUrl: rpc });
    if (added?.status !== "success") {
      if (isRejection(added)) throw new WalletError("rejected", "Adding the network was declined in Adena.");
      throw new WalletError("failed", said(added, "Adena could not add the network."));
    }
    response = await adena().SwitchNetwork(chainId);
  }
  if (response?.status !== "success" && response?.type !== "REDUNDANT_CHANGE_REQUEST") {
    if (isRejection(response)) throw new WalletError("rejected", "The switch was declined in Adena.");
    throw new WalletError("failed", said(response, "Adena could not switch networks."));
  }
}

/** Calls back when the person picks another account or network in Adena. */
export function onChange(handler) {
  if (window.adena === undefined) return;
  window.adena.On("changedAccount", handler);
  window.adena.On("changedNetwork", handler);
}

/** True when this Adena can sign a transaction without sending it. */
export function canSign() {
  return typeof window.adena?.SignTx === "function";
}

/**
 * Has the wallet sign a transaction without sending it. Resolves with the
 * signed transaction, base64 encoded. The wallet works out the gas itself
 * and may replace what the request proposes.
 */
export async function sign(request) {
  const response = await adena().SignTx(request);
  if (response?.status !== "success" || typeof response.data?.encodedTransaction !== "string") {
    if (isRejection(response)) throw new WalletError("rejected", "The transaction was declined in Adena.");
    throw new WalletError("failed", said(response, "Adena could not sign the transaction."));
  }
  return response.data.encodedTransaction;
}

/**
 * Has the wallet sign and send a transaction, for a version of Adena that
 * cannot sign alone. Resolves with the hash and height, or with the wallet's
 * answer in `failure` when the chain refused the transaction.
 */
export async function send(request) {
  const response = await adena().DoContract(request, { withNotification: false, isVisibleResult: false });
  if (response?.status !== "success") {
    if (isRejection(response)) throw new WalletError("rejected", "The transaction was declined in Adena.");
    const log = response?.data?.deliver_tx?.ResponseBase?.Log ?? response?.data?.check_tx?.ResponseBase?.Log ?? "";
    const error = new WalletError("failed", said(response, "The network refused the transaction."));
    error.log = log;
    throw error;
  }
  const height = Number(response.data?.height ?? 0);
  return { hash: String(response.data?.hash ?? ""), height: Number.isFinite(height) ? height : 0 };
}
