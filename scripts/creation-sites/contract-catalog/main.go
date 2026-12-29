// Command contract-catalog enumerates only the checked-in plugins and known
// image names. It needs neither a database nor access to installed channels.
package main

import (
	"fmt"
	"maps"
	"slices"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/pkg/jsplugin"
	_ "github.com/QuantumNous/new-api/plugins"
	"github.com/QuantumNous/new-api/setting/billing_setting"
	"github.com/QuantumNous/new-api/setting/ratio_setting"
)

func main() {
	generation := jsplugin.DefaultRegistry.Generation()
	videos := make(map[string]map[string]string)
	images := make(map[string]bool)
	nativeOnly := make(map[string]bool)
	for _, names := range []map[string]float64{ratio_setting.GetDefaultModelPriceMap(), ratio_setting.GetDefaultModelRatioMap()} {
		for name := range names {
			images[name] = true
		}
	}
	for name := range billing_setting.GetBuiltinBillingExprCopy() {
		images[name] = true
	}
	for _, plugin := range generation.Plugins() {
		key := plugin.Meta.Key
		for _, name := range plugin.Meta.Models {
			if _, relays := plugin.Meta.ChannelRelayRoute(nil, "/v1/images/generations", name); relays || len(generation.LookupEndpointCandidates("POST", "/v1/images/generations", name)) > 0 {
				images[name] = true
			}
			for _, candidate := range generation.LookupEndpointCandidates("POST", "/v1/videos", name) {
				if candidate.Plugin != plugin || model.VideoRequestProfile(key) == "" {
					continue
				}
				// Both public spellings use the same capped decoder; the old name
				// remains discoverable for outstanding tasks.
				if key == "relay-chipan" && name == "wan-3.0-受限" {
					continue
				}
				if videos[key] == nil {
					videos[key] = make(map[string]string)
				}
				videos[key][name] = model.VideoRequestProfile(key)
				if model.NativeVideoTool(name) {
					nativeOnly[name] = true
				}
			}
		}
	}
	data, err := common.Marshal(map[string]any{"images": slices.Sorted(maps.Keys(images)), "videos": videos, "native_only": slices.Sorted(maps.Keys(nativeOnly))})
	if err != nil {
		panic(err)
	}
	fmt.Println(string(data))
}
