import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { sha256 } from "@noble/hashes/sha2.js";
import {
  type CommitID,
  Kit,
  authorizeMessage,
  bindMessage,
  bytesToHex,
  hexToBytes,
  idBytes,
  rotateMessage,
  verify,
} from "../src/index.js";

// The vectors are written by the Go build of the Gno contracts (see
// go/vectors_test.go). Matching them byte for byte means that what this
// library signs is what the realm on chain checks.

interface ProofVector {
  size: number;
  first: string;
  last: string;
  sha256: string;
}

interface SignatureVector {
  action: "bind" | "rotate" | "authorize";
  leaf: number;
  keyType?: string;
  key?: string;
  newRootSHA256?: string;
  newRootKeccak256?: string;
  newHeight?: number;
  app?: string;
  payload?: string;
  message: string;
  proofSHA256: ProofVector;
  proofKeccak256: ProofVector;
}

interface CommitVector {
  name: string;
  entropy: string;
  id: CommitID;
  idBytes: string;
  height: number;
  rootSHA256: string;
  rootKeccak256: string;
  signatures: SignatureVector[];
}

const file = JSON.parse(readFileSync(new URL("../../vectors/v1.json", import.meta.url), "utf8")) as {
  version: number;
  domain: string;
  commits: CommitVector[];
};

function message(id: CommitID, s: SignatureVector): Uint8Array {
  switch (s.action) {
    case "bind":
      return bindMessage(id, s.leaf, s.keyType!, hexToBytes(s.key!));
    case "rotate":
      return rotateMessage(id, s.leaf, hexToBytes(s.newRootSHA256!), hexToBytes(s.newRootKeccak256!), s.newHeight!);
    case "authorize":
      return authorizeMessage(id, s.leaf, s.app!, hexToBytes(s.payload!));
  }
}

function describeProof(proof: Uint8Array): ProofVector {
  return {
    size: proof.length,
    first: bytesToHex(proof.subarray(0, 64)),
    last: bytesToHex(proof.subarray(proof.length - 32)),
    sha256: bytesToHex(sha256(proof)),
  };
}

describe("test vectors", () => {
  it("are the version this library implements", () => {
    assert.equal(file.version, 1);
    assert.equal(file.domain, "QuantumRecoveryCommit/v1");
    assert.ok(file.commits.length > 0);
  });

  for (const commit of file.commits) {
    describe(commit.name, () => {
      const kit = Kit.derive(hexToBytes(commit.entropy), commit.id, commit.height);
      const roots = kit.roots();

      it("encodes the commit ID", () => {
        assert.equal(bytesToHex(idBytes(commit.id)), commit.idBytes);
      });

      it("derives the two roots", () => {
        assert.equal(bytesToHex(roots.sha256), commit.rootSHA256);
        assert.equal(bytesToHex(roots.keccak256), commit.rootKeccak256);
      });

      for (const s of commit.signatures) {
        it(`signs a ${s.action} request with leaf ${s.leaf}`, () => {
          const msg = message(commit.id, s);
          assert.equal(bytesToHex(msg), s.message);

          const proofs = kit.sign(s.leaf, msg);
          assert.deepEqual(describeProof(proofs.sha256), s.proofSHA256);
          assert.deepEqual(describeProof(proofs.keccak256), s.proofKeccak256);

          assert.equal(verify("sha256", roots.sha256, commit.height, s.leaf, msg, proofs.sha256), "ok");
          assert.equal(verify("keccak256", roots.keccak256, commit.height, s.leaf, msg, proofs.keccak256), "ok");
        });
      }
    });
  }
});
