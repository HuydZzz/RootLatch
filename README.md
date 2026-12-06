# RootLatch

Built on [Gno.land](https://gno.land)

RootLatch gives a blockchain account a second way in: 64 one-time keys built only from hash functions, registered while the account's usual key is still safe. If a quantum computer ever breaks the usual key, the one-time keys can still name a new, quantum-safe key for the account. Nobody else can.

Gno.land is the first chain RootLatch supports. The protocol underneath, the Quantum Recovery Commit, does not depend on any one chain.

The app runs at [rootlatch.vercel.app](https://rootlatch.vercel.app), on the Gno.land testnet.

## The problem

On Gno.land, as on most chains, an account answers to a single elliptic-curve key (secp256k1). The account's public key goes on chain with its first transaction and stays there. Shor's algorithm, run on a large enough quantum computer, works out a private key from its public key. The chain would then accept the attacker's signatures as the owner's, and nothing on chain could tell them apart.

In 2026, Google Quantum AI estimated that breaking a secp256k1 key would take fewer than 500,000 physical qubits running for minutes ([IACR ePrint 2026/625](https://eprint.iacr.org/2026/625)), about 20 times fewer than earlier estimates ([Google Research](https://research.google/blog/safeguarding-cryptocurrency-by-disclosing-quantum-vulnerabilities-responsibly/)). No machine of that size was publicly known at the time.

New post-quantum key types help only the owners who can still prove that an account is theirs. That proof has to be in place before the old key falls, and it has to rest on something a quantum computer cannot forge.

The gno.land [LAWS](https://github.com/gnolang/gno/blob/master/docs/LAWS.md), in their Quantum Proof Cryptography Roadmap for user accounts, ask for exactly that:

> Determine a protocol to register each account with two Merkle tree hash commits of at least 64 distinct Lamport signature public keys with one commit using only the sha256 hash function and the other commit using a different hash function family such as sha3 (Quantum Recovery Commit) that can be used to securely register/sign-for at least 64 new arbitrary (e.g. quantum-proof) public key bytes of any length determined in the future (e.g. after "D-day") for each commit.

The same advisory roadmap calls for requiring the registration system for all validators and new user accounts, and lets GovDAO, by supermajority, freeze accounts that have no Quantum Recovery Commit once a quantum threat is demonstrated. RootLatch implements that protocol, with a registry on Gno.land, a client library and an app.

## How it works

1. **Recovery words.** The app draws 32 bytes of entropy on the device and shows them as 24 words of the BIP-39 English list. They are a secret of their own, kept apart from the wallet's seed phrase.
2. **Register.** From the words, the app derives two trees of 64 Lamport one-time keys, one hashed only with SHA-256 and the other only with Keccak-256. One ordinary transaction from the wallet stores the two Merkle roots in the registry. The roots reveal nothing about the keys.
3. **Bind.** If the usual key is ever broken, the owner enters the 24 words and signs a request with the one-time key of the same number in each tree. The request names a new public key for the account: by default an ML-DSA-65 key (FIPS 204), derived from the same words. Any wallet can send the request and pay its fee. Whoever broke the usual key cannot produce these signatures.
4. **Renew.** Each one-time key signs once. Before they run out, one of them signs a rotation to two fresh trees.

A realm can also accept a one-time signature as the account's approval of a request of its own (Authorize), for instance a vault that lets its owner move funds with the recovery keys alone.

### What protects the second way in

- **Two hash families.** Every request needs a valid signature from both trees, so breaking SHA-256 or Keccak-256 alone is not enough. Each tree is built with its own function only, from a seed derived with the other tree's function.
- **Signatures bound to one commit.** Every signed message opens with the domain `QuantumRecoveryCommit/v1` and carries the commit ID: chain ID, registry path, account and generation. A signature made for one commit is worthless for any other.
- **Spent keys stay spent.** Once a request signed with a one-time key has gone through, the registry refuses that key forever, and a rotation can never bring back a root the account has used before.
- **Only the one-time keys can change a commit.** The usual key registers the commit once. From then on, replacing it takes a rotation signed by the one-time keys.
- **Nothing secret on chain.** For each account the chain holds its roots, current and retired, the record of spent keys and the bound public key. The words and the keys are worked out in the browser and stay on the device. A one-time key shows on chain only in the request it signs.
- **No owner.** The registry has no administrator and no setting that can change after deployment.
- **A journal on each device.** Before signing, the app records which one-time key it is about to use, so that a key never signs two different requests from the same device.

The full specification, with byte layouts and the key derivation, is in [docs/PROTOCOL.md](docs/PROTOCOL.md).

## Deployed on the Gno.land testnet

RootLatch runs on Onyx (`onyx-1`), the Gno.land testnet.

| Package | Path | Published at block |
| --- | --- | --- |
| Proof check | [`gno.land/p/nym-rootlatch001/qrc/v1`](https://onyx.testnets.gno.land/p/nym-rootlatch001/qrc/v1) | [1,650,609](https://gnoscan.io/transactions/details?txhash=LIPJbiEPZRFMF%2F4cNb3A8qfIJA164p3PC1OucS6ZI8k%3D&chainId=onyx-1) |
| Reference signer | [`gno.land/p/nym-rootlatch001/qrcsigner/v1`](https://onyx.testnets.gno.land/p/nym-rootlatch001/qrcsigner/v1) | [1,650,628](https://gnoscan.io/transactions/details?txhash=a9bQbCR72z6EQ9qNHv1g4p%2F0NPTeo8GaWysxefvqxzM%3D&chainId=onyx-1) |
| Registry | [`gno.land/r/nym-rootlatch001/qrcregistry/v1`](https://onyx.testnets.gno.land/r/nym-rootlatch001/qrcregistry/v1) | [1,650,652](https://gnoscan.io/transactions/details?txhash=5sU60kOSIfD1mHOrdqLZAlgFt150UYtYOsJ5LdMoGG8%3D&chainId=onyx-1) |

The registry writes its own pages on gnoweb: its home page lists the latest registrations, and `/r/nym-rootlatch001/qrcregistry/v1:<address>` shows one account.

## Repository

| Folder | What it holds |
| --- | --- |
| `contracts/` | The three Gno packages and their tests: `qrc` checks proofs and lays out the signed messages, `qrcsigner` derives keys and signs (off chain), `qrcregistry` is the registry realm. |
| `go/` | `qrc` and `qrcsigner` built as Go, generated from the Gno sources; tests that run Register, Bind, Rotate and Authorize as real transactions on an in-memory gno.land node and report what each step costs; the test that writes and checks `vectors/v1.json`; and `devchain`, a local chain for trying the app. |
| `sdk/` | `@rootlatch/sdk`, the TypeScript library the app uses: recovery words, key derivation, signing, proof checks, registry reads and the journal of spent keys. |
| `web/` | The web app (Next.js, static export) with the Adena wallet: Protect, Recover, Renew keys, My account and Look up. |
| `e2e/` | Every flow of the app run in Chrome against `devchain`, with a stand-in for the wallet, and a read-only check of the app against Onyx. |
| `publish/` | A page served on the local machine that publishes the contracts with Adena. |
| `vectors/` | `v1.json`, the test vectors another implementation can check itself against. |
| `docs/` | `PROTOCOL.md`, the Quantum Recovery Commit v1 specification. |

## Run it

Requirements: Go 1.25.9 or later, Node 22.18 or later (23.6 or later on the 23 line), the `gno` command of gno v1.8.1, and Chrome for the browser tests.

The Go module fetches gno v1.8.1 by itself. For the `gno` command, check out github.com/gnolang/gno at tag `v1.8.1` and run `make install.gno` there: the command it installs knows where that checkout is.

From the repository root:

```sh
(cd contracts && gno test ./...)                                 # the contracts
(cd go && go test ./...)                                         # Go build, test vectors, costs on an in-memory node
(cd sdk && npm ci && npm test)                                   # the library
(cd sdk && npm run build) && (cd web && npm ci && npm run build) # the web app, built for Onyx into web/out
```

The browser tests in `e2e/` need Chrome and the `devchain` command: build it with `go build ./cmd/devchain` in `go/`, then put it on `PATH` or name it with `DEVCHAIN`. Run `npm ci` in `e2e/` first; `npm run build:web` there then builds the app for that local chain. Each script explains at its top how to run it.

## Costs

Measured with real transactions on an in-memory gno.land node, gno v1.8.1 (`go test -run OnChain -v .` in `go/`):

| Step | Gas used | Storage added |
| --- | --- | --- |
| Register, 64 keys | 6.3 to 6.7 million | 3,966 to 4,638 bytes |
| Bind an ML-DSA-65 key (1,952 bytes) | 16.4 million | 2,330 bytes |
| Rotate to 64 new keys | 17.2 million | 373 bytes |
| Replace a 32-byte bound key with an ML-DSA-87 key (2,592 bytes) | 16.5 million | 2,560 bytes |
| Register, 65,536 keys | 7.4 million | 12,832 bytes |
| Authorize, called from a realm | 17.0 million | 35 bytes |

At the prices Onyx uses, 1 ugnot for 1,000 gas and 100 ugnot for each stored byte, registering 64 keys burns gas worth 0.0063 to 0.0067 GNOT and locks 0.40 to 0.46 GNOT of storage deposit. The deposit stays with the commit. A transaction pays the gas fee it offers: the app offers about 0.013 GNOT, for 11 million gas. With 64 keys, a Bind, Rotate or Authorize transaction carries two proofs of 16,576 bytes each.

## Limits of v1

- **The chain has to accept the new key.** The registry records the bound key. For that key to sign transactions for the account, the chain itself must support the key type and let the account switch to it. Post-quantum account keys are still under discussion for Gno.land ([gnolang/gno#6572](https://github.com/gnolang/gno/issues/6572)).
- **Register while the usual key is safe.** An account registers once, with its usual key. Whoever already holds that key could register a commit of their own first.
- **Registration is final.** A commit can never be corrected or withdrawn, and the registry does not check that the roots come from a kit. The app and the library derive both roots and the height from the words and check them before sending.
- **Lost words cannot be replaced.** Only the one-time keys made from them can renew a commit, and an account cannot register twice, so lost words close this way in for good. While the words are known, a rotation can move the commit to keys made from new words; the app always renews from the same words.
- **64 one-time keys per commit in the app.** The registry accepts 64 to 65,536; the app registers and renews with 64. Each key signs once. Renew before they run out, and keep the last key for a rotation: a commit whose keys are all spent can do nothing more.
- **Signed requests do not expire.** A signed request stays valid until its key is spent or the account rotates, and requests take effect in the order they land. To replace a bound key while an older request may still be pending, rotate first.
- **Approvals from Authorize do not expire either.** A realm that accepts them must put a deadline and a nonce in its payload and check both.
- **A signature counts as spent once it leaves the wallet.** A failed transaction still makes its signature public, so that key must never sign anything else. The app's journal enforces this on each device. A device restored from the words does not know what another device signed: it picks keys at random and should rotate soon.
- **Keys up to 64 KiB.** Bind accepts public keys of 1 to 65,536 bytes. A larger key can be bound as a digest, under a label that says so.
- **Keys follow the chain ID.** The keys of a generation are derived with the chain ID in force when the generation began.
- **The sender pays the deposit.** Whoever sends a Bind or Rotate pays the storage deposit of the bytes it adds and receives the refund of the bytes it frees.

## Status and roadmap

| Live on Onyx | Tested locally | In progress | Next |
| --- | --- | --- | --- |
| The packages `qrc`, `qrcsigner` and `qrcregistry`.<br>The registry's pages on gnoweb.<br>The web app at rootlatch.vercel.app, reading the registry (home page, latest registrations, look-up), checked in Chrome. | Register, Bind, Rotate and Authorize (called from a realm) as real transactions on an in-memory gno.land node, with measured costs.<br>Every flow of the web app in Chrome against a local chain, with a wallet stand-in. | First commits registered on Onyx.<br>The app's own domain. | Gno.land mainnet.<br>A vault realm built on Authorize.<br>Other chains, from the same protocol. |

## License

The Gno packages in `contracts/` are published on Gno.land networks and licensed under the GNO Network General Public License, version 6 or later, with its Strong Attribution terms: see [contracts/LICENSE.md](contracts/LICENSE.md). The rest of the repository is licensed under the [Apache License 2.0](LICENSE).

As those terms require, the web app (`web/`) and the publishing page (`publish/`), and any work based on them, may be deployed or operated only if the notice "Built on Gno.land", with an active link to https://gno.land, stays readily visible to their users. See [NOTICE](NOTICE).

Third-party code, icons, fonts and animations keep their own licenses: see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

The RootLatch name and logo, and the images, videos and app icons in `web/public`, are not covered by either license. All rights reserved.

---

RootLatch is an independent project, not affiliated with Gno.land.
