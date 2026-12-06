import type { Metadata } from "next";
import { LookupView } from "@/features/lookup/LookupView";

export const metadata: Metadata = { title: "Look up an address" };

export default function LookupPage() {
  return <LookupView />;
}
