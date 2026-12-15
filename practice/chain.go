// Command practice is a Gno.land chain that fits in a web page. It puts the
// application of a gno.land node together, the one that runs the blocks of
// mainnet, and drives it directly, block by block, with no network and no
// other node. Compiled to WebAssembly, it runs the "Rob this vault" page of
// the RootLatch app: the page holds a whole chain of its own, with the
// contracts RootLatch published on mainnet, and every move made there is a
// signed transaction this chain accepts or refuses.
//
// What is left out is what a page has no use for: consensus between nodes,
// the database on disk (the state stays in memory, and goes with the page)
// and the sending of metrics. See the stand-ins under stub.
package main

import (
	"encoding/base64"
	"errors"
	"fmt"
	"strconv"
	"strings"
	"time"

	"github.com/gnolang/gno/gno.land/pkg/gnoland"
	"github.com/gnolang/gno/gno.land/pkg/sdk/vm"
	"github.com/gnolang/gno/tm2/pkg/amino"
	abci "github.com/gnolang/gno/tm2/pkg/bft/abci/types"
	bft "github.com/gnolang/gno/tm2/pkg/bft/types"
	"github.com/gnolang/gno/tm2/pkg/crypto"
	"github.com/gnolang/gno/tm2/pkg/crypto/secp256k1"
	"github.com/gnolang/gno/tm2/pkg/db/memdb"
	"github.com/gnolang/gno/tm2/pkg/events"
	"github.com/gnolang/gno/tm2/pkg/log"
	"github.com/gnolang/gno/tm2/pkg/sdk/bank"
	"github.com/gnolang/gno/tm2/pkg/std"
	"github.com/gnolang/gno/tm2/pkg/store/types"
)

const (
	denom = "ugnot"

	// What the faucet of the practice chain holds at genesis, and what its
	// deployer does: GNOT that is worth nothing outside the page.
	faucetFunds   = 1_000_000_000_000
	deployerFunds = 1_000_000_000

	// The most gas a transaction of the page may use, and the fee it offers.
	gasWanted = 300_000_000
	gasFee    = 1_000
)

// Config is what a practice chain starts from.
type Config struct {
	// ChainID names the chain. Signatures made for it are worth nothing on
	// any other.
	ChainID string `json:"chainID"`
	// Time is the time of genesis, in Unix seconds.
	Time int64 `json:"time"`
	// Packages are published at genesis, in this order.
	Packages []Package `json:"packages"`
}

// Package is a Gno package to publish at genesis.
type Package struct {
	Path  string `json:"path"`
	Name  string `json:"name"`
	Files []File `json:"files"`
}

// File is one file of a package.
type File struct {
	Name string `json:"name"`
	Body string `json:"body"`
}

// Tx is a transaction the page wants in the next block.
type Tx struct {
	// From names the wallet that signs and pays.
	From string `json:"from"`
	Msgs []Msg  `json:"msgs"`
}

// Msg is a call to a realm, or a payment when To is set.
type Msg struct {
	PkgPath string   `json:"pkgPath"`
	Func    string   `json:"func"`
	Args    []string `json:"args"`
	// Send is the ugnot sent along with the call, or paid to To.
	Send int64  `json:"send"`
	To   string `json:"to"`
}

// Result is what became of a transaction.
type Result struct {
	// Hash is the hash of the transaction, in base64, as explorers show it.
	Hash string `json:"hash"`
	// GasUsed is the gas the transaction took.
	GasUsed int64 `json:"gasUsed"`
	// Refused holds what the chain said when it refused the transaction, in
	// full, and is empty when it accepted it.
	Refused string `json:"refused"`
}

// Block is a block of the practice chain.
type Block struct {
	Height int64 `json:"height"`
	// Time is the time of the block, in Unix seconds.
	Time    int64    `json:"time"`
	Results []Result `json:"results"`
}

// Chain is a running practice chain. It is not safe for concurrent use.
type Chain struct {
	id      string
	app     abci.Application
	height  int64
	time    int64
	wallets map[string]secp256k1.PrivKeySecp256k1
}

// Start makes the genesis of a chain: the standard library, which comes with
// gno, the faucet's funds and the packages of cfg.
func Start(cfg Config) (*Chain, error) {
	app, err := gnoland.NewAppWithOptions(&gnoland.AppOptions{
		DB:          memdb.NewMemDB(),
		Logger:      log.NewNoopLogger(),
		EventSwitch: events.NewEventSwitch(),
		InitChainerConfig: gnoland.InitChainerConfig{
			GenesisTxResultHandler: gnoland.PanicOnFailingTxResultHandler,
		},
		// The genesis is made here, so its transactions are not signed.
		SkipGenesisSigVerification: true,
		// Nothing ever goes back to an earlier block.
		PruneStrategy: types.PruneEverythingStrategy,
	})
	if err != nil {
		return nil, err
	}

	c := &Chain{id: cfg.ChainID, app: app, time: cfg.Time, wallets: map[string]secp256k1.PrivKeySecp256k1{}}
	deployer := c.wallet("deployer").PubKey().Address()

	state := gnoland.DefaultGenState()
	state.Balances = []gnoland.Balance{
		{Address: c.wallet("faucet").PubKey().Address(), Amount: coins(faucetFunds)},
		{Address: deployer, Amount: coins(deployerFunds)},
	}
	for _, p := range cfg.Packages {
		pkg := &std.MemPackage{Name: p.Name, Path: p.Path}
		for _, f := range p.Files {
			pkg.Files = append(pkg.Files, &std.MemFile{Name: f.Name, Body: f.Body})
		}
		pkg.Sort()
		state.Txs = append(state.Txs, gnoland.TxWithMetadata{Tx: std.Tx{
			Msgs:       []std.Msg{vm.MsgAddPackage{Creator: deployer, Package: pkg}},
			Fee:        std.NewFee(gasWanted, std.NewCoin(denom, gasFee)),
			Signatures: make([]std.Signature, 1),
		}})
	}

	res := app.InitChain(abci.RequestInitChain{
		Time:    time.Unix(cfg.Time, 0),
		ChainID: cfg.ChainID,
		// The limits of a block on mainnet.
		ConsensusParams: &abci.ConsensusParams{Block: &abci.BlockParams{
			MaxTxBytes:   bft.MaxBlockTxBytes,
			MaxDataBytes: bft.MaxBlockDataBytes,
			MaxGas:       bft.MaxBlockMaxGas,
			TimeIotaMS:   bft.BlockTimeIotaMS,
		}},
		AppState: state,
	})
	if res.Error != nil {
		return nil, errors.New(res.Error.Error())
	}
	app.Commit()
	return c, nil
}

// wallet returns the key of the wallet called name, made at random the first
// time it is asked for.
func (c *Chain) wallet(name string) secp256k1.PrivKeySecp256k1 {
	key, ok := c.wallets[name]
	if !ok {
		key = secp256k1.GenPrivKey()
		c.wallets[name] = key
	}
	return key
}

// Wallet returns the address of the wallet called name.
func (c *Chain) Wallet(name string) string {
	return c.wallet(name).PubKey().Address().String()
}

// Block makes the next block, at the given time in Unix seconds, or at the
// time of the block before if that is later. The wallets of the transactions
// sign them, as Adena would.
func (c *Chain) Block(at int64, txs []Tx) (Block, error) {
	if at > c.time {
		c.time = at
	}
	sequences := map[string]uint64{}
	signed := make([][]byte, 0, len(txs))
	for _, tx := range txs {
		bytes, err := c.sign(tx, sequences)
		if err != nil {
			return Block{}, err
		}
		signed = append(signed, bytes)
	}

	c.height++
	block := Block{Height: c.height, Time: c.time, Results: []Result{}}
	c.app.BeginBlock(abci.RequestBeginBlock{Header: &bft.Header{
		ChainID: c.id,
		Height:  c.height,
		Time:    time.Unix(c.time, 0),
		NumTxs:  int64(len(txs)),
	}})
	for _, bytes := range signed {
		res := c.app.DeliverTx(abci.RequestDeliverTx{Tx: bytes})
		result := Result{Hash: base64.StdEncoding.EncodeToString(bft.Tx(bytes).Hash()), GasUsed: res.GasUsed}
		if res.Error != nil {
			result.Refused = res.Error.Error() + "\n" + res.Log
		}
		block.Results = append(block.Results, result)
	}
	c.app.EndBlock(abci.RequestEndBlock{Height: c.height})
	c.app.Commit()
	return block, nil
}

// sign turns tx into the bytes of a signed transaction. sequences holds the
// next sequence of the accounts that already signed for the same block.
func (c *Chain) sign(tx Tx, sequences map[string]uint64) ([]byte, error) {
	key := c.wallet(tx.From)
	from := key.PubKey().Address()
	account, err := c.account(from)
	if err != nil {
		return nil, fmt.Errorf("the wallet %q: %w", tx.From, err)
	}
	sequence, ok := sequences[tx.From]
	if !ok {
		sequence = account.sequence
	}
	sequences[tx.From] = sequence + 1

	out := std.Tx{Fee: std.NewFee(gasWanted, std.NewCoin(denom, gasFee))}
	for _, m := range tx.Msgs {
		if m.To != "" {
			to, err := crypto.AddressFromString(m.To)
			if err != nil {
				return nil, err
			}
			out.Msgs = append(out.Msgs, bank.MsgSend{FromAddress: from, ToAddress: to, Amount: coins(m.Send)})
			continue
		}
		call := vm.MsgCall{Caller: from, PkgPath: m.PkgPath, Func: m.Func, Args: m.Args}
		if m.Send > 0 {
			call.Send = coins(m.Send)
		}
		out.Msgs = append(out.Msgs, call)
	}
	payload, err := out.GetSignBytes(c.id, account.number, sequence)
	if err != nil {
		return nil, err
	}
	signature, err := key.Sign(payload)
	if err != nil {
		return nil, err
	}
	out.Signatures = []std.Signature{{PubKey: key.PubKey(), Signature: signature}}
	return amino.Marshal(out)
}

type accountInfo struct {
	number, sequence uint64
}

// account reads the number and the sequence of an account, which its next
// signature covers.
func (c *Chain) account(address crypto.Address) (accountInfo, error) {
	data, err := c.Query("auth/accounts/"+address.String(), "")
	if err != nil {
		return accountInfo{}, err
	}
	var account gnoland.GnoAccount
	if err := amino.UnmarshalJSON([]byte(data), &account); err != nil {
		return accountInfo{}, err
	}
	if account.Address != address {
		return accountInfo{}, errors.New("no such account: send it GNOT first")
	}
	return accountInfo{account.AccountNumber, account.Sequence}, nil
}

// Query asks the chain what a node would be asked through its RPC, such as
// vm/qeval or vm/qrender, as of the last block.
func (c *Chain) Query(path, data string) (string, error) {
	res := c.app.Query(abci.RequestQuery{Path: path, Data: []byte(data)})
	if res.Error != nil {
		return "", errors.New(res.Error.Error() + "\n" + res.Log)
	}
	return string(res.Data), nil
}

// Balance returns the ugnot an address holds.
func (c *Chain) Balance(address string) (int64, error) {
	data, err := c.Query("bank/balances/"+address, "")
	if err != nil {
		return 0, err
	}
	var text string
	if err := amino.UnmarshalJSON([]byte(data), &text); err != nil {
		return 0, err
	}
	if text == "" {
		return 0, nil
	}
	return strconv.ParseInt(strings.TrimSuffix(text, denom), 10, 64)
}

func coins(amount int64) std.Coins {
	return std.Coins{std.NewCoin(denom, amount)}
}
