//go:build !js

package main

import (
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"testing"

	"github.com/HuydZzz/RootLatch/go/qrc"
	"github.com/HuydZzz/RootLatch/go/qrcsigner"
)

const (
	chainID = "practice-1"
	genesis = 1_765_800_000
	gnot    = 1_000_000
)

// start makes a chain the way the page does, from the same packages.
func start(t *testing.T) *Chain {
	t.Helper()
	out, err := exec.Command("go", "list", "-m", "-f", "{{.Dir}}", "github.com/gnolang/gno").Output()
	if err != nil {
		t.Fatal(err)
	}
	bundle, err := MakeBundle(strings.TrimSpace(string(out)), filepath.Join("..", "contracts"))
	if err != nil {
		t.Fatal(err)
	}
	c, err := Start(Config{ChainID: chainID, Time: genesis, Packages: bundle.Packages})
	if err != nil {
		t.Fatal(err)
	}
	return c
}

// robbery is a chain with a vault to rob: an owner with 64 one-time keys and
// 5 GNOT behind a wait of two minutes.
type robbery struct {
	t     *testing.T
	c     *Chain
	now   int64
	owner string
	id    qrc.ID
	kit   *qrcsigner.Kit
}

func newRobbery(t *testing.T) *robbery {
	r := &robbery{t: t, c: start(t), now: genesis}
	r.owner = r.c.Wallet("owner")
	r.accepted(Tx{From: "faucet", Msgs: []Msg{{To: r.owner, Send: 8 * gnot}, {To: r.c.Wallet("safe"), Send: 2 * gnot}}})
	r.id = qrc.ID{ChainID: chainID, Registry: registryPath, Account: r.owner}
	r.kit = kit("the words of the owner", r.id)
	a, b := r.kit.Roots()
	r.accepted(Tx{From: "owner", Msgs: []Msg{{PkgPath: registryPath, Func: "Register", Args: []string{hex.EncodeToString(a[:]), hex.EncodeToString(b[:]), "6"}}}})
	r.accepted(Tx{From: "owner", Msgs: []Msg{{PkgPath: vaultPath, Func: "Deposit", Args: []string{"120"}, Send: 5 * gnot}}})
	return r
}

func kit(words string, id qrc.ID) *qrcsigner.Kit {
	entropy := sha256.Sum256([]byte(words))
	return qrcsigner.New(entropy[:], id, 6)
}

// send puts tx in the next block, five seconds after the last one.
func (r *robbery) send(tx Tx) Result {
	r.t.Helper()
	r.now += 5
	block, err := r.c.Block(r.now, []Tx{tx})
	if err != nil {
		r.t.Fatal(err)
	}
	return block.Results[0]
}

func (r *robbery) accepted(tx Tx) {
	r.t.Helper()
	if res := r.send(tx); res.Refused != "" {
		r.t.Fatalf("%+v refused: %s", tx, res.Refused)
	}
}

func (r *robbery) refused(tx Tx, why string) {
	r.t.Helper()
	res := r.send(tx)
	if res.Refused == "" {
		r.t.Fatalf("%+v accepted, want a refusal: %s", tx, why)
	}
	if !strings.Contains(res.Refused, why) {
		r.t.Fatalf("%+v refused with\n%s\nwant %q in it", tx, res.Refused, why)
	}
}

func (r *robbery) call(from, function string, args ...string) Tx {
	return Tx{From: from, Msgs: []Msg{{PkgPath: vaultPath, Func: function, Args: args}}}
}

// withdraw is a withdrawal of amount to the address to, approved by one-time
// key number leaf of k.
func (r *robbery) withdraw(k *qrcsigner.Kit, from string, amount int, to string, nonce, leaf int) Tx {
	until := r.now + 3600
	line := fmt.Sprintf("withdraw %dugnot to %s nonce %d valid until %d", amount, to, nonce, until)
	a, b := k.Sign(leaf, qrc.AuthorizeMessage(r.id, uint32(leaf), vaultPath, []byte(line)))
	return r.call(from, "Withdraw", r.owner, strconv.Itoa(amount), to, strconv.Itoa(nonce), strconv.FormatInt(until, 10), strconv.Itoa(leaf), base64.StdEncoding.EncodeToString(a), base64.StdEncoding.EncodeToString(b))
}

func (r *robbery) stop(nonce, leaf int) Tx {
	until := r.now + 3600
	line := fmt.Sprintf("stop nonce %d valid until %d", nonce, until)
	a, b := r.kit.Sign(leaf, qrc.AuthorizeMessage(r.id, uint32(leaf), vaultPath, []byte(line)))
	return r.call("safe", "Stop", r.owner, strconv.Itoa(nonce), strconv.FormatInt(until, 10), strconv.Itoa(leaf), base64.StdEncoding.EncodeToString(a), base64.StdEncoding.EncodeToString(b))
}

func (r *robbery) holds(address string, want int64) {
	r.t.Helper()
	got, err := r.c.Balance(address)
	if err != nil {
		r.t.Fatal(err)
	}
	if got != want {
		r.t.Fatalf("%s holds %d ugnot, want %d", address, got, want)
	}
}

// The thief signs with the owner's wallet key, and tries every move the page
// offers. The owner stops it, and the thief ends with nothing.
func TestStopped(t *testing.T) {
	r := newRobbery(t)
	thief := r.c.Wallet("thief")
	five := strconv.Itoa(5 * gnot)

	// Before asking: a second key of the thief's own does not pass for the owner's.
	forged := kit("the words of the thief", r.id)
	r.refused(r.withdraw(forged, "owner", 5*gnot, thief, 0, 0), "sha256 proof rejected")
	a, b := forged.Roots()
	r.refused(Tx{From: "owner", Msgs: []Msg{{PkgPath: registryPath, Func: "Register", Args: []string{hex.EncodeToString(a[:]), hex.EncodeToString(b[:]), "6"}}}}, "only its one-time keys can replace it")

	// The wallet key can ask, and has to wait.
	r.accepted(r.call("owner", "Request", five, thief))
	r.refused(r.call("owner", "Release", r.owner), "this withdrawal waits until")
	// A deposit with a shorter wait is taken, and shortens nothing.
	r.accepted(Tx{From: "owner", Msgs: []Msg{{PkgPath: vaultPath, Func: "Deposit", Args: []string{"60"}, Send: 1}}})
	if got := lookup(t, r); got.Delay != 120 || got.PendingAmount != 5*gnot {
		t.Fatalf("after a deposit with a shorter wait, the vault says %+v", got)
	}

	stop := r.stop(0, 0)
	r.accepted(stop)
	r.refused(r.call("owner", "Request", five, thief), "a one-time key stopped this account")
	r.refused(stop, "this account is stopped already")
	// Waiting does not help any more.
	r.now += 600
	r.refused(r.call("owner", "Release", r.owner), "no withdrawal of this account is waiting")

	// The owner moves the GNOT with the next one-time key, at once. That key
	// is then worth nothing to whoever copies it.
	home := r.c.Wallet("new wallet")
	out := r.withdraw(r.kit, "safe", 5*gnot, home, 1, 1)
	r.accepted(out)
	r.holds(home, 5*gnot)
	r.holds(thief, 0)
	r.refused(r.withdraw(r.kit, "owner", 1, thief, 2, 1), "this one-time key was already used")
}

// Nobody stops the thief, who is paid once the wait is over.
func TestNobodyStops(t *testing.T) {
	r := newRobbery(t)
	thief := r.c.Wallet("thief")
	r.accepted(r.call("owner", "Request", strconv.Itoa(5*gnot), thief))
	r.now += 120
	r.accepted(r.call("owner", "Release", r.owner))
	r.holds(thief, 5*gnot)
	if got := lookup(t, r); got.Balance != 0 {
		t.Fatalf("the vault still holds %d ugnot", got.Balance)
	}
}

type holding struct {
	Balance, Delay, Nonce, PendingAmount int64
	Stopped                              bool
}

// lookup asks the vault what the page asks it after every block.
func lookup(t *testing.T, r *robbery) holding {
	t.Helper()
	answer, err := r.c.Query("vm/qeval", vaultPath+`.Lookup("`+r.owner+`")`)
	if err != nil {
		t.Fatal(err)
	}
	// ("..." string)
	text, err := strconv.Unquote(strings.TrimSuffix(strings.TrimPrefix(strings.TrimSpace(answer), "("), " string)"))
	if err != nil {
		t.Fatalf("%s: %v", answer, err)
	}
	var h holding
	if err := json.Unmarshal([]byte(text), &h); err != nil {
		t.Fatal(err)
	}
	return h
}
