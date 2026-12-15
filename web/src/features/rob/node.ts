import "./wasm_exec.js";
import { CHAIN } from "./chain";

// The practice chain (practice/ in the repository), as the page drives it: a
// whole Gno.land chain in WebAssembly, with no node and no network behind it.

/** A package published at genesis. */
export interface SourcePackage {
  path: string;
  name: string;
  files: { name: string; body: string }[];
}

interface Sources {
  packages: SourcePackage[];
}

/** A call to a realm, or a payment when to is set. */
export interface Message {
  pkgPath?: string;
  func?: string;
  args?: string[];
  /** Ugnot sent along, or paid. */
  send?: number;
  to?: string;
}

export interface Transaction {
  /** The wallet that signs and pays. */
  from: string;
  msgs: Message[];
}

export interface Block {
  height: number;
  /** Unix seconds. */
  time: number;
  results: { hash: string; gasUsed: number; refused: string }[];
}

/** What the Go program leaves for the page: see practice/main_js.go. */
interface Exports {
  start(config: string): string;
  wallet(name: string): string;
  block(time: number, transactions: string): string;
  query(path: string, data: string): string;
  balance(address: string): string;
}

interface GoProgram {
  importObject: WebAssembly.Imports;
  run(instance: WebAssembly.Instance): Promise<void>;
}

/** Reads an answer of the Go program. */
function read<T>(answer: string): T {
  const { ok, error } = JSON.parse(answer) as { ok?: T; error?: string };
  if (error !== undefined) throw new Error(error);
  return ok as T;
}

/** A practice chain, running in this thread: each call returns once it is done. */
export class PracticeChain {
  private constructor(
    private readonly chain: Exports,
    /** The packages it was born with. */
    readonly packages: readonly SourcePackage[],
  ) {}

  /** Fetches the chain and makes its genesis. onFetched hears how much has arrived, from 0 to 1. */
  static async start(chainID: string, time: number, onFetched: (share: number) => void): Promise<PracticeChain> {
    const [program, sources] = await Promise.all([fetchProgram(onFetched), fetchSources()]);
    const Go = (globalThis as unknown as { Go: new () => GoProgram }).Go;
    const go = new Go();
    const instance = await WebAssembly.instantiate(program, go.importObject);
    // The program hands its functions over, then waits for calls for as long
    // as the page lives.
    void go.run(instance);
    const chain = (globalThis as unknown as { rootlatchChain: Exports }).rootlatchChain;
    read(chain.start(JSON.stringify({ chainID, time, packages: sources.packages })));
    return new PracticeChain(chain, sources.packages);
  }

  /** The address of a wallet, made the first time it is asked for. */
  wallet(name: string): string {
    return read(this.chain.wallet(name));
  }

  /** Makes the next block, at time in Unix seconds. */
  block(time: number, transactions: Transaction[] = []): Block {
    return read(this.chain.block(time, JSON.stringify(transactions)));
  }

  /** What a node answers to the same question. */
  query(path: string, data: string): string {
    return read(this.chain.query(path, data));
  }

  /** The ugnot of an address. */
  balance(address: string): number {
    return read(this.chain.balance(address));
  }
}

async function fetchSources(): Promise<Sources> {
  const response = await fetch("/practice/sources.json");
  if (!response.ok) throw new Error(`sources.json: ${response.status}`);
  return (await response.json()) as Sources;
}

/**
 * The chain, compiled while it arrives. It comes packed with Brotli, which
 * the browser unpacks when the server says so (see vercel.json). Served from
 * somewhere that does not, the copy packed with gzip is unpacked here.
 */
async function fetchProgram(onFetched: (share: number) => void): Promise<WebAssembly.Module> {
  try {
    return await compile(await body("/practice/chain.wasm.br"), onFetched);
  } catch {
    const packed = await body("/practice/chain.wasm.gz");
    return compile(packed.pipeThrough(new DecompressionStream("gzip") as ReadableWritablePair<Uint8Array, Uint8Array>), onFetched);
  }
}

async function body(url: string): Promise<ReadableStream<Uint8Array>> {
  const response = await fetch(url);
  if (!response.ok || response.body === null) throw new Error(`${url}: ${response.status}`);
  return response.body;
}

/** What every WebAssembly file starts with. */
const MAGIC = [0x00, 0x61, 0x73, 0x6d];

async function compile(program: ReadableStream<Uint8Array>, onFetched: (share: number) => void): Promise<WebAssembly.Module> {
  const reader = program.getReader();
  let first: Uint8Array = new Uint8Array(0);
  while (first.length < MAGIC.length) {
    const { done, value } = await reader.read();
    if (done) break;
    const joined = new Uint8Array(first.length + value.length);
    joined.set(first);
    joined.set(value, first.length);
    first = joined;
  }
  if (!MAGIC.every((byte, at) => first[at] === byte)) {
    void reader.cancel().catch(() => undefined);
    throw new Error("not a WebAssembly file");
  }

  let arrived = first.length;
  const counted = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(first);
    },
    async pull(controller) {
      const { done, value } = await reader.read();
      if (done) {
        controller.close();
        return;
      }
      arrived += value.length;
      onFetched(Math.min(1, arrived / CHAIN.bytes));
      controller.enqueue(value);
    },
    cancel: (reason) => reader.cancel(reason),
  });
  return WebAssembly.compileStreaming(new Response(counted as BodyInit, { headers: { "Content-Type": "application/wasm" } }));
}
