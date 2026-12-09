package dto

import (
	"encoding/json"
	"testing"

	kitutil "github.com/QuantumNous/new-api/relaykit/relayconvert/kitutil"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestGeminiGenerationConfigResponseFormatAndExtraRoundTrip(t *testing.T) {
	cases := []struct {
		name string
		raw  string
	}{
		{
			name: "camelCase responseFormat and extra fields",
			raw: `{
				"contents":[{"role":"user","parts":[{"text":"draw a cat","customPartField":true}],"customContentField":"abc"}],
				"generationConfig":{
					"responseModalities":["IMAGE"],
					"imageConfig":{"aspectRatio":"16:9","imageSize":"4K"},
					"responseFormat":{"image":{"mimeType":"IMAGE_PNG"}},
					"thinkingConfig":{"thinkingLevel":"medium","customThinkingField":42},
					"customGenConfigField":"keep-me"
				},
				"customTopField":{"nested":1}
			}`,
		},
		{
			name: "snake_case generation_config and response_format",
			raw: `{
				"contents":[{"role":"user","parts":[{"text":"draw a cat"}]}],
				"generation_config":{
					"response_modalities":["IMAGE"],
					"image_config":{"aspectRatio":"1:1","imageSize":"8K"},
					"response_format":{"image":{"mimeType":"IMAGE_PNG"}}
				}
			}`,
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			var req GeminiChatRequest
			require.NoError(t, kitutil.Unmarshal([]byte(tc.raw), &req))
			assert.JSONEq(t, `{"image":{"mimeType":"IMAGE_PNG"}}`, string(req.GenerationConfig.ResponseFormat))

			encoded, err := kitutil.Marshal(req)
			require.NoError(t, err)

			var out map[string]json.RawMessage
			require.NoError(t, kitutil.Unmarshal(encoded, &out))
			var genCfg map[string]json.RawMessage
			require.NoError(t, kitutil.Unmarshal(out["generationConfig"], &genCfg))
			assert.JSONEq(t, `{"image":{"mimeType":"IMAGE_PNG"}}`, string(genCfg["responseFormat"]))
			assert.NotContains(t, genCfg, "response_format")
			assert.NotContains(t, out, "generation_config")

			if tc.name == "camelCase responseFormat and extra fields" {
				assert.JSONEq(t, `{"nested":1}`, string(out["customTopField"]))
				assert.JSONEq(t, `"keep-me"`, string(genCfg["customGenConfigField"]))
				var thinking map[string]json.RawMessage
				require.NoError(t, kitutil.Unmarshal(genCfg["thinkingConfig"], &thinking))
				assert.JSONEq(t, `42`, string(thinking["customThinkingField"]))
			}
		})
	}
}

func TestClaudeRequestAndMessageExtraFieldsRoundTrip(t *testing.T) {
	raw := `{
		"model":"claude-opus-5-5",
		"max_tokens":0,
		"unknown_top_field":"strict-check",
		"messages":[{"role":"user","content":"hi","unknown_message_field":123}]
	}`
	var req ClaudeRequest
	require.NoError(t, kitutil.Unmarshal([]byte(raw), &req))
	require.NotNil(t, req.MaxTokens)
	assert.Equal(t, uint(0), *req.MaxTokens)

	encoded, err := kitutil.Marshal(req)
	require.NoError(t, err)

	var out map[string]json.RawMessage
	require.NoError(t, kitutil.Unmarshal(encoded, &out))
	assert.JSONEq(t, `0`, string(out["max_tokens"]))
	assert.JSONEq(t, `"strict-check"`, string(out["unknown_top_field"]))

	var messages []map[string]json.RawMessage
	require.NoError(t, kitutil.Unmarshal(out["messages"], &messages))
	require.Len(t, messages, 1)
	assert.JSONEq(t, `123`, string(messages[0]["unknown_message_field"]))
}

func TestOpenAIAndImageRequestExtraFieldsRoundTrip(t *testing.T) {
	t.Run("chat completions preserves top and message extra fields", func(t *testing.T) {
		raw := `{"model":"gpt-5.4","messages":[{"role":"user","content":"hi","custom_msg":true}],"custom_top":"v1"}`
		var req GeneralOpenAIRequest
		require.NoError(t, kitutil.Unmarshal([]byte(raw), &req))
		encoded, err := kitutil.Marshal(req)
		require.NoError(t, err)

		var out map[string]json.RawMessage
		require.NoError(t, kitutil.Unmarshal(encoded, &out))
		assert.JSONEq(t, `"v1"`, string(out["custom_top"]))
		var msgs []map[string]json.RawMessage
		require.NoError(t, kitutil.Unmarshal(out["messages"], &msgs))
		require.Len(t, msgs, 1)
		assert.JSONEq(t, `true`, string(msgs[0]["custom_msg"]))
	})

	t.Run("responses preserves extra fields while excluding websocket metadata", func(t *testing.T) {
		raw := `{"model":"gpt-5.4","input":"hi","generate":false,"stream_id":"s1","background":true,"custom_resp":9,"reasoning":{"effort":"medium","custom_reason":"x"}}`
		var req OpenAIResponsesRequest
		require.NoError(t, kitutil.Unmarshal([]byte(raw), &req))
		encoded, err := kitutil.Marshal(req)
		require.NoError(t, err)

		var out map[string]json.RawMessage
		require.NoError(t, kitutil.Unmarshal(encoded, &out))
		assert.NotContains(t, out, "generate")
		assert.NotContains(t, out, "stream_id")
		assert.NotContains(t, out, "background")
		assert.JSONEq(t, `9`, string(out["custom_resp"]))

		var reasoning map[string]json.RawMessage
		require.NoError(t, kitutil.Unmarshal(out["reasoning"], &reasoning))
		assert.JSONEq(t, `"x"`, string(reasoning["custom_reason"]))
	})

	t.Run("image request preserves extra vendor fields and excludes async", func(t *testing.T) {
		raw := `{"model":"gpt-image-1.5","prompt":"cat","async":true,"seed":42,"aspect_ratio":"16:9"}`
		var req ImageRequest
		require.NoError(t, kitutil.Unmarshal([]byte(raw), &req))
		encoded, err := kitutil.Marshal(req)
		require.NoError(t, err)

		var out map[string]json.RawMessage
		require.NoError(t, kitutil.Unmarshal(encoded, &out))
		assert.NotContains(t, out, "async")
		assert.JSONEq(t, `42`, string(out["seed"]))
		assert.JSONEq(t, `"16:9"`, string(out["aspect_ratio"]))
	})

	t.Run("responses compaction preserves extra fields", func(t *testing.T) {
		raw := `{"model":"gpt-5.4","input":"hello","future_compact_flag":true}`
		var req OpenAIResponsesCompactionRequest
		require.NoError(t, kitutil.Unmarshal([]byte(raw), &req))
		encoded, err := kitutil.Marshal(req)
		require.NoError(t, err)
		assert.JSONEq(t, raw, string(encoded))
	})
}
