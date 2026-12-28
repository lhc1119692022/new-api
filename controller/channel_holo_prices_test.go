package controller

import (
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"github.com/stretchr/testify/require"
)

func TestHoloScopedPricing(t *testing.T) {
	const image = `{"model_name":"muse-image-2","quota_type":1,"model_price":0.03,"billing_unit":"request","billing_units":{"HOLO":"request"},"enable_groups":["HOLO"]}`
	const video = `{"model_name":"muse-video-2.0","quota_type":1,"model_price":0.05,"billing_unit":"second","billing_units":{"HOLO":"second"},"enable_groups":["HOLO"]}`
	for _, tc := range []struct {
		input string
		unit  string
		value float64
	}{{image, "per_request", .03}, {video, "per_second", .05}} {
		p, ok := ParseHoloAccountQuote([]byte(tc.input), "HOLO")
		require.True(t, ok)
		require.Equal(t, "CNY", p.Currency)
		require.Equal(t, tc.unit, p.PricingMode)
		require.Equal(t, tc.value, p.UpstreamValue)
		var row upstreamPricingItem
		require.NoError(t, common.UnmarshalJsonStr(tc.input, &row))
		_, ok = row.price("HOLO", holoCatalog)
		require.False(t, ok)
		_, ok = row.price("HOLO-Align", holoAccountCatalog)
		require.False(t, ok)
		row.Currency = "USD"
		_, ok = row.price("HOLO", holoAccountCatalog)
		require.False(t, ok)
	}
	const omni = `{"model_name":"omni-1.2","quota_type":1,"model_price":0,"billing_unit":"second","price_unit":"second","billing_units":{"HOLO":"second"},"enable_groups":["HOLO"],"dimension_prices":{"HOLO":{"720p":0.2,"1080p":0.25,"4k":0.35}}}`
	p, ok := ParseHoloAccountQuote([]byte(omni), "HOLO")
	require.True(t, ok)
	require.Equal(t, operation_setting.VideoRates{"720p": {Price: .20}, "1080p": {Price: .25}, "4k": {Price: .35}}, p.VideoRates)
	for _, invalid := range []string{
		`{"model_name":"muse-video-2.0","quota_type":1,"billing_unit":"second","billing_units":{"HOLO":"request"},"model_price":0.1,"enable_groups":["HOLO"]}`,
		`{"model_name":"omni-1.2","quota_type":1,"billing_units":{"HOLO":"second"},"model_price":0.1,"enable_groups":["HOLO"],"dimension_prices":{"HOLO":{"720p-reference":0.1}}}`,
		`{"model_name":"doubao-seedream-5.5","quota_type":1,"billing_units":{"HOLO":"request"},"price_unit":"image","model_price":0.14,"enable_groups":["HOLO"],"dimension_prices":{"HOLO":{"1K":0.14,"2K":0.21}}}`,
	} {
		_, ok := ParseHoloAccountQuote([]byte(invalid), "HOLO")
		require.False(t, ok)
	}
}
