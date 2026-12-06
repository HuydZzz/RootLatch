// Package gnogo turns the Gno packages qrc and qrcsigner into Go packages.
//
// Both are written in the part of Gno that is also Go, so the translation
// only has to point two imports elsewhere. The Go packages are therefore the
// contracts themselves, compiled by another compiler: whatever a Go program
// signs with them is what the realm on chain checks.
package gnogo

import (
	"fmt"
	"go/format"
	"os"
	"path/filepath"
	"sort"
	"strings"
)

// Module is the Go module the generated packages live in.
const Module = "github.com/HuydZzz/RootLatch/go"

// Header opens every generated file.
const Header = "// Code generated from contracts/"

// Packages lists the Gno packages that are also built as Go, by directory
// name under the contracts directory.
var Packages = []string{"qrc", "qrcsigner"}

// imports maps what a Gno file imports to what its Go twin imports.
var imports = map[string]string{
	`"crypto/keccak256"`:                   `"` + Module + `/internal/keccak256"`,
	`"gno.land/p/nym-rootlatch001/qrc/v1"`: `"` + Module + `/qrc"`,
}

// Generate returns the Go files made from the Gno packages found in
// contractsDir, keyed by their path relative to the Go module.
func Generate(contractsDir string) (map[string][]byte, error) {
	files := map[string][]byte{}
	for _, pkg := range Packages {
		names, err := filepath.Glob(filepath.Join(contractsDir, pkg, "*.gno"))
		if err != nil {
			return nil, err
		}
		sort.Strings(names)
		for _, name := range names {
			base := filepath.Base(name)
			if strings.HasSuffix(base, "_test.gno") {
				continue
			}
			src, err := os.ReadFile(name)
			if err != nil {
				return nil, err
			}
			text := string(src)
			for from, to := range imports {
				text = strings.ReplaceAll(text, from, to)
			}
			header := fmt.Sprintf("%s%s/%s. DO NOT EDIT.\n\n", Header, pkg, base)
			out, err := format.Source([]byte(header + text))
			if err != nil {
				return nil, fmt.Errorf("%s: %w", name, err)
			}
			files[filepath.Join(pkg, strings.TrimSuffix(base, ".gno")+".go")] = out
		}
	}
	return files, nil
}
