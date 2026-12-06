import type { Metadata } from "next";
import { VaultView } from "@/features/vault/VaultView";

export const metadata: Metadata = { title: "Vault" };

export default function VaultPage() {
  return <VaultView />;
}
