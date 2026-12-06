import type { Metadata } from "next";
import { ProtectFlow } from "@/features/protect/ProtectFlow";

export const metadata: Metadata = { title: "Protect my account" };

export default function ProtectPage() {
  return <ProtectFlow />;
}
