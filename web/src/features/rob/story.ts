import type { Entry, Move, Scene } from "./robbery";

// The robbery as the page tells it: what the headline says, which move comes
// next, and what became of each one.

/** Where the robbery stands. */
export type Chapter = "start" | "asked" | "over" | "stopped" | "saved" | "stolen";

/** What a button does: a move, or a new round. */
export type Action = Move | "again";

/** left: the seconds before the withdrawal that waits can be paid. */
export function chapterOf(scene: Scene | null, left: number): Chapter {
  if (scene === null) return "start";
  if (scene.stolen > 0) return "stolen";
  if (scene.saved > 0) return "saved";
  if (scene.pending !== null) return left > 0 ? "asked" : "over";
  return scene.stopped ? "stopped" : "start";
}

export const STORY: Record<Chapter, { title: string; lead: string }> = {
  start: {
    title: "Rob this vault.",
    lead: "You stole the owner's wallet key, and there are 5\u00a0GNOT inside. Take them.",
  },
  asked: {
    title: "The owner has two minutes.",
    lead: "The vault holds your withdrawal that long, and the owner's 24 words can stop it.",
  },
  over: {
    title: "The wait is over.",
    lead: "Nobody stopped you. The 5\u00a0GNOT are yours to take.",
  },
  stopped: {
    title: "Stopped for good.",
    lead: "One signature from the 24 words, and your stolen key opens nothing here anymore. Try it.",
  },
  saved: {
    title: "You got nothing.",
    lead: "One signature from the 24 words moved the 5\u00a0GNOT to a new wallet, at once.",
  },
  stolen: {
    title: "You got away with 5\u00a0GNOT.",
    lead: "Nobody looked in time. Real owners choose their own wait, from a minute to 30 days.",
  },
};

/** The tricks a thief with the wallet key can try, next to simply asking. */
export const TRICKS: { move: Move; label: string }[] = [
  { move: "forge", label: "Forge the owner's signature" },
  { move: "swap", label: "Register keys of your own" },
  { move: "shorten", label: "Cut the wait to one minute" },
  { move: "replay", label: "Replay the owner's signature" },
];

/** The thief's way on: ask, then take. */
export function thiefNext(chapter: Chapter): { action: Action; label: string } {
  switch (chapter) {
    case "start":
      return { action: "ask", label: "Ask for all 5 GNOT" };
    case "asked":
    case "over":
      return { action: "take", label: "Take the 5 GNOT" };
    case "stopped":
      return { action: "ask", label: "Ask for them again" };
    default:
      return { action: "again", label: "Rob it again" };
  }
}

/**
 * The move that carries the story on, which the page shows in gold. The thief
 * tries first, so that the vault's answer is seen; then it is the owner's turn.
 */
export function suggested(chapter: Chapter, entries: readonly Entry[]): Action {
  // What was tried since the last move that went through.
  const since = entries.findIndex((entry) => entry.refusal === null && (entry.move === "ask" || entry.move === "stop"));
  const tried = new Set(entries.slice(0, Math.max(0, since)).map((entry) => entry.move));
  if (chapter === "asked" && tried.has("take")) return "stop";
  if (chapter === "stopped" && tried.has("ask")) return "rescue";
  return thiefNext(chapter).action;
}

/** What came of a move that went through, in the page's words: the contract says nothing then. */
export function outcome(entry: Entry): string {
  switch (entry.move) {
    case "setup":
      return "The owner put in 5 GNOT and chose a wait of 2 minutes.";
    case "ask":
      return "The vault took the request and holds it for 2 minutes.";
    case "take":
      return "The vault paid 5 GNOT to your wallet.";
    case "shorten":
      return "The vault took your deposit and kept the 2 minutes. Nothing shortens a wait.";
    case "stop":
      return `The wallet key opens nothing here anymore. One-time key ${entry.key} is spent.`;
    case "rescue":
      return `Paid at once, with no wait. One-time key ${entry.key} is spent.`;
    case "wait":
      return "This chain's clock went ahead to the end of the wait.";
    default:
      return "It went through.";
  }
}

/** Whether a trick got the thief anything. The vault takes the deposit that should cut the wait, and keeps the wait. */
export function worked(entry: Entry): boolean {
  return entry.refusal === null && entry.move !== "shorten";
}

/** Who signed a move, and with what. */
export function signedWith(entry: Entry): string {
  if (entry.move === "wait") return "Clock";
  if (entry.side === "owner") return `One-time key ${entry.key}`;
  if (entry.move === "forge") return "Forged key";
  if (entry.move === "replay") return `Copy of key ${entry.key}`;
  return "Wallet key";
}
