"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { mediumAddress } from "@/lib/format";
import { network } from "@/lib/network";
import { attributionUrl } from "@/lib/site";
import { useWallet } from "@/lib/wallet";
import { Button, TextLink } from "./Button";
import { Icon, type IconName } from "./icons";
import { Logo } from "./Logo";
import styles from "./Sidebar.module.css";

const NAV: { href: string; label: string; icon: IconName }[] = [
  { href: "/account/", label: "My account", icon: "user" },
  { href: "/recover/", label: "Recover", icon: "key" },
  { href: "/renew/", label: "Renew keys", icon: "refresh" },
  { href: "/lookup/", label: "Look up", icon: "search" },
  // The example vault, where the network has one.
  ...(network.vault2 !== "" || network.vault !== "" ? [{ href: "/vault/", label: "Vault", icon: "wallet" as const }] : []),
];

function isActive(pathname: string, href: string): boolean {
  const base = href.replace(/\/$/, "");
  return pathname === base || pathname.startsWith(`${base}/`);
}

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
      <Link href="/" className={styles.brand} aria-label="RootLatch home">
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
