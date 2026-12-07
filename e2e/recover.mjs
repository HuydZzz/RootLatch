// Walks through Recover in Chrome against a chain on this machine, the way a
// person would, and saves a screenshot of every state the design shows.
//
//   npm run build:web            build the app for the local chain, once
//   node recover.mjs [folder]    screenshots go to folder, ./shots/recover by default
//
// The devchain command must be on PATH (go build -o <dir on PATH>/devchain ./cmd/devchain
// in go/), or named by DEVCHAIN.

import { mkdir } from "node:fs/promises";
import path from "node:path";
import { isWord, lookup, toWords } from "@rootlatch/sdk";
import { register, sampleEntropy, startDevchain } from "./lib/devchain.mjs";
import { launchChrome, serveSite } from "./lib/site.mjs";
import { installWallet } from "./lib/wallet.mjs";

const here = import.meta.dirname;
const out = path.resolve(process.argv[2] ?? path.join(here, "shots", "recover"));

const short = (address) => `${address.slice(0, 5)}…${address.slice(-3)}`;
const medium = (address) => `${address.slice(0, 8)}…${address.slice(-8)}`;

/** A slip of the keyboard that takes the word out of the word list: a letter left out, or one typed twice. */
function typo(word) {
  const candidates = [];
  for (let i = word.length - 2; i > 0; i--) candidates.push(word.slice(0, i) + word.slice(i + 1));
  candidates.push(word + word.at(-1));
  const found = candidates.find((candidate) => candidate.length >= 3 && !isWord(candidate));
  if (found === undefined) throw new Error(`no typo of ${word} falls outside the word list`);
  return found;
}

/** Pastes text into a field the way the browser does, without the clipboard. */
async function paste(field, text) {
  await field.focus();
  await field.evaluate((element, value) => {
    const data = new DataTransfer();
    data.setData("text/plain", value);
    element.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
  }, text);
}

async function main() {
  const chain = await startDevchain({ contracts: path.resolve(here, "../contracts") });
  const cleanup = [() => chain.stop()];
  const problems = [];
  let page = null;
  try {
    const site = await serveSite(path.resolve(here, "../web/out"));
    cleanup.unshift(() => site.close());
    const browser = await launchChrome();
    cleanup.unshift(() => browser.close());

    // The account to recover is test1, the sample account of the design. The
    // wallet that pays is another one, protected too.
    const owner = chain.address("owner");
    const payer = chain.address("payer");
    const stranger = chain.address("stranger");
    const ownerEntropy = sampleEntropy("owner");
    await register(chain, owner, ownerEntropy);
    await register(chain, payer, sampleEntropy("payer"));
    const words = toWords(ownerEntropy);
    const otherWords = toWords(sampleEntropy("someone else"));

    const context = await browser.newContext({ viewport: { width: 1440, height: 1024 }, deviceScaleFactor: 1 });
    page = await context.newPage();
    page.on("pageerror", (error) => problems.push(`page error: ${error.message}`));
    page.on("console", (message) => {
      if (message.type() === "error" && !/Failed to load resource/.test(message.text())) {
        problems.push(`console: ${message.text()}`);
      }
    });
    // The links of the sidebar fetch their pages ahead, and some pages are not
    // built yet: every miss is listed at the end.
    const missing = new Set();
    page.on("response", (response) => {
      if (response.status() < 400) return;
      const url = new URL(response.url());
      missing.add(`${response.status()} ${url.pathname}`);
    });
    cleanup.unshift(async () => {
      if (missing.size > 0) console.log(`not found while running: ${[...missing].join(", ")}`);
    });
    const wallet = await installWallet(page, chain, { account: payer });

    const shot = async (name) => {
      // The pointer rests where nothing reacts to it, as in the design frames.
      await page.mouse.move(1300, 900);
      await page.evaluate(() => document.fonts.ready);
      await page.waitForTimeout(400);
      const file = path.join(out, `${name}.png`);
      await mkdir(path.dirname(file), { recursive: true });
      await page.screenshot({ path: file, caret: "initial" });
      console.log(`saved ${name}`);
    };
    const heading = (text) => page.getByRole("heading", { level: 1, name: text }).waitFor();
    const continueButton = page.getByRole("button", { name: "Continue" });
    const word = (position) => page.getByRole("combobox", { name: `Word ${position}`, exact: true });
    const leaveFields = () => page.mouse.click(1300, 900);

    await page.goto(`${site.url}/recover/`);
    await heading("Recover: bind a new key");
    await page.locator("aside").getByText(medium(payer)).waitFor();

    // 1. The account
    const address = page.getByPlaceholder("g1…");
    await shot("1 Account/default");
    await address.fill(stranger);
    await page.getByText("This account is not protected.").waitFor();
    await leaveFields();
    await shot("1 Account/not found");
    await address.fill(owner);
    await page.getByText(/keys? left/).waitFor();
    await leaveFields();
    await shot("1 Account/found");
    await continueButton.click();

    // 2. The words
    await heading("Enter the 24 words");
    await shot("2 Words/empty");
    // Out of the way, or the list would light up the word under the pointer.
    await page.mouse.move(1300, 900);
    await word(1).pressSequentially("wa");
    await page.getByRole("listbox").waitFor();
    await shot("2 Words/typing");

    const misspelled = [...words];
    misspelled[11] = typo(words[11]);
    await paste(word(1), misspelled.join(" "));
    await leaveFields();
    await page.getByText("Not in the word list").waitFor();
    await shot("2 Words/word error");

    await paste(word(1), otherWords.join(" "));
    await leaveFields();
    await continueButton.click();
    await page.getByText("These words do not match this account.").waitFor();
    await shot("2 Words/form error");

    await paste(word(1), words.join(" "));
    await leaveFields();
    await shot("2 Words/filled");
    await continueButton.click();

    // 3. The new key
    await heading("Choose the new key");
    await shot("3 New key/default");
    await continueButton.click();

    // 4. Send: held in the wallet, then held on its way to the chain.
    await heading("Send");
    await page.getByText(/GNOT/).waitFor();
    await shot("4 Send/default");

    let releaseBroadcast;
    const broadcastHeld = new Promise((resolve) => {
      releaseBroadcast = resolve;
    });
    let broadcastSeen;
    const broadcastArrived = new Promise((resolve) => {
      broadcastSeen = resolve;
    });
    await page.route(
      (url) => url.origin === chain.rpc,
      async (route) => {
        if ((route.request().postData() ?? "").includes("broadcast_tx_commit")) {
          broadcastSeen();
          await broadcastHeld;
        }
        await route.continue();
      },
    );

    wallet.hold();
    await page.getByRole("button", { name: "Send" }).click();
    await page.getByText("Waiting for your wallet").waitFor();
    await shot("4 Send/waiting");
    wallet.release();
    await broadcastArrived;
    await page.getByText("Sending").waitFor();
    await shot("4 Send/sending");
    releaseBroadcast();

    // 5. Done
    await heading("New key bound");
    await shot("5 Done");

    const record = await lookup(chain.rpc, chain.registry, owner);
    if (record?.key?.type !== "ML-DSA-65" || record.usedCount !== 1) {
      problems.push(`the chain does not show the new key: ${JSON.stringify(record)}`);
    }
    console.log(`chain: ${short(owner)} has a ${record?.key?.type} key, ${record?.usedCount} one-time key used`);
  } catch (error) {
    problems.push(String(error?.stack ?? error));
    if (page !== null) {
      await mkdir(out, { recursive: true });
      await page.screenshot({ path: path.join(out, "failure.png") }).catch(() => {});
      problems.push(`the page at that moment: ${path.join(out, "failure.png")}`);
    }
  } finally {
    for (const step of cleanup) await step().catch((error) => problems.push(`cleanup: ${error.message}`));
  }
  if (problems.length > 0) {
    console.error(problems.join("\n"));
    process.exitCode = 1;
  }
}

await main();
