# Publish

A page, served on this machine, from which the RootLatch contracts are published to gno.land with a wallet in the browser.

The page builds each transaction from the files in `../contracts`, Adena signs it, and the page sends it to the chain. No key and no seed phrase leaves the wallet, and none passes through the server.

## Run it

```sh
node server.mjs --account g1...
```

Then open `http://localhost:3301` in the browser that has Adena.

`--account` makes the page refuse any other account of the wallet. Leave it out to publish from whichever account connects. The defaults are the Onyx testnet; `node server.mjs --help` lists the options for another chain.

Node 22 or later. There is nothing to install.

Publishing code to gno.land means agreeing to the Gno.land Network Interaction Terms and Contributor License Agreement ([TERMS.md](https://github.com/gnolang/gno/blob/master/TERMS.md) and [CLA.md](https://github.com/gnolang/gno/blob/master/CLA.md) in the gno repository). On a chain that requires it, the publishing address must sign the CLA first.

## What the page does

1. **Wallet.** Connects Adena and moves it to the chain.
2. **Name.** gno.land lets an address publish under its own address or under a name it holds. The page registers the name the `gnomod.toml` files use, when nobody holds it yet.
3. **Packages.** One transaction for each package, each after the packages it imports are live. On a chain that runs the `inert` code submission policy, as the testnets do, a package is parked until one of the chain's package approvers enables it. The page waits, shows `Live` once it is, and then checks file by file that the source on the chain is the source in this folder.

Where things stand is read from the chain every few seconds and nothing is kept in the browser, so the page can be closed and opened again at any point.

## What it costs

Measured on gno 1.8.1 with gas at 1 ugnot for 1000 gas and storage at 100 ugnot a byte, the values Onyx uses.

| Step | Gas fee | Storage deposit |
| --- | --- | --- |
| Register the name | 0.03 GNOT | 0.33 GNOT |
| `qrc` | 0.05 GNOT | 2.24 GNOT |
| `qrcsigner` | 0.03 GNOT | 0.54 GNOT |
| `qrcregistry` | 0.09 GNOT | 2.86 GNOT |
| `qrcadmin` | 0.05 GNOT | 1.38 GNOT |
| `qrcvault` | 0.05 GNOT | 1.78 GNOT |
| `qrcvault2` | 0.09 GNOT | 3.00 GNOT |

The chain locks the deposit of a package from the publishing wallet when the package is enabled, not when it is submitted: the wallet must still hold it then. For each package the page asks for a limit of four times the size of its source, 10 GNOT at least. The chain takes only what the package uses.

## What it checks first

The server reads the packages on every request and offers nothing when one of them would be refused by the chain or would publish something unintended: file names, `gnomod.toml`, package clauses, a single namespace, imports that are missing or circular, sources that are not plain ASCII, size.

## Replacing a parked package

A package that waits for approval can be replaced by the wallet that sent it. That is for a package that turned out wrong, so the button only shows at `http://localhost:3301/?resubmit`.

## Tests

```sh
node --test                 # the checks on packages and what the page shows
node ../e2e/publish.mjs     # the whole procedure in Chrome
```

The second one publishes the contracts to a chain on this machine that takes code the way the testnets do, with `gpao`, the program that approves packages on those testnets, enabling them. It needs `devchain` (`../go/cmd/devchain`) and `gpao` (`contribs/gpao` in the gno repository) on `PATH`, and `GNOROOT` naming the root of the gno repository. Before running it, run `npm ci && npm run build` in `../sdk` and `npm ci` in `../e2e`. Chrome must be installed, or named with `CHROME_PATH`.
