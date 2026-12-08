// Package brokenproofs holds only tests. They take valid requests, break them
// by the thousand, in many ways and at random, and check that the proof check
// refuses every broken one with the error its flaw calls for. A fuzz test
// then lets Go's fuzzer break them in any way it finds.
//
// The proof check tested is qrc.Verify, the Go build of
// contracts/qrc/verify.gno. TestGeneratedCode, in the folder above, checks
// that the Go build still matches the Gno source.
//
//	go test -v ./brokenproofs
//	go test -run '^$' -fuzz '^FuzzVerify$' -fuzztime 1m ./brokenproofs
package brokenproofs

import (
	"bytes"
	"fmt"
	"math/rand/v2"
	"testing"

	"github.com/HuydZzz/RootLatch/go/qrc"
	"github.com/HuydZzz/RootLatch/go/qrcsigner"
)

// drawn is the number of broken requests drawn at random for each way of
// breaking them that has too many cases to list.
const drawn = 1000

var hashes = []qrc.Hash{qrc.SHA256, qrc.Keccak256}

// A request is what qrc.Verify checks: a proof, and the commit, key number
// and message the proof claims to be for.
type request struct {
	h      qrc.Hash
	root   [qrc.HashSize]byte
	height int
	leaf   int
	msg    []byte
	proof  []byte

	by *commit // the commit whose key signed the request before it was broken
}

func (r request) verify() error {
	return qrc.Verify(r.h, r.root, r.height, r.leaf, r.msg, r.proof)
}

// clone returns a copy of r that can be changed without changing r.
func (r request) clone() request {
	r.msg = bytes.Clone(r.msg)
	r.proof = bytes.Clone(r.proof)
	return r
}

func (r request) same(o request) bool {
	return r.h == o.h && r.root == o.root && r.height == o.height && r.leaf == o.leaf &&
		bytes.Equal(r.msg, o.msg) && bytes.Equal(r.proof, o.proof)
}

func (r request) String() string {
	return fmt.Sprintf("hash %d (%s), height %d, key %d, %d-byte message, %d-byte proof",
		uint8(r.h), r.h, r.height, r.leaf, len(r.msg), len(r.proof))
}

// A commit holds both trees of one-time keys of one commit ID.
type commit struct {
	id     qrc.ID
	height int
	trees  map[qrc.Hash]*qrcsigner.Tree
}

func newCommit(fill byte, id qrc.ID, height int) *commit {
	entropy := bytes.Repeat([]byte{fill}, qrcsigner.EntropySize)
	c := &commit{id: id, height: height, trees: map[qrc.Hash]*qrcsigner.Tree{}}
	for _, h := range hashes {
		c.trees[h] = qrcsigner.NewTree(h, entropy, id, height)
	}
	return c
}

// sign returns msg signed with key number leaf of the tree of c built on h.
func (c *commit) sign(h qrc.Hash, leaf int, msg []byte) request {
	tree := c.trees[h]
	return request{h: h, root: tree.Root(), height: c.height, leaf: leaf, msg: msg, proof: tree.Sign(leaf, msg), by: c}
}

// A fixture holds the commits, and the valid requests signed with them that
// the tests break.
type fixture struct {
	commits  []*commit
	requests []request
}

func newFixture(tb testing.TB) *fixture {
	tb.Helper()
	const (
		registry = "gno.land/r/nym-rootlatch001/qrcregistry/v1"
		vault    = "gno.land/r/nym-rootlatch001/qrcvault/v2"
		account  = "g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5"
	)
	f := &fixture{commits: []*commit{
		// The first commit of an account, with 64 keys, and the commit it
		// rotates to: the same entropy at the next generation, so other keys.
		newCommit(0x01, qrc.ID{ChainID: "onyx-1", Registry: registry, Account: account, Generation: 0}, qrc.MinHeight),
		newCommit(0x01, qrc.ID{ChainID: "onyx-1", Registry: registry, Account: account, Generation: 1}, qrc.MinHeight),
		// Another account, on another chain, with 256 keys.
		newCommit(0x02, qrc.ID{ChainID: "dev", Registry: registry, Account: "g1us8428u2a5satrlxzagqqa5m6vmuze025anjlj", Generation: 3}, 8),
	}}
	key := bytes.Repeat([]byte{0x5a}, 1952) // the size of an ML-DSA-65 public key

	for i, c := range f.commits {
		next := f.commits[(i+1)%len(f.commits)]
		last := qrc.Leaves(c.height) - 1
		mid := last / 2
		messages := map[int][]byte{
			0: qrc.BindMessage(c.id, 0, "ML-DSA-65", key),
			1: qrc.RotateMessage(c.id, 1, next.trees[qrc.SHA256].Root(), next.trees[qrc.Keccak256].Root(), next.height),
			mid: qrc.AuthorizeMessage(c.id, uint32(mid), vault,
				[]byte("stop nonce 0 valid until 1798761600")),
			last: qrc.AuthorizeMessage(c.id, uint32(last), vault,
				[]byte("withdraw 2500000ugnot to "+account+" nonce 1 valid until 1798761600")),
		}
		for _, leaf := range []int{0, 1, mid, last} {
			for _, h := range hashes {
				r := c.sign(h, leaf, messages[leaf])
				if err := r.verify(); err != nil {
					tb.Fatalf("valid request refused (%v): %v", r, err)
				}
				f.requests = append(f.requests, r)
			}
		}
	}
	return f
}

// pick returns a copy of a valid request chosen at random.
func (f *fixture) pick(rng *rand.Rand) request {
	return f.requests[rng.IntN(len(f.requests))].clone()
}

// valid reports whether r is one of the valid requests.
func (f *fixture) valid(r request) bool {
	for _, v := range f.requests {
		if r.same(v) {
			return true
		}
	}
	return false
}

// expect returns the answer qrc.Verify owes r: the error of the first
// argument check r fails, in the order Verify makes them, then nil for a
// valid request and ErrMismatch for any other.
func (f *fixture) expect(r request) error {
	switch {
	case r.h != qrc.SHA256 && r.h != qrc.Keccak256:
		return qrc.ErrUnknownHash
	case r.height < qrc.MinHeight || r.height > qrc.MaxHeight:
		return qrc.ErrHeight
	case r.leaf < 0 || r.leaf >= 1<<r.height:
		return qrc.ErrLeafIndex
	case len(r.proof) != qrc.SignatureSize+r.height*qrc.HashSize:
		return qrc.ErrProofSize
	case f.valid(r):
		return nil
	}
	return qrc.ErrMismatch
}

// A breakage is one way of breaking a valid request, with the error
// qrc.Verify must refuse it with. It either draws a broken request at
// random, drawn times, or lists every case there is.
type breakage struct {
	name  string
	want  error
	draw  func(f *fixture, rng *rand.Rand) request
	every func(f *fixture) []request
}

// A proof is a Lamport signature, 256 pairs of 32-byte hashes in each of
// which one digest bit shows a secret, followed by the path: one sibling
// hash per level of the tree.
var breakages = []breakage{
	{
		name: "a bit of the signature flipped", want: qrc.ErrMismatch,
		draw: func(f *fixture, rng *rand.Rand) request {
			r := f.pick(rng)
			flipBit(r.proof, rng.IntN(qrc.SignatureSize*8))
			return r
		},
	},
	{
		name: "a bit of the path flipped", want: qrc.ErrMismatch,
		draw: func(f *fixture, rng *rand.Rand) request {
			r := f.pick(rng)
			flipBit(r.proof, qrc.SignatureSize*8+rng.IntN(r.height*qrc.HashSize*8))
			return r
		},
	},
	{
		name: "2 to 64 bits flipped", want: qrc.ErrMismatch,
		draw: func(f *fixture, rng *rand.Rand) request {
			r := f.pick(rng)
			bits := map[int]bool{}
			for n := 2 + rng.IntN(63); len(bits) < n; {
				bits[rng.IntN(len(r.proof)*8)] = true
			}
			for bit := range bits {
				flipBit(r.proof, bit)
			}
			return r
		},
	},
	{
		name: "a hash overwritten with random bytes", want: qrc.ErrMismatch,
		draw: func(f *fixture, rng *rand.Rand) request {
			r := f.pick(rng)
			h := hashAt(r.proof, rng.IntN(len(r.proof)/qrc.HashSize))
			was := bytes.Clone(h)
			for bytes.Equal(h, was) {
				fillRandom(rng, h)
			}
			return r
		},
	},
	{
		name: "1 to 512 bytes zeroed", want: qrc.ErrMismatch,
		draw: func(f *fixture, rng *rand.Rand) request {
			r := f.pick(rng)
			for {
				n := 1 + rng.IntN(512)
				at := rng.IntN(len(r.proof) - n + 1)
				if run := r.proof[at : at+n]; !allZero(run) {
					clear(run)
					return r
				}
			}
		},
	},
	{
		// The verifier hashes what should be a secret, so a secret's hash
		// shown in its place is hashed once too often.
		name: "a secret replaced by its hash", want: qrc.ErrMismatch,
		draw: func(f *fixture, rng *rand.Rand) request {
			r := f.pick(rng)
			bit := rng.IntN(qrc.DigestBits)
			secret := hashAt(r.proof, 2*bit+digestBit(r.h.Sum(r.msg), bit))
			hashed := r.h.Sum(secret)
			copy(secret, hashed[:])
			return r
		},
	},
	{
		name: "the two hashes of a pair swapped", want: qrc.ErrMismatch,
		draw: func(f *fixture, rng *rand.Rand) request {
			r := f.pick(rng)
			pair := rng.IntN(qrc.DigestBits)
			swap(hashAt(r.proof, 2*pair), hashAt(r.proof, 2*pair+1))
			return r
		},
	},
	{
		name: "two pairs swapped", want: qrc.ErrMismatch,
		draw: func(f *fixture, rng *rand.Rand) request {
			r := f.pick(rng)
			i := rng.IntN(qrc.DigestBits)
			j := otherThan(rng, qrc.DigestBits, i)
			swap(pairAt(r.proof, i), pairAt(r.proof, j))
			return r
		},
	},
	{
		name: "two siblings of the path swapped", want: qrc.ErrMismatch,
		draw: func(f *fixture, rng *rand.Rand) request {
			r := f.pick(rng)
			i := rng.IntN(r.height)
			j := otherThan(rng, r.height, i)
			swap(hashAt(r.proof, 2*qrc.DigestBits+i), hashAt(r.proof, 2*qrc.DigestBits+j))
			return r
		},
	},
	{
		// A real signature of the same message by another key of the same
		// tree, followed by this key's path.
		name: "the signature of another key of the commit", want: qrc.ErrMismatch,
		draw: func(f *fixture, rng *rand.Rand) request {
			r := f.pick(rng)
			other := r.by.trees[r.h].Sign(otherThan(rng, qrc.Leaves(r.height), r.leaf), r.msg)
			copy(r.proof[:qrc.SignatureSize], other)
			return r
		},
	},
	{
		name: "the path of another key of the commit", want: qrc.ErrMismatch,
		draw: func(f *fixture, rng *rand.Rand) request {
			r := f.pick(rng)
			other := r.by.trees[r.h].Sign(otherThan(rng, qrc.Leaves(r.height), r.leaf), r.msg)
			copy(r.proof[qrc.SignatureSize:], other[qrc.SignatureSize:])
			return r
		},
	},
	{
		// The start of this proof, the rest of another valid proof of the
		// same size, cut where the two differ on both sides of the cut.
		name: "two valid proofs spliced", want: qrc.ErrMismatch,
		draw: func(f *fixture, rng *rand.Rand) request {
			r := f.pick(rng)
			var others []request
			for _, o := range f.requests {
				if o.h == r.h && o.height == r.height && !bytes.Equal(o.proof, r.proof) {
					others = append(others, o)
				}
			}
			o := others[rng.IntN(len(others))]
			first, last := differ(r.proof, o.proof)
			cut := first + 1 + rng.IntN(last-first)
			copy(r.proof[cut:], o.proof[cut:])
			return r
		},
	},
	{
		name: "the proof cut short", want: qrc.ErrProofSize,
		draw: func(f *fixture, rng *rand.Rand) request {
			r := f.pick(rng)
			r.proof = r.proof[:rng.IntN(len(r.proof))]
			return r
		},
	},
	{
		name: "the proof made longer", want: qrc.ErrProofSize,
		draw: func(f *fixture, rng *rand.Rand) request {
			r := f.pick(rng)
			extra := make([]byte, 1+rng.IntN(4096))
			fillRandom(rng, extra)
			r.proof = append(r.proof, extra...)
			return r
		},
	},
	{
		name: "a bit of the message flipped", want: qrc.ErrMismatch,
		draw: func(f *fixture, rng *rand.Rand) request {
			r := f.pick(rng)
			flipBit(r.msg, rng.IntN(len(r.msg)*8))
			return r
		},
	},
	{
		name: "the message cut short", want: qrc.ErrMismatch,
		draw: func(f *fixture, rng *rand.Rand) request {
			r := f.pick(rng)
			r.msg = r.msg[:rng.IntN(len(r.msg))]
			return r
		},
	},
	{
		name: "the message made longer", want: qrc.ErrMismatch,
		draw: func(f *fixture, rng *rand.Rand) request {
			r := f.pick(rng)
			extra := make([]byte, 1+rng.IntN(64))
			fillRandom(rng, extra)
			r.msg = append(r.msg, extra...)
			return r
		},
	},
	{
		name: "a message of random bytes", want: qrc.ErrMismatch,
		draw: func(f *fixture, rng *rand.Rand) request {
			r := f.pick(rng)
			r.msg = make([]byte, rng.IntN(1024))
			fillRandom(rng, r.msg)
			return r
		},
	},
	{
		name: "the message of another request", want: qrc.ErrMismatch,
		every: func(f *fixture) []request {
			var messages [][]byte
			for _, r := range f.requests {
				if !containsBytes(messages, r.msg) {
					messages = append(messages, r.msg)
				}
			}
			var out []request
			for _, r := range f.requests {
				for _, m := range messages {
					if !bytes.Equal(m, r.msg) {
						b := r.clone()
						b.msg = bytes.Clone(m)
						out = append(out, b)
					}
				}
			}
			return out
		},
	},
	{
		name: "another key number", want: qrc.ErrMismatch,
		draw: func(f *fixture, rng *rand.Rand) request {
			r := f.pick(rng)
			r.leaf = otherThan(rng, qrc.Leaves(r.height), r.leaf)
			return r
		},
	},
	{
		name: "a bit of the root flipped", want: qrc.ErrMismatch,
		draw: func(f *fixture, rng *rand.Rand) request {
			r := f.pick(rng)
			flipBit(r.root[:], rng.IntN(qrc.HashSize*8))
			return r
		},
	},
	{
		// Every other root of the fixture: the roots of other commits, and
		// the root of the same commit's other tree.
		name: "the root of another tree", want: qrc.ErrMismatch,
		every: func(f *fixture) []request {
			var out []request
			for _, r := range f.requests {
				for _, c := range f.commits {
					for _, h := range hashes {
						if root := c.trees[h].Root(); root != r.root {
							b := r.clone()
							b.root = root
							out = append(out, b)
						}
					}
				}
			}
			return out
		},
	},
	{
		name: "checked with the other hash function", want: qrc.ErrMismatch,
		every: func(f *fixture) []request {
			var out []request
			for _, r := range f.requests {
				b := r.clone()
				b.h = qrc.SHA256 + qrc.Keccak256 - r.h
				out = append(out, b)
			}
			return out
		},
	},
	{
		// The same message signed with the same key number of another commit
		// of the same size: a valid proof, but for that other commit.
		name: "the same request signed by another commit", want: qrc.ErrMismatch,
		every: func(f *fixture) []request {
			var out []request
			for _, r := range f.requests {
				for _, c := range f.commits {
					if c != r.by && c.height == r.height {
						b := c.sign(r.h, r.leaf, r.msg)
						b.root, b.by = r.root, r.by
						out = append(out, b)
					}
				}
			}
			return out
		},
	},
	{
		// The tree claimed one level taller, with a sibling added on top of
		// the path.
		name: "a level added to the tree", want: qrc.ErrMismatch,
		draw: func(f *fixture, rng *rand.Rand) request {
			r := f.pick(rng)
			r.height++
			sibling := make([]byte, qrc.HashSize)
			fillRandom(rng, sibling)
			r.proof = append(r.proof, sibling...)
			return r
		},
	},
}

// TestBrokenProofs breaks the valid requests in every way of breakages, each
// case drawn from a fixed seed so that every run checks the same ones.
func TestBrokenProofs(t *testing.T) {
	f := newFixture(t)
	total := 0
	for k, b := range breakages {
		t.Run(b.name, func(t *testing.T) {
			var cases []request
			if b.every != nil {
				cases = b.every(f)
			} else {
				rng := rand.New(rand.NewPCG(20261208, uint64(k)))
				for range drawn {
					cases = append(cases, b.draw(f, rng))
				}
			}
			if len(cases) == 0 {
				t.Fatal("no case")
			}
			for i, r := range cases {
				// The case must be what this way of breaking claims: not a
				// valid request, and broken where it calls for want.
				if got := f.expect(r); got != b.want {
					t.Fatalf("case %d (%v) calls for %v, not %v", i, r, got, b.want)
				}
				if err := r.verify(); err != b.want {
					t.Fatalf("case %d (%v): Verify returned %v, want %v", i, r, err, b.want)
				}
			}
			total += len(cases)
			t.Logf("%d broken requests, all refused: %v", len(cases), b.want)
		})
	}
	t.Logf("%d broken requests in %d ways, all refused", total, len(breakages))
}

// FuzzVerify hands the valid requests to Go's fuzzer, which edits them at
// will: which request, its hash function, height and key number, bytes
// anywhere in its root, its message and its proof, and the length of the
// message and of the proof. Whatever comes out must get the answer expect
// gives: refused with the matching error, unless it is still one of the
// valid requests.
func FuzzVerify(f *testing.F) {
	fx := newFixture(f)

	// An edit of a valid request. The bytes of an XOR are XORed in from the
	// position given, wrapping around the end. A message or a proof is first
	// made longer, with zeros, or shorter.
	type edit struct {
		which, hashShift uint8
		rootAt           uint8
		rootXOR          []byte
		heightShift      int8
		leafShift        int32
		msgResize        int16
		msgAt            uint16
		msgXOR           []byte
		proofResize      int32
		proofAt          uint32
		proofXOR         []byte
	}
	apply := func(e edit) request {
		r := fx.requests[int(e.which)%len(fx.requests)].clone()
		r.h += qrc.Hash(e.hashShift)
		xorInto(r.root[:], int(e.rootAt), e.rootXOR)
		r.height += int(e.heightShift)
		r.leaf += int(e.leafShift)
		r.msg = resized(r.msg, int(e.msgResize))
		xorInto(r.msg, int(e.msgAt), e.msgXOR)
		r.proof = resized(r.proof, int(e.proofResize))
		xorInto(r.proof, int(e.proofAt), e.proofXOR)
		return r
	}

	// Where the fuzzer starts from. These also run as they are with every
	// go test. Requests 16 to 23 have 256 keys, the others 64.
	for _, e := range []edit{
		{}, // a valid request, unchanged
		{which: 1, proofAt: 1000, proofXOR: []byte{4}},   // a bit of the signature
		{which: 18, proofAt: 16424, proofXOR: []byte{1}}, // a bit of the path
		{which: 2, hashShift: 1},                         // the other hash function
		{which: 3, hashShift: 2},                         // an unknown one
		{which: 4, rootAt: 7, rootXOR: []byte{16}},       // a bit of the root
		{which: 5, leafShift: 1},                         // another key number
		{which: 8, leafShift: 64},                        // one out of range
		{which: 6, msgAt: 40, msgXOR: []byte{1}},         // a bit of the message
		{which: 11, msgResize: -1},                       // the message cut short
		{which: 12, msgResize: 1},                        // made longer
		{which: 16, heightShift: 1, proofResize: 32, proofAt: 16640, proofXOR: []byte{9}}, // a level added
		{which: 17, heightShift: -1, proofResize: -32},                                    // a level removed
		{which: 9, heightShift: 11},                                                       // a height out of range
		{which: 7, proofResize: -1},                                                       // the proof cut short
		{which: 10, proofResize: 100},                                                     // made longer
	} {
		f.Add(e.which, e.hashShift, e.rootAt, e.rootXOR, e.heightShift, e.leafShift,
			e.msgResize, e.msgAt, e.msgXOR, e.proofResize, e.proofAt, e.proofXOR)
	}

	f.Fuzz(func(t *testing.T, which, hashShift, rootAt uint8, rootXOR []byte, heightShift int8, leafShift int32,
		msgResize int16, msgAt uint16, msgXOR []byte, proofResize int32, proofAt uint32, proofXOR []byte) {
		r := apply(edit{which, hashShift, rootAt, rootXOR, heightShift, leafShift,
			msgResize, msgAt, msgXOR, proofResize, proofAt, proofXOR})
		err := r.verify()
		if want := fx.expect(r); err != want {
			t.Fatalf("%v: Verify returned %v, want %v", r, err, want)
		}
	})
}

func flipBit(b []byte, bit int) {
	b[bit/8] ^= 0x80 >> (bit % 8)
}

// digestBit returns digest bit number i, the first bit being the highest
// bit of the first byte, as qrc.Verify reads them.
func digestBit(digest [qrc.HashSize]byte, i int) int {
	return int(digest[i/8]>>(7-i%8)) & 1
}

// hashAt returns hash number i of a proof: the signature holds two per
// digest bit, then the path one per level.
func hashAt(proof []byte, i int) []byte {
	return proof[i*qrc.HashSize : (i+1)*qrc.HashSize]
}

// pairAt returns the pair of hashes of digest bit number i.
func pairAt(proof []byte, i int) []byte {
	return proof[2*i*qrc.HashSize : (2*i+2)*qrc.HashSize]
}

func swap(a, b []byte) {
	for i := range a {
		a[i], b[i] = b[i], a[i]
	}
}

// otherThan returns a number from 0 to n-1 other than not.
func otherThan(rng *rand.Rand, n, not int) int {
	i := rng.IntN(n - 1)
	if i >= not {
		i++
	}
	return i
}

func fillRandom(rng *rand.Rand, b []byte) {
	for i := range b {
		b[i] = byte(rng.Uint32())
	}
}

func allZero(b []byte) bool {
	for _, v := range b {
		if v != 0 {
			return false
		}
	}
	return true
}

// differ returns the first and the last index at which a and b, of the same
// length, differ.
func differ(a, b []byte) (first, last int) {
	first, last = -1, -1
	for i := range a {
		if a[i] != b[i] {
			if first < 0 {
				first = i
			}
			last = i
		}
	}
	return first, last
}

func containsBytes(list [][]byte, b []byte) bool {
	for _, v := range list {
		if bytes.Equal(v, b) {
			return true
		}
	}
	return false
}

// xorInto XORs x into b, starting at index at and wrapping around the end.
func xorInto(b []byte, at int, x []byte) {
	if len(b) == 0 {
		return
	}
	at %= len(b)
	for i, v := range x {
		b[(at+i)%len(b)] ^= v
	}
}

// resized returns b made n bytes longer, with zeros, or -n bytes shorter, at
// most 65536 bytes either way.
func resized(b []byte, n int) []byte {
	n = max(-65536, min(n, 65536))
	if n >= 0 {
		return append(b, make([]byte, n)...)
	}
	return b[:max(0, len(b)+n)]
}
