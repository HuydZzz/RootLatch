package quantumrecovery

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"flag"
	"os"
	"path/filepath"
	"testing"

	"github.com/HuydZzz/RootLatch/go/internal/gnogo"
	"github.com/HuydZzz/RootLatch/go/qrc"
	"github.com/HuydZzz/RootLatch/go/qrcsigner"
)

var update = flag.Bool("update", false, "rewrite the test vectors instead of checking them")

const vectorsFile = "../vectors/v1.json"

// The test vectors pin the protocol down for implementations in other
// languages: from the same entropy and commit ID they must reach the same
// roots, build the same messages and produce the same proofs, byte for byte.

type vectorFile struct {
	Version int            `json:"version"`
	Domain  string         `json:"domain"`
	About   string         `json:"about"`
	Commits []vectorCommit `json:"commits"`
}

type vectorCommit struct {
	Name          string            `json:"name"`
	Entropy       string            `json:"entropy"`
	ID            vectorID          `json:"id"`
	IDBytes       string            `json:"idBytes"`
	Height        int               `json:"height"`
	RootSHA256    string            `json:"rootSHA256"`
	RootKeccak256 string            `json:"rootKeccak256"`
	Signatures    []vectorSignature `json:"signatures"`
}

type vectorID struct {
	ChainID    string `json:"chainID"`
	Registry   string `json:"registry"`
	Account    string `json:"account"`
	Generation uint32 `json:"generation"`
}

type vectorSignature struct {
	Action string `json:"action"`
	Leaf   int    `json:"leaf"`

	// bind
	KeyType string `json:"keyType,omitempty"`
	Key     string `json:"key,omitempty"`
	// rotate
	NewRootSHA256    string `json:"newRootSHA256,omitempty"`
	NewRootKeccak256 string `json:"newRootKeccak256,omitempty"`
	NewHeight        int    `json:"newHeight,omitempty"`
	// authorize
	App     string `json:"app,omitempty"`
	Payload string `json:"payload,omitempty"`

	Message        string      `json:"message"`
	ProofSHA256    vectorProof `json:"proofSHA256"`
	ProofKeccak256 vectorProof `json:"proofKeccak256"`
}

// vectorProof stands for a proof without carrying its 16 kilobytes: its
// size, its first pair, its last sibling, and the SHA-256 of the whole.
type vectorProof struct {
	Size   int    `json:"size"`
	First  string `json:"first"`
	Last   string `json:"last"`
	SHA256 string `json:"sha256"`
}

func proofVector(proof []byte) vectorProof {
	sum := sha256.Sum256(proof)
	return vectorProof{
		Size:   len(proof),
		First:  hex.EncodeToString(proof[:2*qrc.HashSize]),
		Last:   hex.EncodeToString(proof[len(proof)-qrc.HashSize:]),
		SHA256: hex.EncodeToString(sum[:]),
	}
}

func buildVectors(t *testing.T) vectorFile {
	t.Helper()
	counting := make([]byte, qrcsigner.EntropySize)
	ones := make([]byte, qrcsigner.EntropySize)
	for i := range counting {
		counting[i] = byte(i)
		ones[i] = 0xff
	}
	const registry = "gno.land/r/nym-rootlatch001/qrcregistry/v1"
	const account = "g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5"

	type spec struct {
		name    string
		entropy []byte
		id      qrc.ID
		height  int
	}
	specs := []spec{
		{"first commit of an account", counting, qrc.ID{ChainID: "dev", Registry: registry, Account: account, Generation: 0}, 6},
		{"same entropy and account, after one rotation", counting, qrc.ID{ChainID: "dev", Registry: registry, Account: account, Generation: 1}, 6},
		{"another chain, account and entropy, 256 keys", ones, qrc.ID{ChainID: "onyx-1", Registry: "gno.land/r/g1us8428u2a5satrlxzagqqa5m6vmuze025anjlj/qrcregistry/v1", Account: "g1us8428u2a5satrlxzagqqa5m6vmuze025anjlj", Generation: 7}, 8},
	}

	kits := make([]*qrcsigner.Kit, len(specs))
	for i, s := range specs {
		kits[i] = qrcsigner.New(s.entropy, s.id, s.height)
	}

	file := vectorFile{
		Version: 1,
		Domain:  qrc.Domain,
		About: "Test vectors of the Quantum Recovery Commit protocol, written by the Go build of the Gno contracts. " +
			"All byte strings are hexadecimal. A proof is given by its size, its first 64 bytes, its last 32 bytes and the SHA-256 of the whole.",
	}
	for i, s := range specs {
		rootSHA256, rootKeccak256 := kits[i].Roots()
		commit := vectorCommit{
			Name:          s.name,
			Entropy:       hex.EncodeToString(s.entropy),
			ID:            vectorID{s.id.ChainID, s.id.Registry, s.id.Account, s.id.Generation},
			IDBytes:       hex.EncodeToString(s.id.Bytes()),
			Height:        s.height,
			RootSHA256:    hex.EncodeToString(rootSHA256[:]),
			RootKeccak256: hex.EncodeToString(rootKeccak256[:]),
		}

		sign := func(sig vectorSignature, msg []byte) {
			proofSHA256, proofKeccak256 := kits[i].Sign(sig.Leaf, msg)
			if err := qrc.Verify(qrc.SHA256, rootSHA256, s.height, sig.Leaf, msg, proofSHA256); err != nil {
				t.Fatalf("%s, %s: sha256: %v", s.name, sig.Action, err)
			}
			if err := qrc.Verify(qrc.Keccak256, rootKeccak256, s.height, sig.Leaf, msg, proofKeccak256); err != nil {
				t.Fatalf("%s, %s: keccak256: %v", s.name, sig.Action, err)
			}
			sig.Message = hex.EncodeToString(msg)
			sig.ProofSHA256 = proofVector(proofSHA256)
			sig.ProofKeccak256 = proofVector(proofKeccak256)
			commit.Signatures = append(commit.Signatures, sig)
		}

		last := qrc.Leaves(s.height) - 1
		key := fakeKey(48)
		sign(vectorSignature{Action: "bind", Leaf: 0, KeyType: "ML-DSA-65", Key: hex.EncodeToString(key)},
			qrc.BindMessage(s.id, 0, "ML-DSA-65", key))

		// Rotate towards the next commit of the list, or back to the first.
		next := (i + 1) % len(specs)
		nextSHA256, nextKeccak256 := kits[next].Roots()
		sign(vectorSignature{
			Action: "rotate", Leaf: 1,
			NewRootSHA256:    hex.EncodeToString(nextSHA256[:]),
			NewRootKeccak256: hex.EncodeToString(nextKeccak256[:]),
			NewHeight:        specs[next].height,
		}, qrc.RotateMessage(s.id, 1, nextSHA256, nextKeccak256, specs[next].height))

		payload := []byte("withdraw 100ugnot")
		sign(vectorSignature{Action: "authorize", Leaf: last, App: "gno.land/r/nym-rootlatch001/vault/v1", Payload: hex.EncodeToString(payload)},
			qrc.AuthorizeMessage(s.id, uint32(last), "gno.land/r/nym-rootlatch001/vault/v1", payload))

		file.Commits = append(file.Commits, commit)
	}
	return file
}

func TestVectors(t *testing.T) {
	got, err := json.MarshalIndent(buildVectors(t), "", "  ")
	if err != nil {
		t.Fatal(err)
	}
	got = append(got, '\n')

	if *update {
		if err := os.MkdirAll(filepath.Dir(vectorsFile), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(vectorsFile, got, 0o644); err != nil {
			t.Fatal(err)
		}
		t.Logf("%s rewritten", vectorsFile)
		return
	}
	want, err := os.ReadFile(vectorsFile)
	if err != nil {
		t.Fatalf("%v (run `go test -run TestVectors -update` to write the file)", err)
	}
	if !bytes.Equal(got, want) {
		t.Fatalf("%s does not match what the code produces. If the protocol changed on purpose, run `go test -run TestVectors -update`.", vectorsFile)
	}
}

// TestGeneratedCode checks that the Go packages are the Gno packages as they
// stand now.
func TestGeneratedCode(t *testing.T) {
	files, err := gnogo.Generate(contractsDir)
	if err != nil {
		t.Fatal(err)
	}
	if len(files) == 0 {
		t.Fatal("no Gno file found")
	}
	for name, want := range files {
		got, err := os.ReadFile(name)
		if err != nil {
			t.Errorf("%v (run `go generate ./...`)", err)
			continue
		}
		if !bytes.Equal(got, want) {
			t.Errorf("%s is out of date (run `go generate ./...`)", name)
		}
	}
	for _, pkg := range gnogo.Packages {
		onDisk, _ := filepath.Glob(filepath.Join(pkg, "*.go"))
		for _, name := range onDisk {
			if _, ok := files[name]; !ok {
				t.Errorf("%s has no Gno source any more (run `go generate ./...`)", name)
			}
		}
	}
}
