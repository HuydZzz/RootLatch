import { abciQuery } from "@rootlatch/sdk";
import { CHAIN } from "./chain";
import { PracticeChain } from "./node";
import { CHAIN_ID, type Entry, type Move, Robbery, type Scene } from "./robbery";

// The practice chain runs in a thread of its own, so that the page stays
// smooth while the chain starts. The page asks for moves, and hears what
// became of them.

export type Request = { type: "start" } | { type: "play"; move: Move } | { type: "again" };

export type Update =
  /** How much of the chain has arrived, from 0 to 1. */
  | { type: "fetched"; share: number }
  /** A vault is ready to be robbed. */
  | { type: "ready"; scene: Scene; entry: Entry }
  | { type: "played"; scene: Scene; entry: Entry }
  /** An empty block. */
  | { type: "block"; block: number }
  /** The packages here are those on mainnet: how many files were compared. */
  | { type: "compared"; files: number }
  /** Mainnet runs the release of gno this chain is made of. */
  | { type: "sameRelease" }
  | { type: "failed"; reason: string };

/** How often the chain makes a block when nothing happens, in milliseconds. */
const BLOCK_TIME = 3000;

const MAINNET = "https://rpc.gno.land:443";

const scope = self as unknown as {
  postMessage(update: Update): void;
  onmessage: ((event: MessageEvent<Request>) => void) | null;
};
const tell = (update: Update) => scope.postMessage(update);

let robbery: Robbery | null = null;
// One thing at a time: a block waits for the move before it.
let last: Promise<void> = Promise.resolve();

scope.onmessage = ({ data }) => {
  last = last.then(() => handle(data)).catch((cause: unknown) => {
    console.error(cause);
    tell({ type: "failed", reason: cause instanceof Error ? cause.message : String(cause) });
  });
};

async function handle(request: Request): Promise<void> {
  if (request.type === "start") {
    if (robbery !== null) return;
    let told = 0;
    const chain = await PracticeChain.start(CHAIN_ID, Math.floor(Date.now() / 1000) - 5, (share) => {
      if (share < 1 && share - told < 0.01) return;
      told = share;
      tell({ type: "fetched", share });
    });
    const game = new Robbery(chain);
    const entry = await game.begin();
    robbery = game;
    tell({ type: "ready", scene: game.scene(), entry });
    setInterval(() => {
      last = last.then(() => tell({ type: "block", block: game.tick() })).catch(() => undefined);
    }, BLOCK_TIME);
    // Where mainnet cannot be asked, the page says nothing about it.
    void compare(chain).then((files) => tell({ type: "compared", files }), console.error);
    void release().then((there) => there === CHAIN.gno && tell({ type: "sameRelease" }), console.error);
    return;
  }
  if (robbery === null) return;
  if (request.type === "again") {
    const entry = await robbery.begin();
    tell({ type: "ready", scene: robbery.scene(), entry });
    return;
  }
  const entry = await robbery.play(request.move);
  tell({ type: "played", scene: robbery.scene(), entry });
}

/** Asks a mainnet node which release of gno it runs. */
async function release(): Promise<string | undefined> {
  const response = await fetch(`${MAINNET}/status`);
  const { result } = (await response.json()) as { result?: { build_version?: string } };
  return result?.build_version;
}

/** Asks mainnet and the practice chain for the same files, and compares the answers. Returns how many there are. */
async function compare(chain: PracticeChain): Promise<number> {
  const files = chain.packages.flatMap(({ path, files }) =>
    files.filter(({ name }) => name.endsWith(".gno")).map(({ name }) => `${path}/${name}`),
  );
  const decoder = new TextDecoder();
  const there = await Promise.all(files.map(async (file) => decoder.decode(await abciQuery(MAINNET, "vm/qfile", file))));
  const other = files.find((file, at) => chain.query("vm/qfile", file) !== there[at]);
  if (other !== undefined) throw new Error(`${other} is not the same on mainnet`);
  return files.length;
}
