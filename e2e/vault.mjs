// Walks through the vault in Chrome against a chain on this machine, the way
// a person would: a deposit from the account, then a withdrawal approved with
// its 24 words and sent from another wallet. Saves a screenshot of each state.
//
//   npm run build:web            build the app for the local chain, once
//   node vault.mjs [folder]      screenshots go to folder, ./shots/vault by default
//
// The devchain command must be on PATH (go build -o <dir on PATH>/devchain ./cmd/devchain
// in go/), or named by DEVCHAIN.

import path from "node:path";
import { evaluate, lookup, toWords } from "@rootlatch/sdk";
import { register, sampleEntropy } from "./lib/devchain.mjs";
import { medium, paste, short, withSession } from "./lib/session.mjs";

const here = import.meta.dirname;
const out = path.resolve(process.argv[2] ?? path.join(here, "shots", "vault"));

// The vault of the local chain, and its own address as chain.PackageAddress
// gives it.
const VAULT = "gno.land/r/g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5/qrcvault/v1";
const VAULT_ADDRESS = "g1c7wjdt9p4m5cs6gsevwcyys3ugsfteut2dkvdw";

await withSession({ here, out }, async ({ chain, site, open }) => {
  const vault = chain.registry.replace(/\/qrcregistry\/v1$/, "/qrcvault/v1");
  if (vault !== VAULT) throw new Error(`the vault of this chain is ${vault}, not ${VAULT}`);
  const ask = async (expression) => (await evaluate(chain.rpc, vault, expression)).join(" ");

  // test1, the sample account of the design, is protected. It deposits from
  // its own wallet; the GNOT is then taken out from another wallet, with the
  // 24 words alone.
  const owner = chain.address("owner");
  const payer = chain.address("payer");
  const entropy = sampleEntropy("owner");
  await register(chain, owner, entropy);

  // 1. The vault of the connected account, empty.
  const own = await open({ account: owner });
  let page = own.page;
  const heading = (text) => page.getByRole("heading", { level: 1, name: text }).waitFor();
  await page.goto(`${site.url}/vault/`);
  await heading("Vault");
  await page.locator("aside").getByText(medium(owner)).waitFor();
  await page.getByText("0 withdrawals so far").waitFor();
  await own.shot("1 Vault/empty");

  // 2. A deposit of 5 GNOT, sent with the coins.
  const amount = page.getByLabel("Amount in GNOT");
  await amount.fill("5,5");
  await page.getByText("Write an amount in GNOT, such as 2.5.").waitFor();
  await own.shot("2 Deposit/invalid");
  await amount.fill("5");
  await page.getByRole("button", { name: "Deposit", exact: true }).click();
  await page.getByText("Done", { exact: true }).waitFor();
  await page.getByText("5.00 GNOT", { exact: true }).waitFor();
  await own.shot("2 Deposit/done");
  const deposit = own.wallet.requests.at(-1).messages[0].value;
  if (deposit.func !== "Deposit" || deposit.send !== "5000000ugnot" || deposit.caller !== owner) {
    throw new Error(`the deposit was not sent as it should be: ${JSON.stringify(deposit)}`);
  }
  if ((await ask(`Balance("${owner}")`)) !== "(5000000 int64)") throw new Error("the vault does not hold the deposit");

  // 3. The withdrawal, from another wallet: the account is typed in.
  const other = await open({ account: payer });
  page = other.page;
  await page.goto(`${site.url}/vault/withdraw/`);
  await heading("Withdraw from the vault");
  await page.getByText("This account is not protected.").waitFor();
  await page.getByPlaceholder("g1…").fill(owner);
  await page.getByText(/keys? left/).waitFor();
  await other.shot("3 Account/found");
  await page.getByRole("button", { name: "Continue", exact: true }).click();

  // 4. The amount, and where to: the paying wallet, filled in.
  await heading("Choose the amount");
  await page.getByText("The vault holds 5 GNOT for this account.").waitFor();
  const to = await page.getByLabel("Send to").inputValue();
  if (to !== payer) throw new Error(`Send to holds ${to}, not the connected wallet`);
  await page.getByLabel("Amount in GNOT").fill("6");
  await page.getByText("The vault holds 5 GNOT for this account.").waitFor();
  await other.shot("4 Amount/too much");
  await page.getByLabel("Amount in GNOT").fill("2");
  // GNOT sent to the vault's own address, however written, could never come out.
  await page.getByLabel("Send to").fill(VAULT_ADDRESS.toUpperCase());
  await page.getByText("This is the vault's or the registry's own address. GNOT sent there could never come out.").waitFor();
  if (await page.getByRole("button", { name: "Continue", exact: true }).isEnabled()) {
    throw new Error("Continue is offered with the vault's own address");
  }
  await other.shot("4 Amount/vault address");
  await page.getByLabel("Send to").fill(payer);
  await other.shot("4 Amount/filled");
  await page.getByRole("button", { name: "Continue", exact: true }).click();

  // 5. The words
  await heading("Enter the 24 words");
  await paste(page.getByRole("combobox", { name: "Word 1", exact: true }), toWords(entropy).join(" "));
  await page.mouse.click(1300, 900);
  await page.getByRole("button", { name: "Continue", exact: true }).click();

  // 6. Send: turned down once in the wallet, then sent again.
  await heading("Send");
  await page.getByText(/GNOT/).first().waitFor();
  await other.shot("6 Send/default");
  other.wallet.reject = true;
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await page.getByText("The wallet rejected the transaction.").waitFor();
  await other.shot("6 Send/rejected");
  other.wallet.reject = false;
  await page.getByRole("button", { name: "Try again", exact: true }).click();

  // 7. Done
  await heading("Withdrawn");
  await page.getByText(`2 GNOT sent to ${short(payer)}.`).waitFor();
  await other.shot("7 Done");

  // Both requests carried the very same approval, and one key was spent.
  const [first, second] = other.wallet.requests.map((request) => request.messages[0].value);
  if (first === undefined || second === undefined || JSON.stringify(first.args) !== JSON.stringify(second.args)) {
    throw new Error("the retry did not send the same approval again");
  }
  const [account, withdrawn, sentTo, nonce] = second.args;
  if (second.func !== "Withdraw" || account !== owner || withdrawn !== "2000000" || sentTo !== payer || nonce !== "0" || second.caller !== payer) {
    throw new Error(`the withdrawal was not sent as it should be: ${JSON.stringify(second.args.slice(0, 6))}`);
  }
  const record = await lookup(chain.rpc, chain.registry, owner);
  if (record.usedCount !== 1) throw new Error(`${record.usedCount} one-time keys were spent, not 1`);
  if ((await ask(`Balance("${owner}")`)) !== "(3000000 int64)" || (await ask(`Nonce("${owner}")`)) !== "(1 int)") {
    throw new Error("the vault does not show the withdrawal");
  }

  // 8. The vault of the account, after.
  page = own.page;
  await page.reload();
  await heading("Vault");
  await page.getByText("1 withdrawal so far").waitFor();
  await page.getByText("3.00 GNOT", { exact: true }).waitFor();
  await own.shot("8 Vault/after");

  console.log(`chain: the vault holds 3 GNOT for ${medium(owner)} after a 2 GNOT withdrawal to ${medium(payer)}, 1 key spent`);
});
