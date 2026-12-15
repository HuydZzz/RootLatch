"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { CSSProperties } from "react";
import { shortAddress } from "@/lib/format";
import { network } from "@/lib/network";
import { attributionUrl } from "@/lib/site";
import { useWallet } from "@/lib/wallet";
import { Button, TextLink } from "./Button";
import { Icon } from "./icons";
import { Logo } from "./Logo";
import { NAV, isActive } from "./nav";
import styles from "./PhoneBars.module.css";

/*
 * What phones and tablets have in place of the sidebar: a top bar that
 * scrolls away with the page, the pages as tabs within reach of the thumb,
 * and the notice of the license at the foot of the content.
 */

/** Pages whose own card asks for the wallet when none is connected, and the one that needs none. */
const WITHOUT_CONNECT = ["/account", "/vault", "/vault/first", "/lookup"];

/** The brand, and the wallet: a quiet way to connect it, or whose it is. */
export function PhoneTop() {
  const pathname = (usePathname() ?? "").replace(/\/$/, "");
  const wallet = useWallet();
  const account = wallet.status === "connected" ? wallet.account : null;

  return (
    <header className={styles.top}>
      <Link href="/" className={styles.brand} aria-label="RootLatch home">
        <Logo />
        <span className={styles.name}>RootLatch</span>
      </Link>
      {account !== null ? (
        <span className={`${styles.wallet} ${wallet.wrongNetwork ? styles.warning : ""}`} title={account.address}>
          <span className={styles.dot} aria-hidden="true" />
          {wallet.wrongNetwork ? (
            "Wrong network"
          ) : (
            <>
              <span className={styles.address}>{shortAddress(account.address)}</span>
              <span className="visually-hidden"> on {network.name}</span>
            </>
          )}
        </span>
      ) : (
        wallet.status !== "checking" &&
        !WITHOUT_CONNECT.includes(pathname) && (
          <Button variant="secondary" className={styles.connect} onClick={() => void wallet.connect()}>
            Connect wallet
          </Button>
        )
      )}
    </header>
  );
}

/** The pages as tabs, with a highlight that slides to the one open. */
export function PhoneTabs() {
  const pathname = usePathname() ?? "";
  // Protecting an account is part of My account, which leads to it.
  const at = isActive(pathname, "/protect/") ? 0 : NAV.findIndex((item) => isActive(pathname, item.href));

  return (
    <nav
      className={`${styles.tabs} rim`}
      aria-label="Main"
      style={{ "--tabs": NAV.length, "--at": Math.max(at, 0) } as CSSProperties}
    >
      {at >= 0 && <span className={styles.highlight} aria-hidden="true" />}
      {NAV.map((item, index) => (
        <Link
          key={item.href}
          href={item.href}
          className={`${styles.tab} ${index === at ? styles.active : ""}`}
          aria-current={index === at ? "page" : undefined}
        >
          <Icon name={item.icon} size={22} />
          <span>{item.short}</span>
        </Link>
      ))}
    </nav>
  );
}

/** The notice the license of Gno.land asks of interfaces built on it. */
export function PhoneFoot() {
  return (
    <footer className={styles.foot}>
      <TextLink href={attributionUrl} external>
        Built on Gno.land
      </TextLink>
    </footer>
  );
}
