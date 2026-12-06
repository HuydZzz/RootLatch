// Package keccak256 stands in, when the contracts are built as Go, for the
// crypto/keccak256 package of the Gno standard library. Both are the
// original Keccak-256, computed by the same Go code.
package keccak256

import "golang.org/x/crypto/sha3"

// Size is the size of a Keccak-256 digest in bytes.
const Size = 32

// Sum256 returns the Keccak-256 hash of data.
func Sum256(data []byte) [Size]byte {
	h := sha3.NewLegacyKeccak256()
	h.Write(data)
	var out [Size]byte
	h.Sum(out[:0])
	return out
}
