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
		name            string
		raw             string
		wantImageConfig string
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
			wantImageConfig: `{"aspectRatio":"16:9","imageSize":"4K"}`,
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
			wantImageConfig: `{"aspectRatio":"1:1","imageSize":"8K"}`,
		},
		{
			name: "snake_case inner image_config and response_format canonicalized",
			raw: `{
				"contents":[{"role":"user","parts":[{"text":"draw a cat"}]}],
				"generationConfig":{
					"responseModalities":["IMAGE"],
					"image_config":{"aspect_ratio":"1:1","image_size":"8K","image_output_options":{"mime_type":"image/png","compression_quality":95},"customKeep":1},
					"response_format":{"image":{"mime_type":"IMAGE_PNG"}}
				}
			}`,
			wantImageConfig: `{"aspectRatio":"1:1","imageSize":"8K","imageOutputOptions":{"mimeType":"image/png","compressionQuality":95},"customKeep":1}`,
		},
		{
			name: "null snake_case aliases do not clobber camelCase config",
			raw: `{
				"contents":[{"role":"user","parts":[{"text":"draw a cat"}]}],
				"generationConfig":{
					"imageConfig":{"aspectRatio":"1:1","imageSize":"8K"},
					"image_config":null,
					"responseFormat":{"image":{"mimeType":"IMAGE_PNG"}},
					"response_format":null
				}
			}`,
			wantImageConfig: `{"aspectRatio":"1:1","imageSize":"8K"}`,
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
			assert.JSONEq(t, tc.wantImageConfig, string(genCfg["imageConfig"]))
			assert.NotContains(t, genCfg, "response_format")
			assert.NotContains(t, genCfg, "image_config")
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

func TestClaudeMediaMessageStringSourceAndNestedExtras(t *testing.T) {
	raw := `{
		"type":"search_result",
		"source":"https://example.com/doc",
		"title":"Example Doc",
		"citations":{"enabled":true},
		"content":[{"type":"text","text":"snippet"}],
		"custom_block_flag":7
	}`
	var block ClaudeMediaMessage
	require.NoError(t, kitutil.Unmarshal([]byte(raw), &block))
	assert.Nil(t, block.Source)
	assert.Equal(t, "https://example.com/doc", block.SourceString)

	encoded, err := kitutil.Marshal(block)
	require.NoError(t, err)
	assert.JSONEq(t, raw, string(encoded))

	rawObjSource := `{
		"type":"document",
		"source":{"type":"file","file_id":"file_123","custom_src":"ok"}
	}`
	var docBlock ClaudeMediaMessage
	require.NoError(t, kitutil.Unmarshal([]byte(rawObjSource), &docBlock))
	require.NotNil(t, docBlock.Source)
	assert.Equal(t, "file", docBlock.Source.Type)
	encodedDoc, err := kitutil.Marshal(docBlock)
	require.NoError(t, err)
	assert.JSONEq(t, rawObjSource, string(encodedDoc))

	rawToolChoice := `{"type":"tool","name":"lookup","disable_parallel_tool_use":true,"future_choice_flag":"yes"}`
	var tc ClaudeToolChoice
	require.NoError(t, kitutil.Unmarshal([]byte(rawToolChoice), &tc))
	encodedTC, err := kitutil.Marshal(tc)
	require.NoError(t, err)
	assert.JSONEq(t, rawToolChoice, string(encodedTC))
}

func TestOpenAINonFunctionToolsAndNestedExtras(t *testing.T) {
	raw := `{
		"model":"gpt-6-astra",
		"messages":[{"role":"user","content":"hi"}],
		"tools":[
			{"type":"custom","custom":{"name":"code_exec","format":{"type":"text"}},"defer_loading":true},
			{"type":"$builtin_function","builtin_name":"web_search"},
			{"type":"function","function":{"name":"lookup","parameters":{"type":"object"},"cache_control":{"type":"ephemeral"}}}
		],
		"response_format":{"type":"json_schema","json_schema":{"name":"out"},"custom_rf":1},
		"stream_options":{"include_usage":true,"continuous_usage_stats":true},
		"web_search_options":{"search_context_size":"high","custom_ws":"v"}
	}`
	var req GeneralOpenAIRequest
	require.NoError(t, kitutil.Unmarshal([]byte(raw), &req))
	encoded, err := kitutil.Marshal(req)
	require.NoError(t, err)

	var out map[string]json.RawMessage
	require.NoError(t, kitutil.Unmarshal(encoded, &out))
	var tools []map[string]json.RawMessage
	require.NoError(t, kitutil.Unmarshal(out["tools"], &tools))
	require.Len(t, tools, 3)
	assert.NotContains(t, tools[0], "function")
	assert.JSONEq(t, `true`, string(tools[0]["defer_loading"]))
	assert.NotContains(t, tools[1], "function")
	assert.JSONEq(t, `"web_search"`, string(tools[1]["builtin_name"]))
	assert.Contains(t, tools[2], "function")
	assert.JSONEq(t, raw, string(encoded))
}

func TestEmbeddingRerankAudioExtraRoundTrip(t *testing.T) {
	embRaw := `{"model":"text-embedding-3-large","input":"hello","truncate":"END"}`
	var emb EmbeddingRequest
	require.NoError(t, kitutil.Unmarshal([]byte(embRaw), &emb))
	embEncoded, err := kitutil.Marshal(emb)
	require.NoError(t, err)
	assert.JSONEq(t, embRaw, string(embEncoded))

	rerankRaw := `{"model":"bge-reranker","query":"q","documents":["a","b"],"raw_scores":true}`
	var rerank RerankRequest
	require.NoError(t, kitutil.Unmarshal([]byte(rerankRaw), &rerank))
	rerankEncoded, err := kitutil.Marshal(rerank)
	require.NoError(t, err)
	assert.JSONEq(t, rerankRaw, string(rerankEncoded))

	audioRaw := `{"model":"gpt-4o-mini-tts","input":"hi","voice":"alloy","stream":true,"custom_audio":"ok"}`
	var audio AudioRequest
	require.NoError(t, kitutil.Unmarshal([]byte(audioRaw), &audio))
	assert.True(t, audio.IsStream(nil))
	audioEncoded, err := kitutil.Marshal(audio)
	require.NoError(t, err)
	assert.JSONEq(t, audioRaw, string(audioEncoded))
}

func TestGeminiNestedStructsAndPartAliasesRoundTrip(t *testing.T) {
	raw := `{
		"contents":[{
			"role":"user",
			"parts":[
				{
					"inline_data":{"mime_type":"image/png","data":"AQID","custom_inline":1},
					"image_metadata":{"referenceType":"MASK"},
					"media_resolution":{"level":"MEDIA_RESOLUTION_HIGH"},
					"thought_signature":"c2ln"
				},
				{
					"file_data":{"mime_type":"image/png","file_uri":"gs://b/a.png","custom_file":"x"}
				},
				{
					"functionCall":{"name":"fn","args":{},"custom_fc":2}
				},
				{
					"functionResponse":{"name":"fn","response":{"ok":true},"custom_fr":3}
				}
			]
		}],
		"safetySettings":[{"category":"HARM_CATEGORY_HATE_SPEECH","threshold":"BLOCK_NONE","method":"PROBABILITY"}],
		"tool_config":{
			"function_calling_config":{"mode":"ANY","allowed_function_names":["fn"],"custom_fcc":true},
			"retrieval_config":{"language_code":"en-US","custom_rc":4},
			"custom_tc":"keep"
		}
	}`
	var req GeminiChatRequest
	require.NoError(t, kitutil.Unmarshal([]byte(raw), &req))
	require.Len(t, req.Contents, 1)
	require.Len(t, req.Contents[0].Parts, 4)
	assert.JSONEq(t, `{"referenceType":"MASK"}`, string(req.Contents[0].Parts[0].ImageMetadata))
	assert.JSONEq(t, `{"level":"MEDIA_RESOLUTION_HIGH"}`, string(req.Contents[0].Parts[0].MediaResolution))
	assert.JSONEq(t, `"c2ln"`, string(req.Contents[0].Parts[0].ThoughtSignature))
	require.NotNil(t, req.ToolConfig)
	require.NotNil(t, req.ToolConfig.FunctionCallingConfig)
	assert.Equal(t, []string{"fn"}, req.ToolConfig.FunctionCallingConfig.AllowedFunctionNames)

	encoded, err := kitutil.Marshal(req)
	require.NoError(t, err)
	var out map[string]json.RawMessage
	require.NoError(t, kitutil.Unmarshal(encoded, &out))
	assert.Contains(t, string(out["safetySettings"]), `"method":"PROBABILITY"`)
	assert.Contains(t, string(out["toolConfig"]), `"custom_tc":"keep"`)
	assert.Contains(t, string(out["toolConfig"]), `"custom_fcc":true`)
	assert.Contains(t, string(out["toolConfig"]), `"custom_rc":4`)
	assert.Contains(t, string(out["contents"]), `"imageMetadata":{"referenceType":"MASK"}`)
	assert.Contains(t, string(out["contents"]), `"custom_inline":1`)
	assert.Contains(t, string(out["contents"]), `"custom_file":"x"`)
	assert.Contains(t, string(out["contents"]), `"custom_fc":2`)
	assert.Contains(t, string(out["contents"]), `"custom_fr":3`)
	assert.NotContains(t, string(out["contents"]), `"thought_signature"`)
	assert.NotContains(t, string(out["contents"]), `"media_resolution"`)
}
