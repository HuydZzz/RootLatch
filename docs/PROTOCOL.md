# Quantum Recovery Commit, version 1

This document specifies the protocol RootLatch implements. The registry realm on Gno.land (`contracts/qrcregistry`) is one implementation of it. The keys, messages and proofs described here do not depend on Gno.land: any chain that can compute SHA-256 and Keccak-256 can verify them.

The source of truth is the code: `contracts/qrc` for messages and proofs, `contracts/qrcsigner` for the reference key derivation, `sdk/src/newkey.ts` for the default new key. `vectors/v1.json` holds test vectors for the messages, the proofs and the key derivation, and `sdk/test/newkey.test.ts` pins the default new key.

## 1. Overview

An account owner keeps 32 bytes of entropy, written down as 24 words. From them a signer derives a **kit**: two trees of Lamport one-time keys, one built with SHA-256 and one with Keccak-256. The **commit** is the pair of Merkle roots of these trees, with their height.

The account registers its commit once, with its usual key. From then on a **request** signed by one-time key number `leaf` of both trees can:

- **Bind** new public key bytes to the account,
- **Rotate** the commit to two new trees,
- **Authorize** a payload defined by another realm.

The registry checks both signatures, marks the leaf as spent and refuses it forever.

## 2. Primitives

### Hash functions

`H` is one of:

| Name | Function | Identifier in `qrc` |
| --- | --- | --- |
| SHA-256 | FIPS 180-4 | `qrc.SHA256 = 1` |
| Keccak-256 | Keccak with the original padding, as Ethereum uses it; FIPS 202 SHA3-256 differs from it only in the padding byte | `qrc.Keccak256 = 2` |

Both produce 32 bytes. Everything below exists twice, once per hash function. The two copies never share a hash call.

### Lamport keys

A key signs a 256-bit digest. It holds 256 pairs of 32-byte secrets `s[i][0]`, `s[i][1]`. Its public key is the 512 hashes, pair after pair:

```text
PK = H(s[0][0]) || H(s[0][1]) || H(s[1][0]) || ... || H(s[255][1])      16,384 bytes
```

To sign a message, compute `d = H(message)`. Bit `i` of `d`, counted from the most significant bit of byte 0, selects `s[i][0]` if it is 0 and `s[i][1]` if it is 1. The signature is the public key with the hash of every selected secret replaced by the secret itself:

```text
signature = PK, with H(s[i][d_i]) replaced by s[i][d_i] for all i      16,384 bytes
```

Hashing the 256 selected values in place turns a signature back into the public key. A signature made with another key, or over another digest, gives back other bytes.

A Lamport key may sign one message. Each further message reveals both secrets of more pairs and makes a forgery cheaper.

### Merkle tree

The commit is the root of an RFC 6962 Merkle tree whose leaves are the public keys, for a number of leaves that is a power of two:

```text
leaf  = H(0x00 || PK)
inner = H(0x01 || left || right)
```

A Lamport secret is hashed without prefix: at 32 bytes it can never be confused with a leaf or an inner node input.

The tree height is between 6 and 16, that is 64 to 65,536 one-time keys. The LAWS of gno.land ask for at least 64.

## 3. Commit ID

Every commit has an ID:

| Field | Meaning |
| --- | --- |
| `ChainID` | the chain the registry runs on |
| `Registry` | the package path (or address) of the registry that stores the commit |
| `Account` | the account, written as the chain writes it (on Gno.land, lower-case bech32) |
| `Generation` | the number of times the account has rotated its commit |

Its encoding, with big-endian integers:

```text
ID = uint16 len(ChainID) || ChainID || uint16 len(Registry) || Registry
     || uint16 len(Account) || Account || uint32 Generation
```

Messages carry the ID, so a signature made for one commit is worthless for any other. The signer derives keys from it, so two commits never share a one-time key.

## 4. Messages

Every signed message starts with a common header:

```text
header = "QuantumRecoveryCommit/v1" || 0x00 || action || ID || uint32 leaf
```

`action` is one byte. All integers are big-endian, and every variable-length field carries its length, so two different requests never produce the same bytes. The body that follows the header depends on the action:

```text
Bind       action 1   header || uint16 len(keyType) || keyType || uint32 len(key) || key
Rotate     action 2   header || rootSHA256 (32 bytes) || rootKeccak256 (32 bytes) || uint8 height
Authorize  action 3   header || uint16 len(app) || app || uint32 len(payload) || payload
```

- **Bind.** `keyType` is a free label naming the scheme of `key`, for instance `ML-DSA-65`.
- **Rotate.** The new roots and height replace the current commit.
- **Authorize.** `app` is the package path of the realm the approval is meant for. No other realm can use it. What `payload` means is up to that realm.

## 5. Proofs and verification

A proof is a signature followed by the sibling hashes on the way from the leaf to the root, bottom first:

```text
proof = signature (16,384 bytes) || sibling_0 || sibling_1 || ... || sibling_(height-1)
```

Its size is exactly `16,384 + 32 × height` bytes: 16,576 for 64 keys, 16,896 for 65,536.

`Verify(H, root, height, leaf, message, proof)` accepts if and only if:

1. `height` is between 6 and 16, `0 ≤ leaf < 2^height`, and the proof has exactly the size above;
2. with `d = H(message)`, hashing in place the 256 values the bits of `d` select in the signature gives back a public key `PK`;
3. starting from `node = H(0x00 || PK)` and `index = leaf`, for each level from 0 to `height - 1`: if `index` is even, `node = H(0x01 || node || sibling)`, otherwise `node = H(0x01 || sibling || node)`; then `index = index / 2`;
4. the final `node` equals `root`.

A request is valid when the SHA-256 proof verifies against the SHA-256 root and the Keccak-256 proof verifies against the Keccak-256 root, for the same message and the same `leaf`.

Checking one proof takes one hash of the message, 257 hash calls for the signature (one of them over the 16,385 bytes of a leaf) and one per tree level.

## 6. Registry rules

These are the rules of `qrcregistry`, the Gno.land registry. A registry on another chain must keep the same guarantees.

- **Register(rootSHA256, rootKeccak256, height).** The caller must be the account itself, with its own key: on Gno.land a direct call or a script it runs, and never a session key. An account registers once. The roots must be non-zero and different from each other. Nothing checks that they come from a kit of that height: the client derives them and checks them before sending.
- **Bind(account, leaf, keyType, key, proofSHA256, proofKeccak256).** Anyone may send it. `keyType` holds 1 to 64 characters: letters and digits, and from the second character on also `-`, `.`, `_`, `+`, `/`. `key` holds 1 to 65,536 bytes; a longer key can be bound as a digest under a label that says so. The leaf is spent and the key becomes the account's bound key.
- **Rotate(account, leaf, newRootSHA256, newRootKeccak256, height, proofSHA256, proofKeccak256).** Anyone may send it. Neither new root may be a current or earlier root of the account. The leaf is spent, the generation goes up by one, every leaf of the new trees is unspent, and the bound key stays.
- **Authorize(account, leaf, payload, proofSHA256, proofKeccak256).** Only a realm may call it. The message is built with the caller's package path as `app`. The account must be written in its canonical form. The leaf is spent.
- **Spent leaves.** A leaf that has signed a successful request is refused forever. After a rotation, proofs against the replaced trees fail, since both the roots and the generation have changed.
- **Spelling of addresses.** Gno.land reads the same address in four spellings (lower or upper case, bech32 or bech32m checksum). Commits are kept and signed for under the lower-case bech32 spelling. Bind, Rotate and the read functions fold the other three to it; Authorize refuses them.
- **No owner.** The realm has no administrator and no parameter that can change after deployment. A commit is never deleted.

The realm emits `Registered`, `Bound`, `Rotated` and `Authorized` events. It answers `Has`, `Count`, `IsUsed`, `Key`, `KeyBase64`, `Lookup` (JSON) and `Latest` (JSON), and renders its own pages on gnoweb.

On Gno.land, roots are passed as 64 hexadecimal characters, and heights and leaves as integers. In a transaction, the byte arguments (key, payload and proofs) are written in base64.

## 7. Key derivation

Nothing on chain depends on how secrets are derived: a commit made by any signer verifies, as long as its keys are Lamport keys laid out as above. This is the derivation of the reference signer (`contracts/qrcsigner`), which the library and the app follow.

### Entropy and words

A kit comes from 32 bytes of entropy, drawn from the platform's secure random generator. People keep them as the 24 words of the BIP-39 English list that encode them; the last word holds a checksum. These words are a secret of their own. They must not be a wallet's seed phrase, nor be derived from the account's classical key.

### Tree seeds

Each tree gets a seed computed with the hash function of the other tree:

```text
seed(SHA256)    = Keccak256("QuantumRecoveryCommit/v1/seed/sha256"    || 0x00 || entropy)
seed(Keccak256) = SHA256(   "QuantumRecoveryCommit/v1/seed/keccak256" || 0x00 || entropy)
```

If one function were ever broken badly enough to walk back from the published hashes of its tree to that tree's seed, the entropy would still sit behind the other function. From there on a tree uses only its own function.

### Secrets

The secret of side `side` (0 or 1) of digest bit `bit`, in one-time key number `leaf`:

```text
info              = "QuantumRecoveryCommit/v1/secret" || 0x00 || ID || uint32 leaf || uint16 bit || uint8 side
secret(SHA256)    = HMAC-SHA256(key = seed(SHA256), message = info)
secret(Keccak256) = Keccak256(seed(Keccak256) || info)
```

Since `info` holds the commit ID, two commits never share a key, whatever the chain, registry, account or generation. The height is not part of `info`: a commit ID goes with a single height. The keys of a generation are derived with the chain ID in force when the generation began.

### The default new key

When an account binds a new key with Recover, the app offers by default an ML-DSA-65 key derived from the same entropy, so that the 24 words remain the only thing to back up. The owner may bind a key of their own instead. The default key comes from:

```text
seed = HMAC-SHA256(key = entropy,
                   message = "QuantumRecoveryCommit/v1/new-key/ML-DSA-65" || 0x00
                             || uint16 len(account) || account || uint32 index)
(publicKey, secretKey) = ML-DSA-65 key generation from seed (FIPS 204)
```

`account` is written in lower-case bech32, the spelling the registry keeps: another spelling of the same address gives another key. The public key is 1,952 bytes and is bound under the label `ML-DSA-65`. It does not depend on the generation, so an account keeps the same new key across rotations; `index` is there to replace it if it ever leaks. Whoever holds the words can compute this key, exactly as they can sign with the one-time keys, so deriving it from the words adds no new risk.

## 8. Using the keys safely

- **One signature per key.** A signer must treat a leaf as spent as soon as a signature made with it leaves its hands, even if the transaction that carried it fails, and never sign another message with it. The library keeps a journal of what each key signed; the app stores it in the browser.
- **Restored devices.** A device restored from the words does not know what another device signed. It picks leaves at random, which makes a clash unlikely, and should rotate soon.
- **The last key.** Once every key of a commit is spent, the account can never bind, rotate or authorize again. A wallet keeps the last key of a commit for a rotation.
- **Pending requests.** A signed request stays valid until its leaf is spent or the account rotates, and requests take effect in the order they land, whoever sends them. Only a rotation cancels a pending request.
- **Approvals.** The registry gives an approval no deadline and no nonce. A realm that accepts approvals puts both in its payload and checks them. An approval names a package path, so the signer checks what runs at that path before signing. `contracts/qrcvault` shows one way: each withdrawal it pays carries the account's next nonce and a time limit, in a line the vault writes itself from the arguments of the call.
- **Registration.** Register while the usual key is still safe. Whoever holds the usual key before the owner registers could register a commit of their own.

## 9. Test vectors

`vectors/v1.json` is written by the Go build of the contracts (`go/`). It holds three commits: the first commit of an account, the same entropy and account after one rotation, and another chain, account and entropy with 256 keys. For each: the entropy, the commit ID and its encoding, the height, both roots, and one Bind, one Rotate and one Authorize request with their message and both proofs. A proof is given by its size, its first 64 bytes, its last 32 bytes and the SHA-256 of the whole. `go test` and the library's tests check themselves against this file.

## 10. Other chains

The messages, keys and proofs are the same on every chain. What a registry on another chain decides for itself:

- the strings that go into the commit ID: its chain ID, its own address or path, and the account as that chain writes it;
- how it makes sure that only the account itself registers;
- how requests and proofs reach it, and how it stores commits and spent leaves;
- how the chain lets an account switch to its bound key once it supports post-quantum keys.

SHA-256 and Keccak-256 are available on many chains, Gno.land among them. Each new registry should check itself against the test vectors, and add vectors with its own chain ID and path.
