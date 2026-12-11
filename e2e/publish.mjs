// Rehearses publishing the contracts, in Chrome, against a chain on this
// machine that takes new code the way the testnets of gno.land do: the page
// of publish/ submits each package, and gpao, the program that approves
// packages on those testnets, enables it. The wallet holds what the faucet
// of a testnet gives. Then the published registry is used once, the
// published vaults are checked to read it, and the admin seat to be held by
// the account that published it.
//
//   node publish.mjs [folder] [--page-gas]
//
// Screenshots, the log of gpao and a summary of what everything cost go to
// folder, ./shots/publish by default. The wallet sets the gas as Adena does;
// with --page-gas it signs what the page proposes.
//
// devchain and gpao must be on PATH (go build in go/cmd/devchain and in
// contribs/gpao of the gno repository), or named by DEVCHAIN and GPAO, and
// GNOROOT must name the root of the gno repository.

import { spawn } from "node:child_process";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { createInterface } from "node:readline";
import { abciQuery, deriveNewKey, lookup } from "@rootlatch/sdk";
import { startApprover } from "./lib/approver.mjs";
import { bind, register, sampleEntropy, startDevchain } from "./lib/devchain.mjs";
import { launchChrome } from "./lib/site.mjs";
import { installWallet } from "./lib/wallet.mjs";

const here = import.meta.dirname;
const args = process.argv.slice(2);
const pageGas = args.includes("--page-gas");
const out = path.resolve(args.find((arg) => !arg.startsWith("--")) ?? path.join(here, "shots", "publish"));
const contracts = path.resolve(here, "../contracts");
const PORT = 3311;

const text = async (rpc, queryPath, data = "") => new TextDecoder().decode(await abciQuery(rpc, queryPath, data));

/** Starts the server of the publish page against the chain. */
function startPage(chain, account) {
  return new Promise((resolve, reject) => {
    const child = spawn(
      process.execPath,
      [
        path.resolve(here, "../publish/server.mjs"),
        "--port",
        String(PORT),
        "--rpc",
        chain.rpc,
        "--chain-id",
        chain.chainId,
        "--chain-name",
        "Local chain",
        "--gnoweb",
        "",
        "--contracts",
        contracts,
        "--account",
        account,
      ],
      { stdio: ["ignore", "pipe", "pipe"] },
    );
    let errors = "";
    child.stderr.on("data", (chunk) => (errors += chunk));
    child.once("exit", (code) => reject(new Error(`the publish server stopped with code ${code}: ${errors.trim()}`)));
    createInterface({ input: child.stdout }).once("line", () =>
      resolve({
        url: `http://localhost:${PORT}`,
        stop: () =>
          new Promise((done) => {
            child.removeAllListeners("exit");
            child.once("exit", done);
            child.kill("SIGINT");
          }),
      }),
    );
  });
}

const cleanup = [];
const problems = [];
const summary = { gas: pageGas ? "as the page proposes" : "as Adena sets it", steps: [] };
let current = null;

try {
  await mkdir(out, { recursive: true });
  const chain = await startDevchain({ contracts, inert: true });
  cleanup.unshift(() => chain.stop());
  const approver = await startApprover(chain, { logFile: path.join(out, "approver.log") });
  cleanup.unshift(() => approver.stop());

  const publisher = chain.address("publisher");
  const site = await startPage(chain, publisher);
  cleanup.unshift(() => site.stop());
  const browser = await launchChrome();
  cleanup.unshift(() => browser.close());

  const balance = async () => BigInt(/(\d+)ugnot/.exec(await text(chain.rpc, `bank/balances/${publisher}`))?.[1] ?? 0);
  const meta = async (pkgPath) => JSON.parse(await text(chain.rpc, "vm/qpkgmeta_json", pkgPath));
  const gnot = (ugnot) => `${(Number(ugnot) / 1e6).toFixed(6)} GNOT`;

  const context = await browser.newContext({ viewport: { width: 1280, height: 1100 }, deviceScaleFactor: 2 });
  const page = await context.newPage();
  current = page;
  page.on("pageerror", (error) => problems.push(`page error: ${error.message}`));
  page.on("console", (message) => {
    if (message.type() === "error") problems.push(`console: ${message.text()}`);
  });
  page.on("response", (response) => {
    if (response.status() >= 400) problems.push(`${response.status()} ${response.url()}`);
  });
  // The wallet starts as a fresh install would: not connected, on another network.
  const wallet = await installWallet(page, chain, { account: publisher, connected: false, chainId: "gnoland1", adenaGas: !pageGas });

  const shot = async (name) => {
    await page.mouse.move(1260, 1080);
    await page.waitForTimeout(350);
    await page.screenshot({ path: path.join(out, `${name}.png`), fullPage: true });
    console.log(`saved ${name}`);
  };
  const card = (label) => page.getByRole("region", { name: label, exact: true });
  const button = (name) => page.getByRole("button", { name, exact: true });
  const row = (dir) => card("Packages").getByRole("listitem").filter({ has: page.getByRole("heading", { level: 3, name: dir, exact: true }) });

  const packages = (await readdir(contracts, { withFileTypes: true })).filter((entry) => entry.isDirectory()).map((entry) => entry.name);
  const order = ["qrc", "qrcsigner", "qrcregistry", "qrcvault", "qrcvault2", "qrcadmin"];
  if (packages.sort().join() !== [...order].sort().join()) throw new Error(`unexpected packages: ${packages}`);

  // 1. The wallet: connect, then move to the chain.
  await page.goto(site.url);
  await page.getByRole("heading", { level: 1, name: "Publish the contracts" }).waitFor();
  await card("Wallet").getByText("Not connected").waitFor();
  await button("Connect Adena").waitFor();
  await shot("1 Wallet not connected");
  await button("Connect Adena").click();
  await card("Wallet").getByText("Another network").waitFor();
  await shot("2 Wallet on another network");
  await button("Switch to Local chain").click();
  await card("Wallet").getByText("Connected", { exact: true }).waitFor();
  await card("Wallet").getByText(publisher).waitFor();
  await card("Wallet").getByText("100 GNOT", { exact: true }).waitFor();

  // 2. The name: free, registered with one signature.
  await card("Name").getByText("nym-rootlatch001", { exact: true }).waitFor();
  await card("Name").getByText("Not registered").waitFor();
  for (const dir of order) {
    await row(dir).getByText("Not published").waitFor();
    if (!(await row(dir).getByRole("button", { name: "Publish", exact: true }).isDisabled())) {
      throw new Error(`${dir} can be published before the name is registered`);
    }
  }
  await shot("3 Name not registered");

  let before = await balance();
  wallet.hold();
  await button("Register the name").click();
  await button("Confirm in Adena").waitFor();
  await shot("4 Name waiting for the wallet");
  wallet.release();
  await card("Name").getByText("Registered", { exact: true }).waitFor();
  let after = await balance();
  const registration = wallet.signed.at(-1);
  summary.steps.push({
    step: "register nym-rootlatch001",
    ...registration,
    fee: gnot(registration.gasFee),
    deposit: gnot(before - after - BigInt(registration.gasFee)),
  });
  const call = wallet.requests.at(-1).messages[0];
  if (call.type !== "/vm.m_call" || call.value.func !== "Register" || call.value.send !== "") {
    throw new Error(`unexpected registration: ${JSON.stringify(call)}`);
  }

  // 3. The packages, each after those it imports.
  await row("qrc").getByRole("button", { name: "Publish", exact: true, disabled: false }).waitFor();
  await row("qrcsigner").getByText("After qrc", { exact: true }).waitFor();
  await row("qrcregistry").getByText("After qrc and qrcsigner", { exact: true }).waitFor();
  await row("qrcvault").getByText("After qrc, qrcsigner and qrcregistry", { exact: true }).waitFor();
  await row("qrcvault2").getByText("After qrc, qrcsigner and qrcregistry", { exact: true }).waitFor();
  await row("qrcadmin").getByText("After qrc, qrcsigner and qrcregistry", { exact: true }).waitFor();
  await shot("5 Ready to publish");

  for (const dir of order) {
    const publish = row(dir).getByRole("button", { name: "Publish", exact: true, disabled: false });
    await publish.waitFor();
    before = await balance();
    const started = Date.now();
    await publish.click();
    await row(dir).getByText("Waiting for approval").waitFor();
    const sent = wallet.requests.at(-1).messages[0];
    const pkgPath = sent.value.package.path;
    const parked = await meta(pkgPath);
    const afterSubmit = await balance();
    if (dir === order[0]) await shot("6 Waiting for approval");

    await row(dir).getByText("Live", { exact: true }).waitFor({ timeout: 120_000 });
    await row(dir).getByText("The source on the network is the one in this folder.").waitFor();
    const live = await meta(pkgPath);
    after = await balance();
    if (live.status !== "live" || live.creator !== publisher) throw new Error(`${pkgPath}: ${JSON.stringify(live)}`);

    // What the wallet sent is what is on disk, file for file.
    for (const file of sent.value.package.files) {
      const disk = await readFile(path.join(contracts, dir, file.name), "utf8");
      if (disk !== file.body) throw new Error(`${dir}/${file.name}: the page sent something else than what is on disk`);
    }
    summary.steps.push({
      step: `publish ${pkgPath}`,
      files: sent.value.package.files.length,
      bytes: sent.value.package.files.reduce((sum, file) => sum + Buffer.byteLength(file.body), 0),
      ...wallet.signed.at(-1),
      depositLimit: sent.value.max_deposit,
      fee: gnot(before - afterSubmit),
      deposit: gnot(afterSubmit - after),
      storage: (await text(chain.rpc, "vm/qstorage", pkgPath)).trim(),
      parkedInBlock: parked.height,
      secondsToLive: Math.round((Date.now() - started) / 100) / 10,
      approver: await approver.verdict(pkgPath),
    });
  }

  await page.getByRole("heading", { level: 2, name: "The contracts are live on Local chain" }).waitFor();
  await shot("7 Live");

  // The registry the page published takes a commit and a new key.
  const payer = chain.address("payer");
  const stranger = chain.address("stranger");
  const count = async () => (await text(chain.rpc, "vm/qeval", `${chain.registry}.Count()`)).trim();
  if ((await count()) !== "(0 int)\n(0 int)") throw new Error(`a fresh registry counts ${await count()}`);
  const entropy = sampleEntropy("publish rehearsal");
  const kit = await register(chain, payer, entropy);
  const key = deriveNewKey(entropy, payer).publicKey;
  const bound = await bind(chain, { sender: stranger, account: payer, kit, key });
  const record = await lookup(chain.rpc, chain.registry, payer);
  if ((await count()) !== "(1 int)\n(1 int)" || bound.usedCount !== 1 || record.usedCount !== 1) {
    throw new Error(`the published registry did not take a commit and a key: ${await count()}, ${JSON.stringify(record)}`);
  }
  summary.registry = { path: chain.registry, accountsAndThoseWithAKey: (await count()).replace("\n", ", "), keysSpentByTheSample: record.usedCount };

  // The vault the page published is the one built on that registry.
  const vault = chain.registry.replace(/\/qrcregistry\/v1$/, "/qrcvault/v1");
  const held = (await text(chain.rpc, "vm/qeval", `${vault}.Total()`)).trim();
  if (held !== "(0 int64)\n(0 int)") throw new Error(`a fresh vault holds ${held}`);
  const keysLeft = await text(chain.rpc, "vm/qrender", `${vault}:${payer}`);
  if (!keysLeft.includes("| One-time keys left | 63 |")) throw new Error(`the vault does not read the registry:\n${keysLeft}`);
  summary.vault = { path: vault, total: held.replace("\n", ", ") };

  // So is the second vault, the one with a waiting period.
  const vault2 = chain.registry.replace(/\/qrcregistry\/v1$/, "/qrcvault/v2");
  const held2 = (await text(chain.rpc, "vm/qeval", `${vault2}.Total()`)).trim();
  if (held2 !== "(0 int64)\n(0 int)") throw new Error(`a fresh second vault holds ${held2}`);
  const home2 = await text(chain.rpc, "vm/qrender", `${vault2}:`);
  if (!home2.includes("## What moves the coins")) throw new Error(`the second vault does not show its home page:\n${home2}`);
  summary.vault2 = { path: vault2, total: held2.replace("\n", ", ") };

  // The admin seat is held by the account that published it.
  const seat = chain.registry.replace(/\/qrcregistry\/v1$/, "/qrcadmin/v1");
  const seated = (await text(chain.rpc, "vm/qeval", `${seat}.Admin()`)).trim();
  if (!seated.includes(publisher)) throw new Error(`the admin seat is held by ${seated}, not by the publisher`);
  const seatPage = await text(chain.rpc, "vm/qrender", `${seat}:`);
  if (!seatPage.includes("| One-time keys left | none: the admin holds no commit")) {
    throw new Error(`the admin seat does not show its page:\n${seatPage}`);
  }
  summary.admin = { path: seat, admin: publisher };
  summary.balanceLeft = gnot(await balance());
  summary.totalSpent = gnot(100_000_000n - (await balance()));
} catch (error) {
  problems.push(String(error?.stack ?? error));
  if (current !== null) {
    await current.screenshot({ path: path.join(out, "failure.png"), fullPage: true }).catch(() => {});
    problems.push(`the page at that moment: ${path.join(out, "failure.png")}`);
  }
} finally {
  for (const step of cleanup) await step().catch((error) => problems.push(`cleanup: ${error.message}`));
}

await writeFile(path.join(out, "summary.json"), `${JSON.stringify(summary, null, 2)}\n`);
console.log(JSON.stringify(summary, null, 2));
if (problems.length > 0) {
  console.error(problems.join("\n"));
  process.exitCode = 1;
}
