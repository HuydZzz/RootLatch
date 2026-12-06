import type { Metadata } from "next";
import { WithdrawFlow } from "@/features/vault/WithdrawFlow";

export const metadata: Metadata = { title: "Withdraw" };

export default function WithdrawPage() {
  return <WithdrawFlow />;
}
