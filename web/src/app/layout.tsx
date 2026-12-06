import type { Metadata, Viewport } from "next";
import { Google_Sans_Code, Google_Sans_Flex } from "next/font/google";
import type { ReactNode } from "react";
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

export const metadata: Metadata = {
  title: { default: "RootLatch", template: "%s · RootLatch" },
  description: "Give your account a second way in before quantum computers can break its key.",
  applicationName: "RootLatch",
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
