import type { Metadata } from "next";
import { MakeTicketFlow } from "@/features/vault/MakeTicketFlow";

export const metadata: Metadata = { title: "Make a stop ticket" };

export default function MakeTicketPage() {
  return <MakeTicketFlow />;
}
