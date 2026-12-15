# The practice chain

The page [Rob this vault](https://rootlatch.xyz/rob/) hands you the owner's wallet key and asks you to empty a vault that holds 5 GNOT. Nothing in it is acted out: the page runs a whole Gno.land chain, and each move is a signed transaction that the contracts accept or refuse.

This folder is that chain. It puts together the application of a gno.land v1.9.0 node (`gnoland.NewAppWithOptions`), the code that runs the blocks of mainnet, and drives it directly, block by block. Compiled to WebAssembly, it starts in a few seconds in a browser tab and goes away with it. No server and no wallet extension are needed.

## What is the same as on mainnet

- **The contracts.** Genesis publishes the registry, the vault and the two packages they import under their mainnet paths. Their files are the ones in `contracts/`, and the page asks a mainnet node for the same files and compares them.
- **The release.** Mainnet moved to gno v1.9.0 on 15 December 2026, and this chain did the same day. The page asks a mainnet node which release it runs, and says so when it is this one.
- **The rules.** Every transaction is signed with a secp256k1 key and checked. Gas is metered, storage deposits are taken, and a block has mainnet's limits. A refusal shown on the page is the contract's own message.
- **The second key.** The page derives the owner's one-time keys from 24 words, and signs the stop and the withdrawal with the library and the code the app uses.

## What is not

- There is one node, so no consensus, no peers and no database on disk. `stub/` holds stand-ins for the packages a page has no use for, each with the reason at its top.
- Packages of the Gno standard library that the contracts do not use are left empty. A chain loads the whole library each time it starts, which would take about twice as long.
- Its GNOT comes from a faucet of its own and is worth nothing. Its chain ID is `practice-1`, so a signature made there is worth nothing on any other chain.
- Its clock can be moved: "Skip the wait" makes the next block two minutes later.

## Build it

Go 1.25.9 and Node 22 are enough. Go fetches gno v1.9.0 by itself.

```sh
go test ./...            # robs the vault, stops the robbery, and robs it while nobody looks
node build.mjs           # writes what the page runs into ../web
node build.mjs --check   # builds again and compares, and writes nothing
```

Go makes the same file from the same sources on any machine, so anyone can check that the page runs this code. The SHA-256 of `chain.wasm` is in [`web/src/features/rob/chain.ts`](../web/src/features/rob/chain.ts), and the tests compare the whole file on each push.

| File | What it does |
| --- | --- |
| `chain.go` | The chain: genesis, wallets, signed transactions, blocks and queries. |
| `main_js.go` | Hands the chain to the page as five functions that take and return JSON. |
| `bundle.go` | Gathers the packages genesis publishes, and names what they use of the Gno standard library. |
| `chain_test.go` | Plays every move of the page and checks the contracts' answers. |
| `build.mjs` | Builds the files the web app serves, with the licenses of all that is in them. |

On the page's side, in `web/src/features/rob/`: `worker.ts` runs the chain in a thread of its own, `node.ts` fetches and drives it, and `robbery.ts` is the story, move by move.

## License

The chain links gno, so this folder comes under the GNO Network General Public License, version 6 or later, with its Strong Attribution terms: see [LICENSE.md](LICENSE.md). The packages linked into it keep their own licenses, which the site serves at `/practice/licenses.txt`.
