import {
  type Call,
  type CommitRecord,
  type Journal,
  type Kit,
  QueryError,
  type QueryOptions,
  addressBytes,
  equal,
  evaluate,
  isAddress,
  prepareAuthorize,
  sum,
  toBase64,
  utf8,
} from "@rootlatch/sdk";
import { network, registry } from "./network";

// The first vault (contracts/qrcvault, realm qrcvault/v1): GNOT kept for
// protected accounts, which only their one-time keys can take out. A
// withdrawal is an approval signed with a one-time key, and any wallet can
// send it. The app takes nothing new into it: the vault with a waiting period
// (vault2.ts) replaced it, and this one is read to take out what is left.

const DENOM = "ugnot";

/** How long an approval to withdraw stays good for, in seconds. */
export const APPROVAL_LIFETIME = 60 * 60;

/**
 * The line an account approves to withdraw, the way the vault writes it from
 * the arguments of Withdraw. A signature over any other line is refused.
 */
export function withdrawPayload(amount: number, to: string, nonce: number, validUntil: number): string {
  return `withdraw ${amount}${DENOM} to ${to} nonce ${nonce} valid until ${validUntil}`;
}

/** The address of the realm at pkgPath, where the coins sent to it stay. */
function realmAddress(pkgPath: string): Uint8Array {
  return sum("sha256", utf8(`pkgPath:${pkgPath}`)).slice(0, 20);
}

/**
 * Tells whether address is a vault's own or the registry's. GNOT sent
 * there would stay for good: a vault refuses to pay itself, and the registry
 * never pays anything out.
 */
export function isAppAddress(address: string): boolean {
  const bytes = addressBytes(address);
  return (
    bytes !== null &&
    [network.vault, network.vault2, network.registry].some((path) => path !== "" && equal(bytes, realmAddress(path)))
  );
}

export interface Holding {
  /** What the vault holds for the account, in ugnot. */
  balance: number;
  /** Withdrawals made so far, which is the nonce the next one must carry. */
  nonce: number;
}

/** A vault is not on this chain: reading it cannot work, now or on a retry. */
export class NoVault extends Error {
  constructor() {
    super("there is no vault on this network");
    this.name = "NoVault";
  }
}

function count(results: string[], type: "int" | "int64"): number {
  const match = /^\((\d+) (int|int64)\)$/.exec(results[0] ?? "");
  const value = match !== null && match[2] === type ? Number(match[1]) : NaN;
  if (results.length !== 1 || !Number.isSafeInteger(value)) {
    throw new QueryError(`unexpected answer from the vault: ${(results[0] ?? "").slice(0, 60)}`);
  }
  return value;
}

async function ask(expression: string): Promise<string[]> {
  return askVault(network.vault, expression);
}

/** Evaluates expression in the vault at pkgPath. */
export async function askVault(pkgPath: string, expression: string, options: QueryOptions = {}): Promise<string[]> {
  if (pkgPath === "") throw new NoVault();
  try {
    return await evaluate(network.rpc, pkgPath, expression, options);
  } catch (cause) {
    // A node asked about a package it does not have answers so, every time.
    if (cause instanceof QueryError && /not (found|available)|invalid package path|unknown package|does not exist/i.test(cause.message)) {
      throw new NoVault();
    }
    throw cause;
  }
}

/** What the vault holds for account, and the nonce of its next withdrawal. */
export async function readHolding(account: string): Promise<Holding> {
  // The address goes into an expression the node evaluates: only an address may.
  if (!isAddress(account)) throw new RangeError("not a gno.land address");
  const [balance, nonce] = await Promise.all([ask(`Balance("${account}")`), ask(`Nonce("${account}")`)]);
  return { balance: count(balance, "int64"), nonce: count(nonce, "int") };
}

/** What prepareWithdraw needs. */
export interface WithdrawRequest {
  /** The account, as Lookup returned it just before. */
  record: CommitRecord;
  /** The kit of its current commit. */
  kit: Kit;
  journal: Journal;
  /** In ugnot. */
  amount: number;
  to: string;
  nonce: number;
  /** Unix seconds. */
  validUntil: number;
}

export interface PreparedWithdrawal {
  call: Call;
  /** The one-time key it spends. */
  leaf: number;
  /** This very approval was signed before on this device, and its key is spent on chain. */
  landed: boolean;
}

/** Signs an approval to withdraw with a one-time key of the account, and the call that carries it. */
export function prepareWithdraw(request: WithdrawRequest): PreparedWithdrawal {
  const { record, kit, journal, amount, to, nonce, validUntil } = request;
  const approval = prepareAuthorize({
    registry,
    record,
    kit,
    journal,
    app: network.vault,
    payload: utf8(withdrawPayload(amount, to, nonce, validUntil)),
  });
  return {
    call: {
      pkgPath: network.vault,
      func: "Withdraw",
      args: [
        record.account,
        String(amount),
        to,
        String(nonce),
        String(validUntil),
        String(approval.leaf),
        toBase64(approval.proofs.sha256),
        toBase64(approval.proofs.keccak256),
      ],
    },
    leaf: approval.leaf,
    landed: approval.reused && approval.landed,
  };
}
