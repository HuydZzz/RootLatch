import assert from "node:assert/strict";
import { test } from "node:test";
import {
  derive,
  formatBytes,
  formatGnot,
  gnowebUrl,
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
} from "../public/view.js";

const ME = "g1us8428u2a5satrlxzagqqa5m6vmuze025anjlj";
const OTHER = "g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5";
const QRC = "gno.land/p/nym-sample001/qrc/v1";
const REGISTRY = "gno.land/r/nym-sample001/registry/v1";

const params = { gasPrice: { ugnot: 1, gas: 1000 }, preprocessGasPerByte: 1250, storagePrice: 100, namesPath: "gno.land/r/sys/names" };

function plan(overrides = {}) {
  return {
    network: { chainId: "onyx-1", name: "Onyx", rpc: "https://rpc.example", gnoweb: "https://gnoweb.example" },
    namereg: "gno.land/r/sys/namereg/v0",
    users: "gno.land/r/sys/users",
    account: "",
    namespace: "nym-sample001",
    problems: [],
    packages: [
      { dir: "qrc", path: QRC, name: "qrc", kind: "p", needs: [], bytes: 33_000, digest: "aa", files: [{ name: "a.gno", body: "package qrc\n", bytes: 12 }] },
      { dir: "registry", path: REGISTRY, name: "registry", kind: "r", needs: [QRC], bytes: 44_000, digest: "bb", files: [{ name: "r.gno", body: "package registry\n", bytes: 17 }] },
    ],
    ...overrides,
  };
}

/** A page with the wallet connected on the right chain and the name held. */
function ready(overrides = {}) {
  return {
    plan: plan(),
    node: { ok: true, chainId: "onyx-1", height: 1234567, error: "" },
    params,
    wallet: { present: true, account: { address: ME, chainId: "onyx-1" } },
    balance: 100_000_000n,
    names: { enforced: true, paused: false, authorized: true, taken: null, price: null, registrationPaused: false },
    metas: { [QRC]: { path: QRC, status: "absent" }, [REGISTRY]: { path: REGISTRY, status: "absent" } },
    matches: {},
    busy: null,
    errors: {},
    receipts: {},
    again: false,
    ...overrides,
  };
}

test("amounts, sizes and addresses read well", () => {
  assert.equal(formatGnot(100_000_000n), "100 GNOT");
  assert.equal(formatGnot(43_200), "0.0432 GNOT");
  assert.equal(formatGnot(1_234_567_890_000n), "1,234,567.89 GNOT");
  assert.equal(formatGnot(0), "0 GNOT");
  assert.equal(formatBytes(958), "958 B");
  assert.equal(formatBytes(33_402), "33 KB");
  assert.equal(shortAddress(ME), "g1us84...anjlj");
  assert.equal(gnowebUrl("https://gnoweb.example", QRC), "https://gnoweb.example/p/nym-sample001/qrc/v1");
  assert.equal(gnowebUrl("", QRC), "");
});

test("the node's answers are read as the node writes them", () => {
  assert.equal(parseBool("(true bool)"), true);
  assert.equal(parseBool("(false bool)\n"), false);
  assert.equal(parseBool("(1 int)"), null);
  assert.equal(parseBool(null), null);
  assert.equal(nameIsTaken("(nil *gno.land/r/sys/users.UserData)\n(false bool)"), false);
  assert.equal(nameIsTaken("(&(struct{...} gno.land/r/sys/users.UserData) *gno.land/r/sys/users.UserData)\n(true bool)"), true);
  assert.equal(nameIsTaken("(nil *gno.land/r/sys/users.UserData)"), false);
  assert.equal(lookalikeIsTaken('("" string)\n(false bool)'), false);
  assert.equal(lookalikeIsTaken('("nym-sampie001" string)\n(true bool)'), true);
  assert.equal(lookalikeIsTaken(null), false);
  assert.equal(parseString('("nym-other001" string)'), "nym-other001");
  assert.equal(parseString("(nil *gno.land/r/sys/users.UserData)"), "");
  assert.equal(registrationPrice("### [[Click here to register]](x)\nRegistration price: 0.000000 GNOT (0ugnot)\n"), 0);
  assert.equal(registrationPrice("Registration price: 1.500000 GNOT (1500000ugnot)"), 1_500_000);
  assert.equal(registrationPrice("Registration is paused."), null);
});

test("a package is asked for as Adena takes one", () => {
  const pkg = plan().packages[0];
  const fee = publishFee(pkg, params);
  assert.deepEqual(fee, { gasWanted: 72_000_000, gasFee: 86_400, maxDeposit: 14_000_000 });
  assert.deepEqual(publishRequest(pkg, ME, fee), {
    messages: [
      {
        type: "/vm.m_addpkg",
        value: {
          creator: ME,
          package: { name: "qrc", path: QRC, files: [{ name: "a.gno", body: "package qrc\n" }] },
          send: "",
          max_deposit: "14000000ugnot",
        },
      },
    ],
    gasFee: 86_400,
    gasWanted: 72_000_000,
    memo: "",
  });
});

test("a small package still gets room for its deposit", () => {
  assert.equal(publishFee({ bytes: 500 }, params).maxDeposit, 10_000_000);
});

test("a name is paid for only when it has a price", () => {
  const fee = registerFee(params);
  assert.deepEqual(fee, { gasWanted: 50_000_000, gasFee: 60_000, maxDeposit: 5_000_000 });
  const free = registerRequest("gno.land/r/sys/namereg/v0", "nym-sample001", ME, 0, fee);
  assert.equal(free.messages[0].value.send, "");
  assert.deepEqual(free.messages[0].value.args, ["nym-sample001"]);
  assert.equal(free.messages[0].value.func, "Register");
  const paid = registerRequest("gno.land/r/sys/namereg/v0", "nym-sample001", ME, 2_000_000, fee);
  assert.equal(paid.messages[0].value.send, "2000000ugnot");
});

test("nothing can be done before the wallet is there", () => {
  const model = derive(ready({ wallet: { present: true, account: null }, balance: null }));
  assert.equal(model.wallet.state, "disconnected");
  assert.equal(model.wallet.action, "connect");
  assert.equal(model.name.state, "waiting");
  assert.deepEqual(model.packages.map((pkg) => pkg.action), [null, null]);

  assert.equal(derive(ready({ wallet: { present: false, account: null } })).wallet.state, "absent");
  assert.equal(derive(ready({ wallet: { present: true, account: { address: ME, chainId: "gnoland1" } } })).wallet.action, "switch");
});

test("a wallet other than the expected one publishes nothing", () => {
  const model = derive(ready({ plan: plan({ account: OTHER }) }));
  assert.equal(model.wallet.state, "wrong-account");
  assert.equal(model.name.state, "waiting");
  assert.deepEqual(model.packages.map((pkg) => pkg.action), [null, null]);
});

test("the name comes before the packages", () => {
  const names = { enforced: true, paused: false, authorized: false, taken: false, price: 0, registrationPaused: false };
  const free = derive(ready({ names }));
  assert.equal(free.name.state, "free");
  assert.equal(free.name.action, "register");
  assert.equal(free.name.price, "");
  assert.deepEqual(free.packages.map((pkg) => pkg.action), [null, null]);

  assert.equal(derive(ready({ names: { ...names, price: 2_000_000 } })).name.price, "2 GNOT");
  assert.equal(derive(ready({ names: { ...names, taken: true } })).name.state, "taken");
  // A wallet that holds a name already cannot take this one.
  const other = derive(ready({ names: { ...names, holds: "nym-other001" } }));
  assert.equal(other.name.state, "other-name");
  assert.equal(other.name.held, "nym-other001");
  assert.equal(other.name.action, null);
  assert.deepEqual(other.packages.map((pkg) => pkg.action), [null, null]);
  assert.equal(derive(ready({ names: { ...names, holds: "" } })).name.state, "other-name");
  assert.equal(derive(ready({ names: { ...names, holds: null } })).name.state, "free");
  assert.equal(derive(ready({ names: { ...names, registrationPaused: true } })).name.state, "closed");
  assert.equal(derive(ready({ names: { ...names, paused: true } })).name.state, "paused");
  assert.equal(derive(ready({ names: { ...names, enforced: false } })).name.state, "open");
  assert.equal(derive(ready({ plan: plan({ namespace: ME }) })).name.state, "address");
});

test("a package waits for what it imports to be live", () => {
  const first = derive(ready());
  assert.equal(first.name.state, "owned");
  assert.deepEqual(first.packages.map((pkg) => pkg.action), ["publish", null]);
  assert.deepEqual(first.packages[1].waitingFor, ["qrc"]);
  assert.equal(first.reserve, "32 GNOT");
  assert.equal(first.short, false);

  const parked = derive(ready({ metas: { [QRC]: { path: QRC, status: "inert", creator: ME, height: 4321 }, [REGISTRY]: { path: REGISTRY, status: "absent" } } }));
  assert.equal(parked.packages[0].state, "parked");
  assert.equal(parked.packages[0].note, "Submitted in block 4,321");
  assert.equal(parked.packages[0].again, false);
  assert.deepEqual(parked.packages.map((pkg) => pkg.action), [null, null]);

  const live = derive(ready({ metas: { [QRC]: { path: QRC, status: "live", creator: ME }, [REGISTRY]: { path: REGISTRY, status: "absent" } } }));
  assert.equal(live.packages[0].state, "live");
  assert.equal(live.packages[0].match, "checking");
  assert.equal(live.packages[0].url, "https://gnoweb.example/p/nym-sample001/qrc/v1");
  assert.deepEqual(live.packages.map((pkg) => pkg.action), [null, "publish"]);
  assert.equal(live.reserve, "18 GNOT");
});

test("one step at a time", () => {
  const model = derive(ready({ busy: { step: QRC, phase: "wallet" } }));
  assert.equal(model.packages[0].busy, "wallet");
  assert.deepEqual(model.packages.map((pkg) => pkg.action), [null, null]);
});

test("a package parked by someone else is said to be", () => {
  const model = derive(ready({ metas: { [QRC]: { path: QRC, status: "inert", creator: OTHER, height: 9 }, [REGISTRY]: { path: REGISTRY, status: "absent" } } }));
  assert.equal(model.packages[0].state, "parked-other");
  assert.equal(model.packages[0].note, "Submitted by g1jg8m...vsqf5");
});

test("a parked package the network cannot approve says why", () => {
  const parked = (reason) => ({ [QRC]: { path: QRC, status: "inert", creator: ME, height: 9, reason, pending: true }, [REGISTRY]: { path: REGISTRY, status: "absent" } });
  assert.equal(derive(ready({ metas: parked("waiting for a package approver to enable it") })).packages[0].blocked, "");
  assert.equal(
    derive(ready({ metas: parked("no package approvers are configured on this chain") })).packages[0].blocked,
    "no package approvers are configured on this chain",
  );
});

test("a parked package is sent again only when asked for", () => {
  const metas = { [QRC]: { path: QRC, status: "inert", creator: ME, height: 9 }, [REGISTRY]: { path: REGISTRY, status: "absent" } };
  assert.equal(derive(ready({ metas, again: true })).packages[0].again, true);
  assert.equal(derive(ready({ metas, again: true, busy: { step: "name", phase: "wallet" } })).packages[0].again, false);
});

test("a wallet that cannot cover the deposits is warned", () => {
  assert.equal(derive(ready({ balance: 5_000_000n })).short, true);
});

test("done means live and the same source as on disk", () => {
  const metas = { [QRC]: { path: QRC, status: "live" }, [REGISTRY]: { path: REGISTRY, status: "live" } };
  const same = { [QRC]: { digest: "aa", state: "same", different: [] }, [REGISTRY]: { digest: "bb", state: "same", different: [] } };
  const done = derive(ready({ metas, matches: same }));
  assert.equal(done.done, true);
  assert.deepEqual(done.registry, { path: REGISTRY, url: "https://gnoweb.example/r/nym-sample001/registry/v1" });
  assert.equal(done.reserve, "");

  // A match made for an older version of the folder does not count.
  const stale = derive(ready({ metas, matches: { ...same, [QRC]: { digest: "old", state: "same", different: [] } } }));
  assert.equal(stale.done, false);
  assert.equal(stale.packages[0].match, "checking");

  const differs = derive(ready({ metas, matches: { ...same, [REGISTRY]: { digest: "bb", state: "different", different: ["r.gno"] } } }));
  assert.equal(differs.done, false);
  assert.deepEqual(differs.packages[1].different, ["r.gno"]);
});

test("problems on disk stop everything", () => {
  const model = derive(ready({ plan: plan({ problems: ["qrc: no gnomod.toml"] }) }));
  assert.deepEqual(model.problems, ["qrc: no gnomod.toml"]);
  assert.equal(model.name.state, "waiting");
  assert.deepEqual(model.packages.map((pkg) => pkg.action), [null, null]);
});
