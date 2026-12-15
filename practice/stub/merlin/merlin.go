// Package merlin stands in for github.com/gtank/merlin, with which a validator
// agrees on a key with a signer on another machine. The practice chain has no
// validator and talks to no machine, so a transcript is never begun here.
package merlin

type Transcript struct{}

func NewTranscript(string) *Transcript {
	panic("merlin: the practice chain talks to no remote signer")
}

func (*Transcript) AppendMessage(_, _ []byte) {}

func (*Transcript) ExtractBytes([]byte, int) []byte { return nil }
