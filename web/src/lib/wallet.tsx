"use client";

import { type CommitRecord, lookup } from "@rootlatch/sdk";
import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import {
  type Account,
  WalletError,
  connect as connectAdena,
  currentAccount,
  detect,
  onWalletChange,
  switchToAppNetwork,
} from "./adena";
import { isTouchDevice } from "./device";
import { network } from "./network";

export type WalletStatus = "checking" | "absent" | "disconnected" | "connected";

/** Whether the connected account holds a commit; null while unknown. */
export type Protection = "protected" | "not-protected" | null;

export type WalletModal = "adena" | "network" | null;

interface WalletContextValue {
  status: WalletStatus;
  account: Account | null;
  /** The wallet is on another chain than the app. */
  wrongNetwork: boolean;
  protection: Protection;
  /**
   * What the registry holds for the connected account: null when it has no
   * commit, undefined while unknown. The address is the same on every chain,
   * so it is read whichever network the wallet is on.
   */
  record: CommitRecord | null | undefined;
  /** The last reading of the registry failed; refresh() tries again. */
  readFailed: boolean;
  modal: WalletModal;
  closeModal(): void;
  /**
   * Connects the wallet and moves it to the app's chain. Resolves with the
   * account once both are done, or null if the person did not go through.
   */
  connect(): Promise<Account | null>;
  /** Asks the wallet to switch to the app's chain; resolves with the account once on it. */
  switchNetwork(): Promise<Account | null>;
  /**
   * Resolves with the account if the wallet is connected and on the app's
   * chain. Otherwise it opens what is missing (connection, or the network
   * modal) and resolves with null.
   */
  ready(): Promise<Account | null>;
  /** Reads the account and its protection again, after a transaction. */
  refresh(): Promise<void>;
  /** The last thing that went wrong with the wallet, for the modals. */
  error: string | null;
}

const WalletContext = createContext<WalletContextValue | null>(null);

export function WalletProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<WalletStatus>("checking");
  const [account, setAccount] = useState<Account | null>(null);
  // The last answer of the registry, with the address it is about: an answer
  // about another account than the connected one is never shown.
  const [known, setKnown] = useState<{ address: string; record: CommitRecord | null } | null>(null);
  const [readFailed, setReadFailed] = useState(false);
  const [modal, setModal] = useState<WalletModal>(null);
  const [error, setError] = useState<string | null>(null);
  const reading = useRef(0);

  const readRecord = useCallback(async (address: string) => {
    const ticket = ++reading.current;
    try {
      const record = await lookup(network.rpc, network.registry, address);
      if (ticket !== reading.current) return;
      setKnown({ address, record });
      setReadFailed(false);
    } catch {
      if (ticket === reading.current) setReadFailed(true);
    }
  }, []);

  const adopt = useCallback(
    (next: Account | null) => {
      setAccount(next);
      setStatus(next === null ? "disconnected" : "connected");
      if (next === null) {
        reading.current++;
        setReadFailed(false);
        return;
      }
      void readRecord(next.address);
    },
    [readRecord],
  );

  const refresh = useCallback(async () => {
    if (typeof window === "undefined" || window.adena === undefined) return;
    try {
      adopt(await currentAccount());
    } catch {
      adopt(null);
    }
  }, [adopt]);

  // Read by the listeners below, which outlive a render.
  const statusNow = useRef(status);
  useEffect(() => {
    statusNow.current = status;
  }, [status]);

  useEffect(() => {
    let live = true;
    // A page that found no account when it loaded, while Adena was not
    // ready yet for instance, asks again when the person comes back to it.
    // It only ever gains an account this way: a failed answer changes nothing.
    const again = () => {
      if (document.visibilityState !== "visible" || statusNow.current !== "disconnected" || window.adena === undefined) return;
      currentAccount().then(
        (next) => {
          if (live && next !== null) adopt(next);
        },
        () => {},
      );
    };
    void (async () => {
      // A phone has no Adena to wait for: its pages show what they have at once.
      const present = await detect(isTouchDevice() ? 200 : undefined);
      if (!live) return;
      if (!present) {
        setStatus("absent");
        return;
      }
      await refresh();
      onWalletChange(() => void refresh());
      document.addEventListener("visibilitychange", again);
      window.addEventListener("focus", again);
    })();
    return () => {
      live = false;
      document.removeEventListener("visibilitychange", again);
      window.removeEventListener("focus", again);
    };
  }, [refresh, adopt]);

  const switchNetwork = useCallback(async () => {
    setError(null);
    try {
      await switchToAppNetwork();
      const next = await currentAccount();
      adopt(next);
      if (next === null || next.chainId !== network.chainId) return null;
      setModal(null);
      return next;
    } catch (cause) {
      setError(cause instanceof WalletError ? cause.message : "Adena could not switch networks.");
      return null;
    }
  }, [adopt]);

  const connect = useCallback(async () => {
    setError(null);
    if (!(await detect(300))) {
      setStatus("absent");
      setModal("adena");
      return null;
    }
    try {
      const connected = await connectAdena();
      adopt(connected);
      if (connected.chainId !== network.chainId) {
        setModal("network");
        return null;
      }
      return connected;
    } catch (cause) {
      if (cause instanceof WalletError && cause.problem === "absent") {
        setStatus("absent");
        setModal("adena");
        return null;
      }
      setError(cause instanceof Error ? cause.message : "Adena could not connect.");
      return null;
    }
  }, [adopt]);

  const ready = useCallback(async () => {
    if (status === "connected" && account !== null) {
      if (account.chainId === network.chainId) return account;
      setModal("network");
      return null;
    }
    return connect();
  }, [status, account, connect]);

  const value = useMemo<WalletContextValue>(() => {
    const record = account !== null && known !== null && known.address === account.address ? known.record : undefined;
    return {
      status,
      account,
      wrongNetwork: account !== null && account.chainId !== network.chainId,
      protection: record === undefined ? null : record === null ? "not-protected" : "protected",
      record,
      readFailed: record === undefined && readFailed,
      modal,
      closeModal: () => setModal(null),
      connect,
      switchNetwork,
      ready,
      refresh,
      error,
    };
  }, [status, account, known, readFailed, modal, connect, switchNetwork, ready, refresh, error]);

  return <WalletContext.Provider value={value}>{children}</WalletContext.Provider>;
}

export function useWallet(): WalletContextValue {
  const value = useContext(WalletContext);
  if (value === null) throw new Error("useWallet needs a WalletProvider");
  return value;
}
