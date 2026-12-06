import { ChainError, Unconfirmed, createChain, ugnotOf } from "./chain.js";
import {
  derive,
  lookalikeIsTaken,
  nameIsTaken,
  parseBool,
  parseString,
  publishFee,
  publishRequest,
  registerFee,
  registerRequest,
  registrationPrice,
  shortAddress,
} from "./view.js";
import * as wallet from "./wallet.js";

// The page keeps nothing of its own: where things stand is read from the
// chain every few seconds, so it can be closed and opened again at any point.

// A little over the time between two blocks of a gno.land testnet.
const REFRESH_MS = 5000;
const ADDRESS = /^g1[0-9a-z]{38}$/;

const state = {
  plan: null,
  node: { ok: false, chainId: "", height: 0, error: "" },
  params: null,
  wallet: { present: null, account: null },
  balance: null,
  names: { enforced: null, paused: false, authorized: null, taken: null, holds: null, price: null, registrationPaused: false },
  metas: {},
  matches: {},
  busy: null,
  errors: {},
  receipts: {},
  // A parked package can be replaced by its sender. That is for a package
  // that turned out wrong, so the button only shows when asked for.
  again: new URLSearchParams(location.search).has("resubmit"),
};

let chain = null;

async function loadPlan() {
  const response = await fetch("/api/plan", { cache: "no-store" });
  if (!response.ok) throw new Error(`The server of this page answered ${response.status}.`);
  return response.json();
}

async function loadParams() {
  const read = async (key, parse, fallback) => {
    try {
      return parse(await chain.vmParam(key));
    } catch (error) {
      if (error instanceof ChainError && error.unreachable === true) throw error;
      return fallback;
    }
  };
  const [gasPrice, preprocessGasPerByte, storagePrice, namesPath] = await Promise.all([
    chain.gasPrice(),
    read("preprocess_gas_per_byte", (value) => Number(value) || 1250, 1250),
    read("storage_price", (value) => Number(ugnotOf(value)) || 100, 100),
    read("sysnames_pkgpath", (value) => String(value ?? ""), ""),
  ]);
  return { gasPrice, preprocessGasPerByte, storagePrice, namesPath };
}

/** Asks the chain something that may not exist there. Null when it does not; throws when the node is away. */
async function ask(work) {
  try {
    return await work();
  } catch (error) {
    if (error instanceof ChainError && error.unreachable === true) throw error;
    return null;
  }
}

async function loadNames(address) {
  const { plan, params } = state;
  const names = { enforced: false, paused: false, authorized: null, taken: null, holds: null, price: null, registrationPaused: false };
  if (params.namesPath !== "") {
    names.enforced = parseBool(await ask(() => chain.evaluate(params.namesPath, "IsEnabled()"))) === true;
  }
  if (names.enforced && address !== "" && plan.namespace !== "" && plan.namespace !== address) {
    names.paused = parseBool(await ask(() => chain.evaluate(params.namesPath, "IsPaused()"))) === true;
    names.authorized = parseBool(
      await ask(() => chain.evaluate(params.namesPath, `IsAuthorizedAddressForNamespace("${address}", "${plan.namespace}")`)),
    );
    if (names.authorized === false) {
      const [resolved, lookalike, held, page, paused] = await Promise.all([
        ask(() => chain.evaluate(plan.users, `ResolveName("${plan.namespace}")`)),
        ask(() => chain.evaluate(plan.users, `IsCanonicalTaken("${plan.namespace}")`)),
        ask(() => chain.evaluate(plan.users, `ResolveAddress("${address}")`)),
        ask(() => chain.render(plan.namereg)),
        ask(() => chain.evaluate(plan.namereg, "IsPaused()")),
      ]);
      // Without an answer the name counts as free: the chain has the last word.
      names.taken = (resolved !== null && nameIsTaken(resolved)) || lookalikeIsTaken(lookalike);
      // The name this address holds already, if it holds one; "" when the realm does not say which.
      if (held !== null && nameIsTaken(held)) {
        names.holds = parseString(await ask(() => chain.evaluate(plan.users, `ResolveAddress("${address}").Name()`)));
      }
      names.price = page === null ? null : registrationPrice(page);
      names.registrationPaused = parseBool(paused) === true;
    }
  }
  state.names = names;
}

/** Checks that what is live at a path is what is on disk, file by file. */
async function compare(pkg) {
  state.matches[pkg.path] = { digest: pkg.digest, state: "checking", different: [] };
  const different = [];
  try {
    for (const file of pkg.files) {
      const live = await ask(() => chain.file(pkg.path, file.name));
      if (file.name === "gnomod.toml") {
        // The chain adds who published the package and when; the lines of
        // the file on disk must still be there.
        const lines = new Set((live ?? "").split("\n").map((line) => line.trim()));
        const kept = file.body.split("\n").every((line) => line.trim() === "" || lines.has(line.trim()));
        if (!kept) different.push(file.name);
      } else if (live !== file.body) {
        different.push(file.name);
      }
    }
  } catch {
    // The node went away mid-way: this says nothing, so look again later.
    delete state.matches[pkg.path];
    return;
  }
  if (state.matches[pkg.path]?.digest !== pkg.digest) return;
  state.matches[pkg.path] = { digest: pkg.digest, state: different.length === 0 ? "same" : "different", different };
  render();
}

let refreshing = false;
let refreshAgain = false;

async function refresh() {
  if (refreshing) {
    refreshAgain = true;
    return;
  }
  refreshing = true;
  try {
    try {
      state.plan = await loadPlan();
    } catch (error) {
      state.node = { ...state.node, ok: false, error: error.message };
      return;
    }
    const plan = state.plan;
    chain ??= createChain(plan.network.rpc);

    if (state.wallet.present === true) {
      try {
        const account = await wallet.currentAccount();
        state.wallet.account = account !== null && ADDRESS.test(account.address) ? account : null;
        if (state.errors.wallet?.passing === true) delete state.errors.wallet;
      } catch (error) {
        state.wallet.account = null;
        state.errors.wallet = { message: error.message, passing: true };
      }
    }
    const address = state.wallet.account?.address ?? "";

    try {
      const status = await chain.status();
      if (status.chainId !== plan.network.chainId) {
        state.node = { ok: false, ...status, error: `The node is on ${status.chainId || "an unnamed chain"}, not ${plan.network.chainId}.` };
        return;
      }
      state.params ??= await loadParams();
      const metas = {};
      await Promise.all([
        (async () => {
          state.balance = address === "" ? null : await chain.balance(address);
        })(),
        loadNames(address),
        ...plan.packages.map(async (pkg) => {
          metas[pkg.path] = await chain.packageMeta(pkg.path);
        }),
      ]);
      state.metas = metas;
      state.node = { ok: true, ...status, error: "" };
    } catch (error) {
      state.node = { ...state.node, ok: false, error: error instanceof ChainError ? error.message : String(error?.message ?? error) };
      return;
    }

    for (const pkg of plan.packages) {
      if (state.metas[pkg.path]?.status === "live" && state.matches[pkg.path]?.digest !== pkg.digest) compare(pkg);
    }
  } finally {
    refreshing = false;
    render();
    if (refreshAgain) {
      refreshAgain = false;
      refresh();
    }
  }
}

/** What went wrong, for the person: a line to read, and the node's own text when there is some. */
function describe(error) {
  if (error instanceof wallet.WalletError) return { message: error.message, log: error.log ?? "" };
  if (error instanceof Unconfirmed) return { message: `${error.message} This page keeps checking.`, log: "" };
  if (error instanceof ChainError) return { message: error.message, log: error.log };
  return { message: String(error?.message ?? error), log: "" };
}

/** Runs one step at a time, and shows how it ends. */
async function act(step, work) {
  if (state.busy !== null) return;
  delete state.errors[step];
  state.busy = { step, phase: "wallet" };
  render();
  try {
    await work();
  } catch (error) {
    state.errors[step] = describe(error);
  } finally {
    state.busy = null;
    render();
    refresh();
  }
}

/** Has the wallet sign a transaction, sends it, and keeps what the chain answered. */
async function transact(step, request) {
  let receipt;
  if (wallet.canSign()) {
    const encoded = await wallet.sign(request);
    state.busy = { step, phase: "sending" };
    render();
    receipt = await chain.broadcast(encoded);
  } else {
    receipt = await wallet.send(request);
  }
  state.receipts[step] = receipt;
}

const actions = {
  connect: () =>
    act("wallet", async () => {
      state.wallet.account = await wallet.connect();
    }),
  switch: () => act("wallet", () => wallet.switchNetwork(state.plan.network)),
  register: () =>
    act("name", async () => {
      const { plan, params, names } = state;
      const request = registerRequest(plan.namereg, plan.namespace, state.wallet.account.address, names.price ?? 0, registerFee(params));
      await transact("name", request);
    }),
  publish: (path) =>
    act(path, async () => {
      // What is on disk now, not what was there when the page last looked.
      const plan = await loadPlan();
      state.plan = plan;
      if (plan.problems.length > 0) throw new Error("The packages on disk have problems: see the top of the page.");
      const pkg = plan.packages.find((candidate) => candidate.path === path);
      if (pkg === undefined) throw new Error("That package is no longer on disk.");
      await transact(path, publishRequest(pkg, state.wallet.account.address, publishFee(pkg, state.params)));
    }),
};

// The page itself: each part is built from its piece of the view.

function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === null || value === undefined || value === false) continue;
    if (key === "class") node.className = value;
    else if (key === "onclick") node.addEventListener("click", value);
    else if (key === "text") node.textContent = value;
    else node.setAttribute(key, value === true ? "" : value);
  }
  for (const child of children.flat()) {
    if (child === null || child === undefined || child === false) continue;
    node.append(child);
  }
  return node;
}

function chip(tone, text) {
  return el("span", { class: `chip chip-${tone}` }, el("span", { class: "dot", "aria-hidden": "true" }), text);
}

function button(label, onclick, { kind = "primary", disabled = false, key } = {}) {
  return el("button", { class: `button button-${kind}`, type: "button", disabled, "data-key": key, onclick }, label);
}

function link(label, href) {
  return el("a", { class: "link", href, target: "_blank", rel: "noopener noreferrer" }, label, el("span", { "aria-hidden": "true", text: " ↗" }));
}

function problem(error) {
  if (error === null || error === undefined) return null;
  return el(
    "div",
    { class: "problem", role: "alert" },
    el("p", { text: error.message }),
    error.log ? el("details", {}, el("summary", { text: "What the network said" }), el("pre", { text: error.log })) : null,
  );
}

function receipt(label, value) {
  if (value === null || value === undefined) return null;
  return el("p", { class: "note", text: value.height > 0 ? `${label} in block ${value.height.toLocaleString("en-US")}.` : `${label}.` });
}

function head(number, title, status) {
  return el("div", { class: "head" }, el("span", { class: "number", "aria-hidden": "true", text: String(number) }), el("h2", { text: title }), status);
}

/** Joins names as a sentence does: "a", "a and b", "a, b and c". */
function listOf(names) {
  return names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}

/** The label of a button while its step is in flight. */
function working(phase, label) {
  if (phase === "wallet") return "Confirm in Adena";
  if (phase === "sending") return "Sending";
  return label;
}

function walletCard(view) {
  const chips = {
    checking: chip("idle", "Checking"),
    absent: chip("idle", "Not installed"),
    disconnected: chip("idle", "Not connected"),
    "wrong-account": chip("bad", "Another account"),
    "wrong-network": chip("wait", "Another network"),
    "no-node": chip("bad", "No network"),
    ready: chip("good", "Connected"),
  };
  const body = [];
  if (view.address !== "") {
    body.push(el("div", { class: "line" }, el("code", { class: "address", text: view.address }), view.balance ? el("span", { class: "amount", text: view.balance }) : null));
  }
  if (view.state === "absent") {
    body.push(el("p", { text: "Adena is not installed in this browser." }), link("Get Adena", wallet.INSTALL_URL));
  } else if (view.state === "disconnected") {
    body.push(button(view.busy ? "Confirm in Adena" : "Connect Adena", actions.connect, { disabled: view.busy, key: "connect" }));
  } else if (view.state === "wrong-account") {
    body.push(el("p", { text: `This page publishes from ${shortAddress(view.expected)}. Select that account in Adena.` }));
  } else if (view.state === "wrong-network") {
    body.push(
      button(view.busy ? "Confirm in Adena" : `Switch to ${view.network}`, actions.switch, { disabled: view.busy, key: "switch" }),
    );
  }
  body.push(problem(view.error));
  return [head(1, "Wallet", chips[view.state]), el("div", { class: "body" }, body)];
}

function nameCard(view) {
  const chips = {
    waiting: null,
    checking: chip("idle", "Checking"),
    address: chip("good", "Not needed"),
    open: chip("good", "Not needed"),
    owned: chip("good", "Registered"),
    free: chip("idle", "Not registered"),
    taken: chip("bad", "Taken"),
    "other-name": chip("bad", "Another name"),
    paused: chip("bad", "Paused"),
    closed: chip("bad", "Closed"),
  };
  const body = [el("div", { class: "line" }, el("code", { class: "address", text: view.namespace }))];
  if (view.state === "address") body.push(el("p", { text: "The packages go under the address of this wallet." }));
  if (view.state === "open") body.push(el("p", { text: "This network lets any wallet publish under this name." }));
  if (view.state === "taken") {
    body.push(el("p", { text: "Another address holds this name, or one that reads like it. Choose another one in the gnomod.toml files." }));
  }
  if (view.state === "other-name") {
    const held = view.held === "" ? "another name" : view.held;
    body.push(el("p", { text: `This wallet already holds ${held}, and a wallet holds one name. Publish from another wallet, or put the packages under that name.` }));
  }
  if (view.state === "paused") body.push(el("p", { text: "Publishing is paused on this network." }));
  if (view.state === "closed") body.push(el("p", { text: "This network is not registering names right now." }));
  if (view.state === "free") {
    body.push(
      el(
        "div",
        { class: "line" },
        button(working(view.busy, "Register the name"), actions.register, { disabled: view.action === null, key: "register" }),
        // What the network asks for the name itself, when it asks for something.
        view.price === "" ? null : el("span", { class: "amount", text: view.price }),
      ),
    );
  }
  if (view.state === "owned") body.push(receipt("Registered", view.receipt));
  body.push(problem(view.error));
  return [head(2, "Name", chips[view.state]), el("div", { class: "body" }, body)];
}

function packageRow(view) {
  const chips = {
    checking: chip("idle", "Checking"),
    absent: chip("idle", "Not published"),
    parked: chip("wait", "Waiting for approval"),
    "parked-other": chip("bad", "Sent by another wallet"),
    live: view.match === "different" ? chip("bad", "Live, source differs") : chip("good", "Live"),
  };
  const side = [chips[view.state]];
  if (view.state === "absent") {
    const waiting = view.waitingFor.length > 0;
    side.push(
      button(working(view.busy, "Publish"), () => actions.publish(view.path), {
        disabled: view.action === null,
        key: `publish:${view.path}`,
      }),
    );
    if (waiting) side.push(el("p", { class: "note", text: `After ${listOf(view.waitingFor)}` }));
  }
  if (view.again) {
    side.push(button(working(view.busy, "Submit again"), () => actions.publish(view.path), { kind: "secondary", key: `again:${view.path}` }));
  }
  if (view.state === "live" && view.url !== "") side.push(link("View", view.url));

  const notes = [];
  if (view.note !== "") notes.push(el("p", { class: "note", text: `${view.note}.` }));
  if (view.blocked !== "") notes.push(el("p", { class: "note bad", text: `The network cannot approve it: ${view.blocked}.` }));
  if (view.state === "live" && view.match === "same") notes.push(el("p", { class: "note good", text: "The source on the network is the one in this folder." }));
  if (view.state === "live" && view.match === "different") {
    notes.push(el("p", { class: "note bad", text: `Not the source in this folder: ${view.different.join(", ")}.` }));
  }
  // Until the chain shows the package itself, what is known is that it was sent.
  if (view.state === "absent") notes.push(receipt("Sent", view.receipt));

  return el(
    "li",
    { class: "package" },
    el(
      "div",
      { class: "what" },
      el("h3", { text: view.dir }),
      el("code", { class: "path", text: view.path }),
      el("p", { class: "note", text: `${view.kind}, ${view.size}` }),
      notes,
      problem(view.error),
    ),
    el("div", { class: "side" }, side),
  );
}

function packagesCard(model) {
  const body = [el("ul", { class: "packages" }, model.packages.map(packageRow))];
  if (model.packages.length === 0) body.push(el("p", { class: "note", text: "Reading the packages" }));
  if (model.reserve !== "") {
    body.push(
      el("p", {
        class: model.short ? "note bad" : "note",
        text: `When the network approves a package it locks a storage deposit from this wallet, at most ${model.reserve} for the packages not live yet. Keep that much in the wallet until they are.`,
      }),
    );
  }
  return [head(3, "Packages", null), el("div", { class: "body" }, body)];
}

function doneCard(model) {
  if (!model.done) return [];
  return [
    el(
      "div",
      { class: "done" },
      el("h2", { text: `The contracts are live on ${model.header.network}` }),
      model.registry ? el("code", { class: "path", text: model.registry.path }) : null,
      model.registry?.url ? link("Open the registry", model.registry.url) : null,
    ),
  ];
}

function networkBar(header) {
  if (header.network === "") return [];
  const tone = header.error !== "" ? "bad" : header.height === "" ? "idle" : "good";
  const text = header.error !== "" ? header.error : header.height === "" ? header.network : `${header.network}, block ${header.height}`;
  return [chip(tone, text)];
}

function problemsList(problems) {
  if (problems.length === 0) return [];
  return [
    el(
      "div",
      { class: "problem", role: "alert" },
      el("p", { text: "The packages on disk cannot be published as they are:" }),
      el("ul", {}, problems.map((text) => el("li", { text }))),
    ),
  ];
}

const drawn = new Map();

/** Redraws a part of the page when what it shows has changed, and keeps the focus where it was. */
function draw(id, model, build) {
  const key = JSON.stringify(model);
  if (drawn.get(id) === key) return;
  drawn.set(id, key);
  const host = document.getElementById(id);
  const focused = host.contains(document.activeElement) ? document.activeElement.dataset.key : undefined;
  host.replaceChildren(...build(model).filter(Boolean));
  if (focused !== undefined) host.querySelector(`[data-key="${CSS.escape(focused)}"]:not(:disabled)`)?.focus();
}

function render() {
  const model = derive(state);
  draw("network", model.header, networkBar);
  draw("problems", model.problems, problemsList);
  draw("wallet", model.wallet, walletCard);
  draw("name", model.name, nameCard);
  draw("packages", { packages: model.packages, reserve: model.reserve, short: model.short }, packagesCard);
  draw("done", { done: model.done, registry: model.registry, header: { network: model.header.network } }, doneCard);
  document.getElementById("name").classList.toggle("dim", model.name.state === "waiting");
  document.getElementById("packages").classList.toggle("dim", model.packages.every((pkg) => pkg.state === "checking"));
}

async function start() {
  render();
  refresh();
  state.wallet.present = await wallet.detect();
  if (state.wallet.present) wallet.onChange(() => refresh());
  refresh();
  setInterval(() => {
    if (document.visibilityState === "visible") refresh();
  }, REFRESH_MS);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") refresh();
  });
}

start();
