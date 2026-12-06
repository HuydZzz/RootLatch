// Serves the built web app (web/out) on this machine, to look at it in a
// browser, until stopped. It reads the files at each request, so after a new
// build a reload is enough. It needs no chain: the landing page is complete,
// the app's screens open but cannot reach a wallet or a chain.
//
//   npm run build:web       build the app, once
//   node serve.mjs [port]   http://127.0.0.1:<port>, 3300 by default

import path from "node:path";
import { serveSite } from "./lib/site.mjs";

const port = Number(process.argv[2] ?? 3300);
const site = await serveSite(path.join(import.meta.dirname, "../web/out"), port);
console.log(`RootLatch at ${site.url}/`);
