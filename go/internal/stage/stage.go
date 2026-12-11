// Package stage prepares the contracts for deployment under another
// namespace.
//
// gno.land only lets an account deploy under its own address or under a name
// it registered, and a package path is final once deployed. The contracts are
// written under the namespace they are published at on gno.land. A chain of
// one's own, where that name is nobody's, gets them under the deployer's
// address instead: staging rewrites the package paths, and nothing else.
package stage

import (
	"fmt"
	"os"
	"path/filepath"
	"strings"
)

// Published is the namespace the contracts are written under, and the one
// they are published at on gno.land.
const Published = "nym-rootlatch001"

// Package is one of the contract packages.
type Package struct {
	Dir     string // directory under the contracts directory
	Kind    string // "p" for a pure package, "r" for a realm
	Name    string // name in the package path, when it is not Dir
	Version string // last element of the package path, when it is not "v1"
}

// Packages lists the contract packages in the order they must be deployed.
var Packages = []Package{
	{Dir: "qrc", Kind: "p"},
	{Dir: "qrcsigner", Kind: "p"},
	{Dir: "qrcregistry", Kind: "r"},
	{Dir: "qrcvault", Kind: "r"},
	{Dir: "qrcvault2", Kind: "r", Name: "qrcvault", Version: "v2"},
	{Dir: "qrcadmin", Kind: "r"},
}

// Registry is the directory of the registry realm, the one the others
// build on.
const Registry = "qrcregistry"

// Path returns the path of the package once deployed under namespace.
func (p Package) Path(namespace string) string {
	name, version := p.Name, p.Version
	if name == "" {
		name = p.Dir
	}
	if version == "" {
		version = "v1"
	}
	return "gno.land/" + p.Kind + "/" + namespace + "/" + name + "/" + version
}

// Stage copies the packages from contractsDir to outDir, one directory each,
// with the published namespace replaced by namespace. Test files stay behind
// unless withTests is set: the chain stores them but never runs them, and
// storage is paid by the byte.
func Stage(contractsDir, outDir, namespace string, withTests bool) error {
	if namespace == "" || strings.ContainsAny(namespace, "/ \t\n\"") {
		return fmt.Errorf("stage: %q is not a namespace", namespace)
	}
	for _, pkg := range Packages {
		src := filepath.Join(contractsDir, pkg.Dir)
		dst := filepath.Join(outDir, pkg.Dir)
		if err := os.MkdirAll(dst, 0o755); err != nil {
			return err
		}
		entries, err := os.ReadDir(src)
		if err != nil {
			return err
		}
		for _, entry := range entries {
			name := entry.Name()
			if entry.IsDir() || strings.HasPrefix(name, ".") {
				continue
			}
			if !withTests && (strings.HasSuffix(name, "_test.gno") || strings.HasSuffix(name, "_filetest.gno")) {
				continue
			}
			body, err := os.ReadFile(filepath.Join(src, name))
			if err != nil {
				return err
			}
			text := string(body)
			if namespace != Published {
				for _, kind := range []string{"p", "r"} {
					text = strings.ReplaceAll(text, "gno.land/"+kind+"/"+Published+"/", "gno.land/"+kind+"/"+namespace+"/")
				}
				if strings.Contains(text, Published) {
					return fmt.Errorf("stage: %s/%s still mentions %q after staging", pkg.Dir, name, Published)
				}
			}
			if err := os.WriteFile(filepath.Join(dst, name), []byte(text), 0o644); err != nil {
				return err
			}
		}
	}
	return nil
}
