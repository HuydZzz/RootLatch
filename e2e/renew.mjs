// Walks through Renew keys in Chrome against a chain on this machine, the way
// a person would, and saves a screenshot of every state the design shows.
//
//   npm run build:web            build the app for the local chain, once
//   node renew.mjs [folder]      screenshots go to folder, ./shots/renew by default
//
// The devchain command must be on PATH (go build -o <dir on PATH>/devchain ./cmd/devchain
// in go/), or named by DEVCHAIN.

import path from "node:path";
import { Kit, deriveNewKey, kitMatches, lookup, toWords } from "@rootlatch/sdk";
import { bind, register, sampleEntropy } from "./lib/devchain.mjs";
import { medium, paste, withSession } from "./lib/session.mjs";

const here = import.meta.dirname;
const out = path.resolve(process.argv[2] ?? path.join(here, "shots", "renew"));

await withSession({ here, out }, async ({ chain, site, open }) => {
  // test1, the sample account of the design, is protected and has spent 58
  // of its 64 keys. It renews them from its own wallet.
  const owner = chain.address("owner");
  const payer = chain.address("payer");
  const entropy = sampleEntropy("owner");
  const kit = await register(chain, owner, entropy);
  await bind(chain, { sender: payer, account: owner, kit, key: deriveNewKey(entropy, owner).publicKey, count: 58 });

  const { page, shot } = await open({ account: owner });
  const heading = (text) => page.getByRole("heading", { level: 1, name: text }).waitFor();
  const continueButton = page.getByRole("button", { name: "Continue", exact: true });
  const word = (position) => page.getByRole("combobox", { name: `Word ${position}`, exact: true });
  const leaveFields = () => page.mouse.click(1300, 900);

  await page.goto(`${site.url}/renew/`);
  await heading("Renew keys");
  await page.locator("aside").getByText(medium(owner)).waitFor();

  // 1. The account, filled in from the wallet.
  await page.getByText("6 keys left").waitFor();
  const filled = await page.getByPlaceholder("g1…").inputValue();
  if (filled !== owner) throw new Error(`the account field holds ${filled}, not the connected account`);
  await shot("1 Account/prefilled");
  await continueButton.click();

  // 2. The words
  await heading("Enter the 24 words");
  await paste(word(1), toWords(entropy).join(" "));
  await leaveFields();
  await shot("2 Words/filled");
  await continueButton.click();

  // 3. Renew
  await heading("Renew keys");
  await page.getByText(/GNOT/).waitFor();
  await shot("3 Renew/default");
  await page.getByRole("button", { name: "Renew", exact: true }).click();

  // 4. Done
  await heading("Keys renewed");
  await page.getByText("64 new keys are ready. Your words stay the same.").waitFor();
  await shot("4 Done");

  // The chain holds 64 fresh keys, from the same words, and My account says so.
  const record = await lookup(chain.rpc, chain.registry, owner);
  const next = Kit.derive(entropy, { chainID: chain.chainId, registry: chain.registry, account: owner, generation: 1 }, 6);
  if (record.generation !== 1 || record.usedCount !== 0 || !kitMatches(next, chain.registryOf, record)) {
    throw new Error(`the chain does not hold the renewed keys: generation ${record.generation}, ${record.usedCount} used`);
  }
  await page.locator("aside").getByRole("link", { name: "My account", exact: true }).click();
  await page.getByText("Renewed 1 time").waitFor();
  await page.getByText("0 of 64 used").waitFor();

  console.log(`chain: ${medium(owner)} renewed to generation ${record.generation}, 0 of 64 keys used`);
});
