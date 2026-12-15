"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { Entry, Move, Scene } from "./robbery";
import type { Request, Update } from "./worker";

export type Phase =
  /** Nothing was fetched yet. */
  | "idle"
  /** The chain is on its way. */
  | "fetching"
  /** It is there, and makes its first blocks. */
  | "starting"
  | "ready"
  /** This browser could not run it. */
  | "failed";

export interface RobberyState {
  phase: Phase;
  /** How much of the chain has arrived, from 0 to 1. */
  fetched: number;
  scene: Scene | null;
  /** What happened in this round, newest first. */
  entries: Entry[];
  /** The move on its way to the chain. */
  playing: Move | "again" | null;
  /** How many files of the contracts were found to be the same on mainnet; null until compared. */
  sameAsMainnet: number | null;
  /** Mainnet was found to run the same release of gno. */
  sameRelease: boolean;
}

const START: RobberyState = { phase: "idle", fetched: 0, scene: null, entries: [], playing: null, sameAsMainnet: null, sameRelease: false };

function apply(state: RobberyState, update: Update): RobberyState {
  switch (update.type) {
    case "fetched":
      return { ...state, fetched: update.share, phase: update.share >= 1 ? "starting" : "fetching" };
    case "ready":
      return { ...state, phase: "ready", fetched: 1, scene: update.scene, entries: [update.entry], playing: null };
    case "played":
      return { ...state, scene: update.scene, entries: [update.entry, ...state.entries], playing: null };
    case "block":
      return state.scene === null ? state : { ...state, scene: { ...state.scene, block: update.block } };
    case "compared":
      return { ...state, sameAsMainnet: update.files };
    case "sameRelease":
      return { ...state, sameRelease: true };
    case "failed":
      return { ...START, phase: "failed" };
  }
}

/**
 * Set in the tab while the chain starts. A phone with too little memory closes
 * the page and opens it again: where the mark is still there, the chain does
 * not start by itself a second time.
 */
const STARTING = "rootlatch.rob.starting";

function mark(on: boolean): void {
  try {
    if (on) sessionStorage.setItem(STARTING, "1");
    else sessionStorage.removeItem(STARTING);
  } catch {
    // This tab keeps nothing.
  }
}

function marked(): boolean {
  try {
    return sessionStorage.getItem(STARTING) !== null;
  } catch {
    return false;
  }
}

/** The practice chain in its worker, and the robbery on it. */
export function useRobbery() {
  const [state, setState] = useState(START);
  const worker = useRef<Worker | null>(null);

  /** Ends the chain and gives its memory back. */
  const end = useCallback(() => {
    worker.current?.terminate();
    worker.current = null;
    mark(false);
  }, []);

  useEffect(() => {
    // Leaving the page while the chain starts is not a crash.
    const leave = () => mark(false);
    window.addEventListener("pagehide", leave);
    return () => {
      window.removeEventListener("pagehide", leave);
      end();
    };
  }, [end]);

  const ask = (request: Request) => worker.current?.postMessage(request);

  const start = useCallback(() => {
    if (worker.current !== null) return;
    setState({ ...START, phase: "fetching" });
    mark(true);
    const fresh = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
    const hear = (update: Update) => {
      if (update.type === "ready") mark(false);
      if (update.type === "failed") end();
      setState((before) => apply(before, update));
    };
    fresh.onmessage = ({ data }: MessageEvent<Update>) => hear(data);
    // The worker itself did not load, or ran out of memory.
    fresh.onerror = () => hear({ type: "failed", reason: "" });
    worker.current = fresh;
    ask({ type: "start" });
  }, [end]);

  /** Starts the chain, unless that is what closed this page a moment ago. */
  const open = useCallback(() => {
    if (!marked()) {
      start();
      return;
    }
    mark(false);
    setState({ ...START, phase: "failed" });
  }, [start]);

  const play = useCallback((move: Move) => {
    setState((before) => ({ ...before, playing: move }));
    ask({ type: "play", move });
  }, []);

  const again = useCallback(() => {
    setState((before) => ({ ...before, playing: "again" }));
    ask({ type: "again" });
  }, []);

  return { state, open, start, play, again };
}
