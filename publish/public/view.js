// What the page shows and asks the wallet for, worked out from what it knows.
// Nothing here touches the page or the network, so it runs in tests as is.

const UGNOT_PER_GNOT = 1_000_000n;

/** An amount of ugnot in GNOT, with the decimals that matter: "100 GNOT", "0.0432 GNOT". */
export function formatGnot(ugnot) {
  const value = BigInt(ugnot);
  const whole = value / UGNOT_PER_GNOT;
  const fraction = (value % UGNOT_PER_GNOT).toString().padStart(6, "0").replace(/0+$/, "");
  const grouped = whole.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${grouped}${fraction === "" ? "" : `.${fraction}`} GNOT`;
}

/** A size in bytes for people: "958 B", "33 KB". */
export function formatBytes(bytes) {
  return bytes < 1000 ? `${bytes} B` : `${Math.round(bytes / 1000)} KB`;
}

/** An address cut to its ends: "g14cry...lt4fa". */
export function shortAddress(address) {
  return address.length > 16 ? `${address.slice(0, 6)}...${address.slice(-5)}` : address;
}

/** A number with thousands separators. */
export function formatCount(value) {
  return String(value).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

/** The answer of the node to an expression that yields a bool, or null when it is something else. */
export function parseBool(text) {
  const match = /^\((true|false) bool\)\s*$/.exec(String(text ?? "").trim());
  return match === null ? null : match[1] === "true";
}

/**
 * Whether the users realm knows a name, from its answer to ResolveName: a
 * pointer to the user's data, nil when nobody holds the name. The answer to
 * ResolveAddress reads the same way for an address.
 */
export function nameIsTaken(text) {
  const first = String(text ?? "").trim().split("\n")[0] ?? "";
  return !/^\((nil|undefined)\b/.test(first);
}

/**
 * Whether somebody holds a name that reads like this one, from the answer of
 * the users realm to IsCanonicalTaken: the name that is in the way, and a
 * bool. The realm refuses a name that differs from a held one only in
 * letters and digits that pass for each other.
 */
export function lookalikeIsTaken(text) {
  return String(text ?? "")
    .split("\n")
    .some((line) => parseBool(line) === true);
}

/** The text in the node's answer to an expression that yields a string, or "" when it is something else. */
export function parseString(text) {
  const match = /^\("((?:[^"\\]|\\.)*)" string\)\s*$/.exec(String(text ?? "").trim());
  return match === null ? "" : match[1];
}

/** The price of a name in ugnot, from the page of the realm that registers them; null when it shows none. */
export function registrationPrice(page) {
  const match = /Registration price:[^\n(]*\((\d+)ugnot\)/.exec(String(page ?? ""));
  return match === null ? null : Number(match[1]);
}

/** Where gnoweb shows a package, or "" without a gnoweb. */
export function gnowebUrl(gnoweb, pkgPath) {
  return gnoweb === "" ? "" : `${gnoweb}${pkgPath.replace(/^[^/]+/, "")}`;
}

function feeFor(gasWanted, price) {
  // A fifth more than the price now, in case it rises before the block.
  return Math.ceil((gasWanted * price.ugnot * 1.2) / price.gas);
}

function roundUp(value, step) {
  return Math.ceil(value / step) * step;
}

/**
 * What publishing a package may cost. The chain charges gas for every byte
 * of source when it takes the package, and locks a deposit for the storage
 * the package uses when it enables it. A wallet may work the gas out itself;
 * the deposit limit is what this page asks for.
 */
export function publishFee(pkg, params) {
  const perByte = Math.max(params.preprocessGasPerByte, 1250);
  const gasWanted = roundUp(pkg.bytes * perByte * 1.5 + 10_000_000, 1_000_000);
  // On gno 1.8 a package locks a deposit for a third to two thirds of the
  // bytes of its source. Four times the source leaves room, and the chain
  // takes only what the package uses.
  const maxDeposit = Math.max(10_000_000, roundUp(pkg.bytes * 4 * params.storagePrice, 1_000_000));
  return { gasWanted, gasFee: feeFor(gasWanted, params.gasPrice), maxDeposit };
}

/**
 * What registering a name may cost, its price aside. On gno 1.8 it uses
 * 27 million gas and locks a third of a GNOT for what the name stores.
 */
export function registerFee(params) {
  const gasWanted = 50_000_000;
  return { gasWanted, gasFee: feeFor(gasWanted, params.gasPrice), maxDeposit: 5_000_000 };
}

/** The transaction that publishes a package, as a page asks Adena for one. */
export function publishRequest(pkg, creator, fee) {
  return {
    messages: [
      {
        type: "/vm.m_addpkg",
        value: {
          creator,
          package: {
            name: pkg.name,
            path: pkg.path,
            files: pkg.files.map((file) => ({ name: file.name, body: file.body })),
          },
          send: "",
          max_deposit: `${fee.maxDeposit}ugnot`,
        },
      },
    ],
    gasFee: fee.gasFee,
    gasWanted: fee.gasWanted,
    memo: "",
  };
}

/** The transaction that registers a name for its sender. */
export function registerRequest(namereg, name, caller, price, fee) {
  return {
    messages: [
      {
        type: "/vm.m_call",
        value: {
          caller,
          send: price > 0 ? `${price}ugnot` : "",
          max_deposit: `${fee.maxDeposit}ugnot`,
          pkg_path: namereg,
          func: "Register",
          args: [name],
        },
      },
    ],
    gasFee: fee.gasFee,
    gasWanted: fee.gasWanted,
    memo: "",
  };
}

function walletView(state) {
  const { plan, wallet, node } = state;
  const base = {
    state: "checking",
    address: wallet.account?.address ?? "",
    balance: state.balance === null ? "" : formatGnot(state.balance),
    expected: plan?.account ?? "",
    network: plan?.network.name ?? "",
    action: null,
    busy: state.busy?.step === "wallet",
    error: state.errors.wallet ?? null,
  };
  if (wallet.present === null || plan === null) return base;
  if (wallet.present === false) return { ...base, state: "absent", action: "install" };
  if (wallet.account === null) return { ...base, state: "disconnected", action: "connect" };
  if (plan.account !== "" && wallet.account.address !== plan.account) return { ...base, state: "wrong-account" };
  if (wallet.account.chainId !== plan.network.chainId) return { ...base, state: "wrong-network", action: "switch" };
  if (!node.ok) return { ...base, state: "no-node" };
  return { ...base, state: "ready" };
}

function nameView(state, walletReady) {
  const { plan, names } = state;
  const base = {
    state: "waiting",
    namespace: plan?.namespace ?? "",
    price: names.price === null || names.price === 0 ? "" : formatGnot(names.price),
    held: "",
    action: null,
    busy: state.busy?.step === "name" ? state.busy.phase : null,
    error: state.errors.name ?? null,
    receipt: state.receipts.name ?? null,
  };
  if (!walletReady || plan === null || plan.namespace === "") return base;
  if (plan.namespace === state.wallet.account.address) return { ...base, state: "address" };
  if (names.enforced === null) return { ...base, state: "checking" };
  if (names.enforced === false) return { ...base, state: "open" };
  if (names.paused) return { ...base, state: "paused" };
  if (names.authorized === true) return { ...base, state: "owned" };
  if (names.authorized === null || names.taken === null) return { ...base, state: "checking" };
  if (names.taken) return { ...base, state: "taken" };
  // An address holds one name, for good: this one cannot take a second.
  if ((names.holds ?? null) !== null) return { ...base, state: "other-name", held: names.holds };
  if (names.registrationPaused || names.price === null) return { ...base, state: "closed" };
  return { ...base, state: "free", action: state.busy === null ? "register" : null };
}

/** What the chain answers about a parked package that nothing is wrong with. */
const WAITING_FOR_APPROVER = "waiting for a package approver to enable it";

function packageView(state, pkg, ready, liveByPath) {
  const meta = state.metas[pkg.path];
  const address = state.wallet.account?.address ?? "";
  const match = state.matches[pkg.path];
  const view = {
    dir: pkg.dir,
    path: pkg.path,
    kind: pkg.kind === "r" ? "Realm" : "Package",
    size: `${pkg.files.length} files, ${formatBytes(pkg.bytes)}`,
    state: "checking",
    note: "",
    blocked: "",
    waitingFor: [],
    action: null,
    again: false,
    match: null,
    different: [],
    url: "",
    busy: state.busy?.step === pkg.path ? state.busy.phase : null,
    error: state.errors[pkg.path] ?? null,
    receipt: state.receipts[pkg.path] ?? null,
  };
  if (meta === undefined) return view;

  if (meta.status === "live") {
    view.state = "live";
    view.url = gnowebUrl(state.plan.network.gnoweb, pkg.path);
    if (match !== undefined && match.digest === pkg.digest) {
      view.match = match.state;
      view.different = match.different;
    } else {
      view.match = "checking";
    }
    return view;
  }

  const free = state.busy === null && ready;
  if (meta.status === "inert") {
    const mine = meta.creator === address;
    view.state = mine || address === "" ? "parked" : "parked-other";
    view.note = meta.height ? `Submitted in block ${formatCount(meta.height)}` : "";
    if (!mine && address !== "" && meta.creator) view.note = `Submitted by ${shortAddress(meta.creator)}`;
    // The chain says why a parked package is not live. Waiting for an
    // approver is the ordinary case; anything else is for the person to read.
    if (meta.reason && meta.reason !== WAITING_FOR_APPROVER) view.blocked = meta.reason;
    view.again = mine && free && state.again;
    return view;
  }

  view.state = "absent";
  view.waitingFor = pkg.needs.filter((need) => !liveByPath.get(need)).map((need) => state.plan.packages.find((other) => other.path === need)?.dir ?? need);
  if (free && view.waitingFor.length === 0) view.action = "publish";
  return view;
}

/**
 * Everything the page shows, from what it knows:
 *
 *   plan      what the server read from disk, or null
 *   node      {ok, chainId, height, error}
 *   wallet    {present: true | false | null, account: {address, chainId} | null}
 *   balance   ugnot as a BigInt, or null
 *   names     {enforced, paused, authorized, taken, holds, price, registrationPaused}
 *   metas     the chain's word on each package path
 *   matches   whether the live source is the one on disk, by path
 *   busy      the step in flight and its phase, or null
 *   errors    what went wrong, by step
 *   receipts  the last transaction of each step
 *   again     whether a parked package may be submitted again
 */
export function derive(state) {
  const plan = state.plan;
  const problems = plan?.problems ?? [];
  const wallet = walletView(state);
  const walletReady = wallet.state === "ready" && problems.length === 0;
  const name = nameView(state, walletReady);
  const nameReady = name.state === "address" || name.state === "open" || name.state === "owned";

  const liveByPath = new Map((plan?.packages ?? []).map((pkg) => [pkg.path, state.metas[pkg.path]?.status === "live"]));
  const packages = (plan?.packages ?? []).map((pkg) => packageView(state, pkg, walletReady && nameReady, liveByPath));

  const realm = (plan?.packages ?? []).find((pkg) => pkg.kind === "r");
  const done = packages.length > 0 && packages.every((pkg) => pkg.state === "live" && pkg.match === "same");

  // The deposits still to come, at most: what the wallet should keep.
  let reserve = 0n;
  if (plan !== null && state.params !== null) {
    for (const pkg of plan.packages) {
      if (state.metas[pkg.path]?.status !== "live") reserve += BigInt(publishFee(pkg, state.params).maxDeposit);
    }
  }
  const short = state.balance !== null && reserve > 0n && state.balance < reserve;

  return {
    header: {
      network: plan?.network.name ?? "",
      chainId: plan?.network.chainId ?? "",
      height: state.node.ok ? formatCount(state.node.height) : "",
      error: state.node.error,
    },
    problems,
    wallet,
    name,
    packages,
    reserve: reserve > 0n && packages.some((pkg) => pkg.state !== "checking") ? formatGnot(reserve) : "",
    short,
    done,
    registry: done && realm !== undefined ? { path: realm.path, url: gnowebUrl(plan.network.gnoweb, realm.path) } : null,
  };
}
