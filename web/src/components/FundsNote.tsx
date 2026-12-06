"use client";

import { useEffect, useState } from "react";
import { readBalance } from "@/lib/balance";
import { formatGnot } from "@/lib/format";
import { network } from "@/lib/network";
import { useWallet } from "@/lib/wallet";
import { TextLink } from "./Button";
import styles from "./FundsNote.module.css";

/**
 * Shown before sending when the connected wallet, which pays, holds less GNOT
 * than the transaction needs (need, in ugnot): what it holds, and where test
 * GNOT comes from. The balance is read from the chain, and read again when
 * the page comes back into view, so it is current after a visit to the faucet.
 */
export function FundsNote({ need }: { need: number | null }) {
  const wallet = useWallet();
  const address =
    wallet.status === "connected" && wallet.account !== null && !wallet.wrongNetwork ? wallet.account.address : null;
  const walletFigure = wallet.account?.ugnot;
  const [held, setHeld] = useState<{ address: string; ugnot: bigint } | null>(null);

  useEffect(() => {
    if (address === null) return;
    let live = true;
    const read = () => {
      readBalance(address).then(
        (ugnot) => {
          if (live) setHeld({ address, ugnot });
        },
        () => {
          // A failed read shows nothing; the transaction checks again before the wallet opens.
        },
      );
    };
    const onVisible = () => {
      if (document.visibilityState === "visible") read();
    };
    read();
    window.addEventListener("focus", read);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      live = false;
      window.removeEventListener("focus", read);
      document.removeEventListener("visibilitychange", onVisible);
    };
    // The wallet's own figure changes after a transaction: read the chain again then.
  }, [address, walletFigure]);

  if (need === null || address === null || held === null || held.address !== address) return null;
  if (held.ugnot >= BigInt(need)) return null;
  return (
    <div className={styles.note} role="status">
      <p>
        This wallet holds {formatGnot(held.ugnot)}. This needs about {formatGnot(need)}.
      </p>
      {network.faucet !== "" && (
        <TextLink href={network.faucet} external>
          Get test GNOT
        </TextLink>
      )}
    </div>
  );
}
