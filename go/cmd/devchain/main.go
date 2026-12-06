// Command devchain runs a gno.land chain inside this process, for trying
// RootLatch on one machine: the contracts are deployed, four accounts are
// funded, and a small signer stands in for their wallet.
//
//	go run ./cmd/devchain
//
// The chain answers on http://127.0.0.1:26657 under the chain ID "dev" and
// forgets everything when the command stops. Once it is ready, the command
// prints one line of JSON with the addresses a client needs.
//
// With -inert the chain takes new code the way the testnets of gno.land do,
// so that publishing the contracts can be rehearsed. A submitted package is
// parked until an approver enables it, and the first account is the approver.
// The name registry of gno.land is loaded and enforced, so a package goes
// under the address of its sender or under a name the sender registered. The
// contracts are not deployed.
//
// The signer, on http://127.0.0.1:26659, signs for the accounts the way a
// wallet would. It holds the publicly known test mnemonic of gno.land,
// listens on this machine only, and is for tests:
//
//	GET  /accounts  the accounts it signs for
//	POST /sign      signs a transaction and returns it, base64 encoded
//	POST /send      signs a transaction, sends it and waits for its block
//	POST /estimate  signs a transaction and returns the gas it would use
//
// A transaction is asked for as a web page asks Adena for one:
// {"messages":[{"type":"/vm.m_call","value":{...}}],"gasFee":N,"gasWanted":N,"memo":"..."}.
// The messages it knows are /vm.m_call and /vm.m_addpkg.
package main

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"net"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"regexp"
	"syscall"
	"time"

	"github.com/gnolang/gno/gno.land/pkg/gnoclient"
	"github.com/gnolang/gno/gno.land/pkg/gnoland"
	"github.com/gnolang/gno/gno.land/pkg/gnoland/ugnot"
	"github.com/gnolang/gno/gno.land/pkg/integration"
	"github.com/gnolang/gno/gno.land/pkg/sdk/vm"
	"github.com/gnolang/gno/gnovm/pkg/gnoenv"
	"github.com/gnolang/gno/gnovm/pkg/gnolang"
	"github.com/gnolang/gno/tm2/pkg/amino"
	rpcclient "github.com/gnolang/gno/tm2/pkg/bft/rpc/client"
	"github.com/gnolang/gno/tm2/pkg/crypto"
	"github.com/gnolang/gno/tm2/pkg/crypto/keys"
	"github.com/gnolang/gno/tm2/pkg/log"
	"github.com/gnolang/gno/tm2/pkg/std"

	"github.com/HuydZzz/RootLatch/go/internal/stage"
)

const chainID = "dev"

// The accounts, in the order of their index in the test mnemonic of gno.land.
// The first is test1, g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5, which deploys
// the contracts, and approves packages when the chain is inert. The last
// holds what the faucet of a testnet gives, to rehearse publishing with it.
var accountNames = []string{"owner", "payer", "stranger", "publisher"}

// What each account but the first holds at the start, in ugnot. The first
// holds what the test chains of gno.land give test1.
var balances = map[string]int64{
	"payer":     1_000_000_000_000,
	"stranger":  1_000_000_000_000,
	"publisher": 100_000_000,
}

// What deploying a package may spend.
const (
	deployGas     = 100_000_000
	deployFee     = 1_000_000   // ugnot
	deployDeposit = 100_000_000 // ugnot
)

// The block gas limit of the testnets of gno.land, which an inert chain takes
// so that a transaction too large for them is too large here.
const testnetBlockGas = 3_000_000_000

// The realms of gno.land that decide who may deploy under a name.
const (
	namesPath   = "gno.land/r/sys/names"
	nameregPath = "gno.land/r/sys/namereg/v0"
)

// What the tests of the contracts import. The testnets of gno.land have
// these packages, and an approver reads the tests of a package it checks.
var testImports = []string{"gno.land/p/nt/testutils/v0", "gno.land/p/nt/uassert/v0"}

func main() {
	rpcAddress := flag.String("rpc", "127.0.0.1:26657", "address the chain answers on")
	signerAddress := flag.String("signer", "127.0.0.1:26659", "address the test signer answers on")
	contracts := flag.String("contracts", "../contracts", "directory that holds the contract packages")
	inert := flag.Bool("inert", false, "take new code as the testnets of gno.land do: parked until the first account enables it, under enforced names, with the contracts left out")
	flag.Parse()

	if err := run(*rpcAddress, *signerAddress, *contracts, *inert); err != nil {
		fmt.Fprintln(os.Stderr, "devchain:", err)
		os.Exit(1)
	}
}

func run(rpcAddress, signerAddress, contracts string, inert bool) error {
	keybase := keys.NewInMemory()
	for index, name := range accountNames {
		if _, err := keybase.CreateAccount(name, integration.DefaultAccount_Seed, "", "", 0, uint32(index)); err != nil {
			return err
		}
	}

	config, err := chainConfig(keybase, rpcAddress, inert)
	if err != nil {
		return err
	}
	node, err := gnoland.NewInMemoryNode(log.NewNoopLogger(), config)
	if err != nil {
		return err
	}
	if err := node.Start(); err != nil {
		return err
	}
	defer node.Stop()
	select {
	case <-node.Ready():
	case <-time.After(120 * time.Second):
		return errors.New("the chain did not start within two minutes")
	}

	rpc, err := rpcclient.NewHTTPClient(node.Config().RPC.ListenAddress)
	if err != nil {
		return err
	}
	s := &signer{keybase: keybase, rpc: rpc}
	accounts, err := s.accounts()
	if err != nil {
		return err
	}
	ready := map[string]any{
		"chainId":  chainID,
		"rpc":      "http://" + rpcAddress,
		"signer":   "http://" + signerAddress,
		"accounts": accounts,
		"inert":    inert,
	}
	if inert {
		// Nothing is deployed: this is where the registry goes once published.
		ready["registry"] = registryPath(stage.Published)
		ready["approver"] = accounts[0].Address
	} else {
		registry, err := s.deploy(contracts)
		if err != nil {
			return err
		}
		ready["registry"] = registry
	}

	listener, err := net.Listen("tcp", signerAddress)
	if err != nil {
		return err
	}
	server := &http.Server{Handler: s.routes(), ReadHeaderTimeout: 10 * time.Second}
	go server.Serve(listener)
	defer server.Close()

	line, err := json.Marshal(ready)
	if err != nil {
		return err
	}
	fmt.Println(string(line))

	stop := make(chan os.Signal, 1)
	signal.Notify(stop, os.Interrupt, syscall.SIGTERM)
	<-stop
	return nil
}

// registryPath is the path of the registry realm under namespace.
func registryPath(namespace string) string {
	for _, pkg := range stage.Packages {
		if pkg.Dir == stage.Registry {
			return pkg.Path(namespace)
		}
	}
	return ""
}

// chainConfig is the configuration of the test nodes of gno.land, under the
// chain ID "dev", with the avl package the registry imports, and with every
// account funded. An inert chain also gets the name registry of gno.land,
// switched on, and the code submission policy of its testnets.
func chainConfig(keybase keys.Keybase, rpcAddress string, inert bool) (*gnoland.InMemoryNodeConfig, error) {
	gnoroot := gnoenv.RootDir()
	config := integration.TestingMinimalNodeConfig(gnoroot)
	config.Genesis.ChainID = chainID
	config.SkipGenesisSigVerification = true
	config.TMConfig.RPC.ListenAddress = "tcp://" + rpcAddress
	config.TMConfig.RPC.CORSAllowedOrigins = []string{"*"}

	creator, err := integration.GeneratePrivKeyFromMnemonic(integration.DefaultAccount_Seed, "", 0, 0)
	if err != nil {
		return nil, err
	}
	examples := filepath.Join(gnoroot, "examples")
	paths := []string{"gno.land/p/nt/avl/v0"}
	if inert {
		paths = append(paths, namesPath, nameregPath)
		paths = append(paths, testImports...)
	}
	loader := integration.NewPkgsLoader()
	for _, path := range paths {
		if err := loader.LoadPackage(examples, integration.ResolveExamplePath(examples, path), ""); err != nil {
			return nil, err
		}
	}
	txs, err := loader.GenerateTxs(creator, std.NewFee(50000, std.MustParseCoin(ugnot.ValueString(1000000))), nil)
	if err != nil {
		return nil, err
	}

	state := config.Genesis.AppState.(gnoland.GnoGenesisState)
	state.Txs = append(state.Txs, txs...)
	for _, name := range accountNames[1:] {
		info, err := keybase.GetByName(name)
		if err != nil {
			return nil, err
		}
		state.Balances = append(state.Balances, gnoland.Balance{
			Address: info.GetAddress(),
			Amount:  std.MustParseCoins(ugnot.ValueString(balances[name])),
		})
	}
	if inert {
		owner, err := keybase.GetByName(accountNames[0])
		if err != nil {
			return nil, err
		}
		state.VM.Params.CodeSubmissionPolicy = vm.CodeSubmissionPolicyInert
		state.VM.Params.PkgApprovers = []crypto.Address{owner.GetAddress()}
		config.Genesis.ConsensusParams.Block.MaxGas = testnetBlockGas

		// The names realm lets everyone deploy everywhere until its admin
		// enables it, which the chains of gno.land do in their genesis.
		// Signatures are not checked there, so the call needs no key.
		admin, err := namesAdmin(examples)
		if err != nil {
			return nil, err
		}
		state.Balances = append(state.Balances, gnoland.Balance{
			Address: admin,
			Amount:  std.MustParseCoins(ugnot.ValueString(10_000_000)),
		})
		state.Txs = append(state.Txs, gnoland.TxWithMetadata{Tx: std.Tx{
			Msgs:       []std.Msg{vm.MsgCall{Caller: admin, PkgPath: namesPath, Func: "Enable"}},
			Fee:        std.NewFee(10_000_000, std.MustParseCoin(ugnot.ValueString(1_000_000))),
			Signatures: make([]std.Signature, 1),
		}})
	}
	config.Genesis.AppState = state
	return config, nil
}

// namesAdmin reads, from the source of the names realm, the one address that
// may enable it.
func namesAdmin(examples string) (crypto.Address, error) {
	file := filepath.Join(integration.ResolveExamplePath(examples, namesPath), "verifier.gno")
	source, err := os.ReadFile(file)
	if err != nil {
		return crypto.Address{}, err
	}
	match := regexp.MustCompile(`\badmin\s*=\s*address\("(g1[0-9a-z]+)"\)`).FindSubmatch(source)
	if match == nil {
		return crypto.Address{}, fmt.Errorf("%s names no admin", file)
	}
	return crypto.AddressFromBech32(string(match[1]))
}

type signer struct {
	keybase keys.Keybase
	rpc     *rpcclient.RPCClient
}

type account struct {
	Name    string `json:"name"`
	Address string `json:"address"`
}

func (s *signer) accounts() ([]account, error) {
	list := make([]account, 0, len(accountNames))
	for _, name := range accountNames {
		info, err := s.keybase.GetByName(name)
		if err != nil {
			return nil, err
		}
		list = append(list, account{Name: name, Address: info.GetAddress().String()})
	}
	return list, nil
}

func (s *signer) client(name string) *gnoclient.Client {
	return &gnoclient.Client{
		Signer:    &gnoclient.SignerFromKeybase{Keybase: s.keybase, Account: name, ChainID: chainID},
		RPCClient: s.rpc,
	}
}

// deploy stages the contracts under the address of the first account and
// deploys them from it. It returns the package path of the registry.
func (s *signer) deploy(contracts string) (string, error) {
	deployer := accountNames[0]
	info, err := s.keybase.GetByName(deployer)
	if err != nil {
		return "", err
	}
	namespace := info.GetAddress().String()
	dir, err := os.MkdirTemp("", "devchain-")
	if err != nil {
		return "", err
	}
	defer os.RemoveAll(dir)
	if err := stage.Stage(contracts, dir, namespace, false); err != nil {
		return "", err
	}

	for _, pkg := range stage.Packages {
		path := pkg.Path(namespace)
		mempkg, err := gnolang.ReadMemPackage(filepath.Join(dir, pkg.Dir), path, gnolang.MPUserProd)
		if err != nil {
			return "", fmt.Errorf("reading %s: %w", pkg.Dir, err)
		}
		msg := vm.MsgAddPackage{
			Creator:    info.GetAddress(),
			Package:    mempkg,
			MaxDeposit: std.Coins{{Denom: ugnot.Denom, Amount: deployDeposit}},
		}
		tx, err := gnoclient.NewAddPackageTx(gnoclient.BaseTxCfg{GasFee: ugnot.ValueString(deployFee), GasWanted: deployGas}, msg)
		if err != nil {
			return "", err
		}
		signed, err := s.client(deployer).SignTx(*tx, 0, 0)
		if err != nil {
			return "", err
		}
		if _, err := s.client(deployer).BroadcastTxCommit(signed); err != nil {
			return "", fmt.Errorf("deploying %s: %w", path, err)
		}
	}
	return registryPath(namespace), nil
}

// request is a transaction as a web page asks Adena for one.
type request struct {
	Messages []struct {
		Type  string          `json:"type"`
		Value json.RawMessage `json:"value"`
	} `json:"messages"`
	GasFee    int64  `json:"gasFee"`
	GasWanted int64  `json:"gasWanted"`
	Memo      string `json:"memo"`
}

// callValue is the value of a /vm.m_call message.
type callValue struct {
	Caller     string   `json:"caller"`
	Send       string   `json:"send"`
	MaxDeposit string   `json:"max_deposit"`
	PkgPath    string   `json:"pkg_path"`
	Func       string   `json:"func"`
	Args       []string `json:"args"`
}

// addPackageValue is the value of a /vm.m_addpkg message.
type addPackageValue struct {
	Creator string `json:"creator"`
	Package *struct {
		Name  string `json:"name"`
		Path  string `json:"path"`
		Files []struct {
			Name string `json:"name"`
			Body string `json:"body"`
		} `json:"files"`
	} `json:"package"`
	Send       string `json:"send"`
	MaxDeposit string `json:"max_deposit"`
}

// message turns one message of a request into the chain's own, and returns
// the account it comes from.
func message(kind string, value json.RawMessage) (std.Msg, crypto.Address, error) {
	var none crypto.Address
	switch kind {
	case "/vm.m_call":
		var v callValue
		if err := json.Unmarshal(value, &v); err != nil {
			return nil, none, err
		}
		caller, err := crypto.AddressFromBech32(v.Caller)
		if err != nil {
			return nil, none, fmt.Errorf("caller: %w", err)
		}
		send, err := std.ParseCoins(v.Send)
		if err != nil {
			return nil, none, fmt.Errorf("send: %w", err)
		}
		deposit, err := std.ParseCoins(v.MaxDeposit)
		if err != nil {
			return nil, none, fmt.Errorf("max_deposit: %w", err)
		}
		return vm.MsgCall{
			Caller:     caller,
			Send:       send,
			MaxDeposit: deposit,
			PkgPath:    v.PkgPath,
			Func:       v.Func,
			Args:       v.Args,
		}, caller, nil

	case "/vm.m_addpkg":
		var v addPackageValue
		if err := json.Unmarshal(value, &v); err != nil {
			return nil, none, err
		}
		creator, err := crypto.AddressFromBech32(v.Creator)
		if err != nil {
			return nil, none, fmt.Errorf("creator: %w", err)
		}
		if v.Package == nil {
			return nil, none, errors.New("no package")
		}
		send, err := std.ParseCoins(v.Send)
		if err != nil {
			return nil, none, fmt.Errorf("send: %w", err)
		}
		deposit, err := std.ParseCoins(v.MaxDeposit)
		if err != nil {
			return nil, none, fmt.Errorf("max_deposit: %w", err)
		}
		pkg := &std.MemPackage{Name: v.Package.Name, Path: v.Package.Path}
		for _, file := range v.Package.Files {
			pkg.Files = append(pkg.Files, &std.MemFile{Name: file.Name, Body: file.Body})
		}
		return vm.MsgAddPackage{
			Creator:    creator,
			Package:    pkg,
			Send:       send,
			MaxDeposit: deposit,
		}, creator, nil
	}
	return nil, none, fmt.Errorf("only /vm.m_call and /vm.m_addpkg are supported, not %q", kind)
}

// sign turns a request into a signed transaction. Every message must come
// from the same account, one of those the signer holds.
func (s *signer) sign(r request) (*std.Tx, error) {
	if len(r.Messages) == 0 {
		return nil, errors.New("no messages")
	}
	tx := std.Tx{
		Fee:  std.NewFee(r.GasWanted, std.Coin{Denom: ugnot.Denom, Amount: r.GasFee}),
		Memo: r.Memo,
	}
	var from crypto.Address
	for i, m := range r.Messages {
		msg, sender, err := message(m.Type, m.Value)
		if err != nil {
			return nil, fmt.Errorf("message %d: %w", i, err)
		}
		if i > 0 && sender != from {
			return nil, errors.New("every message must come from the same account")
		}
		from = sender
		tx.Msgs = append(tx.Msgs, msg)
	}
	info, err := s.keybase.GetByAddress(from)
	if err != nil {
		return nil, fmt.Errorf("the signer does not hold %s", from)
	}
	return s.client(info.GetName()).SignTx(tx, 0, 0)
}

func (s *signer) routes() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /accounts", func(w http.ResponseWriter, _ *http.Request) {
		list, err := s.accounts()
		if err != nil {
			fail(w, http.StatusInternalServerError, err)
			return
		}
		reply(w, list)
	})
	mux.HandleFunc("POST /sign", func(w http.ResponseWriter, r *http.Request) {
		signed, ok := s.signRequest(w, r)
		if !ok {
			return
		}
		reply(w, map[string]string{"encodedTransaction": base64.StdEncoding.EncodeToString(amino.MustMarshal(signed))})
	})
	mux.HandleFunc("POST /send", func(w http.ResponseWriter, r *http.Request) {
		signed, ok := s.signRequest(w, r)
		if !ok {
			return
		}
		ctx, cancel := context.WithTimeout(r.Context(), 60*time.Second)
		defer cancel()
		result, err := s.rpc.BroadcastTxCommit(ctx, amino.MustMarshal(signed))
		if err != nil {
			fail(w, http.StatusBadGateway, err)
			return
		}
		// Amino JSON, as the chain's RPC answers: the hash in base64, the
		// height as a string, the errors with their type.
		body, err := amino.MarshalJSON(result)
		if err != nil {
			fail(w, http.StatusInternalServerError, err)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		w.Write(body)
	})
	// A wallet asks the chain what a transaction would use before it shows
	// a fee. The chain wants a real signature for that when the transaction
	// carries code, so the request is signed first.
	mux.HandleFunc("POST /estimate", func(w http.ResponseWriter, r *http.Request) {
		signed, ok := s.signRequest(w, r)
		if !ok {
			return
		}
		used, err := (&gnoclient.Client{RPCClient: s.rpc}).EstimateGas(signed)
		if err != nil {
			fail(w, http.StatusBadRequest, err)
			return
		}
		reply(w, map[string]int64{"gasUsed": used})
	})
	return mux
}

func (s *signer) signRequest(w http.ResponseWriter, r *http.Request) (*std.Tx, bool) {
	body, err := io.ReadAll(io.LimitReader(r.Body, 4<<20))
	if err != nil {
		fail(w, http.StatusBadRequest, err)
		return nil, false
	}
	var req request
	if err := json.Unmarshal(body, &req); err != nil {
		fail(w, http.StatusBadRequest, err)
		return nil, false
	}
	signed, err := s.sign(req)
	if err != nil {
		fail(w, http.StatusBadRequest, err)
		return nil, false
	}
	return signed, true
}

func reply(w http.ResponseWriter, value any) {
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(value)
}

func fail(w http.ResponseWriter, status int, err error) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	json.NewEncoder(w).Encode(map[string]string{"error": err.Error()})
}
