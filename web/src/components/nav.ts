import { network } from "@/lib/network";
import type { IconName } from "./icons";

export interface NavItem {
  href: string;
  label: string;
  /** The label under the icon of a tab, where there is room for one word or two. */
  short: string;
  icon: IconName;
}

/** The pages of the app, in the order of the sidebar and of the tabs on phones. */
export const NAV: NavItem[] = [
  { href: "/account/", label: "My account", short: "Account", icon: "user" },
  { href: "/recover/", label: "Recover", short: "Recover", icon: "key" },
  { href: "/renew/", label: "Renew keys", short: "Renew", icon: "refresh" },
  { href: "/lookup/", label: "Look up", short: "Look up", icon: "search" },
  // The example vault, where the network has one.
  ...(network.vault2 !== "" || network.vault !== ""
    ? [{ href: "/vault/", label: "Vault", short: "Vault", icon: "wallet" as const }]
    : []),
];

/** Whether a page is the one a link leads to, or one under it. */
export function isActive(pathname: string, href: string): boolean {
  const base = href.replace(/\/$/, "");
  return pathname === base || pathname.startsWith(`${base}/`);
}
