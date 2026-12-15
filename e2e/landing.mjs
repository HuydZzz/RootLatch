// Opens the landing page in Chrome, saves it whole at the design's width and
// at narrower ones down to a small phone, checks that none scrolls sideways,
// and checks its links and its questions. Then it checks the pictures' videos:
// each plays near the screen and pauses far from it. Last, the motion: it all
// comes to rest where the design puts it, nothing well on screen is left on
// its way in at any point of the scroll, and a touch screen gets no motion
// tied to the scroll. The videos and the motion are checked in Chrome and, if
// Playwright has downloaded it, in WebKit (Safari's engine). It needs no chain.
//
//   npm run build:web            build the app, once
//   node landing.mjs [folder]    screenshots go to folder, ./shots/landing by default

import { mkdir } from "node:fs/promises";
import path from "node:path";
import { launchChrome, launchWebkit, serveSite } from "./lib/site.mjs";

const here = import.meta.dirname;
const out = path.resolve(process.argv[2] ?? path.join(here, "shots", "landing"));
await mkdir(out, { recursive: true });

const site = await serveSite(path.join(here, "../web/out"), 3105);
const browser = await launchChrome();
const failures = [];
const check = (ok, message) => ok || failures.push(message);

try {
  // The design's width, then a small laptop, a tablet both ways, a phone and
  // the smallest phone.
  for (const [width, height] of [
    [1440, 1024],
    [1280, 800],
    [1024, 768],
    [768, 1024],
    [390, 844],
    [320, 640],
  ]) {
    // With motion reduced the pictures stay still, so the screenshots are the
    // same every time.
    const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1, reducedMotion: "reduce" });
    const page = await context.newPage();
    page.on("pageerror", (error) => failures.push(`page error at ${width}: ${error.message}`));
    await page.goto(`${site.url}/`);
    await page.getByRole("heading", { level: 1 }).waitFor();
    await page.evaluate(() => document.fonts.ready);

    // Every picture, lazy ones too: scroll down the page and back.
    const total = await page.evaluate(() => document.documentElement.scrollHeight);
    for (let y = 0; y < total; y += height) {
      await page.evaluate((top) => window.scrollTo(0, top), y);
      await page.waitForTimeout(60);
    }
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.waitForFunction(() => [...document.images].every((image) => image.complete && image.naturalWidth > 0));
    // Let the pictures and the glass settle after the scroll.
    await page.waitForTimeout(600);

    const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth);
    check(scrollWidth === width, `the page is ${scrollWidth} px wide at ${width}, so it scrolls sideways`);
    // In a window as tall as the page: a screenshot of the whole page at once
    // shrinks the window for a moment and catches the page on its way back.
    const tall = await page.evaluate(() => document.documentElement.scrollHeight);
    await page.setViewportSize({ width, height: tall });
    await page.waitForTimeout(600);
    await page.screenshot({ path: path.join(out, `landing-${width}.png`) });
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(200);

    if (width === 390) {
      // A phone has no wallet to connect: its second button shows a protected account.
      const second = page.getByRole("main").getByRole("link", { name: "See a protected account" });
      check((await second.count()) === 1, "a phone should show one link to a protected account");
      check(/^\/lookup\/\?address=g1/.test((await second.getAttribute("href")) ?? ""), "on a phone, See a protected account leads elsewhere");
      check((await page.getByRole("link", { name: "Check an address" }).count()) === 0, "Check an address still shows on a phone");
      check(await page.getByRole("link", { name: "Built on Gno.land" }).isVisible(), "Built on Gno.land does not show on a phone");
    }

    if (width === 1440) {
      check(
        await page
          .locator("video")
          .evaluateAll((videos) => videos.every((video) => getComputedStyle(video).display === "none" && video.readyState === 0)),
        "a video shows or loads although motion is reduced",
      );
      // Nothing moves: no animation runs, no smooth scrolling.
      check(
        await page.evaluate(() => document.getAnimations().every((animation) => animation.playState !== "running")),
        "something moves although motion is reduced",
      );
      check(
        !(await page.evaluate(() => document.documentElement.classList.contains("lenis"))),
        "smooth scrolling runs although motion is reduced",
      );

      // Where the links lead.
      const href = (locator) => locator.getAttribute("href");
      const nav = page.getByRole("navigation", { name: "Main" });
      // Docs: the docs, or the README in the repository until they have a site of their own.
      check(/^https?:\/\/.+/.test((await href(nav.getByRole("link", { name: "Docs" }))) ?? ""), "Docs leads nowhere");
      check((await nav.getByRole("link", { name: "Look up" }).count()) === 0, "Look up is still in the top bar");
      check((await href(nav.getByRole("link", { name: "Open app" }))) === "/account/", "Open app does not lead to /account/");
      const protect = page.getByRole("link", { name: "Protect my account" });
      check((await protect.count()) === 2, "there should be two Protect my account links");
      for (const link of await protect.all()) check((await href(link)) === "/protect/", "a Protect link misses /protect/");
      check(
        (await href(page.getByRole("link", { name: "Check an address" }))) === "/lookup/",
        "Check an address does not lead to /lookup/",
      );
      // Without a wallet: a protected account, looked up straight away.
      const demo = (await href(page.getByRole("link", { name: "See a protected account" }))) ?? "";
      check(/^\/lookup\/\?address=g1[02-9ac-hj-np-z]{38}$/.test(demo), "See a protected account does not lead to an account on /lookup/");
      // The app on the other network, where the build names it.
      const other = page.getByRole("main").getByRole("link", { name: /^(Open it on mainnet|Try it with free GNOT)$/ });
      if ((await other.count()) > 0) {
        check(/^https:\/\/(mainnet\.)?rootlatch\.xyz$/.test((await href(other)) ?? ""), "the link to the other network leads elsewhere");
      }
      const project = page.getByRole("navigation", { name: "Project" });
      // The notice the license of Gno.land asks for, with its live link.
      const attribution = project.getByRole("link", { name: "Built on Gno.land" });
      check((await href(attribution)) === "https://gno.land", "Built on Gno.land does not lead to gno.land");
      check(/^https?:\/\/.+/.test((await href(project.getByRole("link", { name: "GitHub" }))) ?? ""), "GitHub leads nowhere");
      const contract = project.getByRole("link", { name: "Contract" });
      check(/qrcregistry\/v1$/.test((await href(contract)) ?? ""), "Contract does not lead to the registry");
      check((await contract.getAttribute("target")) === "_blank", "Contract does not open in a new tab");
      // The pictures' links and buttons are not reachable.
      check((await page.getByRole("link", { name: "View transaction", exact: true }).count()) === 0, "a picture's link is reachable");
      check((await page.getByRole("button", { name: "Register", exact: true }).count()) === 0, "a picture's button is reachable");

      // The questions: the first is open, the others open on a click.
      const question = (name) => page.getByRole("button", { name });
      const first = question("What could expose my wallet key?");
      const second = question("Why not wait for a freeze or a recovery fork?");
      check((await first.getAttribute("aria-expanded")) === "true", "the first question is not open");
      check((await second.getAttribute("aria-expanded")) === "false", "the second question is open");
      await second.click();
      await page.getByRole("region", { name: "Why not wait for a freeze or a recovery fork?" }).getByText(/leaks that never lead to a freeze/).waitFor();
      check((await second.getAttribute("aria-expanded")) === "true", "the second question did not open");
      await page.waitForTimeout(400);
      const box = await page.locator("main section").filter({ has: second }).boundingBox();
      await page.screenshot({
        path: path.join(out, "questions-open.png"),
        clip: { x: 0, y: box.y - 40, width, height: box.height + 80 },
      });
      await first.click();
      await page.waitForTimeout(400);
      check((await first.getAttribute("aria-expanded")) === "false", "the first question did not close");
      check(
        await page.getByRole("region", { name: "What could expose my wallet key?", includeHidden: true }).evaluate((panel) =>
          panel.hasAttribute("inert"),
        ),
        "a closed answer is still reachable",
      );
    }
    await context.close();
  }

  await checkVideos(browser, "chrome");
  await checkMotion(browser, "chrome");
  const webkit = await launchWebkit();
  if (webkit === null) console.log("WebKit is not on this machine: the videos and the motion were checked in Chrome only");
  else {
    try {
      await checkVideos(webkit, "webkit");
      await checkMotion(webkit, "webkit");
    } finally {
      await webkit.close();
    }
  }
} finally {
  await browser.close();
  await site.close();
}

/** Waits for the page to draw a few frames. */
function frames(page, count = 2) {
  return page.evaluate(
    (left) =>
      new Promise((resolve) => {
        const step = (n) => (n === 0 ? resolve() : requestAnimationFrame(() => step(n - 1)));
        step(left);
      }),
    count,
  );
}

/** Waits until the page's opening has played out: every animation run by time, not by the scroll, that ends. */
function settle(page) {
  return page.waitForFunction(() =>
    document
      .getAnimations()
      .every(
        (animation) =>
          animation.playState === "finished" ||
          animation.timeline !== document.timeline ||
          animation.effect.getComputedTiming().endTime === Infinity,
      ),
  );
}

/**
 * Of the elements given, the ones not at rest where the design puts them:
 * faded, moved, or blurred. Pictures are left out, their still and video
 * taking turns; so are the glows, blurred by design, and what this width does
 * not show. Runs in the page.
 */
function misplaced(elements) {
  return elements
    .filter((element) => element.getClientRects().length > 0)
    .filter((element) => !["IMG", "VIDEO"].includes(element.tagName) && !/glow/.test(element.getAttribute("class") ?? ""))
    .filter((element) => {
      const style = getComputedStyle(element);
      const matrix = style.transform === "none" ? new DOMMatrix() : new DOMMatrix(style.transform);
      const translate = style.translate === "none" ? [] : style.translate.split(" ").map(parseFloat);
      return (
        style.opacity !== "1" ||
        !matrix.isIdentity ||
        translate.some((value) => Math.abs(value) > 0.01) ||
        /blur\((?!0px\))/.test(style.filter)
      );
    })
    .map((element) => `${element.tagName.toLowerCase()} ${(element.getAttribute("class") ?? "").slice(0, 40)}`);
}

/**
 * At the scroll as it stands: the sections well on screen that are still on
 * their way in, the security checks not yet drawn although well on screen,
 * and how many sections are on their way in at all. A section rises over its
 * first 440 px on screen at most, the checks draw over their first 340 px,
 * and the footer rises until it is all on screen. Runs in the page.
 */
function scrollReport() {
  const matrixOf = (style) => (style.transform === "none" ? new DOMMatrix() : new DOMMatrix(style.transform));
  const hidden = [];
  let rising = 0;
  for (const animation of document.getAnimations()) {
    const target = animation.effect?.target;
    if (animation.timeline === document.timeline || !target) continue;
    const style = getComputedStyle(target);
    if (/reveal/.test(animation.animationName)) {
      const box = target.getBoundingClientRect();
      const shift = matrixOf(style).m42;
      const [top, bottom] = [box.top - shift, box.bottom - shift];
      const atRest = style.opacity === "1" && matrixOf(style).isIdentity;
      if (!atRest && top < innerHeight && bottom > 0) rising++;
      const wellIn = target.tagName === "FOOTER" ? bottom <= innerHeight : top <= innerHeight - 460;
      if (wellIn && bottom > 0 && !atRest) hidden.push(`${target.tagName.toLowerCase()} at opacity ${style.opacity}`);
    } else if (/checkDraw/.test(animation.animationName)) {
      const badge = target.closest("span").getBoundingClientRect();
      if (badge.top <= innerHeight - 360 && badge.bottom > 0 && parseFloat(style.strokeDashoffset) !== 0) {
        hidden.push(`a security check drawn to ${style.strokeDashoffset}`);
      }
    }
  }
  return { hidden, rising };
}

/** Scrolls an element's place, as laid out and not where its motion has it now, to the middle of the screen. */
async function centerInView(page, locator) {
  await locator.evaluate((element) => {
    const style = getComputedStyle(element);
    const shift = style.transform === "none" ? 0 : new DOMMatrix(style.transform).m42;
    const box = element.getBoundingClientRect();
    window.scrollTo(0, scrollY + box.top - shift - (innerHeight - box.height) / 2);
  });
  await frames(page);
}

/**
 * The motion, motion allowed. With a mouse: the opening plays and comes to
 * rest where the design puts things; at every point of the scroll, what is
 * well on screen is in place; the pictures are in place when their card is in
 * the middle of the screen; the scroll is smoothed; the light follows the
 * pointer over a card and the showcase leans with it, and both settle back.
 * On a touch screen: the opening plays, nothing is tied to the scroll and the
 * scroll is the screen's own. A few moments are saved, to look at.
 */
async function checkMotion(engineBrowser, engine) {
  const open = async (options) => {
    const context = await engineBrowser.newContext({ deviceScaleFactor: 1, reducedMotion: "no-preference", ...options });
    const page = await context.newPage();
    page.on("pageerror", (error) => failures.push(`${engine}: page error: ${error.message}`));
    await page.goto(`${site.url}/`);
    await page.getByRole("heading", { level: 1 }).waitFor();
    return { context, page };
  };
  const OPENING = 'nav[aria-label="Main"], h1 span, main > section:first-of-type *, figure, figure *';

  // With a mouse.
  {
    const { context, page } = await open({ viewport: { width: 1440, height: 1024 } });
    check(
      await page.evaluate(() => document.getAnimations().some((animation) => /wordIn/.test(animation.animationName))),
      `${engine}: the heading does not rise in`,
    );
    // The last word, still waiting its turn: a box, low, so that it can rise.
    const word = await page.evaluate(() => {
      const style = getComputedStyle([...document.querySelectorAll("h1 span")].at(-1));
      return { display: style.display, low: new DOMMatrix(style.transform === "none" ? undefined : style.transform).m42 };
    });
    if (word.display !== "inline-block" || word.low <= 0) {
      console.log(`${engine}: the heading's words fade in without rising (${word.display}, ${word.low} px)`);
    }
    await page.waitForTimeout(450);
    await page.screenshot({ path: path.join(out, `motion-opening-${engine}.png`) });
    await settle(page);
    for (const miss of await page.$$eval(OPENING, misplaced)) check(false, `${engine}: after the opening, ${miss} is not in place`);
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: path.join(out, `motion-opened-${engine}.png`) });
    check(
      await page.evaluate(() => document.documentElement.classList.contains("lenis")),
      `${engine}: smooth scrolling does not run with a mouse`,
    );

    // The light over a card, following the pointer, and gone once it leaves.
    const step = page.locator("main ol > li").first();
    await centerInView(page, step);
    const box = await step.boundingBox();
    await page.mouse.move(box.x + box.width * 0.3, box.y + box.height * 0.4, { steps: 6 });
    await page.waitForTimeout(450);
    check(
      await step.evaluate((card) => card.hasAttribute("data-glare-on") && getComputedStyle(card.querySelector("[class*=glare]")).opacity === "0.18"),
      `${engine}: the light does not show over a card under the pointer`,
    );
    await page.screenshot({ path: path.join(out, `motion-light-${engine}.png`), clip: box });
    await page.mouse.move(8, box.y + box.height / 2, { steps: 4 });
    await page.waitForTimeout(450);
    check(
      (await page.locator("[data-glare-on]").count()) === 0,
      `${engine}: the light stays on a card the pointer has left`,
    );

    // The showcase leaning with the pointer, then settling back.
    await page.evaluate(() => window.scrollTo(0, 0));
    await frames(page);
    const showcase = await page.locator("figure").boundingBox();
    await page.mouse.move(showcase.x + showcase.width * 0.9, showcase.y + showcase.height * 0.25, { steps: 8 });
    await page.waitForTimeout(1100);
    const leaning = await page.locator("figure [inert] > *").first().evaluate((chip) => getComputedStyle(chip).translate);
    check(leaning !== "none" && leaning.split(" ").some((value) => Math.abs(parseFloat(value)) > 1), `${engine}: the showcase does not lean with the pointer (${leaning})`);
    await page.screenshot({ path: path.join(out, `motion-leaning-${engine}.png`) });
    await page.mouse.move(showcase.x + showcase.width * 0.5, showcase.y - 160, { steps: 4 });
    await page.waitForTimeout(1200);
    for (const miss of await page.$$eval("figure, figure *", misplaced)) check(false, `${engine}: once the pointer has left, ${miss} is not back in place`);

    // The arrow of a link to another site leans toward it on hover.
    const contract = page.getByRole("navigation", { name: "Project" }).getByRole("link", { name: "Contract" });
    await contract.scrollIntoViewIfNeeded();
    await contract.hover();
    await page.waitForTimeout(450);
    const arrow = await contract.locator("svg").evaluate((icon) => new DOMMatrix(getComputedStyle(icon).transform));
    check(Math.abs(arrow.m41 - 2) < 0.05 && Math.abs(arrow.m42 + 2) < 0.05, `${engine}: the Contract arrow does not lean on hover`);
    await page.mouse.move(8, 8);

    // The scroll, smoothed: a turn of the wheel glides.
    await page.evaluate(() => window.scrollTo(0, 0));
    await frames(page);
    await page.mouse.move(720, 400);
    await page.mouse.wheel(0, 600);
    await page.waitForTimeout(60);
    const early = await page.evaluate(() => scrollY);
    await page.waitForTimeout(1400);
    const late = await page.evaluate(() => scrollY);
    check(late > 400 && early < late, `${engine}: the wheel does not glide (${early} then ${late})`);

    if (!(await page.evaluate(() => CSS.supports("animation-timeline: view()")))) {
      console.log(`${engine}: no scroll-driven animations in this engine: the sections stand still there`);
    } else {
      // Down the page: what is well on screen is in place.
      const end = await page.evaluate(() => document.documentElement.scrollHeight - innerHeight);
      let rising = 0;
      const hidden = new Set();
      for (let y = 0; y < end + 250; y += 250) {
        const top = Math.min(y, end);
        await page.evaluate((to) => window.scrollTo(0, to), top);
        await frames(page);
        const report = await page.evaluate(scrollReport);
        rising += report.rising;
        for (const miss of report.hidden) hidden.add(`${miss}, scrolled to ${top} px`);
      }
      for (const miss of hidden) check(false, `${engine}: still on its way in although well on screen: ${miss}`);
      check(rising > 0, `${engine}: no section rises in as the page scrolls`);

      // Moments to look at, sections on their way in.
      for (const [index, name] of ["Why a second key", "how-title", "limits-title"].entries()) {
        const section = name.includes("-") ? page.locator(`#${name}`) : page.getByRole("region", { name });
        await section.evaluate((element) => {
          const box = element.getBoundingClientRect();
          window.scrollTo(0, scrollY + box.top - innerHeight + 240);
        });
        await frames(page, 3);
        await page.screenshot({ path: path.join(out, `motion-rising-${index + 1}-${engine}.png`) });
      }

      // A picture is in place when its card is in the middle of the screen.
      for (const name of ["glass-key", "interlocking-rings", "twin-ribbons", "glass-knot"]) {
        const video = page.locator(`video[src*="${name}"]`);
        await centerInView(page, video.locator("xpath=../.."));
        const drift = await video.evaluate((element) => getComputedStyle(element).translate);
        const offset = drift === "none" ? 0 : Math.max(...drift.split(" ").map((value) => Math.abs(parseFloat(value))));
        check(offset < 1, `${engine}: the ${name} picture is ${drift} off its place with its card in the middle`);
      }
    }
    await context.close();
  }

  // On a touch screen.
  {
    const { context, page } = await open({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    const coarse = await page.evaluate(() => matchMedia("(pointer: coarse)").matches && !matchMedia("(hover: hover)").matches);
    if (!coarse) console.log(`${engine}: this engine does not pass for a touch screen here: the touch screen was not checked`);
    else {
      check(
        await page.evaluate(() => document.getAnimations().some((animation) => /wordIn/.test(animation.animationName))),
        `${engine}: on a touch screen, the heading does not rise in`,
      );
      await settle(page);
      for (const miss of await page.$$eval(OPENING, misplaced)) check(false, `${engine}: on a touch screen, after the opening, ${miss} is not in place`);
      check(
        !(await page.evaluate(() => document.documentElement.classList.contains("lenis"))),
        `${engine}: smooth scrolling runs on a touch screen`,
      );
      const end = await page.evaluate(() => document.documentElement.scrollHeight - innerHeight);
      for (const [index, share] of [0, 0.3, 0.55, 1].entries()) {
        await page.evaluate((to) => window.scrollTo(0, to), Math.round(end * share));
        await frames(page);
        const tied = await page.evaluate(() => document.getAnimations().filter((animation) => animation.timeline !== document.timeline).length);
        check(tied === 0, `${engine}: on a touch screen, ${tied} animations follow the scroll`);
        await page.screenshot({ path: path.join(out, `touch-${index + 1}-${engine}.png`) });
      }
    }
    await context.close();
  }
}

/**
 * Each video plays once it is near the screen and shows over its still; one
 * far off screen pauses. Each card is also saved twice, centered on the screen
 * the same way: with its still (motion reduced) and with its video paused at
 * the first frame, to set side by side. A screenshot of the whole page does not
 * do here: taken in one go, it draws the videos out of place.
 */
async function checkVideos(engineBrowser, engine) {
  const open = async (reducedMotion) => {
    const context = await engineBrowser.newContext({ viewport: { width: 1440, height: 1024 }, deviceScaleFactor: 1, reducedMotion });
    const page = await context.newPage();
    page.on("pageerror", (error) => failures.push(`${engine}: page error: ${error.message}`));
    await page.goto(`${site.url}/`);
    await page.getByRole("heading", { level: 1 }).waitFor();
    await page.evaluate(() => document.fonts.ready);
    await settle(page);
    return { context, page };
  };
  // Centers the card of a video on the screen, by its place as laid out and
  // not where its motion has it now; returns the card's part on screen, once
  // the motion has followed the scroll.
  const centerCard = async (page, video) => {
    await video.evaluate((element) => {
      const card = element.parentElement.parentElement;
      const style = getComputedStyle(card);
      const shift = style.transform === "none" ? 0 : new DOMMatrix(style.transform).m42;
      const before = card.getBoundingClientRect();
      window.scrollTo(0, scrollY + before.top - shift - Math.max(0, (innerHeight - before.height) / 2));
    });
    await frames(page);
    return video.evaluate((element) => {
      const box = element.parentElement.parentElement.getBoundingClientRect();
      const [x, y] = [Math.max(0, box.left), Math.max(0, box.top)];
      return { x, y, width: Math.min(innerWidth, box.right) - x, height: Math.min(innerHeight, box.bottom) - y };
    });
  };

  const stills = await open("reduce");
  const count = await stills.page.locator("video").count();
  check(count === 5, `${engine}: there should be 5 videos, not ${count}`);
  for (let index = 0; index < count; index++) {
    const video = stills.page.locator("video").nth(index);
    const clip = await centerCard(stills.page, video);
    await video.evaluate(
      (element) =>
        new Promise((resolve) => {
          const still = element.previousElementSibling;
          const poll = () => (still.complete && still.naturalWidth > 0 ? resolve() : setTimeout(poll, 50));
          poll();
        }),
    );
    await stills.page.waitForTimeout(400);
    await stills.page.screenshot({ path: path.join(out, `card-${index + 1}-still-${engine}.png`), clip });
  }
  await stills.context.close();

  const { context, page } = await open("no-preference");
  const videos = page.locator("video");
  for (let index = 0; index < count; index++) {
    const video = videos.nth(index);
    const name = await video.getAttribute("src");
    const clip = await centerCard(page, video);
    const played = await video.evaluate(
      (element) =>
        new Promise((resolve) => {
          const start = performance.now();
          const poll = () => {
            if (!element.paused && element.currentTime > 0.2) resolve(true);
            else if (performance.now() - start > 8000) resolve(false);
            else setTimeout(poll, 100);
          };
          poll();
        }),
    );
    check(played, `${engine}: ${name} did not play`);
    await page.waitForTimeout(500);
    const [shown, still] = await video.evaluate((element) => [
      getComputedStyle(element).opacity,
      getComputedStyle(element.previousElementSibling).opacity,
    ]);
    check(shown === "1" && still === "0", `${engine}: ${name} does not show over its still (${shown}, ${still})`);

    // Its first frame, then it plays on.
    await video.evaluate(
      (element) =>
        new Promise((resolve) => {
          element.pause();
          element.addEventListener("seeked", () => setTimeout(resolve, 300), { once: true });
          element.currentTime = 0;
        }),
    );
    await page.screenshot({ path: path.join(out, `card-${index + 1}-video-${engine}.png`), clip });
    await video.evaluate((element) => element.play());
  }
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(400);
  check(await videos.last().evaluate((element) => element.paused), `${engine}: the last video plays off screen`);
  await context.close();
}

if (failures.length > 0) {
  console.error(failures.map((failure) => `✗ ${failure}`).join("\n"));
  process.exit(1);
}
console.log(`landing: all checks passed, screenshots in ${out}`);
