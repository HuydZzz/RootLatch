//go:build js && wasm

package main

import (
	"encoding/json"
	"errors"
	"fmt"
	"runtime/debug"
	"syscall/js"
)

// main hands the chain to the page: an object called rootlatchChain, whose
// functions take and return JSON. Each answers {"ok": ...} or {"error": ...}.
//
//	start(config)       the genesis; see Config
//	wallet(name)        the address of a wallet, made on first use
//	block(time, txs)    the next block; see Tx and Block
//	query(path, data)   what a node answers to abci_query
//	balance(address)    the ugnot of an address
func main() {
	// A page has one thread, and the garbage collector runs on it too: it
	// waits for the heap to reach a set size while the chain starts, which
	// then takes about a third less, and keeps the heap small afterwards.
	debug.SetGCPercent(-1)
	debug.SetMemoryLimit(startMemory)

	var chain *Chain
	running := func() (*Chain, error) {
		if chain == nil {
			return nil, errors.New("the chain has not started")
		}
		return chain, nil
	}

	js.Global().Set("rootlatchChain", js.ValueOf(map[string]any{
		"start": function(func(args []js.Value) (any, error) {
			var cfg Config
			if err := json.Unmarshal([]byte(args[0].String()), &cfg); err != nil {
				return nil, err
			}
			c, err := Start(cfg)
			if err != nil {
				return nil, err
			}
			chain = c
			debug.SetGCPercent(50)
			return true, nil
		}),
		"wallet": function(func(args []js.Value) (any, error) {
			c, err := running()
			if err != nil {
				return nil, err
			}
			return c.Wallet(args[0].String()), nil
		}),
		"block": function(func(args []js.Value) (any, error) {
			c, err := running()
			if err != nil {
				return nil, err
			}
			var txs []Tx
			if err := json.Unmarshal([]byte(args[1].String()), &txs); err != nil {
				return nil, err
			}
			return c.Block(int64(args[0].Float()), txs)
		}),
		"query": function(func(args []js.Value) (any, error) {
			c, err := running()
			if err != nil {
				return nil, err
			}
			return c.Query(args[0].String(), args[1].String())
		}),
		"balance": function(func(args []js.Value) (any, error) {
			c, err := running()
			if err != nil {
				return nil, err
			}
			return c.Balance(args[0].String())
		}),
	}))
	select {}
}

// startMemory is how far the heap may grow before the garbage collector runs,
// while the chain starts. Once started, the chain holds about 130 MB.
const startMemory = 200 << 20

// function wraps f for the page: its result, its error or its panic comes
// back as JSON.
func function(f func(args []js.Value) (any, error)) js.Func {
	return js.FuncOf(func(_ js.Value, args []js.Value) (answer any) {
		defer func() {
			if r := recover(); r != nil {
				answer = failure(fmt.Sprint(r))
			}
		}()
		result, err := f(args)
		if err != nil {
			return failure(err.Error())
		}
		bytes, err := json.Marshal(map[string]any{"ok": result})
		if err != nil {
			return failure(err.Error())
		}
		return string(bytes)
	})
}

func failure(reason string) string {
	bytes, _ := json.Marshal(map[string]string{"error": reason})
	return string(bytes)
}
