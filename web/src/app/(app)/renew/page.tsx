import type { Metadata } from "next";
import { RenewFlow } from "@/features/renew/RenewFlow";

export const metadata: Metadata = { title: "Renew keys" };

export default function RenewPage() {
  return <RenewFlow />;
}
