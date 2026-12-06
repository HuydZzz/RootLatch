import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { Journal, Kit, MemoryStorage, NEW_KEY_TYPE, lookup, prepareBind, registerCall, sum, utf8 } from "@rootlatch/sdk";

/**
 * Starts the devchain command (go/cmd/devchain) and resolves once the
 * chain is ready, with what the command printed: chainId, rpc, registry,
 * signer and accounts. With inert, the chain takes new code as the testnets
 * of gno.land do, and starts without the contracts.
 */
export function startDevchain({ contracts, command = process.env.DEVCHAIN ?? "devchain", inert = false }) {
  return new Promise((resolve, reject) => {
    const args = ["-contracts", contracts, ...(inert ? ["-inert"] : [])];
    const child = spawn(command, args, { stdio: ["ignore", "pipe", "pipe"] });
    let errors = "";
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new Error("devchain was not ready within two minutes"));
    }, 120_000);
    child.stderr.on("data", (chunk) => {
      errors += chunk;
    });
    child.once("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.once("exit", (code) => {
      clearTimeout(timer);
      reject(new Error(`devchain stopped with code ${code}: ${errors.trim()}`));
    });
    createInterface({ input: child.stdout }).once("line", (line) => {
      clearTimeout(timer);
      const info = JSON.parse(line);
      resolve({
        ...info,
        registryOf: { chainID: info.chainId, path: info.registry },
        address(name) {
          const account = info.accounts.find((entry) => entry.name === name);
          if (account === undefined) throw new Error(`devchain has no account named ${name}`);
          return account.address;
        },
        stop: () => stop(child),
      });
    });
  });
}

function stop(child) {
  if (child.exitCode !== null || child.signalCode !== null) return Promise.resolve();
  return new Promise((resolve) => {
    const force = setTimeout(() => child.kill("SIGKILL"), 10_000);
    child.once("exit", () => {
      clearTimeout(force);
      resolve();
    });
    child.kill("SIGINT");
  });
}

async function post(url, body) {
  const response = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const answer = await response.json();
  if (!response.ok) throw new Error(answer.error ?? `${url} answered ${response.status}`);
  return answer;
}

/** Has the devchain signer sign a transaction asked for as Adena is; resolves with it, base64 encoded. */
export async function signTx(chain, request) {
  const answer = await post(`${chain.signer}/sign`, request);
  return answer.encodedTransaction;
}

/** Has the devchain signer sign and send a transaction; resolves with the result of broadcast_tx_commit. */
export function sendTx(chain, request) {
  return post(`${chain.signer}/send`, request);
}

/** Has the devchain signer sign a transaction and ask the chain what it would use; resolves with the gas. */
export async function estimateTx(chain, request) {
  const answer = await post(`${chain.signer}/estimate`, request);
  return answer.gasUsed;
}

/** The reason a broadcast_tx_commit result failed for, or null when it went through. */
export function failure(result) {
  for (const phase of [result.check_tx, result.deliver_tx]) {
    const base = phase?.ResponseBase;
    if (base?.Error) return base.Log || JSON.stringify(base.Error);
  }
  return null;
}

/** A transaction that makes one call to a realm, as a web page asks Adena for it. */
export function callRequest(caller, call, { gasWanted = 50_000_000, gasFee = 100_000, maxDeposit = 50_000_000 } = {}) {
  return {
    messages: [
      {
        type: "/vm.m_call",
        value: {
          caller,
          send: "",
          max_deposit: `${maxDeposit}ugnot`,
          pkg_path: call.pkgPath,
          func: call.func,
          args: call.args,
        },
      },
    ],
    gasFee,
    gasWanted,
    memo: "",
  };
}

/** Entropy that is the same on every run, so that the recovery words are too. */
export function sampleEntropy(label) {
  return sum("sha256", utf8(`RootLatch devchain sample: ${label}`));
}

/** Registers the first commit of an account, sent by the account itself. Resolves with its kit. */
export async function register(chain, account, entropy, height = 6) {
  const id = { chainID: chain.chainId, registry: chain.registry, account, generation: 0 };
  const kit = Kit.derive(entropy, id, height);
  const result = await sendTx(chain, callRequest(account, registerCall(chain.registryOf, account, kit)));
  const reason = failure(result);
  if (reason !== null) throw new Error(`registering ${account}: ${reason}`);
  return kit;
}

/**
 * Binds an ML-DSA-65 key to account count times, each call sent by sender
 * and signed with the lowest one-time key left: a way to spend keys.
 * Resolves with the record after the last one.
 */
export async function bind(chain, { sender, account, kit, key, count = 1 }) {
  let record = await lookup(chain.rpc, chain.registry, account);
  for (let i = 0; i < count; i++) {
    // A journal of its own for each call: one journal would take the same
    // request again for a retry of the first, and give back its key.
    const prepared = prepareBind({
      registry: chain.registryOf,
      record,
      kit,
      journal: new Journal(new MemoryStorage()),
      keyType: NEW_KEY_TYPE,
      key,
      strategy: "lowest",
    });
    const reason = failure(await sendTx(chain, callRequest(sender, prepared.call)));
    if (reason !== null) throw new Error(`binding a key to ${account}: ${reason}`);
    record = await spent(chain, account, record.usedCount + 1);
  }
  return record;
}

/** Waits until the registry shows count keys of account spent, and resolves with its record. */
async function spent(chain, account, count) {
  for (let attempt = 0; attempt < 50; attempt++) {
    const record = await lookup(chain.rpc, chain.registry, account);
    if (record.usedCount >= count) return record;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`the registry does not show ${count} keys of ${account} spent`);
}
