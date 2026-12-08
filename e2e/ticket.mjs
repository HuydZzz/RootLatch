// Walks through the stop ticket in Chrome against a chain on this machine.
// The owner deposits behind a waiting period of one hour, then makes two stop
// tickets with the 24 words, good for 90 days and for 30: files, signed on
// the page, that send nothing. Another wallet loads the first on the stop
// ticket page, once a file that is not a ticket, tickets whose nonce or proof
// was changed and a ticket for another network are turned down; the second,
// which ends sooner, does not take its place. Alerts go on and stay on after
// a reload, where the page needs a click before it can ring. A request the
// owner did not make, as a thief holding the wallet key would send, rings
// and shows on the page with a notification, and rings again after a reload
// as soon as someone clicks. The wallet of the page is disconnected
// meanwhile: connecting it sends nothing, and the ticket then stops the vault
// from that wallet, without the words. Loaded again, the ticket is turned
// down: the vault is stopped. Saves a screenshot of each state.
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

/** The tones of one ring: three double tones. */
const RING_TONES = 6;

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
  /** Makes a ticket good for days on the owner's page and saves it in out as file. shoot takes the screenshots. */
  const make = async (days, file, shoot) => {
    await page.goto(`${site.url}/vault/ticket/make/`);
    await heading(page, "Make a stop ticket");
    await page.locator("aside").getByText(medium(owner)).waitFor();
    await page.getByText(/keys? left/).waitFor();
    if (shoot) await own.shot("1 Make/account");
    await page.getByRole("button", { name: "Continue", exact: true }).click();
    await heading(page, "Enter the 24 words");
    await page.getByText("Once sent, the ticket stops this vault").waitFor();
    await paste(page.getByRole("combobox", { name: "Word 1", exact: true }), toWords(entropy).join(" "));
    await page.mouse.click(1300, 900);
    await page.getByRole("button", { name: "Continue", exact: true }).click();
    await heading(page, "Make the ticket");
    await page.getByLabel("Good for").selectOption(String(days));
    if (shoot) await own.shot("1 Make/period");
    const downloading = page.waitForEvent("download");
    await page.getByRole("button", { name: "Make the ticket", exact: true }).click();
    const download = await downloading;
    await heading(page, "Ticket made");
    await page.getByText(/good until the end of .+, UTC\./).waitFor();
    if (shoot) await own.shot("1 Make/done");
    const saved = path.join(out, file);
    await download.saveAs(saved);
    const made = JSON.parse(await readFile(saved, "utf8"));
    // The name says whose ticket it is and its last day, so that two tickets do not get mixed up.
    const lastDay = new Date(made.validUntil * 1000).toISOString().slice(0, 10);
    if (download.suggestedFilename() !== `rootlatch-stop-ticket-${owner}-until-${lastDay}.json`) {
      throw new Error(`the ticket is saved as ${download.suggestedFilename()}`);
    }
    return { made, saved };
  };

  const { made: ticket, saved: ticketPath } = await make(90, "ticket.json", true);
  const today = Math.floor(Date.now() / 1000 / DAY);
  const lastSecond = (day, days) => (day + days + 1) * DAY - 1;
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
    (ticket.validUntil !== lastSecond(today, 90) && ticket.validUntil !== lastSecond(today - 1, 90)) ||
    !Number.isInteger(ticket.leaf) ||
    ticket.leaf < 0 ||
    ticket.leaf >= 64 ||
    !/^[A-Za-z0-9+/]+=*$/.test(ticket.proofSHA256) ||
    !/^[A-Za-z0-9+/]+=*$/.test(ticket.proofKeccak256) ||
    !ticket.about.includes("It cannot move GNOT.")
  ) {
    throw new Error(`the ticket is not what it should be: ${JSON.stringify({ ...ticket, proofSHA256: "…", proofKeccak256: "…" })}`);
  }

  // A second ticket, good for 30 days, is signed with another one-time key.
  const { made: sooner, saved: soonerPath } = await make(30, "ticket-30-days.json", false);
  if (sooner.account !== owner || sooner.nonce !== 0 || sooner.leaf === ticket.leaf || sooner.validUntil >= ticket.validUntil) {
    throw new Error(`the second ticket is not what it should be: ${JSON.stringify({ leaf: sooner.leaf, validUntil: sooner.validUntil })}`);
  }
  if (own.wallet.requests.length !== 0) throw new Error("making a ticket sent a transaction");
  if ((await lookup(chain.rpc, chain.registry, owner)).usedCount !== 0) throw new Error("making a ticket spent a key");

  // 2. Another wallet loads the first. A file that is not a ticket, tickets
  // whose nonce or proof was changed and a ticket for another network are
  // turned down. Each refusal reads otherwise than the one before it, so that
  // each is seen anew.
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
    // And the tones it plays are counted here.
    window.__tones = 0;
    const createOscillator = AudioContext.prototype.createOscillator;
    AudioContext.prototype.createOscillator = function (...args) {
      window.__tones += 1;
      return createOscillator.apply(this, args);
    };
  });
  const tones = () => page.evaluate(() => window.__tones);
  await page.goto(`${site.url}/vault/ticket/`);
  await heading(page, "Stop ticket");
  await page.getByRole("region", { name: "Load a ticket" }).waitFor();
  await guard.shot("2 Load/empty");
  const input = page.locator('input[type="file"]');
  const upload = (name, text) => input.setInputFiles({ name, mimeType: "application/json", buffer: Buffer.from(text) });
  await upload("notes.json", JSON.stringify({ hello: "world" }));
  await page.getByText("This file is not a stop ticket.").waitFor();
  await upload("renumbered.json", JSON.stringify({ ...ticket, nonce: 1 }));
  await page.getByText("This file does not hold a valid stop for this account.").waitFor();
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
  // The ticket that ends sooner does not take the place of the one kept.
  await input.setInputFiles(soonerPath);
  await page.getByText(/^The ticket kept here for this account lasts longer, until the end of .+, UTC, so it stays\.$/).waitFor();
  await watching.getByText(`Signed with one-time key ${ticket.leaf}`, { exact: true }).waitFor();

  // 3. Alerts on: the browser is asked for notifications and shows one at
  // once, and the press lets the page ring, which it does once to be heard.
  const alerts = page.getByRole("region", { name: "Alerts" });
  await alerts.getByRole("button", { name: "Turn on", exact: true }).click();
  await alerts.getByText("On: when a withdrawal is asked for, this page rings and shows a notification.", { exact: false }).waitFor();
  await alerts.getByText("A test notification was just sent.", { exact: false }).waitFor();
  await page.waitForFunction((count) => window.__tones === count, RING_TONES);
  await guard.shot("3 Alerts/on");
  let notes = await page.evaluate(() => window.__notes);
  if (notes.length !== 1 || notes[0].title !== "Alerts are on") throw new Error(`the notifications shown: ${JSON.stringify(notes)}`);
  // After a reload, alerts stay on, but the page is silent until someone does
  // something on it, and the double of notifications forgets they were
  // allowed: the card says both, and a click anywhere lets the page ring.
  await page.reload();
  const silent = alerts.getByText("Click or tap anywhere on this page so that it can ring", { exact: false });
  await silent.waitFor();
  await alerts.getByText("Notifications are not allowed for this site yet, so none will show.").waitFor();
  await guard.shot("3 Alerts/after reload");
  await page.mouse.click(1300, 900);
  await silent.waitFor({ state: "hidden" });
  await alerts.getByRole("button", { name: "Allow notifications", exact: true }).click();
  await alerts.getByText("A test notification was just sent.", { exact: false }).waitFor();
  if ((await tones()) !== 0) throw new Error("the page rang after the reload with no withdrawal waiting");

  // 4. A request the owner did not make, sent with the wallet key as a thief
  // would: the page shows it, rings once, tells screen readers and shows a
  // notification.
  const asked = failure(await sendTx(chain, callRequest(owner, { pkgPath: VAULT, func: "Request", args: ["1000000", thief] })));
  if (asked !== null) throw new Error(`asking for a withdrawal: ${asked}`);
  const waiting = page.getByRole("region", { name: "Withdrawal waiting" });
  await waiting.waitFor({ timeout: 30_000 });
  await waiting.getByText("1 GNOT", { exact: true }).waitFor();
  await waiting.getByText("Did the owner not ask for it? Stop it now.").waitFor();
  await page.waitForFunction((count) => window.__tones === count, RING_TONES);
  await guard.shot("4 Alert/waiting");
  notes = await page.evaluate(() => window.__notes);
  if (notes.length !== 2 || notes[1].title !== "A withdrawal is waiting" || !notes[1].body.includes(`to ${short(thief)}`)) {
    throw new Error(`the notifications shown: ${JSON.stringify(notes)}`);
  }
  const said = await page.locator('.visually-hidden[role="alert"]').textContent();
  if (!said?.startsWith("A withdrawal is waiting: 1 GNOT") || !said.includes(`to ${short(thief)}`)) {
    throw new Error(`screen readers are told: ${said}`);
  }
  if (!(await page.title()).startsWith("Withdrawal waiting · ")) throw new Error(`the title is ${await page.title()}`);
  // A page reloaded while the withdrawal waits rings as soon as someone clicks on it.
  await page.reload();
  await waiting.waitFor();
  await silent.waitFor();
  if ((await tones()) !== 0) throw new Error("the page rang before anyone clicked on it");
  await page.mouse.click(1300, 900);
  await page.waitForFunction((count) => window.__tones === count, RING_TONES);
  await silent.waitFor({ state: "hidden" });

  // 5. The wallet of the page is disconnected meanwhile: the card asks to
  // connect it, which sends nothing, and only then offers the stop. Stopped
  // from that wallet with the ticket alone: turned down once in the wallet,
  // then sent again, as the same approval.
  guard.wallet.connected = false;
  await page.evaluate(() => window.__rootlatchWalletEmit("changedAccount", null));
  const connect = waiting.getByRole("button", { name: "Connect wallet", exact: true });
  await connect.waitFor();
  await guard.shot("5 Stop/connect");
  await connect.click();
  const stopButton = waiting.getByRole("button", { name: /^Stop the vault/ });
  await stopButton.waitFor();
  if (guard.wallet.requests.length !== 0) throw new Error("connecting the wallet sent a transaction");
  guard.wallet.reject = true;
  await stopButton.click();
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

  // 6. Back on the page: the vault is stopped, and the title no longer says a
  // withdrawal waits. The ticket, loaded again, is turned down.
  await page.getByRole("button", { name: "Done", exact: true }).click();
  await page.getByRole("region", { name: "Stopped" }).waitFor();
  if ((await page.title()).startsWith("Withdrawal waiting")) throw new Error(`the title is ${await page.title()}`);
  await guard.shot("6 Ticket/stopped");
  await page.reload();
  await page.getByRole("region", { name: "Stopped" }).waitFor();
  await input.setInputFiles(ticketPath);
  await page.getByRole("region", { name: "Load another ticket" }).getByText("The vault is stopped:", { exact: false }).waitFor();

  // 7. With the vault stopped, the owner has nothing to make a ticket for.
  page = own.page;
  await page.goto(`${site.url}/vault/ticket/make/`);
  await heading(page, "Make a stop ticket");
  await page.getByText(/keys? left/).waitFor();
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await page.getByText("This vault is stopped already, so a ticket would have nothing to stop.", { exact: false }).waitFor();
  await own.shot("7 Make/stopped");

  console.log(
    `chain: ${medium(owner)} made tickets good for 90 and 30 days with one-time keys ${ticket.leaf} and ${sooner.leaf}, ` +
      `${medium(payer)} kept the longer one, heard and saw a 1 GNOT request to ${medium(thief)}, ` +
      `connected and stopped it with the ticket, 1 key spent`,
  );
});
