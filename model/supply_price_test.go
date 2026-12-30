package model

import (
	"math"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/dto"
	"github.com/QuantumNous/new-api/setting/billing_setting"
	"github.com/QuantumNous/new-api/setting/config"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestSellingPriceRounding(t *testing.T) {
	for _, tc := range []struct {
		price float64
		dp    int
		want  float64
	}{
		{0, 3, 0}, {0.075, 3, 0.075}, {0.059, 3, 0.06}, {0.089, 3, 0.09}, {0.079, 3, 0.08},
		{0.095, 3, 0.095}, {0.165, 3, 0.165}, {0.219, 3, 0.22}, {0.429, 3, 0.43},
		{0.00901, 3, 0.01}, {0.0700001, 3, 0.075}, {0.805, 2, 0.85}, {12, 0, 15},
	} {
		assert.Equal(t, tc.want, common.RoundUpSellingPrice(tc.price, tc.dp))
	}
	for _, input := range []float64{-1, math.NaN(), math.Inf(1)} {
		assert.True(t, math.IsNaN(common.RoundUpSellingPrice(input, 3)))
	}
	assert.True(t, math.IsNaN(common.RoundUpSellingPrice(1, -1)))
}

func TestPartialTransferPurchaseDoesNotChangeDeliveredQuantity(t *testing.T) {
	rates := operation_setting.ImageRates{"1k": 0.0845, "reference": 0.0325}
	for _, tt := range []struct {
		usage string
		want  float64
		ok    bool
	}{
		{`{"matched_tier":"1k","image_count":1,"reference_image_count":1,"admin_info":{"image_purchase_count":2}}`, 0.2015, true},
		{`{"matched_tier":"1k","image_count":1,"reference_image_count":0,"admin_info":{"image_purchase_count":2}}`, 0.169, true},
		{`{"matched_tier":"1k","image_count":1,"reference_image_count":1,"image_purchase_count":2}`, 0.117, true},
		{`{"matched_tier":"1k","image_count":1,"reference_image_count":1,"admin_info":{"image_purchase_count":0}}`, 0, false},
		{`{"matched_tier":"1k","image_count":1,"reference_image_count":1,"admin_info":{"image_purchase_count":999}}`, 0, false},
	} {
		amount, _, ok := mediaPurchaseCost(rates, nil, tt.usage)
		assert.Equal(t, tt.ok, ok)
		assert.InDelta(t, tt.want, amount, 1e-9)
	}
}

func TestSupplyImageReferenceCost(t *testing.T) {
	previous := config.GlobalConfig.ExportAllConfigs()
	t.Cleanup(func() { require.NoError(t, config.GlobalConfig.LoadFromDB(previous)) })
	require.NoError(t, config.GlobalConfig.LoadFromDB(map[string]string{"general_setting.quota_display_type": "CNY", "profit_analytics_setting.route_costs": `[{"channel_id":238,"use_group":"image","model_name":"test","pricing_mode":"per_output","image_rates":{"1k":0.195,"2k":0.39,"reference_after_first":0.013}}]`}))
	ch := &Channel{Id: 238, Status: 1, Models: "test", Group: "image"}
	for _, tc := range []struct {
		raw   string
		price float64
		ok    bool
	}{
		{`{"image_count":3,"reference_image_count":4,"matched_tier":"1k"}`, 0.624, true},
		{`{"image_count":1,"reference_image_count":1,"matched_tier":"2k"}`, 0.39, true},
		{`{"image_count":3,"matched_tier":"1k"}`, 0, false},
		{`{"image_count":3,"reference_image_count":-1,"matched_tier":"1k"}`, 0, false},
		{`{"task_failed":true}`, 0, true},
	} {
		e := UpstreamCostEvent{UseGroup: "image", ChannelID: 238, ModelName: "test", OtherJSON: tc.raw}
		amount, ok := CalculateChannelUpstreamCostCNY(ch, e)
		assert.Equal(t, tc.ok, ok)
		assert.InDelta(t, tc.price, amount, 1e-10)
		e.IsRefund = true
		amount, ok = CalculateChannelUpstreamCostCNY(ch, e)
		assert.Equal(t, tc.ok, ok)
		assert.InDelta(t, -tc.price, amount, 1e-10)
	}
}

func TestSupplyCostSelectionAndFloor(t *testing.T) {
	previous := config.GlobalConfig.ExportAllConfigs()
	t.Cleanup(func() { require.NoError(t, config.GlobalConfig.LoadFromDB(previous)) })
	require.NoError(t, config.GlobalConfig.LoadFromDB(map[string]string{
		"general_setting.quota_display_type": "CNY",
		"profit_analytics_setting.route_costs": `[
			{"channel_id":11,"use_group":"image","model_name":"sample","pricing_mode":"per_request","upstream_value":0.07},
			{"channel_id":12,"use_group":"image","model_name":"sample","pricing_mode":"per_output","upstream_value":0.06},
			{"channel_id":13,"use_group":"image","model_name":"sample","pricing_mode":"per_output","image_rates":{"1k":0.06,"2k":0.15}}]`,
	}))
	event := UpstreamCostEvent{UseGroup: "image", ModelName: "sample", OtherJSON: `{"image_count":1,"matched_tier":"1k"}`}
	s := &ChannelCostSelection{Event: event}
	for _, id := range []int{11, 12, 13} {
		ch := &Channel{Id: id, Status: 1, Models: "sample", Group: "image", Priority: common.GetPointer(int64(id))}
		ok, _ := ChannelSatisfiesFilters(ch, "sample", nil, s)
		require.True(t, ok)
	}
	require.NotNil(t, s.Best)
	assert.Equal(t, 13, s.Best.Id)
	assert.False(t, s.Unpriced)
	assert.Equal(t, 0.06, s.CostCNY)
	event.ChannelID = 13
	event.OtherJSON = `{"image_count":1,"matched_tier":"2k"}`
	cost, known := CalculateChannelUpstreamCostCNY(s.Best, event)
	require.True(t, known)
	assert.Equal(t, 0.15, cost)
	floor, known := CalculateChannelUpstreamCostCNY(s.Best, event, SellingCostBasis{NetFraction: 0.95, ExtraCNY: 0.002})
	require.True(t, known)
	assert.InDelta(t, 0.16, floor, 1e-12)
	for _, bad := range []SellingCostBasis{{}, {NetFraction: -1}, {NetFraction: 1.1}, {NetFraction: math.NaN()}, {NetFraction: 1, ExtraCNY: -1}} {
		_, known = CalculateChannelUpstreamCostCNY(s.Best, event, bad)
		assert.False(t, known)
	}
	event.IsRefund = true
	_, known = CalculateChannelUpstreamCostCNY(s.Best, event, SellingCostBasis{NetFraction: 1})
	assert.False(t, known)
	refund, known := CalculateChannelUpstreamCostCNY(s.Best, event)
	require.True(t, known)
	assert.Equal(t, -cost, refund)
	filtered := &ChannelCostSelection{Event: s.Event}
	ok, _ := ChannelSatisfiesFilters(s.Best, "sample", []dto.ChannelFilter{{Kind: dto.FilterExcludeChannelIDs, ExcludeChannelIDs: []int{13}}}, filtered)
	assert.False(t, ok)
	ok, _ = ChannelSatisfiesFilters(s.Best, "other", nil, filtered)
	assert.False(t, ok)
	assert.Nil(t, filtered.Best)
	filtered.Event.OtherJSON = `{"image_count":1}`
	ok, _ = ChannelSatisfiesFilters(s.Best, "sample", nil, filtered)
	require.True(t, ok)
	assert.True(t, filtered.Unpriced)
	assert.Nil(t, filtered.Best)
}

func TestSupplyPriceAndRouteDatabase(t *testing.T) {
	useScheduledChannelDatabase(t)
	require.NoError(t, DB.AutoMigrate(&Option{}, &Model{}, &Vendor{}))
	beforeOptions := common.OptionMap
	beforeConfig := config.GlobalConfig.ExportAllConfigs()
	t.Cleanup(func() {
		common.OptionMap = beforeOptions
		require.NoError(t, config.GlobalConfig.LoadFromDB(beforeConfig))
		require.NoError(t, DB.Migrator().DropTable(&Option{}, &Model{}, &Vendor{}))
	})
	common.OptionMap = nil
	c := Channel{Id: 138, Name: "fixture", Group: "value,direct", Models: "sample,keep", Status: 1, Key: "mock"}
	require.NoError(t, DB.Create(&c).Error)
	require.NoError(t, c.UpdateAbilities(DB))
	require.NoError(t, DB.Where(&Ability{ChannelId: 138, Model: "sample", Group: "direct"}).Delete(&Ability{}).Error)
	for range 2 {
		InitChannelCache()
		assert.Empty(t, GetChannelPeerIDs("direct", "sample"))
		assert.Equal(t, []int{138}, GetChannelPeerIDs("value", "sample"))
		assert.Equal(t, []int{138}, GetChannelPeerIDs("direct", "keep"))
	}
	const base = `tier("request", fixed(0.08))`
	const next = `tier("request", fixed(0.075))`
	for _, name := range []string{"sample", "keep"} {
		v := PricingValues{"billing_setting.billing_mode": "tiered_expr", "billing_setting.billing_expr": base,
			billing_setting.GroupBillingExprOption: map[string]any{"value": base, "direct": base}}
		require.NoError(t, UpdateModelPricing([]ModelPricingChange{{ModelName: name, ExpectedVersion: ModelPricingVersion(PricingValues{}), Pricing: v}}))
	}
	snap, err := GetModelPricingSnapshot([]string{"sample", "keep"})
	require.NoError(t, err)
	patch := GroupExpressionPatch{Base: next, Groups: map[string]string{"value": next}}
	require.ErrorIs(t, snap.UpdateGroupExpressions(map[string]GroupExpressionPatch{"unknown": patch}), ErrModelPricingConflict)
	require.NoError(t, snap.UpdateGroupExpressions(map[string]GroupExpressionPatch{"sample": patch}))
	require.ErrorIs(t, snap.UpdateGroupExpressions(map[string]GroupExpressionPatch{"keep": patch, "sample": patch}), ErrModelPricingConflict)
	fresh, err := GetModelPricingSnapshot([]string{"sample", "keep"})
	require.NoError(t, err)
	for _, entry := range fresh.Entries {
		want := base
		if entry.ModelName == "sample" {
			want = next
		}
		assert.Equal(t, want, entry.Configured["billing_setting.billing_expr"])
		assert.Equal(t, map[string]any{"value": want, "direct": base}, entry.Configured[billing_setting.GroupBillingExprOption])
	}
}
