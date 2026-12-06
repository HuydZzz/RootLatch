// Reads the live registry on the Onyx testnet through the app, in Chrome,
// without a wallet and without signing anything: the home page, the latest
// registrations, and the look-up of one account.
//
//   npm run build                     in ../web, with the default Onyx settings
//   node onyx.mjs [site url] [g1…]    no site url (or ""): the build in ../web/out, served here
//
// It fails when the app cannot read the node from the browser (an answer that
// is not 200, a blocked request, an error on the page).

import path from "node:path";
import { launchChrome, serveSite } from "./lib/site.mjs";

const here = import.meta.dirname;
const [target, account = "g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5"] = process.argv.slice(2);
const RPC_HOST = "rpc.onyx.testnets.gno.land";

const site = target ? { url: target.replace(/\/$/, ""), close: async () => {} } : await serveSite(path.join(here, "..", "web", "out"), 3101);
const browser = await launchChrome();
const problems = [];
// Files of the site the server does not have, listed at the end with their
// address (the console only says "Failed to load resource").
const missing = new Set();
let rpcAnswers = 0;
try {
  const page = await browser.newPage();
  page.on("console", (message) => {
    if (message.type() === "error" && !/Failed to load resource/.test(message.text())) problems.push(`console: ${message.text()}`);
  });
  page.on("pageerror", (error) => problems.push(`page: ${error.message}`));
  page.on("requestfailed", (request) => {
    const failure = request.failure()?.errorText;
    // Going to the next page cancels what the last one was still fetching.
    if (failure === "net::ERR_ABORTED" && new URL(request.url()).host !== RPC_HOST) return;
    problems.push(`request failed: ${request.url()} (${failure})`);
  });
  page.on("response", (response) => {
    const url = new URL(response.url());
    if (url.host !== RPC_HOST) {
      if (response.status() >= 400) missing.add(`${response.status()} ${url.pathname}`);
      return;
    }
    rpcAnswers++;
    if (response.status() !== 200) problems.push(`node answered ${response.status()}`);
  });

  await page.goto(`${site.url}/`);
  await page.getByRole("heading", { level: 1 }).first().waitFor();
  console.log(`home page: ${(await page.getByRole("heading", { level: 1 }).first().innerText()).replace(/\s+/g, " ")}`);

  await page.goto(`${site.url}/lookup/`);
  await page.getByRole("heading", { level: 1, name: "Look up an address" }).waitFor();
  const main = page.locator("main");
  const table = main.getByRole("table", { name: "Latest" });
  await table.getByText("Loading").waitFor({ state: "detached", timeout: 30_000 });
  if (await table.getByText("The registry could not be read.").isVisible()) throw new Error("the app could not read the registry");
  const rows = await table.getByRole("row").count();
  const emptyNote = await table.getByText("No account is protected yet.").isVisible();
  console.log(`latest registrations: ${emptyNote ? "none yet (the registry is empty)" : `${rows - 1} rows`}`);

  await page.getByPlaceholder("g1…").fill(account);
  await main.getByRole("button", { name: "Look up", exact: true }).click();
  const notProtected = main.getByText("This account is not protected.");
  const result = main.getByRole("region", { name: "Result" });
  await notProtected.or(result).first().waitFor({ timeout: 30_000 });
  console.log(`look-up of ${account}: ${(await notProtected.isVisible()) ? "not protected" : (await result.innerText()).replace(/\s+/g, " ").slice(0, 160)}`);
  console.log(`answers from the Onyx node: ${rpcAnswers}`);
} finally {
  await browser.close();
  await site.close();
}

if (missing.size > 0) console.log(`not found while running: ${[...missing].join(", ")}`);
if (problems.length > 0) {
  for (const problem of problems) console.log(`PROBLEM ${problem}`);
  process.exitCode = 1;
} else {
  console.log("no error on the page, no blocked request");
}
