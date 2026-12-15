import {
  type CommitRecord,
  Journal,
  Kit,
  MemoryStorage,
  type Registry,
  authorizeMessage,
  bytesToHex,
  commitIDFor,
  keysLeft,
  newEntropy,
  parseLookup,
  readString,
  registerCall,
  toBase64,
  utf8,
} from "@rootlatch/sdk";
import { chainReason } from "@/lib/adena";
import { APPROVAL_LIFETIME, type Holding, type Pending, parseHolding, prepareStop, prepareWithdraw, withdrawPayload } from "@/lib/vault2";
import type { Message, PracticeChain } from "./node";

// The robbery, as it runs on the practice chain. The thief holds the owner's
// wallet key and signs with it; the owner holds the 24 words. Every move is a
// transaction, and what comes of it is what the contracts say.

export const CHAIN_ID = "practice-1";

/** The packages of the practice chain, under their mainnet paths. */
const REGISTRY: Registry = { chainID: CHAIN_ID, path: "gno.land/r/nym-rootlatch001/qrcregistry/v1" };
const VAULT = "gno.land/r/nym-rootlatch001/qrcvault/v2";
const PLACE = { registry: REGISTRY, vault: VAULT };

const UGNOT = 1_000_000;
/** What the vault holds at the start, in ugnot. */
export const LOOT = 5 * UGNOT;
/** How long it makes a withdrawal wait, in seconds. */
export const WAIT = 2 * 60;
/** 64 one-time keys, as the app makes. */
const TREE_HEIGHT = 6;

export type Side = "thief" | "owner" | "chain";

export type Move =
  // With the owner's wallet key.
  | "ask"
  | "take"
  | "forge"
  | "shorten"
  | "swap"
  | "replay"
  // With the owner's 24 words.
  | "stop"
  | "rescue"
  // Neither: the clock of the practice chain moves to the end of the wait.
  | "wait";

/** What became of a move. */
export interface Entry {
  id: number;
  side: Side;
  move: Move | "setup";
  /** The contract's own words when it refused the move; null when it went through. */
  refusal: string | null;
  /** The function the transaction called, such as "qrcvault.Request". */
  call: string;
  block: number;
  gas: number;
  /** The one-time key a signature used, counted from 1. */
  key?: number;
}

/** What the chain says now. */
export interface Scene {
  round: number;
  block: number;
  /** How far the chain's clock is ahead of this device's, in seconds. */
  ahead: number;
  balance: number;
  delay: number;
  stopped: boolean;
  pending: Pending | null;
  keysLeft: number;
  /** What the thief's own wallet holds, in ugnot. */
  stolen: number;
  /** What the owner's new wallet holds. */
  saved: number;
}

interface Round {
  number: number;
  /** The account robbed: the thief has its wallet key too. */
  owner: string;
  /** Where the thief wants the GNOT. */
  thief: string;
  /** Where the owner moves it. */
  home: string;
  kit: Kit;
  journal: Journal;
  /** What the owner's stop showed to everyone: its key is spent. */
  shown: { leaf: number; proofs: [string, string] } | null;
  /** 24 words of the thief's own. */
  forged: Kit | null;
}

export class Robbery {
  private round: Round | null = null;
  private ahead = 0;
  private height = 0;
  private entries = 0;

  constructor(private readonly chain: PracticeChain) {}

  /** A new owner, with a second key and 5 GNOT in the vault. */
  async begin(): Promise<Entry> {
    const number = (this.round?.number ?? 0) + 1;
    const owner = this.chain.wallet(`owner ${number}`);
    const kit = await Kit.deriveAsync(
      newEntropy(),
      { chainID: CHAIN_ID, registry: REGISTRY.path, account: owner, generation: 0 },
      TREE_HEIGHT,
      { batch: 16 },
    );
    this.round = {
      number,
      owner,
      thief: this.chain.wallet(`thief ${number}`),
      home: this.chain.wallet(`home ${number}`),
      kit,
      journal: new Journal(new MemoryStorage()),
      shown: null,
      forged: null,
    };
    // GNOT for the deposit and the fees. The owner's other wallet only pays
    // for what the 24 words approve: any wallet could.
    this.must("faucet", [
      { to: owner, send: LOOT + 3 * UGNOT },
      { to: this.chain.wallet(`friend ${number}`), send: 2 * UGNOT },
    ]);
    this.must(this.wallet("owner"), [registerCall(REGISTRY, owner, kit) as Message]);
    const last = this.must(this.wallet("owner"), [{ pkgPath: VAULT, func: "Deposit", args: [String(WAIT)], send: LOOT }]);
    return { id: ++this.entries, side: "chain", move: "setup", refusal: null, call: "qrcvault.Deposit", ...last };
  }

  /** Makes a block with nothing in it, as a node does when nobody sends anything. */
  tick(): number {
    this.height = this.chain.block(this.now()).height;
    return this.height;
  }

  async play(move: Move): Promise<Entry> {
    const round = this.current();
    const holding = this.holding();
    const { owner, thief, home } = round;
    const everything = holding.balance > 0 ? holding.balance : LOOT;

    switch (move) {
      case "ask":
        return this.send("thief", move, { pkgPath: VAULT, func: "Request", args: [String(everything), thief] });
      case "take":
        return this.send("thief", move, { pkgPath: VAULT, func: "Release", args: [owner] });
      case "shorten":
        // The vault takes a deposit of one ugnot with any wait it allows.
        return this.send("thief", move, { pkgPath: VAULT, func: "Deposit", args: ["60"], send: 1 });
      case "swap": {
        const roots = (await this.forgedKit()).roots();
        return this.send("thief", move, {
          pkgPath: REGISTRY.path,
          func: "Register",
          args: [bytesToHex(roots.sha256), bytesToHex(roots.keccak256), String(TREE_HEIGHT)],
        });
      }
      case "forge": {
        // A proper signature in every way, made with the wrong words.
        const kit = await this.forgedKit();
        const until = this.now() + APPROVAL_LIFETIME;
        const payload = withdrawPayload(everything, thief, holding.nonce, until);
        const leaf = 0;
        const proofs = kit.sign(leaf, authorizeMessage(kit.id, leaf, VAULT, utf8(payload)));
        return this.withdraw("thief", move, everything, thief, holding.nonce, until, leaf, [toBase64(proofs.sha256), toBase64(proofs.keccak256)]);
      }
      case "replay": {
        // The owner's signature, copied from the chain, under a withdrawal.
        const shown = round.shown;
        if (shown === null) throw new Error("the owner has signed nothing yet");
        const until = this.now() + APPROVAL_LIFETIME;
        return this.withdraw("thief", move, everything, thief, holding.nonce, until, shown.leaf, shown.proofs);
      }
      case "stop": {
        const { call, leaf } = prepareStop({
          record: this.record(),
          kit: round.kit,
          journal: round.journal,
          nonce: holding.nonce,
          validUntil: this.now() + APPROVAL_LIFETIME,
          place: PLACE,
        });
        const entry = this.send("owner", move, call as Message);
        if (entry.refusal === null) round.shown = { leaf, proofs: [call.args[4]!, call.args[5]!] };
        return { ...entry, key: leaf + 1 };
      }
      case "rescue": {
        const { call, leaf } = prepareWithdraw({
          record: this.record(),
          kit: round.kit,
          journal: round.journal,
          nonce: holding.nonce,
          validUntil: this.now() + APPROVAL_LIFETIME,
          amount: everything,
          to: home,
          place: PLACE,
        });
        const entry = this.send("owner", move, call as Message);
        if (entry.refusal === null) round.shown = { leaf, proofs: [call.args[6]!, call.args[7]!] };
        return { ...entry, key: leaf + 1 };
      }
      case "wait": {
        // The chain lives in this page, and so does its clock.
        const left = (holding.pending?.releaseAt ?? 0) - this.now();
        if (left > 0) this.ahead += left;
        return { id: ++this.entries, side: "chain", move, refusal: null, call: "", block: this.tick(), gas: 0 };
      }
    }
  }

  scene(): Scene {
    const round = this.current();
    const { balance, delay, stopped, pending } = this.holding();
    return {
      round: round.number,
      block: this.height,
      ahead: this.ahead,
      balance,
      delay,
      stopped,
      pending,
      keysLeft: keysLeft(this.record()),
      stolen: this.chain.balance(round.thief),
      saved: this.chain.balance(round.home),
    };
  }

  private current(): Round {
    if (this.round === null) throw new Error("no round yet");
    return this.round;
  }

  private wallet(name: "owner" | "friend"): string {
    return `${name} ${this.current().number}`;
  }

  private now(): number {
    return Math.floor(Date.now() / 1000) + this.ahead;
  }

  /** The thief's own 24 words, put to the same account. */
  private async forgedKit(): Promise<Kit> {
    const round = this.current();
    round.forged ??= await Kit.deriveAsync(newEntropy(), commitIDFor(REGISTRY, this.record()), TREE_HEIGHT, { batch: 16 });
    return round.forged;
  }

  private withdraw(
    side: Side,
    move: Move,
    amount: number,
    to: string,
    nonce: number,
    until: number,
    leaf: number,
    proofs: [string, string],
  ): Entry {
    const args = [this.current().owner, String(amount), to, String(nonce), String(until), String(leaf), ...proofs];
    return { ...this.send(side, move, { pkgPath: VAULT, func: "Withdraw", args }), key: leaf + 1 };
  }

  /** Sends a call in a block of its own. The thief signs with the owner's wallet key. */
  private send(side: Side, move: Move, message: Message): Entry {
    const { block, gas, refused } = this.put(side === "thief" ? this.wallet("owner") : this.wallet("friend"), [message]);
    const realm = message.pkgPath === VAULT ? "qrcvault" : "qrcregistry";
    return {
      id: ++this.entries,
      side,
      move,
      refusal: refused === "" ? null : chainReason(refused),
      call: `${realm}.${message.func}`,
      block,
      gas,
    };
  }

  private put(from: string, msgs: Message[]) {
    const block = this.chain.block(this.now(), [{ from, msgs }]);
    this.height = block.height;
    const result = block.results[0]!;
    return { block: block.height, gas: result.gasUsed, refused: result.refused };
  }

  /** Sends what cannot be refused. */
  private must(from: string, msgs: Message[]): { block: number; gas: number } {
    const { block, gas, refused } = this.put(from, msgs);
    if (refused !== "") throw new Error(chainReason(refused));
    return { block, gas };
  }

  private holding(): Holding {
    const found = parseHolding(this.ask(VAULT));
    if (found === null) throw new Error("the vault holds nothing for this account");
    return found;
  }

  private record(): CommitRecord {
    const found = parseLookup(this.ask(REGISTRY.path));
    if (found === null) throw new Error("this account has no commit");
    return found;
  }

  private ask(realm: string): string {
    return readString(this.chain.query("vm/qeval", `${realm}.Lookup("${this.current().owner}")`).trim());
  }
}
