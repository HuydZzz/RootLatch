import type { Metadata } from "next";
import { WithdrawFlow } from "@/features/vault/WithdrawFlow";

export const metadata: Metadata = { title: "Withdraw from the first vault" };

export default function FirstWithdrawPage() {
  return <WithdrawFlow vault="first" />;
}
