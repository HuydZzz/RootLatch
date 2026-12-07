import { mkdir } from "node:fs/promises";
import path from "node:path";
import { startDevchain } from "./devchain.mjs";
import { launchChrome, serveSite } from "./site.mjs";
import { installWallet } from "./wallet.mjs";

/** "g1jg8…qf5", as the app shortens an address in sentences and summaries. */
export const short = (address) => `${address.slice(0, 5)}…${address.slice(-3)}`;

/** "g1jg8mtu…dhfvsqf5", as the wallet card and My account show it. */
export const medium = (address) => `${address.slice(0, 8)}…${address.slice(-8)}`;

/** Pastes text into a field the way the browser does, without the clipboard. */
export async function paste(field, text) {
  await field.focus();
  await field.evaluate((element, value) => {
    const data = new DataTransfer();
    data.setData("text/plain", value);
    element.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
  }, text);
}

/**
 * Holds the requests to the chain's RPC that match, until the returned
 * function is called: the page can be looked at while it waits for them.
 * Resolves `arrived` once the first one is made.
 */
export async function holdRpc(page, chain, matches) {
  let release;
  const held = new Promise((resolve) => {
    release = resolve;
  });
  let seen;
  const arrived = new Promise((resolve) => {
    seen = resolve;
  });
  const handler = async (route) => {
    if (matches(route.request().postData() ?? "")) {
      seen();
      await held;
    }
    await route.continue();
  };
  await page.route((url) => url.origin === chain.rpc, handler);
  return {
    arrived,
    async release() {
      release();
      await page.unroute((url) => url.origin === chain.rpc, handler);
    },
  };
}

/**
 * Starts a chain on this machine, serves the built site and opens Chrome,
 * hands them to body, and closes everything afterwards. Errors of the page,
 * of its console and of body are listed at the end and fail the run; on an
 * exception the page is saved as failure.png in out.
 */
export async function withSession({ here, out }, body) {
  const chain = await startDevchain({ contracts: path.resolve(here, "../contracts") });
  const cleanup = [() => chain.stop()];
  const problems = [];
  // The links of the sidebar fetch their pages ahead, and some pages may not
  // be built yet: every miss is listed at the end.
  const missing = new Set();
  let current = null;
  try {
    const site = await serveSite(path.resolve(here, "../web/out"));
    cleanup.unshift(() => site.close());
    const browser = await launchChrome();
    cleanup.unshift(() => browser.close());

    /**
     * A fresh page, 1440 by 1024 like the design frames, with the wallet double
     * in it. SCALE=2 in the environment takes the screenshots at twice the
     * pixels, as the landing page shows the app.
     */
    const open = async (walletOptions) => {
      const scale = Number(process.env.SCALE ?? "1");
      const context = await browser.newContext({ viewport: { width: 1440, height: 1024 }, deviceScaleFactor: scale });
      const page = await context.newPage();
      current = page;
      page.on("pageerror", (error) => problems.push(`page error: ${error.message}`));
      page.on("console", (message) => {
        if (message.type() === "error" && !/Failed to load resource/.test(message.text())) {
          problems.push(`console: ${message.text()}`);
        }
      });
      page.on("response", (response) => {
        if (response.status() >= 400) missing.add(`${response.status()} ${new URL(response.url()).pathname}`);
      });
      const wallet = await installWallet(page, chain, walletOptions);
      const shot = async (name) => {
        // The pointer rests where nothing reacts to it, as in the design frames.
        await page.mouse.move(1300, 900);
        await page.evaluate(() => document.fonts.ready);
        await page.waitForTimeout(400);
        const file = path.join(out, `${name}.png`);
        await mkdir(path.dirname(file), { recursive: true });
        await page.screenshot({ path: file, caret: "initial" });
        console.log(`saved ${name}`);
      };
      return { page, wallet, shot };
    };

    await body({ chain, site, open, problems });
  } catch (error) {
    problems.push(String(error?.stack ?? error));
    if (current !== null) {
      await mkdir(out, { recursive: true });
      await current.screenshot({ path: path.join(out, "failure.png") }).catch(() => {});
      problems.push(`the page at that moment: ${path.join(out, "failure.png")}`);
    }
  } finally {
    for (const step of cleanup) await step().catch((error) => problems.push(`cleanup: ${error.message}`));
    if (missing.size > 0) console.log(`not found while running: ${[...missing].join(", ")}`);
  }
  if (problems.length > 0) {
    console.error(problems.join("\n"));
    process.exitCode = 1;
  }
}
