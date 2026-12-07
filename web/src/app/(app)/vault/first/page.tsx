import type { Metadata } from "next";
import { FirstVaultView } from "@/features/vault/FirstVaultView";

export const metadata: Metadata = { title: "First vault" };

export default function FirstVaultPage() {
  return <FirstVaultView />;
}
