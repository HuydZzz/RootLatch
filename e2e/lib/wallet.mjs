import { abciQuery } from "@rootlatch/sdk";
import { estimateTx, sendTx, signTx } from "./devchain.mjs";

/**
 * A stand-in for the Adena extension. The page sees window.adena the way
 * Adena shows itself, and the devchain signer signs behind it. The person's
 * side of the wallet is scripted: which account is selected, and when a
 * request gets its answer, so that the page can be looked at while it waits.
 * With connected false, the page has to ask for the connection first; with
 * absent, there is no wallet at all. chainId is the network the wallet is on,
 * the chain's own by default; it can switch to the chain's. With reject, the
 * person turns down every transaction.
 *
 * With adenaGas, the wallet sets the gas as Adena 1.23 does and leaves aside
 * what the page proposes: it asks the chain what the transaction would use,
 * allows a tenth more, and pays the chain's price for that.
 */
export async function installWallet(
  page,
  chain,
  { account, signTxSupported = true, connected = true, absent = false, chainId = chain.chainId, reject = false, adenaGas = false },
) {
  const wallet = new WalletDouble(chain, account);
  wallet.connected = connected;
  wallet.chainId = chainId;
  wallet.reject = reject;
  wallet.adenaGas = adenaGas;
  await page.exposeBinding("__rootlatchWallet", (_source, method, params) => wallet.handle(method, params));
  await page.addInitScript(pageSide, { signTxSupported, absent });
  return wallet;
}

/** The gas Adena asks for while it finds out what a transaction uses, and its room over that. */
const ADENA_SIMULATION_GAS = 2_000_000_000;
const ADENA_GAS_ROOM = 1.1;
/** The longest request Adena's approval window takes: it travels in the address of the window. */
const ADENA_POPUP_LIMIT = 2_000_000 - 4_096;

class WalletDouble {
  constructor(chain, account) {
    this.chain = chain;
    this.account = account;
    this.connected = true;
    this.gate = null;
    /** Every transaction the page asked for, in order. */
    this.requests = [];
    /** What each of them was signed with: {gasUsed, gasWanted, gasFee, popupLength}. */
    this.signed = [];
  }

  /** From now on, requests to sign wait for release(). */
  hold() {
    let release;
    const promise = new Promise((resolve) => {
      release = resolve;
    });
    this.gate = { promise, release };
  }

  release() {
    this.gate?.release();
    this.gate = null;
  }

  /**
   * Carries a request the way Adena carries it to its approval window, as
   * text in the address of that window, and reads it back.
   */
  throughPopup(request) {
    const encoded = Buffer.from(encodeURI(JSON.stringify(request)), "utf8").toString("base64");
    if (encoded.length > ADENA_POPUP_LIMIT) throw new Error(`the request is too large for Adena's approval window (${encoded.length} characters)`);
    return { request: JSON.parse(decodeURI(Buffer.from(encoded, "base64").toString("utf8"))), popupLength: encoded.length };
  }

  /** The request with the gas Adena would put on it. */
  async withAdenaGas(request) {
    const price = JSON.parse(new TextDecoder().decode(await abciQuery(this.chain.rpc, "auth/gasprice", "")));
    const ugnotPerGas = Number(/^(\d+)ugnot$/.exec(price.price)[1]) / Number(price.gas);
    const gasUsed = await estimateTx(this.chain, { ...request, gasWanted: ADENA_SIMULATION_GAS, gasFee: 1 });
    const gasWanted = Math.floor(gasUsed * ADENA_GAS_ROOM);
    return { request: { ...request, gasWanted, gasFee: Math.ceil(gasWanted * ugnotPerGas) }, gasUsed };
  }

  async handle(method, params) {
    switch (method) {
      case "account":
        if (!this.connected) return null;
        return { address: this.account, chainId: this.chainId, coins: "1000000000000ugnot", status: "ACTIVE" };
      case "connect":
        this.connected = true;
        return true;
      case "chainId":
        return this.chainId;
      case "switch":
        if (params !== this.chain.chainId) return false;
        this.chainId = params;
        return true;
      case "sign":
      case "send": {
        this.requests.push(params);
        const carried = this.throughPopup(params);
        let request = carried.request;
        let gasUsed = null;
        if (this.adenaGas) ({ request, gasUsed } = await this.withAdenaGas(request));
        if (this.gate !== null) await this.gate.promise;
        if (this.reject) throw new Error("The person rejected the transaction.");
        this.signed.push({ gasUsed, gasWanted: request.gasWanted, gasFee: request.gasFee, popupLength: carried.popupLength });
        return method === "sign" ? signTx(this.chain, request) : sendTx(this.chain, request);
      }
      default:
        throw new Error(`the wallet double does not know ${method}`);
    }
  }
}

// Runs in the page, before its own scripts.
function pageSide({ signTxSupported, absent }) {
  if (absent) return;
  const call = (method, params) => window.__rootlatchWallet(method, params);
  const answer = (type, data = null) => ({ code: 0, status: "success", type, message: "", data });
  const refuse = (code, type, message, data = null) => ({ code, status: "failure", type, message, data });
  const handlers = { changedAccount: [], changedNetwork: [] };

  const adena = {
    async AddEstablish() {
      await call("connect");
      return answer("CONNECTION_SUCCESS");
    },
    async GetAccount() {
      const account = await call("account");
      return account === null ? refuse(1000, "NOT_CONNECTED", "The page is not connected.") : answer("GET_ACCOUNT", account);
    },
    async SwitchNetwork(chainId) {
      if (chainId === (await call("chainId"))) return answer("REDUNDANT_CHANGE_REQUEST");
      if (!(await call("switch", chainId))) return refuse(1000, "UNADDED_NETWORK", `No network ${chainId} in the wallet.`);
      handlers.changedNetwork.forEach((handler) => handler(chainId));
      return answer("SWITCH_NETWORK_SUCCESS");
    },
    async AddNetwork() {
      return refuse(1000, "UNSUPPORTED", "The wallet double has one network.");
    },
    async SignTx(params) {
      try {
        return answer("SIGN_TX", { encodedTransaction: await call("sign", params) });
      } catch (error) {
        const message = String(error?.message ?? error);
        return /rejected the transaction/.test(message) ? refuse(4000, "SIGN_REJECTED", message) : refuse(4001, "SIGN_FAILED", message);
      }
    },
    async DoContract(params) {
      try {
        const result = await call("send", params);
        const failed = result.check_tx?.ResponseBase?.Error || result.deliver_tx?.ResponseBase?.Error;
        return failed
          ? refuse(4001, "TRANSACTION_FAILED", "The transaction failed.", result)
          : answer("TRANSACTION_SUCCESS", result);
      } catch (error) {
        return refuse(4000, "TRANSACTION_REJECTED", String(error?.message ?? error));
      }
    },
    On(event, handler) {
      handlers[event]?.push(handler);
    },
  };
  if (!signTxSupported) delete adena.SignTx;
  window.adena = adena;
  window.__rootlatchWalletEmit = (event, value) => handlers[event]?.forEach((handler) => handler(value));
}
