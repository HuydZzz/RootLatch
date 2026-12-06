import { spawn } from "node:child_process";
import { createWriteStream } from "node:fs";

// The publicly known test mnemonic of gno.land (integration.DefaultAccount_Seed):
// its first account is the one an inert devchain lets approve packages.
const TEST_MNEMONIC =
  "source bonus chronic canvas draft south burst lottery vacant surface solve popular case indicate oppose farm nothing bullet exhibit title speed wink action roast";

/**
 * Starts gpao, the program that approves packages on the testnets of
 * gno.land (contribs/gpao in the gno repository), against an inert devchain.
 * It checks every package submitted from then on and enables those that
 * pass, as the first account of the chain. What it prints goes to logFile.
 * Resolves once it answers, with a way to ask it about a package and to
 * stop it.
 */
export async function startApprover(chain, { logFile, command = process.env.GPAO ?? "gpao", status = "127.0.0.1:8546" }) {
  const gnoroot = process.env.GNOROOT;
  if (gnoroot === undefined) throw new Error("GNOROOT must name the root of the gno repository for gpao");
  const log = createWriteStream(logFile);
  const child = spawn(
    command,
    ["-remote", chain.rpc, "-chain-id", chain.chainId, "-gno-root", gnoroot, "-status-listen", status, "-poll-interval", "500ms"],
    { stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, GPAO_MNEMONIC: TEST_MNEMONIC } },
  );
  child.stdout.pipe(log, { end: false });
  child.stderr.pipe(log, { end: false });
  let exited = null;
  child.once("exit", (code) => {
    exited = code;
  });
  child.once("error", (error) => {
    exited = error.message;
  });

  const stop = () => {
    if (exited !== null) return Promise.resolve();
    return new Promise((resolve) => {
      const force = setTimeout(() => child.kill("SIGKILL"), 10_000);
      child.once("exit", () => {
        clearTimeout(force);
        log.end();
        resolve();
      });
      child.kill("SIGINT");
    });
  };

  const started = Date.now();
  for (;;) {
    if (exited !== null) throw new Error(`gpao stopped (${exited}): see ${logFile}`);
    try {
      if ((await fetch(`http://${status}/status`)).ok) break;
    } catch {
      // Not listening yet.
    }
    if (Date.now() - started > 30_000) {
      await stop();
      throw new Error(`gpao did not answer within 30 seconds: see ${logFile}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }

  return {
    /** What gpao decided about a package: {path, status, reason}. */
    async verdict(pkgPath) {
      const response = await fetch(`http://${status}/status/${pkgPath}`);
      return response.json();
    },
    stop,
  };
}
