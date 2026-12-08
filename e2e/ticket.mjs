// Walks through the stop ticket in Chrome against a chain on this machine.
// The owner deposits behind a waiting period of one hour, then makes a stop
// ticket with the 24 words: a file, signed on the page, that sends nothing.
// Another wallet loads it on the stop ticket page, once a file that is not a
// ticket, a ticket for another network and one whose proof was changed are
// turned down, and turns alerts on. A request the owner did not make, as a
// thief holding the wallet key would send, shows on the page with a
// notification, and the ticket stops it from that wallet, without the words.
// Saves a screenshot of each state.
//
//   npm run build:web            build the app for the local chain, once
//   node ticket.mjs [folder]     screenshots go to folder, ./shots/ticket by default
//
// The devchain command must be on PATH (go build -o <dir on PATH>/devchain
// ./cmd/devchain in go/), or named by DEVCHAIN.

import { readFile } from "node:fs/promises";
import path from "node:path";
import { evaluate, lookup, readString, toWords } from "@rootlatch/sdk";
import { callRequest, failure, register, sampleEntropy, sendTx } from "./lib/devchain.mjs";
import { medium, paste, short, withSession } from "./lib/session.mjs";

const here = import.meta.dirname;
const out = path.resolve(process.argv[2] ?? path.join(here, "shots", "ticket"));

const NAMESPACE = "gno.land/r/g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5";
const VAULT = `${NAMESPACE}/qrcvault/v2`;

/** The waiting period the owner deposits with, in seconds. */
const DELAY = 60 * 60;
const DAY = 24 * 60 * 60;

/** The base64 text with one letter changed: still base64, of the same length. */
const changed = (text, at) => `${text.slice(0, at)}${text[at] === "A" ? "B" : "A"}${text.slice(at + 1)}`;

await withSession({ here, out }, async ({ chain, site, open }) => {
  if (chain.registry.replace(/\/qrcregistry\/v1$/, "/qrcvault/v2") !== VAULT) {
    throw new Error(`the vault of this chain is not ${VAULT}`);
  }
  /** What the vault keeps for account, as its Lookup writes it, or null. */
  const holding = async (account) => {
    const [result] = await evaluate(chain.rpc, VAULT, `Lookup("${account}")`);
    const text = readString(result ?? "");
    return text === "null" ? null : JSON.parse(text);
  };
  const heading = (page, text) => page.getByRole("heading", { level: 1, name: text }).waitFor();

  const owner = chain.address("owner");
  const payer = chain.address("payer");
  const thief = chain.address("stranger");
  const entropy = sampleEntropy("owner");
  await register(chain, owner, entropy);

  // The owner deposits 5 GNOT behind a waiting period of one hour, from
  // somewhere other than the browser.
  const put = callRequest(owner, { pkgPath: VAULT, func: "Deposit", args: [String(DELAY)] });
  put.messages[0].value.send = "5000000ugnot";
  const notPut = failure(await sendTx(chain, put));
  if (notPut !== null) throw new Error(`depositing: ${notPut}`);

  // 1. The owner makes a ticket: the account, the 24 words, how long it is good for.
  const own = await open({ account: owner });
  let page = own.page;
  await page.goto(`${site.url}/vault/ticket/make/`);
  await heading(page, "Make a stop ticket");
  await page.locator("aside").getByText(medium(owner)).waitFor();
  await page.getByText(/keys? left/).waitFor();
  await own.shot("1 Make/account");
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await heading(page, "Enter the 24 words");
  await page.getByText("Once sent, the ticket stops this vault").waitFor();
  await paste(page.getByRole("combobox", { name: "Word 1", exact: true }), toWords(entropy).join(" "));
  await page.mouse.click(1300, 900);
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await heading(page, "Make the ticket");
  await page.getByLabel("Good for").selectOption("90");
  await own.shot("1 Make/period");
  const downloading = page.waitForEvent("download");
  await page.getByRole("button", { name: "Make the ticket", exact: true }).click();
  const download = await downloading;
  await heading(page, "Ticket made");
  await own.shot("1 Make/done");
  if (download.suggestedFilename() !== `rootlatch-stop-ticket-${owner}.json`) {
    throw new Error(`the ticket is saved as ${download.suggestedFilename()}`);
  }
  const ticketPath = path.join(out, "ticket.json");
  await download.saveAs(ticketPath);
  const file = await readFile(ticketPath, "utf8");
  const ticket = JSON.parse(file);
  const today = Math.floor(Date.now() / 1000 / DAY);
  const lastSecond = (day) => (day + 90 + 1) * DAY - 1;
  if (
    ticket.kind !== "rootlatch-stop-ticket" ||
    ticket.version !== 1 ||
    ticket.chainId !== chain.chainId ||
    ticket.registry !== chain.registry ||
    ticket.vault !== VAULT ||
    ticket.account !== owner ||
    ticket.generation !== 0 ||
    ticket.nonce !== 0 ||
    // The run may cross midnight, UTC, between the click and this line.
    (ticket.validUntil !== lastSecond(today) && ticket.validUntil !== lastSecond(today - 1)) ||
    !Number.isInteger(ticket.leaf) ||
    ticket.leaf < 0 ||
    ticket.leaf >= 64 ||
    !/^[A-Za-z0-9+/]+=*$/.test(ticket.proofSHA256) ||
    !/^[A-Za-z0-9+/]+=*$/.test(ticket.proofKeccak256) ||
    !ticket.about.includes("It cannot move GNOT.")
  ) {
    throw new Error(`the ticket is not what it should be: ${JSON.stringify({ ...ticket, proofSHA256: "…", proofKeccak256: "…" })}`);
  }
  if (own.wallet.requests.length !== 0) throw new Error("making a ticket sent a transaction");
  if ((await lookup(chain.rpc, chain.registry, owner)).usedCount !== 0) throw new Error("making a ticket spent a key");

  // 2. Another wallet loads it. A file that is not a ticket, a ticket for
  // another network and a ticket whose proof was changed are turned down.
  const guard = await open({ account: payer });
  page = guard.page;
  await page.context().addInitScript(() => {
    // Notifications of the system, as the page shows them, are written down here.
    window.__notes = [];
    window.Notification = class {
      static permission = "default";
      static async requestPermission() {
        this.permission = "granted";
        return "granted";
      }
      constructor(title, options) {
        window.__notes.push({ title, body: options?.body ?? "" });
      }
      close() {}
    };
  });
  await page.goto(`${site.url}/vault/ticket/`);
  await heading(page, "Stop ticket");
  await page.getByRole("region", { name: "Load a ticket" }).waitFor();
  await guard.shot("2 Load/empty");
  const input = page.locator('input[type="file"]');
  const upload = (name, text) => input.setInputFiles({ name, mimeType: "application/json", buffer: Buffer.from(text) });
  await upload("notes.json", JSON.stringify({ hello: "world" }));
  await page.getByText("This file is not a stop ticket.").waitFor();
  await upload("elsewhere.json", JSON.stringify({ ...ticket, chainId: "onyx-1" }));
  await page.getByText(/^This stop ticket is for another network or another vault/).waitFor();
  await upload("changed.json", JSON.stringify({ ...ticket, proofSHA256: changed(ticket.proofSHA256, 1000) }));
  await page.getByText("This file does not hold a valid stop for this account.").waitFor();
  await guard.shot("2 Load/refused");
  await input.setInputFiles(ticketPath);
  const watching = page.getByRole("region", { name: "Watching" });
  await watching.waitFor();
  await watching.getByText("No withdrawal is waiting.", { exact: false }).waitFor();
  await watching.getByText("5.00 GNOT", { exact: true }).waitFor();
  await guard.shot("2 Load/watching");

  // 3. Alerts on: the browser is asked for notifications.
  const alerts = page.getByRole("region", { name: "Alerts" });
  await alerts.getByRole("button", { name: "Turn on", exact: true }).click();
  await alerts.getByText("On: when a withdrawal is asked for, this page rings and shows a notification.", { exact: false }).waitFor();
  await guard.shot("3 Alerts/on");

  // 4. A request the owner did not make, sent with the wallet key as a thief
  // would: the page shows it and a notification says so.
  const asked = failure(await sendTx(chain, callRequest(owner, { pkgPath: VAULT, func: "Request", args: ["1000000", thief] })));
  if (asked !== null) throw new Error(`asking for a withdrawal: ${asked}`);
  const waiting = page.getByRole("region", { name: "Withdrawal waiting" });
  await waiting.waitFor({ timeout: 30_000 });
  await waiting.getByText("1 GNOT", { exact: true }).waitFor();
  await waiting.getByText("Did the owner not ask for it? Stop it now.").waitFor();
  await guard.shot("4 Alert/waiting");
  const notes = await page.evaluate(() => window.__notes);
  if (notes.length !== 1 || notes[0].title !== "A withdrawal is waiting" || !notes[0].body.includes(`to ${short(thief)}`)) {
    throw new Error(`the notifications shown: ${JSON.stringify(notes)}`);
  }
  if (!(await page.title()).startsWith("Withdrawal waiting · ")) throw new Error(`the title is ${await page.title()}`);

  // 5. Stopped from that wallet with the ticket alone: turned down once in
  // the wallet, then sent again, as the same approval.
  guard.wallet.reject = true;
  await waiting.getByRole("button", { name: "Stop the vault", exact: true }).click();
  await page.getByText("The wallet rejected the transaction.").waitFor();
  guard.wallet.reject = false;
  await page.getByRole("button", { name: "Try again", exact: true }).click();
  await page.getByText("The withdrawal of 1 GNOT is called off and the vault is stopped.", { exact: false }).waitFor();
  await guard.shot("5 Stop/done");
  const [turnedDown, stop] = guard.wallet.requests.map((sent) => sent.messages[0].value);
  const ticketArgs = [owner, "0", String(ticket.validUntil), String(ticket.leaf), ticket.proofSHA256, ticket.proofKeccak256];
  if (stop === undefined || stop.func !== "Stop" || stop.pkg_path !== VAULT || stop.caller !== payer || JSON.stringify(stop.args) !== JSON.stringify(ticketArgs)) {
    throw new Error(`the stop was not sent as it should be: ${JSON.stringify(stop?.args.slice(0, 4))}`);
  }
  if (turnedDown === undefined || JSON.stringify(turnedDown.args) !== JSON.stringify(stop.args)) {
    throw new Error("the retry did not send the ticket again");
  }
  const held = await holding(owner);
  if (!held.stopped || held.nonce !== 1 || held.pendingTo !== undefined || held.balance !== 5_000_000) {
    throw new Error(`the vault holds ${JSON.stringify(held)}`);
  }
  if ((await lookup(chain.rpc, chain.registry, owner)).usedCount !== 1) throw new Error("the stop did not spend one key");

  // 6. Back on the page: the vault is stopped, and the title no longer says a withdrawal waits.
  await page.getByRole("button", { name: "Done", exact: true }).click();
  await page.getByRole("region", { name: "Stopped" }).waitFor();
  if ((await page.title()).startsWith("Withdrawal waiting")) throw new Error(`the title is ${await page.title()}`);
  await guard.shot("6 Ticket/stopped");
  await page.reload();
  await page.getByRole("region", { name: "Stopped" }).waitFor();

  // 7. With the vault stopped, the owner has nothing to make a ticket for.
  page = own.page;
  await page.goto(`${site.url}/vault/ticket/make/`);
  await heading(page, "Make a stop ticket");
  await page.getByText(/keys? left/).waitFor();
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await page.getByText("This vault is stopped already, so a ticket would have nothing to stop.", { exact: false }).waitFor();
  await own.shot("7 Make/stopped");

  console.log(
    `chain: ${medium(owner)} made a ticket good for 90 days with one-time key ${ticket.leaf}, ` +
      `${medium(payer)} loaded it, saw a 1 GNOT request to ${medium(thief)} and stopped it with the ticket, 1 key spent`,
  );
});
