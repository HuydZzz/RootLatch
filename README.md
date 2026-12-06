![RootLatch: quantum-safe recovery for blockchain accounts](docs/images/banner.png)

Built on [Gno.land](https://gno.land)

RootLatch gives a blockchain account a second way in: 64 one-time keys built only from hash functions, registered while the account's usual key is still safe. If a quantum computer ever breaks the usual key, the one-time keys can still name a new, quantum-safe key for the account. Nobody else can.

Gno.land is the first chain RootLatch supports. The protocol underneath, the Quantum Recovery Commit, does not depend on any one chain.

The app runs at [rootlatch.xyz](https://rootlatch.xyz), on the Gno.land testnet.

[How it works](#how-it-works) · [Try it](#try-it) · [Deployed on the testnet](#deployed-on-the-gnoland-testnet) · [Tested](#tested) · [Run it](#run-it) · [Specification](docs/PROTOCOL.md)

## The problem

On Gno.land, as on most chains, an account answers to a single elliptic-curve key (secp256k1). The account's public key goes on chain with its first transaction and stays there. Shor's algorithm, run on a large enough quantum computer, works out a private key from its public key. The chain would then accept the attacker's signatures as the owner's, and nothing on chain could tell them apart.

In 2026, Google Quantum AI estimated that breaking a secp256k1 key would take fewer than 500,000 physical qubits running for minutes ([IACR ePrint 2026/625](https://eprint.iacr.org/2026/625)), about 20 times fewer than earlier estimates ([Google Research](https://research.google/blog/safeguarding-cryptocurrency-by-disclosing-quantum-vulnerabilities-responsibly/)). No machine of that size was publicly known at the time.

New post-quantum key types help only the owners who can still prove that an account is theirs. That proof has to be in place before the old key falls, and it has to rest on something a quantum computer cannot forge.

The gno.land [LAWS](https://github.com/gnolang/gno/blob/master/docs/LAWS.md), in their Quantum Proof Cryptography Roadmap for user accounts, ask for exactly that:

> Determine a protocol to register each account with two Merkle tree hash commits of at least 64 distinct Lamport signature public keys with one commit using only the sha256 hash function and the other commit using a different hash function family such as sha3 (Quantum Recovery Commit) that can be used to securely register/sign-for at least 64 new arbitrary (e.g. quantum-proof) public key bytes of any length determined in the future (e.g. after "D-day") for each commit.

The same advisory roadmap calls for requiring the registration system for all validators and new user accounts, and lets GovDAO, by supermajority, freeze accounts that have no Quantum Recovery Commit once a quantum threat is demonstrated. RootLatch implements that protocol, with a registry on Gno.land, a client library and an app.

## How it works

![From 24 recovery words to two trees of 64 one-time keys, whose two roots go on chain. Later the words can recover the account, renew its keys or authorize a request.](docs/images/how-it-works.png)

1. **Recovery words.** The app draws 32 bytes of entropy on the device and shows them as 24 words of the BIP-39 English list. They are a secret of their own, kept apart from the wallet's seed phrase.
2. **Register.** From the words, the app derives two trees of 64 Lamport one-time keys, one hashed only with SHA-256 and the other only with Keccak-256. One ordinary transaction from the wallet stores the two Merkle roots in the registry. The roots reveal nothing about the keys.
3. **Bind.** If the usual key is ever broken, the owner enters the 24 words and signs a request with the one-time key of the same number in each tree. The request names a new public key for the account: by default an ML-DSA-65 key (FIPS 204), derived from the same words. Any wallet can send the request and pay its fee. Whoever broke the usual key cannot produce these signatures.
4. **Renew.** Each one-time key signs once. Before they run out, one of them signs a rotation to two fresh trees.

A realm can also accept a one-time signature as the account's approval of a request of its own (Authorize). `contracts/qrcvault` is an example: a vault for GNOT that only the account's one-time keys can open, so whoever breaks the usual key cannot empty it.

### How the parts fit

![On the device: the 24 words, the keys worked out from them, the journal of spent keys and the library. On Gno.land: p/qrc checks proofs, r/qrcregistry keeps each account's commit, and r/qrcvault is an example realm. One request carries two proofs, 33 KB, and any wallet can send it.](docs/images/architecture.png)

The words, and every key made from them, are worked out and used on the device. The chain holds the roots and checks each request against them, with nothing more than SHA-256 and Keccak-256.

### What protects the second way in

- **Two hash families.** Every request needs a valid signature from both trees, so breaking SHA-256 or Keccak-256 alone is not enough. Each tree is built with its own function only, from a seed derived with the other tree's function.
- **Signatures bound to one commit.** Every signed message opens with the domain `QuantumRecoveryCommit/v1` and carries the commit ID: chain ID, registry path, account and generation. A signature made for one commit is worthless for any other.
- **Spent keys stay spent.** Once a request signed with a one-time key has gone through, the registry refuses that key forever, and a rotation can never bring back a root the account has used before.
- **Only the one-time keys can change a commit.** The usual key registers the commit once. From then on, replacing it takes a rotation signed by the one-time keys.
- **Nothing secret on chain.** For each account the chain holds its roots, current and retired, the record of spent keys and the bound public key. The words and the keys are worked out in the browser and stay on the device. A one-time key shows on chain only in the request it signs.
- **No owner.** The registry has no administrator and no setting that can change after deployment.
- **A journal on each device.** Before signing, the app records which one-time key it is about to use, so that a key never signs two different requests from the same device.

The full specification, with byte layouts and the key derivation, is in [docs/PROTOCOL.md](docs/PROTOCOL.md).

## Try it

The app needs a browser with the [Adena](https://www.adena.app/) wallet extension, and test GNOT on the Gno.land testnet.

![The app: register 64 recovery keys, send a recovery that binds an ML-DSA-65 key, and renew to 64 new keys.](docs/images/app.png)

1. Install Adena, and create an account in it or use one you have.
2. Get test GNOT for that account at [faucet.gno.land](https://faucet.gno.land). Protecting an account takes about 0.5 GNOT, most of it a storage deposit that stays with the commit.
3. Open [rootlatch.xyz](https://rootlatch.xyz) and connect Adena. The app asks Adena to switch to the testnet, and to add it first if it is missing.
4. **Protect my account.** Write the 24 words down, check a few of them, then approve the transaction in Adena.
5. **Recover** and **Renew keys** start from the 24 words, and any wallet can pay for them. Recover names a new key for the account; Renew replaces the one-time keys with fresh ones.
6. **Vault.** Deposit GNOT from the protected account. Taking it out takes the 24 words, and any wallet can send the withdrawal; the account's own key cannot do it.

## Deployed on the Gno.land testnet

RootLatch runs on Onyx (`onyx-1`), the Gno.land testnet.

| Package | Path | Published at block |
| --- | --- | --- |
| Proof check | [`gno.land/p/nym-rootlatch001/qrc/v1`](https://onyx.testnets.gno.land/p/nym-rootlatch001/qrc/v1) | [1,650,609](https://gnoscan.io/transactions/details?txhash=LIPJbiEPZRFMF%2F4cNb3A8qfIJA164p3PC1OucS6ZI8k%3D&chainId=onyx-1) |
| Reference signer | [`gno.land/p/nym-rootlatch001/qrcsigner/v1`](https://onyx.testnets.gno.land/p/nym-rootlatch001/qrcsigner/v1) | [1,650,628](https://gnoscan.io/transactions/details?txhash=a9bQbCR72z6EQ9qNHv1g4p%2F0NPTeo8GaWysxefvqxzM%3D&chainId=onyx-1) |
| Registry | [`gno.land/r/nym-rootlatch001/qrcregistry/v1`](https://onyx.testnets.gno.land/r/nym-rootlatch001/qrcregistry/v1) | [1,650,652](https://gnoscan.io/transactions/details?txhash=5sU60kOSIfD1mHOrdqLZAlgFt150UYtYOsJ5LdMoGG8%3D&chainId=onyx-1) |
| Example vault | [`gno.land/r/nym-rootlatch001/qrcvault/v1`](https://onyx.testnets.gno.land/r/nym-rootlatch001/qrcvault/v1) | [1,666,397](https://gnoscan.io/transactions/details?txhash=yu7noNjHKkw5qogxIcqlSZH5oyO5mHAhCc2CSnoeANQ%3D&chainId=onyx-1) |

The registry writes its own pages on gnoweb: its home page lists the latest registrations, and `/r/nym-rootlatch001/qrcregistry/v1:<address>` shows one account. The vault does the same: its home page shows what it holds in all, and `/r/nym-rootlatch001/qrcvault/v1:<address>` what it holds for one account.

On 6 December 2026 an account was protected, recovered and renewed on Onyx with the app and the Adena wallet, and then used the example vault:

| Step | Block | Gas used |
| --- | --- | --- |
| Register, 64 keys | [1,664,489](https://gnoscan.io/transactions/details?txhash=V%2FJoR%2F9RK5H%2FB6HKKUxfIdE9ECdRPaNPWghOfoL%2BIH4%3D&chainId=onyx-1) | 6,291,213 |
| Bind an ML-DSA-65 key, sent and paid for by another wallet | [1,664,578](https://gnoscan.io/transactions/details?txhash=JK6n91B97ERiKyqtMNxYrLgZNctZjvSpGQPvUM9UinA%3D&chainId=onyx-1) | 16,351,557 |
| Rotate to 64 new keys | [1,664,605](https://gnoscan.io/transactions/details?txhash=9JanYpqtgDDeWlwdXEhuDqRWMqto4e8cWzLnQi1RcQY%3D&chainId=onyx-1) | 17,223,068 |
| Vault: deposit 1 GNOT | [1,666,509](https://gnoscan.io/transactions/details?txhash=bzsPgnxMejWSsVTk5EM1kM6MC83umVyQ%2B223R4qkYoA%3D&chainId=onyx-1) | 12,005,698 |
| Vault: withdraw 0.5 GNOT, approved with a one-time key | [1,666,528](https://gnoscan.io/transactions/details?txhash=pgMpTwsowv3%2F0%2F9kTLRNYNmsz4iVj99LNlJdS4h3zp8%3D&chainId=onyx-1) | 24,392,956 |

## Tested

Each layer has its own tests, and the whole protocol has run on Onyx with a real wallet.

| Layer | What the tests check |
| --- | --- |
| **The Gno packages**<br>45 tests | Proof checks and their gas, the signed messages, key derivation and signing, and the rules of the registry and of the example vault. |
| **A gno.land node, in memory**<br>7 tests | Register, Bind, Rotate, Authorize and the example vault as real transactions, with what each step costs; the test vectors; and that the Go packages match the Gno packages as they stand. |
| **The library**<br>64 tests | Recovery words against the BIP-39 test vectors, the ML-DSA-65 key, addresses, registry reads, requests built with exactly the proofs of the test vectors, and the journal of spent keys. |
| **The app, in Chrome**<br>8 walkthroughs | Protect, Recover, Renew keys, the vault, My account, Look up and the landing page, against a local chain with a stand-in for the wallet; also no wallet, the wrong network and a declined transaction. |
| **Onyx, with Adena**<br>5 transactions | Register, Bind, Rotate, a vault deposit and a withdrawal, in the table above. |

The Gno packages, the Go build and the library all check themselves against the same test vectors, [`vectors/v1.json`](vectors/v1.json). Every one of these passed on 6 December 2026. The commands are under [Run it](#run-it).

## Repository

| Folder | What it holds |
| --- | --- |
| `contracts/` | The four Gno packages and their tests: `qrc` checks proofs and lays out the signed messages, `qrcsigner` derives keys and signs (off chain), `qrcregistry` is the registry realm, and `qrcvault` is an example realm built on Authorize. |
| `go/` | `qrc` and `qrcsigner` built as Go, generated from the Gno sources; tests that run Register, Bind, Rotate, Authorize and the example vault as real transactions on an in-memory gno.land node and report what each step costs; the test that writes and checks `vectors/v1.json`; and `devchain`, a local chain for trying the app. |
| `sdk/` | `@rootlatch/sdk`, the TypeScript library the app uses: recovery words, key derivation, signing, approvals for a realm, proof checks, registry reads and the journal of spent keys. |
| `web/` | The web app (Next.js, static export) with the Adena wallet: Protect, Recover, Renew keys, My account, Look up and the example vault. |
| `e2e/` | Every flow of the app run in Chrome against `devchain`, with a stand-in for the wallet, and a read-only check of the app against Onyx. |
| `publish/` | A page served on the local machine that publishes the contracts with Adena. |
| `vectors/` | `v1.json`, the test vectors another implementation can check itself against. |
| `docs/` | `PROTOCOL.md`, the Quantum Recovery Commit v1 specification, and in `images/` the pictures of this page. |

## Run it

Requirements: Go 1.25.9 or later, Node 22.18 or later (23.6 or later on the 23 line), the `gno` command of gno v1.8.1, and Chrome for the browser tests.

The Go module fetches gno v1.8.1 by itself. For the `gno` command, check out github.com/gnolang/gno at tag `v1.8.1` and run `make install.gno` there: the command it installs knows where that checkout is.

From the repository root:

```sh
# the contracts
(cd contracts && gno test ./...)

# Go build, test vectors, costs on an in-memory node
(cd go && go test ./...)

# the library
(cd sdk && npm ci && npm test)

# the web app, built for Onyx into web/out
(cd sdk && npm run build) && (cd web && npm ci && npm run build)
```

The browser tests in `e2e/` need Chrome and the `devchain` command: build it with `go build ./cmd/devchain` in `go/`, then put it on `PATH` or name it with `DEVCHAIN`. Run `npm ci` in `e2e/` first; `npm run build:web` there then builds the app for that local chain. Each script explains at its top how to run it.

## Costs

Measured with real transactions on an in-memory gno.land node, gno v1.8.1 (`go test -run OnChain -v .` in `go/`):

| Step | Gas used | Storage added |
| --- | --- | --- |
| Register, 64 keys | 6.3 to 10.5 million | 3,966 to 4,689 bytes |
| Bind an ML-DSA-65 key (1,952 bytes) | 16.4 to 18.0 million | 2,330 to 2,421 bytes |
| Rotate to 64 new keys | 17.2 to 18.8 million | 373 to 378 bytes |
| Replace a 32-byte bound key with an ML-DSA-87 key (2,592 bytes) | 16.5 million | 2,560 bytes |
| Register, 65,536 keys | 7.4 million | 12,832 bytes |
| Authorize, called from a realm | 17.0 million | 35 bytes |
| Vault: first deposit of an account | 11.1 to 16.0 million | 1,908 to 2,933 bytes |
| Vault: withdrawal approved with a one-time key | 23.9 to 27.4 million | 20 to 108 bytes |

Where a row gives a range, the lower figure is for the first account and the higher one the most measured while 64 accounts registered and used the vault one after another: the registry and the vault keep accounts in trees that grow deeper as they fill.

At the prices Onyx uses, 1 ugnot for 1,000 gas and 100 ugnot for each stored byte, registering 64 keys burns gas worth 0.0063 to 0.0105 GNOT and locks 0.40 to 0.47 GNOT of storage deposit. The deposit stays with the commit. A transaction pays the gas fee it offers: the app offers about 0.019 GNOT, for 16 million gas. With 64 keys, a Bind, Rotate or Authorize transaction carries two proofs of 16,576 bytes each.

## Limits of v1

- **The chain has to accept the new key.** The registry records the bound key. For that key to sign transactions for the account, the chain itself must support the key type and let the account switch to it. Post-quantum account keys are still under discussion for Gno.land ([gnolang/gno#6572](https://github.com/gnolang/gno/issues/6572)).
- **Register while the usual key is safe.** An account registers once, with its usual key. Whoever already holds that key could register a commit of their own first.
- **Registration is final.** A commit can never be corrected or withdrawn, and the registry does not check that the roots come from a kit. The app and the library derive both roots and the height from the words and check them before sending.
- **Lost words cannot be replaced.** Only the one-time keys made from them can renew a commit, and an account cannot register twice, so lost words close this way in for good. While the words are known, a rotation can move the commit to keys made from new words; the app always renews from the same words.
- **64 one-time keys per commit in the app.** The registry accepts 64 to 65,536; the app registers and renews with 64. Each key signs once. Renew before they run out, and keep the last key for a rotation: a commit whose keys are all spent can do nothing more.
- **Signed requests do not expire.** A signed request stays valid until its key is spent or the account rotates, and requests take effect in the order they land. To replace a bound key while an older request may still be pending, rotate first.
- **Approvals from Authorize do not expire either.** A realm that accepts them must put a deadline and a nonce in its payload and check both, as the example vault does.
- **The example vault needs ugnot to move freely.** On a chain that lets only some addresses send ugnot, the vault could never pay out, so it refuses deposits there.
- **A signature counts as spent once it leaves the wallet.** A failed transaction still makes its signature public, so that key must never sign anything else. The app's journal enforces this on each device. A device restored from the words does not know what another device signed: it picks keys at random and should rotate soon.
- **Keys up to 64 KiB.** Bind accepts public keys of 1 to 65,536 bytes. A larger key can be bound as a digest, under a label that says so.
- **Keys follow the chain ID.** The keys of a generation are derived with the chain ID in force when the generation began.
- **The sender pays the deposit.** Whoever sends a Bind or Rotate pays the storage deposit of the bytes it adds and receives the refund of the bytes it frees.

## Status and roadmap

| Live on Onyx | Tested locally | Next |
| --- | --- | --- |
| The packages `qrc`, `qrcsigner` and `qrcregistry`, and the example vault `qrcvault`.<br>The pages of the registry and the vault on gnoweb.<br>The web app at rootlatch.xyz: Protect, Recover, Renew keys and the vault, run with the Adena wallet. | Register, Bind, Rotate and Authorize (called from a realm) as real transactions on an in-memory gno.land node, with measured costs.<br>The example vault: deposits, and withdrawals approved with a one-time key.<br>Every flow of the web app in Chrome against a local chain, with a wallet stand-in. | Gno.land mainnet.<br>Cosmos SDK chains, then other chains, from the same protocol. |

## License

The Gno packages in `contracts/` are published on Gno.land networks and licensed under the GNO Network General Public License, version 6 or later, with its Strong Attribution terms: see [contracts/LICENSE.md](contracts/LICENSE.md). The rest of the repository is licensed under the [Apache License 2.0](LICENSE).

As those terms require, the web app (`web/`) and the publishing page (`publish/`), and any work based on them, may be deployed or operated only if the notice "Built on Gno.land", with an active link to https://gno.land, stays readily visible to their users. See [NOTICE](NOTICE).

Third-party code, icons, fonts and animations keep their own licenses: see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

The RootLatch name and logo, the images, videos and app icons in `web/public`, and the pictures in `docs/images`, are not covered by either license. All rights reserved.

---

RootLatch is an independent project, not affiliated with Gno.land.
