import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  QueryError,
  boundKey,
  fromBase64,
  latest,
  lookup,
  readBool,
  readInt,
  readString,
  stats,
  toBase64,
  unquoteGo,
} from "../src/index.js";

const RPC = "https://rpc.example/";
const REGISTRY = "gno.land/r/g1us8428u2a5satrlxzagqqa5m6vmuze025anjlj/qrcregistry/v1";
const ACCOUNT = "g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5";

/** strconv.Quote for the characters the tests use. */
function goQuote(text: string): string {
  return `"${text.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\n/g, "\\n")}"`;
}

function answer(data: string): unknown {
  return {
    jsonrpc: "2.0",
    id: 1,
    result: {
      response: {
        ResponseBase: { Error: null, Data: toBase64(new TextEncoder().encode(data)), Events: null, Log: "", Info: "" },
        Key: null,
        Value: null,
        Proof: null,
        Height: "0",
      },
    },
  };
}

function refusal(error: unknown, log: string): unknown {
  return { jsonrpc: "2.0", id: 1, result: { response: { ResponseBase: { Error: error, Data: null, Events: null, Log: log, Info: "" } } } };
}

/** A fetch that answers body and remembers what it was asked. */
function node(body: unknown, status = 200) {
  const asked: { url: string; path: string; data: string }[] = [];
  const fetch = (async (url: RequestInfo | URL, init?: RequestInit) => {
    const request = JSON.parse(String(init?.body)) as { method: string; params: { path: string; data: string } };
    assert.equal(request.method, "abci_query");
    asked.push({ url: String(url), path: request.params.path, data: new TextDecoder().decode(fromBase64(request.params.data)) });
    return new Response(typeof body === "string" ? body : JSON.stringify(body), { status });
  }) as typeof globalThis.fetch;
  return { fetch, asked };
}

const record = {
  account: ACCOUNT,
  rank: 1,
  registeredAt: 7,
  registeredTime: 1764806400,
  generation: 0,
  rotatedAt: 0,
  height: 6,
  rootSHA256: "11".repeat(32),
  rootKeccak256: "22".repeat(32),
  used: "0100000000000000",
  usedCount: 1,
};

describe("queries", () => {
  it("read an account the way the node prints it", async () => {
    const { fetch, asked } = node(answer(`(${goQuote(JSON.stringify(record))} string)`));
    const found = await lookup(RPC, REGISTRY, ACCOUNT, { fetch });
    assert.deepEqual(asked, [{ url: RPC, path: "vm/qeval", data: `${REGISTRY}.Lookup("${ACCOUNT}")` }]);
    assert.equal(found?.account, ACCOUNT);
    assert.equal(found?.usedCount, 1);
    assert.equal(found?.key, null);
  });

  it("read an account without commit", async () => {
    const { fetch } = node(answer('("null" string)'));
    assert.equal(await lookup(RPC, REGISTRY, ACCOUNT, { fetch }), null);
  });

  it("read the bound key", async () => {
    const key = Uint8Array.from({ length: 1952 }, (_, i) => i & 0xff);
    const withKey = node(answer(`(${goQuote(toBase64(key))} string)`));
    assert.deepEqual(await boundKey(RPC, REGISTRY, ACCOUNT, { fetch: withKey.fetch }), key);
    assert.equal(withKey.asked[0]?.data, `${REGISTRY}.KeyBase64("${ACCOUNT}")`);
    const without = node(answer('("" string)'));
    assert.equal(await boundKey(RPC, REGISTRY, ACCOUNT, { fetch: without.fetch }), null);
  });

  it("read the accounts that registered last", async () => {
    const list = [
      { account: ACCOUNT, rank: 2, height: 6, usedCount: 3, generation: 0, keyType: "ML-DSA-65" },
      { account: "g1us8428u2a5satrlxzagqqa5m6vmuze025anjlj", rank: 1, height: 6, usedCount: 0, generation: 0 },
    ];
    const { fetch, asked } = node(answer(`(${goQuote(JSON.stringify(list))} string)`));
    const found = await latest(RPC, REGISTRY, { fetch });
    assert.deepEqual(asked, [{ url: RPC, path: "vm/qeval", data: `${REGISTRY}.Latest()` }]);
    assert.deepEqual(
      found.map((entry) => [entry.rank, entry.usedCount, entry.keyType]),
      [
        [2, 3, "ML-DSA-65"],
        [1, 0, null],
      ],
    );
  });

  it("read the counts", async () => {
    const { fetch, asked } = node(answer("(12 int)\n(3 int)"));
    assert.deepEqual(await stats(RPC, REGISTRY, { fetch }), { accounts: 12, withKey: 3 });
    assert.equal(asked[0]?.data, `${REGISTRY}.Count()`);
  });

  it("never put anything but an address in an expression", async () => {
    const { fetch, asked } = node(answer('("null" string)'));
    for (const bad of [`${ACCOUNT}")`, 'g1") + Render("', ACCOUNT.toUpperCase()]) {
      await assert.rejects(lookup(RPC, REGISTRY, bad, { fetch }), RangeError);
      await assert.rejects(boundKey(RPC, REGISTRY, bad, { fetch }), RangeError);
    }
    assert.deepEqual(asked, []);
  });

  it("report what the node refused", async () => {
    // Shapes of real answers of the Onyx testnet.
    const missing = node(
      refusal(
        { "@type": "/vm.InvalidPkgPathError" },
        "--= Error =--\nData: vm.InvalidPkgPathError{abciError:vm.abciError{}}\nMsg Traces:\n" +
          "    0  /gnoroot/gno.land/pkg/sdk/vm/errors.go:89 - package not found: gno.land/r/nobody/qrcregistry/v1\nStack Trace:\n",
      ),
    );
    const refused = await lookup(RPC, REGISTRY, ACCOUNT, { fetch: missing.fetch }).catch((error: unknown) => error);
    assert.ok(refused instanceof QueryError);
    assert.equal(refused.message, "package not found: gno.land/r/nobody/qrcregistry/v1");
    assert.match(refused.log, /Msg Traces:/);
    const panicked = node(refusal({ "@type": "/abci.StringError", value: "gno.land/r/x:0:0: cannot use untyped Bigint:\n--- preprocess stack ---" }, ""));
    await assert.rejects(stats(RPC, REGISTRY, { fetch: panicked.fetch }), { message: /gno\.land\/r\/x:0:0: cannot use untyped Bigint:/ });
    const rpcError = node({ jsonrpc: "2.0", id: 1, error: { code: -32603, message: "Internal error" } });
    await assert.rejects(stats(RPC, REGISTRY, { fetch: rpcError.fetch }), { message: /the node refused the query: Internal error/ });
    const down = node("bad gateway", 502);
    await assert.rejects(stats(RPC, REGISTRY, { fetch: down.fetch }), { message: /HTTP status 502/ });
    const garbage = node("<html>");
    await assert.rejects(stats(RPC, REGISTRY, { fetch: garbage.fetch }), QueryError);
    const wrongShape = node(answer("(true bool)"));
    await assert.rejects(lookup(RPC, REGISTRY, ACCOUNT, { fetch: wrongShape.fetch }), QueryError);
  });
});

describe("printed results", () => {
  it("decode Go string literals", () => {
    assert.equal(unquoteGo('""'), "");
    assert.equal(unquoteGo(goQuote('{"a":"b\\c"}\nnext')), '{"a":"b\\c"}\nnext');
    assert.equal(unquoteGo('"\\x41\\101\\u00e9\\U0001F600\\t\\a\\\'"'), "AAé😀\t\x07'");
    assert.equal(unquoteGo('"\\xc3\\xa9 caf\\xc3\\xa9"'), "é café");
    assert.equal(unquoteGo('"già 😀"'), "già 😀");
    for (const bad of ["", '"', "abc", '"a"b"', '"\\q"', '"\\x4"', '"\\400"', '"\\U00110000"', '"a\nb"', '"\\"']) {
      assert.throws(() => unquoteGo(bad), SyntaxError, JSON.stringify(bad));
    }
  });

  it("are read by type", () => {
    assert.equal(readString('("a b" string)'), "a b");
    assert.equal(readInt("(-4 int)"), -4);
    assert.equal(readBool("(true bool)"), true);
    assert.equal(readBool("(false bool)"), false);
    assert.throws(() => readString("(1 int)"), QueryError);
    assert.throws(() => readInt('("1" string)'), QueryError);
    assert.throws(() => readInt("(99999999999999999999 int)"), QueryError);
    assert.throws(() => readBool("(1 int)"), QueryError);
  });
});
