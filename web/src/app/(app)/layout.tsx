import type { Viewport } from "next";
import type { ReactNode } from "react";
import { PhoneFoot, PhoneTabs, PhoneTop } from "@/components/PhoneBars";
import { Sidebar } from "@/components/Sidebar";
import { WalletModals } from "@/components/WalletModals";
import { WalletProvider } from "@/lib/wallet";
import styles from "./layout.module.css";

/** Up to the edges of a phone's screen: the bars keep clear of them themselves. */
export const viewport: Viewport = { viewportFit: "cover" };

export default function AppLayout({ children }: { children: ReactNode }) {
  return (
    <WalletProvider>
      <div className={styles.backdrop} aria-hidden="true" />
      <div className={styles.shell}>
        <Sidebar />
        <PhoneTop />
        <main className={styles.main}>{children}</main>
        <PhoneFoot />
        <PhoneTabs />
      </div>
      <WalletModals />
    </WalletProvider>
  );
}
