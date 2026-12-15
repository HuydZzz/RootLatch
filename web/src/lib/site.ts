import { network } from "./network";

/**
 * Where the site is served, which depends on the network. Link previews need
 * absolute addresses, so the picture a shared link shows is given under this
 * one. Set NEXT_PUBLIC_SITE_URL at build time to serve the site somewhere else.
 */
export const siteUrl = network.site;

/**
 * Where the source code of RootLatch can be read: the footer of the landing
 * page links to it. Set NEXT_PUBLIC_REPOSITORY_URL at build time to point
 * somewhere else.
 */
export const repositoryUrl =
  (process.env.NEXT_PUBLIC_REPOSITORY_URL ?? "").trim() || "https://github.com/HuydZzz/RootLatch";

/**
 * Where the project's docs are read, for the top bar of the landing page. Set
 * NEXT_PUBLIC_DOCS_URL once the docs have a site of their own; until then the
 * README in the repository stands in for them.
 */
export const docsUrl = (process.env.NEXT_PUBLIC_DOCS_URL ?? "").trim() || `${repositoryUrl}#readme`;

/** Docs on another site open in a new tab. */
export const docsExternal = /^https?:\/\//.test(docsUrl);

/**
 * Where "Built on Gno.land" leads. Code published on gno.land comes under the
 * GNO Network General Public License, whose strong attribution terms ask any
 * interface built on the network to show that notice with a live link.
 */
export const attributionUrl = "https://gno.land";
