package common_test

import (
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/stretchr/testify/assert"
)

func TestWanEndpointsDistinguishImagesFromVideos(t *testing.T) {
	for _, name := range []string{
		"wan2.7-image-pro", "wan2.7-image", "wan2.6-image", "wan2.6-t2i",
		"wan2.5-t2i-preview", "wan2.2-t2i-flash", "wan2.2-t2i-plus",
		"wanx2.1-t2i-turbo", "wanx2.1-t2i-plus", "wanx2.0-t2i-turbo",
	} {
		t.Run(name, func(t *testing.T) {
			assert.Contains(t, common.GetEndpointTypesByChannelType(constant.ChannelTypeAli, name), constant.EndpointTypeImageGeneration)
		})
	}
	for _, name := range []string{
		"wanx2.1-t2v-plus", "wanx2.1-t2v-turbo", "wanx2.1-i2v-plus", "wanx2.1-i2v-turbo",
	} {
		t.Run(name, func(t *testing.T) {
			assert.NotContains(t, common.GetEndpointTypesByChannelType(constant.ChannelTypeAli, name), constant.EndpointTypeImageGeneration)
		})
	}
}

// /v1/models reports the DeepSeek Search and Fetch routing names with their
// own endpoint on the channels that relay them; chat models report every
// protocol DeepSeek serves.
func TestDeepSeekToolRoutingNamesReportTheirEndpoint(t *testing.T) {
	for _, channelType := range []int{constant.ChannelTypeDeepSeek, constant.ChannelTypeNewAPI} {
		assert.Equal(t, []constant.EndpointType{constant.EndpointTypeDeepSeekToolsSearch}, common.GetEndpointTypesByChannelType(channelType, constant.DeepSeekSearchModel))
		assert.Equal(t, []constant.EndpointType{constant.EndpointTypeDeepSeekToolsFetch}, common.GetEndpointTypesByChannelType(channelType, constant.DeepSeekFetchModel))
	}
	assert.Equal(t, []constant.EndpointType{
		constant.EndpointTypeOpenAI,
		constant.EndpointTypeOpenAIResponse,
		constant.EndpointTypeAnthropic,
	}, common.GetEndpointTypesByChannelType(constant.ChannelTypeDeepSeek, "deepseek-flash"))
}

func TestDedicatedImageModelsDoNotInheritGatewayChatEndpoints(t *testing.T) {
	for _, channelType := range []int{constant.ChannelTypeNewAPI, constant.ChannelTypeSub2API, constant.ChannelTypeOpenAI} {
		assert.Equal(t, []constant.EndpointType{
			constant.EndpointTypeImageGeneration,
			constant.EndpointTypeImageEdits,
		}, common.GetEndpointTypesByChannelType(channelType, "gpt-image-2.6-sunburst"))
		assert.Equal(t, []constant.EndpointType{
			constant.EndpointTypeImageGeneration,
			constant.EndpointTypeImageEdits,
		}, common.GetEndpointTypesByChannelType(channelType, "gpt-image-2.5-flare"))
		assert.Equal(t, []constant.EndpointType{
			constant.EndpointTypeImageGeneration,
			constant.EndpointTypeImageEdits,
		}, common.GetEndpointTypesByChannelType(channelType, "seedream-5.5"))
		assert.Equal(t, []constant.EndpointType{
			constant.EndpointTypeImageGeneration,
			constant.EndpointTypeImageEdits,
		}, common.GetEndpointTypesByChannelType(channelType, "grok-imagine-image-2.0"))
		assert.Equal(t, []constant.EndpointType{
			constant.EndpointTypeImageGeneration,
		}, common.GetEndpointTypesByChannelType(channelType, "dall-e-3"))
	}

	assert.Equal(t, []constant.EndpointType{
		constant.EndpointTypeGemini,
		constant.EndpointTypeImageGeneration,
	}, common.GetEndpointTypesByChannelType(constant.ChannelTypeNewAPI, "nano-banana-2"))
}

func TestGeminiNanoBanana3NativeImageModelAndEndpoints(t *testing.T) {
	for _, model := range []string{
		"gemini-nano-banana-3",
		"gemini-nano-banana-2.1",
		"gemini-3.1-flash-lite-image",
	} {
		t.Run(model, func(t *testing.T) {
			assert.True(t, common.IsGeminiNativeImageModel(model))
			for _, channelType := range []int{constant.ChannelTypeNewAPI, constant.ChannelTypeSub2API} {
				assert.Equal(t, []constant.EndpointType{
					constant.EndpointTypeGemini,
					constant.EndpointTypeImageGeneration,
				}, common.GetEndpointTypesByChannelType(channelType, model))
			}
			for _, channelType := range []int{constant.ChannelTypeGemini, constant.ChannelTypeVertexAi} {
				assert.Equal(t, []constant.EndpointType{
					constant.EndpointTypeGemini,
					constant.EndpointTypeOpenAI,
				}, common.GetEndpointTypesByChannelType(channelType, model))
			}
		})
	}
}

func TestOpenAIAndAzureResponsesPreferredEndpointTypes(t *testing.T) {
	for _, channelType := range []int{constant.ChannelTypeOpenAI, constant.ChannelTypeAzure} {
		for _, model := range []string{
			"gpt-6-sol",
			"gpt-6-astra",
			"gpt-5.6-sol",
			"o3-mini",
			"codex-auto-review",
			"grok-4.7",
			"openai/gpt-6.2-sol",
		} {
			t.Run(model, func(t *testing.T) {
				assert.Equal(t, []constant.EndpointType{
					constant.EndpointTypeOpenAIResponse,
					constant.EndpointTypeOpenAI,
				}, common.GetEndpointTypesByChannelType(channelType, model))
			})
		}

		assert.Equal(t, []constant.EndpointType{
			constant.EndpointTypeOpenAIResponse,
		}, common.GetEndpointTypesByChannelType(channelType, "o3-pro"))

		for _, model := range []string{
			"gpt-4o",
			"gpt-4o-mini",
			"text-embedding-3-large",
			"gpt-5-realtime",
			"gpt-6-audio",
		} {
			t.Run(model, func(t *testing.T) {
				assert.Equal(t, []constant.EndpointType{
					constant.EndpointTypeOpenAI,
				}, common.GetEndpointTypesByChannelType(channelType, model))
			})
		}
	}
}
