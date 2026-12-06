import { readdir, readFile } from "node:fs/promises";
import path from "node:path";

// Reads the contract packages from disk the way `gnokey maketx addpkg` does,
// and checks them against the rules gno.land applies to a package when it is
// submitted (tm2/pkg/std/memfile.go and gnovm/pkg/gnolang/mempackage.go), so
// that a mistake shows here and not in a refused transaction.

// The same expressions the chain uses.
const FILE_NAME = /^(([a-z0-9_\-]+|[A-Z0-9_\-]+)(\.[a-z0-9_]+)*\.[a-z0-9_]{1,7}|LICENSE|license|LICENCE|licence|README)$/;
const PACKAGE_NAME = /^[a-z][a-z0-9_]*$/;
const PACKAGE_PATH = /^([a-z0-9-]+\.)*[a-z0-9-]+\.[a-z]{2,}(\/[a-z0-9\-_]+)+$/;
const VERSION = /^v(0|[1-9][0-9]*)$/;

/** The largest package this tool sends: far below what a transaction or a wallet prompt can carry. */
export const MAX_PACKAGE_BYTES = 500_000;

/** The version of the Gno language the chain accepts in gnomod.toml. */
const GNO_VERSION = "0.9";

const utf8 = new TextDecoder("utf-8", { fatal: true });

/** Compares strings by their code units, as Go sorts file names. */
function byCodeUnit(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** True for a file the chain runs: Gno source that is not a test. */
export function isProduction(name) {
  return name.endsWith(".gno") && !name.endsWith("_test.gno") && !name.endsWith("_filetest.gno");
}

/**
 * Reads gnomod.toml. A module of these contracts declares its path and the
 * language version, and nothing else: the chain refuses replace directives,
 * and writes the [addpkg] section itself.
 */
export function parseModule(text) {
  const problems = [];
  const values = new Map();
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    if (line === "" || line.startsWith("#")) continue;
    const match = /^([A-Za-z_][A-Za-z0-9_]*)\s*=\s*"([^"\\]*)"$/.exec(line);
    if (match === null) {
      problems.push(`gnomod.toml: this tool does not understand the line ${JSON.stringify(line)}`);
      continue;
    }
    if (values.has(match[1])) problems.push(`gnomod.toml: ${match[1]} is set twice`);
    values.set(match[1], match[2]);
  }
  for (const key of values.keys()) {
    if (key !== "module" && key !== "gno") problems.push(`gnomod.toml: ${key} is not something this tool publishes`);
  }
  if (!values.has("module")) problems.push("gnomod.toml: no module path");
  if (values.get("gno") !== GNO_VERSION) problems.push(`gnomod.toml: gno must be "${GNO_VERSION}"`);
  return { module: values.get("module") ?? "", gno: values.get("gno") ?? "", problems };
}

/** The name a package at this path must declare: its last element, or the one before a version. */
export function nameFromPath(pkgPath) {
  const parts = pkgPath.split("/");
  const last = parts[parts.length - 1] ?? "";
  return VERSION.test(last) && parts.length > 1 ? parts[parts.length - 2] : last;
}

/** The package a Gno file declares, or null. */
function declaredPackage(body) {
  // Comments and blank lines may come first; a package clause ends them.
  let rest = body;
  for (;;) {
    rest = rest.replace(/^\s+/, "");
    if (rest.startsWith("//")) {
      const end = rest.indexOf("\n");
      rest = end === -1 ? "" : rest.slice(end + 1);
    } else if (rest.startsWith("/*")) {
      const end = rest.indexOf("*/");
      rest = end === -1 ? "" : rest.slice(end + 2);
    } else {
      break;
    }
  }
  const match = /^package[ \t]+([A-Za-z_][A-Za-z0-9_]*)/.exec(rest);
  return match === null ? null : match[1];
}

/** The import paths of a Gno file. */
export function importsOf(body) {
  const found = new Set();
  const single = /^import[ \t]+(?:[A-Za-z_.][A-Za-z0-9_]*[ \t]+)?"([^"\n]+)"/gm;
  for (const match of body.matchAll(single)) found.add(match[1]);
  const block = /^import[ \t]*\(([\s\S]*?)^\)/gm;
  for (const match of body.matchAll(block)) {
    for (const raw of match[1].split("\n")) {
      const line = raw.replace(/\/\/.*$/, "");
      const spec = /"([^"]+)"/.exec(line);
      if (spec !== null) found.add(spec[1]);
    }
  }
  return [...found].sort(byCodeUnit);
}

/** Reads one package directory. */
async function readPackage(root, dir) {
  const problems = [];
  const files = [];
  const entries = await readdir(path.join(root, dir), { withFileTypes: true });
  for (const entry of entries) {
    const name = entry.name;
    if (name.startsWith(".")) continue;
    if (!entry.isFile()) {
      problems.push(`${name} is not a plain file: this tool publishes flat packages`);
      continue;
    }
    if (!FILE_NAME.test(name)) {
      problems.push(`the chain does not take a file named ${JSON.stringify(name)}`);
      continue;
    }
    const bytes = await readFile(path.join(root, dir, name));
    let body;
    try {
      body = utf8.decode(bytes);
    } catch {
      problems.push(`${name} is not UTF-8 text`);
      continue;
    }
    // The wallet signs the files as JSON text and the chain rebuilds that
    // text to check the signature. Plain ASCII reads the same on both sides.
    const odd = /[^\t\n\x20-\x7E]/.exec(body);
    if (odd !== null) {
      const line = body.slice(0, odd.index).split("\n").length;
      const code = odd[0].codePointAt(0).toString(16).toUpperCase().padStart(4, "0");
      problems.push(`${name} line ${line}: character U+${code} is not plain ASCII`);
    }
    files.push({ name, body, bytes: bytes.length });
  }
  files.sort((a, b) => byCodeUnit(a.name, b.name));

  const seen = new Set();
  for (const file of files) {
    const lower = file.name.toLowerCase();
    if (seen.has(lower)) problems.push(`two files are named ${lower}, letter case aside`);
    seen.add(lower);
  }

  const moduleFile = files.find((file) => file.name === "gnomod.toml");
  let pkgPath = "";
  if (moduleFile === undefined) {
    problems.push("no gnomod.toml");
  } else {
    const parsed = parseModule(moduleFile.body);
    problems.push(...parsed.problems);
    pkgPath = parsed.module;
  }

  let kind = "";
  let namespace = "";
  let domain = "";
  if (pkgPath !== "") {
    const parts = pkgPath.split("/");
    if (!PACKAGE_PATH.test(pkgPath) || pkgPath.length > 256 || parts.length < 4 || (parts[1] !== "p" && parts[1] !== "r")) {
      problems.push(`${JSON.stringify(pkgPath)} is not the path of a package or a realm`);
    } else {
      [domain, kind, namespace] = parts;
    }
  }

  const name = nameFromPath(pkgPath);
  if (pkgPath !== "" && !PACKAGE_NAME.test(name)) problems.push(`${JSON.stringify(name)} is not a package name`);
  if (!files.some((file) => isProduction(file.name))) problems.push("no Gno source file besides tests");

  const imports = new Set();
  for (const file of files) {
    if (!file.name.endsWith(".gno")) continue;
    for (const spec of importsOf(file.body)) imports.add(spec);
    if (file.name.endsWith("_filetest.gno") || name === "") continue;
    const declared = declaredPackage(file.body);
    const allowed = file.name.endsWith("_test.gno") ? [name, `${name}_test`] : [name];
    if (declared === null) problems.push(`${file.name} declares no package`);
    else if (!allowed.includes(declared)) problems.push(`${file.name} declares package ${declared}, not ${name}`);
  }

  const bytes = files.reduce((sum, file) => sum + file.bytes, 0);
  if (bytes > MAX_PACKAGE_BYTES) problems.push(`${bytes} bytes is more than this tool sends in one transaction`);

  return {
    dir,
    path: pkgPath,
    name,
    kind,
    domain,
    namespace,
    bytes,
    files,
    imports: [...imports].sort(byCodeUnit),
    needs: [],
    problems: problems.map((problem) => `${dir}: ${problem}`),
  };
}

/** Orders packages so that each comes after those it imports. Returns null when they import in a circle. */
function inImportOrder(packages) {
  const byPath = new Map(packages.map((pkg) => [pkg.path, pkg]));
  const ordered = [];
  const state = new Map();
  const visit = (pkg) => {
    if (state.get(pkg) === "done") return true;
    if (state.get(pkg) === "open") return false;
    state.set(pkg, "open");
    for (const need of pkg.needs) {
      if (!visit(byPath.get(need))) return false;
    }
    state.set(pkg, "done");
    ordered.push(pkg);
    return true;
  };
  for (const pkg of packages) {
    if (!visit(pkg)) return null;
  }
  return ordered;
}

/**
 * Reads every package under root: each directory that is not hidden is one.
 * Resolves with the packages, each after those it imports, the namespace they
 * share, and what is wrong with them. Nothing is to be published while
 * problems is not empty.
 */
export async function readPackages(root) {
  const problems = [];
  let entries;
  try {
    entries = await readdir(root, { withFileTypes: true });
  } catch (error) {
    return { namespace: "", domain: "", packages: [], problems: [`cannot read ${root}: ${error.message}`] };
  }
  const dirs = entries
    .filter((entry) => entry.isDirectory() && !entry.name.startsWith("."))
    .map((entry) => entry.name)
    .sort(byCodeUnit);
  if (dirs.length === 0) problems.push(`${root} holds no package`);

  let packages = [];
  for (const dir of dirs) {
    const pkg = await readPackage(root, dir);
    problems.push(...pkg.problems);
    packages.push(pkg);
  }

  const paths = new Map();
  for (const pkg of packages) {
    if (pkg.path === "") continue;
    if (paths.has(pkg.path)) problems.push(`${pkg.dir} and ${paths.get(pkg.path)} declare the same path`);
    paths.set(pkg.path, pkg.dir);
  }
  for (const pkg of packages) {
    pkg.needs = pkg.imports.filter((spec) => spec !== pkg.path && paths.has(spec));
  }

  // One name owns everything here: a package under another one would need a
  // second registration, and would not be covered by the first.
  const owners = new Set(packages.filter((pkg) => pkg.namespace !== "").map((pkg) => `${pkg.domain}/${pkg.namespace}`));
  if (owners.size > 1) problems.push(`the packages are under more than one name: ${[...owners].sort(byCodeUnit).join(", ")}`);
  const first = packages.find((pkg) => pkg.namespace !== "");
  const namespace = owners.size === 1 ? first.namespace : "";
  const domain = owners.size === 1 ? first.domain : "";

  // Anything else that looks like one of ours but is not on disk would be
  // refused by the chain when the package is enabled.
  if (namespace !== "") {
    const prefix = new RegExp(`^${domain.replaceAll(".", "\\.")}/[pr]/${namespace}/`);
    for (const pkg of packages) {
      for (const spec of pkg.imports) {
        if (prefix.test(spec) && !paths.has(spec)) problems.push(`${pkg.dir}: imports ${spec}, which is not in ${root}`);
      }
    }
  }

  if (!packages.some((pkg) => pkg.path === "")) {
    const ordered = inImportOrder(packages);
    if (ordered === null) problems.push("the packages import each other in a circle");
    else packages = ordered;
  }

  return { namespace, domain, packages, problems };
}
