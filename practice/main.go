//go:build !js

package main

import (
	"encoding/json"
	"fmt"
	"os"
)

// On a computer, this command only writes the sources the chain starts from,
// for build.mjs: the chain itself runs in the page (see main_js.go) and in the
// tests.
//
//	practice <gno repository> <contracts folder> <output>
func main() {
	if len(os.Args) != 4 {
		fmt.Fprintln(os.Stderr, "This chain runs in a web page. Build it with `node build.mjs` and test it with `go test`.")
		os.Exit(2)
	}
	if err := writeBundle(os.Args[1], os.Args[2], os.Args[3]); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}

func writeBundle(gno, contracts, output string) error {
	bundle, err := MakeBundle(gno, contracts)
	if err != nil {
		return err
	}
	bytes, err := json.Marshal(bundle)
	if err != nil {
		return err
	}
	return os.WriteFile(output, append(bytes, '\n'), 0o644)
}
