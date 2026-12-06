// Reads a gno.land node over JSON-RPC, and hands it signed transactions.

/** The node refused, or the chain did, with its own words. */
export class ChainError extends Error {
  /**
   * @param {string} reason what a person can act on
   * @param {string} log everything the node said
   */
  constructor(reason, log = "") {
    super(reason);
    this.name = "ChainError";
    this.log = log;
  }
}

/** The node gave no verdict in time: the transaction may still land. */
export class Unconfirmed extends Error {
  constructor() {
    super("The network has not confirmed the transaction yet.");
    this.name = "Unconfirmed";
  }
}

/** An error for a request that got no answer from the node: it says nothing about the chain. */
function unreachable(reason, log = "") {
  const error = new ChainError(reason, log);
  error.unreachable = true;
  return error;
}

function toBase64(text) {
  let binary = "";
  for (const byte of new TextEncoder().encode(text)) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function fromBase64(encoded) {
  return new TextDecoder().decode(Uint8Array.from(atob(encoded), (char) => char.charCodeAt(0)));
}

/**
 * The part of a node's error log that says what went wrong: the panic of a
 * realm when there is one, else the first message of the trace.
 */
export function reasonOf(log) {
  const lines = String(log ?? "")
    .split("\n")
    .map((line) => line.trim());
  const panic = lines.find((line) => line.startsWith("panic: "));
  if (panic !== undefined) return panic.slice("panic: ".length);
  const recovered = lines.find((line) => line.includes("recovered: "));
  if (recovered !== undefined) return recovered.slice(recovered.indexOf("recovered: ") + "recovered: ".length);
  for (const line of lines) {
    const trace = /^\d+\s+\S+:\d+ - (.+)$/.exec(line);
    if (trace !== null) return trace[1];
  }
  const data = lines.find((line) => line.startsWith("Data: "));
  if (data !== undefined) return data.slice("Data: ".length);
  return lines.find((line) => line !== "" && line !== "--= Error =--") ?? "";
}

/** The amount of ugnot in a coins string such as "12000000ugnot", as a BigInt. */
export function ugnotOf(coins) {
  const match = /(?:^|,)(\d+)ugnot(?:,|$)/.exec(String(coins ?? ""));
  return match === null ? 0n : BigInt(match[1]);
}

/** A client for the node at rpcUrl. */
export function createChain(rpcUrl) {
  let nextId = 1;

  async function call(method, params, signal) {
    let response;
    try {
      response = await fetch(rpcUrl, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: nextId++, method, params }),
        signal,
      });
    } catch (error) {
      if (error?.name === "AbortError") throw error;
      throw unreachable("The node does not answer.", String(error?.message ?? error));
    }
    let body;
    try {
      body = await response.json();
    } catch {
      throw unreachable(`The node answered ${response.status} with something that is not JSON.`);
    }
    if (body.error !== undefined && body.error !== null) {
      const log = `${body.error.message ?? ""}\n${body.error.data ?? ""}`.trim();
      throw new ChainError(reasonOf(body.error.data) || body.error.message || "The node refused the request.", log);
    }
    return body.result;
  }

  /** Asks the application of the chain. Resolves with its answer as text. */
  async function query(path, data = "") {
    const result = await call("abci_query", { path, data: toBase64(data) });
    const base = result?.response?.ResponseBase ?? {};
    if (base.Error !== undefined && base.Error !== null) {
      throw new ChainError(reasonOf(base.Log) || "The chain refused the query.", base.Log ?? "");
    }
    return base.Data ? fromBase64(base.Data) : "";
  }

  return {
    query,

    /** The chain the node is on, and its latest block. */
    async status() {
      const result = await call("status", {});
      return {
        chainId: String(result?.node_info?.network ?? ""),
        height: Number(result?.sync_info?.latest_block_height ?? 0),
      };
    },

    /** The ugnot an address holds, as a BigInt. */
    async balance(address) {
      return ugnotOf(JSON.parse((await query(`bank/balances/${address}`)) || '""'));
    },

    /** The price of gas: ugnot for every `gas` units. */
    async gasPrice() {
      const value = JSON.parse(await query("auth/gasprice"));
      const gas = Number(value?.gas);
      const ugnot = Number(ugnotOf(value?.price));
      if (!Number.isSafeInteger(gas) || gas <= 0 || !Number.isSafeInteger(ugnot) || ugnot <= 0) {
        throw new ChainError("The node gave no gas price.");
      }
      return { ugnot, gas };
    },

    /** A parameter of the chain's virtual machine. */
    async vmParam(key) {
      return JSON.parse(await query(`params/vm:p:${key}`));
    },

    /** Evaluates an expression in a package. Resolves with the node's text, such as "(true bool)". */
    evaluate(pkgPath, expression) {
      return query("vm/qeval", `${pkgPath}.${expression}`);
    },

    /** What a realm renders at a path. */
    render(pkgPath, at = "") {
      return query("vm/qrender", `${pkgPath}:${at}`);
    },

    /** Where a package stands: {path, status: "absent" | "inert" | "live", creator, height, max_deposit, reason, pending}. */
    async packageMeta(pkgPath) {
      return JSON.parse(await query("vm/qpkgmeta_json", pkgPath));
    },

    /** The body of a file of a live package. */
    file(pkgPath, name) {
      return query("vm/qfile", `${pkgPath}/${name}`);
    },

    /**
     * Sends a signed transaction, base64 encoded, and waits for its block.
     * Resolves with its hash and height; rejects with ChainError when the
     * chain refuses it, with Unconfirmed when no verdict came.
     */
    async broadcast(encodedTransaction) {
      let result;
      try {
        result = await call("broadcast_tx_commit", [encodedTransaction]);
      } catch (error) {
        // No answer, or the node stopped waiting for the block: either way
        // the transaction may have gone through.
        if (error instanceof ChainError && error.unreachable === true) throw new Unconfirmed();
        if (error instanceof ChainError && /timed out|timeout/i.test(`${error.message}\n${error.log}`)) throw new Unconfirmed();
        throw error;
      }
      for (const phase of [result?.check_tx, result?.deliver_tx]) {
        const base = phase?.ResponseBase;
        if (base?.Error !== undefined && base?.Error !== null) {
          throw new ChainError(reasonOf(base.Log) || "The network refused the transaction.", base.Log ?? "");
        }
      }
      const height = Number(result?.height ?? 0);
      return { hash: String(result?.hash ?? ""), height: Number.isFinite(height) ? height : 0 };
    },
  };
}
