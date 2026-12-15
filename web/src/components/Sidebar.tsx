"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { mediumAddress } from "@/lib/format";
import { network } from "@/lib/network";
import { attributionUrl } from "@/lib/site";
import { useWallet } from "@/lib/wallet";
import { Button, TextLink } from "./Button";
import { Icon } from "./icons";
import { Logo } from "./Logo";
import { NAV, isActive } from "./nav";
import styles from "./Sidebar.module.css";

/** The brand, the pages and the wallet, at the left of wide screens. PhoneBars has them on the others. */
export function Sidebar() {
  const pathname = usePathname() ?? "";
  const wallet = useWallet();
  const onProtect = isActive(pathname, "/protect/");
  // The way in to Protect stays in sight for as long as the connected account
  // has no commit, and while the person goes through Protect; it goes once the
  // account is protected.
  const showProtect =
    wallet.protection !== "protected" &&
    (onProtect || (wallet.status === "connected" && !wallet.wrongNetwork && wallet.protection === "not-protected"));

  return (
    <aside className={`${styles.sidebar} rim`} aria-label="RootLatch">
      <Link href="/" className={`${styles.brand} press`} aria-label="RootLatch home">
        <Logo className={styles.mark} />
        <span className={styles.name}>RootLatch</span>
      </Link>

      {showProtect && (
        <Link href="/protect/" className={styles.protect} aria-current={onProtect ? "page" : undefined}>
          Protect my account
        </Link>
      )}

      <nav className={styles.nav} aria-label="Main">
        {NAV.map((item) => {
          const active = isActive(pathname, item.href);
          return (
            <Link
              key={item.href}
              href={item.href}
              className={`${styles.item} ${active ? styles.active : ""}`}
              aria-current={active ? "page" : undefined}
            >
              <Icon name={item.icon} className={styles.itemIcon} />
              <span>{item.label}</span>
            </Link>
          );
        })}
      </nav>

      <div className={styles.footer}>
        {wallet.status === "connected" && wallet.account !== null ? (
          <div className={styles.wallet}>
            <span className={styles.avatar} aria-hidden="true" />
            <div className={styles.walletText}>
              <span className={styles.address} title={wallet.account.address}>
                {mediumAddress(wallet.account.address)}
              </span>
              <span className={`${styles.chip} ${wallet.wrongNetwork ? styles.chipWarning : ""}`}>
                <span className={styles.dot} aria-hidden="true" />
                {wallet.wrongNetwork ? "Wrong network" : network.name}
              </span>
            </div>
          </div>
        ) : (
          <Button block onClick={() => void wallet.connect()} disabled={wallet.status === "checking"}>
            Connect wallet
          </Button>
        )}
      </div>

      <p className={styles.attribution}>
        <TextLink href={attributionUrl} external>
          Built on Gno.land
        </TextLink>
      </p>
    </aside>
  );
}
