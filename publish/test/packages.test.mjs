import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { importsOf, isProduction, nameFromPath, parseModule, readPackages } from "../lib/packages.mjs";

const contracts = fileURLToPath(new URL("../../contracts/", import.meta.url));

const made = [];
after(() => Promise.all(made.map((dir) => rm(dir, { recursive: true, force: true }))));

/** Writes packages to a directory of their own: {dir: {file: body}}. */
async function fixture(packages) {
  const root = await mkdtemp(path.join(tmpdir(), "publish-test-"));
  made.push(root);
  for (const [dir, files] of Object.entries(packages)) {
    await mkdir(path.join(root, dir));
    for (const [name, body] of Object.entries(files)) await writeFile(path.join(root, dir, name), body);
  }
  return root;
}

const mod = (pkgPath) => `module = "${pkgPath}"\ngno = "0.9"\n`;

test("the contracts of this repository are ready to publish", async () => {
  const read = await readPackages(contracts);
  assert.deepEqual(read.problems, []);
  assert.equal(read.namespace, "nym-rootlatch001");
  assert.deepEqual(
    read.packages.map((pkg) => pkg.path),
    [
      "gno.land/p/nym-rootlatch001/qrc/v1",
      "gno.land/p/nym-rootlatch001/qrcsigner/v1",
      "gno.land/r/nym-rootlatch001/qrcregistry/v1",
      "gno.land/r/nym-rootlatch001/qrcadmin/v1",
      "gno.land/r/nym-rootlatch001/qrcvault/v1",
      "gno.land/r/nym-rootlatch001/qrcvault/v2",
    ],
  );
  const [qrc, signer, registry, admin, vault, vault2] = read.packages;
  assert.deepEqual(
    [qrc.name, signer.name, registry.name, admin.name, vault.name, vault2.name],
    ["qrc", "qrcsigner", "qrcregistry", "qrcadmin", "qrcvault", "qrcvault"],
  );
  assert.deepEqual(
    [qrc.kind, signer.kind, registry.kind, admin.kind, vault.kind, vault2.kind],
    ["p", "p", "r", "r", "r", "r"],
  );
  assert.equal(vault2.dir, "qrcvault2");
  assert.deepEqual(qrc.needs, []);
  assert.deepEqual(signer.needs, [qrc.path]);
  // The tests of the registry, of the admin seat and of the vaults sign with
  // the signer package.
  assert.deepEqual(registry.needs, [qrc.path, signer.path]);
  assert.deepEqual(admin.needs, [qrc.path, signer.path, registry.path]);
  assert.deepEqual(vault.needs, [qrc.path, signer.path, registry.path]);
  assert.deepEqual(vault2.needs, [qrc.path, signer.path, registry.path]);
});

test("files come in the order the chain wants, tests included", async () => {
  const { packages } = await readPackages(contracts);
  for (const pkg of packages) {
    const names = pkg.files.map((file) => file.name);
    assert.deepEqual(names, [...names].sort());
    assert.ok(names.includes("gnomod.toml"));
    assert.ok(names.some((name) => name.endsWith("_test.gno")));
    assert.equal(pkg.bytes, pkg.files.reduce((sum, file) => sum + Buffer.byteLength(file.body), 0));
  }
});

test("each package comes after those it imports", async () => {
  const root = await fixture({
    a: { "gnomod.toml": mod("gno.land/r/nym-sample001/a"), "a.gno": 'package a\n\nimport "gno.land/p/nym-sample001/z/v2"\n\nvar _ = z.X\n' },
    z: { "gnomod.toml": mod("gno.land/p/nym-sample001/z/v2"), "z.gno": "package z\n\nconst X = 1\n" },
  });
  const read = await readPackages(root);
  assert.deepEqual(read.problems, []);
  assert.deepEqual(read.packages.map((pkg) => pkg.dir), ["z", "a"]);
  assert.equal(read.namespace, "nym-sample001");
});

test("packages under two names are refused", async () => {
  const root = await fixture({
    a: { "gnomod.toml": mod("gno.land/p/nym-sample001/a"), "a.gno": "package a\n" },
    b: { "gnomod.toml": mod("gno.land/p/nym-other002/b"), "b.gno": "package b\n" },
  });
  const read = await readPackages(root);
  assert.equal(read.namespace, "");
  assert.match(read.problems.join("\n"), /more than one name/);
});

test("what the chain would refuse is reported", async () => {
  const root = await fixture({
    wrongname: { "gnomod.toml": mod("gno.land/p/nym-sample001/right"), "a.gno": "package wrong\n" },
    odd: { "gnomod.toml": mod("gno.land/p/nym-sample001/odd"), "a.gno": "package odd\n\n// caf\u00e9\n" },
    replaced: {
      "gnomod.toml": `${mod("gno.land/p/nym-sample001/replaced")}\n[replace]\n`,
      "a.gno": "package replaced\n",
    },
    testsonly: { "gnomod.toml": mod("gno.land/p/nym-sample001/testsonly"), "a_test.gno": "package testsonly\n" },
    badfile: { "gnomod.toml": mod("gno.land/p/nym-sample001/badfile"), "a.gno": "package badfile\n", "Mixed Case.txt": "x" },
    nomod: { "a.gno": "package nomod\n" },
    lost: { "gnomod.toml": mod("gno.land/p/nym-sample001/lost"), "a.gno": 'package lost\n\nimport "gno.land/p/nym-sample001/gone"\n' },
    elsewhere: { "gnomod.toml": mod("gno.land/x/nym-sample001/elsewhere"), "a.gno": "package elsewhere\n" },
  });
  const text = (await readPackages(root)).problems.join("\n");
  assert.match(text, /wrongname: a\.gno declares package wrong, not right/);
  assert.match(text, /odd: a\.gno line 3: character U\+00E9 is not plain ASCII/);
  assert.match(text, /replaced: gnomod\.toml: this tool does not understand the line "\[replace\]"/);
  assert.match(text, /testsonly: no Gno source file besides tests/);
  assert.match(text, /badfile: the chain does not take a file named "Mixed Case\.txt"/);
  assert.match(text, /nomod: no gnomod\.toml/);
  assert.match(text, /lost: imports gno\.land\/p\/nym-sample001\/gone, which is not in/);
  assert.match(text, /elsewhere: "gno\.land\/x\/nym-sample001\/elsewhere" is not the path of a package or a realm/);
});

test("packages that import in a circle are refused", async () => {
  const root = await fixture({
    a: { "gnomod.toml": mod("gno.land/p/nym-sample001/a"), "a.gno": 'package a\n\nimport "gno.land/p/nym-sample001/b"\n' },
    b: { "gnomod.toml": mod("gno.land/p/nym-sample001/b"), "b.gno": 'package b\n\nimport "gno.land/p/nym-sample001/a"\n' },
  });
  assert.match((await readPackages(root)).problems.join("\n"), /import each other in a circle/);
});

test("imports are read from single lines and from blocks", () => {
  const body = [
    "// Package x.",
    "package x",
    "",
    'import "strings"',
    'import alias "gno.land/p/one/v0"',
    "import (",
    '\t"chain"',
    '\t// "not/this"',
    '\tavl "gno.land/p/nt/avl/v0" // the tree',
    ")",
    "",
    'const text = "import \\"nor/this\\""',
  ].join("\n");
  assert.deepEqual(importsOf(body), ["chain", "gno.land/p/nt/avl/v0", "gno.land/p/one/v0", "strings"]);
});

test("a module declares its path and the language version, nothing else", () => {
  assert.deepEqual(parseModule(mod("gno.land/p/x/y")), { module: "gno.land/p/x/y", gno: "0.9", problems: [] });
  assert.match(parseModule('module = "gno.land/p/x/y"\n').problems.join("\n"), /gno must be "0\.9"/);
  assert.match(parseModule(`${mod("gno.land/p/x/y")}draft = "true"\n`).problems.join("\n"), /draft is not something this tool publishes/);
});

test("the name of a package is the last element of its path, a version aside", () => {
  assert.equal(nameFromPath("gno.land/p/nym-rootlatch001/qrc/v1"), "qrc");
  assert.equal(nameFromPath("gno.land/r/nym-rootlatch001/vault"), "vault");
  assert.equal(nameFromPath("gno.land/p/nt/avl/v0"), "avl");
});

test("tests are told from what the chain runs", () => {
  assert.equal(isProduction("registry.gno"), true);
  assert.equal(isProduction("registry_test.gno"), false);
  assert.equal(isProduction("z0_filetest.gno"), false);
  assert.equal(isProduction("gnomod.toml"), false);
});
