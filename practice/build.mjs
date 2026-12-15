// Builds what the "Rob this vault" page of the web app runs: the practice
// chain as WebAssembly, the sources it starts from, the support file Go ships
// for the browser, and the licenses of all the chain is made of. They are kept
// in the repository, since the web app is built where there is no Go.
//
//   node build.mjs           writes them into ../web
//   node build.mjs --check   builds again and compares, and writes nothing
//
// Go makes the same bytes from the same sources on any machine, so anyone can
// check that the file the page runs is this code: that is what the tests do on
// each push.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { brotliCompressSync, brotliDecompressSync, constants } from "node:zlib";

const here = import.meta.dirname;
const web = path.join(here, "..", "web");
const served = path.join(web, "public", "practice");
const feature = path.join(web, "src", "features", "rob");
const made = path.join(here, "build");
const checking = process.argv.includes("--check");

const go = (args, env = {}) =>
  execFileSync("go", args, { cwd: here, env: { ...process.env, ...env }, encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] }).trim();
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

mkdirSync(made, { recursive: true });

// The packages of genesis, and the names of those of the standard library they use.
go(["mod", "download", "github.com/gnolang/gno"]);
const gno = go(["list", "-m", "-f", "{{.Dir}}", "github.com/gnolang/gno"]);
const version = go(["list", "-m", "-f", "{{.Version}}", "github.com/gnolang/gno"]);
go(["run", ".", gno, path.join(here, "..", "contracts"), path.join(made, "sources.json")]);
const sources = readFileSync(path.join(made, "sources.json"));

// The chain. The whole standard library comes with gno, and a chain loads all of
// it each time it starts, in about twice the time and with far more memory than
// the packages above need. So the chain is built from a copy of what it links,
// made by `go mod vendor`, where the rest of the library is left empty.
const browser = { GOOS: "js", GOARCH: "wasm" };
const copy = path.join(here, "vendor");
try {
  go(["mod", "vendor"]);
  empty(path.join(copy, "github.com", "gnolang", "gno", "gnovm", "stdlibs"), new Set(JSON.parse(sources).stdlibs));
  go(["build", "-mod=vendor", "-trimpath", "-buildvcs=false", "-ldflags=-s -w", "-o", path.join(made, "chain.wasm"), "."], browser);
} finally {
  rmSync(copy, { recursive: true, force: true });
}
const chain = readFileSync(path.join(made, "chain.wasm"));

/** Leaves the Gno packages under root empty, but for the used ones, and takes the tests out of those. */
function empty(root, used, name = "") {
  const folder = path.join(root, name);
  const entries = readdirSync(folder, { withFileTypes: true });
  const sources = entries.filter((entry) => entry.name.endsWith(".gno")).map((entry) => path.join(folder, entry.name));
  const code = sources.filter((file) => !/_(file)?test\.gno$/.test(file));
  if (code.length > 0 && !used.has(name)) {
    const [clause] = /^package \w+/m.exec(readFileSync(code[0], "utf8"));
    for (const file of code) rmSync(file);
    writeFileSync(path.join(folder, "empty.gno"), `${clause}\n`);
  }
  for (const file of sources) if (!code.includes(file)) rmSync(file);
  for (const entry of entries) if (entry.isDirectory()) empty(root, used, path.posix.join(name, entry.name));
}

// What runs a Go program in a browser, from the same Go.
const support = readFileSync(path.join(go(["env", "GOROOT"]), "lib", "wasm", "wasm_exec.js"));

const about = `// Written by practice/build.mjs: the files under public/practice.

/** The size of the chain once unpacked, in bytes, and its SHA-256. */
export const CHAIN = {
  bytes: ${chain.length},
  sha256: "${sha256(chain)}",
  gno: "${version}",
} as const;
`;

/**
 * The licenses of the packages linked into the chain, each text once, after
 * the names of what it covers: those in the folder of each package and in the
 * folders above it, up to the root of its module.
 */
function licenses() {
  const covers = new Map();
  const add = (file, name) => {
    const text = readFileSync(file, "utf8").replaceAll("\r\n", "\n").trim();
    if (!covers.has(text)) covers.set(text, new Set());
    covers.get(text).add(name);
  };
  const format = "{{with .Module}}{{if not (or .Main .Replace)}}{{.Path}}|{{.Version}}|{{.Dir}}|{{$.Dir}}{{end}}{{end}}";
  for (const line of new Set(go(["list", "-deps", "-f", format, "."], browser).split("\n"))) {
    const [module, at, root, folder] = line.split("|");
    if (folder === undefined) continue;
    for (let dir = folder; ; dir = path.dirname(dir)) {
      for (const name of readdirSync(dir).sort()) {
        if (!/^(licen[cs]e|notice)/i.test(name) || name.endsWith(".go")) continue;
        add(path.join(dir, name), path.posix.join(module, path.relative(root, dir).split(path.sep).join("/")) + ` ${at}`);
      }
      if (dir === root) break;
    }
  }
  add(path.join(go(["env", "GOROOT"]), "LICENSE"), `The Go standard library and runtime, ${go(["env", "GOVERSION"])}`);

  const order = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
  const blocks = [...covers].map(([text, names]) => ({ names: [...names].sort(order), text })).sort((a, b) => order(a.names[0], b.names[0]));
  const line = "-".repeat(78);
  return [
    `The practice chain of RootLatch

Built on Gno.land (https://gno.land)

chain.wasm is the application of gno.land ${version}, built from the folder
practice/ of https://github.com/HuydZzz/RootLatch, where its source is, with
how to make the same file from it. It links gno
(https://github.com/gnolang/gno) and comes under the same license, the GNO
Network General Public License, version 6 or later, with its Additional Terms
(Strong Attribution). sources.json holds the standard library of gno, the
package gno.land/p/nt/avl/v0 and packages of RootLatch, under that license too.

The packages linked into chain.wasm keep their own licenses. Each text below
follows the names of what it covers.`,
    ...blocks.map(({ names, text }) => `${line}\n${names.join("\n")}\n${line}\n\n${text}`),
  ].join("\n\n\n") + "\n";
}

const files = [
  { to: path.join(served, "sources.json"), bytes: sources },
  { to: path.join(served, "licenses.txt"), bytes: Buffer.from(licenses()) },
  { to: path.join(feature, "wasm_exec.js"), bytes: support },
  { to: path.join(feature, "chain.ts"), bytes: Buffer.from(about) },
];
const packed = path.join(served, "chain.wasm.br");

if (checking) {
  const wrong = files.filter(({ to, bytes }) => !existsSync(to) || !readFileSync(to).equals(bytes)).map(({ to }) => to);
  // Two versions of zlib may pack the same bytes differently: what counts is what comes out.
  if (!existsSync(packed) || !brotliDecompressSync(readFileSync(packed)).equals(chain)) wrong.push(packed);
  if (wrong.length > 0) {
    console.error(`Not what these sources make:\n${wrong.map((file) => `  ${path.relative(here, file)}`).join("\n")}\nRun \`node build.mjs\`.`);
    process.exit(1);
  }
  console.log(`The page runs this code: chain.wasm, ${chain.length} bytes, SHA-256 ${sha256(chain)}.`);
} else {
  mkdirSync(served, { recursive: true });
  mkdirSync(feature, { recursive: true });
  for (const { to, bytes } of files) writeFileSync(to, bytes);
  const bytes = brotliCompressSync(chain, {
    params: {
      [constants.BROTLI_PARAM_QUALITY]: 11,
      [constants.BROTLI_PARAM_LGWIN]: 24,
      [constants.BROTLI_PARAM_SIZE_HINT]: chain.length,
    },
  });
  writeFileSync(packed, bytes);
  console.log(`chain.wasm: ${chain.length} bytes, ${bytes.length} packed, SHA-256 ${sha256(chain)}.`);
}
