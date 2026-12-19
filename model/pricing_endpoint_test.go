package model

import (
	"fmt"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func resetPricingEndpointTestTables(t *testing.T) {
	t.Helper()
	originalMemoryCacheEnabled := common.MemoryCacheEnabled
	common.MemoryCacheEnabled = true
	require.NoError(t, DB.AutoMigrate(&Channel{}, &Ability{}, &Model{}, &Vendor{}))
	for _, table := range []string{"abilities", "channels", "models", "vendors"} {
		require.NoError(t, DB.Exec("DELETE FROM "+table).Error)
	}
	InitChannelCache()
	InvalidatePricingCache()
	t.Cleanup(func() {
		for _, table := range []string{"abilities", "channels", "models", "vendors"} {
			require.NoError(t, DB.Exec("DELETE FROM "+table).Error)
		}
		InitChannelCache()
		InvalidatePricingCache()
		common.MemoryCacheEnabled = originalMemoryCacheEnabled
	})
}

func insertPricingEndpointChannel(t *testing.T, channelID int, channelType int, settings dto.ChannelOtherSettings) {
	t.Helper()
	channel := &Channel{
		Id:     channelID,
		Type:   channelType,
		Key:    fmt.Sprintf("key-%d", channelID),
		Status: common.ChannelStatusEnabled,
		Name:   fmt.Sprintf("channel-%d", channelID),
	}
	if settings.AdvancedCustom != nil {
		channel.SetOtherSettings(settings)
	}
	require.NoError(t, DB.Create(channel).Error)
}

func insertPricingEndpointAbility(t *testing.T, channelID int, modelName string) {
	t.Helper()
	require.NoError(t, DB.Create(&Ability{
		Group:     "default",
		Model:     modelName,
		ChannelId: channelID,
		Enabled:   true,
	}).Error)
}

func pricingEndpointAdvancedCustomConfig(routes ...dto.AdvancedCustomRoute) dto.ChannelOtherSettings {
	return dto.ChannelOtherSettings{
		AdvancedCustom: &dto.AdvancedCustomConfig{
			Routes: routes,
		},
	}
}

func pricingEndpointTypesByModel(t *testing.T) map[string][]constant.EndpointType {
	t.Helper()
	InitChannelCache()
	return pricingEndpointTypesFromPricing(GetPricing())
}

func pricingEndpointTypesFromPricing(pricings []Pricing) map[string][]constant.EndpointType {
	byModel := make(map[string][]constant.EndpointType)
	for _, pricing := range pricings {
		byModel[pricing.ModelName] = pricing.SupportedEndpointTypes
	}
	return byModel
}

func TestPricingAdvancedCustomUsesConfiguredEndpointTypes(t *testing.T) {
	resetPricingEndpointTestTables(t)

	insertPricingEndpointChannel(t, 101, constant.ChannelTypeAdvancedCustom, pricingEndpointAdvancedCustomConfig(
		dto.AdvancedCustomRoute{
			IncomingPath: "/v1/chat/completions",
			UpstreamPath: "/v1/chat/completions",
		},
		dto.AdvancedCustomRoute{
			IncomingPath: "/v1/responses",
			UpstreamPath: "/v1beta/models/{model}:generateContent",
			Converter:    "openai_responses_to_gemini_generate_content",
			Models:       []string{"re:^gemini-"},
		},
	))
	insertPricingEndpointAbility(t, 101, "gemini-2.5-flash")
	insertPricingEndpointAbility(t, 101, "gpt-4o")

	byModel := pricingEndpointTypesByModel(t)

	assert.Equal(t, []constant.EndpointType{
		constant.EndpointTypeOpenAI,
		constant.EndpointTypeOpenAIResponse,
	}, byModel["gemini-2.5-flash"])
	assert.Equal(t, []constant.EndpointType{
		constant.EndpointTypeOpenAI,
	}, byModel["gpt-4o"])
}

func TestPricingModelMetadataEndpointsMergeWithAdvancedCustomInference(t *testing.T) {
	resetPricingEndpointTestTables(t)

	insertPricingEndpointChannel(t, 103, constant.ChannelTypeAdvancedCustom, pricingEndpointAdvancedCustomConfig(
		dto.AdvancedCustomRoute{
			IncomingPath: "/v1/responses",
			UpstreamPath: "/v1beta/models/{model}:generateContent",
			Converter:    "openai_responses_to_gemini_generate_content",
			Models:       []string{"re:^gemini-"},
		},
	))
	insertPricingEndpointAbility(t, 103, "gemini-2.5-flash")
	require.NoError(t, DB.Create(&Model{
		ModelName: "gemini-2.5-flash",
		Endpoints: `{
			"openai": "/v1/chat/completions"
		}`,
		Status:   1,
		NameRule: NameRuleExact,
	}).Error)

	byModel := pricingEndpointTypesByModel(t)

	assert.Equal(t, []constant.EndpointType{
		constant.EndpointTypeOpenAIResponse,
		constant.EndpointTypeOpenAI,
	}, byModel["gemini-2.5-flash"])
}

func TestPricingModelMetadataEndpointsCanProvideEndpointWithoutChannelInference(t *testing.T) {
	resetPricingEndpointTestTables(t)

	insertPricingEndpointChannel(t, 104, constant.ChannelTypeAdvancedCustom, pricingEndpointAdvancedCustomConfig(
		dto.AdvancedCustomRoute{
			IncomingPath: "/v1/responses",
			UpstreamPath: "/v1beta/models/{model}:generateContent",
			Converter:    "openai_responses_to_gemini_generate_content",
			Models:       []string{"re:^gemini-"},
		},
	))
	insertPricingEndpointAbility(t, 104, "metadata-only-model")
	require.NoError(t, DB.Create(&Model{
		ModelName: "metadata-only-model",
		Endpoints: `{
			"openai": "/v1/chat/completions"
		}`,
		Status:   1,
		NameRule: NameRuleExact,
	}).Error)

	byModel := pricingEndpointTypesByModel(t)

	assert.Equal(t, []constant.EndpointType{constant.EndpointTypeOpenAI}, byModel["metadata-only-model"])
}

func TestPricingAdvancedCustomMissingConfigFallsBackToChannelType(t *testing.T) {
	resetPricingEndpointTestTables(t)

	insertPricingEndpointChannel(t, 102, constant.ChannelTypeAdvancedCustom, dto.ChannelOtherSettings{})
	insertPricingEndpointAbility(t, 102, "gpt-4o")

	byModel := pricingEndpointTypesByModel(t)

	assert.Equal(t, []constant.EndpointType{constant.EndpointTypeOpenAI}, byModel["gpt-4o"])
}

func TestPricingNativeChannelEndpointTypesUnchanged(t *testing.T) {
	resetPricingEndpointTestTables(t)

	insertPricingEndpointChannel(t, 201, constant.ChannelTypeOpenAI, dto.ChannelOtherSettings{})
	insertPricingEndpointChannel(t, 202, constant.ChannelTypeGemini, dto.ChannelOtherSettings{})
	insertPricingEndpointChannel(t, 203, constant.ChannelTypeAnthropic, dto.ChannelOtherSettings{})
	insertPricingEndpointAbility(t, 201, "gpt-4o")
	insertPricingEndpointAbility(t, 202, "gemini-2.5-flash")
	insertPricingEndpointAbility(t, 203, "claude-3-5-sonnet")

	byModel := pricingEndpointTypesByModel(t)

	assert.Equal(t, []constant.EndpointType{constant.EndpointTypeOpenAI}, byModel["gpt-4o"])
	assert.Equal(t, []constant.EndpointType{constant.EndpointTypeGemini, constant.EndpointTypeOpenAI}, byModel["gemini-2.5-flash"])
	assert.Equal(t, []constant.EndpointType{constant.EndpointTypeAnthropic, constant.EndpointTypeOpenAI}, byModel["claude-3-5-sonnet"])
}

func TestPricingOpenAIChannelGPT6ReportsResponsesFirst(t *testing.T) {
	resetPricingEndpointTestTables(t)

	insertPricingEndpointChannel(t, 204, constant.ChannelTypeOpenAI, dto.ChannelOtherSettings{})
	insertPricingEndpointAbility(t, 204, "gpt-6-sol")
	insertPricingEndpointAbility(t, 204, "gpt-4o")

	byModel := pricingEndpointTypesByModel(t)

	assert.Equal(t, []constant.EndpointType{
		constant.EndpointTypeOpenAIResponse,
		constant.EndpointTypeOpenAI,
	}, byModel["gpt-6-sol"])
	assert.Equal(t, []constant.EndpointType{constant.EndpointTypeOpenAI}, byModel["gpt-4o"])
}

func TestInitChannelCacheInvalidatesPricingCache(t *testing.T) {
	resetPricingEndpointTestTables(t)

	insertPricingEndpointChannel(t, 301, constant.ChannelTypeAdvancedCustom, pricingEndpointAdvancedCustomConfig(
		dto.AdvancedCustomRoute{
			IncomingPath: "/v1/chat/completions",
			UpstreamPath: "/v1/chat/completions",
		},
	))
	insertPricingEndpointAbility(t, 301, "gemini-3.5-flash")
	InitChannelCache()

	initial := pricingEndpointTypesByModel(t)
	require.Equal(t, []constant.EndpointType{constant.EndpointTypeOpenAI}, initial["gemini-3.5-flash"])

	var channel Channel
	require.NoError(t, DB.First(&channel, "id = ?", 301).Error)
	channel.SetOtherSettings(pricingEndpointAdvancedCustomConfig(
		dto.AdvancedCustomRoute{
			IncomingPath: "/v1/chat/completions",
			UpstreamPath: "/v1/chat/completions",
		},
		dto.AdvancedCustomRoute{
			IncomingPath: "/v1/responses",
			UpstreamPath: "/v1beta/models/{model}:generateContent",
			Converter:    "openai_responses_to_gemini_generate_content",
			Models:       []string{"re:^gemini-"},
		},
	))
	require.NoError(t, DB.Model(&Channel{}).Where("id = ?", 301).Update("settings", channel.OtherSettings).Error)
	InitChannelCache()

	updated := pricingEndpointTypesByModel(t)
	assert.Equal(t, []constant.EndpointType{
		constant.EndpointTypeOpenAI,
		constant.EndpointTypeOpenAIResponse,
	}, updated["gemini-3.5-flash"])
}

func TestInitChannelCacheInvalidatesStartupPricingBuiltBeforeChannelCache(t *testing.T) {
	resetPricingEndpointTestTables(t)

	insertPricingEndpointChannel(t, 302, constant.ChannelTypeAdvancedCustom, pricingEndpointAdvancedCustomConfig(
		dto.AdvancedCustomRoute{
			IncomingPath: "/v1/chat/completions",
			UpstreamPath: "/v1/chat/completions",
		},
		dto.AdvancedCustomRoute{
			IncomingPath: "/v1/responses",
			UpstreamPath: "/v1beta/models/{model}:generateContent",
			Converter:    "openai_responses_to_gemini_generate_content",
			Models:       []string{"re:^gemini-"},
		},
	))
	insertPricingEndpointAbility(t, 302, "gemini-3.5-flash")

	staleByModel := pricingEndpointTypesFromPricing(GetPricing())
	require.Equal(t, []constant.EndpointType{constant.EndpointTypeOpenAI}, staleByModel["gemini-3.5-flash"])

	InitChannelCache()

	rebuiltByModel := pricingEndpointTypesFromPricing(GetPricing())
	assert.Equal(t, []constant.EndpointType{
		constant.EndpointTypeOpenAI,
		constant.EndpointTypeOpenAIResponse,
	}, rebuiltByModel["gemini-3.5-flash"])
}

func TestCacheUpdateChannelSyncsAdvancedCustomConfig(t *testing.T) {
	resetPricingEndpointTestTables(t)

	channel := &Channel{
		Id:     401,
		Type:   constant.ChannelTypeAdvancedCustom,
		Key:    "key-401",
		Status: common.ChannelStatusEnabled,
		Name:   "channel-401",
	}
	channel.SetOtherSettings(pricingEndpointAdvancedCustomConfig(dto.AdvancedCustomRoute{
		IncomingPath: "/v1/responses",
		UpstreamPath: "/v1beta/models/{model}:generateContent",
		Converter:    "openai_responses_to_gemini_generate_content",
	}))
	CacheUpdateChannel(channel)

	require.NotNil(t, channel2advancedCustomConfig[401])
	assert.Equal(t, []constant.EndpointType{constant.EndpointTypeOpenAIResponse}, channel2advancedCustomConfig[401].SupportedEndpointTypesForModel("gemini-3.5-flash"))

	channel.SetOtherSettings(pricingEndpointAdvancedCustomConfig(dto.AdvancedCustomRoute{
		IncomingPath: "/v1/chat/completions",
		UpstreamPath: "/v1/chat/completions",
	}))
	CacheUpdateChannel(channel)

	require.NotNil(t, channel2advancedCustomConfig[401])
	assert.Equal(t, []constant.EndpointType{constant.EndpointTypeOpenAI}, channel2advancedCustomConfig[401].SupportedEndpointTypesForModel("gemini-3.5-flash"))

	channel.Type = constant.ChannelTypeOpenAI
	CacheUpdateChannel(channel)

	assert.Nil(t, channel2advancedCustomConfig[401])
}

func TestGetPricingIncludesModelCreatedTime(t *testing.T) {
	resetPricingEndpointTestTables(t)

	insertPricingEndpointChannel(t, 501, constant.ChannelTypeOpenAI, dto.ChannelOtherSettings{})
	insertPricingEndpointAbility(t, 501, "model-with-time")
	require.NoError(t, DB.Create(&Model{
		ModelName:   "model-with-time",
		Status:      1,
		CreatedTime: 1700001234,
		UpdatedTime: 1700001234,
	}).Error)

	InitChannelCache()
	InvalidatePricingCache()
	pricings := GetPricing()

	var matched *Pricing
	for idx := range pricings {
		if pricings[idx].ModelName == "model-with-time" {
			matched = &pricings[idx]
			break
		}
	}
	require.NotNil(t, matched)
	assert.Equal(t, int64(1700001234), matched.CreatedTime)
}

func TestGetPricingIncludesModelImageDeliveryMode(t *testing.T) {
	resetPricingEndpointTestTables(t)

	insertPricingEndpointChannel(t, 502, constant.ChannelTypeOpenAI, dto.ChannelOtherSettings{})
	insertPricingEndpointAbility(t, 502, "gpt-image-async-pref")
	require.NoError(t, DB.Create(&Model{
		ModelName:         "gpt-image-async-pref",
		Status:            1,
		ImageDeliveryMode: ImageDeliveryModeAsync,
	}).Error)

	InitChannelCache()
	InvalidatePricingCache()
	pricings := GetPricing()

	var matched *Pricing
	for idx := range pricings {
		if pricings[idx].ModelName == "gpt-image-async-pref" {
			matched = &pricings[idx]
			break
		}
	}
	require.NotNil(t, matched)
	assert.Equal(t, ImageDeliveryModeAsync, matched.ImageDeliveryMode)
}

func TestPricingModelMetadataEndpointsOverrideCoarseGatewayChannelFallback(t *testing.T) {
	resetPricingEndpointTestTables(t)

	insertPricingEndpointChannel(t, 601, constant.ChannelTypeNewAPI, dto.ChannelOtherSettings{})
	insertPricingEndpointAbility(t, 601, "custom-studio-painter")
	insertPricingEndpointAbility(t, 601, "custom-tagged-image")
	insertPricingEndpointAbility(t, 601, "custom-tagged-video")
	insertPricingEndpointAbility(t, 601, "gpt-image-2.6-sunburst")

	require.NoError(t, DB.Create(&Model{
		ModelName: "custom-studio-painter",
		Endpoints: `{"image-generation":{"path":"/v1/images/generations","method":"POST"},"image-edits":{"path":"/v1/images/edits","method":"POST"}}`,
		Status:    1,
		NameRule:  NameRuleExact,
	}).Error)
	require.NoError(t, DB.Create(&Model{
		ModelName: "custom-tagged-image",
		Tags:      "@mr:catalog:v1=image",
		Status:    1,
		NameRule:  NameRuleExact,
	}).Error)
	require.NoError(t, DB.Create(&Model{
		ModelName: "custom-tagged-video",
		Tags:      "@mr:catalog:v1=video",
		Status:    1,
		NameRule:  NameRuleExact,
	}).Error)

	byModel := pricingEndpointTypesByModel(t)

	assert.Equal(t, []constant.EndpointType{
		constant.EndpointTypeImageGeneration,
		constant.EndpointTypeImageEdits,
	}, byModel["custom-studio-painter"])
	assert.Equal(t, []constant.EndpointType{
		constant.EndpointTypeImageGeneration,
	}, byModel["custom-tagged-image"])
	assert.Equal(t, []constant.EndpointType{
		constant.EndpointTypeOpenAIVideo,
	}, byModel["custom-tagged-video"])
	assert.Equal(t, []constant.EndpointType{
		constant.EndpointTypeImageGeneration,
		constant.EndpointTypeImageEdits,
	}, byModel["gpt-image-2.6-sunburst"])

	endpointMap := GetSupportedEndpointMap()
	assert.Equal(t, "/v1/images/edits", endpointMap[string(constant.EndpointTypeImageEdits)].Path)
	assert.Equal(t, "/v1/videos", endpointMap[string(constant.EndpointTypeOpenAIVideo)].Path)
}

func TestDefaultVendorMappingRecognizesSandAIMagiAndMetaMuse(t *testing.T) {
	metaMap := make(map[string]*Model)
	vendorMap := make(map[int]*Vendor)
	abilities := []AbilityWithChannel{
		{Ability: Ability{Model: "magi-2"}},
		{Ability: Ability{Model: "muse"}},
		{Ability: Ability{Model: "magistral-medium"}},
		{Ability: Ability{Model: "grok-imagine-video"}},
	}

	initDefaultVendorMapping(metaMap, vendorMap, abilities)

	require.Contains(t, metaMap, "magi-2")
	sandVendor := vendorMap[metaMap["magi-2"].VendorID]
	require.NotNil(t, sandVendor)
	assert.Equal(t, "SandAI", sandVendor.Name)
	assert.Equal(t, "SandAI", sandVendor.Icon)

	require.Contains(t, metaMap, "muse")
	metaVendor := vendorMap[metaMap["muse"].VendorID]
	require.NotNil(t, metaVendor)
	assert.Equal(t, "Meta", metaVendor.Name)
	assert.Equal(t, "Meta.Color", metaVendor.Icon)

	mistralVendor := vendorMap[metaMap["magistral-medium"].VendorID]
	if mistralVendor != nil {
		assert.NotEqual(t, "SandAI", mistralVendor.Name)
	}

	xaiVendor := vendorMap[metaMap["grok-imagine-video"].VendorID]
	require.NotNil(t, xaiVendor)
	assert.Equal(t, "xAI", xaiVendor.Name)
}

func TestDefaultVendorMappingMapsQwenToAlibaba(t *testing.T) {
	t.Run("reuses existing Alibaba vendor", func(t *testing.T) {
		metaMap := make(map[string]*Model)
		vendorMap := map[int]*Vendor{
			10: {Id: 10, Name: "Alibaba", Status: 1, Icon: "Qwen.Color"},
		}
		abilities := []AbilityWithChannel{
			{Ability: Ability{Model: "qwen3.8-max"}},
		}

		initDefaultVendorMapping(metaMap, vendorMap, abilities)

		require.Contains(t, metaMap, "qwen3.8-max")
		assert.Equal(t, 10, metaMap["qwen3.8-max"].VendorID)
		assert.Len(t, vendorMap, 1)
		assert.NotContains(t, vendorMap, -1022)
	})

	t.Run("creates virtual Alibaba vendor when empty", func(t *testing.T) {
		metaMap := make(map[string]*Model)
		vendorMap := make(map[int]*Vendor)
		abilities := []AbilityWithChannel{
			{Ability: Ability{Model: "qwen3.8-max"}},
		}

		initDefaultVendorMapping(metaMap, vendorMap, abilities)

		require.Contains(t, metaMap, "qwen3.8-max")
		alibabaVendor := vendorMap[metaMap["qwen3.8-max"].VendorID]
		require.NotNil(t, alibabaVendor)
		assert.Equal(t, -1022, alibabaVendor.Id)
		assert.Equal(t, "Alibaba", alibabaVendor.Name)
		assert.Equal(t, "Qwen.Color", alibabaVendor.Icon)
	})
}
