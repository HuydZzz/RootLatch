#!/usr/bin/env node
// Serves, to this machine only, the page from which the contracts are
// published to gno.land: the page reads them through this server, a wallet in
// the browser signs, and the page sends the result to the chain. No key and
// no secret passes through here.
//
//   node server.mjs                       the Onyx testnet
//   node server.mjs --rpc http://127.0.0.1:26657 --chain-id dev   a node of one's own
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { readPackages } from "./lib/packages.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));

const { values: options } = parseArgs({
  options: {
    port: { type: "string", default: "3301" },
    rpc: { type: "string", default: "https://rpc.onyx.testnets.gno.land:443" },
    "chain-id": { type: "string", default: "onyx-1" },
    "chain-name": { type: "string", default: "Onyx" },
    gnoweb: { type: "string", default: "https://onyx.testnets.gno.land" },
    contracts: { type: "string", default: path.join(here, "..", "contracts") },
    namereg: { type: "string", default: "gno.land/r/sys/namereg/v0" },
    users: { type: "string", default: "gno.land/r/sys/users" },
    account: { type: "string", default: "" },
    help: { type: "boolean", short: "h", default: false },
  },
});

if (options.help) {
  console.log(`Usage: node server.mjs [options]

  --port <n>          port on this machine (3301)
  --rpc <url>         JSON-RPC endpoint of a node (the Onyx testnet)
  --chain-id <id>     chain the wallet must be on (onyx-1)
  --chain-name <s>    its name, as shown and as given to the wallet (Onyx)
  --gnoweb <url>      gnoweb of that chain, for links; "" for none
  --contracts <dir>   directory that holds the packages (../contracts)
  --namereg <path>    realm that registers names (gno.land/r/sys/namereg/v0)
  --users <path>      realm that keeps them (gno.land/r/sys/users)
  --account <g1...>   only publish from this address`);
  process.exit(0);
}

const port = Number(options.port);
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  console.error(`publish: ${options.port} is not a port`);
  process.exit(1);
}
let rpcOrigin;
try {
  rpcOrigin = new URL(options.rpc).origin;
} catch {
  console.error(`publish: ${options.rpc} is not a URL`);
  process.exit(1);
}
if (options.account !== "" && !/^g1[0-9a-z]{38}$/.test(options.account)) {
  console.error(`publish: ${options.account} is not an address`);
  process.exit(1);
}
const contracts = path.resolve(options.contracts);

const PAGES = {
  "/": ["index.html", "text/html; charset=utf-8"],
  "/app.js": ["app.js", "text/javascript; charset=utf-8"],
  "/chain.js": ["chain.js", "text/javascript; charset=utf-8"],
  "/wallet.js": ["wallet.js", "text/javascript; charset=utf-8"],
  "/view.js": ["view.js", "text/javascript; charset=utf-8"],
  "/style.css": ["style.css", "text/css; charset=utf-8"],
  "/favicon.svg": ["favicon.svg", "image/svg+xml"],
};

// The page may load from here and talk to the node, and nothing else.
const HEADERS = {
  "cache-control": "no-store",
  "content-security-policy": [
    "default-src 'none'",
    "script-src 'self'",
    "style-src 'self'",
    "img-src 'self'",
    `connect-src 'self' ${rpcOrigin}`,
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'",
  ].join("; "),
  "referrer-policy": "no-referrer",
  "x-content-type-options": "nosniff",
};

/** What the page needs to know: the chain, and the packages as they are on disk now. */
async function plan() {
  const read = await readPackages(contracts);
  return {
    network: {
      chainId: options["chain-id"],
      name: options["chain-name"],
      rpc: options.rpc,
      gnoweb: options.gnoweb.replace(/\/+$/, ""),
    },
    namereg: options.namereg,
    users: options.users,
    account: options.account,
    namespace: read.namespace,
    problems: read.problems,
    packages: read.packages.map((pkg) => {
      const digest = createHash("sha256");
      for (const file of pkg.files) digest.update(`${file.name}\0${file.body}\0`);
      return {
        dir: pkg.dir,
        path: pkg.path,
        name: pkg.name,
        kind: pkg.kind,
        needs: pkg.needs,
        bytes: pkg.bytes,
        digest: digest.digest("hex"),
        files: pkg.files,
      };
    }),
  };
}

const server = createServer(async (request, response) => {
  const send = (status, type, body) => {
    response.writeHead(status, { ...HEADERS, "content-type": type });
    response.end(request.method === "HEAD" ? undefined : body);
  };
  try {
    // A page elsewhere that points a name of its own at this machine would
    // arrive under that name: answer only to this machine's.
    const host = request.headers.host ?? "";
    if (host !== `localhost:${port}` && host !== `127.0.0.1:${port}`) {
      send(421, "text/plain; charset=utf-8", "This server answers on localhost only.\n");
      return;
    }
    if (request.method !== "GET" && request.method !== "HEAD") {
      send(405, "text/plain; charset=utf-8", "Read only.\n");
      return;
    }
    const { pathname } = new URL(request.url ?? "/", `http://${host}`);
    if (pathname === "/api/plan") {
      send(200, "application/json; charset=utf-8", JSON.stringify(await plan()));
      return;
    }
    const page = PAGES[pathname];
    if (page === undefined) {
      send(404, "text/plain; charset=utf-8", "Not found.\n");
      return;
    }
    send(200, page[1], await readFile(path.join(here, "public", page[0])));
  } catch (error) {
    send(500, "text/plain; charset=utf-8", `${error.message}\n`);
  }
});

server.once("error", (error) => {
  console.error(error.code === "EADDRINUSE" ? `publish: port ${port} is taken; pass another with --port` : `publish: ${error.message}`);
  process.exit(1);
});
server.listen(port, "127.0.0.1", async () => {
  const { namespace, packages, problems } = await plan();
  console.log(`Publish page: http://localhost:${port}`);
  console.log(`Network:      ${options["chain-name"]} (${options["chain-id"]}) at ${options.rpc}`);
  console.log(`Packages:     ${packages.map((pkg) => pkg.path).join(", ") || "none"}`);
  if (namespace !== "") console.log(`Name:         ${namespace}`);
  for (const problem of problems) console.log(`Problem:      ${problem}`);
});

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.once(signal, () => server.close(() => process.exit(0)));
}
