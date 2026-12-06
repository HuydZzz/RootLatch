// Command gen writes the Go twins of the Gno packages. Run it from the root
// of the Go module, with `go generate`.
package main

import (
	"fmt"
	"os"
	"path/filepath"
	"strings"

	"github.com/HuydZzz/RootLatch/go/internal/gnogo"
)

func main() {
	files, err := gnogo.Generate(filepath.Join("..", "contracts"))
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}

	// Drop the twins written before, so that a Gno file that went away takes
	// its twin with it. Anything else in the directories is left alone.
	for _, pkg := range gnogo.Packages {
		old, _ := filepath.Glob(filepath.Join(pkg, "*.go"))
		for _, name := range old {
			body, err := os.ReadFile(name)
			if err != nil {
				fmt.Fprintln(os.Stderr, err)
				os.Exit(1)
			}
			if !strings.HasPrefix(string(body), gnogo.Header) {
				continue
			}
			if err := os.Remove(name); err != nil {
				fmt.Fprintln(os.Stderr, err)
				os.Exit(1)
			}
		}
		if err := os.MkdirAll(pkg, 0o755); err != nil {
			fmt.Fprintln(os.Stderr, err)
			os.Exit(1)
		}
	}
	for name, src := range files {
		if err := os.WriteFile(name, src, 0o644); err != nil {
			fmt.Fprintln(os.Stderr, err)
			os.Exit(1)
		}
	}
	fmt.Printf("%d files written\n", len(files))
}
