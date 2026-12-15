"use client";

import { useEffect, useState } from "react";
import { isTouchDevice } from "@/lib/device";
import { useWallet } from "@/lib/wallet";
import styles from "./ComputerNote.module.css";
import { Icon } from "./icons";

/**
 * On a phone without a wallet, at the first step of a flow that ends in a
 * transaction: where it can be finished, before any words are written down
 * or typed in for nothing.
 */
export function ComputerNote() {
  const wallet = useWallet();
  const [touch, setTouch] = useState(false);
  useEffect(() => setTouch(isTouchDevice() && window.adena === undefined), []);

  if (!touch || (wallet.status !== "checking" && wallet.status !== "absent")) return null;
  return (
    <p className={`${styles.note} rim`} role="note">
      <Icon name="wallet" className={styles.icon} />
      <span>The last step needs Adena, in a desktop browser. Start this on your computer.</span>
    </p>
  );
}
