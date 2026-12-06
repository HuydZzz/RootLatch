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
	registry string // package path of the registry realm
	costs    []cost
	events   []chain.Event // what the last transaction that went through emitted
}

// The accounts of the test, all derived from the mnemonic of the node's
// funded test account.
var accountNames = []string{"deployer", "alice", "bob", "carol", "relayer", "auditor"}

func newTestChain(t *testing.T) *testChain {
	t.Helper()
	gnoroot := gnoenv.RootDir()
	config := integration.TestingMinimalNodeConfig(gnoroot)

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
	config.Genesis.AppState = state

	node, remote := integration.TestingInMemoryNode(t, log.NewNoopLogger(), config)
	t.Cleanup(func() { node.Stop() })

	rpc, err := rpcclient.NewHTTPClient(remote)
	if err != nil {
		t.Fatal(err)
	}
	c := &testChain{t: t, chainID: config.Genesis.ChainID, rpc: rpc, keybase: keys.NewInMemory()}
	for index, name := range accountNames {
		if _, err := c.keybase.CreateAccount(name, integration.DefaultAccount_Seed, "", "", 0, uint32(index)); err != nil {
			t.Fatal(err)
		}
	}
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
// deploys them from it, the way `gnokey maketx addpkg` would.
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
		if pkg.Kind == "r" {
			registry = path
		}
	}
	return registry
}

// call sends a call to a function of the registry.
func (c *testChain) call(step, sender, function string, args ...string) error {
	return c.callAt(c.registry, step, sender, function, args...)
}

// callAt sends a call to a function of the realm at pkgPath.
func (c *testChain) callAt(pkgPath, step, sender, function string, args ...string) error {
	msg := vm.MsgCall{
		Caller:     c.address(sender),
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
	out := c.eval(expression)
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
