// Command split-products previews independent public model IDs. Run separately
// from the gateway, with SQL_DSN provided by the operator's environment. Apply
// only during a maintenance window, after a backup and explicit plan review:
// go run ./scripts/creation-sites/split-products [-apply <preview-version>]
package main

import (
	"flag"
	"fmt"
	"os"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/pkg/jsplugin"
	"github.com/QuantumNous/new-api/plugins"
)

func main() {
	apply := flag.String("apply", "", "apply only this exact preview version; omit for read-only preflight")
	flag.Parse()
	if flag.NArg() != 0 {
		flag.Usage()
		os.Exit(2)
	}
	registry := jsplugin.NewRegistry()
	for _, factory := range jsplugin.DefaultRegistry.Snapshot().Factory {
		source, err := plugins.Source(factory.Key)
		if err == nil {
			_, err = registry.RegisterFactory(source, jsplugin.Options{Key: factory.Key})
		}
		if err != nil {
			fmt.Fprintln(os.Stderr, "cannot register factory plugin", factory.Key)
			os.Exit(1)
		}
	}
	plan, err := model.RunContractSplit(registry, *apply)
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
	encoded, err := common.Marshal(plan)
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
	fmt.Println(string(encoded))
}
