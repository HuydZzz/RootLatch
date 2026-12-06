// Walks through Protect in Chrome against a chain on this machine, the way a
// person would, and saves a screenshot of every state the design shows.
//
//   npm run build:web            build the app for the local chain, once
//   node protect.mjs [folder]    screenshots go to folder, ./shots/protect by default
//
// The devchain command must be on PATH (go build -o <dir on PATH>/devchain ./cmd/devchain
// in go/), or named by DEVCHAIN.

import path from "node:path";
import { leaves, lookup } from "@rootlatch/sdk";
import { holdRpc, medium, short, withSession } from "./lib/session.mjs";

const here = import.meta.dirname;
const out = path.resolve(process.argv[2] ?? path.join(here, "shots", "protect"));

await withSession({ here, out }, async ({ chain, site, open, problems }) => {
  // The account to protect is test1, the sample account of the design. It
  // pays for its own registration.
  const owner = chain.address("owner");
  const { page, wallet, shot } = await open({ account: owner });
  const heading = (text) => page.getByRole("heading", { level: 1, name: text }).waitFor();
  const button = (name) => page.getByRole("button", { name, exact: true });

  await page.goto(`${site.url}/protect/`);
  await heading("Your recovery words");
  await page.locator("aside").getByText(medium(owner)).waitFor();
  await page.getByRole("button", { name: "Show words", disabled: false }).waitFor();

  // 1. The words
  await shot("1 Words/hidden");
  await button("Show words").click();
  await page.getByRole("checkbox", { name: "I wrote down all 24 words" }).check();
  const words = await page
    .getByRole("list", { name: "Your recovery words" })
    .locator("li")
    .evaluateAll((items) => items.map((item) => item.lastElementChild?.textContent ?? ""));
  if (words.length !== 24 || words.some((word) => word === "")) throw new Error(`expected 24 words, read ${words}`);
  await shot("1 Words/shown");
  await button("Continue").click();

  // 2. Three of the words, asked back: one typed wrong first.
  await heading("Check your words");
  await shot("2 Check/default");
  const positions = (await page.locator("main form label").allTextContents()).map((label) => {
    const match = /^Word (\d+)$/.exec(label.trim());
    if (match === null) throw new Error(`unexpected label ${label}`);
    return Number(match[1]);
  });
  if (positions.length !== 3) throw new Error(`expected 3 words asked, found ${positions}`);
  const field = (position) => page.getByLabel(`Word ${position}`, { exact: true });
  const [first, second, third] = positions;
  const right = (position) => words[position - 1];
  const wrong = words.find((word) => word !== right(second));
  await field(first).fill(right(first));
  await field(second).fill(wrong);
  await field(third).fill(right(third));
  await button("Check").click();
  await page.getByText(`This is not word ${second}.`).waitFor();
  await shot("2 Check/error");

  // 3. Register: the gas price is held back, to see the keys being prepared.
  const price = await holdRpc(page, chain, (body) => body.includes("auth/gasprice"));
  await field(second).fill(right(second));
  await button("Check").click();
  await heading("Register");
  await price.arrived;
  await page.getByText("Preparing your keys").waitFor();
  await shot("3 Register/loading");
  await price.release();
  await page.getByText("Recovery keys").waitFor();
  await page.getByText(/GNOT/).waitFor();
  await shot("3 Register/default");

  // Held in the wallet, then on its way to the chain.
  wallet.hold();
  const broadcast = await holdRpc(page, chain, (body) => body.includes("broadcast_tx_commit"));
  await button("Register").click();
  await page.getByText("Waiting for your wallet").waitFor();
  await shot("3 Register/waiting");
  wallet.release();
  await broadcast.arrived;
  await page.getByText("Sending").waitFor();
  await shot("3 Register/sending");
  await broadcast.release();

  // 4. Done: the sidebar no longer offers Protect.
  await heading("This account is protected");
  await page.locator("aside").getByRole("link", { name: "Protect my account" }).waitFor({ state: "detached" });
  await shot("4 Done");

  const record = await lookup(chain.rpc, chain.registry, owner);
  if (record === null || record.generation !== 0 || record.usedCount !== 0) {
    problems.push(`the chain does not show the new commit: ${JSON.stringify(record)}`);
  } else {
    console.log(`chain: ${short(owner)} is protected with ${leaves(record.height)} one-time keys`);
  }
});
