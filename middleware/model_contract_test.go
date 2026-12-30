package middleware

import (
	"bytes"
	"encoding/base64"
	"fmt"
	"image"
	"image/png"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/pkg/jsplugin"
	"github.com/QuantumNous/new-api/relay/channel/openai"
	taskjsplugin "github.com/QuantumNous/new-api/relay/channel/task/jsplugin"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	relayconstant "github.com/QuantumNous/new-api/relay/constant"
	"github.com/QuantumNous/new-api/relay/helper"
	kitdto "github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/QuantumNous/new-api/service"
	"github.com/QuantumNous/new-api/setting/console_setting"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestContractInlineReferenceBoundary(t *testing.T) {
	const png = "data:image/png;base64,QQ=="
	limit := 4 * len(png)
	for _, tc := range []struct {
		json  string
		valid bool
		count int
	}{
		{`{"image":"` + png + `","images":["` + png + `","` + png + `","` + png + `"]}`, true, 4},
		{`{"image":"data:image/jpeg;base64,QQ==","images":["` + png + `","` + png + `","` + png + `"]}`, false, 4},
		{`{"images":["https://example.test/a"]}`, false, 1},
		{`{"image":"data:image/png;base64,"}`, false, 1},
		{`{"image":"data:image/png;base64,abc!"}`, false, 1},
		{`{"reference_images":["` + png + `"]}`, false, 1},
		{`{"input_images":["` + png + `"]}`, false, 1},
		{`{"mask":"` + png + `"}`, false, 0},
		{`{}`, true, 0},
	} {
		c, _ := gin.CreateTestContext(httptest.NewRecorder())
		c.Request = httptest.NewRequest(http.MethodPost, "/v1/images/generations", strings.NewReader(tc.json))
		c.Request.Header.Set("Content-Type", "application/json")
		intent, _, err := contractIntent(c, "openai-images")
		common.CleanupBodyStorage(c)
		require.NoError(t, err)
		assert.Equal(t, tc.count, intent.Images, tc.json)
		assert.Equal(t, tc.valid, !intent.NonInlineReference && intent.ReferenceBytes <= limit, tc.json)
	}
}

func TestContractFastReceiptAndFlags(t *testing.T) {
	for _, tc := range []struct {
		body                         string
		original, fast, incompatible bool
	}{
		{`{"task_id":"yy82_sample","action":"u"}`, true, true, false},
		{`{"task_id":"yy9_sample","button":"u1"}`, true, true, true},
		{`{"task_id":"other","custom_id":"u2"}`, true, false, false},
		{`{"mode":"relax"}`, false, false, true},
		{`{"mode":"fast","spec":"standard"}`, false, false, true},
		{`{"mode":"fast","version":"9","model":"midjourney-v8.2"}`, false, false, true},
		{`{"mode":"fast","version":"8.2","model":"midjourney-v8.2"}`, false, false, false},
	} {
		c, _ := gin.CreateTestContext(httptest.NewRecorder())
		c.Request = httptest.NewRequest(http.MethodPost, "/v1/images/generations", strings.NewReader(tc.body))
		c.Request.Header.Set("Content-Type", "application/json")
		intent, _, err := contractIntent(c, "openai-images")
		common.CleanupBodyStorage(c)
		require.NoError(t, err)
		assert.Equal(t, []bool{tc.original, tc.fast, tc.incompatible}, []bool{intent.OriginTask, intent.FastTask, intent.FastIncompatible}, tc.body)
	}
}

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

func TestContractIntentHoloMuse(t *testing.T) {
	for _, tc := range []struct {
		fields, mode string
		images       int
	}{
		{`"first_frame":"https://cdn.example/a.png"`, "image", 1},
		{`"first_frame":"https://cdn.example/a.png","last_frame":"https://cdn.example/b.png"`, "frames", 2},
		{`"first_frame_url":"https://cdn.example/a.png","last_frame_url":"https://cdn.example/b.png"`, "frames", 2},
		{`"images":["https://cdn.example/a.png","https://cdn.example/b.png"]`, "reference", 2},
	} {
		c, _ := gin.CreateTestContext(httptest.NewRecorder())
		body := `{"model":"muse-video-2.0","prompt":"boat","duration":4,"generate_audio":false,` + tc.fields + `}`
		c.Request = httptest.NewRequest(http.MethodPost, "/v1/videos", strings.NewReader(body))
		c.Request.Header.Set("Content-Type", "application/json")
		intent, _, err := contractIntent(c, "video-api")
		common.CleanupBodyStorage(c)
		require.NoError(t, err)
		assert.Equal(t, tc.mode, intent.Mode)
		assert.Equal(t, tc.images, intent.Images)
		assert.True(t, intent.AudioSet)
		assert.False(t, intent.Audio)
		assert.Equal(t, 4, intent.Seconds)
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

func TestContractIntentImageWatermarkPresence(t *testing.T) {
	for _, form := range []bool{false, true} {
		for _, flag := range []string{"", "false", "true"} {
			c, _ := gin.CreateTestContext(httptest.NewRecorder())
			var body bytes.Buffer
			contentType := "application/json"
			if form {
				w := multipart.NewWriter(&body)
				if flag != "" {
					require.NoError(t, w.WriteField("watermark", flag))
				}
				require.NoError(t, w.Close())
				contentType = w.FormDataContentType()
			} else if flag == "" {
				body.WriteString(`{}`)
			} else {
				body.WriteString(`{"watermark":` + flag + `}`)
			}
			c.Request = httptest.NewRequest(http.MethodPost, "/v1/images/generations", &body)
			c.Request.Header.Set("Content-Type", contentType)
			intent, _, err := contractIntent(c, "openai-images")
			common.CleanupBodyStorage(c)
			require.NoError(t, err)
			assert.Equal(t, flag != "", intent.WatermarkSet, "form=%v flag=%q", form, flag)
			assert.Equal(t, flag == "true", intent.Watermark)
		}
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

func TestContractIntentSpeech(t *testing.T) {
	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	c.Request = httptest.NewRequest(http.MethodPost, "/v1/audio/speech", strings.NewReader(`{"input":"你好","instructions":"quiet"}`))
	c.Request.Header.Set("Content-Type", "application/json")
	defer common.CleanupBodyStorage(c)
	intent, _, err := contractIntent(c, "audio-speech")
	require.NoError(t, err)
	require.Equal(t, 2, intent.PromptLength)
	require.True(t, intent.VoiceInstructions)
}

func TestContractIntentSpeechOptions(t *testing.T) {
	for _, tc := range []struct {
		body string
		ok   bool
	}{
		{`{"input":"你好🙂","voice":"Chinese (Mandarin)_HK_Flight_Attendant","response_format":"wav","speed":1}`, true},
		{`{"input":" "}`, false}, {`{"input":false}`, false}, {`{"input":"hi","instructions":[]}`, false},
		{`{"input":"hi","voice":""}`, false}, {`{"input":"hi","voice":1}`, false},
		{`{"input":"hi","response_format":false}`, false}, {`{"input":"hi","response_format":""}`, false},
		{`{"input":"hi","speed":"1"}`, false}, {`{"input":"hi","speed":0}`, false}, {`{"input":"hi","speed":null}`, false},
	} {
		c, _ := gin.CreateTestContext(httptest.NewRecorder())
		c.Request = httptest.NewRequest(http.MethodPost, "/v1/audio/speech", strings.NewReader(tc.body))
		c.Request.Header.Set("Content-Type", "application/json")
		intent, _, err := contractIntent(c, "audio-speech")
		common.CleanupBodyStorage(c)
		if !tc.ok {
			require.Error(t, err, tc.body)
			continue
		}
		require.NoError(t, err)
		assert.Equal(t, 3, intent.PromptLength)
		assert.Equal(t, "Chinese (Mandarin)_HK_Flight_Attendant", intent.Voice)
		assert.Equal(t, "wav", intent.OutputFormat)
		assert.Equal(t, 1.0, intent.Speed)
	}
}

func TestContractIntentBackupStream(t *testing.T) {
	for _, body := range []string{`{"n":1}`, `{"n":1,"stream":true}`, `{"partial_images":1}`} {
		c, _ := gin.CreateTestContext(httptest.NewRecorder())
		c.Request = httptest.NewRequest(http.MethodPost, "/v1/images/generations", strings.NewReader(body))
		c.Request.Header.Set("Content-Type", "application/json")
		intent, _, err := contractIntent(c, "openai-images")
		common.CleanupBodyStorage(c)
		require.NoError(t, err)
		require.Equal(t, body != `{"n":1}`, intent.Stream)
	}
}

func TestContractIntentBatchAliases(t *testing.T) {
	for _, tc := range []struct {
		body  string
		count int
	}{{`{"n":2}`, 2}, {`{"batch_size":2}`, 2}, {`{"parameters":{"n":3}}`, 3}, {`{"n":1,"batch_size":2}`, -1}, {`{"n":2,"parameters":{"n":1}}`, -1}} {
		c, _ := gin.CreateTestContext(httptest.NewRecorder())
		c.Request = httptest.NewRequest(http.MethodPost, "/v1/images/generations", strings.NewReader(tc.body))
		c.Request.Header.Set("Content-Type", "application/json")
		intent, _, err := contractIntent(c, "openai-images")
		common.CleanupBodyStorage(c)
		if tc.count < 0 {
			require.Error(t, err)
			continue
		}
		require.NoError(t, err)
		require.Equal(t, tc.count, intent.Outputs)
	}
}

func TestContractEditUsesOriginalRaster(t *testing.T) {
	setupTaskPluginRouteDB(t)
	old := operation_setting.SelfUseModeEnabled
	operation_setting.SelfUseModeEnabled = true
	t.Cleanup(func() { operation_setting.SelfUseModeEnabled = old; model.InvalidatePricingCache() })
	require.NoError(t, model.DB.AutoMigrate(&model.Channel{}, &model.Model{}, &model.Ability{}, &model.Vendor{}))
	const name = "gpt-image-2.6-flare"
	require.NoError(t, model.DB.Create(&model.Model{ModelName: name, Tags: "@mr:catalog:v1=image", Endpoints: `["image-generation","image-edits"]`}).Error)
	ch := model.Channel{Id: 114, Type: constant.ChannelTypeNewAPI, Status: common.ChannelStatusEnabled, Models: name, Group: "default"}
	require.NoError(t, model.DB.Create(&ch).Error)
	require.NoError(t, model.DB.Create(&model.Ability{Model: name, Group: "default", ChannelId: ch.Id, Enabled: true}).Error)
	model.InvalidatePricingCache()
	p, ok := model.ContractPricing(name)
	require.True(t, ok)
	version := p.PublishedContract([]string{"default"}, "default", true).Version
	for _, tc := range []struct {
		body  string
		count int
	}{
		{`{"model":"gpt-image-2.6-flare","prompt":"draw","n":2}`, 2},
		{`{"model":"gpt-image-2.6-flare","prompt":"draw","batch_size":2}`, 2},
		{`{"model":"gpt-image-2.6-flare","prompt":"draw","parameters":{"n":3}}`, 3},
		{`{"model":"gpt-image-2.6-flare","prompt":"draw","input":{"num_outputs":2}}`, 2},
		{`{"model":"gpt-image-2.6-flare","prompt":"draw","parameters":{"sampleCount":3}}`, 3},
	} {
		w := httptest.NewRecorder()
		c, _ := gin.CreateTestContext(w)
		c.Request = httptest.NewRequest(http.MethodPost, "/v1/images/generations", strings.NewReader(tc.body))
		c.Request.Header.Set("Content-Type", "application/json")
		c.Request.Header.Set("X-Magi-Contract-Version", version)
		common.SetContextKey(c, constant.ContextKeyUserGroup, "default")
		require.True(t, applyModelContract(c, name, "default"), w.Body.String())
		req, err := helper.GetAndValidOpenAIImageRequest(c, relayconstant.RelayModeImagesGenerations)
		require.NoError(t, err)
		assert.EqualValues(t, tc.count, *req.N, tc.body)
		common.CleanupBodyStorage(c)
	}
	for _, tc := range []struct {
		w, h         int
		size, want   string
		upload, mask bool
	}{
		{1280, 720, "", "1280x720", false, false}, {1281, 719, "auto", "1280x720", false, false}, {1281, 719, "", "1280x720", true, false},
		{1280, 736, "", "1280x736", false, false}, {1920, 1080, "", "1920x1088", false, false},
		{1280, 720, "1024x1024", "1024x1024", false, false}, {1280, 720, "2K", "2K", false, false},
		{1280, 720, "1281x719", "deny", false, false}, {3000, 350, "", "deny", false, false}, {1281, 719, "", "deny", false, true},
	} {
		t.Run(fmt.Sprintf("%dx%d-%s-%t-%t", tc.w, tc.h, tc.size, tc.upload, tc.mask), func(t *testing.T) {
			var raster, body bytes.Buffer
			require.NoError(t, png.Encode(&raster, image.NewGray(image.Rect(0, 0, tc.w, tc.h))))
			mime := "application/json"
			if tc.upload {
				w := multipart.NewWriter(&body)
				require.NoError(t, w.WriteField("model", name))
				require.NoError(t, w.WriteField("prompt", "edit"))
				file, err := w.CreateFormFile("image", "source.png")
				require.NoError(t, err)
				_, err = file.Write(raster.Bytes())
				require.NoError(t, err)
				require.NoError(t, w.Close())
				mime = w.FormDataContentType()
			} else {
				ref := "data:image/png;base64," + base64.StdEncoding.EncodeToString(raster.Bytes())
				m := map[string]any{"image": ref, "model": name, "prompt": "edit"}
				if tc.h == 736 {
					delete(m, "image")
					m["images"] = []any{map[string]any{"image_url": ref}}
				}
				if tc.size != "" {
					m["size"] = tc.size
				}
				if tc.mask {
					m["mask"] = ref
				}
				data, err := common.Marshal(m)
				require.NoError(t, err)
				body.Write(data)
			}
			w := httptest.NewRecorder()
			c, _ := gin.CreateTestContext(w)
			c.Request = httptest.NewRequest(http.MethodPost, "/v1/images/edits", &body)
			c.Request.Header.Set("Content-Type", mime)
			c.Request.Header.Set("X-Magi-Contract-Version", version)
			common.SetContextKey(c, constant.ContextKeyUserGroup, "default")
			defer common.CleanupBodyStorage(c)
			matched := applyModelContract(c, name, "default")
			if tc.want == "deny" {
				require.False(t, matched)
				require.Equal(t, 400, w.Code)
				return
			}
			require.True(t, matched, w.Body.String())
			req, err := helper.GetAndValidOpenAIImageRequest(c, relayconstant.RelayModeImagesEdits)
			require.NoError(t, err)
			require.Equal(t, tc.want, req.Size)
			if tc.upload {
				converted, err := (&openai.Adaptor{}).ConvertImageRequest(c, &relaycommon.RelayInfo{RelayMode: relayconstant.RelayModeImagesEdits}, *req)
				require.NoError(t, err)
				out := httptest.NewRequest(http.MethodPost, "/v1/images/edits", converted.(*bytes.Buffer))
				out.Header.Set("Content-Type", c.Request.Header.Get("Content-Type"))
				require.NoError(t, out.ParseMultipartForm(1<<20))
				require.Equal(t, []string{tc.want}, out.PostForm["size"])
				require.Len(t, out.MultipartForm.File["image"], 1)
			}
		})
	}
}

func TestContractFixedFrameEdit(t *testing.T) {
	setupTaskPluginRouteDB(t)
	old := operation_setting.SelfUseModeEnabled
	operation_setting.SelfUseModeEnabled = true
	t.Cleanup(func() { operation_setting.SelfUseModeEnabled = old; model.InvalidatePricingCache() })
	require.NoError(t, model.DB.AutoMigrate(&model.Channel{}, &model.Model{}, &model.Ability{}, &model.Vendor{}))
	const id = "gpt-image-1"
	const ratioID = "midjourney-niji-8"
	const compactID = "flux-2-pro"
	for i, name := range []string{id, ratioID, compactID} {
		require.NoError(t, model.DB.Create(&model.Model{ModelName: name, Tags: "@mr:catalog:v1=image", Endpoints: `["image-generation","image-edits"]`}).Error)
		ch := model.Channel{Id: 717 + i, Type: constant.ChannelTypeNewAPI, Status: common.ChannelStatusEnabled, Models: name, Group: "default"}
		require.NoError(t, model.DB.Create(&ch).Error)
		require.NoError(t, model.DB.Create(&model.Ability{Model: name, Group: "default", ChannelId: ch.Id, Enabled: true}).Error)
	}
	model.InvalidatePricingCache()
	for _, tc := range []struct {
		name       string
		w, h       int
		size, want string
		upload     bool
	}{
		{id, 1280, 720, "", "1536x1024", false}, {id, 720, 1280, "auto", "1024x1536", false}, {id, 800, 800, "", "1024x1024", false},
		{id, 1280, 720, "", "1536x1024", true}, {id, 1280, 720, "1024x1024", "1024x1024", false},
		{ratioID, 1280, 720, "", "16:9", false}, {ratioID, 720, 1280, "auto", "9:16", false}, {compactID, 1200, 900, "", "4:3", false},
	} {
		t.Run(fmt.Sprintf("%s-%dx%d-%s-%t", tc.name, tc.w, tc.h, tc.size, tc.upload), func(t *testing.T) {
			path, mode := "/v1/images/edits", relayconstant.RelayModeImagesEdits
			if tc.name != id {
				path, mode = "/v1/images/generations", relayconstant.RelayModeImagesGenerations
			}
			var raster, body bytes.Buffer
			require.NoError(t, png.Encode(&raster, image.NewGray(image.Rect(0, 0, tc.w, tc.h))))
			mime := "application/json"
			if tc.upload {
				writer := multipart.NewWriter(&body)
				require.NoError(t, writer.WriteField("model", tc.name))
				file, err := writer.CreateFormFile("image", "source.png")
				require.NoError(t, err)
				_, err = file.Write(raster.Bytes())
				require.NoError(t, err)
				require.NoError(t, writer.Close())
				mime = writer.FormDataContentType()
			} else {
				input := map[string]any{"image": "data:image/png;base64," + base64.StdEncoding.EncodeToString(raster.Bytes()), "model": tc.name, "prompt": "edit"}
				if tc.size != "" {
					input["size"] = tc.size
				}
				data, err := common.Marshal(input)
				require.NoError(t, err)
				body.Write(data)
			}
			w := httptest.NewRecorder()
			c, _ := gin.CreateTestContext(w)
			defer common.CleanupBodyStorage(c)
			c.Request = httptest.NewRequest(http.MethodPost, path, &body)
			c.Request.Header.Set("Content-Type", mime)
			common.SetContextKey(c, constant.ContextKeyUserGroup, "default")
			require.True(t, applyModelContract(c, tc.name, "default"), w.Body.String())
			req, err := helper.GetAndValidOpenAIImageRequest(c, mode)
			require.NoError(t, err)
			wire, err := (&openai.Adaptor{}).ConvertImageRequest(c, &relaycommon.RelayInfo{RelayMode: mode}, *req)
			require.NoError(t, err)
			if tc.upload {
				out := httptest.NewRequest(http.MethodPost, "/v1/images/edits", wire.(*bytes.Buffer))
				out.Header.Set("Content-Type", c.Request.Header.Get("Content-Type"))
				require.NoError(t, out.ParseMultipartForm(1<<20))
				require.Equal(t, []string{tc.want}, out.PostForm["size"])
				require.Len(t, out.MultipartForm.File["image"], 1)
			} else {
				data, err := common.Marshal(wire)
				require.NoError(t, err)
				var result struct {
					Size  string `json:"size"`
					Ratio string `json:"aspect_ratio"`
				}
				require.NoError(t, common.Unmarshal(data, &result))
				if tc.name == ratioID {
					require.Equal(t, tc.want, result.Ratio)
					require.Empty(t, result.Size)
				} else {
					require.Equal(t, tc.want, result.Size)
					require.Empty(t, result.Ratio)
				}
			}
		})
	}
}

func TestContractIntentImageParameters(t *testing.T) {
	for _, multipartBody := range []bool{false, true} {
		c, _ := gin.CreateTestContext(httptest.NewRecorder())
		var body bytes.Buffer
		fields := map[string]string{"prompt": "图☀", "size": "16:9", "quality": "max", "output_format": "svg", "complexity": "high", "background": "opaque"}
		contentType := "application/json"
		if multipartBody {
			writer := multipart.NewWriter(&body)
			for k, v := range fields {
				require.NoError(t, writer.WriteField(k, v))
			}
			require.NoError(t, writer.WriteField("n", "1"))
			require.NoError(t, writer.Close())
			contentType = writer.FormDataContentType()
		} else {
			raw, err := common.Marshal(fields)
			require.NoError(t, err)
			body.Write(raw[:len(raw)-1])
			body.WriteString(`,"n":1}`)
		}
		c.Request = httptest.NewRequest(http.MethodPost, "/v1/images/generations", &body)
		c.Request.Header.Set("Content-Type", contentType)
		intent, _, err := contractIntent(c, "openai-images")
		require.NoError(t, err)
		common.CleanupBodyStorage(c)
		assert.Equal(t, "16:9", intent.Ratio)
		assert.Equal(t, 2, intent.PromptLength)
		assert.Equal(t, 1, intent.Outputs)
		assert.Equal(t, "max", intent.Quality)
		assert.Equal(t, "svg", intent.OutputFormat)
		assert.Equal(t, "high", intent.Complexity)
		assert.Equal(t, "opaque", intent.Background)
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

func TestContractFilterMixedProductAndStaleClients(t *testing.T) {
	setupTaskPluginRouteDB(t)
	oldCache, oldSelf := common.MemoryCacheEnabled, operation_setting.SelfUseModeEnabled
	common.MemoryCacheEnabled, operation_setting.SelfUseModeEnabled = false, true
	t.Cleanup(func() {
		common.MemoryCacheEnabled, operation_setting.SelfUseModeEnabled = oldCache, oldSelf
		model.InvalidatePricingCache()
	})
	require.NoError(t, model.DB.AutoMigrate(&model.Channel{}, &model.Model{}, &model.Ability{}, &model.Vendor{}))
	const name = "seedream-5-5"
	require.NoError(t, model.DB.Create(&model.Model{ModelName: name, Tags: "@mr:catalog:v1=image"}).Error)
	for i, group := range []string{"default", "default", "weak"} {
		ch := model.Channel{Id: i + 1, Type: constant.ChannelTypeAdvancedCustom, Status: common.ChannelStatusEnabled, Models: name, Group: group}
		config := &kitdto.AdvancedCustomConfig{Routes: []kitdto.AdvancedCustomRoute{{IncomingPath: "/v1/images/generations", UpstreamPath: "/v1/images/generations"}}}
		if i == 0 {
			config.Routes = append(config.Routes, kitdto.AdvancedCustomRoute{IncomingPath: "/v1/images/edits", UpstreamPath: "/v1/images/edits"})
		} else {
			ch.ModelMapping = common.GetPointer(`{"seedream-5-5":"seedream-5.5-官转"}`)
		}
		ch.SetOtherSettings(kitdto.ChannelOtherSettings{AdvancedCustom: config})
		require.NoError(t, model.DB.Create(&ch).Error)
		require.NoError(t, model.DB.Create(&model.Ability{ChannelId: ch.Id, Model: name, Group: group, Enabled: true}).Error)
	}
	model.InvalidatePricingCache()
	p, ok := model.ContractPricing(name)
	require.True(t, ok)
	require.True(t, p.HasContractConflict("openai-images"))
	current := p.ScopedContract([]string{"default"}, "default", console_setting.DocsModelOverride{}, true).Version
	isolated := p.PublishedContract([]string{"weak"}, "default", true).Version
	for _, tc := range []struct {
		group, version, body string
		denied               bool
		status               int
	}{
		{"default", "", `{"prompt":"ok"}`, false, 200}, {"default", current, `{"prompt":"ok"}`, false, 200},
		{"weak", "", `{"prompt":"ok"}`, false, 200}, {"weak", isolated, `{"prompt":"ok","n":2}`, false, 200}, {"weak", current, `{"prompt":"ok"}`, false, 409}, {"default", "old", `{"prompt":"ok"}`, false, 409},
		{"default", current, `{"prompt":"ok"}`, true, 403}, {"default", current, `{"prompt":"ok","n":2}`, false, 400},
	} {
		w := httptest.NewRecorder()
		c, _ := gin.CreateTestContext(w)
		c.Request = httptest.NewRequest(http.MethodPost, "/v1/images/generations", strings.NewReader(tc.body))
		c.Request.Header.Set("Content-Type", "application/json")
		c.Request.Header.Set("X-Magi-Contract-Version", tc.version)
		common.SetContextKey(c, constant.ContextKeyUserGroup, "default")
		if tc.denied {
			common.SetContextKey(c, constant.ContextKeyTokenModelLimitEnabled, true)
			common.SetContextKey(c, constant.ContextKeyTokenModelLimit, map[string]bool{"other": true})
		}
		approved := applyModelContract(c, name, tc.group)
		common.CleanupBodyStorage(c)
		require.Equal(t, tc.status, w.Code, w.Body.String())
		require.Equal(t, tc.status == 200, approved)
		if approved {
			wantID, wantVersion := 1, current
			if tc.group == "weak" {
				wantID, wantVersion = 3, isolated
			}
			require.Equal(t, wantVersion, c.GetString(model.ContractVersionKey))
			for id := 1; id <= 3; id++ {
				match, _ := model.ChannelSatisfiesFilters(&model.Channel{Id: id}, name, service.GetChannelConstraints(c).Filters)
				require.Equal(t, id == wantID, match)
			}
		}
	}
}

func TestContractSplitVideoPinAndWire(t *testing.T) {
	const name = "wan-3.0-受限"
	ch := &model.Channel{Id: 87, Type: constant.ChannelTypeTaskPlugin, ModelMapping: common.GetPointer(`{"wan-3.0-受限":"wan-3.0"}`)}
	ch.SetSetting(kitdto.ChannelSettings{TaskPluginKey: "relay-chipan"})
	engine := gin.New()
	engine.POST("/v1/videos", func(c *gin.Context) {
		t.Cleanup(func() { common.CleanupBodyStorage(c) })
		c.Set(contextKeyTaskPluginEndpointSelection, taskPluginEndpointSelection{Generation: jsplugin.DefaultRegistry.Generation(), Model: name, Channel: ch})
		c.Set(model.ContractVersionKey, "current")
	}, PinTaskPluginEndpoint(), PrepareTaskPluginEndpoint(), func(c *gin.Context) {
		require.Nil(t, SetupContextForSelectedChannel(c, ch, name))
		pinned := c.MustGet(jsplugin.ContextKeyPinnedEndpoint).(jsplugin.PinnedEndpoint)
		require.Equal(t, "relay-chipan", pinned.Plugin.Meta.Key)
		info := &relaycommon.RelayInfo{OriginModelName: name, TaskRelayInfo: &relaycommon.TaskRelayInfo{}, ChannelMeta: &relaycommon.ChannelMeta{ChannelBaseUrl: "https://provider.example", UpstreamModelName: name}}
		require.NoError(t, helper.ModelMappedHelper(c, info, nil))
		adaptor := taskjsplugin.New(pinned.Plugin)
		adaptor.Init(info)
		require.Nil(t, adaptor.ValidateRequestAndSetAction(c, info))
		facts, err := adaptor.ExtractUsageFactsValidated(c, info)
		require.NoError(t, err)
		usage, err := common.Marshal(facts)
		require.NoError(t, err)
		require.JSONEq(t, `{"seconds":5,"resolution":"720p","input_video_seconds":0}`, string(usage))
		wire, err := adaptor.BuildRequestBody(c, info)
		require.NoError(t, err)
		var payload map[string]any
		require.NoError(t, common.DecodeJson(wire, &payload))
		require.Equal(t, "wan-3.0-720p-官", payload["model"])
		require.Equal(t, name, info.OriginModelName)
		c.Status(http.StatusNoContent)
	})
	req := httptest.NewRequest(http.MethodPost, "/v1/videos", strings.NewReader(`{"model":"wan-3.0-受限","magi_contract_version":"current","magi_video_mode":"text","prompt":"demo","seconds":5,"resolution":"720p","aspect_ratio":"16:9"}`))
	req.Header.Set("Content-Type", "application/json")
	rec := httptest.NewRecorder()
	engine.ServeHTTP(rec, req)
	require.Equal(t, http.StatusNoContent, rec.Code, rec.Body.String())
}

func TestContractDoesNotAffectOriginalReceipt(t *testing.T) {
	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	c.Request = httptest.NewRequest(http.MethodGet, "/v1/videos/original", nil)
	require.True(t, applyModelContract(c, "old", "default"))
	require.Empty(t, c.GetString(model.ContractVersionKey))
}
