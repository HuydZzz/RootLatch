import { addressBytes } from "./address.js";
import { fromBase64, toBase64, utf8 } from "./bytes.js";
import { type CommitRecord, type LatestEntry, parseLatest, parseLookup } from "./registry.js";

// Read-only queries to a gno.land node, over its JSON-RPC endpoint. Sending
// transactions is the wallet's job.

export class QueryError extends Error {
  /** The node's own log, when it sent one. */
  readonly log: string;

  constructor(message: string, log = "") {
    super(message);
    this.log = log;
    this.name = "QueryError";
  }
}

export interface QueryOptions {
  /** fetch to use instead of the global one. */
  fetch?: typeof globalThis.fetch;
  signal?: AbortSignal;
}

type Fields = Record<string, unknown>;

function isFields(value: unknown): value is Fields {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function field(value: unknown, name: string): unknown {
  return isFields(value) ? value[name] : undefined;
}

/** A readable reason from a refused query. */
function reason(error: unknown, log: string): string {
  const value = field(error, "value");
  if (typeof value === "string" && value.trim() !== "") return value.trim().split("\n")[0]!;
  const trace = log.split("\n").find((line) => /^\s+\d+\s+\S+ - /.test(line));
  if (trace !== undefined) return trace.slice(trace.indexOf(" - ") + 3).trim();
  const type = field(error, "@type");
  return typeof type === "string" ? type : "the node refused the query";
}

/** Sends an ABCI query to a node and returns the bytes of the answer. */
export async function abciQuery(rpc: string, path: string, data: string, options: QueryOptions = {}): Promise<Uint8Array> {
  const send = options.fetch ?? globalThis.fetch;
  const init: RequestInit = {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "abci_query", params: { path, data: toBase64(utf8(data)) } }),
  };
  if (options.signal !== undefined) init.signal = options.signal;

  const response = await send(rpc, init);
  if (!response.ok) throw new QueryError(`the node answered with HTTP status ${response.status}`);
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    throw new QueryError("the node did not answer with JSON");
  }

  const rpcError = field(body, "error");
  if (rpcError !== undefined && rpcError !== null) {
    const message = field(rpcError, "message");
    throw new QueryError(`the node refused the query: ${typeof message === "string" ? message : "unknown error"}`);
  }
  const base = field(field(field(body, "result"), "response"), "ResponseBase");
  if (!isFields(base)) throw new QueryError("unexpected answer from the node");
  const log = typeof base.Log === "string" ? base.Log : "";
  if (base.Error !== undefined && base.Error !== null) throw new QueryError(reason(base.Error, log), log);
  if (base.Data === undefined || base.Data === null) return new Uint8Array(0);
  if (typeof base.Data !== "string") throw new QueryError("unexpected answer from the node");
  try {
    return fromBase64(base.Data);
  } catch {
    throw new QueryError("unexpected answer from the node");
  }
}

/**
 * Evaluates expression in the package at pkgPath, read only, and returns the
 * results as the node prints them, one per value: ("text" string), (12 int).
 */
export async function evaluate(rpc: string, pkgPath: string, expression: string, options: QueryOptions = {}): Promise<string[]> {
  const bytes = await abciQuery(rpc, "vm/qeval", `${pkgPath}.${expression}`, options);
  const text = new TextDecoder().decode(bytes);
  return text === "" ? [] : text.split("\n");
}

const STRING_SUFFIX = " string)";

/** Reads a result printed as ("..." string). */
export function readString(result: string): string {
  if (!result.startsWith("(") || !result.endsWith(STRING_SUFFIX)) {
    throw new QueryError(`expected a string, got ${result.slice(0, 60)}`);
  }
  return unquoteGo(result.slice(1, -STRING_SUFFIX.length));
}

/** Reads a result printed as (12 int). */
export function readInt(result: string): number {
  const match = /^\((-?\d+) int\)$/.exec(result);
  const value = match ? Number(match[1]) : NaN;
  if (!Number.isSafeInteger(value)) throw new QueryError(`expected an int, got ${result.slice(0, 60)}`);
  return value;
}

/** Reads a result printed as (true bool). */
export function readBool(result: string): boolean {
  if (result === "(true bool)") return true;
  if (result === "(false bool)") return false;
  throw new QueryError(`expected a bool, got ${result.slice(0, 60)}`);
}

const encoder = new TextEncoder();
const SIMPLE_ESCAPES: Record<string, number> = { a: 7, b: 8, f: 12, n: 10, r: 13, t: 9, v: 11, "\\": 92, "'": 39, '"': 34 };

function digits(text: string, at: number, count: number, base: 8 | 16): number {
  const part = text.slice(at, at + count);
  const pattern = base === 16 ? /^[0-9a-fA-F]+$/ : /^[0-7]+$/;
  if (part.length !== count || !pattern.test(part)) throw new SyntaxError("bad escape in a Go string literal");
  return parseInt(part, base);
}

/** Decodes a double-quoted Go string literal, the form strconv.Quote writes. */
export function unquoteGo(quoted: string): string {
  if (quoted.length < 2 || !quoted.startsWith('"') || !quoted.endsWith('"')) {
    throw new SyntaxError("not a Go string literal");
  }
  const body = quoted.slice(1, -1);
  const bytes: number[] = [];
  let run = "";
  const flush = () => {
    for (const byte of encoder.encode(run)) bytes.push(byte);
    run = "";
  };

  for (let i = 0; i < body.length; ) {
    const char = body[i]!;
    if (char === '"' || char === "\n") throw new SyntaxError("unescaped character in a Go string literal");
    if (char !== "\\") {
      run += char;
      i++;
      continue;
    }
    flush();
    const kind = body[i + 1] ?? "";
    const simple = SIMPLE_ESCAPES[kind];
    if (simple !== undefined) {
      bytes.push(simple);
      i += 2;
    } else if (kind === "x") {
      bytes.push(digits(body, i + 2, 2, 16));
      i += 4;
    } else if (kind === "u" || kind === "U") {
      const count = kind === "u" ? 4 : 8;
      const codePoint = digits(body, i + 2, count, 16);
      if (codePoint > 0x10ffff) throw new SyntaxError("bad escape in a Go string literal");
      run = String.fromCodePoint(codePoint);
      flush();
      i += 2 + count;
    } else if (kind >= "0" && kind <= "7") {
      const byte = digits(body, i + 1, 3, 8);
      if (byte > 255) throw new SyntaxError("bad escape in a Go string literal");
      bytes.push(byte);
      i += 4;
    } else {
      throw new SyntaxError("bad escape in a Go string literal");
    }
  }
  flush();
  return new TextDecoder().decode(Uint8Array.from(bytes));
}

function checkAddress(account: string): void {
  // The address goes into an expression the node evaluates: only a valid
  // address, which holds nothing but letters and digits, may go there.
  if (addressBytes(account) === null) throw new RangeError("not a gno.land address");
}

async function single(rpc: string, registry: string, expression: string, options: QueryOptions): Promise<string> {
  const results = await evaluate(rpc, registry, expression, options);
  if (results.length !== 1) throw new QueryError(`expected one result from ${expression}`);
  return results[0]!;
}

/** What the registry holds about account, or null if it has no commit. */
export async function lookup(rpc: string, registry: string, account: string, options: QueryOptions = {}): Promise<CommitRecord | null> {
  checkAddress(account);
  return parseLookup(readString(await single(rpc, registry, `Lookup("${account}")`, options)));
}

/** The public key last bound to account, or null if there is none. */
export async function boundKey(rpc: string, registry: string, account: string, options: QueryOptions = {}): Promise<Uint8Array | null> {
  checkAddress(account);
  const encoded = readString(await single(rpc, registry, `KeyBase64("${account}")`, options));
  return encoded === "" ? null : fromBase64(encoded);
}

/** The accounts that registered last, newest first. */
export async function latest(rpc: string, registry: string, options: QueryOptions = {}): Promise<LatestEntry[]> {
  return parseLatest(readString(await single(rpc, registry, "Latest()", options)));
}

/** How many accounts hold a commit, and how many of them bound a new key. */
export async function stats(rpc: string, registry: string, options: QueryOptions = {}): Promise<{ accounts: number; withKey: number }> {
  const results = await evaluate(rpc, registry, "Count()", options);
  if (results.length !== 2) throw new QueryError("expected two results from Count()");
  return { accounts: readInt(results[0]!), withKey: readInt(results[1]!) };
}
