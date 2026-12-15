// Packs the practice chain with gzip as well, next to the Brotli copy kept in
// the repository: the page falls back to it where the server does not say how
// the Brotli one is packed.
import { existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { brotliDecompressSync, gzipSync } from "node:zlib";

const brotli = new URL("../public/practice/chain.wasm.br", import.meta.url);
const gzip = new URL("../public/practice/chain.wasm.gz", import.meta.url);

if (!existsSync(gzip) || statSync(gzip).mtimeMs < statSync(brotli).mtimeMs) {
  writeFileSync(gzip, gzipSync(brotliDecompressSync(readFileSync(brotli)), { level: 9 }));
}
