import type { Metadata, Viewport } from "next";
import { Google_Sans_Code, Google_Sans_Flex } from "next/font/google";
import type { ReactNode } from "react";
import { siteUrl } from "@/lib/site";
import "./globals.css";

const sans = Google_Sans_Flex({
  subsets: ["latin"],
  axes: ["opsz"],
  variable: "--font-google-sans-flex",
  display: "swap",
});

const mono = Google_Sans_Code({
  subsets: ["latin"],
  weight: ["400"],
  variable: "--font-google-sans-code",
  display: "swap",
});

const description = "Give your account a second way in before quantum computers can break its key.";

// The picture a shared link shows on X, Telegram and other apps. A changed
// picture needs a new file name: those apps keep the old one for a while.
const preview = {
  url: "/og.jpg",
  width: 1200,
  height: 630,
  type: "image/jpeg",
  alt: "RootLatch: quantum-safe recovery for blockchain accounts. rootlatch.xyz, built on Gno.land.",
};

export const metadata: Metadata = {
  metadataBase: new URL(siteUrl),
  title: { default: "RootLatch", template: "%s · RootLatch" },
  description,
  applicationName: "RootLatch",
  openGraph: { type: "website", siteName: "RootLatch", title: "RootLatch", description, images: [preview] },
  twitter: { card: "summary_large_image", title: "RootLatch", description, images: [preview] },
  icons: {
    icon: [
      { url: "/favicon.svg", type: "image/svg+xml" },
      { url: "/favicon.ico", sizes: "32x32" },
    ],
    apple: "/apple-touch-icon.png",
  },
};

export const viewport: Viewport = {
  themeColor: "#050607",
  colorScheme: "dark",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={`${sans.variable} ${mono.variable}`}>
      <body>{children}</body>
    </html>
  );
}
