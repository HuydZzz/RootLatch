// Robs the vault of /rob/ in Chrome, and once more in WebKit (Safari's engine)
// if Playwright has downloaded it. The page brings its own chain: practice/ in
// the repository, compiled to WebAssembly. Every trick of the thief is played
// and must get the contract's own refusal; then the owner stops the wallet key
// and moves the GNOT; then a second round, where nobody stops the thief.
//
// Also checked: the comparison with mainnet, against a stand-in that answers
// with the same files and then with one changed; a phone, which loads nothing
// before it is asked to; the copy packed with gzip, for servers that do not
// announce the Brotli one; and the way out when the chain cannot run, after a
// failed download and after a page the browser had to close. It needs no chain
// and no network.
//
//   npm run build:web          build the app, once
//   node rob.mjs [folder]      screenshots go to folder, ./shots/rob by default

import { readFileSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { launchChrome, launchWebkit, serveSite } from "./lib/site.mjs";

const here = import.meta.dirname;
const out = path.resolve(process.argv[2] ?? path.join(here, "shots", "rob"));
await mkdir(out, { recursive: true });

const site = await serveSite(path.join(here, "../web/out"), 3106);
const failures = [];
const check = (ok, message) => ok || failures.push(message);

/** The files of the contracts, as the practice chain is born with them. */
const { packages } = JSON.parse(readFileSync(new URL("../web/out/practice/sources.json", import.meta.url), "utf8"));
const files = new Map(
  packages.flatMap(({ path: pkg, files }) =>
    files.filter(({ name }) => name.endsWith(".gno")).map(({ name, body }) => [`${pkg}/${name}`, body]),
  ),
);

/** The release of gno the practice chain is made of. */
const { CHAIN } = await import("../web/src/features/rob/chain.ts");

/**
 * Stands in for a mainnet node: it names its release of gno, and answers for
 * the files of the contracts, each passed through change.
 */
async function standInForMainnet(context, change = (body) => body, release = CHAIN.gno) {
  const asked = [];
  await context.route("https://rpc.gno.land/status", (route) =>
    route.fulfill({ json: { result: { build_version: release } }, headers: { "access-control-allow-origin": "*" } }),
  );
  await context.route("https://rpc.gno.land/", async (route) => {
    const { id, params } = route.request().postDataJSON() ?? {};
    const file = Buffer.from(params?.data ?? "", "base64").toString("utf8");
    asked.push(file);
    const body = change(files.get(file) ?? "", file);
    await route.fulfill({
      contentType: "application/json",
      headers: { "access-control-allow-origin": "*" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: id ?? "",
        result: { response: { ResponseBase: { Error: null, Data: Buffer.from(body).toString("base64") } } },
      }),
    });
  });
  return asked;
}

async function open(browser, engine, options = {}) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce", ...options });
  const page = await context.newPage();
  page.on("pageerror", (error) => failures.push(`${engine}: page error: ${error.message}`));
  const main = page.getByRole("main");
  const title = (text) => main.getByRole("heading", { level: 1, name: text, exact: true }).waitFor({ timeout: 10_000 });
  const ready = () => page.locator('[data-phase="ready"]').waitFor({ timeout: 90_000 });
  const newest = main.locator("ol > li").first();
  /** Presses a button and waits for the block its move ends up in; returns what the page says came of it. */
  const play = async (name) => {
    const before = await main.locator("ol > li").count();
    await main.getByRole("button", { name }).filter({ visible: true }).first().click();
    await page.waitForFunction((count) => document.querySelectorAll("main ol > li").length !== count, before, { timeout: 15_000 });
    return (await newest.innerText()).replace(/\s+/g, " ");
  };
  const shot = (name) => page.screenshot({ path: path.join(out, `${engine}-${name}.png`) });
  return { context, page, main, title, ready, play, shot };
}

/** One whole evening: every trick, the owner's answer, then a round nobody stops. */
async function robIt(browser, engine) {
  const { context, page, main, title, ready, play, shot } = await open(browser, engine);
  const said = async (name, words) => {
    const line = await play(name);
    check(words.test(line), `${engine}: "${name}" got: ${line}`);
    return line;
  };
  const asked = await standInForMainnet(context);
  await page.goto(`${site.url}/rob/`);
  // With a mouse, the chain starts by itself.
  await ready();
  await title("Rob this vault.");
  await main.getByText("GNOT in the vault").waitFor();
  check(await main.getByRole("button", { name: "Replay the owner's signature" }).isDisabled(), `${engine}: nothing to replay yet`);
  await shot("1-start");

  // What the wallet key cannot do.
  await said("Forge the owner's signature", /Forged key qrcvault\.Withdraw Refused .*proof/i);
  await said("Register keys of your own", /Wallet key qrcregistry\.Register Refused .*already/i);
  await said("Ask for all 5 GNOT", /Wallet key qrcvault\.Request Accepted/);
  await title("The owner has two minutes.");
  await said("Cut the wait to one minute", /Wallet key qrcvault\.Deposit Accepted .*kept the 2 minutes/);
  await said("Take the 5 GNOT", /Wallet key qrcvault\.Release Refused/);
  const clock = await main.getByRole("timer").innerText();
  check(/^(2:00|1:[45]\d)$/.test(clock), `${engine}: the clock reads ${clock}`);
  await shot("2-asked");

  // The owner's turn.
  const stop = await said("Stop the wallet key", /One-time key \d+ qrcvault\.Stop Accepted/);
  await title("Stopped for good.");
  await main.getByText("63 of 64 one-time keys left").waitFor();
  // Each signature takes a free key at random: the copy is of the one just shown.
  const key = /One-time key (\d+)/.exec(stop)?.[1];
  await said("Replay the owner's signature", new RegExp(`Copy of key ${key} qrcvault\\.Withdraw Refused .*already used`));
  await said("Ask for them again", /Wallet key qrcvault\.Request Refused .*stopped/i);
  // None of the four tricks got the thief anything.
  check((await main.locator("[data-tried=failed]").count()) === 4, `${engine}: the page marks a trick as if it had worked`);
  await shot("3-stopped");
  await said("Move the 5 GNOT to safety", /One-time key \d+ qrcvault\.Withdraw Accepted Paid at once/);
  await title("You got nothing.");
  await main.getByText("62 of 64 one-time keys left").waitFor();
  check(/Owner's new wallet\s*5 GNOT/.test(await main.innerText()), `${engine}: the owner's new wallet does not hold the 5 GNOT`);
  await shot("4-saved");

  // A new owner, and nobody looks.
  await play("Rob it again");
  await title("Rob this vault.");
  await main.getByText("64 of 64 one-time keys left").waitFor();
  await play("Ask for all 5 GNOT");
  await play("Skip the wait");
  await title("The wait is over.");
  await said("Take the 5 GNOT", /Wallet key qrcvault\.Release Accepted/);
  await title("You got away with 5 GNOT.");
  check(/Your wallet\s*5 GNOT/.test(await main.innerText()), `${engine}: the thief's wallet does not hold the 5 GNOT`);
  await shot("5-stolen");

  // The same files as on mainnet, every one of them asked for.
  await main.getByText(`This page just compared all ${files.size} files with mainnet.`).waitFor({ timeout: 20_000 });
  check(asked.length === files.size && new Set(asked).size === files.size, `${engine}: the page asked mainnet for ${asked.length} files, not ${files.size}`);
  await main.getByText("Mainnet runs the same release.").waitFor({ timeout: 5_000 });

  if (engine === "chrome") {
    const href = (name) => main.getByRole("link", { name }).getAttribute("href");
    check((await href("Open a vault of your own")) === "/vault/", "Open a vault of your own leads elsewhere");
    check((await href("The vault on mainnet")) === "https://gno.land/r/nym-rootlatch001/qrcvault/v2", "The vault on mainnet leads elsewhere");
    check(/^https:\/\/x\.com\/intent\/post\?.*%2Frob%2F$/.test((await href("Share on X")) ?? ""), "Share on X does not carry the page's address");
    check(/\/tree\/main\/practice$/.test((await href("How the chain runs here")) ?? ""), "How the chain runs here leads elsewhere");
    for (const [width, height] of [[1280, 720], [1024, 768], [768, 1024], [390, 844], [320, 640]]) {
      await page.setViewportSize({ width, height });
      await page.waitForTimeout(200);
      const wide = await page.evaluate(() => document.documentElement.scrollWidth);
      check(wide === width, `the page is ${wide} px wide at ${width}, so it scrolls sideways`);
    }
  }
  await context.close();
}

/** Where a file or the release is not the same on mainnet, the page claims nothing. */
async function noticeAChange(browser) {
  const { context, page, main, ready } = await open(browser, "changed");
  const complaints = [];
  page.on("console", (message) => message.type() === "error" && complaints.push(message.text()));
  let first = "";
  const asked = await standInForMainnet(context, (body, file) => {
    first ||= file;
    return file === first ? `${body}\n` : body;
  }, "v0.0.0");
  await page.goto(`${site.url}/rob/`);
  await ready();
  for (let tries = 0; tries < 100 && asked.length < files.size; tries++) await page.waitForTimeout(100);
  await page.waitForTimeout(1500);
  check(asked.length === files.size, `the page asked for ${asked.length} files of ${files.size}`);
  check((await main.getByText(/This page just compared/).count()) === 0, "one file differs, and the page still says all are the same");
  check((await main.getByText("Mainnet runs the same release.").count()) === 0, "mainnet runs another release, and the page says it is the same");
  check(complaints.some((text) => text.includes("is not the same on mainnet")), "the page does not report the file that differs");
  await context.close();
}

/** A phone: nothing is loaded before the tap, and the bar at the thumb plays the round. */
async function onAPhone(browser) {
  const { context, page, main, title, ready, play, shot } = await open(browser, "phone", {
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
  });
  await standInForMainnet(context);
  const loaded = [];
  page.on("request", (request) => loaded.push(new URL(request.url()).pathname));
  await page.goto(`${site.url}/rob/`);
  const begin = main.getByRole("button", { name: "Start the robbery" });
  await begin.waitFor();
  await page.waitForTimeout(800);
  const early = loaded.filter((file) => file.startsWith("/practice/") || file.endsWith(".mp4"));
  check(early.length === 0, `the phone loads ${early} before it is asked to`);
  await shot("1-idle");
  await begin.tap();
  await ready();
  await play("Ask for all 5 GNOT");
  await title("The owner has two minutes.");
  await play("Take the 5 GNOT");
  await shot("2-asked");
  await play("Stop it");
  await title("Stopped for good.");
  await play("Move them to safety");
  await title("You got nothing.");
  await shot("3-saved");
  check(!loaded.some((file) => file.endsWith(".mp4")), "the phone loads the ring's video next to the chain");
  const wide = await page.evaluate(() => document.documentElement.scrollWidth);
  check(wide === 390, `the page is ${wide} px wide on a phone, so it scrolls sideways`);
  await context.close();
}

/** Servers that do not say how the chain is packed, downloads that fail, and pages the browser had to close. */
async function whenItCannotRun(browser) {
  const { context, page, main, title, ready, shot } = await open(browser, "failed");
  await standInForMainnet(context);
  const failed = () => main.getByRole("alert").getByText(/could not run the chain/).waitFor({ timeout: 30_000 });
  const again = () => main.getByRole("button", { name: "Try again" }).click();

  // The Brotli copy as a plain file: the page takes the one packed with gzip.
  const loaded = [];
  page.on("response", (response) => loaded.push(`${new URL(response.url()).pathname} ${response.status()}`));
  const brotli = readFileSync(path.join(here, "../web/out/practice/chain.wasm.br"));
  await context.route("**/practice/chain.wasm.br", (route) => route.fulfill({ contentType: "application/octet-stream", body: brotli }));
  await page.goto(`${site.url}/rob/`);
  await ready();
  check(loaded.includes("/practice/chain.wasm.gz 200"), "the copy packed with gzip was not used");

  // Neither arrives: the way to the real vault, and one more try.
  await context.unroute("**/practice/chain.wasm.br");
  await context.route("**/practice/chain.wasm.*", (route) => route.abort());
  await page.goto(`${site.url}/rob/`);
  await failed();
  const ways = await main.getByRole("alert").getByRole("link").evaluateAll((links) => links.map((link) => link.href));
  check(
    ways.join() === "https://gno.land/r/nym-rootlatch001/qrcvault/v2,https://www.youtube.com/watch?v=R5aPACh_fCM",
    `without a chain, the page leads to ${ways}`,
  );
  await shot("1-no-chain");
  await context.unroute("**/practice/chain.wasm.*");
  await again();
  await ready();
  await title("Rob this vault.");

  // Closed by the browser while the chain started: it does not start by itself again.
  await page.goto("about:blank");
  await page.addInitScript(() => {
    if (location.pathname === "/rob/" && !sessionStorage.getItem("told")) {
      sessionStorage.setItem("told", "1");
      sessionStorage.setItem("rootlatch.rob.starting", "1");
    }
  });
  loaded.length = 0;
  await page.goto(`${site.url}/rob/`);
  await failed();
  check(!loaded.some((line) => line.startsWith("/practice/")), "the chain starts again by itself after a crash");
  await again();
  await ready();

  // Leaving while it starts is not a crash.
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.locator('[data-phase="fetching"], [data-phase="starting"]').waitFor();
  await page.reload();
  await ready();
  await context.close();
}

try {
  const chrome = await launchChrome();
  try {
    await robIt(chrome, "chrome");
    await noticeAChange(chrome);
    await onAPhone(chrome);
    await whenItCannotRun(chrome);
  } finally {
    await chrome.close();
  }
  const webkit = await launchWebkit();
  if (webkit === null) console.log("WebKit is not on this machine: the vault was robbed in Chrome only");
  else {
    try {
      await robIt(webkit, "webkit");
    } finally {
      await webkit.close();
    }
  }
} finally {
  await site.close();
}

if (failures.length > 0) {
  console.error(failures.map((failure) => `✗ ${failure}`).join("\n"));
  process.exit(1);
}
console.log(`rob: all checks passed, screenshots in ${out}`);
