package console_setting

import (
	"strings"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestModelContractMediaLimits(t *testing.T) {
	parse := func(fields string) (DocsConfig, error) {
		return ParseDocsConfig(`{"model_overrides":[{"model_id":"film","capabilities":{` + fields + `}}]}`)
	}
	for _, fields := range []string{
		`"min_images":-1`, `"min_audios":151`, `"min_images":2,"max_images":1`,
		`"min_audios":1,"max_audios":0`, `"min_images":1,"min_audios":1,"max_references":1`,
		`"native_audio":false,"audio_required":true`,
	} {
		_, err := parse(fields)
		require.Error(t, err, fields)
	}
	config, err := parse(`"min_images":1,"min_audios":1,"max_references":2,"audio_required":true`)
	require.NoError(t, err)
	caps := *config.ModelOverrides[0].Capabilities
	override, err := parse(`"min_images":0,"min_audios":0,"audio_required":false`)
	require.NoError(t, err)
	caps.Apply(override.ModelOverrides[0].Capabilities)
	data, err := common.Marshal(caps)
	require.NoError(t, err)
	require.JSONEq(t, `{"min_images":0,"min_audios":0,"max_references":2,"audio_required":false}`, string(data))
}

func TestModelContractOverlappingSelectors(t *testing.T) {
	parse := func(variants string) error {
		_, err := ParseDocsConfig(`{"model_overrides":[{"model_id":"demo","variants":[` + variants + `]}]}`)
		return err
	}
	const group = `{"group":"a","capabilities":{"min_images":1}}`
	const protocol = `{"protocol":"openai-images","capabilities":{"max_images":0}}`
	require.Error(t, parse(group+","+protocol))
	require.Error(t, parse(protocol+","+group))
	require.Error(t, parse(group+`,{"channel_id":7,"capabilities":{"min_audios":1}},{"video_profile":"multishot","capabilities":{"max_references":1}}`))
	require.NoError(t, parse(group+`,{"group":"b","capabilities":{"max_images":0}}`))
	require.NoError(t, parse(protocol+`,{"video_profile":"multishot","capabilities":{"min_images":1}}`))
	require.NoError(t, parse(group+","+protocol+`,{"group":"a","protocol":"openai-images","capabilities":{"max_images":1}}`))
}

func TestStoredConflictingSelectorRetainsOtherContracts(t *testing.T) {
	const raw = `{"model_overrides":[{"model_id":"m","capabilities":{"min_images":1},"variants":[{"group":"a","capabilities":{"max_images":0}}]},{"model_id":"other","capabilities":{"max_images":2}}]}`
	_, err := ParseDocsConfig(raw)
	require.Error(t, err)
	saved, err := parseDocsConfig(raw, false)
	require.NoError(t, err)
	require.Len(t, saved.ModelOverrides, 2)
	require.Equal(t, 2, *saved.ModelOverrides[1].Capabilities.MaxImages)
}

func TestParseDocsConfigValidAndInvalid(t *testing.T) {
	empty, err := ParseDocsConfig("{}")
	require.NoError(t, err)
	assert.Nil(t, empty.ExampleModels)
	assert.Empty(t, empty.Articles)
	assert.Empty(t, empty.ModelOverrides)

	valid := `{
		"example_models": {
			"openai": "gpt-5.6",
			"anthropic": "claude-sonnet-4-6",
			"video": "seedance-2-0"
		},
		"articles": [
			{
				"id": "quickstart",
				"title": "快速接入指南",
				"markdown": "## 1. 接入地址\n\n使用 {{V1_URL}}",
				"endpoints": [{"method": "post", "path": "/v1/chat/completions"}],
				"snippets": {"curl": "curl {{V1_URL}}/chat/completions"}
			},
			{
				"id": "custom-sdk",
				"group": "资源",
				"title": "自定义 SDK 说明",
				"order": 2,
				"url_value": "{{BASE_URL}}/v1",
				"markdown": "## 安装\n\n直接配置即可。"
			}
		],
		"model_overrides": [
			{
				"model_id": "seedance-2-0",
				"family_name": "Seedance 系列",
				"cap": "video",
				"endpoint_path": "/v1/videos",
				"markdown": "## 参数\n\n支持 1080p。"
			}
		]
	}`
	parsed, err := ParseDocsConfig(valid)
	require.NoError(t, err)
	require.NotNil(t, parsed.ExampleModels)
	assert.Equal(t, "gpt-5.6", parsed.ExampleModels.OpenAI)
	require.Len(t, parsed.Articles, 2)
	assert.Equal(t, "POST", parsed.Articles[0].Endpoints[0].Method)
	require.Len(t, parsed.ModelOverrides, 1)
	assert.Equal(t, "video", parsed.ModelOverrides[0].Cap)

	contract, err := ParseDocsConfig(`{"model_overrides":[{"model_id":"film","capabilities":{"modes":["frames"],"max_images":2},"variants":[{"channel_id":4,"capabilities":{"max_images":0,"native_audio":false}},{"group":"studio","protocol":"video-api","capabilities":{"durations":[4,8]}}]}]}`)
	require.NoError(t, err)
	item := contract.ModelOverrides[0]
	caps := *item.Capabilities
	for _, variant := range item.Variants {
		caps.Apply(variant.Capabilities)
	}
	require.Equal(t, []int{4, 8}, caps.Durations)
	require.Zero(t, *caps.MaxImages)
	require.False(t, *caps.NativeAudio)
	require.Equal(t, 2, *item.Capabilities.MaxImages)

	invalidCases := []string{
		`{"model_overrides":[{"model_id":"m","capabilities":{"min_images":1},"variants":[{"group":"a","capabilities":{"max_images":0}}]}]}`,
		`{"model_overrides":[{"model_id":"m","variants":[{"group":"a","capabilities":{"min_audios":1}},{"group":"a","protocol":"video-api","capabilities":{"max_audios":0}}]}]}`,
		`{"model_overrides":[{"model_id":"m","variants":[{"group":"a"},{"group":" a "}]}]}`,
		`{"model_overrides":[{"model_id":"m","variants":[{"channel_id":-1}]}]}`,
		`{"model_overrides":[{"model_id":"m","capabilities":{"durations":[0]}}]}`,
		`{"model_overrides":[{"model_id":"m","capabilities":{"efforts":["high"],"default_effort":"max"}}]}`,
		`not-json`,
		`null`,
		`[]`,
		`{"articles":[{"id":"model:bad","title":"Reserved"}]}`,
		`{"articles":[{"id":"a","group":"非法分组"}]}`,
		`{"articles":[{"id":"dup"},{"id":"dup"}]}`,
		`{"articles":[{"id":"xss","url_value":"javascript:alert(1)"}]}`,
		`{"articles":[{"id":"bad-ep","endpoints":[{"method":"PUT","path":"/v1/test"}]}]}`,
		`{"articles":[{"id":"bad-path","endpoints":[{"method":"POST","path":"v1/no-leading-slash"}]}]}`,
		`{"model_overrides":[{"model_id":"m1","cap":"3d"}]}`,
		`{"model_overrides":[{"model_id":"dup"},{"model_id":"dup"}]}`,
		`{"model_overrides":[{"model_id":"m1","endpoint_path":"relative/path"}]}`,
		strings.Repeat(" ", MaxDocsConfigBytes+1),
	}
	for _, bad := range invalidCases {
		_, parseErr := ParseDocsConfig(bad)
		assert.Error(t, parseErr, "expected error for input: %s", bad[:min(len(bad), 80)])
	}
}
