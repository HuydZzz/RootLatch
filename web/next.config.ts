import path from "node:path";
import type { NextConfig } from "next";

const config: NextConfig = {
  // A static site: every page is plain HTML and JavaScript, served from any host.
  output: "export",
  trailingSlash: true,
  images: { unoptimized: true },
  reactStrictMode: true,
  poweredByHeader: false,
  // The library lives next to the app (../sdk), outside this folder.
  turbopack: { root: path.join(import.meta.dirname, "..") },
  outputFileTracingRoot: path.join(import.meta.dirname, ".."),
};

export default config;
