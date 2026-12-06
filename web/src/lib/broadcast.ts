import { chainReason, type Sent, WalletError } from "./adena";
import { network } from "./network";

interface ResponseBase {
  Error?: unknown;
  Log?: string;
}

interface CommitResult {
  check_tx?: { ResponseBase?: ResponseBase };
  deliver_tx?: { ResponseBase?: ResponseBase };
  hash?: string;
  height?: string;
}

/** Thrown when the node gave no verdict in time: the transaction may still land. */
export class BroadcastTimeout extends Error {
  constructor() {
    super("The network has not confirmed the transaction yet.");
    this.name = "BroadcastTimeout";
  }
}

function failed(base: ResponseBase | undefined): boolean {
  return base !== undefined && base.Error !== undefined && base.Error !== null;
}

/**
 * Sends a signed transaction to the node and waits for the block that holds
 * it. Throws WalletError("refused") with the realm's own reason when the
 * chain refuses it.
 */
export async function broadcastCommit(encodedTransaction: string, signal?: AbortSignal): Promise<Sent> {
  let body: { result?: CommitResult; error?: { message?: string; data?: string } };
  try {
    const response = await fetch(network.rpc, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "broadcast_tx_commit", params: [encodedTransaction] }),
      ...(signal !== undefined && { signal }),
    });
    body = (await response.json()) as typeof body;
  } catch {
    throw new BroadcastTimeout();
  }

  if (body.error !== undefined) {
    const text = `${body.error.message ?? ""}\n${body.error.data ?? ""}`;
    if (/timed out|timeout/i.test(text)) throw new BroadcastTimeout();
    throw new WalletError("refused", chainReason(body.error.data ?? "") || "The network refused the transaction.");
  }
  const result = body.result ?? {};
  for (const base of [result.check_tx?.ResponseBase, result.deliver_tx?.ResponseBase]) {
    if (failed(base)) {
      throw new WalletError("refused", chainReason(base?.Log ?? "") || "The network refused the transaction.");
    }
  }
  const height = Number(result.height ?? 0);
  return { hash: result.hash ?? "", height: Number.isFinite(height) ? height : 0 };
}
