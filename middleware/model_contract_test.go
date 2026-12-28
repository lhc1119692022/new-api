package middleware

import (
	"bytes"
	"fmt"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/pkg/jsplugin"
	taskjsplugin "github.com/QuantumNous/new-api/relay/channel/task/jsplugin"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/QuantumNous/new-api/relay/helper"
	kitdto "github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/QuantumNous/new-api/service"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestContractIntentPreservesInputSlots(t *testing.T) {
	for _, tc := range []struct {
		body   string
		images int
		valid  bool
	}{
		{`"magi_video_mode":"frames","first_frame_url":"same","last_frame_url":"same"`, 2, true},
		{`"magi_video_mode":"frames","first_frame_url":"missing-tail"`, 0, false},
		{`"magi_video_mode":"reference","reference_images":["a","b"],"reference_audios":["c"]`, 2, true},
		{`"magi_video_mode":"text","reference_images":["a"]`, 0, false},
		{`"magi_video_mode":"text"`, 0, true},
	} {
		c, _ := gin.CreateTestContext(httptest.NewRecorder())
		body := `{"magi_contract_version":"test-scope","seconds":5,"aspect_ratio":"9:16","resolution":"720p",` + tc.body + `}`
		c.Request = httptest.NewRequest(http.MethodPost, "/v1/videos", strings.NewReader(body))
		c.Request.Header.Set("Content-Type", "application/json")
		intent, version, err := contractIntent(c, "video-api")
		require.Equal(t, tc.valid, err == nil)
		if tc.valid {
			require.Equal(t, "test-scope", version)
			require.Equal(t, tc.images, intent.Images)
			require.Equal(t, 5, intent.Seconds)
			require.Equal(t, "9:16", intent.Ratio)
			require.Equal(t, "720p", intent.Resolution)
			require.True(t, intent.StandardVideo)
		}
		common.CleanupBodyStorage(c)
	}
}

func TestContractIntentNativeSpeechVideo(t *testing.T) {
	for _, tc := range []struct {
		body           string
		images, audios int
	}{
		{`{"image_url":"https://cdn.example/i","audio_url":"https://cdn.example/a","resolution":"480P"}`, 1, 1},
		{`{"metadata":{"input":{"image_url":"https://cdn.example/i","audio_url":"https://cdn.example/a"}}}`, 1, 1},
		{`{"img_url":"https://cdn.example/i","audio_url":"https://cdn.example/a"}`, 1, 1},
		{`{"image_url":"https://cdn.example/i","audio_url":"https://cdn.example/a","metadata":{"input":{"image_url":"https://cdn.example/i","audio_url":"https://cdn.example/a"}}}`, 1, 1},
		{`{"image_url":"https://cdn.example/i"}`, 1, 0},
		{`{"audio_url":"https://cdn.example/a"}`, 0, 1},
	} {
		c, _ := gin.CreateTestContext(httptest.NewRecorder())
		c.Request = httptest.NewRequest(http.MethodPost, "/v1/videos", strings.NewReader(tc.body))
		c.Request.Header.Set("Content-Type", "application/json")
		c.Request.Header.Set("X-Magi-Contract-Version", "test-scope")
		intent, version, err := contractIntent(c, "video-api")
		require.NoError(t, err)
		require.False(t, intent.StandardVideo)
		require.Equal(t, "test-scope", version)
		require.Equal(t, tc.images, intent.Images)
		require.Equal(t, tc.audios, intent.Audios)
		require.False(t, intent.AudioSet, "a driving audio is not a generated soundtrack")
		if tc.images+tc.audios == 2 {
			require.Equal(t, "reference", intent.Mode)
		}
		common.CleanupBodyStorage(c)
	}
}

func TestContractPreparesSelectedVideoMapping(t *testing.T) {
	for _, tc := range []struct {
		mapping string
		status  int
	}{
		{`{"wan2.6-t2v":"wan2.2-s2v"}`, http.StatusNoContent},
		{`{}`, http.StatusBadRequest},
	} {
		engine := gin.New()
		engine.POST("/v1/videos", func(c *gin.Context) {
			c.Set(contextKeyTaskPluginEndpointSelection, taskPluginEndpointSelection{
				Generation: jsplugin.DefaultRegistry.Generation(), Model: "wan2.6-t2v",
				Channel: &model.Channel{ModelMapping: &tc.mapping},
			})
			c.Set(model.ContractVersionKey, "current")
		}, PinTaskPluginEndpoint(), PrepareTaskPluginEndpoint(), func(c *gin.Context) {
			prepared := c.MustGet("task_request").(map[string]any)
			require.Equal(t, "https://cdn.example/i", prepared["image_url"])
			require.Equal(t, "https://cdn.example/a", prepared["audio_url"])
			c.Status(http.StatusNoContent)
		})
		body := `{"model":"wan2.6-t2v","magi_contract_version":"current","magi_video_mode":"reference","prompt":"go","reference_images":["https://cdn.example/i"],"reference_audios":["https://cdn.example/a"],"resolution":"480p"}`
		resp := httptest.NewRecorder()
		req := httptest.NewRequest(http.MethodPost, "/v1/videos", strings.NewReader(body))
		req.Header.Set("Content-Type", "application/json")
		engine.ServeHTTP(resp, req)
		require.Equal(t, tc.status, resp.Code, resp.Body.String())
	}
}

func TestContractPreparesSelectedVideoMappingPerCandidate(t *testing.T) {
	const name = "MiniMax-H3"
	const body = `{"model":"MiniMax-H3","magi_contract_version":"current","magi_video_mode":"text","prompt":"go","seconds":5,"resolution":"768p","aspect_ratio":"16:9"}`
	channels := []*model.Channel{
		{Id: 11, Type: constant.ChannelTypeTaskPlugin, ModelMapping: common.GetPointer(`{"MiniMax-H3":"intermediate","intermediate":"minimax_h3"}`)},
		{Id: 12, Type: constant.ChannelTypeTaskPlugin},
	}
	keys := []string{"relay-kazang", "hailuo"}
	for i, channel := range channels {
		channel.SetSetting(kitdto.ChannelSettings{TaskPluginKey: keys[i]})
	}
	for first, key := range keys {
		t.Run(key, func(t *testing.T) {
			engine := gin.New()
			engine.POST("/v1/videos", func(c *gin.Context) {
				t.Cleanup(func() { common.CleanupBodyStorage(c) })
				c.Set(contextKeyTaskPluginEndpointSelection, taskPluginEndpointSelection{
					Generation: jsplugin.DefaultRegistry.Generation(), Model: name, Channel: channels[first],
				})
				c.Set(model.ContractVersionKey, "current")
			}, PinTaskPluginEndpoint(), PrepareTaskPluginEndpoint(), func(c *gin.Context) {
				pinned := c.MustGet(jsplugin.ContextKeyPinnedEndpoint).(jsplugin.PinnedEndpoint)
				require.Len(t, pinned.Candidates, 2)
				for _, i := range []int{first, 1 - first} {
					channel := channels[i]
					eligible, _ := model.ChannelSatisfiesFilters(channel, name, service.GetChannelConstraints(c).Filters)
					require.True(t, eligible, keys[i])
					require.Nil(t, SetupContextForSelectedChannel(c, channel, name))
					plugin := c.MustGet(jsplugin.ContextKeyPinnedEndpoint).(jsplugin.PinnedEndpoint).Plugin
					require.Equal(t, keys[i], plugin.Meta.Key)
					info := &relaycommon.RelayInfo{OriginModelName: name, TaskRelayInfo: &relaycommon.TaskRelayInfo{},
						ChannelMeta: &relaycommon.ChannelMeta{ChannelBaseUrl: "https://provider.example", UpstreamModelName: name}}
					require.NoError(t, helper.ModelMappedHelper(c, info, nil))
					adaptor := taskjsplugin.New(plugin)
					adaptor.Init(info)
					require.Nil(t, adaptor.ValidateRequestAndSetAction(c, info))
					wire, err := adaptor.BuildRequestBody(c, info)
					require.NoError(t, err)
					var sent map[string]any
					require.NoError(t, common.DecodeJson(wire, &sent))
					require.Equal(t, []string{"minimax_h3", name}[i], sent["model"])
					require.Equal(t, []string{"768", "768P"}[i], sent["resolution"])
					original := c.MustGet(jsplugin.ContextKeyProtocolRequest).(jsplugin.ProtocolRequestContext)
					require.JSONEq(t, body, string(original.BodyText))
					require.Empty(t, original.UpstreamModel)
				}
				c.Status(http.StatusNoContent)
			})
			resp := httptest.NewRecorder()
			req := httptest.NewRequest(http.MethodPost, "/v1/videos", strings.NewReader(body))
			req.Header.Set("Content-Type", "application/json")
			engine.ServeHTTP(resp, req)
			require.Equal(t, http.StatusNoContent, resp.Code, resp.Body.String())
		})
	}
}

func TestContractIntentNativeVideoSlots(t *testing.T) {
	for _, tc := range []struct {
		body, mode             string
		images, videos, audios int
	}{
		{`{"metadata":{"content":[{"type":"text","text":"image_url"},{"type":"image_url","role":"reference_image","image_url":{"url":"a"}},{"type":"image_url","role":"reference_image","image_url":{"url":"a"}},{"type":"audio_url","role":"reference_audio","audio_url":{"url":"b"}}]}}`, "reference", 2, 0, 1},
		{`{"metadata":{"content":[{"type":"image_url","role":"first_frame","image_url":{"url":"a"}},{"type":"image_url","role":"last_frame","image_url":{"url":"b"}}]}}`, "frames", 2, 0, 0},
		{`{"input_video":"https://cdn.example/a.mp4"}`, "reference", 0, 1, 0},
		{`{"reference_videos":["https://cdn.example/a.mp4"]}`, "reference", 0, 1, 0},
		{`{"video_urls":["v1","v2"],"audio_urls":["a1","a1"],"image_urls":["i"]}`, "reference", 1, 2, 2},
		{`{"media":[{"type":"first_frame","url":"a"}]}`, "image", 1, 0, 0},
		{`{"media":[{"type":"reference_image","url":"a"},{"type":"reference_video","url":"b"}]}`, "reference", 1, 1, 0},
		{`{"media":[{"role":"reference_audio","url":"a"}]}`, "reference", 0, 0, 1},
	} {
		c, _ := gin.CreateTestContext(httptest.NewRecorder())
		c.Request = httptest.NewRequest(http.MethodPost, "/v1/videos", strings.NewReader(tc.body))
		c.Request.Header.Set("Content-Type", "application/json")
		intent, _, err := contractIntent(c, "video-api")
		require.NoError(t, err)
		require.Equal(t, tc.images, intent.Images, tc.body)
		require.Equal(t, tc.videos, intent.Videos, tc.body)
		require.Equal(t, tc.audios, intent.Audios, tc.body)
		require.Equal(t, tc.mode, intent.Mode, tc.body)
		common.CleanupBodyStorage(c)
	}
}

func TestContractIntentNativeVideoAliases(t *testing.T) {
	const image = "https://cdn.example/one.jpg"
	const other = "https://cdn.example/two.jpg"
	for _, tc := range []struct {
		plugin, name, field, explicit, mode string
		images                              int
	}{
		{"manxiaobai-video", "happywan-按条", "input_reference[image_url]", "", "image", 1},
		{"manxiaobai-video", "happywan-按条", "input_reference", "", "image", 1},
		{"manxiaobai-video", "happywan-按条", "images", "", "reference", 1},
		{"manxiaobai-video", "happywan-按条", "image_url", "", "reference", 2},
		{"manxiaobai-video", "seedance-2-6-flash-速享", "image", "", "frames", 2},
		{"relay-808", "happywan", "input_reference", "", "reference", 1},
		{"relay-808", "happywan", "image_url", "", "reference", 2},
		{"orbis-video", "happywan-特惠", "image_url", "", "image", 1},
		{"orbis-video", "happywan-特惠", "input_reference", "", "reference", 1},
		{"holo-omni", "gemini-omni-1.2", "images", "", "reference", 2},
		{"holo-omni", "gemini-omni-1.2", "images", "i2v_fl", "frames", 2},
		{"holo-omni", "gemini-omni-1.2", "images", "", "image", 1},
		{"holo-omni", "gemini-omni-1.2", "reference_images", "", "reference", 1},
		{"holo-omni", "gemini-omni-1.2", "input_reference[image_url]", "r2v", "reference", 1},
	} {
		for _, form := range []bool{false, true} {
			kind := "json"
			if form {
				kind = "multipart"
			}
			t.Run(tc.name+"/"+tc.field+"/"+tc.mode+"/"+kind, func(t *testing.T) {
				input := map[string]any{"model": tc.name, "prompt": "go", tc.field: image}
				seconds, duration := 12, "duration_seconds"
				if tc.explicit != "" {
					input["mode"] = tc.explicit
				}
				if tc.explicit == "i2v_fl" {
					seconds = 10
				}
				if tc.plugin == "holo-omni" {
					duration = "seconds"
				} else {
					input["generate_audio"] = tc.plugin != "relay-808"
					if form && tc.field != "image_url" {
						duration = "duration"
					}
				}
				input[duration] = seconds
				if tc.mode == "frames" && tc.field == "image" {
					input["last_frame_url"] = other
				} else if tc.images == 2 {
					input[tc.field] = []string{image, other}
				} else if tc.field == "images" || tc.field == "reference_images" {
					input[tc.field] = []string{image}
				}
				var buf bytes.Buffer
				contentType := "application/json"
				if form {
					writer := multipart.NewWriter(&buf)
					for key, value := range input {
						values, list := value.([]string)
						if !list {
							values = []string{fmt.Sprint(value)}
						}
						for _, item := range values {
							require.NoError(t, writer.WriteField(key, item))
						}
					}
					require.NoError(t, writer.Close())
					contentType = writer.FormDataContentType()
				} else {
					raw, err := common.Marshal(input)
					require.NoError(t, err)
					buf.Write(raw)
				}
				c, _ := gin.CreateTestContext(httptest.NewRecorder())
				c.Request = httptest.NewRequest(http.MethodPost, "/v1/videos", &buf)
				c.Request.Header.Set("Content-Type", contentType)
				defer common.CleanupBodyStorage(c)
				intent, _, err := contractIntent(c, "video-api")
				require.NoError(t, err)
				route, err := buildTaskPluginRouteRequest(c)
				require.NoError(t, err)
				plugin, ok := jsplugin.DefaultRegistry.Get(tc.plugin)
				require.True(t, ok)
				decoded, err := plugin.CallProtocolDecode(t.Context(), 0, "openai_video", jsplugin.ProtocolRequestContext{
					RouteRequestContext: route, Model: tc.name, Protocol: "openai_video", Operation: "create",
				})
				require.NoError(t, err)
				body := decoded.Result["requestBody"].(map[string]any)
				switch tc.plugin {
				case "holo-omni":
					require.Equal(t, map[string]string{"image": "i2v", "frames": "i2v_fl", "reference": "r2v"}[tc.mode], body["mode"])
					require.Len(t, body["images"], tc.images)
					require.EqualValues(t, seconds, body["seconds"])
				case "manxiaobai-video":
					media := body["media"].([]any)
					require.Len(t, media, tc.images)
					require.Equal(t, map[string]string{"image": "first_frame", "frames": "first_frame", "reference": "reference_image"}[tc.mode], media[0].(map[string]any)["role"])
				default:
					if tc.mode == "reference" {
						require.Len(t, body["reference_images"], tc.images)
					} else {
						require.Equal(t, image, body["first_frame_url"])
					}
				}
				if tc.plugin != "holo-omni" {
					require.EqualValues(t, seconds, body["duration"])
					require.Equal(t, input["generate_audio"], body["generate_audio"])
				}
				assert.False(t, intent.StandardVideo)
				assert.Equal(t, tc.mode, intent.Mode)
				assert.Equal(t, tc.images, intent.Images)
				assert.Equal(t, seconds, intent.Seconds)
				assert.Equal(t, tc.plugin != "holo-omni", intent.AudioSet)
				assert.Equal(t, input["generate_audio"] == true, intent.Audio)
			})
		}
	}
}

func TestContractIntentNativeVideoAliasScope(t *testing.T) {
	for _, tc := range []struct {
		body, mode      string
		images, seconds int
		audioSet        bool
	}{
		{`{"model":"happywan-按条","duration_seconds":12,"media":[{"role":"first_frame","url":"a"},{"role":"last_frame","url":"b"}]}`, "frames", 2, 12, false},
		{`{"model":"happywan-按条","seconds":12,"generate_audio":false,"images":["a","a"]}`, "reference", 2, 12, true},
		{`{"model":"happywan-按条","duration":12}`, "text", 0, 12, false},
		{`{"model":"gemini-omni-1.2","first_frame_url":"a","last_frame_url":"b","seconds":10}`, "frames", 2, 10, false},
		{`{"model":"gemini-omni-1.2","images":["a","b"],"seconds":12}`, "reference", 2, 12, false},
		{`{"model":"other","images":["a","b"],"duration_seconds":12}`, "", 2, 0, false},
		{`{"model":"other","input_reference[image_url]":"a"}`, "", 1, 0, false},
	} {
		c, _ := gin.CreateTestContext(httptest.NewRecorder())
		c.Request = httptest.NewRequest(http.MethodPost, "/v1/videos", strings.NewReader(tc.body))
		c.Request.Header.Set("Content-Type", "application/json")
		intent, _, err := contractIntent(c, "video-api")
		common.CleanupBodyStorage(c)
		require.NoError(t, err)
		require.Equal(t, tc.mode, intent.Mode, tc.body)
		require.Equal(t, tc.images, intent.Images, tc.body)
		require.Equal(t, tc.seconds, intent.Seconds, tc.body)
		require.Equal(t, tc.audioSet, intent.AudioSet, tc.body)
		require.False(t, intent.Audio, tc.body)
	}
}

func TestContractIntentNativeSoundSwitch(t *testing.T) {
	for _, field := range []string{"generate_audio", "generateAudio", "enable_audio", "audio"} {
		for _, value := range []string{"true", "false"} {
			c, _ := gin.CreateTestContext(httptest.NewRecorder())
			body := `{"` + field + `":` + value + `}`
			c.Request = httptest.NewRequest(http.MethodPost, "/v1/videos", strings.NewReader(body))
			c.Request.Header.Set("Content-Type", "application/json")
			intent, _, err := contractIntent(c, "video-api")
			require.NoError(t, err)
			require.True(t, intent.AudioSet, field)
			require.Equal(t, value == "true", intent.Audio, field)
			common.CleanupBodyStorage(c)
		}
	}
}

func TestContractIntentVersionAndFlags(t *testing.T) {
	for _, seconds := range []string{"-1", "0", "-2", "1.5", "5"} {
		c, _ := gin.CreateTestContext(httptest.NewRecorder())
		body := `{"magi_contract_version":"current","magi_video_mode":"text","seconds":` + seconds + `,"generate_audio":false,"prompt_extend":false}`
		c.Request = httptest.NewRequest(http.MethodPost, "/v1/videos", strings.NewReader(body))
		c.Request.Header.Set("Content-Type", "application/json")
		c.Request.Header.Set("X-Magi-Contract-Version", "current")
		c.Request.Header.Set("X-Magi-Contract-Variant", "shape")
		intent, version, err := contractIntent(c, "video-api")
		require.Equal(t, seconds == "-1" || seconds == "5", err == nil)
		require.Equal(t, "current", version)
		require.Equal(t, "shape", intent.VariantID)
		require.Empty(t, c.Request.Header.Get("X-Magi-Contract-Variant"))
		require.Empty(t, c.Request.Header.Get("X-Magi-Contract-Version"))
		if err == nil {
			require.True(t, intent.AudioSet && intent.ExtendSet)
			require.False(t, intent.Audio || intent.Extend || intent.CameraSet || intent.WatermarkSet)
		}
		common.CleanupBodyStorage(c)
	}
}

func TestContractIntentImageReferencesAndEffort(t *testing.T) {
	for _, tc := range []struct {
		protocol string
		body     string
		images   int
		effort   string
	}{
		{"chatCompletions", `{"messages":[{"role":"user","content":"image_url"},{"role":"user","content":[{"type":"image_url","image_url":{"url":"same"}},{"type":"image_url","image_url":{"url":"same"}}]}],"reasoning_effort":"low"}`, 2, "low"},
		{"responses", `{"input":[{"type":"message","content":[{"type":"input_text","text":"input_image"},{"type":"input_image","image_url":"a"}]},{"role":"user","content":[{"type":"input_image","file_id":"b"}]}],"reasoning":{"effort":"high"}}`, 2, "high"},
		{"responses", `{"input":"input_image"}`, 0, ""},
		{"gemini", `{"generationConfig":{"thinkingConfig":{"thinkingBudget":0}}}`, 0, "none"},
		{"gemini", `{"generation_config":{"thinking_config":{"thinking_budget":24576}}}`, 0, "high"},
		{"gemini", `{"generationConfig":{"thinkingConfig":{"thinkingBudget":8192}}}`, 0, "medium"},
		{"messages", `{"messages":[{"content":[{"type":"image","source":{"type":"url","url":"a"}},{"type":"tool_result","content":[{"type":"image","source":{"type":"base64","data":"AQID"}}]}]}],"output_config":{"effort":"medium"}}`, 2, "medium"},
		{"messages", `{"messages":[{"content":"image"},{"content":[{"type":"text","text":"image"}]}]}`, 0, ""},
		{"openai-images", `{"image":["a","b"],"thinking_level":"high"}`, 2, "high"},
		{"openai-images", `{"input_images":["a"],"watermark":false}`, 1, ""},
		{"gemini", `{"contents":[{"parts":[{"text":"prompt"},{"inlineData":{"mimeType":"image/png","data":"AQID"}}]},{"parts":[{"file_data":{"file_uri":"https://example.invalid/a.png"}}]}],"generationConfig":{"thinkingConfig":{"thinkingLevel":"MEDIUM"}}}`, 2, "medium"},
		{"gemini", `{"contents":[{"parts":[{"text":"prompt"},{"inlineData":{"mimeType":"audio/wav","data":"AQID"}}]}],"generation_config":{"thinking_config":{"thinking_level":"LOW"}}}`, 0, "low"},
	} {
		c, _ := gin.CreateTestContext(httptest.NewRecorder())
		c.Request = httptest.NewRequest(http.MethodPost, "/", strings.NewReader(tc.body))
		c.Request.Header.Set("Content-Type", "application/json")
		intent, _, err := contractIntent(c, tc.protocol)
		require.NoError(t, err)
		require.Equal(t, tc.images, intent.Images)
		require.Equal(t, tc.effort, intent.Effort)
		common.CleanupBodyStorage(c)
	}
}

func TestContractIntentNativeImageSize(t *testing.T) {
	for input, want := range map[string]string{"512": "512px", "512px": "512px", "1K": "1K"} {
		c, _ := gin.CreateTestContext(httptest.NewRecorder())
		body := `{"generationConfig":{"imageConfig":{"imageSize":"` + input + `"}}}`
		c.Request = httptest.NewRequest(http.MethodPost, "/", strings.NewReader(body))
		c.Request.Header.Set("Content-Type", "application/json")
		intent, _, err := contractIntent(c, "gemini")
		require.NoError(t, err)
		require.Equal(t, "google-images", intent.Protocol)
		require.Equal(t, want, intent.Resolution)
		storage, err := common.GetBodyStorage(c)
		require.NoError(t, err)
		raw, err := storage.Bytes()
		require.NoError(t, err)
		require.Equal(t, body, string(raw))
		common.CleanupBodyStorage(c)
	}
}

func TestContractIntentNativeVideoMultipart(t *testing.T) {
	var data bytes.Buffer
	writer := multipart.NewWriter(&data)
	require.NoError(t, writer.WriteField("model", "gemini-omni-1.2-edit"))
	require.NoError(t, writer.WriteField("input_video", "https://cdn.example/source.mp4"))
	require.NoError(t, writer.WriteField("video_resolution", "1080p"))
	require.NoError(t, writer.WriteField("reference_images", "https://cdn.example/image.jpg"))
	require.NoError(t, writer.Close())
	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	c.Request = httptest.NewRequest(http.MethodPost, "/v1/videos", &data)
	c.Request.Header.Set("Content-Type", writer.FormDataContentType())
	defer common.CleanupBodyStorage(c)
	intent, _, err := contractIntent(c, "video-api")
	require.NoError(t, err)
	require.Equal(t, 1, intent.Videos)
	require.Equal(t, 1, intent.Images)
	require.Equal(t, "reference", intent.Mode)
	require.Equal(t, "1080p", intent.Resolution)
}

func TestContractIntentImageMultipart(t *testing.T) {
	var data bytes.Buffer
	writer := multipart.NewWriter(&data)
	require.NoError(t, writer.WriteField("model", "alias"))
	require.NoError(t, writer.WriteField("thinking_level", "medium"))
	require.NoError(t, writer.WriteField("resolution", "2K"))
	for range 2 {
		_, err := writer.CreateFormFile("image[]", "image.png")
		require.NoError(t, err)
	}
	require.NoError(t, writer.Close())
	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	c.Request = httptest.NewRequest(http.MethodPost, "/v1/images/edits", &data)
	c.Request.Header.Set("Content-Type", writer.FormDataContentType())
	defer common.CleanupBodyStorage(c)
	_, err := getModelFromRequest(c)
	require.NoError(t, err)
	intent, _, err := contractIntent(c, "openai-images")
	require.NoError(t, err)
	require.Equal(t, 2, intent.Images)
	require.Equal(t, "medium", intent.Effort)
	require.Equal(t, "2K", intent.Resolution)
}

func TestContractDoesNotAffectOriginalReceipt(t *testing.T) {
	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	c.Request = httptest.NewRequest(http.MethodGet, "/v1/videos/original", nil)
	require.True(t, applyModelContract(c, "old", "default"))
	require.Empty(t, c.GetString(model.ContractVersionKey))
}
