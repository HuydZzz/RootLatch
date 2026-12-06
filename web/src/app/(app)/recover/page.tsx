import type { Metadata } from "next";
import { RecoverFlow } from "@/features/recover/RecoverFlow";

export const metadata: Metadata = { title: "Recover" };

export default function RecoverPage() {
  return <RecoverFlow />;
}
