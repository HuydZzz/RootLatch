import { existsSync, readFileSync, readdirSync } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import { createServer } from "node:http";
import { homedir } from "node:os";
import path from "node:path";
import { chromium, webkit } from "playwright-core";

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".txt": "text/plain; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".webp": "image/webp",
  ".mp4": "video/mp4",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".webmanifest": "application/manifest+json",
};

/** The headers the deployed site adds to some of its files (web/vercel.json), by path. */
const { headers: rules } = JSON.parse(readFileSync(new URL("../../web/vercel.json", import.meta.url), "utf8"));
const ADDED = new Map(
  rules.map((rule) => [rule.source, Object.fromEntries(rule.headers.map(({ key, value }) => [key.toLowerCase(), value]))]),
);

async function isFile(file) {
  try {
    return (await stat(file)).isFile();
  } catch {
    return false;
  }
}

/** Serves the static export of the web app (web/out) on this machine. */
export async function serveSite(root, port = 3100) {
  if (!existsSync(path.join(root, "index.html"))) {
    throw new Error(`${root} holds no build of the web app: run npm run build:web first`);
  }
  const server = createServer(async (request, response) => {
    const pathname = decodeURIComponent(new URL(request.url, "http://localhost").pathname);
    let file = path.join(root, pathname);
    if (!file.startsWith(root)) {
      response.writeHead(403).end();
      return;
    }
    if (pathname.endsWith("/")) file = path.join(file, "index.html");
    let status = 200;
    if (!(await isFile(file))) {
      status = 404;
      file = path.join(root, "404.html");
    }
    const type = TYPES[path.extname(file)] ?? "application/octet-stream";
    const body = await readFile(file);
    const headers = { "content-type": type, "cache-control": "no-store", "accept-ranges": "bytes", ...ADDED.get(pathname) };
    // Safari plays a video only from a server that sends it in parts on request.
    const range = /^bytes=(\d*)-(\d*)$/.exec(request.headers.range ?? "");
    if (status === 200 && range && (range[1] || range[2])) {
      const start = range[1] ? Number(range[1]) : Math.max(0, body.length - Number(range[2]));
      const end = range[1] && range[2] ? Math.min(Number(range[2]), body.length - 1) : body.length - 1;
      if (start > end) {
        response.writeHead(416, { "content-range": `bytes */${body.length}` }).end();
        return;
      }
      response.writeHead(206, { ...headers, "content-range": `bytes ${start}-${end}/${body.length}` });
      response.end(body.subarray(start, end + 1));
      return;
    }
    response.writeHead(status, headers);
    response.end(body);
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", resolve);
  });
  return {
    url: `http://127.0.0.1:${port}`,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

const CHROME = [
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
];

/** Starts Chrome without a window, from CHROME_PATH or where it is usually installed. */
export function launchChrome() {
  const executablePath = process.env.CHROME_PATH ?? CHROME.find((candidate) => existsSync(candidate));
  if (executablePath === undefined) throw new Error("Chrome not found: set CHROME_PATH");
  return chromium.launch({ executablePath, headless: true });
}

/**
 * Starts WebKit, the engine of Safari, without a window: from WEBKIT_PATH, or
 * the newest build Playwright downloaded on this machine. Null if there is none.
 */
export function launchWebkit() {
  let executablePath = process.env.WEBKIT_PATH;
  if (executablePath === undefined) {
    const cache = path.join(homedir(), "Library", "Caches", "ms-playwright");
    const builds = existsSync(cache)
      ? readdirSync(cache)
          .filter((name) => /^webkit-\d+$/.test(name))
          .sort((a, b) => Number(b.slice(7)) - Number(a.slice(7)))
      : [];
    executablePath = builds.map((name) => path.join(cache, name, "pw_run.sh")).find((file) => existsSync(file));
  }
  return executablePath === undefined ? null : webkit.launch({ executablePath, headless: true });
}
