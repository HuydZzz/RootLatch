package quantumrecovery

import (
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/gnolang/gno/gno.land/pkg/gnoclient"
	"github.com/gnolang/gno/gno.land/pkg/gnoland"
	"github.com/gnolang/gno/gno.land/pkg/gnoland/ugnot"
	"github.com/gnolang/gno/gno.land/pkg/integration"
	"github.com/gnolang/gno/gno.land/pkg/sdk/vm"
	"github.com/gnolang/gno/gnovm/pkg/gnoenv"
	"github.com/gnolang/gno/gnovm/pkg/gnolang"
	"github.com/gnolang/gno/gnovm/stdlibs/chain"
	"github.com/gnolang/gno/tm2/pkg/amino"
	rpcclient "github.com/gnolang/gno/tm2/pkg/bft/rpc/client"
	"github.com/gnolang/gno/tm2/pkg/crypto"
	"github.com/gnolang/gno/tm2/pkg/crypto/keys"
	"github.com/gnolang/gno/tm2/pkg/log"
	"github.com/gnolang/gno/tm2/pkg/sdk/bank"
	"github.com/gnolang/gno/tm2/pkg/std"

	"github.com/HuydZzz/RootLatch/go/internal/stage"
	"github.com/HuydZzz/RootLatch/go/qrc"
	"github.com/HuydZzz/RootLatch/go/qrcsigner"
)

const (
	contractsDir = "../contracts"

	// What every transaction of the test asks and offers. The gas is far
	// above what any step uses, so that the gas used is what gets measured.
	gasWanted = 300_000_000
	gasFee    = 3_000_000 // ugnot
)

// cost is what one transaction took.
type cost struct {
	Step    string
	TxBytes int   // size of the signed transaction
	Gas     int64 // gas used
	Storage int64 // bytes of realm state added
	Deposit int64 // ugnot locked for that storage
}

// testChain is a gno.land node running in this process, with the accounts
// and the contracts the test needs.
type testChain struct {
	t        *testing.T
	chainID  string
	rpc      *rpcclient.RPCClient
	keybase  keys.Keybase
	registry string            // package path of the registry realm
	paths    map[string]string // package path of each deployed contract, by directory
	costs    []cost
	events   []chain.Event // what the last transaction that went through emitted
}

// The accounts of the test, all derived from the mnemonic of the node's
// funded test account.
var accountNames = []string{"deployer", "alice", "bob", "carol", "relayer", "auditor"}

func newTestChain(t *testing.T) *testChain {
	t.Helper()
	return startChain(t, false)
}

// newLockedChain starts a node where only listed accounts may send ugnot, as
// on a chain that locks transfers: here, the deployer alone.
func newLockedChain(t *testing.T) *testChain {
	t.Helper()
	return startChain(t, true)
}

func startChain(t *testing.T, locked bool) *testChain {
	t.Helper()
	gnoroot := gnoenv.RootDir()
	config := integration.TestingMinimalNodeConfig(gnoroot)
	// The helper makes gnoroot the node's root folder, where the node writes
	// its address book. When gno comes from the Go module cache, as on GitHub
	// Actions, that folder is read only: give the node a folder of its own,
	// and name the standard library, which it would look for under its root.
	config.StdlibDir = filepath.Join(gnoroot, "gnovm", "stdlibs")
	config.TMConfig.SetRootDir(t.TempDir())

	// The registry imports avl, which a live chain already has.
	deployerKey, err := integration.GeneratePrivKeyFromMnemonic(integration.DefaultAccount_Seed, "", 0, 0)
	if err != nil {
		t.Fatal(err)
	}
	examples := filepath.Join(gnoroot, "examples")
	loader := integration.NewPkgsLoader()
	if err := loader.LoadPackage(examples, integration.ResolveExamplePath(examples, "gno.land/p/nt/avl/v0"), ""); err != nil {
		t.Fatal(err)
	}
	txs, err := loader.GenerateTxs(deployerKey, std.NewFee(50000, std.MustParseCoin(ugnot.ValueString(1000000))), nil)
	if err != nil {
		t.Fatal(err)
	}
	state := config.Genesis.AppState.(gnoland.GnoGenesisState)
	state.Txs = append(state.Txs, txs...)
	if locked {
		state.Bank.Params.RestrictedDenoms = []string{ugnot.Denom}
		state.Auth.Params.UnrestrictedAddrs = append(state.Auth.Params.UnrestrictedAddrs, deployerKey.PubKey().Address())
	}
	config.Genesis.AppState = state

	node, remote := integration.TestingInMemoryNode(t, log.NewNoopLogger(), config)
	t.Cleanup(func() { node.Stop() })

	rpc, err := rpcclient.NewHTTPClient(remote)
	if err != nil {
		t.Fatal(err)
	}
	c := &testChain{t: t, chainID: config.Genesis.ChainID, rpc: rpc, keybase: keys.NewInMemory(), paths: map[string]string{}}
	for index, name := range accountNames {
		if _, err := c.keybase.CreateAccount(name, integration.DefaultAccount_Seed, "", "", 0, uint32(index)); err != nil {
			t.Fatal(err)
		}
	}
	// The deployer may send ugnot even on a locked chain.
	for _, name := range accountNames[1:] {
		msg := bank.MsgSend{
			FromAddress: c.address("deployer"),
			ToAddress:   c.address(name),
			Amount:      std.Coins{{Denom: ugnot.Denom, Amount: 1_000_000_000}},
		}
		if _, err := c.client("deployer").Send(c.config(), msg); err != nil {
			t.Fatalf("funding %s: %v", name, err)
		}
	}
	return c
}

func (c *testChain) address(name string) crypto.Address {
	info, err := c.keybase.GetByName(name)
	if err != nil {
		c.t.Fatal(err)
	}
	return info.GetAddress()
}

func (c *testChain) client(name string) *gnoclient.Client {
	return &gnoclient.Client{
		Signer:    &gnoclient.SignerFromKeybase{Keybase: c.keybase, Account: name, ChainID: c.chainID},
		RPCClient: c.rpc,
	}
}

func (c *testChain) config() gnoclient.BaseTxCfg {
	return gnoclient.BaseTxCfg{GasFee: ugnot.ValueString(gasFee), GasWanted: gasWanted}
}

// send signs tx as the named account and waits for its result. A cost is
// recorded under step when the transaction succeeds.
func (c *testChain) send(step, sender string, tx *std.Tx) error {
	client := c.client(sender)
	signed, err := client.SignTx(*tx, 0, 0)
	if err != nil {
		c.t.Fatalf("%s: signing: %v", step, err)
	}
	res, err := client.BroadcastTxCommit(signed)
	if err != nil {
		return err
	}
	row := cost{Step: step, TxBytes: len(amino.MustMarshal(signed)), Gas: res.DeliverTx.GasUsed}
	c.events = c.events[:0]
	for _, event := range res.DeliverTx.Events {
		switch event := event.(type) {
		case chain.StorageDepositEvent:
			row.Storage += event.BytesDelta
			row.Deposit += event.FeeDelta.Amount
		case chain.Event:
			c.events = append(c.events, event)
		}
	}
	c.costs = append(c.costs, row)
	return nil
}

// deploy stages the contracts under the address of the named account and
// deploys them from it, the way `gnokey maketx addpkg` would. It returns the
// package path of the registry; c.paths holds those of all the contracts.
func (c *testChain) deploy(step, deployer string, withTests bool) (registry string) {
	c.t.Helper()
	namespace := c.address(deployer).String()
	dir := c.t.TempDir()
	if err := stage.Stage(contractsDir, dir, namespace, withTests); err != nil {
		c.t.Fatal(err)
	}
	for _, pkg := range stage.Packages {
		path := pkg.Path(namespace)
		mempkg, err := gnolang.ReadMemPackage(filepath.Join(dir, pkg.Dir), path, gnolang.MPUserAll)
		if err != nil {
			c.t.Fatalf("reading %s: %v", pkg.Dir, err)
		}
		msg := vm.MsgAddPackage{
			Creator:    c.address(deployer),
			Package:    mempkg,
			MaxDeposit: std.Coins{{Denom: ugnot.Denom, Amount: 100_000_000}},
		}
		tx, err := gnoclient.NewAddPackageTx(c.config(), msg)
		if err != nil {
			c.t.Fatal(err)
		}
		if err := c.send(step+": "+pkg.Dir, deployer, tx); err != nil {
			c.t.Fatalf("deploying %s: %v", path, err)
		}
		c.paths[pkg.Dir] = path
	}
	return c.paths[stage.Registry]
}

// call sends a call to a function of the registry.
func (c *testChain) call(step, sender, function string, args ...string) error {
	return c.callAt(c.registry, step, sender, function, args...)
}

// callAt sends a call to a function of the realm at pkgPath.
func (c *testChain) callAt(pkgPath, step, sender, function string, args ...string) error {
	return c.callSend(pkgPath, step, sender, nil, function, args...)
}

// callSend sends a call to a function of the realm at pkgPath, with coins
// sent along to the realm.
func (c *testChain) callSend(pkgPath, step, sender string, coins std.Coins, function string, args ...string) error {
	msg := vm.MsgCall{
		Caller:     c.address(sender),
		Send:       coins,
		PkgPath:    pkgPath,
		Func:       function,
		Args:       args,
		MaxDeposit: std.Coins{{Denom: ugnot.Denom, Amount: 100_000_000}},
	}
	tx, err := gnoclient.NewCallTx(c.config(), msg)
	if err != nil {
		c.t.Fatal(err)
	}
	return c.send(step, sender, tx)
}

// balance returns the ugnot address holds.
func (c *testChain) balance(address crypto.Address) int64 {
	c.t.Helper()
	coins, _, err := c.client("auditor").QueryBalance(address)
	if err != nil {
		c.t.Fatalf("balance of %s: %v", address, err)
	}
	return coins.AmountOf(ugnot.Denom)
}

func (c *testChain) mustCall(step, sender, function string, args ...string) {
	c.t.Helper()
	c.mustCallAt(c.registry, step, sender, function, args...)
}

func (c *testChain) mustCallAt(pkgPath, step, sender, function string, args ...string) {
	c.t.Helper()
	if err := c.callAt(pkgPath, step, sender, function, args...); err != nil {
		c.t.Fatalf("%s: %v", step, err)
	}
}

// mustFail sends a call that the registry has to refuse for the given reason.
func (c *testChain) mustFail(reason, sender, function string, args ...string) {
	c.t.Helper()
	c.mustFailAt(c.registry, reason, sender, function, args...)
}

// mustFailAt sends a call that the realm at pkgPath has to refuse for the
// given reason.
func (c *testChain) mustFailAt(pkgPath, reason, sender, function string, args ...string) {
	c.t.Helper()
	err := c.callAt(pkgPath, "", sender, function, args...)
	if err == nil {
		c.t.Fatalf("%s(...) went through, want it refused: %s", function, reason)
	}
	if !strings.Contains(err.Error(), reason) {
		c.t.Fatalf("%s(...) refused with %v, want: %s", function, err, reason)
	}
}

// eval evaluates an expression in the registry and returns the printed result.
func (c *testChain) eval(expression string) string {
	c.t.Helper()
	return c.evalAt(c.registry, expression)
}

// evalAt evaluates an expression in the realm at pkgPath and returns the
// printed result.
func (c *testChain) evalAt(pkgPath, expression string) string {
	c.t.Helper()
	out, _, err := c.client("auditor").QEval(pkgPath, expression)
	if err != nil {
		c.t.Fatalf("%s: %v", expression, err)
	}
	return strings.TrimSpace(out)
}

// emitted reports whether the last transaction that went through emitted an
// event of type kind with every attribute in want.
func (c *testChain) emitted(kind string, want map[string]string) bool {
	for _, event := range c.events {
		if event.Type != kind {
			continue
		}
		got := map[string]string{}
		for _, attr := range event.Attributes {
			got[attr.Key] = attr.Value
		}
		match := true
		for key, value := range want {
			if got[key] != value {
				match = false
			}
		}
		if match {
			return true
		}
	}
	return false
}

// approvalsSource is a realm that spends one-time keys through Authorize, the
// way an app built on the registry would. %q stands for the registry's path.
const approvalsSource = `package approvals

import qrcregistry %q

// approved counts the requests that went through.
var approved int

// Approve spends one-time key leaf of account on payload. The registry checks
// that the key signed payload for this realm, and refuses a key used before.
func Approve(cur realm, account address, leaf int, payload, proofSHA256, proofKeccak256 []byte) {
	qrcregistry.Authorize(cross(cur), account, leaf, payload, proofSHA256, proofKeccak256)
	approved++
}

// Approved returns how many requests went through.
func Approved() int {
	return approved
}
`

// deployApp deploys approvalsSource under the address of the named account
// and returns its package path.
func (c *testChain) deployApp(deployer string) string {
	c.t.Helper()
	path := "gno.land/r/" + c.address(deployer).String() + "/approvals"
	dir := c.t.TempDir()
	files := map[string]string{
		"gnomod.toml":   fmt.Sprintf("module = %q\ngno = \"0.9\"\n", path),
		"approvals.gno": fmt.Sprintf(approvalsSource, c.registry),
	}
	for name, body := range files {
		if err := os.WriteFile(filepath.Join(dir, name), []byte(body), 0o644); err != nil {
			c.t.Fatal(err)
		}
	}
	mempkg, err := gnolang.ReadMemPackage(dir, path, gnolang.MPUserAll)
	if err != nil {
		c.t.Fatalf("reading the app: %v", err)
	}
	msg := vm.MsgAddPackage{
		Creator:    c.address(deployer),
		Package:    mempkg,
		MaxDeposit: std.Coins{{Denom: ugnot.Denom, Amount: 100_000_000}},
	}
	tx, err := gnoclient.NewAddPackageTx(c.config(), msg)
	if err != nil {
		c.t.Fatal(err)
	}
	if err := c.send("Deploy: approvals", deployer, tx); err != nil {
		c.t.Fatalf("deploying %s: %v", path, err)
	}
	return path
}

// lookup returns what the registry holds about an account.
func (c *testChain) lookup(account crypto.Address) map[string]any {
	c.t.Helper()
	var record map[string]any
	c.evalJSON(fmt.Sprintf("Lookup(%q)", account.String()), &record)
	return record
}

// latest returns the accounts that registered last, newest first.
func (c *testChain) latest() []map[string]any {
	c.t.Helper()
	var list []map[string]any
	c.evalJSON("Latest()", &list)
	return list
}

// evalJSON evaluates an expression that returns a JSON string and decodes it.
func (c *testChain) evalJSON(expression string, into any) {
	c.t.Helper()
	c.evalJSONAt(c.registry, expression, into)
}

// evalJSONAt evaluates, in the realm at pkgPath, an expression that returns a
// JSON string, and decodes it.
func (c *testChain) evalJSONAt(pkgPath, expression string, into any) {
	c.t.Helper()
	out := c.evalAt(pkgPath, expression)
	quoted := strings.TrimSuffix(strings.TrimPrefix(out, "("), " string)")
	text, err := strconv.Unquote(quoted)
	if err != nil {
		c.t.Fatalf("%s returned %s", expression, out)
	}
	if err := json.Unmarshal([]byte(text), into); err != nil {
		c.t.Fatalf("%s returned %s: %v", expression, text, err)
	}
}

// holder holds the one-time keys of one commit of an account, as a wallet
// does.
type holder struct {
	account crypto.Address
	id      qrc.ID
	height  int
	kit     *qrcsigner.Kit
}

func (c *testChain) holder(name string, generation uint32, height int) *holder {
	entropy := sha256.Sum256([]byte("test entropy of " + name))
	id := qrc.ID{
		ChainID:    c.chainID,
		Registry:   c.registry,
		Account:    c.address(name).String(),
		Generation: generation,
	}
	return &holder{account: c.address(name), id: id, height: height, kit: qrcsigner.New(entropy[:], id, height)}
}

func (h *holder) roots() (rootSHA256, rootKeccak256 string) {
	a, b := h.kit.Roots()
	return hex.EncodeToString(a[:]), hex.EncodeToString(b[:])
}

// bindArgs returns the arguments of a call to Bind signed with leaf.
func (h *holder) bindArgs(leaf int, keyType string, key []byte) []string {
	a, b := h.kit.Sign(leaf, qrc.BindMessage(h.id, uint32(leaf), keyType, key))
	return []string{h.account.String(), strconv.Itoa(leaf), keyType, b64(key), b64(a), b64(b)}
}

// rotateArgs returns the arguments of a call to Rotate signed with leaf.
func (h *holder) rotateArgs(leaf int, next *holder) []string {
	rootSHA256, rootKeccak256 := next.kit.Roots()
	a, b := h.kit.Sign(leaf, qrc.RotateMessage(h.id, uint32(leaf), rootSHA256, rootKeccak256, next.height))
	return []string{
		h.account.String(), strconv.Itoa(leaf),
		hex.EncodeToString(rootSHA256[:]), hex.EncodeToString(rootKeccak256[:]), strconv.Itoa(next.height),
		b64(a), b64(b),
	}
}

// authorizeArgs returns the arguments of a call that spends leaf on payload
// for the realm at app.
func (h *holder) authorizeArgs(leaf int, app string, payload []byte) []string {
	a, b := h.kit.Sign(leaf, qrc.AuthorizeMessage(h.id, uint32(leaf), app, payload))
	return []string{h.account.String(), strconv.Itoa(leaf), b64(payload), b64(a), b64(b)}
}

// withdrawArgs returns the arguments of a call to Withdraw of the vault at
// vault, paying amount ugnot to to, approved with leaf.
func (h *holder) withdrawArgs(vault string, leaf int, amount int64, to crypto.Address, nonce int, validUntil int64) []string {
	payload := withdrawPayload(amount, to, nonce, validUntil)
	a, b := h.kit.Sign(leaf, qrc.AuthorizeMessage(h.id, uint32(leaf), vault, []byte(payload)))
	return []string{
		h.account.String(), strconv.FormatInt(amount, 10), to.String(),
		strconv.Itoa(nonce), strconv.FormatInt(validUntil, 10), strconv.Itoa(leaf),
		b64(a), b64(b),
	}
}

// withdrawPayload is what the vault's WithdrawPayload returns: the line a
// one-time key signs to approve a withdrawal.
func withdrawPayload(amount int64, to crypto.Address, nonce int, validUntil int64) string {
	return fmt.Sprintf("withdraw %dugnot to %s nonce %d valid until %d", amount, to.String(), nonce, validUntil)
}

// stopArgs returns the arguments of a call to Stop of the second vault, at
// vault, approved with leaf.
func (h *holder) stopArgs(vault string, leaf, nonce int, validUntil int64) []string {
	payload := stopPayload(nonce, validUntil)
	a, b := h.kit.Sign(leaf, qrc.AuthorizeMessage(h.id, uint32(leaf), vault, []byte(payload)))
	return []string{
		h.account.String(), strconv.Itoa(nonce), strconv.FormatInt(validUntil, 10), strconv.Itoa(leaf),
		b64(a), b64(b),
	}
}

// stopPayload is what the second vault's StopPayload returns: the line a
// one-time key signs to approve a stop.
func stopPayload(nonce int, validUntil int64) string {
	return fmt.Sprintf("stop nonce %d valid until %d", nonce, validUntil)
}

// handOverArgs returns the arguments of a call to HandOver of the admin seat
// at admin, handing it to to, approved with leaf.
func (h *holder) handOverArgs(admin string, leaf int, to crypto.Address, nonce int, validUntil int64) []string {
	payload := handOverPayload(to, nonce, validUntil)
	a, b := h.kit.Sign(leaf, qrc.AuthorizeMessage(h.id, uint32(leaf), admin, []byte(payload)))
	return []string{
		to.String(), strconv.Itoa(nonce), strconv.FormatInt(validUntil, 10), strconv.Itoa(leaf),
		b64(a), b64(b),
	}
}

// handOverPayload is what the admin seat's HandOverPayload returns: the line
// a one-time key signs to approve a hand-over.
func handOverPayload(to crypto.Address, nonce int, validUntil int64) string {
	return fmt.Sprintf("hand over to %s nonce %d valid until %d", to.String(), nonce, validUntil)
}

func b64(b []byte) string { return base64.StdEncoding.EncodeToString(b) }

func hexSHA256(b []byte) string {
	sum := sha256.Sum256(b)
	return hex.EncodeToString(sum[:])
}

// fakeKey returns size bytes that stand for a public key: the registry never
// looks inside the keys it stores.
func fakeKey(size int) []byte {
	key := make([]byte, 0, size+sha256.Size)
	for counter := 0; len(key) < size; counter++ {
		block := sha256.Sum256([]byte{byte(counter >> 8), byte(counter)})
		key = append(key, block[:]...)
	}
	return key[:size]
}

// fakeRoot returns 32 bytes, in hexadecimal, that stand for the root of a tree.
func fakeRoot(label string) string {
	root := sha256.Sum256([]byte(label))
	return hex.EncodeToString(root[:])
}

// Public key sizes of the signature schemes NIST standardized in 2024.
const (
	sizeMLDSA65     = 1952 // FIPS 204, ML-DSA-65
	sizeSLHDSA128s  = 32   // FIPS 205, SLH-DSA-SHA2-128s
	sizeMLDSA87     = 2592 // FIPS 204, ML-DSA-87
	registryMaxSize = 1 << 16
)

// TestProtocolOnChain runs the life of a commit on a gno.land node: deploy,
// register, bind a key, rotate, bind again, with the refusals in between.
// It prints what every step cost.
func TestProtocolOnChain(t *testing.T) {
	if testing.Short() {
		t.Skip("starts a node")
	}
	c := newTestChain(t)
	c.registry = c.deploy("Deploy", "deployer", false)

	alice := c.holder("alice", 0, qrc.MinHeight)
	aliceSHA256, aliceKeccak256 := alice.roots()

	// Registration is the one step signed with the account's own key.
	c.mustFail("height must be between 6 and 16", "alice", "Register", aliceSHA256, aliceKeccak256, "5")
	c.mustCall("Register, 64 keys", "alice", "Register", aliceSHA256, aliceKeccak256, "6")
	c.mustFail("already has a commit", "alice", "Register", aliceKeccak256, aliceSHA256, "6")
	if got := c.eval(fmt.Sprintf("Has(%q)", alice.account.String())); got != "(true bool)" {
		t.Fatalf("Has(alice) = %s", got)
	}

	// Everything after it rests on the one-time keys, whoever pays the fee.
	key := fakeKey(sizeMLDSA65)
	bind := alice.bindArgs(0, "ML-DSA-65", key)

	tampered := append([]string(nil), bind...)
	other := fakeKey(sizeMLDSA65)
	other[0] ^= 1
	tampered[3] = b64(other)
	c.mustFail("sha256 proof rejected", "relayer", "Bind", tampered...)

	c.mustCall("Bind, ML-DSA-65 key (1952 bytes)", "relayer", "Bind", bind...)
	c.mustFail("already used", "relayer", "Bind", bind...)
	if got := c.eval(fmt.Sprintf("KeyBase64(%q)", alice.account.String())); got != fmt.Sprintf("(%q string)", b64(key)) {
		t.Fatalf("the registry does not hold the key that was bound")
	}
	record := c.lookup(alice.account)
	if record["keyType"] != "ML-DSA-65" || record["usedCount"] != float64(1) || record["generation"] != float64(0) {
		t.Fatalf("after Bind: %v", record)
	}

	// A second key replaces the first.
	c.mustCall("Bind, SLH-DSA-128s key (32 bytes)", "relayer", "Bind", alice.bindArgs(1, "SLH-DSA-SHA2-128s", fakeKey(sizeSLHDSA128s))...)

	// Rotation moves the account to fresh trees.
	next := c.holder("alice", 1, qrc.MinHeight)
	c.mustCall("Rotate, 64 keys to 64 keys", "relayer", "Rotate", alice.rotateArgs(2, next)...)
	c.mustFail("sha256 proof rejected", "relayer", "Bind", alice.bindArgs(3, "ML-DSA-87", fakeKey(sizeMLDSA87))...)
	c.mustCall("Bind, ML-DSA-87 key (2592 bytes)", "relayer", "Bind", next.bindArgs(0, "ML-DSA-87", fakeKey(sizeMLDSA87))...)
	record = c.lookup(alice.account)
	if record["keyType"] != "ML-DSA-87" || record["usedCount"] != float64(1) || record["generation"] != float64(1) {
		t.Fatalf("after Rotate and Bind: %v", record)
	}

	// The largest key the registry takes.
	c.mustCall("Bind, largest key (65536 bytes)", "relayer", "Bind", next.bindArgs(1, "future", fakeKey(registryMaxSize))...)

	// A registration only stores two roots, whatever they stand for, so its
	// cost can be measured without deriving the keys behind them.
	c.mustCall("Register, 64 keys, second account", "bob", "Register", fakeRoot("bob, sha256"), fakeRoot("bob, keccak256"), "6")
	c.mustCall("Register, 65536 keys", "carol", "Register", fakeRoot("carol, sha256"), fakeRoot("carol, keccak256"), "16")

	// What the web app lists, newest first.
	latest := c.latest()
	if len(latest) != 3 {
		t.Fatalf("Latest() = %v, want 3 accounts", latest)
	}
	for i, want := range []struct {
		name    string
		rank    float64
		height  float64
		used    float64
		keyType any
	}{
		{"carol", 3, 16, 0, nil},
		{"bob", 2, 6, 0, nil},
		{"alice", 1, 6, 2, "future"},
	} {
		got := latest[i]
		if got["account"] != c.address(want.name).String() || got["rank"] != want.rank || got["height"] != want.height ||
			got["usedCount"] != want.used || got["keyType"] != want.keyType {
			t.Fatalf("Latest()[%d] = %v, want %s", i, got, want.name)
		}
	}

	// What gnoweb shows.
	page, _, err := c.client("auditor").Render(c.registry, alice.account.String())
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(page, "**Recoverable.**") || !strings.Contains(page, "`future`, 65536 bytes") {
		t.Fatalf("account page:\n%s", page)
	}

	printCosts(t, c.costs)
}

// TestAuthorizeOnChain spends a one-time key through Authorize the way an app
// built on the registry does: a realm of its own calls the registry, which
// checks that the key signed the request for that very realm and marks the
// key as used. It prints what every step cost.
func TestAuthorizeOnChain(t *testing.T) {
	if testing.Short() {
		t.Skip("starts a node")
	}
	c := newTestChain(t)
	c.registry = c.deploy("Deploy", "deployer", false)
	app := c.deployApp("deployer")

	alice := c.holder("alice", 0, qrc.MinHeight)
	aliceSHA256, aliceKeccak256 := alice.roots()
	c.mustCall("Register, 64 keys", "alice", "Register", aliceSHA256, aliceKeccak256, "6")

	payload := []byte("withdraw 100000000ugnot to " + c.address("bob").String())
	approve := alice.authorizeArgs(5, app, payload)

	// A transaction signed by a user cannot spend a key through Authorize,
	// whatever the key signed.
	c.mustFail("only a realm can call Authorize", "relayer", "Authorize", approve...)

	// A key signed for another realm does not pass through this one.
	elsewhere := alice.authorizeArgs(6, "gno.land/r/elsewhere/vault", payload)
	c.mustFailAt(app, "sha256 proof rejected", "relayer", "Approve", elsewhere...)

	// Through the realm it was signed for, the key is spent, once.
	c.mustCallAt(app, "Authorize, through a realm", "relayer", "Approve", approve...)
	want := map[string]string{
		"account":       alice.account.String(),
		"leaf":          "5",
		"generation":    "0",
		"app":           app,
		"payloadSHA256": hexSHA256(payload),
	}
	if !c.emitted("Authorized", want) {
		t.Fatalf("no Authorized event with %v among %v", want, c.events)
	}
	c.mustFailAt(app, "already used", "relayer", "Approve", approve...)

	if got := c.evalAt(app, "Approved()"); got != "(1 int)" {
		t.Fatalf("Approved() = %s, want 1", got)
	}
	if record := c.lookup(alice.account); record["usedCount"] != float64(1) {
		t.Fatalf("after Authorize: %v", record)
	}

	printCosts(t, c.costs)
}

// TestVaultOnChain runs the example vault on a gno.land node: a deposit sent
// with its coins, then a withdrawal approved with a one-time key and sent by
// an account that has nothing to do with it. It prints what every step cost.
func TestVaultOnChain(t *testing.T) {
	if testing.Short() {
		t.Skip("starts a node")
	}
	c := newTestChain(t)
	c.registry = c.deploy("Deploy", "deployer", false)
	vault := c.paths["qrcvault"]
	vaultAddress := gnolang.DerivePkgCryptoAddr(vault)

	alice := c.holder("alice", 0, qrc.MinHeight)
	aliceSHA256, aliceKeccak256 := alice.roots()
	account := alice.account.String()
	bob := c.address("bob")
	five := std.Coins{{Denom: ugnot.Denom, Amount: 5_000_000}}

	// Coins nothing could take out are refused.
	if err := c.callSend(vault, "", "alice", five, "Deposit"); err == nil || !strings.Contains(err.Error(), "no commit in the registry") {
		t.Fatalf("a deposit without commit: %v", err)
	}
	c.mustCall("Register, 64 keys", "alice", "Register", aliceSHA256, aliceKeccak256, "6")

	vaultBefore := c.balance(vaultAddress)
	if err := c.callSend(vault, "Vault: deposit", "alice", five, "Deposit"); err != nil {
		t.Fatalf("deposit: %v", err)
	}
	if got := c.balance(vaultAddress); got != vaultBefore+5_000_000 {
		t.Fatalf("the vault holds %d ugnot after the deposit, want %d", got, vaultBefore+5_000_000)
	}
	if got := c.evalAt(vault, fmt.Sprintf("Balance(%q)", account)); got != "(5000000 int64)" {
		t.Fatalf("Balance(alice) = %s after the deposit", got)
	}
	if !c.emitted("Deposited", map[string]string{"account": account, "amount": "5000000", "balance": "5000000"}) {
		t.Fatalf("no Deposited event among %v", c.events)
	}

	// The line the key signs is the one the vault writes.
	validUntil := time.Now().Add(time.Hour).Unix()
	payload := withdrawPayload(2_000_000, bob, 0, validUntil)
	expression := fmt.Sprintf("WithdrawPayload(2000000, %q, 0, %d)", bob.String(), validUntil)
	if got := c.evalAt(vault, expression); got != fmt.Sprintf("(%q string)", payload) {
		t.Fatalf("%s = %s, want %q", expression, got, payload)
	}
	withdraw := alice.withdrawArgs(vault, 0, 2_000_000, bob, 0, validUntil)

	// Whoever relays the approval cannot pay someone else with it.
	stolen := append([]string(nil), withdraw...)
	stolen[2] = c.address("relayer").String()
	c.mustFailAt(vault, "sha256 proof rejected", "relayer", "Withdraw", stolen...)
	// Nor pay the vault itself, where the coins would be held for no account.
	self := append([]string(nil), withdraw...)
	self[2] = vaultAddress.String()
	c.mustFailAt(vault, "the vault cannot pay itself", "relayer", "Withdraw", self...)

	bobBefore := c.balance(bob)
	c.mustCallAt(vault, "Vault: withdraw with a one-time key", "relayer", "Withdraw", withdraw...)
	if got := c.balance(bob); got != bobBefore+2_000_000 {
		t.Fatalf("bob holds %d ugnot after the withdrawal, want %d", got, bobBefore+2_000_000)
	}
	if got := c.balance(vaultAddress); got != vaultBefore+3_000_000 {
		t.Fatalf("the vault holds %d ugnot after the withdrawal, want %d", got, vaultBefore+3_000_000)
	}
	withdrawn := map[string]string{
		"account": account,
		"to":      bob.String(),
		"amount":  "2000000",
		"nonce":   "0",
		"leaf":    "0",
		"balance": "3000000",
	}
	if !c.emitted("Withdrawn", withdrawn) {
		t.Fatalf("no Withdrawn event with %v among %v", withdrawn, c.events)
	}
	authorized := map[string]string{
		"account":       account,
		"leaf":          "0",
		"app":           vault,
		"payloadSHA256": hexSHA256([]byte(payload)),
	}
	if !c.emitted("Authorized", authorized) {
		t.Fatalf("no Authorized event with %v among %v", authorized, c.events)
	}

	// An approval goes through once.
	c.mustFailAt(vault, "carries nonce 0", "relayer", "Withdraw", withdraw...)
	if got := c.evalAt(vault, fmt.Sprintf("Nonce(%q)", account)); got != "(1 int)" {
		t.Fatalf("Nonce(alice) = %s, want 1", got)
	}
	if record := c.lookup(alice.account); record["usedCount"] != float64(1) {
		t.Fatalf("after the withdrawal: %v", record)
	}

	printCosts(t, c.costs)
}

// TestVaultLockedOnChain deposits on a chain where only listed accounts may
// send ugnot. The vault could never pay out there, so it refuses the deposit,
// even from an account that may send the coins, rather than keep them.
func TestVaultLockedOnChain(t *testing.T) {
	if testing.Short() {
		t.Skip("starts a node")
	}
	c := newLockedChain(t)
	c.registry = c.deploy("Deploy", "deployer", false)
	vault := c.paths["qrcvault"]
	vaultAddress := gnolang.DerivePkgCryptoAddr(vault)

	owner := c.holder("deployer", 0, qrc.MinHeight)
	rootSHA256, rootKeccak256 := owner.roots()
	c.mustCall("Register, 64 keys", "deployer", "Register", rootSHA256, rootKeccak256, "6")

	one := std.Coins{{Denom: ugnot.Denom, Amount: 1_000_000}}
	err := c.callSend(vault, "", "deployer", one, "Deposit")
	if err == nil || !strings.Contains(err.Error(), "restricted token transfer") {
		t.Fatalf("a deposit on a locked chain: %v, want it refused", err)
	}
	if got := c.balance(vaultAddress); got != 0 {
		t.Fatalf("the vault holds %d ugnot after the refused deposit", got)
	}
	if got := c.evalAt(vault, fmt.Sprintf("Balance(%q)", owner.account.String())); got != "(0 int64)" {
		t.Fatalf("Balance(deployer) = %s after the refused deposit", got)
	}
}

// TestVaultV2OnChain runs the second vault on a gno.land node, with the
// shortest waiting period, a minute. Alice asks for a withdrawal with her
// usual key: it is refused before its time and paid after it, to whoever
// sends Release. Carol's usual key is in other hands, which ask for all her
// coins: a one-time key sent from an unrelated wallet stops the request and
// the usual key with it, and another one-time key takes the coins out. It
// prints what every step cost.
func TestVaultV2OnChain(t *testing.T) {
	if testing.Short() {
		t.Skip("starts a node")
	}
	c := newTestChain(t)
	c.registry = c.deploy("Deploy", "deployer", false)
	vault := c.paths["qrcvault2"]
	vaultAddress := gnolang.DerivePkgCryptoAddr(vault)
	const delay = "60"

	alice := c.holder("alice", 0, qrc.MinHeight)
	carol := c.holder("carol", 0, qrc.MinHeight)
	rootSHA256, rootKeccak256 := alice.roots()
	c.mustCall("Register, 64 keys", "alice", "Register", rootSHA256, rootKeccak256, "6")
	rootSHA256, rootKeccak256 = carol.roots()
	c.mustCall("", "carol", "Register", rootSHA256, rootKeccak256, "6")
	bob := c.address("bob")
	fresh := c.address("auditor")
	thief := crypto.AddressFromPreimage([]byte("thief"))

	// Alice asks, with her usual key.
	five := std.Coins{{Denom: ugnot.Denom, Amount: 5_000_000}}
	vaultBefore := c.balance(vaultAddress)
	if err := c.callSend(vault, "Vault v2: deposit", "alice", five, "Deposit", delay); err != nil {
		t.Fatalf("deposit: %v", err)
	}
	if !c.emitted("Deposited", map[string]string{"account": alice.account.String(), "amount": "5000000", "delay": delay}) {
		t.Fatalf("no Deposited event among %v", c.events)
	}
	// A request she thinks better of, called off with the same key.
	c.mustCallAt(vault, "", "alice", "Request", "1000000", bob.String())
	c.mustCallAt(vault, "Vault v2: cancel with the usual key", "alice", "Cancel")
	if !c.emitted("Cancelled", map[string]string{"account": alice.account.String(), "to": bob.String(), "amount": "1000000"}) {
		t.Fatalf("no Cancelled event among %v", c.events)
	}
	c.mustCallAt(vault, "Vault v2: request with the usual key", "alice", "Request", "2000000", bob.String())
	var held struct {
		Balance       int64  `json:"balance"`
		PendingAmount int64  `json:"pendingAmount"`
		PendingTo     string `json:"pendingTo"`
		ReleaseAt     int64  `json:"releaseAt"`
	}
	c.evalJSONAt(vault, fmt.Sprintf("Lookup(%q)", alice.account.String()), &held)
	if held.Balance != 5_000_000 || held.PendingAmount != 2_000_000 || held.PendingTo != bob.String() || held.ReleaseAt == 0 {
		t.Fatalf("after the request: %+v", held)
	}
	if !c.emitted("Requested", map[string]string{"account": alice.account.String(), "to": bob.String(), "amount": "2000000", "releaseAt": strconv.FormatInt(held.ReleaseAt, 10)}) {
		t.Fatalf("no Requested event among %v", c.events)
	}
	c.mustFailAt(vault, "this withdrawal waits until", "relayer", "Release", alice.account.String())

	// Whoever holds Carol's usual key asks for everything.
	three := std.Coins{{Denom: ugnot.Denom, Amount: 3_000_000}}
	if err := c.callSend(vault, "", "carol", three, "Deposit", delay); err != nil {
		t.Fatalf("deposit: %v", err)
	}
	c.mustCallAt(vault, "", "carol", "Request", "3000000", thief.String())

	// Carol stops it from a wallet that has nothing to do with her account.
	validUntil := time.Now().Add(time.Hour).Unix()
	stop := carol.stopArgs(vault, 0, 0, validUntil)
	tampered := append([]string(nil), stop...)
	tampered[2] = strconv.FormatInt(validUntil+1, 10)
	c.mustFailAt(vault, "sha256 proof rejected", "relayer", "Stop", tampered...)
	c.mustCallAt(vault, "Vault v2: stop with a one-time key", "relayer", "Stop", stop...)
	stopped := map[string]string{"account": carol.account.String(), "nonce": "0", "leaf": "0", "cancelled": "3000000"}
	if !c.emitted("Stopped", stopped) {
		t.Fatalf("no Stopped event with %v among %v", stopped, c.events)
	}
	authorized := map[string]string{
		"account":       carol.account.String(),
		"leaf":          "0",
		"app":           vault,
		"payloadSHA256": hexSHA256([]byte(stopPayload(0, validUntil))),
	}
	if !c.emitted("Authorized", authorized) {
		t.Fatalf("no Authorized event with %v among %v", authorized, c.events)
	}
	c.mustFailAt(vault, "a one-time key stopped this account", "carol", "Request", "3000000", thief.String())
	c.mustFailAt(vault, "no withdrawal of this account is waiting", "relayer", "Release", carol.account.String())

	// Another one-time key takes her coins out at once.
	freshBefore := c.balance(fresh)
	c.mustCallAt(vault, "Vault v2: withdraw with a one-time key", "relayer", "Withdraw", carol.withdrawArgs(vault, 1, 3_000_000, fresh, 1, validUntil)...)
	if got := c.balance(fresh); got != freshBefore+3_000_000 {
		t.Fatalf("the fresh wallet holds %d ugnot after the withdrawal, want %d", got, freshBefore+3_000_000)
	}
	if got := c.balance(thief); got != 0 {
		t.Fatalf("the thief holds %d ugnot", got)
	}
	page, _, err := c.client("auditor").Render(vault, carol.account.String())
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(page, "| Usual key | stopped: only the one-time keys take the coins out |") {
		t.Fatalf("account page:\n%s", page)
	}

	// Alice's request is paid once its time has come. This node makes a
	// block only for a transaction, and dates a block by the votes on the one
	// before, so the first block after a quiet spell still reads the time of
	// the last: a refused release makes the block that moves the clock on.
	time.Sleep(time.Until(time.Unix(held.ReleaseAt+1, 0)))
	bobBefore := c.balance(bob)
	for attempt := 1; ; attempt++ {
		err := c.callAt(vault, "Vault v2: release after the waiting period", "relayer", "Release", alice.account.String())
		if err == nil {
			break
		}
		if !strings.Contains(err.Error(), "this withdrawal waits until") || attempt == 5 {
			t.Fatalf("release, attempt %d: %v", attempt, err)
		}
		time.Sleep(time.Second)
	}
	if got := c.balance(bob); got != bobBefore+2_000_000 {
		t.Fatalf("bob holds %d ugnot after the release, want %d", got, bobBefore+2_000_000)
	}
	if !c.emitted("Released", map[string]string{"account": alice.account.String(), "to": bob.String(), "amount": "2000000", "balance": "3000000"}) {
		t.Fatalf("no Released event among %v", c.events)
	}
	if got := c.balance(vaultAddress); got != vaultBefore+3_000_000 {
		t.Fatalf("the vault holds %d ugnot, want %d", got, vaultBefore+3_000_000)
	}

	printCosts(t, c.costs)
}

// TestAdminOnChain runs the example admin seat on a gno.land node: the
// account that deploys it holds the seat, its usual key sets the notice, and
// only a one-time key of its commit hands the seat over, in a transaction any
// wallet can send. It prints what every step cost.
func TestAdminOnChain(t *testing.T) {
	if testing.Short() {
		t.Skip("starts a node")
	}
	c := newTestChain(t)
	c.registry = c.deploy("Deploy", "deployer", false)
	admin := c.paths["qrcadmin"]
	owner := c.holder("deployer", 0, qrc.MinHeight)
	alice := c.holder("alice", 0, qrc.MinHeight)

	// Deploying the realm seats the account that sent it, whose usual key
	// does the everyday part.
	if got := c.evalAt(admin, "Admin()"); !strings.Contains(got, owner.account.String()) {
		t.Fatalf("Admin() = %s, want %s", got, owner.account)
	}
	c.mustCallAt(admin, "Admin: set the notice with the usual key", "deployer", "SetNotice", "Open from 9 to 5, UTC.")
	if !c.emitted("NoticeSet", map[string]string{"admin": owner.account.String(), "notice": "Open from 9 to 5, UTC."}) {
		t.Fatalf("no NoticeSet event among %v", c.events)
	}
	c.mustFailAt(admin, "only the admin can set the notice", "alice", "SetNotice", "mine now")

	// The seat moves only between accounts that hold a commit.
	validUntil := time.Now().Add(time.Hour).Unix()
	handOver := owner.handOverArgs(admin, 0, alice.account, 0, validUntil)
	c.mustFailAt(admin, "the new admin has no commit in the registry", "relayer", "HandOver", handOver...)
	rootSHA256, rootKeccak256 := alice.roots()
	c.mustCall("", "alice", "Register", rootSHA256, rootKeccak256, "6")
	c.mustFailAt(admin, "the admin has no commit in the registry", "relayer", "HandOver", handOver...)
	rootSHA256, rootKeccak256 = owner.roots()
	c.mustCall("", "deployer", "Register", rootSHA256, rootKeccak256, "6")

	// Whoever sees the approval cannot change a word of it, and an approval
	// signed for another realm is no hand-over here.
	tampered := append([]string(nil), handOver...)
	tampered[2] = strconv.FormatInt(validUntil+1, 10)
	c.mustFailAt(admin, "sha256 proof rejected", "relayer", "HandOver", tampered...)
	elsewhere := owner.handOverArgs(c.paths["qrcvault2"], 0, alice.account, 0, validUntil)
	c.mustFailAt(admin, "sha256 proof rejected", "relayer", "HandOver", elsewhere...)

	// The owner hands the seat over from a wallet that has nothing to do with
	// the account.
	c.mustCallAt(admin, "Admin: hand over with a one-time key", "relayer", "HandOver", handOver...)
	handedOver := map[string]string{"from": owner.account.String(), "to": alice.account.String(), "nonce": "0", "leaf": "0"}
	if !c.emitted("HandedOver", handedOver) {
		t.Fatalf("no HandedOver event with %v among %v", handedOver, c.events)
	}
	authorized := map[string]string{
		"account":       owner.account.String(),
		"leaf":          "0",
		"app":           admin,
		"payloadSHA256": hexSHA256([]byte(handOverPayload(alice.account, 0, validUntil))),
	}
	if !c.emitted("Authorized", authorized) {
		t.Fatalf("no Authorized event with %v among %v", authorized, c.events)
	}
	if got := c.evalAt(admin, "Admin()"); !strings.Contains(got, alice.account.String()) {
		t.Fatalf("Admin() = %s after the hand-over, want %s", got, alice.account)
	}

	// The usual key of the old admin has no say any more, and the same
	// approval does not go through twice.
	c.mustFailAt(admin, "only the admin can set the notice", "deployer", "SetNotice", "still mine")
	c.mustCallAt(admin, "", "alice", "SetNotice", "Alice holds the seat.")
	c.mustFailAt(admin, "this account holds the seat already", "relayer", "HandOver", handOver...)
	page, _, err := c.client("auditor").Render(admin, "")
	if err != nil {
		t.Fatal(err)
	}
	for _, want := range []string{
		"| Admin | [" + alice.account.String() + "](",
		"| One-time keys left | 64 |",
		"| Nonce of the next hand-over | 1 |",
		"    Alice holds the seat.\n",
	} {
		if !strings.Contains(page, want) {
			t.Fatalf("the page lacks %q:\n%s", want, page)
		}
	}

	printCosts(t, c.costs)
}

// TestGrowthOnChain measures what the steps cost as accounts pile up: the
// registry and the vault keep them in trees that deepen as they fill. It
// registers and deposits for 64 accounts, and binds, withdraws and renews
// with the first, alone, and with the last. It prints the steps of those two,
// then the least and the most a registration and a deposit cost.
func TestGrowthOnChain(t *testing.T) {
	if testing.Short() {
		t.Skip("starts a node")
	}
	c := newTestChain(t)
	c.registry = c.deploy("Deploy", "deployer", false)
	vault := c.paths["qrcvault"]

	const accounts = 64
	funding := make([]bank.MsgSend, 0, accounts)
	for i := 1; i <= accounts; i++ {
		name := fmt.Sprintf("user%02d", i)
		if _, err := c.keybase.CreateAccount(name, integration.DefaultAccount_Seed, "", "", 0, uint32(100+i)); err != nil {
			t.Fatal(err)
		}
		funding = append(funding, bank.MsgSend{
			FromAddress: c.address("deployer"),
			ToAddress:   c.address(name),
			Amount:      std.Coins{{Denom: ugnot.Denom, Amount: 100_000_000}},
		})
	}
	if _, err := c.client("deployer").Send(c.config(), funding...); err != nil {
		t.Fatalf("funding: %v", err)
	}

	one := std.Coins{{Denom: ugnot.Denom, Amount: 1_000_000}}
	validUntil := time.Now().Add(time.Hour).Unix()
	c.costs = nil
	for i := 1; i <= accounts; i++ {
		name := fmt.Sprintf("user%02d", i)
		h := c.holder(name, 0, qrc.MinHeight)
		rootSHA256, rootKeccak256 := h.roots()
		c.mustCall(fmt.Sprintf("Register #%d", i), name, "Register", rootSHA256, rootKeccak256, "6")
		if err := c.callSend(vault, fmt.Sprintf("Deposit #%d", i), name, one, "Deposit"); err != nil {
			t.Fatalf("deposit #%d: %v", i, err)
		}
		if i != 1 && i != accounts {
			continue
		}
		c.mustCall(fmt.Sprintf("Bind #%d, ML-DSA-65 key", i), "relayer", "Bind", h.bindArgs(0, "ML-DSA-65", fakeKey(sizeMLDSA65))...)
		c.mustCallAt(vault, fmt.Sprintf("Withdraw #%d", i), "relayer", "Withdraw", h.withdrawArgs(vault, 1, 500_000, c.address("bob"), 0, validUntil)...)
		c.mustCall(fmt.Sprintf("Rotate #%d", i), "relayer", "Rotate", h.rotateArgs(2, c.holder(name, 1, qrc.MinHeight))...)
	}

	// The least and the most each step cost, in gas and in storage.
	type span struct{ gas, storage [2]int64 }
	spans := map[string]*span{}
	var ends []cost
	for _, row := range c.costs {
		step, number, _ := strings.Cut(row.Step, " #")
		if n, _, _ := strings.Cut(number, ","); n == "1" || n == strconv.Itoa(accounts) {
			ends = append(ends, row)
		}
		s, ok := spans[step]
		if !ok {
			s = &span{gas: [2]int64{row.Gas, row.Gas}, storage: [2]int64{row.Storage, row.Storage}}
			spans[step] = s
		}
		s.gas = [2]int64{min(s.gas[0], row.Gas), max(s.gas[1], row.Gas)}
		s.storage = [2]int64{min(s.storage[0], row.Storage), max(s.storage[1], row.Storage)}
	}
	printCosts(t, ends)
	for _, step := range []string{"Register", "Deposit"} {
		s := spans[step]
		t.Logf("%s, over the %d accounts: %d to %d gas, %d to %d bytes of storage", step, accounts, s.gas[0], s.gas[1], s.storage[0], s.storage[1])
	}
}

func printCosts(t *testing.T, costs []cost) {
	t.Helper()
	var b strings.Builder
	fmt.Fprintf(&b, "\n%-40s %10s %12s %10s %12s\n", "step", "tx bytes", "gas used", "storage", "deposit")
	for _, row := range costs {
		if row.Step == "" {
			continue
		}
		fmt.Fprintf(&b, "%-40s %10d %12d %10d %12d\n", row.Step, row.TxBytes, row.Gas, row.Storage, row.Deposit)
	}
	t.Log(b.String())
}
