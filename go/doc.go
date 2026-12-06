// Package quantumrecovery holds what surrounds the Gno contracts in Go:
//
//   - qrc and qrcsigner, the Gno packages of the same name built as Go,
//   - tests that run the whole protocol on an in-memory gno.land node and
//     report what every step costs,
//   - the test vectors other implementations check themselves against.
//
// The Go packages are generated. After changing a Gno file, run
//
//	go generate ./...
package quantumrecovery

//go:generate go run ./internal/gen
