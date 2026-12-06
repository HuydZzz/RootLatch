// Walks through My account in Chrome against a chain on this machine, and
// saves a screenshot of every state the design shows: not connected, not
// protected, protected with and without a new key, details open, few keys
// left.
//
//   npm run build:web            build the app for the local chain, once
//   node account.mjs [folder]    screenshots go to folder, ./shots/account by default
//
// The devchain command must be on PATH (go build -o <dir on PATH>/devchain ./cmd/devchain
// in go/), or named by DEVCHAIN.

import path from "node:path";
import { bytesToHex, deriveNewKey, leaves } from "@rootlatch/sdk";
import { bind, register, sampleEntropy } from "./lib/devchain.mjs";
import { medium, withSession } from "./lib/session.mjs";

const here = import.meta.dirname;
const out = path.resolve(process.argv[2] ?? path.join(here, "shots", "account"));

await withSession({ here, out }, async ({ chain, site, open }) => {
  // test1, the sample account of the design, starts with no commit, in a
  // wallet that has not connected to the page yet. Another account pays for
  // the keys it spends later.
  const owner = chain.address("owner");
  const payer = chain.address("payer");
  const { page, shot } = await open({ account: owner, connected: false });
  // What the page copies stays in the page, away from the clipboard of this machine.
  await page.addInitScript(() => {
    const copied = [];
    Object.defineProperty(window, "__copied", { value: copied });
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: async (text) => void copied.push(text) },
    });
  });
  const main = page.locator("main");
  const aside = page.locator("aside");
  const protectLink = aside.getByRole("link", { name: "Protect my account", exact: true });

  // A. Not connected
  await page.goto(`${site.url}/account/`);
  await page.getByRole("heading", { level: 1, name: "My account" }).waitFor();
  await main.getByText("Connect a wallet to see your account.").waitFor();
  await shot("A/not connected");

  // B. Not protected, once connected from the page.
  await main.getByRole("button", { name: "Connect wallet", exact: true }).click();
  await main.getByText("This account is not protected yet.").waitFor();
  await aside.getByText(medium(owner)).waitFor();
  await protectLink.waitFor();
  await shot("B/not protected");

  // C. Protected, with no new key yet.
  const entropy = sampleEntropy("owner");
  const kit = await register(chain, owner, entropy);
  await page.reload();
  await main.getByText("None yet").waitFor();
  await main.getByText("0 of 64 used").waitFor();
  if ((await protectLink.count()) !== 0) throw new Error("the sidebar still offers to protect the account");
  await shot("C/no new key");

  // A new key bound, with three keys spent as in the design.
  const key = deriveNewKey(entropy, owner).publicKey;
  let started = Date.now();
  let record = await bind(chain, { sender: payer, account: owner, kit, key, count: 3 });
  console.log(`3 binds took ${Date.now() - started} ms`);
  await page.reload();
  await main.getByText("New key bound").waitFor();
  await main.getByText("3 of 64 used").waitFor();
  await shot("C/new key bound");

  // The details, and a root copied whole.
  await main.getByRole("button", { name: "Details", exact: true }).click();
  await main.getByText("Keccak-256 root").waitFor();
  // The panel opens over 240 ms.
  await page.waitForTimeout(300);
  await shot("C/details open");
  await main.getByRole("button", { name: "Copy SHA-256 root", exact: true }).click();
  await main.getByRole("button", { name: "SHA-256 root copied", exact: true }).waitFor();
  const copied = await page.evaluate(() => window.__copied.at(-1));
  if (copied !== bytesToHex(record.rootSHA256)) throw new Error(`copied ${copied}, not the SHA-256 root`);

  // Few keys left: 58 of 64 spent.
  started = Date.now();
  record = await bind(chain, { sender: payer, account: owner, kit, key, count: 55 });
  console.log(`55 binds took ${Date.now() - started} ms`);
  await page.reload();
  await main.getByText("Only 6 keys left.").waitFor();
  await shot("C/few keys left");

  console.log(`chain: ${medium(owner)} has spent ${record.usedCount} of ${leaves(record.height)} keys`);
});
