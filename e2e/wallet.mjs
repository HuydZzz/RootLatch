// Shows the wallet's own moments in Chrome against a chain on this machine,
// and saves a screenshot of each: no Adena in the browser, Adena on another
// network, and a transaction the person turns down.
//
//   npm run build:web            build the app for the local chain, once
//   node wallet.mjs [folder]     screenshots go to folder, ./shots/wallet by default
//
// The devchain command must be on PATH (go build -o <dir on PATH>/devchain ./cmd/devchain
// in go/), or named by DEVCHAIN.

import path from "node:path";
import { lookup, toWords } from "@rootlatch/sdk";
import { register, sampleEntropy } from "./lib/devchain.mjs";
import { medium, paste, withSession } from "./lib/session.mjs";

const here = import.meta.dirname;
const out = path.resolve(process.argv[2] ?? path.join(here, "shots", "wallet"));

await withSession({ here, out }, async ({ chain, site, open }) => {
  // test1, the sample account of the design, is protected.
  const owner = chain.address("owner");
  const entropy = sampleEntropy("owner");
  await register(chain, owner, entropy);

  // 1. No Adena in this browser: connecting says where to get it.
  {
    const { page, shot } = await open({ account: owner, absent: true });
    const main = page.locator("main");
    await page.goto(`${site.url}/account/`);
    await main.getByText("Connect a wallet to see your account.").waitFor();
    await main.getByRole("button", { name: "Connect wallet", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Adena is needed" });
    await dialog.waitFor();
    const href = await dialog.getByRole("link", { name: /Install Adena/ }).getAttribute("href");
    if (href !== "https://www.adena.app/") throw new Error(`Install Adena leads to ${href}`);
    // The dialog rises over 260 ms.
    await page.waitForTimeout(300);
    await shot("Adena is needed");
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "detached" });
    await page.context().close();
  }

  // 2. Adena on another network: connecting asks to switch, and the switch goes through.
  {
    const { page, shot } = await open({ account: owner, connected: false, chainId: "other-1" });
    const main = page.locator("main");
    const aside = page.locator("aside");
    await page.goto(`${site.url}/account/`);
    await main.getByRole("button", { name: "Connect wallet", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Wrong network" });
    await dialog.waitFor();
    await aside.getByText("Wrong network").waitFor();
    await page.waitForTimeout(300);
    await shot("Wrong network");
    await dialog.getByRole("button", { name: /^Switch to / }).click();
    await dialog.waitFor({ state: "detached" });
    await aside.getByText("Wrong network").waitFor({ state: "detached" });
    await aside.getByText(medium(owner)).waitFor();
    await page.context().close();
  }

  // 3. A transaction turned down in the wallet, then tried again.
  {
    const { page, wallet, shot } = await open({ account: owner, reject: true });
    const heading = (text) => page.getByRole("heading", { level: 1, name: text }).waitFor();
    const continueButton = page.getByRole("button", { name: "Continue", exact: true });
    await page.goto(`${site.url}/renew/`);
    await page.getByText(/keys left/).waitFor();
    await continueButton.click();
    await heading("Enter the 24 words");
    await paste(page.getByRole("combobox", { name: "Word 1", exact: true }), toWords(entropy).join(" "));
    await page.mouse.click(1300, 900);
    await continueButton.click();
    await page.getByText(/GNOT/).waitFor();
    await page.getByRole("button", { name: "Renew", exact: true }).click();
    await page.getByText("The wallet rejected the transaction.").waitFor();
    await shot("Failed");

    wallet.reject = false;
    await page.getByRole("button", { name: "Try again", exact: true }).click();
    await heading("Keys renewed");
    const record = await lookup(chain.rpc, chain.registry, owner);
    if (record.generation !== 1) throw new Error(`the account is at generation ${record.generation} after trying again`);
  }

  console.log("wallet: no Adena, wrong network and a turned-down transaction all shown");
});
