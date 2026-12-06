// Walks through Look up in Chrome against a chain on this machine, and saves
// a screenshot of every state the design shows: before a search, an account
// that is not protected, and one that is.
//
//   npm run build:web            build the app for the local chain, once
//   node lookup.mjs [folder]     screenshots go to folder, ./shots/lookup by default
//
// The devchain command must be on PATH (go build -o <dir on PATH>/devchain ./cmd/devchain
// in go/), or named by DEVCHAIN.

import path from "node:path";
import { deriveNewKey } from "@rootlatch/sdk";
import { bind, register, sampleEntropy } from "./lib/devchain.mjs";
import { short, withSession } from "./lib/session.mjs";

const here = import.meta.dirname;
const out = path.resolve(process.argv[2] ?? path.join(here, "shots", "lookup"));

await withSession({ here, out }, async ({ chain, site, open }) => {
  // Two accounts are protected: test1, the sample account of the design, with
  // a new key bound and three keys spent, then another one. A third is not.
  const owner = chain.address("owner");
  const payer = chain.address("payer");
  const stranger = chain.address("stranger");
  const entropy = sampleEntropy("owner");
  const kit = await register(chain, owner, entropy);
  await bind(chain, { sender: payer, account: owner, kit, key: deriveNewKey(entropy, owner).publicKey, count: 3 });
  await register(chain, payer, sampleEntropy("payer"));

  // Nobody needs a wallet to look up: this one stays unconnected.
  const { page, shot } = await open({ account: stranger, connected: false });
  await page.addInitScript(() => {
    const copied = [];
    Object.defineProperty(window, "__copied", { value: copied });
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: async (text) => void copied.push(text) },
    });
  });
  const main = page.locator("main");
  const field = page.getByPlaceholder("g1…");
  const lookUp = main.getByRole("button", { name: "Look up", exact: true });
  const result = main.getByRole("region", { name: "Result" });
  const table = main.getByRole("table", { name: "Latest" });

  // Before a search: the accounts that registered last, newest first.
  await page.goto(`${site.url}/lookup/`);
  await page.getByRole("heading", { level: 1, name: "Look up an address" }).waitFor();
  await table.getByText(short(owner)).waitFor();
  const accounts = await table.getByRole("row").evaluateAll((rows) => rows.slice(1).map((row) => row.children[1]?.textContent));
  if (accounts.join() !== [short(payer), short(owner)].join()) throw new Error(`the latest accounts read ${accounts}`);
  await shot("before search");

  // An account that is not protected.
  await field.fill(stranger);
  await lookUp.click();
  await main.getByText("This account is not protected.").waitFor();
  await shot("not found");

  // A protected account, with its new key.
  await field.fill(owner);
  await lookUp.click();
  await result.getByText("New key bound").waitFor();
  await result.getByText(/^3 of 64 keys used · Registered /).waitFor();
  await shot("result");

  // The link to the result opens on it.
  await result.getByRole("button", { name: "Copy link", exact: true }).click();
  await result.getByRole("button", { name: "Copied", exact: true }).waitFor();
  const link = await page.evaluate(() => window.__copied.at(-1));
  if (link !== `${site.url}/lookup/?address=${owner}`) throw new Error(`copied ${link}`);
  if (page.url() !== link) throw new Error(`the address bar reads ${page.url()}, not ${link}`);

  // A row of the table looks its account up.
  await table.getByRole("button", { name: short(payer), exact: true }).click();
  await result.getByText(short(payer)).waitFor();
  await result.getByText("None yet").waitFor();

  await page.goto(link);
  await result.getByText(short(owner)).waitFor();
  if ((await field.inputValue()) !== owner) throw new Error("the link does not fill in the address");

  console.log(`chain: looked up ${short(owner)}, ${short(payer)} and ${short(stranger)}`);
});
