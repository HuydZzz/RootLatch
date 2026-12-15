![RootLatch: a second key made only of hashes](docs/images/banner.png)

[![Tests](https://github.com/HuydZzz/RootLatch/actions/workflows/tests.yml/badge.svg)](https://github.com/HuydZzz/RootLatch/actions/workflows/tests.yml)

Built on [Gno.land](https://gno.land)

If your wallet key leaks through phishing, malware or a copied seed phrase, the GNOT you keep in the [RootLatch vault](https://gno.land/r/nym-rootlatch001/qrcvault/v2) cannot simply be taken. A withdrawal the wallet key asks for waits for the period you chose, and a second key, made from 24 words you keep apart from your seed phrase, can stop it from any wallet or take the GNOT out at once. On Gno.land mainnet, a request for all that our sample account kept in the vault, signed with the wallet key alone, was stopped with the second key 28 seconds later. The [transactions](#live-on-gnoland-mainnet) are below.

[![A round of Rob this vault: the stolen wallet key is refused at every turn, then the owner's 24 words move the 5 GNOT to safety.](docs/images/robbery.webp)](https://rootlatch.xyz/rob/)

**[Rob this vault](https://rootlatch.xyz/rob/)** to see it for yourself, with no wallet. The page hands you the owner's wallet key and runs a whole Gno.land chain in your browser, with the contracts from mainnet, so every answer you get is the contracts' own. [How it is built](practice/).

RootLatch is built from two parts of the gno.land [LAWS](https://github.com/gnolang/gno/blob/master/docs/LAWS.md). The second key is the Quantum Recovery Commit from the advisory quantum roadmap: 64 Lamport one-time keys per account, committed on chain as two Merkle roots, one over SHA-256 and one over Keccak-256. The LAWS describe that commit as a way to register new public keys, such as quantum-proof ones, after "D-day". RootLatch can already bind one to an account, for the day the chain can use it. The vault is a safety wrapper of the kind the LAWS describe: its waiting period leaves room for a circuit breaker, and the one-time keys are that breaker. The wallet key stays as it is, with the second key beside it, as the LAWS ask of new quantum-proof key systems. Any realm can require the second key with [one call](#require-the-second-key-in-your-realm). On mainnet the vault does, and so does an [admin seat](https://gno.land/r/nym-rootlatch001/qrcadmin/v1) that a stolen wallet key cannot hand over. It has [changed hands](https://gnoscan.io/transactions/details?txhash=reFn%2Fg1pHnaJwMSiSreibOpzkEABK54jj1NYb%2BKaKW0%3D&chainId=gnoland-1) there, with a one-time key. Checking an approval costs about 17 million gas.

Setting it up takes 24 words and one transaction: the app turns the words into the one-time keys on your device, and only the two roots go on chain. Withdrawals that wait out the period spend no one-time key, and when the keys run low, the same words rotate to 64 fresh ones in one transaction.

RootLatch runs on Gno.land. The protocol underneath, the Quantum Recovery Commit, needs only SHA-256 and Keccak-256 and does not depend on any one chain.

The app runs on Gno.land mainnet at [rootlatch.xyz](https://rootlatch.xyz), and on the testnet, where GNOT is free, at [testnet.rootlatch.xyz](https://testnet.rootlatch.xyz). The [demo video](https://www.youtube.com/watch?v=R5aPACh_fCM) (4:05) walks through it with the Adena wallet.

[Why](#why) · [How it works](#how-it-works) · [Try it](#try-it) · [Live on mainnet](#live-on-gnoland-mainnet) · [On the testnet](#deployed-on-the-gnoland-testnet) · [Tested](#tested) · [Require the second key in your realm](#require-the-second-key-in-your-realm) · [Specification](docs/PROTOCOL.md)

## Why

On Gno.land, as on most chains, an account answers to a single elliptic-curve key (secp256k1), and whoever holds that key can move everything the account holds. Keys leak through phishing, malware or a copied seed phrase. Later, a quantum computer running Shor's algorithm, or a classical attack found with AI, could work a private key out from the public key that goes on chain with an account's first transaction. In 2026, Google Quantum AI estimated that breaking a secp256k1 key would take fewer than 500,000 physical qubits running for minutes ([IACR ePrint 2026/625](https://eprint.iacr.org/2026/625)), about 20 times fewer than earlier estimates ([Google Research](https://research.google/blog/safeguarding-cryptocurrency-by-disclosing-quantum-vulnerabilities-responsibly/)).

Gno.land has answers for after a leak. GovDAO can freeze an account whose key leaked ([gnolang/gno#6520](https://github.com/gnolang/gno/pull/6520)). For a broken curve, the core team plans no new account key type: account keys come from a seed phrase, so owners would re-key through a recovery fork by proving they know their seed ([gnolang/gno#6572](https://github.com/gnolang/gno/issues/6572), [#6575](https://github.com/gnolang/gno/issues/6575)). Both answers come after the theft, when the funds may already be gone.

RootLatch adds a guard that works before that point. A realm that holds funds can require one of the account's hash-based one-time keys, or hold withdrawals for a waiting period in which one of those keys can stop them. Nothing else has to change: no new account type, no fork and no migration.

The gno.land [LAWS](https://github.com/gnolang/gno/blob/master/docs/LAWS.md) describe both halves. Their section on safety wrapper contracts gives this example:

> time-based restriction of outflows (a waiting period) allows for a circuit breaker to prevent a hacker from running off with stolen funds

The example vault holds withdrawals for such a waiting period, with the one-time keys as the circuit breaker. And the advisory Quantum Proof Cryptography Roadmap in the same LAWS asks, for user accounts, for the Quantum Recovery Commit that the registry implements:

> Determine a protocol to register each account with two Merkle tree hash commits of at least 64 distinct Lamport signature public keys with one commit using only the sha256 hash function and the other commit using a different hash function family such as sha3 (Quantum Recovery Commit) that can be used to securely register/sign-for at least 64 new arbitrary (e.g. quantum-proof) public key bytes of any length determined in the future (e.g. after "D-day") for each commit.

A realm opts in with one call, so the funds that matter sit behind the second key while the rest of the account works as before. The 24 words are a secret of their own, kept apart from the wallet's seed phrase.

## How it works

![From 24 words to two trees of 64 one-time keys, whose two roots go on chain. Then the words can authorize an action a realm guards, renew the keys, or bind a new key to the account.](docs/images/how-it-works.png)

1. **24 words.** The app draws 32 bytes of entropy on the device and shows them as 24 words of the BIP-39 English list. They are a secret of their own, kept apart from the wallet's seed phrase.
2. **Protect (Register).** From the words, the app derives two trees of 64 Lamport one-time keys, one hashed only with SHA-256 and the other only with Keccak-256. One ordinary transaction from the wallet stores the two Merkle roots in the registry. The roots reveal nothing about the keys.
3. **Authorize.** A realm can take a one-time signature as the account's approval of an action of its own. The registry checks that both proofs were made for that realm and that payload by a key of the account's commit, and spends the key; otherwise the call fails. The example vault is built on it.
4. **Renew (Rotate).** Each one-time key signs once. Before they run out, one of them signs a rotation to two fresh trees.
5. **Recover (Bind).** The owner enters the 24 words and signs a request with the one-time key of the same number in each tree. The request names a new public key for the account, by default an ML-DSA-65 key (FIPS 204) derived from the same words, and any wallet can send it and pay its fee. The registry records the key, ready for the day the chain can use it to sign for the account. A later request can replace it.

### The example vault

`contracts/qrcvault2` keeps GNOT for accounts that hold a commit:

- **Deposit.** The account sends GNOT and chooses a waiting period, from one minute to thirty days. A later deposit can lengthen the period; nothing can shorten it.
- **Request.** The wallet key asks for a withdrawal of an amount to an address. Nothing moves until the waiting period is over. Then anyone can send Release, which pays it. Until then, the wallet key can cancel its request.
- **Stop.** A one-time key cancels the waiting withdrawal and stops the wallet key for good. From then on, only the one-time keys take the coins out.
- **Withdraw.** A one-time key pays out at once, and cancels the waiting withdrawal if there is one.

Stop and Withdraw can be sent from any wallet: the approval says what they do, so an owner who can no longer use the account sends them from another one. A request shows on chain the moment it lands, and on the vault's page for the account with the time it can be paid. The owner picks a waiting period long enough to check.

A stop can also be signed ahead of time. Its approval carries a time limit and the account's nonce, which only Stop and Withdraw move. The app signs one with the 24 words and saves it as a file, a stop ticket, good for 7, 30 or 90 days. Whoever holds the file can stop the vault from any wallet without the words, and cannot move GNOT with it. Nothing the wallet key can do voids a ticket: only something signed with the 24 words can, such as a stop, a withdrawal or a renewal of the keys. A ticket also ends with its last day.

On the app's stop ticket page, the holder loads the file. While the page stays open, it reads the vault every few seconds. When a withdrawal is asked for, the page shows it with a button that sends the stop from the holder's wallet, and with alerts on, it rings and shows a notification. A closed page warns nobody.

The first version, `contracts/qrcvault`, stays as it was: every withdrawal takes a one-time key, and the wallet key cannot withdraw at all.

### How the parts fit

![On the device: the 24 words, the keys worked out from them, the journal of spent keys and the library. On Gno.land: p/qrc checks proofs, r/qrcregistry keeps each account's commit, and r/qrcvault holds GNOT, where a withdrawal waits and an approval from Authorize stops it or pays out at once. One request carries two proofs, 33 KB, and any wallet can send it.](docs/images/architecture.png)

The words, and every key made from them, are worked out and used on the device. The chain holds the roots and checks each request against them, with nothing more than SHA-256 and Keccak-256.

### What protects the second key

- **Two hash families.** Every request needs a valid signature from both trees, so breaking SHA-256 or Keccak-256 alone is not enough. Each tree is built with its own function only, from a seed derived with the other tree's function.
- **Signatures bound to one commit.** Every signed message opens with the domain `QuantumRecoveryCommit/v1` and carries the commit ID: chain ID, registry path, account and generation. A signature made for one commit is worthless for any other. An approval from Authorize also names the realm it is for.
- **Spent keys stay spent.** Once a request signed with a one-time key has gone through, the registry refuses that key forever, and a rotation can never bring back a root the account has used before.
- **Only the one-time keys can change a commit.** The wallet key registers the commit once. From then on, replacing it takes a rotation signed by the one-time keys.
- **Nothing secret on chain.** For each account the chain holds its roots, current and retired, the record of spent keys and the bound public key. The words and the keys are worked out in the browser and stay on the device. A one-time key shows on chain only in the request it signs.
- **No owner.** The registry and both vaults have no administrator and no setting that can change after deployment.
- **A journal on each device.** Before signing, the app records which one-time key it is about to use, so that a key never signs two different requests from the same device.

The full specification, with byte layouts and the key derivation, is in [docs/PROTOCOL.md](docs/PROTOCOL.md).

## Try it

**Without a wallet.** [Rob this vault](https://rootlatch.xyz/rob/) runs in any recent browser, on a phone too. You hold the owner's wallet key: ask for the GNOT, forge the owner's signature, register keys of your own, cut the wait, replay a signature the owner has used. Then be the owner, whose 24 words stop the wallet key and move the GNOT out. Underneath is the application of a gno.land v1.9.0 node, compiled to WebAssembly, with the registry and the vault published under their mainnet paths. While you play, the page asks mainnet for the same files, and which release of gno it runs, and compares them. The source is in [`practice/`](practice/), with a list of what differs from mainnet.

[Look up](https://rootlatch.xyz/lookup/?address=g1r6rk0vdetxudszfmlywm80gvv7hc28cmlutmzf) shows our sample account as the registry on mainnet holds it: 3 of its 64 one-time keys used and an ML-DSA-65 key bound. Its [vault page](https://gno.land/r/nym-rootlatch001/qrcvault/v2:g1r6rk0vdetxudszfmlywm80gvv7hc28cmlutmzf) shows 0.5 GNOT held and the wallet key stopped.

**With a wallet.** The app needs a browser with the [Adena](https://www.adena.app/) wallet extension. The steps below use the testnet, where GNOT is free. On mainnet they are the same, at [rootlatch.xyz](https://rootlatch.xyz), with GNOT of your own.

![The app: protect an account with 24 words, a withdrawal from the vault waiting, and the 24 words stopping it, paid for by another wallet.](docs/images/app.png)

1. Install Adena, and create an account in it or use one you have.
2. Get test GNOT for that account at [faucet.gno.land](https://faucet.gno.land). Protecting an account takes about 0.5 GNOT, most of it a storage deposit that stays with the commit.
3. Open [testnet.rootlatch.xyz](https://testnet.rootlatch.xyz) and connect Adena. The app asks Adena to switch to the testnet, and to add it first if it is missing.
4. **Protect my account.** Write the 24 words down, check a few of them, then approve the transaction in Adena.
5. **Vault.** Deposit a little GNOT and choose a waiting period; for a first try, 2 minutes. Ask for a withdrawal with the wallet: the vault page shows when it can be paid.
6. **Stop it.** Stop the withdrawal with the 24 words, from this wallet or another one. Or, before asking for the withdrawal, make a stop ticket from the vault page and load it on the stop ticket page in another browser, with another wallet: with alerts on, that page rings when the withdrawal is asked for, and its wallet stops it without the words. A stop is for good: after it, only the 24 words take GNOT out of this vault.
7. **Renew keys** and **Recover** also start from the 24 words, and any wallet can pay for them. Renew replaces the one-time keys with fresh ones; Recover binds a new key that the registry records for the account.

## Live on Gno.land mainnet

All six packages are live on Gno.land mainnet (`gnoland-1`), and their code there is byte for byte the code in `contracts/`. The app for mainnet is at [rootlatch.xyz](https://rootlatch.xyz).

| Package | Path | Live since block |
| --- | --- | --- |
| Proof check | [`gno.land/p/nym-rootlatch001/qrc/v1`](https://gno.land/p/nym-rootlatch001/qrc/v1) | [2,291,397](https://gnoscan.io/transactions/details?txhash=nNLNdY3XZsQziGZqIcdL3DrtoqQQHRwsJIbPeJo9N4g%3D&chainId=gnoland-1) |
| Reference signer | [`gno.land/p/nym-rootlatch001/qrcsigner/v1`](https://gno.land/p/nym-rootlatch001/qrcsigner/v1) | [2,294,441](https://gnoscan.io/transactions/details?txhash=bVHJRmnWV42qpyzG9NHv3VLfkuLB5oTRrxZig%2B7HlmU%3D&chainId=gnoland-1) |
| Registry | [`gno.land/r/nym-rootlatch001/qrcregistry/v1`](https://gno.land/r/nym-rootlatch001/qrcregistry/v1) | [2,294,442](https://gnoscan.io/transactions/details?txhash=ap4ZkaVcV5daBIwomu1844O2cVSXDFOM2wO6r3%2FWe9o%3D&chainId=gnoland-1) |
| Example vault, first version | [`gno.land/r/nym-rootlatch001/qrcvault/v1`](https://gno.land/r/nym-rootlatch001/qrcvault/v1) | [2,298,197](https://gnoscan.io/transactions/details?txhash=5544JmRKlJI5Fzd04rhl0ibsHV00f4xLOiNlJSeOQHI%3D&chainId=gnoland-1) |
| Example vault | [`gno.land/r/nym-rootlatch001/qrcvault/v2`](https://gno.land/r/nym-rootlatch001/qrcvault/v2) | [2,295,490](https://gnoscan.io/transactions/details?txhash=sbkpuojmjI0mkvSbFUP%2BflrhVxquXHjZmTi%2F0GP1M4E%3D&chainId=gnoland-1) |
| Example admin seat | [`gno.land/r/nym-rootlatch001/qrcadmin/v1`](https://gno.land/r/nym-rootlatch001/qrcadmin/v1) | [2,295,489](https://gnoscan.io/transactions/details?txhash=68tNCDP7FRkhnRxkzoQBkZmU4OVteDalh3jHBZ2h3X0%3D&chainId=gnoland-1) |

The realms write their own pages on gnoweb. The [registry's home page](https://gno.land/r/nym-rootlatch001/qrcregistry/v1) lists the latest registrations, the [vault's](https://gno.land/r/nym-rootlatch001/qrcvault/v2) shows what it holds in all, and `:<address>` after either path shows one account.

On 15 December 2026 the project's sample account went through the steps of the demo on mainnet, with the app and the Adena wallet:

| Step | Block | Gas used |
| --- | --- | --- |
| Register, 64 keys | [2,296,015](https://gnoscan.io/transactions/details?txhash=YXO70o6tYCO2kfkbGslr5h%2FcBxKHSqNRXXaYd0%2BuUvc%3D&chainId=gnoland-1) | 6,278,775 |
| Vault: deposit 1 GNOT, with a waiting period of one hour | [2,296,059](https://gnoscan.io/transactions/details?txhash=iZMllGOCBV4VU08cluxirin1jePSe42BxG8MpdavAsA%3D&chainId=gnoland-1) | 11,356,733 |
| Vault: a request for the whole 1 GNOT, signed with the wallet key alone | [2,296,064](https://gnoscan.io/transactions/details?txhash=dRPSzDnbWNw%2FPDSNhoWoZOO0GgAj0iUbtKwzDqeGkrU%3D&chainId=gnoland-1) | 11,457,506 |
| Vault: a stop approved with a one-time key, 28 seconds later | [2,296,072](https://gnoscan.io/transactions/details?txhash=8flovc06jT%2BlogoyTMQcs%2FxA8yUbejE3FshbcMbFO94%3D&chainId=gnoland-1) | 23,264,539 |
| Vault: 0.5 GNOT paid out at once, approved with a one-time key | [2,296,142](https://gnoscan.io/transactions/details?txhash=EC8O7k7a4bZ7YasrZn7PcoP2kZ1bj3e4eDXGWSiR%2Fls%3D&chainId=gnoland-1) | 30,187,251 |
| Bind an ML-DSA-65 key | [2,296,158](https://gnoscan.io/transactions/details?txhash=2ugsT2IWM%2B9jcomef6WBFZg3ePdXnZfdVZKVS%2FO9iXU%3D&chainId=gnoland-1) | 16,351,861 |

[Its page in the registry](https://gno.land/r/nym-rootlatch001/qrcregistry/v1:g1r6rk0vdetxudszfmlywm80gvv7hc28cmlutmzf) shows 3 of its 64 one-time keys used and the ML-DSA-65 key on record, and [its page in the vault](https://gno.land/r/nym-rootlatch001/qrcvault/v2:g1r6rk0vdetxudszfmlywm80gvv7hc28cmlutmzf) shows 0.5 GNOT held and the wallet key stopped.

The same day, the admin seat changed hands on mainnet:

| Step | Block | Gas used |
| --- | --- | --- |
| Admin seat: a hand-over approved with a one-time key of the admin, sent by the account that takes the seat | [2,308,797](https://gnoscan.io/transactions/details?txhash=reFn%2Fg1pHnaJwMSiSreibOpzkEABK54jj1NYb%2BKaKW0%3D&chainId=gnoland-1) | 34,687,910 |
| Admin seat: a notice set with the wallet key of the new admin | [2,308,940](https://gnoscan.io/transactions/details?txhash=ODg0vteCdDC0QWshWBLmLH7edEx5T%2BAXOG%2FRdKGNpDw%3D&chainId=gnoland-1) | 2,427,694 |

The account that published the packages held the seat. One of its one-time keys approved handing it to the sample account, which sent the transaction with Adena and paid for it: the wallet key of the previous admin took no part. The approval was signed with `prepareAuthorize`, the call the library has [for any realm](#require-the-second-key-in-your-realm). [The page of the seat](https://gno.land/r/nym-rootlatch001/qrcadmin/v1) shows the new admin and the notice it set.

## Deployed on the Gno.land testnet

RootLatch also runs on Onyx (`onyx-1`), the Gno.land testnet, which the app at testnet.rootlatch.xyz and the demo video use.

| Package | Path | Published at block |
| --- | --- | --- |
| Proof check | [`gno.land/p/nym-rootlatch001/qrc/v1`](https://onyx.testnets.gno.land/p/nym-rootlatch001/qrc/v1) | [1,650,609](https://gnoscan.io/transactions/details?txhash=LIPJbiEPZRFMF%2F4cNb3A8qfIJA164p3PC1OucS6ZI8k%3D&chainId=onyx-1) |
| Reference signer | [`gno.land/p/nym-rootlatch001/qrcsigner/v1`](https://onyx.testnets.gno.land/p/nym-rootlatch001/qrcsigner/v1) | [1,650,628](https://gnoscan.io/transactions/details?txhash=a9bQbCR72z6EQ9qNHv1g4p%2F0NPTeo8GaWysxefvqxzM%3D&chainId=onyx-1) |
| Registry | [`gno.land/r/nym-rootlatch001/qrcregistry/v1`](https://onyx.testnets.gno.land/r/nym-rootlatch001/qrcregistry/v1) | [1,650,652](https://gnoscan.io/transactions/details?txhash=5sU60kOSIfD1mHOrdqLZAlgFt150UYtYOsJ5LdMoGG8%3D&chainId=onyx-1) |
| Example vault, first version | [`gno.land/r/nym-rootlatch001/qrcvault/v1`](https://onyx.testnets.gno.land/r/nym-rootlatch001/qrcvault/v1) | [1,666,397](https://gnoscan.io/transactions/details?txhash=yu7noNjHKkw5qogxIcqlSZH5oyO5mHAhCc2CSnoeANQ%3D&chainId=onyx-1) |
| Example vault | [`gno.land/r/nym-rootlatch001/qrcvault/v2`](https://onyx.testnets.gno.land/r/nym-rootlatch001/qrcvault/v2) | [1,684,394](https://gnoscan.io/transactions/details?txhash=qLtP9Mcl9WyzJwi6WTW8GZ9KHACFoq9blrIqqXKPbX0%3D&chainId=onyx-1) |

On 6 December 2026 an account was protected, recovered and renewed on Onyx with the app and the Adena wallet, and then used the first version of the vault:

| Step | Block | Gas used |
| --- | --- | --- |
| Register, 64 keys | [1,664,489](https://gnoscan.io/transactions/details?txhash=V%2FJoR%2F9RK5H%2FB6HKKUxfIdE9ECdRPaNPWghOfoL%2BIH4%3D&chainId=onyx-1) | 6,291,213 |
| Bind an ML-DSA-65 key, sent and paid for by another wallet | [1,664,578](https://gnoscan.io/transactions/details?txhash=JK6n91B97ERiKyqtMNxYrLgZNctZjvSpGQPvUM9UinA%3D&chainId=onyx-1) | 16,351,557 |
| Rotate to 64 new keys | [1,664,605](https://gnoscan.io/transactions/details?txhash=9JanYpqtgDDeWlwdXEhuDqRWMqto4e8cWzLnQi1RcQY%3D&chainId=onyx-1) | 17,223,068 |
| First vault: deposit 1 GNOT | [1,666,509](https://gnoscan.io/transactions/details?txhash=bzsPgnxMejWSsVTk5EM1kM6MC83umVyQ%2B223R4qkYoA%3D&chainId=onyx-1) | 12,005,698 |
| First vault: withdraw 0.5 GNOT, approved with a one-time key | [1,666,528](https://gnoscan.io/transactions/details?txhash=pgMpTwsowv3%2F0%2F9kTLRNYNmsz4iVj99LNlJdS4h3zp8%3D&chainId=onyx-1) | 24,392,956 |

On 7 December 2026, for the [demo video](https://www.youtube.com/watch?v=R5aPACh_fCM), a second account was protected on Onyx with the app and the Adena wallet, used the example vault and bound a new key:

| Step | Block | Gas used |
| --- | --- | --- |
| Register, 64 keys | [1,690,656](https://gnoscan.io/transactions/details?txhash=AdLyCAsVpCE3fzt%2F0MW1fPyMUdOpjsvrGYj5lgTDapY%3D&chainId=onyx-1) | 7,171,042 |
| Vault: deposit 5 GNOT, with a waiting period of one hour | [1,690,674](https://gnoscan.io/transactions/details?txhash=icPrMosQ2INoYUzQSGKi18vAbRz80Mz%2F0wuKRLy8qX4%3D&chainId=onyx-1) | 11,690,173 |
| Vault: a request for all 5 GNOT, signed with the wallet key alone | [1,690,699](https://gnoscan.io/transactions/details?txhash=04rGJ538G3DQlUpK5msGC%2B0vTtyxZ3nD90eb9ory3Po%3D&chainId=onyx-1) | 11,306,244 |
| Vault: a stop approved with a one-time key, 59 seconds later | [1,690,714](https://gnoscan.io/transactions/details?txhash=A%2B%2BKG7bloJiHFabZ%2Fcvxb8S7CiXj%2FhVY7CoHdQuBeZk%3D&chainId=onyx-1) | 23,730,813 |
| Vault: the 5 GNOT paid out at once, approved with a one-time key | [1,690,742](https://gnoscan.io/transactions/details?txhash=qktEEahD8Ke08S97nfa8fX9Acd6Yh2uEFKnoGt2FFrA%3D&chainId=onyx-1) | 30,168,392 |
| Bind an ML-DSA-65 key, sent and paid for by another wallet | [1,690,782](https://gnoscan.io/transactions/details?txhash=jfhL7vropBw7yQFmd815s3avfn%2FQPjeqfNjGGLtoWH8%3D&chainId=onyx-1) | 16,801,545 |

Its pages on gnoweb show where it ended: [in the registry](https://onyx.testnets.gno.land/r/nym-rootlatch001/qrcregistry/v1:g1mtqpqlakjzy77vlm9k076fwfl2tywst2tc8462), 3 of its 64 one-time keys used and the ML-DSA-65 key on record; [in the vault](https://onyx.testnets.gno.land/r/nym-rootlatch001/qrcvault/v2:g1mtqpqlakjzy77vlm9k076fwfl2tywst2tc8462), nothing held and the wallet key stopped.

On 8 December 2026, for the opening of the demo video, the account of 6 December used the example vault:

| Step | Block | Gas used |
| --- | --- | --- |
| Vault: deposit 5 GNOT, with a waiting period of one hour | [1,704,940](https://gnoscan.io/transactions/details?txhash=cfOSFdointk%2FuznyvB3e9Lmv5xDTBtwXj4GqUxcp%2F0E%3D&chainId=onyx-1) | 12,522,793 |
| Vault: a request for all 5 GNOT, signed with the wallet key alone | [1,705,058](https://gnoscan.io/transactions/details?txhash=sDiiN8Xl8dieL2AmB%2FOxZu1az69IL%2BlkYazGQ8mrG5A%3D&chainId=onyx-1) | 11,254,478 |
| Vault: a stop approved with a one-time key, 79 seconds later | [1,705,076](https://gnoscan.io/transactions/details?txhash=ZEvq3y2%2BKu60wuHDfSdIOZuNHOtKj1loB1JHfF8Jdu4%3D&chainId=onyx-1) | 23,880,781 |

## Tested

Each layer has its own tests, and the protocol has run on mainnet and on Onyx with a real wallet.

| Layer | What the tests check |
| --- | --- |
| **The Gno packages**<br>71 tests | Proof checks and their gas, the signed messages, key derivation and signing, the rules of the registry, both vaults (waiting periods, requests, releases, stops, withdrawals, nonces, time limits and the addresses they pay) and the admin seat, which a stolen wallet key cannot hand over. |
| **The proof check, built as Go**<br>21,424 broken requests | Valid requests broken in 25 ways, each of which must be refused with the right error: bits flipped in the signature or the path, hashes overwritten, swapped or shown hashed, the signature or path of another key, two proofs spliced, proofs cut short or made longer, and another message, key number, root, hash function, tree height or commit. Then Go's fuzzer breaks them in its own ways, for a minute on every push. |
| **A gno.land node, in memory**<br>9 tests | Register, Bind, Rotate, Authorize, both vaults and the admin seat as real transactions, with what each step costs, 64 accounts one after another, the test vectors, and that the Go packages match the Gno packages as they stand. |
| **The library**<br>65 tests | The 24 words against the BIP-39 test vectors, the ML-DSA-65 key, addresses, registry reads, requests built with exactly the proofs of the test vectors, approvals checked against the commit as it stands, and the journal of spent keys. |
| **The app, in Chrome**<br>9 walkthroughs | Protect, Recover, Renew keys, the vault (a deposit, a longer waiting period, a withdrawal that waits, a stop sent by another wallet, a withdrawal with the 24 words, and the first vault), the stop ticket (made with the 24 words, then loaded by another wallet, which is alerted to a withdrawal and stops it), My account, Look up and the landing page, against a local chain with a stand-in for the wallet; also no wallet, the wrong network, a declined transaction, and ticket files that are not tickets, are for another network or were altered. |
| **Rob this vault**<br>1 walkthrough and 2 tests | In Chrome and in WebKit, Safari's engine: each trick of the thief, refused by the contracts; the owner's stop and withdrawal; a robbery nobody stops; the comparison with mainnet, which must notice a single changed file; a phone; and what the page offers where the chain cannot run. The tests in Go play the same moves on the chain itself, and every push builds the file the page runs again and compares it byte for byte. |
| **The publishing page**<br>26 tests | The order packages are published in, what the chain would refuse, the transactions Adena is asked to sign, and that each package published is the same source as on disk. |
| **Mainnet, with Adena**<br>8 transactions | Register, Bind, in the example vault a deposit, a request, a stop and a withdrawal at once, and for the admin seat a hand-over and a notice, in the two tables under [Live on Gno.land mainnet](#live-on-gnoland-mainnet). |
| **Onyx, with Adena**<br>14 transactions | Register, Bind, Rotate, a deposit and a withdrawal in the first vault, and in the example vault deposits, requests, stops and a withdrawal at once, in the three tables under [Deployed on the Gno.land testnet](#deployed-on-the-gnoland-testnet). |

The Gno packages, the Go build and the library all check themselves against the same test vectors, [`vectors/v1.json`](vectors/v1.json). The library is a separate implementation, in TypeScript on [@noble/hashes](https://github.com/paulmillr/noble-hashes): it made the proofs in the mainnet and Onyx transactions above, and the registry checked each one with Gno's own hash packages. The Gno packages also check both hash functions against published values for the empty input and for "abc", so Keccak-256 cannot be mistaken for SHA3-256, which gives other values. The tests in the table all passed on 15 December 2026 on gno v1.9.0, the release mainnet moved to that day, and the mainnet and Onyx transactions went through on the dates given above. The commands are under [Run it](#run-it), and on every push to main [GitHub Actions](https://github.com/HuydZzz/RootLatch/actions/workflows/tests.yml) runs them all but the walkthroughs in Chrome, then builds the app.

## Require the second key in your realm

Any realm can ask for the second key with one call to the registry, as the vault does:

```go
import "gno.land/r/nym-rootlatch001/qrcregistry/v1"

qrcregistry.Authorize(cross(cur), account, leaf, []byte(payload), proofSHA256, proofKeccak256)
```

The call returns only if both proofs are signatures, by one-time key number `leaf` of the account's commit, of that payload for the calling realm; it then spends the key. An approval made for one realm is useless to any other. What the payload means is up to the realm, and so is the rest, as `contracts/qrcvault2/vault.gno` shows:

- **Write the payload from the call's own arguments**, and read nothing out of it, so that what runs is exactly what was signed: `StopPayload` and `WithdrawPayload`.
- **Put a nonce and a time limit in the payload, and check both before calling Authorize.** The registry gives an approval neither: `checkApproval`.
- **Leave the account's last unspent key alone.** A renewal needs one: `keysLeft`.
- **Take addresses only as the chain writes them**, in lower-case bech32, so that the signed line, the checks and the events agree: `checkPayee`.

`contracts/qrcadmin/admin.gno` follows the same rules in another kind of realm, one with an admin. The admin's wallet key does the everyday part, here the notice the realm shows, and only one of the admin's one-time keys can hand the seat to another account, which must hold a commit of its own. Whoever steals the admin's wallet key can change the notice but not who the admin is, and the owner can hand the seat to a fresh account from any wallet. On mainnet it has [changed hands](#live-on-gnoland-mainnet) with a one-time key.

On the device, `prepareAuthorize` in the library (`sdk/src/registry.ts`) signs an approval for a realm's package path and payload. It records the key in the journal before signing, keeps the last key for a renewal, and returns the key number and the two proofs to pass on.

In the measurements below, Authorize called from a realm used 17.0 million gas and stored 35 bytes. With 64 keys, each approval carries two proofs of 16,576 bytes.

## Repository

| Folder | What it holds |
| --- | --- |
| `contracts/` | The six Gno packages and their tests: `qrc` checks proofs and lays out the signed messages, `qrcsigner` derives keys and signs (off chain), `qrcregistry` is the registry realm, `qrcvault2` and `qrcvault` are the two versions of the example vault built on Authorize, and `qrcadmin` is an example admin seat that only a one-time key hands over. |
| `go/` | `qrc` and `qrcsigner` built as Go, generated from the Gno sources; tests that run Register, Bind, Rotate, Authorize, both vaults and the admin seat as real transactions on an in-memory gno.land node and report what each step costs; the test that writes and checks `vectors/v1.json`; `brokenproofs`, which feeds the proof check broken requests by the thousand and fuzzes it; and `devchain`, a local chain for trying the app. |
| `sdk/` | `@rootlatch/sdk`, the TypeScript library the app uses: the 24 words, key derivation, signing, approvals for a realm, proof checks, registry reads and the journal of spent keys. |
| `web/` | The web app (Next.js, static export) with the Adena wallet: Protect, the vault and its stop tickets, Recover, Renew keys, My account and Look up, with the first vault still open for what it holds. And Rob this vault, which needs no wallet. |
| `practice/` | The chain behind Rob this vault: the application of a gno.land node, driven block by block with no network around it, its tests, and the build that turns it into WebAssembly. |
| `e2e/` | Every flow of the app run in Chrome against `devchain`, with a stand-in for the wallet, a full round of Rob this vault, and a read-only check of the app against the live network it was built for. |
| `publish/` | A page served on the local machine that publishes the contracts with Adena. |
| `vectors/` | `v1.json`, the test vectors another implementation can check itself against. |
| `docs/` | `PROTOCOL.md`, the Quantum Recovery Commit v1 specification, and in `images/` the pictures of this page. |

## Run it

Requirements: Go 1.25.9 or later, Node 22.18 or later (23.6 or later on the 23 line), the `gno` command of gno v1.9.0, and Chrome for the browser tests.

The Go modules fetch gno v1.9.0 by themselves. For the `gno` command, check out github.com/gnolang/gno at tag `v1.9.0` and run `make install.gno` there: the command it installs knows where that checkout is.

From the repository root:

```sh
# the contracts
(cd contracts && gno test ./...)

# Go build, test vectors, broken proofs, costs on an in-memory node
(cd go && go test ./...)

# the fuzzer, for a minute
(cd go && go test -run '^$' -fuzz '^FuzzVerify$' -fuzztime 1m ./brokenproofs)

# the chain of Rob this vault, then the file the page runs, built again and compared
(cd practice && go test ./... && node build.mjs --check)

# the library
(cd sdk && npm ci && npm test)

# the publishing page
(cd publish && npm test)

# the web app, built for Onyx into web/out
(cd sdk && npm run build) && (cd web && npm ci && npm run build)

# the same app, built for mainnet
(cd web && NEXT_PUBLIC_CHAIN_ID=gnoland-1 npm run build)
```

The browser tests in `e2e/` need Chrome and the `devchain` command: build it with `go build ./cmd/devchain` in `go/`, then put it on `PATH` or name it with `DEVCHAIN`. Run `npm ci` in `e2e/` first; `npm run build:web` there then builds the app for that local chain. Each script explains at its top how to run it.

## Costs

Measured with real transactions on an in-memory gno.land node, gno v1.9.0 (`go test -run OnChain -v .` in `go/`):

| Step | Gas used | Storage added |
| --- | --- | --- |
| Register, 64 keys | 6.3 to 10.5 million | 3,966 to 4,689 bytes |
| Bind an ML-DSA-65 key (1,952 bytes) | 16.4 to 18.0 million | 2,330 to 2,421 bytes |
| Rotate to 64 new keys | 17.2 to 18.8 million | 373 to 378 bytes |
| Replace a 32-byte bound key with an ML-DSA-87 key (2,592 bytes) | 16.5 million | 2,560 bytes |
| Register, 65,536 keys | 7.4 million | 12,832 bytes |
| Authorize, called from a realm | 17.0 million | 35 bytes |
| Vault: first deposit of an account | 11.5 million | 2,111 bytes |
| Vault: a withdrawal requested with the wallet key | 10.9 million | 887 bytes |
| Vault: its release, once the waiting period is over | 5.5 million | none |
| Vault: a request cancelled with the wallet key | 4.3 million | none |
| Vault: a stop approved with a one-time key | 23.7 million | 35 bytes |
| Vault: a withdrawal at once, approved with a one-time key | 30.3 million | none |
| First vault: first deposit of an account | 11.1 to 16.0 million | 1,908 to 2,933 bytes |
| First vault: withdrawal approved with a one-time key | 23.9 to 27.4 million | 20 to 108 bytes |
| Admin seat: a hand-over approved with a one-time key | 33.3 million | 40 bytes |

Where a row gives a range, the lower figure is for the first account and the higher one the most measured while 64 accounts registered and used the first vault one after another: the registry and the vaults keep accounts in trees that grow deeper as they fill. The rows of the vault and of the admin seat without a range were measured for one account.

At the prices mainnet and Onyx use, 1 ugnot for 1,000 gas and 100 ugnot for each stored byte, registering 64 keys burns gas worth 0.0063 to 0.0105 GNOT and locks 0.40 to 0.47 GNOT of storage deposit. The deposit stays with the commit. An everyday withdrawal from the vault, a request and then its release, uses 16.4 million gas and no one-time key. A transaction pays the gas fee it offers: the app offers about 0.019 GNOT, for 16 million gas. With 64 keys, a Bind, Rotate or Authorize transaction carries two proofs of 16,576 bytes each.

## Good to know

- **The 24 words are the second key.** One of their one-time keys can stop a withdrawal or pay out at once, from any wallet. Keep them apart from the wallet's seed phrase, and away from wherever the wallet key is.
- **Register while the wallet key is yours alone.** An account registers once, with its wallet key. From then on, only the one-time keys can change its commit.
- **Pick a waiting period you can keep an eye on.** A withdrawal the wallet key asks for is public from the moment it lands, and is paid when the period is over unless the 24 words or a stop ticket stops it.
- **A stop is for good.** After a stop, only the one-time keys take GNOT out of the vault.
- **Give a stop ticket only to someone you trust.** It cannot move GNOT, but whoever holds it can stop the vault, and after a stop only the 24 words take GNOT out. A renewal of the keys ends every ticket: make new ones after it.
- **Make tickets on the device you sign with.** Each ticket is signed with one of the one-time keys, and only the device that made it knows that key is taken. Another device, restored from the words, may pick it for something else: the ticket then stops working, and the stop ticket page says so.
- **Alerts need the page open.** The stop ticket page watches the vault only while it is open, and browsers slow down a page left in the background, so an alert there can come late. After the page loads, the browser keeps it silent until someone clicks or taps on it, and the page says so.
- **Renew before the keys run out.** The app registers 64 one-time keys and keeps the last one for a renewal. The registry takes up to 65,536.
- **Keep the words safe.** They cannot be replaced, since an account registers only once. Without them, the wallet key still withdraws from the vault once the waiting period is over, unless the words stopped it first.
- **On mainnet, start with a small amount.** Nobody can change the contracts there, and an independent audit is next on the roadmap.

Every rule a signer follows is in [Using the keys safely](docs/PROTOCOL.md#8-using-the-keys-safely), in the specification.

## Status and roadmap

| Live on mainnet | Live on Onyx | Tested locally |
| --- | --- | --- |
| The packages `qrc`, `qrcsigner` and `qrcregistry`, both versions of the example vault and the example admin seat.<br>The pages of the registry, the vaults and the admin seat on gnoweb.<br>The web app at rootlatch.xyz, with Rob this vault.<br>Register, Bind, and in the vault a deposit, a request, a stop and a withdrawal at once, run with the app and the Adena wallet.<br>A hand-over of the admin seat, approved with a one-time key and sent from another wallet. | The packages `qrc`, `qrcsigner` and `qrcregistry`, and both versions of the example vault.<br>The pages of the registry and the vaults on gnoweb.<br>The web app at testnet.rootlatch.xyz: Protect, the vault and its stop tickets, Recover and Renew keys, run with the Adena wallet. | Register, Bind, Rotate and Authorize (called from a realm) as real transactions on an in-memory gno.land node, with measured costs.<br>Both vaults: deposits, withdrawals that wait, stops, and withdrawals approved with a one-time key.<br>The example admin seat: a hand-over approved with a one-time key, sent from another wallet.<br>Every flow of the web app in Chrome against a local chain, with a wallet stand-in. |

### Roadmap

One leaked key should not be enough, wherever people keep funds that matter. The way there, in this order:

1. **Gno.land.** The registry and the vault are live on mainnet. Next, an independent audit of the contracts. The library on npm, with a guide for realms that want to require the second key. Signing with the 24 words on a device that stays offline. Alerts that reach the owner when no page is open.
2. **Cosmos.** A registry and a vault for chains built with the Cosmos SDK, from the same specification and test vectors, so their accounts can hold a second key of the same kind.
3. **Other chains.** Registries on other chains that can hash with SHA-256 and Keccak-256, such as EVM chains, again from the same specification and test vectors.

## License

The Gno packages in `contracts/`, published on Gno.land networks, and the chain in `practice/`, which links gno, are licensed under the GNO Network General Public License, version 6 or later, with its Strong Attribution terms: see [contracts/LICENSE.md](contracts/LICENSE.md) and [practice/LICENSE.md](practice/LICENSE.md). The rest of the repository is licensed under the [Apache License 2.0](LICENSE).

As those terms require, the web app (`web/`) and the publishing page (`publish/`), and any work based on them, may be deployed or operated only if the notice "Built on Gno.land", with an active link to https://gno.land, stays readily visible to their users. See [NOTICE](NOTICE).

Third-party code, icons, fonts and animations keep their own licenses: see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

The RootLatch name and logo, the images, videos and app icons in `web/public`, and the pictures in `docs/images`, are not covered by either license. All rights reserved.

---

RootLatch is an independent project, not affiliated with Gno.land.
