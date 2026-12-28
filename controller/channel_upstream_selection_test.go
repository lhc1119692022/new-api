package controller

import (
	"maps"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/pkg/jsplugin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestManXiaobaiCatalogPreflight(t *testing.T) {
	// Public catalogue shapes only. The test never fetches a live catalogue.
	catalog := upstreamPricingCatalog{source: "https://manxiaobai.top/api/pricing"}
	require.True(t, catalog.indexModelPrices([]byte(`[
		{"model_name":"kling-v4.5-preview","enable_groups":["视频分组"],"billing_mode":"tiered_expr","billing_expr":"tier(\"request\", 0.10)"},
		{"model_name":"seedance-2.6-flash-line-p","enable_groups":["即梦官渠速刷分组"],"billing_mode":"tiered_expr","billing_expr":"u(\"resolution\") == \"1080p\" ? tier(\"1080p\", u(\"seconds\") * 0.34) : u(\"resolution\") == \"480p\" ? tier(\"480p\", u(\"seconds\") * 0.06) : tier(\"720p\", u(\"seconds\") * 0.08)"},
		{"model_name":"muse-video-2.0-v","enable_groups":["muse图片视频专属分组"],"billing_mode":"tiered_expr","billing_expr":"tier(\"720p\", u(\"seconds\") * 0.01)","billing_plugin_variants":[{"billing_mode":"tiered_expr","billing_expr":"tier(\"720p\", u(\"seconds\") * 0.01)"}]},
		{"model_name":"kolors-4.0","enable_groups":["可灵生图专属组"],"supported_endpoint_types":["image-generation"],"quota_type":1,"model_price":0.03,"group_model_prices":{"可灵生图专属组":0.03},"group_quality_prices":{"可灵生图专属组":{"default":0.03}}},
		{"model_name":"muse-video-2.0-hd-v","enable_groups":["muse图片视频专属分组"],"billing_mode":"tiered_expr","billing_expr":"tier(\"1080p\", u(\"seconds\") * 0.015)"},
		{"model_name":"kling-v4.5-preview-line-b1080","enable_groups":["视频分组"],"billing_mode":"tiered_expr","billing_expr":"u(\"resolution\") == \"480p\" ? tier(\"480p\", 1.30) : tier(\"1080p\", 2.80)"},
		{"model_name":"magi-2-line-t","enable_groups":["视频分组"],"billing_mode":"tiered_expr","billing_expr":"tier(\"request\", 2.00)"},
		{"model_name":"happywan-line-b","enable_groups":["阿里视频特惠"],"billing_mode":"tiered_expr","billing_expr":"tier(\"request\", 2.00)"},
		{"model_name":"seedream-5.5","enable_groups":["Seedream 生图专属组"],"supported_endpoint_types":["image-generation"],"quota_type":1,"model_price":0.06,"group_model_prices":{"Seedream 生图专属组":0.06},"group_quality_prices":{"Seedream 生图专属组":{"default":0.06}}}
	]`)))
	approved := map[string]string{
		"kling-4.5-样片-16s-按条":   "kling-v4.5-preview",
		"seedance-2-6-flash-速享": "seedance-2.6-flash-line-p",
		"muse-video-2-720p":     "muse-video-2.0-v",
		"kolors-4-0":            "kolors-4.0",
		"muse-video-2-1080p":    "muse-video-2.0-hd-v",
		"kling-4.5-1080p-首帧":    "kling-v4.5-preview-line-b1080",
		"magi-2-1080p-按条":       "magi-2-line-t",
		"happywan-按条":           "happywan-line-b",
		"seedream-5-5":          "seedream-5.5",
	}
	req := fetchChannelUpstreamRatiosRequest{
		ModelMapping: maps.Clone(approved), selection: &upstreamPriceSelection{priorities: map[string]int{}},
	}
	req.ModelMapping["muse-video-2-720p"] = "intermediate"
	req.ModelMapping["intermediate"] = "muse-video-2.0-v"
	for i, names := range [][]string{
		{"kling-4.5-样片-16s-按条", "seedance-2-6-flash-速享", "muse-video-2-720p", "kolors-4-0"},
		{"muse-video-2-1080p", "kling-4.5-1080p-首帧", "magi-2-1080p-按条", "happywan-按条", "seedream-5-5"},
	} {
		for _, name := range names {
			req.selection.priorities[name] = i + 1
		}
		req.Models = append(req.Models, names...)
	}
	for _, tc := range []struct {
		priority int
		group    string
		want     []upstreamModelCandidate
	}{
		{1, "视频分组", []upstreamModelCandidate{{"kling-4.5-样片-16s-按条", true}}},
		{1, "即梦官渠速刷分组", []upstreamModelCandidate{{"seedance-2-6-flash-速享", true}}},
		{1, "muse图片视频专属分组", []upstreamModelCandidate{{"muse-video-2-720p", false}}},
		{1, "可灵生图专属组", []upstreamModelCandidate{{"kolors-4-0", false}}},
		{2, "muse图片视频专属分组", []upstreamModelCandidate{{"muse-video-2-1080p", false}}},
		{2, "视频分组", []upstreamModelCandidate{{"kling-4.5-1080p-首帧", true}, {"magi-2-1080p-按条", true}}},
		{2, "阿里视频特惠", []upstreamModelCandidate{{"happywan-按条", true}}},
		{2, "Seedream 生图专属组", []upstreamModelCandidate{{"seedream-5-5", false}}},
	} {
		req.selection.priority = tc.priority
		req.UpstreamGroupName = &tc.group
		got := catalog.preflightChannelModels(req, approved)
		assert.Equal(t, tc.want, got, "priority %d group %s", tc.priority, tc.group)
		out, err := common.Marshal(got)
		require.NoError(t, err)
		for _, id := range approved {
			assert.NotContains(t, string(out), id)
		}
	}
	assert.Equal(t, "intermediate", req.ModelMapping["muse-video-2-720p"])
}

func TestCatalogPurchaseExclusionsAreScoped(t *testing.T) {
	var catalog upstreamPricingCatalog
	require.True(t, catalog.indexModelPrices([]byte(`[
		{"model_name":"gpt-image-2.6-sunburst","enable_groups":["GPT生图福利分组","GPT 2.6 五档全参分组"],"quota_type":1,"model_price":0.025},
		{"model_name":"gpt-image-2.6-flare","enable_groups":["GPT生图福利分组"],"quota_type":1,"model_price":0.025},
		{"model_name":"gpt-image-2.6-sunburst-1k","enable_groups":["GPT生图福利分组"],"quota_type":1,"model_price":0.025},
		{"model_name":"gpt-image-2.6-flare-1k","enable_groups":["GPT生图福利分组"],"quota_type":1,"model_price":0.025},
		{"model_name":"sibling","enable_groups":["all"],"quota_type":1,"model_price":0.04}
	]`)))
	const welfare = "GPT生图福利分组"
	req := fetchChannelUpstreamRatiosRequest{
		Models:       []string{"public-image", "gpt-image-2.6-flare", "gpt-image-2.6-sunburst-1k", "gpt-image-2.6-flare-1k", "sibling", "restricted"},
		ModelMapping: map[string]string{"public-image": "hop", "hop": "gpt-image-2.6-sunburst", "restricted": "sibling"},
		selection: &upstreamPriceSelection{excluded: map[string][]string{
			"gpt-image-2.6-sunburst": {welfare}, "gpt-image-2.6-flare": {welfare},
			"gpt-image-2.6-sunburst-1k": {welfare}, "gpt-image-2.6-flare-1k": {welfare}, "restricted": nil,
		}},
	}
	for _, group := range []string{welfare, ""} {
		req.UpstreamGroupName = &group
		filtered := catalog.discoverChannelPrices(req)
		assert.Empty(t, filtered.UnsupportedModels)
		require.Len(t, filtered.UpstreamPrices, 1)
		assert.Contains(t, filtered.UpstreamPrices, "sibling")
	}
	req.UpstreamGroupName = common.GetPointer("GPT 2.6 五档全参分组")
	assert.Contains(t, catalog.discoverChannelPrices(req).UpstreamPrices, "public-image")
	req.selection = nil
	req.UpstreamGroupName = common.GetPointer(welfare)
	assert.Len(t, catalog.discoverChannelPrices(req).UpstreamPrices, 6)
}

func TestCatalogAliasPreflightNeverPins(t *testing.T) {
	mapping := map[string]string{"public": "hop", "hop": "raw"}
	approved := map[string]string{"public": "raw"}
	alias, ok := model.ResolveTaskModelAlias(nil, "public", mapping, approved)
	require.True(t, ok)
	assert.Equal(t, model.TaskAliasTarget{Alias: "public", PreflightUpstreamID: "raw"}, alias)
	out, err := common.Marshal(alias)
	require.NoError(t, err)
	assert.NotContains(t, string(out), "raw")
	g := jsplugin.NewRegistry().Generation()
	_, ok = model.ResolveTaskModelAlias(g, "public", mapping)
	assert.False(t, ok)
	_, ok = model.ResolveTaskModelAlias(g, "public", mapping, approved)
	assert.False(t, ok)
	_, ok = model.ResolveTaskModelAlias(nil, "public", mapping)
	assert.False(t, ok)
	for _, tc := range []struct{ mapping, approved map[string]string }{
		{mapping, nil},
		{mapping, map[string]string{"public": "RAW"}},
		{mapping, map[string]string{"public": "raw", "PUBLIC": "other"}},
		{mapping, map[string]string{"public": "raw", "other": "RAW"}},
		{mapping, map[string]string{"public": "raw", "RAW": "another"}},
		{map[string]string{"public": "public"}, map[string]string{"public": "public"}},
		{map[string]string{"public": "hop", "hop": "public"}, approved},
		{map[string]string{"public": "raw", "raw": "raw"}, approved},
		{map[string]string{"public": "hop", "hop": "raw", "HOP": "different"}, approved},
	} {
		target, found := model.ResolveTaskModelAlias(nil, "public", tc.mapping, tc.approved)
		assert.False(t, found)
		assert.Empty(t, target)
	}
}

func TestCatalogPreflightRequiresUniquePurchaseOffer(t *testing.T) {
	var catalog upstreamPricingCatalog
	require.True(t, catalog.indexModelPrices([]byte(`[
		{"model_name":"malformed","enable_groups":["selected"],"model_price":"unknown"},
		{"model_name":"hidden","enable_groups":["other"],"model_price":"unknown"},
		{"model_name":"duplicate","enable_groups":["selected"],"model_price":1},
		{"model_name":"duplicate","enable_groups":["all"],"model_price":2},
		{"model_name":"tiered","quota_type":1,"price_unit":"image","model_price":0.1,"group_model_prices":{"selected":0.1},"group_quality_prices":{"selected":{"default":0.1,"hd":0.2}}},
		{"model_name":"reserved","model_price":0.1},
		{"model_name":"other-id","model_price":0.1}
	]`)))
	approved := map[string]string{"draft": "malformed", "absent": "hidden", "ambiguous": "duplicate", "image": "tiered", "RESERVED": "other-id"}
	req := fetchChannelUpstreamRatiosRequest{Models: []string{"draft", "absent", "ambiguous", "image", "RESERVED"}, ModelMapping: approved}
	assert.Empty(t, catalog.preflightChannelModels(req, approved))
	req.UpstreamGroupName = common.GetPointer("selected")
	assert.Equal(t, []upstreamModelCandidate{{"draft", true}, {"image", true}}, catalog.preflightChannelModels(req, approved))
}
