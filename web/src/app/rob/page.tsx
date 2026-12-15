import type { Metadata } from "next";
import { RobView } from "@/features/rob/RobView";

const title = "Rob this vault";

const description =
  "You stole the owner's wallet key, and there are 5 GNOT inside. The RootLatch contracts from Gno.land mainnet, on a whole chain that runs in this page.";

// See the note in app/layout.tsx: a changed picture needs a new file name.
const preview = {
  url: "/og-rob-this-vault.jpg",
  width: 1200,
  height: 630,
  type: "image/jpeg",
  alt: "Rob this vault: you stole the owner's wallet key, and there are 5 GNOT inside. rootlatch.xyz/rob, built on Gno.land.",
};

export const metadata: Metadata = {
  title,
  description,
  openGraph: { type: "website", siteName: "RootLatch", title, description, images: [preview] },
  twitter: { card: "summary_large_image", title, description, images: [preview] },
};

export default function RobPage() {
  return <RobView />;
}
