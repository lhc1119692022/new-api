package controller

import (
	"bytes"
	"net/http"
	"net/http/httptest"
	"os"
	"strconv"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"github.com/QuantumNous/new-api/setting/ratio_setting"
	"github.com/QuantumNous/new-api/setting/system_setting"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestFetchChannelUpstreamRatios(t *testing.T) {
	gin.SetMode(gin.TestMode)
	fetchSetting := system_setting.GetFetchSetting()
	oldFetchSetting := *fetchSetting
	t.Cleanup(func() {
		*fetchSetting = oldFetchSetting
	})

	pricingServer := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/api/pricing" {
			w.WriteHeader(http.StatusNotFound)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{
			"success": true,
			"group_ratio": {"vip": 0.8, "default": 1, "claude": 1.25, "auto": 1, "invalid": -0.5},
			"usable_group": {"default": "Default", "vip": "VIP Tier", "claude": "Claude Route"}
		}`))
	}))
	defer pricingServer.Close()

	t.Run("blocks private loopback address by default SSRF policy", func(t *testing.T) {
		fetchSetting.EnableSSRFProtection = true
		fetchSetting.AllowPrivateIp = false
		rec := httptest.NewRecorder()
		ctx, _ := gin.CreateTestContext(rec)
		ctx.Request = httptest.NewRequest(
			http.MethodPost,
			"/api/channel/fetch_upstream_ratios",
			bytes.NewBufferString(`{"type":1,"base_url":"`+pricingServer.URL+`/v1"}`),
		)
		ctx.Request.Header.Set("Content-Type", "application/json")

		FetchChannelUpstreamRatios(ctx)
		assert.Equal(t, http.StatusForbidden, rec.Code, rec.Body.String())
	})

	t.Run("fetches and sorts upstream group ratios when base_url ends with /v1", func(t *testing.T) {
		fetchSetting.EnableSSRFProtection = false
		rec := httptest.NewRecorder()
		ctx, _ := gin.CreateTestContext(rec)
		ctx.Request = httptest.NewRequest(
			http.MethodPost,
			"/api/channel/fetch_upstream_ratios",
			bytes.NewBufferString(`{"type":1,"base_url":"`+pricingServer.URL+`/v1"}`),
		)
		ctx.Request.Header.Set("Content-Type", "application/json")

		FetchChannelUpstreamRatios(ctx)
		require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())

		var resp struct {
			Success bool                               `json:"success"`
			Data    fetchChannelUpstreamRatiosResponse `json:"data"`
		}
		require.NoError(t, common.Unmarshal(rec.Body.Bytes(), &resp))
		require.True(t, resp.Success)
		assert.True(t, resp.Data.Supported)
		assert.Equal(t, pricingServer.URL+"/api/pricing", resp.Data.Source)
		require.Len(t, resp.Data.Groups, 3)
		assert.Equal(t, UpstreamGroupRatioOption{Group: "default", Ratio: 1, Description: "Default"}, resp.Data.Groups[0])
		assert.Equal(t, UpstreamGroupRatioOption{Group: "claude", Ratio: 1.25, Description: "Claude Route"}, resp.Data.Groups[1])
		assert.Equal(t, UpstreamGroupRatioOption{Group: "vip", Ratio: 0.8, Description: "VIP Tier"}, resp.Data.Groups[2])
	})

	t.Run("returns supported=false cleanly for non-pricing upstream", func(t *testing.T) {
		fetchSetting.EnableSSRFProtection = false
		plainServer := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			w.WriteHeader(http.StatusNotFound)
		}))
		defer plainServer.Close()

		rec := httptest.NewRecorder()
		ctx, _ := gin.CreateTestContext(rec)
		ctx.Request = httptest.NewRequest(
			http.MethodPost,
			"/api/channel/fetch_upstream_ratios",
			bytes.NewBufferString(`{"type":1,"base_url":"`+plainServer.URL+`"}`),
		)
		ctx.Request.Header.Set("Content-Type", "application/json")

		FetchChannelUpstreamRatios(ctx)
		require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())

		var resp struct {
			Success bool                               `json:"success"`
			Data    fetchChannelUpstreamRatiosResponse `json:"data"`
		}
		require.NoError(t, common.Unmarshal(rec.Body.Bytes(), &resp))
		require.True(t, resp.Success)
		assert.False(t, resp.Data.Supported)
		assert.Empty(t, resp.Data.Groups)
	})
}

func TestUpstreamPricesWithStructuredGroupDescriptions(t *testing.T) {
	var payload upstreamPricingEnvelope
	require.NoError(t, common.Unmarshal([]byte(`{
		"usable_group":{"default":" Standard ","video":{"desc":" Video "},"other":{"desc":"No rate"}},
		"group_ratio":{"default":1,"video":0.8},
		"data":[{"model_name":"clip","quota_type":1,"model_price":0.18,"enable_groups":["video"]}]
	}`), &payload))
	assert.Equal(t, []UpstreamGroupRatioOption{
		{Group: "default", Ratio: 1, Description: "Standard"},
		{Group: "video", Ratio: 0.8, Description: "Video"},
	}, payload.groups())
	var catalog upstreamPricingCatalog
	require.True(t, catalog.indexModelPrices(payload.Data))
	group := "video"
	prices := catalog.discoverChannelPrices(fetchChannelUpstreamRatiosRequest{Models: []string{"clip"}, UpstreamGroupName: &group})
	assert.Equal(t, 0.18, prices.UpstreamPrices["clip"].UpstreamValue)
}

func TestMossBridgeAdaMappedPurchase(t *testing.T) {
	// The public catalog's ratio fields are placeholders, not the active tariff.
	const group = "【openai】Ada"
	var catalog upstreamPricingCatalog
	require.True(t, catalog.indexModelPrices([]byte(`[{
		"model_name":"GPT-Ada", "enable_groups":["【openai】Ada"],
		"quota_type":0, "model_ratio":37.5, "completion_ratio":1,
		"billing_mode":"tiered_expr", "billing_expr":"tier(\"base\", p * 5.4 + c * 20.3 + cr * 0.27 + cc * 9.5 + cc12h * 19)"
	}]`)))
	req := fetchChannelUpstreamRatiosRequest{
		Models: []string{"gpt-ada"}, ModelMapping: map[string]string{"gpt-ada": "GPT-Ada"},
		UpstreamGroupName: common.GetPointer(group), UpstreamGroupRatio: common.GetPointer(1.5),
	}
	prices := catalog.discoverChannelPrices(req).UpstreamPrices
	require.Contains(t, prices, "gpt-ada")
	price := prices["gpt-ada"]
	assert.Equal(t, "GPT-Ada", price.UpstreamModel)
	assert.Equal(t, operation_setting.ProfitPricingModeRatio, price.PricingMode)
	input := price.UpstreamValue * 2 * *req.UpstreamGroupRatio
	assert.InDelta(t, 8.10, input, 1e-9)
	for _, lane := range []struct {
		ratio *float64
		want  float64
	}{
		{price.CompletionRatio, 30.45}, {price.CacheRatio, .405},
		{price.CacheCreationRatio, 14.25}, {price.CacheLongRatio, 28.5},
	} {
		require.NotNil(t, lane.ratio)
		actual := input * *lane.ratio
		assert.InDelta(t, lane.want, actual, 1e-9)
	}
	req.UpstreamGroupName = common.GetPointer("【openai】Pro5x 免费fast")
	assert.Empty(t, catalog.discoverChannelPrices(req).UpstreamPrices)
}

func TestFetchChannelUpstreamPrices(t *testing.T) {
	gin.SetMode(gin.TestMode)
	fetch := system_setting.GetFetchSetting()
	previous, quota := *fetch, common.QuotaPerUnit
	t.Cleanup(func() { *fetch, common.QuotaPerUnit = previous, quota })
	fetch.EnableSSRFProtection = false
	common.QuotaPerUnit = 250000
	pricing := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		assert.Empty(t, r.Header.Get("Authorization"))
		assert.Empty(t, r.Header.Get("Cookie"))
		assert.Empty(t, r.URL.RawQuery)
		assert.Equal(t, "/gateway/api/pricing", r.URL.Path)
		_, _ = w.Write([]byte(`{
			"success":true,
			"group_ratio":{"default":1,"plus":0.4,"bad":null},
			"data":[
				{"model_name":"chat","quota_type":0,"model_ratio":1.5,"completion_ratio":3,"cache_ratio":0,"create_cache_ratio":1.25,"model_price":0},
				{"model_name":"flat","quota_type":1,"model_price":0.15,"model_ratio":0},
				{"model_name":"group","enable_groups":["default","plus"],"quota_type":1,"model_price":1,"group_billing_exprs":{"plus":"tier(\"request\",fixed(0.09))"}},
				{"model_name":"output","billing_mode":"tiered_expr","billing_expr":"tier(\"image\", fixed(0.23)) * image_count"},
				{"model_name":"tokens","billing_mode":"tiered_expr","billing_expr":"v1:tier(\"base\", p*2+c*8+cr*0.2+cc*2.5)"},
				{"model_name":"context","billing_mode":"tiered_expr","billing_expr":"len <= 272000 ? tier(\"0_272k\", p * 8 + cr * 0.4 + cc * 10 + cc12h * 20 + c * 40) : tier(\"272k_plus\", p * 16 + cr * 0.8 + cc * 20 + cc12h * 40 + c * 60)"},
				{"model_name":"media","billing_mode":"tiered_expr","billing_expr":"tier(\"4 汇率\", p * 20 + img * 32 + cr * 5 + img_o * 120 + img_cr * 8)"},
				{"model_name":"claude","billing_mode":"tiered_expr","billing_expr":"tier(\"base\",p*3+c*15+cc*3.75+cc1h*6)"},
				{"model_name":"legacy","model_ratio":1.5,"image_ratio":2},
				{"model_name":"zero","quota_type":1,"model_price":0},
				{"model_name":"hidden","quota_type":1,"model_price":2,"enable_groups":["default"]},
				{"model_name":"bad","quota_type":1,"model_price":-1},
				{"model_name":"malformed","quota_type":1,"model_price":"not-a-number"},
				{"model_name":"unknown","quota_type":1,"model_price":null},
				{"model_name":"stale","billing_mode":"tiered_expr","billing_expr":"len > 100 ? tier(\"long\",p*5) : tier(\"short\",p*2)","quota_type":1,"model_price":0},
				{"model_name":"unused","quota_type":1,"model_price":4}
			]
		}`))
	}))
	defer pricing.Close()
	url := pricing.URL + "/gateway/v1?private=ignored"
	mapping := `{"local":"alias","alias":"chat","cycle":"a","a":"cycle"}`
	settings := `{"upstream_group_name":"plus","upstream_group_ratio":0.4}`
	channel := &model.Channel{
		BaseURL: &url, Models: "local,flat,group,output,tokens,context,media,claude,legacy,zero,hidden,bad,malformed,unknown,stale,missing,cycle",
		Setting: &settings, ModelMapping: &mapping, Key: "unused",
	}
	req := fetchChannelUpstreamRatiosRequest{IncludeModelPrices: true}
	source, err := req.resolveSource(channel)
	require.NoError(t, err)
	catalog, err := source.fetch(t.Context(), true)
	require.NoError(t, err)
	list := catalog.discoverChannelPrices(req)
	prices, unsupported := list.UpstreamPrices, list.UnsupportedModels
	require.Len(t, prices, 10)
	assert.Equal(t, "chat", prices["local"].UpstreamModel)
	assert.Equal(t, "ratio", prices["local"].PricingMode)
	assert.Equal(t, 1.5, prices["local"].UpstreamValue)
	require.NotNil(t, prices["local"].CacheRatio)
	assert.Zero(t, *prices["local"].CacheRatio)
	assert.Equal(t, "per_request", prices["flat"].PricingMode)
	assert.Equal(t, 0.15, prices["flat"].UpstreamValue)
	assert.Equal(t, 0.09, prices["group"].UpstreamValue)
	assert.Equal(t, "per_output", prices["output"].PricingMode)
	assert.Equal(t, 0.23, prices["output"].UpstreamValue)
	assert.Equal(t, 1.0, prices["tokens"].UpstreamValue)
	require.NotNil(t, prices["tokens"].CompletionRatio)
	require.NotNil(t, prices["tokens"].CacheRatio)
	require.NotNil(t, prices["tokens"].CacheCreationRatio)
	assert.Equal(t, 4.0, *prices["tokens"].CompletionRatio)
	assert.Equal(t, 0.1, *prices["tokens"].CacheRatio)
	assert.Equal(t, 1.25, *prices["tokens"].CacheCreationRatio)
	short := prices["context"]
	assert.Equal(t, 272000, short.AboveTokens)
	assert.Equal(t, 4.0, short.UpstreamValue)
	require.NotNil(t, short.CacheLongRatio)
	assert.Equal(t, 2.5, *short.CacheLongRatio)
	long := short.LongContext
	require.NotNil(t, long)
	assert.Equal(t, "context", long.UpstreamModel)
	assert.Equal(t, 8.0, long.UpstreamValue)
	require.NotNil(t, long.CompletionRatio)
	assert.Equal(t, 3.75, *long.CompletionRatio)
	require.NotNil(t, long.CacheRatio)
	assert.Equal(t, 0.05, *long.CacheRatio)
	require.NotNil(t, long.CacheLongRatio)
	assert.Equal(t, 2.5, *long.CacheLongRatio)
	assert.Nil(t, long.LongContext)
	media := prices["media"]
	assert.Equal(t, 10.0, media.UpstreamValue)
	require.NotNil(t, media.ImageRatio)
	require.NotNil(t, media.ImageCacheRatio)
	require.NotNil(t, media.ImageOutputRatio)
	assert.Equal(t, 1.6, *media.ImageRatio)
	assert.Equal(t, 0.4, *media.ImageCacheRatio)
	assert.Equal(t, 6.0, *media.ImageOutputRatio)
	require.NotNil(t, prices["claude"].CacheHourRatio)
	assert.Equal(t, 2.0, *prices["claude"].CacheHourRatio)
	require.NotNil(t, prices["legacy"].ImageRatio)
	assert.Equal(t, 2.0, *prices["legacy"].ImageRatio)
	assert.Nil(t, prices["legacy"].CompletionRatio)
	assert.Nil(t, prices["legacy"].CacheLongRatio)
	assert.Nil(t, prices["legacy"].ImageOutputRatio)
	assert.Contains(t, prices, "zero")
	assert.Equal(t, []string{"bad", "cycle", "malformed", "stale", "unknown"}, unsupported)

	// Previewing a channel draft does not depend on an existing channel or key.
	rec := httptest.NewRecorder()
	ctx, _ := gin.CreateTestContext(rec)
	ctx.Request = httptest.NewRequest(http.MethodPost, "/api/channel/fetch_upstream_ratios", bytes.NewBufferString(
		`{"include_model_prices":true,"base_url":"`+url+`","model_mapping":{"alias":"chat"},"models":["alias","group","missing"]}`))
	FetchChannelUpstreamRatios(ctx)
	require.Equal(t, http.StatusOK, rec.Code)
	var resp struct {
		Data fetchChannelUpstreamRatiosResponse `json:"data"`
	}
	require.NoError(t, common.Unmarshal(rec.Body.Bytes(), &resp))
	assert.True(t, resp.Data.Supported)
	assert.Len(t, resp.Data.Groups, 2)
	assert.Equal(t, pricing.URL+"/gateway/api/pricing", resp.Data.Source)
	assert.Len(t, resp.Data.ModelPrices, 1)
	assert.Equal(t, 1.5, resp.Data.ModelPrices["alias"].UpstreamValue)
	assert.Equal(t, []string{"group"}, resp.Data.UnsupportedModels)
}

func TestFetchChannelUpstreamPricesGroupOverrides(t *testing.T) {
	var catalog upstreamPricingCatalog
	require.True(t, catalog.indexModelPrices(common.RawMessage(`[
		{"model_name":"mixed","billing_mode":"tiered_expr","billing_expr":"(tier(\"default\", fixed(0.08))) * image_count",
		 "billing_group_expr":{"官KEY渠道":"tier(\"standard\", p * 5 + cr * 1.25 + img * 8 + img_cr * 2 + c * 30)","WEB渠道":"(tier(\"default\", fixed(0.01))) * image_count"}},
		{"model_name":"conflict","quota_type":1,"model_price":0.08,
		 "billing_group_expr":{"WEB渠道":"tier(\"base\",fixed(1))"},"group_billing_exprs":{"WEB渠道":"tier(\"base\",fixed(2))"}}
	]`)))
	req := fetchChannelUpstreamRatiosRequest{Models: []string{"mixed", "conflict"}}
	list := catalog.discoverChannelPrices(req)
	assert.Empty(t, list.UpstreamPrices)
	assert.Equal(t, []string{"conflict", "mixed"}, list.UnsupportedModels)

	group := "WEB渠道"
	req.UpstreamGroupName = &group
	list = catalog.discoverChannelPrices(req)
	assert.Equal(t, []string{"conflict"}, list.UnsupportedModels)
	assert.Equal(t, "per_output", list.UpstreamPrices["mixed"].PricingMode)
	assert.Equal(t, 0.01, list.UpstreamPrices["mixed"].UpstreamValue)

	group = "官KEY渠道"
	price := catalog.discoverChannelPrices(req).UpstreamPrices["mixed"]
	assert.Equal(t, "ratio", price.PricingMode)
	assert.Equal(t, 2.5, price.UpstreamValue)
	require.NotNil(t, price.ImageCacheRatio)
	assert.Equal(t, 0.4, *price.ImageCacheRatio)

	group = "default"
	assert.Equal(t, 0.08, catalog.discoverChannelPrices(req).UpstreamPrices["mixed"].UpstreamValue)

	// A manually entered ratio may uniquely identify the token schedule, but
	// can never choose between independent per-output prices.
	group = ""
	catalog.groups = []UpstreamGroupRatioOption{{Group: "官KEY渠道", Ratio: 3.2}, {Group: "WEB渠道", Ratio: 1}}
	req.UpstreamGroupRatio = common.GetPointer(3.2)
	assert.Equal(t, price, catalog.discoverChannelPrices(req).UpstreamPrices["mixed"])
	req.UpstreamGroupRatio = common.GetPointer(1.0)
	assert.Contains(t, catalog.discoverChannelPrices(req).UnsupportedModels, "mixed")
}

func TestFetchChannelUpstreamPricesTaskUnitsAndVariants(t *testing.T) {
	var catalog upstreamPricingCatalog
	require.True(t, catalog.indexModelPrices(common.RawMessage(`[
		{"model_name":"image","billing_mode":"tiered_expr","billing_expr":"tier(\"image\", fixed(1)) * image_count",
		 "billing_plugin_variants":[{"plugin_key":"a","billing_mode":"tiered_expr","billing_expr":"tier(\"image\", u(\"image_count\") * 1)"},
		 {"plugin_key":"b","billing_mode":"tiered_expr","billing_expr":"tier(\"other\", fixed(1.0)) * image_count"}]},
		{"model_name":"task","supported_endpoint_types":["video-create"],"billing_mode":"tiered_expr","billing_expr":"tier(\"base\", (u(\"seconds\") * 0.26))"},
		{"model_name":"seconds","quota_type":2,"price_unit":"second","model_price":0.46,"currency":"USD","supported_endpoint_types":["openai-video"]},
		{"model_name":"legacy","quota_type":0,"model_ratio":37.5,"completion_ratio":2},
		{"model_name":"fixed","quota_type":1,"model_price":0.04,"model_ratio":37.5,"completion_ratio":1},
		{"model_name":"expr","billing_mode":"tiered_expr","billing_expr":"tier(\"base\",p*75+c*75)","model_ratio":37.5,"completion_ratio":1}
	]`)))
	group := ""
	list := catalog.discoverChannelPrices(fetchChannelUpstreamRatiosRequest{
		Models: []string{"image", "task", "seconds", "legacy", "fixed", "expr"}, UpstreamGroupName: &group,
	})
	assert.Empty(t, list.UnsupportedModels)
	prices := list.UpstreamPrices
	assert.Equal(t, "per_output", prices["image"].PricingMode)
	assert.Equal(t, 1.0, prices["image"].UpstreamValue)
	assert.Equal(t, "per_second", prices["task"].PricingMode)
	assert.Equal(t, 0.26, prices["task"].UpstreamValue)
	assert.Equal(t, "per_second", prices["seconds"].PricingMode)
	assert.Equal(t, 0.46, prices["seconds"].UpstreamValue)
	assert.Equal(t, 37.5, prices["legacy"].UpstreamValue)
	assert.Equal(t, 0.04, prices["fixed"].UpstreamValue)
	assert.Equal(t, 37.5, prices["expr"].UpstreamValue)
}

func TestUpstreamVideoQuotesFollowMappedUnits(t *testing.T) {
	var catalog upstreamPricingCatalog
	require.True(t, catalog.indexModelPrices(common.RawMessage(`[
		{"model_name":"draft","billing_mode":"tiered_expr","billing_expr":"tier(\"480p\", fixed(0.21)) * video_seconds"},
		{"model_name":"clip","billing_mode":"tiered_expr","billing_expr":"tier(\"base\", u(\"calls\") * 2.5)"},
		{"model_name":"mixed","billing_mode":"tiered_expr","billing_expr":"tier(\"base\", u(\"seconds\") * 0.5 + u(\"input_video_seconds\") * 0.25)"}
	]`)))
	list := catalog.discoverChannelPrices(fetchChannelUpstreamRatiosRequest{
		Models:       []string{"kling-4.5-样片-受限", "by-call", "mixed"},
		ModelMapping: map[string]string{"kling-4.5-样片-受限": "draft", "by-call": "clip"},
	})
	assert.Equal(t, operation_setting.UpstreamModelPrice{UpstreamModel: "draft", PricingMode: "per_second", UpstreamValue: 0.21}, list.UpstreamPrices["kling-4.5-样片-受限"])
	assert.Equal(t, operation_setting.UpstreamModelPrice{UpstreamModel: "clip", PricingMode: "per_request", UpstreamValue: 2.5}, list.UpstreamPrices["by-call"])
	assert.NotContains(t, list.UpstreamPrices, "mixed", "an input surcharge must not collapse into a flat output rate")
}

func TestVideoCatalogKeepsAllTiersAndCurrency(t *testing.T) {
	var catalog upstreamPricingCatalog
	catalog.source = "https://newapi.prompt-hubs.com/api/pricing"
	require.True(t, catalog.indexModelPrices(common.RawMessage(`[
		{"model_name":"可灵4.5-Preview-线路十一","billing_mode":"tiered","price":{"currency":"CNY","unit":"second","request":0.25376,"tiers":[{"label":"480p","unit":"second","request":0.25376},{"label":"1080p","unit":"second","request":0.68315}]}},
		{"model_name":"MiniMax-H3-LH","description":"参考图前 5 张免费，第 6-9 张每张 0.1 元","billing_mode":"tiered","price":{"currency":"CNY","unit":"second","request":0.015,"tiers":[{"label":"480p","unit":"second","request":0.015},{"label":"768","unit":"second","request":0.06}]}},
		{"model_name":"wan-3.0","quota_type":2,"price_unit":"second","model_price":0.235,"video_per_second_pricing":{"prices":{"480p":0.14,"720p":0.235},"input_prices":{"480p":0.1,"720p":0.2}}}
	]`)))
	req := fetchChannelUpstreamRatiosRequest{Models: []string{"kling-4.5-样片-受限", "kling-4.5-受限", "MiniMax-H3-量化版-受限", "wan-3.0"}, ModelMapping: map[string]string{
		"kling-4.5-样片-受限": "可灵4.5-Preview-线路十一", "kling-4.5-受限": "可灵4.5-Preview-线路十一", "MiniMax-H3-量化版-受限": "MiniMax-H3-LH",
	}}
	prices := catalog.discoverChannelPrices(req).UpstreamPrices
	assert.Equal(t, "CNY", prices["kling-4.5-受限"].Currency)
	assert.Equal(t, 0.25376, prices["kling-4.5-样片-受限"].UpstreamValue)
	assert.Equal(t, 0.68315, prices["kling-4.5-受限"].UpstreamValue)
	assert.Equal(t, 0.06, prices["MiniMax-H3-量化版-受限"].VideoRates["768p"].Price)
	assert.NotContains(t, prices, "wan-3.0")
	previous := operation_setting.USDExchangeRate
	t.Cleanup(func() { operation_setting.USDExchangeRate = previous })
	operation_setting.USDExchangeRate = 1
	catalog.source = "https://va.808relay.com/api/pricing"
	prices = catalog.discoverChannelPrices(req).UpstreamPrices
	assert.Equal(t, "CNY", prices["wan-3.0"].Currency)
	assert.Equal(t, 0.235, prices["wan-3.0"].VideoRates["720p"].Price)
	operation_setting.USDExchangeRate = 7.3
	prices = catalog.discoverChannelPrices(req).UpstreamPrices
	assert.Equal(t, "unconfirmed", prices["wan-3.0"].Currency)
	assert.Equal(t, 0.14, prices["wan-3.0"].VideoRates["480p"].Price)
	require.NotNil(t, prices["wan-3.0"].VideoRates["720p"].InputSecond)
	assert.Equal(t, 0.2, *prices["wan-3.0"].VideoRates["720p"].InputSecond)
}

func TestVideoQuotesSeparateSeedanceReferenceSecondsFromInclusiveTiers(t *testing.T) {
	catalog := upstreamPricingCatalog{source: videoCatalogKazang + "pricing"}
	require.True(t, catalog.indexModelPrices(common.RawMessage(`[
		{"model_name":"S-2.6-官转","price":{"unit":"second","currency":"CNY","tiers":[{"unit":"second","label":"720P","request":0.44278,"reference_request":0.64714},{"unit":"second","label":"1080P","request":1.61785,"reference_request":3.2357},{"unit":"second","label":"4K","request":2.5545,"reference_request":5.109}]}},
		{"model_name":"S-2.6-flash-官转","price":{"unit":"second","currency":"CNY","tiers":[{"unit":"second","label":"720P","request":0.10218,"reference_request":0.20436},{"unit":"second","label":"1080P","request":0.45981,"reference_request":0.90259}]}}
	]`)))
	for _, name := range []string{"S-2.6-官转", "S-2.6-flash-官转"} {
		rates := catalog.discoverChannelPrices(fetchChannelUpstreamRatiosRequest{Models: []string{name}}).UpstreamPrices[name].VideoRates
		require.NotEmpty(t, rates)
		assert.Nil(t, rates["720p"].WithReference)
		require.NotNil(t, rates["720p"].InputSecond)
		assert.Equal(t, rates["720p"].Price, *rates["720p"].InputSecond)
		assert.False(t, rates["720p"].ReferencePending)
		assert.NotNil(t, rates["1080p"].WithReference)
		assert.Nil(t, rates["1080p"].InputSecond)
		if name == "S-2.6-官转" {
			require.NotNil(t, rates["4k"].WithReference)
			assert.Equal(t, 5.109, *rates["4k"].WithReference)
			assert.Nil(t, rates["4k"].InputSecond)
		} else {
			assert.NotContains(t, rates, "4k")
		}
	}
}

func TestKazangFlash480pReferenceSchedule(t *testing.T) {
	const name = "S-2.6-flash-官转"
	const disclosure = "参考视频 480P/720P 按同秒价逐秒加收、1080P 带参考视频时按含参考价档计费"
	const low = `{"unit":"second","label":"480P","request":0.07205,"reference_request":0.1441}`
	const mid = `{"unit":"second","label":"720P","request":0.1572,"reference_request":0.3144}`
	const high = `{"unit":"second","label":"1080P","request":0.45981,"reference_request":0.90259}`
	for _, tc := range []struct {
		description, tiers string
		valid              bool
	}{
		{disclosure, low + "," + mid + "," + high, true},
		{"", low + "," + mid + "," + high, false},
		{disclosure, low + "," + high, false},
		{disclosure, low + "," + mid, false},
		{disclosure, low + "," + mid + "," + high + "," + low, false},
	} {
		catalog := upstreamPricingCatalog{source: videoCatalogKazang + "pricing"}
		require.True(t, catalog.indexModelPrices(common.RawMessage(`[{"model_name":"`+name+`","description":"`+tc.description+`","price":{"unit":"second","currency":"CNY","tiers":[`+tc.tiers+`]}}]`)))
		price, ok := catalog.discoverChannelPrices(fetchChannelUpstreamRatiosRequest{Models: []string{name}}).UpstreamPrices[name]
		require.Equal(t, tc.valid, ok)
		if !ok {
			continue
		}
		for tier, value := range map[string]float64{"480p": 0.07205, "720p": 0.1572} {
			rate := price.VideoRates[tier]
			require.NotNil(t, rate.InputSecond)
			assert.Equal(t, value, *rate.InputSecond)
			assert.Equal(t, value, rate.Price)
			assert.Nil(t, rate.WithReference)
		}
		require.NotNil(t, price.VideoRates["1080p"].WithReference)
		assert.Equal(t, 0.90259, *price.VideoRates["1080p"].WithReference)
		assert.Nil(t, price.VideoRates["1080p"].InputSecond)
	}
}

func TestVideoQuotes808SelectedGroupDeals(t *testing.T) {
	previous := operation_setting.USDExchangeRate
	t.Cleanup(func() { operation_setting.USDExchangeRate = previous })
	operation_setting.USDExchangeRate = 7.3
	catalog := upstreamPricingCatalog{source: "https://va.808relay.com/api/pricing"}
	require.True(t, catalog.indexModelPrices(common.RawMessage(`[
		{"model_name":"kivo-seedance-2.6-flash","enable_groups":["sd2.0"],"quota_type":2,"model_price":0.14,"price_unit":"second","video_per_second_pricing":{
			"prices":{"480p":0.06,"720p":0.14,"1080p":0.34},"input_prices":{"480p":0.06,"720p":0.14,"1080p":0.34},"reference_video_output_prices":{"480p":0.06,"720p":0.14,"1080p":0.34}}},
		{"model_name":"nono-seedance-2.6-特惠-720p-按次","enable_groups":["sd2.0"],"quota_type":1,"model_price":4.79,"supported_endpoint_types":["openai-video"]}
	]`)))
	req := fetchChannelUpstreamRatiosRequest{
		Models: []string{"seedance-2-6-flash-特惠", "seedance-2-6-720p-按条-特惠"}, UpstreamGroupName: common.GetPointer("sd2.0"),
		ModelMapping: map[string]string{"seedance-2-6-flash-特惠": "alias", "alias": "kivo-seedance-2.6-flash", "seedance-2-6-720p-按条-特惠": "nono-seedance-2.6-特惠-720p-按次"},
	}
	list := catalog.discoverChannelPrices(req)
	assert.Empty(t, list.UnsupportedModels)
	assert.Equal(t, operation_setting.UpstreamModelPrice{Currency: "CNY", UpstreamModel: "kivo-seedance-2.6-flash", PricingMode: "per_second", VideoRates: operation_setting.VideoRates{
		"480p": {Price: 0.06, InputSecond: common.GetPointer(0.06)}, "720p": {Price: 0.14, InputSecond: common.GetPointer(0.14)}, "1080p": {Price: 0.34, InputSecond: common.GetPointer(0.34)},
	}}, list.UpstreamPrices[req.Models[0]])
	assert.Equal(t, operation_setting.UpstreamModelPrice{Currency: "CNY", UpstreamModel: "nono-seedance-2.6-特惠-720p-按次", PricingMode: "per_request", UpstreamValue: 4.79}, list.UpstreamPrices[req.Models[1]])
	for _, group := range []string{"", "wrong"} {
		req.UpstreamGroupName, req.UpstreamGroupRatio = &group, common.GetPointer(1.0)
		assert.Empty(t, catalog.discoverChannelPrices(req).UpstreamPrices)
	}
}

func TestVideoQuotesYY2SelectedSource(t *testing.T) {
	for base, want := range map[string]string{
		"https://api.yy2img.ai/v1/": "https://api.yy2img.ai/v1/pricing",
		"https://yy2img.ai":         "https://yy2img.ai/api/pricing",
	} {
		req := fetchChannelUpstreamRatiosRequest{IncludeModelPrices: true, BaseURL: &base, Models: []string{"官网GW-低价-seedance-2.0-mini"}, UpstreamGroupName: common.GetPointer("【视频+图片】通用")}
		source, err := req.resolveSource(nil)
		require.NoError(t, err)
		assert.Equal(t, want, source.endpoint)
	}
}

func TestVideoQuotesYY2SelectedGroupDeals(t *testing.T) {
	catalog := upstreamPricingCatalog{source: "https://api.yy2img.ai/v1/pricing"}
	const body = `{"success":true,"currency":"USD","data":[
		{"model":"官网GW-低价-seedance-2.0-mini","type":"video","group":"视频模型","group_name":"【视频+图片】通用","pricing_status":"ready","additional_fees":[],"billing_type":"per_second","pricing":[{"field":"duration_seconds","price":0.044,"resolution":"480p","unit":"second"},{"field":"duration_seconds","price":0.0715,"resolution":"720p","unit":"second"}]},
		{"model":"官网GW-低价-seedance-2.5-flash","type":"video","group":"视频模型","group_name":"【视频+图片】通用","pricing_status":"ready","additional_fees":[],"billing_type":"per_second","pricing":[{"field":"duration_seconds","price":0.154,"resolution":"720p","unit":"second"},{"field":"duration_seconds","price":0.088,"resolution":"480p","unit":"second"}]},
		{"model":"SM-kling4.5-1080P满参-按条","type":"video","group":"视频模型","group_name":"【视频+图片】通用","pricing_status":"ready","additional_fees":[],"billing_type":"per_request","pricing":[{"field":"request_count","price":6.05,"unit":"request"}]},
		{"model":"Midjourney-全系列","type":"image","group":"视频模型","group_name":"【视频+图片】通用","pricing_status":"ready","additional_fees":[],"billing_type":"per_request","pricing":[{"field":"request_count","price":0.385,"unit":"request"}]}
	]}`
	require.True(t, catalog.indexYY2VideoPrices([]byte(body)))
	req := fetchChannelUpstreamRatiosRequest{
		Models: []string{"seedance-2-0-mini-特惠", "seedance-2-5-flash-特惠", "kling-4.5-1080p-按条", "MJ"}, UpstreamGroupName: common.GetPointer("【视频+图片】通用"),
		ModelMapping: map[string]string{
			"seedance-2-0-mini-特惠": "官网GW-低价-seedance-2.0-mini", "seedance-2-5-flash-特惠": "官网GW-低价-seedance-2.5-flash",
			"kling-4.5-1080p-按条": "SM-kling4.5-1080P满参-按条", "MJ": "Midjourney-全系列",
		},
	}
	list := catalog.discoverChannelPrices(req)
	assert.Empty(t, list.UnsupportedModels, "an unrelated MJ price must not be invalidated")
	assert.Equal(t, map[string]operation_setting.UpstreamModelPrice{
		"seedance-2-0-mini-特惠":  {UpstreamModel: "官网GW-低价-seedance-2.0-mini", Currency: "CNY", PricingMode: "per_second", VideoRates: operation_setting.VideoRates{"480p": {Price: 0.044}, "720p": {Price: 0.0715}}},
		"seedance-2-5-flash-特惠": {UpstreamModel: "官网GW-低价-seedance-2.5-flash", Currency: "CNY", PricingMode: "per_second", VideoRates: operation_setting.VideoRates{"480p": {Price: 0.088}, "720p": {Price: 0.154}}},
		"kling-4.5-1080p-按条":    {UpstreamModel: "SM-kling4.5-1080P满参-按条", Currency: "CNY", PricingMode: "per_request", UpstreamValue: 6.05},
	}, list.UpstreamPrices)
	for _, group := range []string{"", "视频模型", "wrong"} {
		other := req
		other.UpstreamGroupName, other.UpstreamGroupRatio = &group, common.GetPointer(1.0)
		assert.Empty(t, catalog.discoverChannelPrices(other).UpstreamPrices)
	}
	for from, to := range map[string]string{
		`"ready"`:              `"pending"`,
		`"视频模型"`:               `"wrong"`,
		`"additional_fees":[]`: `"additional_fees":[{"price":1}]`,
		`"480p"`:               `"720p"`,
		`"duration_seconds"`:   `"request_count"`,
		`"unit":"second"`:      `"unit":"request"`,
		`"per_second"`:         `"per_request"`,
	} {
		require.True(t, catalog.indexYY2VideoPrices([]byte(strings.Replace(body, from, to, 1))))
		list = catalog.discoverChannelPrices(req)
		assert.Equal(t, []string{req.Models[0]}, list.UnsupportedModels, from)
		assert.Len(t, list.UpstreamPrices, 2, from)
	}
	assert.False(t, catalog.indexYY2VideoPrices([]byte(strings.Replace(body, "USD", "EUR", 1))))
}

func TestVideoQuotes808RejectIncompleteDeals(t *testing.T) {
	catalog := upstreamPricingCatalog{source: "https://va.808relay.com/api/pricing"}
	req := fetchChannelUpstreamRatiosRequest{Models: []string{"kivo-seedance-2.6-flash", "nono-seedance-2.6-特惠-720p-按次"}, UpstreamGroupName: common.GetPointer("sd2.0")}
	for _, schedule := range []string{
		`{"prices":{"480p":1,"720p":2,"1080p":3},"reference_video_output_prices":{"480p":1,"720p":2,"1080p":3}}`,
		`{"prices":{"480p":1,"720p":2,"1080p":3},"input_prices":{"480p":1,"720p":2,"1080p":3}}`,
		`{"prices":{"480p":1,"720p":2},"input_prices":{"480p":1,"720p":2},"reference_video_output_prices":{"480p":1,"720p":2}}`,
		`{"prices":{"480p":1,"720p":2,"1080p":3},"input_prices":{"480p":1,"720p":2,"1080p":3},"reference_video_output_prices":{"480p":1,"720p":2,"1080p":4}}`,
	} {
		require.True(t, catalog.indexModelPrices(common.RawMessage(`[
			{"model_name":"kivo-seedance-2.6-flash","enable_groups":["sd2.0"],"quota_type":2,"model_price":0.14,"price_unit":"second","video_per_second_pricing":`+schedule+`},
			{"model_name":"nono-seedance-2.6-特惠-720p-按次","enable_groups":["sd2.0"],"quota_type":1,"model_price":4.79,"price_unit":"request","video_per_second_pricing":`+schedule+`}
		]`)))
		list := catalog.discoverChannelPrices(req)
		assert.Empty(t, list.UpstreamPrices)
		assert.ElementsMatch(t, req.Models, list.UnsupportedModels)
	}
}

func TestKivoQuotesUseSharedUploadPriceFromSameGroup(t *testing.T) {
	catalog := upstreamPricingCatalog{source: videoCatalog808 + "pricing"}
	require.True(t, catalog.indexModelPrices(common.RawMessage(`[
		{"model_name":"kivo-erase-subtitles","enable_groups":["sd2.0"],"quota_type":1,"model_price":0.01764,"description":"每开始 1 秒 ¥0.01764，另计传输 ¥3.33252/GB。"},
		{"model_name":"kivo-video-upscale","enable_groups":["sd2.0"],"quota_type":1,"model_price":0.02532,"description":"原片每秒 ¥0.02532 起，5 秒起计"},
		{"model_name":"kivo-video-edit","enable_groups":["sd2.0"],"quota_type":1,"model_price":0.17628,"description":"原片每秒 ¥0.17628 起。"},
		{"model_name":"kivo-video-extend","enable_groups":["sd2.0"],"quota_type":1,"model_price":0.12336,"description":"输入视频总时长加新增时长每秒 ¥0.12336 起"}
	]`)))
	for modelName, price := range map[string]float64{"erase-subtitles": 0.01764, "video-upscale": 0.02532, "video-edit": 0.17628, "video-extend": 0.12336} {
		req := fetchChannelUpstreamRatiosRequest{Models: []string{modelName}, ModelMapping: map[string]string{modelName: "kivo-" + modelName}, UpstreamGroupName: common.GetPointer("sd2.0")}
		result := catalog.discoverChannelPrices(req)
		quote := result.UpstreamPrices[modelName]
		require.Equal(t, "per_second", quote.PricingMode, modelName)
		require.Len(t, quote.VideoRates, 1)
		rate := quote.VideoRates["input"]
		assert.Equal(t, price, rate.Price)
		require.NotNil(t, rate.UploadGB)
		assert.Equal(t, 3.33252, *rate.UploadGB)
		req.UpstreamGroupName = common.GetPointer("another")
		assert.Empty(t, catalog.discoverChannelPrices(req).UpstreamPrices)
	}
}

func TestVideoQuotesRejectIncompleteSchedulesAndFlatFallbacks(t *testing.T) {
	catalog := upstreamPricingCatalog{source: "https://va.808relay.com/api/pricing"}
	require.True(t, catalog.indexModelPrices(common.RawMessage(`[
		{"model_name":"wan-3.0","price_unit":"second","quota_type":2,"model_price":0.235},
		{"model_name":"kivo-video-edit","price_unit":"request","quota_type":1,"model_price":0.45},
		{"model_name":"pixverse-v7","price_unit":"second","quota_type":2,"model_price":0.2152,"video_per_second_pricing":{"prices":{"480p":0.13,"720p":0.2152},"input_prices":{"720p":0.2152}}}
	]`)))
	result := catalog.discoverChannelPrices(fetchChannelUpstreamRatiosRequest{Models: []string{"wan-3.0", "kivo-video-edit", "pixverse-v7"}})
	assert.Empty(t, result.UpstreamPrices)
	assert.ElementsMatch(t, []string{"wan-3.0", "kivo-video-edit", "pixverse-v7"}, result.UnsupportedModels)
	catalog.source = "https://newapi.prompt-hubs.com/api/pricing"
	require.True(t, catalog.indexModelPrices(common.RawMessage(`[
		{"model_name":"MiniMax-H3-LH","price":{"unit":"second","currency":"CNY","tiers":[{"unit":"second","label":"768","request":0.06}]}},
		{"model_name":"S-2.6-官转","price":{"unit":"second","currency":"CNY","tiers":[{"unit":"second","label":"720p","request":0.44278,"reference_request":0.64714}]}}
	]`)))
	assert.Empty(t, catalog.discoverChannelPrices(fetchChannelUpstreamRatiosRequest{Models: []string{"MiniMax-H3-LH", "S-2.6-官转"}}).UpstreamPrices)
}

func TestFetchChannelUpstreamPricesRejectsAmbiguousCatalogs(t *testing.T) {
	for _, raw := range []string{
		`{"quota_type":0,"model_ratio":37.5,"completion_ratio":1}`,
		`{"quota_type":1,"model_price":1,"supported_endpoint_types":["video-create"]}`,
		`{"quota_type":1,"model_price":1,"supported_endpoint_types":["ark-video"]}`,
		`{"quota_type":1,"model_price":1,"supported_endpoint_types":["openai-video"]}`,
		`{"quota_type":1,"model_price":1,"price_unit":"minute"}`,
		`{"quota_type":2,"model_price":0.26}`,
		`{"quota_type":2,"price_unit":"second","model_price":1,"price_currency":"EUR"}`,
		`{"quota_type":1,"model_price":1,"currency":"CNY"}`,
		`{"quota_type":1,"model_price":1,"price":{"currency":"CNY","unit":"request","request":1.4}}`,
		`{"quota_type":1,"model_price":1,"group_prices":{"视频模型":{"currency":"CNY","unit":"request","request":1.4}}}`,
		`{"quota_type":1,"model_price":1,"resolution_prices":{"720p":0.1}}`,
		`{"quota_type":2,"price_unit":"second","model_price":1,"duration_prices":{"5":2}}`,
		`{"billing_mode":"tiered_expr","billing_expr":"tier(\"a\",fixed(1))","billing_plugin_variants":[{"billing_mode":"tiered_expr","billing_expr":"tier(\"b\",fixed(1))"},{"billing_mode":"tiered_expr","billing_expr":"tier(\"c\",fixed(2))"}]}`,
		`{"billing_mode":"tiered_expr","billing_expr":"tier(\"a\",fixed(1))","billing_plugin_variants":[{"billing_mode":"tiered_expr","billing_expr":"tier(\"b\",u(\"image_count\") * 1)"}]}`,
		`{"billing_mode":"tiered_expr","billing_expr":"tier(\"a\",p*2+c*4)","billing_plugin_variants":[{"billing_mode":"tiered_expr","billing_expr":"tier(\"b\",p*2+c*5)"}]}`,
		`{"quota_type":1,"model_price":1,"billing_plugin_variants":[{"billing_mode":"tiered_expr","billing_expr":""}]}`,
	} {
		var item upstreamPricingItem
		require.NoError(t, common.UnmarshalJsonStr(raw, &item))
		item.ModelName = "example"
		_, ok := item.price("")
		assert.False(t, ok, raw)
	}
}

func TestFetchChannelUpstreamPricesRejectsAmbiguousTiers(t *testing.T) {
	for _, expression := range []string{
		`len <= 0 ? tier("a",p*1) : tier("b",p*2)`,
		`len <= 1.5 ? tier("a",p*1) : tier("b",p*2)`,
		`p <= 100 ? tier("a",p*1) : tier("b",p*2)`,
		`len <= 100 ? tier("a",p*1) : tier("b",fixed(2))`,
		`len <= 100 ? tier("a",p*1) : len <= 200 ? tier("b",p*2) : tier("c",p*3)`,
		`len <= 100 ? tier("a",p*1) : tier("b",p*2+cr*0.2)`,
		`tier("base", p*1 + img*2 + img*3)`,
		`tier("base", p*1 + img*2) * (param("quality") == "high" ? 2 : 1)`,
		`tier("base", u("seconds") * 0.26) * image_count`,
		`tier("base", u("seconds") * 0.26 + u("image_count") * 1)`,
		`tier("base", u("seconds") * param("price"))`,
		`tier("base", u("credits") * 2)`,
		`tier("base", u("seconds", 1) * 0.26)`,
	} {
		item := upstreamPricingItem{ModelName: "example", BillingMode: "tiered_expr", BillingExpr: expression}
		_, ok := item.price("")
		assert.False(t, ok, expression)
	}
}

func TestFetchChannelUpstreamPricesFallback(t *testing.T) {
	fetch := system_setting.GetFetchSetting()
	previous := *fetch
	t.Cleanup(func() { *fetch = previous })
	fetch.EnableSSRFProtection = false
	var redirected atomic.Int32
	other := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		redirected.Add(1)
	}))
	defer other.Close()
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/api/pricing" {
			http.Redirect(w, r, other.URL, http.StatusFound)
			return
		}
		assert.Equal(t, "/api/ratio_config", r.URL.Path)
		_, _ = w.Write([]byte(`{"success":true,"data":{"model_ratio":{"chat":2,"custom":0},"model_price":{"fixed":0.08},"billing_mode":{"custom":"tiered_expr"},"billing_expr":{"custom":"tier(\"base\", p*2+c*4+ai*3)"}}}`))
	}))
	defer server.Close()
	req := fetchChannelUpstreamRatiosRequest{IncludeModelPrices: true}
	source, err := req.resolveSource(&model.Channel{BaseURL: &server.URL, Models: "chat,custom,fixed"})
	require.NoError(t, err)
	catalog, err := source.fetch(t.Context(), true)
	require.NoError(t, err)
	list := catalog.discoverChannelPrices(req)
	prices, unsupported := list.UpstreamPrices, list.UnsupportedModels
	assert.Zero(t, redirected.Load())
	assert.Equal(t, 2.0, prices["chat"].UpstreamValue)
	assert.Nil(t, prices["chat"].CompletionRatio)
	assert.Equal(t, 0.08, prices["fixed"].UpstreamValue)
	assert.Equal(t, []string{"custom"}, unsupported)

	fetch.EnableSSRFProtection = true
	fetch.AllowPrivateIp = false
	_, err = source.fetch(t.Context(), true)
	require.ErrorIs(t, err, errUpstreamPricingBlocked)
}

func TestFetchChannelUpstreamPricesModelPlaza(t *testing.T) {
	fetch := system_setting.GetFetchSetting()
	previous := *fetch
	t.Cleanup(func() { *fetch = previous })
	fetch.EnableSSRFProtection = false
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		assert.Empty(t, r.Header.Get("Authorization"))
		if r.URL.Path != "/api/v1/model-plaza" {
			http.NotFound(w, r)
			return
		}
		_, _ = w.Write([]byte(`{"code":0,"data":{"groups":[
			{"name":"other","rate_multiplier":0.12,"models":[
				{"name":"variable-fee","pricing":{"billing_mode":"per_request","per_request_price":0.16}},
				{"name":"gpt","pricing":{"billing_mode":"token","input_price":0.000003,"output_price":0.000010}}
			]},
			{"name":"pro","rate_multiplier":0.08,"models":[
				{"name":"gpt","long_context_basis":"whole_request","pricing":{"billing_mode":"token","intervals":[
					{"min_tokens":0,"max_tokens":272000,"input_price":0.00001,"output_price":0.00005,"cache_read_price":0.000001,"cache_write_price":0},
					{"min_tokens":272000,"max_tokens":null,"input_price":0.00002,"output_price":0.000075,"cache_read_price":0.000002}
				]}},
				{"name":"flat","pricing":{"billing_mode":"per_request","per_request_price":0.12}},
				{"name":"variable-fee","pricing":{"billing_mode":"per_request","per_request_price":0.08}},
				{"name":"pic","pricing":{"billing_mode":"image","per_request_price":0.03,"intervals":[{"tier_label":"1K","per_request_price":0.03},{"tier_label":"2K","per_request_price":0.03}]}},
				{"name":"video","pricing":{"billing_mode":"video","per_request_price":0.05,"intervals":[{"per_request_price":0.05},{"per_request_price":0.2}]}},
				{"name":"dupe","pricing":{"billing_mode":"token","input_price":0.000003,"output_price":0.000015}},
				{"name":"bad","pricing":{"billing_mode":"token","input_price":0.000006,"output_price":0.00001,"intervals":[{"min_tokens":0,"max_tokens":100},{"min_tokens":200}]}},
				{"name":"unavailable","pricing":null}
			]},
			{"name":"enterprise","rate_multiplier":0.08,"models":[
				{"name":"dupe","pricing":{"billing_mode":"token","input_price":0.000005,"output_price":0.000015}}
			]}
		]}}`))
	}))
	defer server.Close()
	req := fetchChannelUpstreamRatiosRequest{IncludeModelPrices: true}
	source, err := req.resolveSource(&model.Channel{
		BaseURL: &server.URL, Models: "local,flat,pic,video,dupe,bad,unavailable,missing,variable-fee",
		Setting: common.GetPointer(`{"upstream_group_ratio":0.08}`), ModelMapping: common.GetPointer(`{"local":"gpt"}`),
	})
	require.NoError(t, err)
	catalog, err := source.fetch(t.Context(), true)
	require.NoError(t, err)
	require.Len(t, catalog.groups, 3)
	list := catalog.discoverChannelPrices(req)
	require.Len(t, list.UpstreamPrices, 3)
	assert.Equal(t, []string{"bad", "dupe", "unavailable", "variable-fee", "video"}, list.UnsupportedModels)
	assert.Equal(t, "per_output", list.UpstreamPrices["pic"].PricingMode)
	assert.Equal(t, 0.12, list.UpstreamPrices["flat"].UpstreamValue)
	base := list.UpstreamPrices["local"]
	assert.Equal(t, "gpt", base.UpstreamModel)
	assert.InDelta(t, 5, base.UpstreamValue, 1e-9)
	assert.Equal(t, 272000, base.AboveTokens)
	require.NotNil(t, base.CacheCreationRatio)
	assert.Zero(t, *base.CacheCreationRatio)
	require.NotNil(t, base.CacheRatio)
	assert.InDelta(t, 0.1, *base.CacheRatio, 1e-9)
	require.NotNil(t, base.LongContext)
	assert.InDelta(t, 10, base.LongContext.UpstreamValue, 1e-9)
	assert.InDelta(t, 3.75, *base.LongContext.CompletionRatio, 1e-9)
	req.UpstreamGroupName = common.GetPointer("pro")
	assert.Equal(t, 1.5, catalog.discoverChannelPrices(req).UpstreamPrices["dupe"].UpstreamValue)
	assert.Equal(t, 0.08, catalog.discoverChannelPrices(req).UpstreamPrices["variable-fee"].UpstreamValue)
	req.UpstreamGroupName = common.GetPointer("other")
	assert.Equal(t, 1.5, catalog.discoverChannelPrices(req).UpstreamPrices["local"].UpstreamValue)
}

func TestChannelUpstreamRatioValidation(t *testing.T) {
	validZero := `{"upstream_group_ratio":0,"upstream_group_name":"free"}`
	require.NoError(t, (&model.Channel{Setting: &validZero}).ValidateSettings())

	validDecimal := `{"upstream_group_ratio":0.75,"upstream_group_name":"vip"}`
	require.NoError(t, (&model.Channel{Setting: &validDecimal}).ValidateSettings())

	invalidNeg := `{"upstream_group_ratio":-0.1}`
	require.Error(t, (&model.Channel{Setting: &invalidNeg}).ValidateSettings())

	invalidTooBig := `{"upstream_group_ratio":10001}`
	require.Error(t, (&model.Channel{Setting: &invalidTooBig}).ValidateSettings())
}

func TestProfitSyncPricesDatabaseMatrix(t *testing.T) {
	gin.SetMode(gin.TestMode)
	for _, dialect := range []struct{ kind, env string }{{"sqlite", ""}, {"mysql", "TEST_MYSQL_DSN"}, {"postgres", "TEST_POSTGRES_DSN"}} {
		t.Run(dialect.kind, func(t *testing.T) {
			if dialect.env != "" && os.Getenv(dialect.env) == "" {
				t.Skip("set " + dialect.env)
			}
			db := modelManagementDB(t, dialect.kind, os.Getenv(dialect.env))
			require.NoError(t, db.AutoMigrate(&model.SystemTask{}))
			fetch := system_setting.GetFetchSetting()
			original := *fetch
			before, err := operation_setting.GetProfitAnalyticsSettingSnapshot().ToOptionMap()
			require.NoError(t, err)
			groups, err := common.Marshal(ratio_setting.GetGroupRatioCopy())
			require.NoError(t, err)
			t.Cleanup(func() {
				*fetch = original
				require.NoError(t, model.UpdateOptionsBulk(before))
				require.NoError(t, ratio_setting.UpdateGroupRatioByJSONString(string(groups)))
			})
			fetch.EnableSSRFProtection = false
			require.NoError(t, ratio_setting.UpdateGroupRatioByJSONString(`{"default":1,"pro":1}`))
			var calls atomic.Int32
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				calls.Add(1)
				assert.Equal(t, "/api/pricing", r.URL.Path)
				assert.Empty(t, r.Header.Get("Authorization"))
				_, _ = w.Write([]byte(`{"success":true,"data":[
					{"model_name":"chat","quota_type":0,"model_ratio":0.8,"completion_ratio":4},
					{"model_name":"request","quota_type":1,"model_price":0.10,"group_billing_exprs":{"supplier":"tier(\"special\",fixed(0.05))"}},
					{"model_name":"dynamic","billing_mode":"tiered_expr","billing_expr":"tier(\"base\",p*4+c*12+ai*2)"}
				]}`))
			}))
			defer server.Close()
			url := server.URL + "/v1/"
			invalid := "bad-url"
			defaultSettings := `{"upstream_group_ratio":1}`
			supplierSettings := `{"upstream_group_name":"supplier","upstream_group_ratio":1}`
			mapping := `{"alias":"request"}`
			enabled := common.ChannelStatusEnabled
			channels := []model.Channel{
				{Id: 1, Name: "First", Status: enabled, BaseURL: &url, Key: "provider-secret", Group: "default,pro", Models: "chat,held,gap,dynamic", Setting: &defaultSettings},
				{Id: 2, Name: "Second", Status: enabled, BaseURL: &server.URL, Group: "pro", Models: "alias", ModelMapping: &mapping, Setting: &supplierSettings},
				{Id: 3, Name: "Official", Status: enabled, Type: 41, Models: "native", Setting: &defaultSettings},
				{Id: 4, Name: "Disabled", Status: common.ChannelStatusManuallyDisabled, BaseURL: &url, Models: "chat"},
				{Id: 5, Name: "Broken", Status: enabled, BaseURL: &invalid, Models: "unknown", Setting: &defaultSettings},
			}
			require.NoError(t, db.Create(&channels).Error)
			free := operation_setting.ProfitChannelCostConfig{PricingMode: "free"}
			cfg := operation_setting.ProfitAnalyticsSetting{
				ChannelCosts: map[string]operation_setting.ProfitChannelCostConfig{"3": free},
				RouteCosts: []operation_setting.ProfitRouteCost{
					{ChannelID: 1, ModelName: "held", ProfitChannelCostConfig: free},
					{ChannelID: 1, ModelName: "gap", UseGroup: "pro", ProfitChannelCostConfig: free},
				},
			}
			options, err := cfg.ToOptionMap()
			require.NoError(t, err)
			require.NoError(t, model.UpdateOptionsBulk(options))
			const path = "/api/option/profit_analytics/sync_prices"
			var resp struct {
				Success bool                  `json:"success"`
				Data    profitPriceSyncReport `json:"data"`
			}
			rec := modelManagementRequest(t, SyncProfitPrices, http.MethodPost, path, gin.H{}, &resp)
			require.Equal(t, http.StatusOK, rec.Code)
			require.True(t, resp.Success, rec.Body.String())
			assert.NotContains(t, rec.Body.String(), "provider-secret")
			assert.NotContains(t, rec.Body.String(), server.URL)
			assert.Equal(t, int32(1), calls.Load())
			require.Len(t, resp.Data.Channels, 4)
			assert.Equal(t, 2, resp.Data.SyncedChannels)
			assert.Equal(t, 2, resp.Data.SyncedModels)
			assert.Equal(t, 1, resp.Data.FailedChannels)
			assert.Equal(t, "synced", resp.Data.Channels[0].Status)
			assert.Empty(t, resp.Data.Channels[0].Missing)
			assert.Equal(t, "synced", resp.Data.Channels[1].Status)
			assert.Equal(t, "unsupported", resp.Data.Channels[2].Status)
			assert.Empty(t, resp.Data.Channels[2].Missing)
			assert.Equal(t, "failed", resp.Data.Channels[3].Status)
			require.NoError(t, channels[0].LoadProfitCost())
			assert.Len(t, channels[0].ProfitCost.Overrides, 2)
			assert.Equal(t, []string{"dynamic"}, channels[0].ProfitCost.UnsupportedModels)
			require.NoError(t, channels[1].LoadProfitCost())
			assert.Equal(t, 0.05, channels[1].ProfitCost.UpstreamPrices["alias"].UpstreamValue)

			rec = modelManagementRequest(t, SyncProfitPrices, http.MethodPost, path, gin.H{"channel_ids": []int{2, 4}}, &resp)
			require.Equal(t, http.StatusOK, rec.Code)
			require.Len(t, resp.Data.Channels, 1)
			assert.Equal(t, 2, resp.Data.Channels[0].ChannelID)
			for _, selection := range []gin.H{{"channel_ids": []int{}}, {"channel_ids": nil}, {"ids": []int{1}}} {
				rec = modelManagementRequest(t, SyncProfitPrices, http.MethodPost, path, selection, nil)
				assert.Equal(t, http.StatusBadRequest, rec.Code)
			}
			assert.Equal(t, int32(2), calls.Load())

			var preview struct {
				Data fetchChannelUpstreamRatiosResponse `json:"data"`
			}
			rec = modelManagementRequest(t, FetchChannelUpstreamRatios, http.MethodPost, "/api/channel/fetch_upstream_ratios", gin.H{"channel_id": 2, "include_model_prices": true}, &preview)
			require.Equal(t, http.StatusOK, rec.Code)
			assert.Equal(t, 0.05, preview.Data.ModelPrices["alias"].UpstreamValue)
		})
	}
}

func TestProfitAnalyticsAndSiteOverviewAutoChannelUpstreamRatio(t *testing.T) {
	gin.SetMode(gin.TestMode)
	setupAccessTokenAudit(t)
	previousOptionMap := common.OptionMap
	common.OptionMapRWMutex.Lock()
	if common.OptionMap == nil {
		common.OptionMap = make(map[string]string)
	}
	common.OptionMapRWMutex.Unlock()
	previousProfitCfg := operation_setting.GetProfitAnalyticsSettingSnapshot()
	previousGroupRatio := ratio_setting.GroupRatio2JSONString()
	previousDisplayType := operation_setting.GetQuotaDisplayType()
	previousExchangeRate := operation_setting.USDExchangeRate

	t.Cleanup(func() {
		if optionMap, err := previousProfitCfg.ToOptionMap(); err == nil && model.DB != nil {
			_ = model.UpdateOptionsBulk(optionMap)
		}
		_ = ratio_setting.UpdateGroupRatioByJSONString(previousGroupRatio)
		operation_setting.GetGeneralSetting().QuotaDisplayType = previousDisplayType
		operation_setting.USDExchangeRate = previousExchangeRate
		common.OptionMapRWMutex.Lock()
		common.OptionMap = previousOptionMap
		common.OptionMapRWMutex.Unlock()
	})

	require.NoError(t, model.DB.AutoMigrate(
		&model.Option{},
		&model.SystemTask{},
		&model.Channel{},
		&model.QuotaData{},
		&model.TopUp{},
		&model.SubscriptionPlan{},
		&model.SubscriptionOrder{},
		&model.UserSubscription{},
		&model.Redemption{},
		&model.Checkin{},
	))

	operation_setting.GetGeneralSetting().QuotaDisplayType = operation_setting.QuotaDisplayTypeUSD
	operation_setting.USDExchangeRate = 1
	require.NoError(t, ratio_setting.UpdateGroupRatioByJSONString(`{"default":1.5,"vip":1.2}`))

	chAutoSetting := `{"upstream_group_ratio":0.6,"upstream_group_name":"upstream_vip"}`
	chAuto := &model.Channel{
		Name:    "Auto Ratio Relay",
		Type:    1,
		Key:     "sk-auto",
		Group:   "default,vip",
		Models:  "gpt-4o",
		Status:  common.ChannelStatusEnabled,
		Setting: &chAutoSetting,
	}
	require.NoError(t, model.DB.Create(chAuto).Error)

	chOverrideSetting := `{"upstream_group_ratio":0.9}`
	chOverride := &model.Channel{
		Name:    "Overridden Relay",
		Type:    1,
		Key:     "sk-override",
		Group:   "default",
		Models:  "gpt-4o",
		Status:  common.ChannelStatusEnabled,
		Setting: &chOverrideSetting,
	}
	require.NoError(t, model.DB.Create(chOverride).Error)

	chLegacy := &model.Channel{
		Name:   "Legacy Relay",
		Type:   1,
		Key:    "sk-legacy",
		Group:  "default",
		Models: "gpt-4o",
		Status: common.ChannelStatusEnabled,
	}
	require.NoError(t, model.DB.Create(chLegacy).Error)

	overrideVal := 0.25
	cfg := operation_setting.ProfitAnalyticsSetting{
		ExcludeAdminUsers: false,
		DefaultCostRatio:  0.5,
		ChannelCosts: map[string]operation_setting.ProfitChannelCostConfig{
			strconv.Itoa(chOverride.Id): {
				CostRatio: &overrideVal,
			},
		},
	}
	optionMap, err := cfg.ToOptionMap()
	require.NoError(t, err)
	require.NoError(t, model.UpdateOptionsBulk(optionMap))

	now := time.Now().Truncate(time.Hour)
	bucket := now.Unix()
	// 1 USD = 500,000 quota
	// chAuto on default (platform 1.5, upstream 0.6 -> 40%): billed $15 -> cost $6
	// chAuto on vip (platform 1.2, upstream 0.6 -> 50%): billed $12 -> cost $6
	// chOverride (manual override 25% beats channel 0.9): billed $10 -> cost $2.5
	// chLegacy has $10 of usage pending a purchase price.
	// Total billed = $47, known upstream variable cost = $14.5
	require.NoError(t, model.DB.Create(&model.QuotaData{
		UserID: 1001, Username: "alice", ModelName: "gpt-4o", CreatedAt: bucket,
		Count: 1, Quota: 15 * 500_000, TokenUsed: 1000, ChannelID: chAuto.Id, UseGroup: "default",
	}).Error)
	require.NoError(t, model.DB.Create(&model.QuotaData{
		UserID: 1002, Username: "bob", ModelName: "gpt-4o", CreatedAt: bucket,
		Count: 1, Quota: 12 * 500_000, TokenUsed: 1000, ChannelID: chAuto.Id, UseGroup: "vip",
	}).Error)
	require.NoError(t, model.DB.Create(&model.QuotaData{
		UserID: 1003, Username: "carol", ModelName: "gpt-4o", CreatedAt: bucket,
		Count: 1, Quota: 10 * 500_000, TokenUsed: 1000, ChannelID: chOverride.Id, UseGroup: "default",
	}).Error)
	require.NoError(t, model.DB.Create(&model.QuotaData{
		UserID: 1004, Username: "dave", ModelName: "gpt-4o", CreatedAt: bucket,
		Count: 1, Quota: 10 * 500_000, TokenUsed: 1000, ChannelID: chLegacy.Id, UseGroup: "default",
	}).Error)

	report, err := model.GetProfitAnalytics(bucket-3600, bucket+3600, model.ProfitAnalyticsOptions{})
	require.NoError(t, err)
	assert.InDelta(t, 47.0, report.Summary.BilledLocal, 0.01)
	assert.InDelta(t, 14.5, report.Summary.UpstreamVariableCost, 0.01)

	byID := make(map[int]model.ProfitChannelBreakdown, len(report.Channels))
	for _, item := range report.Channels {
		byID[item.ChannelId] = item
	}

	autoRow := byID[chAuto.Id]
	assert.Equal(t, model.ProfitCostSourceChannel, autoRow.CostSource)
	assert.False(t, autoRow.CustomCostRatio)
	require.NotNil(t, autoRow.ChannelUpstreamRatio)
	assert.InDelta(t, 0.6, *autoRow.ChannelUpstreamRatio, 1e-6)
	assert.Equal(t, "upstream_vip", autoRow.ChannelUpstreamGroup)
	assert.InDelta(t, 12.0, autoRow.VariableCost, 0.01)
	assert.InDelta(t, 12.0/27.0, autoRow.CostRatio, 0.0001)

	overrideRow := byID[chOverride.Id]
	assert.Equal(t, model.ProfitCostSourceOverride, overrideRow.CostSource)
	assert.True(t, overrideRow.CustomCostRatio)
	assert.InDelta(t, 2.5, overrideRow.VariableCost, 0.01)

	legacyRow := byID[chLegacy.Id]
	assert.Equal(t, model.ProfitCostSourcePending, legacyRow.CostSource)
	assert.False(t, legacyRow.CustomCostRatio)
	assert.Zero(t, legacyRow.VariableCost)
	assert.InDelta(t, 10.0, legacyRow.PendingBilled, 0.01)
	assert.InDelta(t, 22.5, report.Summary.BilledGrossProfit, 0.01)
	assert.Equal(t, int64(1), report.Summary.PendingRequests)

	overview, err := model.GetSiteOverviewBase(model.SiteOverviewOptions{
		Range: "24h",
		Now:   now.Add(10 * time.Minute),
	})
	require.NoError(t, err)
	assert.InDelta(t, 14.5, overview.Finance.UpstreamVariableCost, 0.01)
}

func TestChannelUpstreamRatioDetectionAndAutoUpdate(t *testing.T) {
	setupUpstreamBalanceControllerTest(t)
	fetchSetting := system_setting.GetFetchSetting()
	oldFetchSetting := *fetchSetting
	t.Cleanup(func() {
		*fetchSetting = oldFetchSetting
	})
	fetchSetting.EnableSSRFProtection = false

	var pricingHits atomic.Int32
	vipRatio := `0.8`
	pricingServer := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/api/pricing" {
			pricingHits.Add(1)
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write([]byte(`{"success":true,"group_ratio":{"default":1,"vip":` + vipRatio + `}}`))
			return
		}
		http.NotFound(w, r)
	}))
	defer pricingServer.Close()

	plazaServer := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/api/v1/model-plaza" {
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write([]byte(`{"code":0,"data":{"groups":[{"name":"solo","rate_multiplier":0.65,"models":[]}]}}`))
			return
		}
		http.NotFound(w, r)
	}))
	defer plazaServer.Close()

	unsupportedServer := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		http.NotFound(w, r)
	}))
	defer unsupportedServer.Close()

	unreachableServer := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusInternalServerError)
	}))
	defer unreachableServer.Close()

	boundSetting := `{"upstream_group_name":"vip","upstream_group_ratio":0.5}`
	ratioCheckEnabled := `{"upstream_ratio_update_check_enabled":true}`
	chBound := &model.Channel{Name: "Bound VIP", Type: 1, Key: "sk-1", BaseURL: &pricingServer.URL, Group: "default", Models: "gpt-4o", Status: common.ChannelStatusEnabled, Setting: &boundSetting, OtherSettings: ratioCheckEnabled}
	ambiguousSetting := `{"upstream_group_ratio":1.23}`
	chUnmatched := &model.Channel{Name: "Unmatched", Type: 1, Key: "sk-2", BaseURL: &pricingServer.URL, Group: "default", Models: "gpt-4o", Status: common.ChannelStatusEnabled, Setting: &ambiguousSetting, OtherSettings: ratioCheckEnabled}
	chPlaza := &model.Channel{Name: "Plaza Solo", Type: 1, Key: "sk-3", BaseURL: &plazaServer.URL, Group: "default", Models: "gpt-4o", Status: common.ChannelStatusEnabled, OtherSettings: ratioCheckEnabled}
	chUnsupported := &model.Channel{Name: "Unsupported", Type: 1, Key: "sk-4", BaseURL: &unsupportedServer.URL, Group: "default", Models: "gpt-4o", Status: common.ChannelStatusEnabled, OtherSettings: ratioCheckEnabled}
	chUnreachable := &model.Channel{Name: "Unreachable", Type: 1, Key: "sk-5", BaseURL: &unreachableServer.URL, Group: "default", Models: "gpt-4o", Status: common.ChannelStatusEnabled, OtherSettings: ratioCheckEnabled}
	for _, ch := range []*model.Channel{chBound, chUnmatched, chPlaza, chUnsupported, chUnreachable} {
		require.NoError(t, model.DB.Create(ch).Error)
	}

	// Scheduled/batch check deduplicates requests to the same upstream origin and
	// treats undetectable upstreams as warnings, never failures.
	summary := runChannelUpstreamModelUpdateTaskOnce(t.Context(), true, true, nil)
	assert.Equal(t, int32(1), pricingHits.Load())
	assert.Equal(t, 5, summary.CheckedRatioChannels)
	assert.Equal(t, 2, summary.UpdatedRatioChannels)
	assert.Equal(t, 3, summary.UndetectableRatioChannels)
	assert.Zero(t, summary.FailedChannels)

	reloadedBound, err := model.GetChannelById(chBound.Id, false)
	require.NoError(t, err)
	require.NotNil(t, reloadedBound.GetSetting().UpstreamGroupRatio)
	assert.InDelta(t, 0.8, *reloadedBound.GetSetting().UpstreamGroupRatio, 1e-6)
	assert.Equal(t, dto.UpstreamRatioUpdateStatusUpdated, reloadedBound.GetOtherSettings().UpstreamRatioUpdateLastStatus)
	require.NotNil(t, reloadedBound.GetOtherSettings().UpstreamRatioUpdatePreviousRatio)
	assert.InDelta(t, 0.5, *reloadedBound.GetOtherSettings().UpstreamRatioUpdatePreviousRatio, 1e-6)

	reloadedPlaza, err := model.GetChannelById(chPlaza.Id, false)
	require.NoError(t, err)
	assert.Equal(t, "solo", reloadedPlaza.GetSetting().UpstreamGroupName)
	require.NotNil(t, reloadedPlaza.GetSetting().UpstreamGroupRatio)
	assert.InDelta(t, 0.65, *reloadedPlaza.GetSetting().UpstreamGroupRatio, 1e-6)

	for _, tc := range []struct {
		id     int
		status string
	}{
		{chUnmatched.Id, dto.UpstreamRatioUpdateStatusUnmatched},
		{chUnsupported.Id, dto.UpstreamRatioUpdateStatusUnsupported},
		{chUnreachable.Id, dto.UpstreamRatioUpdateStatusUnreachable},
	} {
		var resp struct {
			Success bool                             `json:"success"`
			Data    channelUpstreamRatioCheckOutcome `json:"data"`
		}
		rec := modelManagementRequest(t, DetectChannelUpstreamRatio, http.MethodPost, "/api/channel/upstream_ratio/detect", gin.H{"id": tc.id}, &resp)
		require.Equal(t, http.StatusOK, rec.Code)
		require.True(t, resp.Success)
		assert.Equal(t, tc.status, resp.Data.Status)
		assert.False(t, resp.Data.Updated)
	}
}

func TestMatchUpstreamGroupOptionModelOverlap(t *testing.T) {
	setupUpstreamBalanceControllerTest(t)
	fetchSetting := system_setting.GetFetchSetting()
	oldFetchSetting := *fetchSetting
	t.Cleanup(func() {
		*fetchSetting = oldFetchSetting
	})
	fetchSetting.EnableSSRFProtection = false

	pricingServer := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/api/pricing" {
			http.NotFound(w, r)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{
			"success": true,
			"group_ratio": {"gpt-fast": 0.055, "cn-pack": 0.055, "openai-cheap": 0.08},
			"data": [
				{"model_name": "gpt-5", "enable_groups": ["gpt-fast", "openai-cheap"]},
				{"model_name": "deepseek-r1", "enable_groups": ["cn-pack"]}
			]
		}`))
	}))
	defer pricingServer.Close()

	plazaServer := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/api/v1/model-plaza" {
			http.NotFound(w, r)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{
			"code": 0,
			"data": {
				"groups": [
					{"name": "gpt-promax", "rate_multiplier": 0.12, "models": [{"name": "gpt-5-pro"}]},
					{"name": "grok-ultra", "rate_multiplier": 0.12, "models": [{"name": "grok-4"}]}
				]
			}
		}`))
	}))
	defer plazaServer.Close()

	minimalServer := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/api/pricing" {
			http.NotFound(w, r)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"success": true, "group_ratio": {"default": 1, "vip": 0.7}}`))
	}))
	defer minimalServer.Close()

	r055 := `{"upstream_group_ratio":0.055}`
	r080 := `{"upstream_group_ratio":0.08}`
	r012 := `{"upstream_group_ratio":0.12}`
	r070 := `{"upstream_group_ratio":0.7}`
	mapping := `{"my-gpt":"gpt-5"}`
	ratioCheckEnabled := `{"upstream_ratio_update_check_enabled":true}`

	chGPT := &model.Channel{Name: "GPT Alias", Type: 1, Key: "sk-1", BaseURL: &pricingServer.URL, Group: "default", Models: "my-gpt", ModelMapping: &mapping, Status: common.ChannelStatusEnabled, Setting: &r055, OtherSettings: ratioCheckEnabled}
	chCN := &model.Channel{Name: "CN Pack", Type: 1, Key: "sk-2", BaseURL: &pricingServer.URL, Group: "default", Models: "deepseek-r1", Status: common.ChannelStatusEnabled, Setting: &r055, OtherSettings: ratioCheckEnabled}
	chCross := &model.Channel{Name: "DS Cross", Type: 1, Key: "sk-3", BaseURL: &pricingServer.URL, Group: "default", Models: "deepseek-r1", Status: common.ChannelStatusEnabled, Setting: &r080, OtherSettings: ratioCheckEnabled}
	chPlazaGPT := &model.Channel{Name: "Plaza GPT", Type: 1, Key: "sk-4", BaseURL: &plazaServer.URL, Group: "default", Models: "gpt-5-pro", Status: common.ChannelStatusEnabled, Setting: &r012, OtherSettings: ratioCheckEnabled}
	chPlazaGrok := &model.Channel{Name: "Plaza Grok", Type: 1, Key: "sk-5", BaseURL: &plazaServer.URL, Group: "default", Models: "grok-4", Status: common.ChannelStatusEnabled, Setting: &r012, OtherSettings: ratioCheckEnabled}
	chMinimal := &model.Channel{Name: "Minimal VIP", Type: 1, Key: "sk-6", BaseURL: &minimalServer.URL, Group: "default", Models: "anything", Status: common.ChannelStatusEnabled, Setting: &r070, OtherSettings: ratioCheckEnabled}

	for _, ch := range []*model.Channel{chGPT, chCN, chCross, chPlazaGPT, chPlazaGrok, chMinimal} {
		require.NoError(t, model.DB.Create(ch).Error)
	}

	summary := runChannelUpstreamModelUpdateTaskOnce(t.Context(), true, false, nil)
	assert.Equal(t, 6, summary.CheckedRatioChannels)
	assert.Zero(t, summary.UpdatedRatioChannels)
	assert.Equal(t, 1, summary.UndetectableRatioChannels)
	assert.Zero(t, summary.FailedChannels)

	assertBound := func(id int, wantGroup, wantStatus string) {
		t.Helper()
		ch, err := model.GetChannelById(id, false)
		require.NoError(t, err)
		assert.Equal(t, wantGroup, ch.GetSetting().UpstreamGroupName, ch.Name)
		assert.Equal(t, wantStatus, ch.GetOtherSettings().UpstreamRatioUpdateLastStatus, ch.Name)
	}
	assertBound(chGPT.Id, "gpt-fast", dto.UpstreamRatioUpdateStatusOK)
	assertBound(chCN.Id, "cn-pack", dto.UpstreamRatioUpdateStatusOK)
	assertBound(chCross.Id, "", dto.UpstreamRatioUpdateStatusUnmatched)
	assertBound(chPlazaGPT.Id, "gpt-promax", dto.UpstreamRatioUpdateStatusOK)
	assertBound(chPlazaGrok.Id, "grok-ultra", dto.UpstreamRatioUpdateStatusOK)
	assertBound(chMinimal.Id, "vip", dto.UpstreamRatioUpdateStatusOK)
}
