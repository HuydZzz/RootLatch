//go:build !js

package main

import (
	"fmt"
	"go/parser"
	"go/token"
	"maps"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"

	"github.com/gnolang/gno/gnovm/stdlibs"
)

const (
	namespace    = "nym-rootlatch001"
	registryPath = "gno.land/r/" + namespace + "/qrcregistry/v1"
	vaultPath    = "gno.land/r/" + namespace + "/qrcvault/v2"
)

// published lists the packages of the practice chain, in the order they are
// published at genesis: each under the path it has on mainnet.
var published = []struct {
	path string
	// Where the sources are: in the gno repository, or in contracts.
	inGno bool
	dir   string
}{
	{"gno.land/p/nt/avl/v0", true, "examples/gno.land/p/nt/avl/v0"},
	{"gno.land/p/" + namespace + "/qrc/v1", false, "qrc"},
	{registryPath, false, "qrcregistry"},
	{vaultPath, false, "qrcvault2"},
}

// Bundle is what the practice chain starts from.
type Bundle struct {
	// Packages are published at genesis, in this order.
	Packages []Package `json:"packages"`
	// Stdlibs names the packages of the Gno standard library that Packages
	// import, directly or not. The library comes with the chain, and build.mjs
	// leaves the rest of it empty: a chain loads it all each time it starts.
	Stdlibs []string `json:"stdlibs"`
}

// MakeBundle gathers the sources from a checkout of the gno repository and
// from the contracts folder of this one.
func MakeBundle(gno, contracts string) (*Bundle, error) {
	b := &Bundle{}

	known := map[string]bool{}
	for _, path := range stdlibs.InitOrder() {
		known[path] = true
	}
	needed := map[string]bool{}
	var need func(path string) error
	need = func(path string) error {
		if !known[path] || needed[path] {
			return nil
		}
		needed[path] = true
		pkg, err := readPackage(filepath.Join(gno, "gnovm", "stdlibs", path), path)
		if err != nil {
			return err
		}
		return eachImport(pkg, need)
	}

	for _, p := range published {
		dir := filepath.Join(contracts, p.dir)
		if p.inGno {
			dir = filepath.Join(gno, p.dir)
		}
		pkg, err := readPackage(dir, p.path)
		if err != nil {
			return nil, err
		}
		b.Packages = append(b.Packages, pkg)
		if err := eachImport(pkg, need); err != nil {
			return nil, err
		}
	}
	b.Stdlibs = slices.Sorted(maps.Keys(needed))
	return b, nil
}

// readPackage reads the package in dir, without its tests.
func readPackage(dir, path string) (Package, error) {
	entries, err := os.ReadDir(dir)
	if err != nil {
		return Package{}, err
	}
	pkg := Package{Path: path}
	for _, entry := range entries {
		name := entry.Name()
		source := strings.HasSuffix(name, ".gno") && !strings.HasSuffix(name, "_test.gno") && !strings.HasSuffix(name, "_filetest.gno")
		if entry.IsDir() || !source && name != "gnomod.toml" {
			continue
		}
		body, err := os.ReadFile(filepath.Join(dir, name))
		if err != nil {
			return Package{}, err
		}
		pkg.Files = append(pkg.Files, File{Name: name, Body: string(body)})
		if source && pkg.Name == "" {
			file, err := parser.ParseFile(token.NewFileSet(), name, body, parser.PackageClauseOnly)
			if err != nil {
				return Package{}, err
			}
			pkg.Name = file.Name.Name
		}
	}
	if pkg.Name == "" {
		return Package{}, fmt.Errorf("no Gno files in %s", dir)
	}
	return pkg, nil
}

// eachImport calls f with the path of each package that pkg imports.
func eachImport(pkg Package, f func(path string) error) error {
	for _, file := range pkg.Files {
		if !strings.HasSuffix(file.Name, ".gno") {
			continue
		}
		parsed, err := parser.ParseFile(token.NewFileSet(), file.Name, file.Body, parser.ImportsOnly)
		if err != nil {
			return err
		}
		for _, spec := range parsed.Imports {
			path, err := strconv.Unquote(spec.Path.Value)
			if err != nil {
				return err
			}
			if err := f(path); err != nil {
				return err
			}
		}
	}
	return nil
}
