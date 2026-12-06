import type { Registry } from "@rootlatch/sdk";

/**
 * The chain the app talks to. Gno.land is the first chain RootLatch supports;
 * everything chain specific is gathered here and in the wallet adapter.
 *
 * Every value can be set at build time with a NEXT_PUBLIC_ variable, which is
 * how the same code runs against a local node and against the testnet.
 */
export interface Network {
  /** Chain ID the wallet must be on, for instance "onyx-1". */
  chainId: string;
  /** Name shown to people, in the wallet card and the network switch. */
  name: string;
  /** JSON-RPC endpoint of a node, for read-only queries. */
  rpc: string;
  /** Package path of the registry realm. */
  registry: string;
  /** gnoweb, where the registry and its account pages can be read. */
  gnoweb: string;
  /** Block explorer, for transactions. Empty when there is none. */
  explorer: string;
}

function env(value: string | undefined, fallback: string): string {
  return value !== undefined && value.trim() !== "" ? value.trim() : fallback;
}

export const network: Network = {
  chainId: env(process.env.NEXT_PUBLIC_CHAIN_ID, "onyx-1"),
  name: env(process.env.NEXT_PUBLIC_CHAIN_NAME, "Gno.land testnet"),
  rpc: env(process.env.NEXT_PUBLIC_RPC_URL, "https://rpc.onyx.testnets.gno.land:443"),
  registry: env(process.env.NEXT_PUBLIC_REGISTRY_PATH, "gno.land/r/nym-rootlatch001/qrcregistry/v1"),
  gnoweb: env(process.env.NEXT_PUBLIC_GNOWEB_URL, "https://onyx.testnets.gno.land"),
  explorer: env(process.env.NEXT_PUBLIC_EXPLORER_URL, "https://gnoscan.io"),
};

export const registry: Registry = { chainID: network.chainId, path: network.registry };

/** The part of a package path gnoweb puts after its host. */
function webPath(pkgPath: string): string {
  return pkgPath.replace(/^gno\.land/, "");
}

/** The public page of an account on gnoweb, written by the registry itself. */
export function accountPageUrl(account: string): string {
  return `${network.gnoweb}${webPath(network.registry)}:${account}`;
}

/** The home page of the registry on gnoweb. */
export function registryPageUrl(): string {
  return `${network.gnoweb}${webPath(network.registry)}`;
}

/**
 * An account in the block explorer, with its transactions, or its page on
 * gnoweb when there is no explorer. Gnoscan keeps /accounts for its list of
 * accounts and shows one at /account/<address>.
 */
export function accountExplorerUrl(account: string): string {
  if (network.explorer === "") return accountPageUrl(account);
  const query = new URLSearchParams({ chainId: network.chainId });
  return `${network.explorer}/account/${account}?${query.toString()}`;
}

/** A transaction in the block explorer (gnoscan takes its base64 hash), or null without one. */
export function transactionUrl(hash: string): string | null {
  if (network.explorer === "" || hash === "") return null;
  const query = new URLSearchParams({ txhash: hash, chainId: network.chainId });
  return `${network.explorer}/transactions/details?${query.toString()}`;
}
