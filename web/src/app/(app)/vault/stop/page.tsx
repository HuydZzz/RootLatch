import type { Metadata } from "next";
import { StopFlow } from "@/features/vault/StopFlow";

export const metadata: Metadata = { title: "Stop a withdrawal" };

export default function StopPage() {
  return <StopFlow />;
}
