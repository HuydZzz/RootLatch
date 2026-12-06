import type { ReactNode } from "react";
import { Sidebar } from "@/components/Sidebar";
import { WalletModals } from "@/components/WalletModals";
import { WalletProvider } from "@/lib/wallet";
import styles from "./layout.module.css";

export default function AppLayout({ children }: { children: ReactNode }) {
  return (
    <WalletProvider>
      <div className={styles.backdrop} aria-hidden="true" />
      <Sidebar />
      <main className={styles.main}>{children}</main>
      <WalletModals />
    </WalletProvider>
  );
}
