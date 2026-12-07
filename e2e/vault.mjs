// Walks through the vault in Chrome against a chain on this machine, the way
// a person would. The account deposits behind a waiting period of 2 minutes,
// asks for a withdrawal and calls it off, asks again and is paid once the
// waiting period is over, then deposits more and lengthens the period. Then a
// request it did not make, as a thief holding its wallet key would send, is
// stopped from another wallet with the 24 words, which then take the rest out
// at once. Last, what is left in the first vault comes out with the words
// too. Saves a screenshot of each state.
//
//   npm run build:web            build the app for the local chain, once
//   node vault.mjs [folder]      screenshots go to folder, ./shots/vault by default
//
// The devchain command must be on PATH (go build -o <dir on PATH>/devchain ./cmd/devchain
// in go/), or named by DEVCHAIN. The run waits out the waiting period: about
// four minutes in all.

import path from "node:path";
import { evaluate, lookup, readString, toWords } from "@rootlatch/sdk";
import { callRequest, failure, register, sampleEntropy, sendTx } from "./lib/devchain.mjs";
import { medium, paste, short, withSession } from "./lib/session.mjs";

const here = import.meta.dirname;
const out = path.resolve(process.argv[2] ?? path.join(here, "shots", "vault"));

// The vaults of the local chain, and the own address of the second as
// chain.PackageAddress gives it.
const NAMESPACE = "gno.land/r/g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5";
const VAULT = `${NAMESPACE}/qrcvault/v2`;
const FIRST = `${NAMESPACE}/qrcvault/v1`;
const VAULT_ADDRESS = "g19zxxtqqtxxj5aldgt2r4gtygnv2g2ry9rkv33m";

/** The waiting period the run deposits with, in seconds. */
const DELAY = 120;

await withSession({ here, out }, async ({ chain, site, open }) => {
  if (chain.registry.replace(/\/qrcregistry\/v1$/, "/qrcvault/v2") !== VAULT) {
    throw new Error(`the vault of this chain is not ${VAULT}`);
  }
  const ask = async (pkgPath, expression) => (await evaluate(chain.rpc, pkgPath, expression)).join(" ");
  /** What the vault keeps for account, as its Lookup writes it, or null. */
  const holding = async (account) => {
    const [result] = await evaluate(chain.rpc, VAULT, `Lookup("${account}")`);
    const text = readString(result ?? "");
    return text === "null" ? null : JSON.parse(text);
  };

  // test1, the sample account of the design, is protected, from somewhere
  // other than the browser: the app does not know the commit is its owner's.
  const owner = chain.address("owner");
  const payer = chain.address("payer");
  const thief = chain.address("stranger");
  const entropy = sampleEntropy("owner");
  await register(chain, owner, entropy);

  // 1. The vault of the connected account, empty.
  const own = await open({ account: owner });
  let page = own.page;
  const heading = (text) => page.getByRole("heading", { level: 1, name: text }).waitFor();
  const region = (name) => page.getByRole("region", { name, exact: true });
  await page.goto(`${site.url}/vault/`);
  await heading("Vault");
  await page.locator("aside").getByText(medium(owner)).waitFor();
  await page.getByText("Nothing deposited yet.").waitFor();
  await page.getByText("show with your 24 words that this account").waitFor();
  await own.shot("1 Vault/empty");

  // 2. Before the first deposit from this browser, the words show the commit
  // is the owner's. Words that did not make it are a warning.
  await page.getByRole("button", { name: "Check my 24 words", exact: true }).click();
  const firstWord = page.getByRole("combobox", { name: "Word 1", exact: true });
  await paste(firstWord, toWords(sampleEntropy("payer")).join(" "));
  await page.mouse.click(1300, 900);
  await page.getByRole("button", { name: "Check", exact: true }).click();
  await page.getByText("someone else made this commit with your wallet key").waitFor();
  await own.shot("2 Check/not yours");
  await paste(firstWord, toWords(entropy).join(" "));
  await page.mouse.click(1300, 900);
  await page.getByRole("button", { name: "Check", exact: true }).click();
  await page.getByLabel("Waiting period").waitFor();
  await own.shot("2 Check/done");

  // 3. A deposit of 5 GNOT, sent with the coins, behind a waiting period of 2 minutes.
  const deposit = region("Deposit");
  await deposit.getByLabel("Amount in GNOT").fill("5");
  await deposit.getByLabel("Waiting period").selectOption(String(DELAY));
  await own.shot("3 Deposit/filled");
  await deposit.getByRole("button", { name: "Deposit", exact: true }).click();
  await deposit.getByText("Done", { exact: true }).waitFor();
  await page.getByText("5.00 GNOT", { exact: true }).waitFor();
  await page.getByText("Waiting period: 2 minutes.").waitFor();
  await own.shot("3 Deposit/done");
  const deposited = own.wallet.requests.at(-1).messages[0].value;
  if (deposited.func !== "Deposit" || deposited.send !== "5000000ugnot" || deposited.caller !== owner || deposited.args[0] !== String(DELAY)) {
    throw new Error(`the deposit was not sent as it should be: ${JSON.stringify(deposited)}`);
  }
  let held = await holding(owner);
  if (held?.balance !== 5_000_000 || held.delay !== DELAY) throw new Error(`the vault holds ${JSON.stringify(held)}`);

  /** Asks for a withdrawal of amount GNOT to the address to, from the account's own wallet. */
  const request = async (amount, to) => {
    const form = region("Request a withdrawal");
    await form.getByLabel("Amount in GNOT").fill(amount);
    await form.getByLabel("Send to").fill(to);
    await form.getByRole("button", { name: "Request", exact: true }).click();
    await region("Withdrawal waiting").waitFor();
    const sent = own.wallet.requests.at(-1).messages[0].value;
    if (sent.func !== "Request" || sent.args[1] !== to || sent.caller !== owner) {
      throw new Error(`the request was not sent as it should be: ${JSON.stringify(sent)}`);
    }
  };

  // 4. A withdrawal of 2 GNOT asked for with the wallet key: it waits.
  await request("2", payer);
  const waiting = region("Withdrawal waiting");
  await waiting.getByText("2 GNOT", { exact: true }).waitFor();
  await waiting.getByText("Did you not ask for it? Stop it with your 24 words before then.").waitFor();
  await own.shot("4 Request/waiting");
  held = await holding(owner);
  if (held.pendingAmount !== 2_000_000 || held.pendingTo !== payer) throw new Error(`the vault holds ${JSON.stringify(held)}`);

  // 5. Called off with the wallet key.
  await waiting.getByRole("button", { name: "Cancel", exact: true }).click();
  await waiting.waitFor({ state: "detached" });
  if (own.wallet.requests.at(-1).messages[0].value.func !== "Cancel") throw new Error("the cancel was not sent");
  held = await holding(owner);
  if (held.pendingTo !== undefined) throw new Error(`a withdrawal still waits: ${JSON.stringify(held)}`);
  await own.shot("5 Cancel/done");

  // 6. Asked again, and paid once the waiting period is over. A chain that
  // makes blocks only for transactions dates the first one after a quiet
  // spell back to the last: its first release may come too early.
  await request("2", payer);
  const release = waiting.getByRole("button", { name: "Release", exact: true });
  await release.waitFor({ timeout: (DELAY + 30) * 1000 });
  await own.shot("6 Release/due");
  await release.click();
  const early = waiting.getByText("The waiting period is not over on the network yet. Try again in a few seconds.");
  await Promise.race([waiting.waitFor({ state: "detached", timeout: 60_000 }), early.waitFor({ timeout: 60_000 })]);
  if (await early.isVisible().catch(() => false)) {
    await own.shot("6 Release/early");
    await waiting.getByRole("button", { name: "Try again", exact: true }).click();
    await release.click();
  }
  await waiting.waitFor({ state: "detached", timeout: 60_000 });
  await page.getByText("3.00 GNOT", { exact: true }).waitFor();
  await own.shot("6 Release/paid");
  held = await holding(owner);
  if (held.balance !== 3_000_000 || held.pendingTo !== undefined) throw new Error(`the vault holds ${JSON.stringify(held)}`);

  // 7. A later deposit keeps the waiting period or lengthens it, never
  // shortens it: the page offers the period as it is and longer ones only,
  // and warns while it is under an hour.
  const more = region("Deposit");
  const periods = await more.getByLabel("Waiting period").locator("option").allTextContents();
  if (periods.at(-1) !== "2 minutes, as now" || periods.some((label) => label.includes("try it out"))) {
    throw new Error(`a later deposit offers ${JSON.stringify(periods)}`);
  }
  await more.getByText("Under an hour, a withdrawal your wallet key asks for can be paid before you look.").waitFor();
  await more.getByLabel("Amount in GNOT").fill("1");
  await more.getByLabel("Waiting period").selectOption(String(60 * 60));
  await more.getByText("From this deposit on, withdrawals your wallet key asks for wait 1 hour.").waitFor();
  await own.shot("7 Lengthen/filled");
  await more.getByRole("button", { name: "Deposit", exact: true }).click();
  await more.getByText("Done", { exact: true }).waitFor();
  await page.getByText("Waiting period: 1 hour.").waitFor();
  await own.shot("7 Lengthen/done");
  const lengthened = own.wallet.requests.at(-1).messages[0].value;
  if (lengthened.func !== "Deposit" || lengthened.send !== "1000000ugnot" || lengthened.args[0] !== String(60 * 60)) {
    throw new Error(`the second deposit was not sent as it should be: ${JSON.stringify(lengthened)}`);
  }
  held = await holding(owner);
  if (held.balance !== 4_000_000 || held.delay !== 60 * 60) throw new Error(`the vault holds ${JSON.stringify(held)}`);

  // 8. A request the owner did not make, as a thief with the wallet key would send.
  await request("1", thief);
  await own.shot("8 Thief/waiting");

  // 9. Stopped from another wallet, with the 24 words alone: turned down once
  // in the wallet, then sent again.
  const other = await open({ account: payer });
  page = other.page;
  await page.goto(`${site.url}/vault/stop/`);
  await heading("Stop a withdrawal");
  await page.getByText("This account is not protected.").waitFor();
  await page.getByPlaceholder("g1…").fill(owner);
  await page.getByText(/keys? left/).waitFor();
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await heading("Enter the 24 words");
  await page.getByText(`Waiting: 1 GNOT to ${short(thief)}`).waitFor();
  await other.shot("9 Stop/words");
  await paste(page.getByRole("combobox", { name: "Word 1", exact: true }), toWords(entropy).join(" "));
  await page.mouse.click(1300, 900);
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await heading("Send");
  await page.getByText("A stop is for good.").waitFor();
  await other.shot("9 Stop/send");
  other.wallet.reject = true;
  await page.getByRole("button", { name: "Stop", exact: true }).click();
  await page.getByText("The wallet rejected the transaction.").waitFor();
  other.wallet.reject = false;
  await page.getByRole("button", { name: "Try again", exact: true }).click();
  await heading("Stopped");
  await page.getByText("The withdrawal is called off and the vault is stopped.").waitFor();
  await other.shot("9 Stop/done");
  const [turnedDown, stop] = other.wallet.requests.map((sent) => sent.messages[0].value);
  if (turnedDown === undefined || stop === undefined || JSON.stringify(turnedDown.args) !== JSON.stringify(stop.args)) {
    throw new Error("the retry did not send the same approval again");
  }
  if (stop.func !== "Stop" || stop.args[0] !== owner || stop.args[1] !== "0" || stop.caller !== payer) {
    throw new Error(`the stop was not sent as it should be: ${JSON.stringify(stop.args.slice(0, 4))}`);
  }
  held = await holding(owner);
  if (!held.stopped || held.nonce !== 1 || held.pendingTo !== undefined || held.balance !== 4_000_000) {
    throw new Error(`the vault holds ${JSON.stringify(held)}`);
  }
  if ((await lookup(chain.rpc, chain.registry, owner)).usedCount !== 1) throw new Error("the stop did not spend one key");

  // 10. The vault of the account, stopped: nothing more to ask for or to put in.
  page = own.page;
  await page.reload();
  await heading("Vault");
  await page.getByText("Stopped: only your 24 words can take GNOT out.").waitFor();
  if ((await region("Request a withdrawal").count()) !== 0 || (await region("Deposit").count()) !== 0) {
    throw new Error("a stopped vault still offers a request or a deposit");
  }
  await own.shot("10 Vault/stopped");

  // 11. The rest taken out at once with the words, from the other wallet.
  // Send to starts empty: the connected wallet is no safer a place than another.
  page = other.page;
  await page.goto(`${site.url}/vault/withdraw/`);
  await heading("Withdraw with your 24 words");
  await page.getByPlaceholder("g1…").fill(owner);
  await page.getByText(/keys? left/).waitFor();
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await heading("Choose the amount");
  await page.getByText("The vault holds 4 GNOT for this account.").waitFor();
  if ((await page.getByLabel("Send to").inputValue()) !== "") throw new Error("Send to is filled in");
  await page.getByLabel("Amount in GNOT").fill("4");
  await page.getByLabel("Send to").fill(owner);
  await page.getByText("This is the protected account itself.").waitFor();
  await other.shot("11 Withdraw/to itself");
  await page.getByLabel("Send to").fill(VAULT_ADDRESS.toUpperCase());
  await page.getByText("This is a vault's or the registry's own address. GNOT sent there could never come out.").waitFor();
  if (await page.getByRole("button", { name: "Continue", exact: true }).isEnabled()) {
    throw new Error("Continue is offered with the vault's own address");
  }
  await page.getByLabel("Send to").fill(payer);
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await heading("Enter the 24 words");
  await paste(page.getByRole("combobox", { name: "Word 1", exact: true }), toWords(entropy).join(" "));
  await page.mouse.click(1300, 900);
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await heading("Send");
  // A stopped account's key asks for nothing, so taking part of it out needs no warning.
  if (await page.getByText("Your wallet key can still ask for what stays in the vault.").isVisible()) {
    throw new Error("a stopped vault warns that the wallet key can still ask");
  }
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await heading("Withdrawn");
  await page.getByText(`4 GNOT sent to ${short(payer)}.`).waitFor();
  await other.shot("11 Withdraw/done");
  const withdrawal = other.wallet.requests.at(-1).messages[0].value;
  const [account, amount, sentTo, nonce] = withdrawal.args;
  if (withdrawal.func !== "Withdraw" || withdrawal.pkg_path !== VAULT || account !== owner || amount !== "4000000" || sentTo !== payer || nonce !== "1") {
    throw new Error(`the withdrawal was not sent as it should be: ${JSON.stringify(withdrawal.args.slice(0, 6))}`);
  }
  held = await holding(owner);
  if (held.balance !== 0 || held.nonce !== 2) throw new Error(`the vault holds ${JSON.stringify(held)}`);

  // 12. What is left in the first vault, put there before the second came,
  // comes out with the words too.
  const put = callRequest(owner, { pkgPath: FIRST, func: "Deposit", args: [] });
  put.messages[0].value.send = "1000000ugnot";
  const refused = failure(await sendTx(chain, put));
  if (refused !== null) throw new Error(`depositing in the first vault: ${refused}`);
  page = own.page;
  await page.reload();
  await heading("Vault");
  await page.getByRole("link", { name: "First vault: 1.00 GNOT" }).click();
  await heading("First vault");
  await page.getByText("1.00 GNOT", { exact: true }).waitFor();
  await own.shot("12 First vault/held");
  await page.getByRole("link", { name: "Withdraw", exact: true }).click();
  await heading("Withdraw from the first vault");
  await page.getByText(/keys? left/).waitFor();
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await heading("Choose the amount");
  await page.getByText("The vault holds 1 GNOT for this account.").waitFor();
  await page.getByLabel("Amount in GNOT").fill("1");
  await page.getByLabel("Send to").fill(payer);
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await heading("Enter the 24 words");
  await paste(page.getByRole("combobox", { name: "Word 1", exact: true }), toWords(entropy).join(" "));
  await page.mouse.click(1300, 900);
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await heading("Send");
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await heading("Withdrawn");
  await page.getByText(`1 GNOT sent to ${short(payer)}.`).waitFor();
  await own.shot("12 First vault/withdrawn");
  const firstOut = own.wallet.requests.at(-1).messages[0].value;
  if (firstOut.func !== "Withdraw" || firstOut.pkg_path !== FIRST || firstOut.args[3] !== "0") {
    throw new Error(`the withdrawal from the first vault was not sent as it should be: ${JSON.stringify(firstOut.args.slice(0, 6))}`);
  }
  if ((await ask(FIRST, `Balance("${owner}")`)) !== "(0 int64)" || (await ask(FIRST, `Nonce("${owner}")`)) !== "(1 int)") {
    throw new Error("the first vault does not show the withdrawal");
  }
  if ((await lookup(chain.rpc, chain.registry, owner)).usedCount !== 3) throw new Error("three approvals did not spend three keys");

  console.log(
    `chain: ${medium(owner)} deposited 5 GNOT behind 2 minutes, was paid 2 GNOT to ${medium(payer)} after the wait, ` +
      `deposited 1 GNOT more behind 1 hour, stopped a 1 GNOT request to ${medium(thief)} with its words, ` +
      `took 4 GNOT out at once and 1 GNOT from the first vault, 3 keys spent`,
  );
});
