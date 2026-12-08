import type { Metadata } from "next";
import { TicketView } from "@/features/vault/TicketView";

export const metadata: Metadata = { title: "Stop ticket" };

export default function TicketPage() {
  return <TicketView />;
}
