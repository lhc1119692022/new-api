package relay

import (
	"bytes"
	"cmp"
	"encoding/base64"
	"image"
	"image/png"
	"io"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/MoeForge/moego/ojson"
	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/pkg/billingexpr"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	relayconstant "github.com/QuantumNous/new-api/relay/constant"
	"github.com/QuantumNous/new-api/relay/helper"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/QuantumNous/new-api/relaykit/types"
	"github.com/QuantumNous/new-api/service"
	hosttypes "github.com/QuantumNous/new-api/types"
	"github.com/gin-gonic/gin"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func TestImagePurchaseTierUsesOutboundFields(t *testing.T) {
	for _, tc := range []struct{ target, body, tier string }{
		{"moss-image-sft-1.0", `{"size":"1024x1024"}`, "std"},
		{"moss-image-sft-1.0", `{"size":"1024x1040","prompt_enhance":true}`, "hd_enhance"},
		{"moss-image-sft-1.0", `{"size":"256x288","prompt_enhance":false}`, "std"},
		{"moss-image-sft-1.0", `{"size":"9999999999999999x999999999999999"}`, ""},
		{"seedream-5.5-高速", `{"resolution":"4K"}`, "4k"},
		{"seedream-5.5-高速", `{"resolution":"1.5k"}`, "standard"},
		{"seedream-5.5-高速", `{"size":"4096x2048"}`, ""},
		{"seedream-5.5-高速", `{"size":"2K"}`, "standard"},
		{"seedream-5.5-高速", `{"size":"1024x1024"}`, "standard"},
		{"seedream-5.5-高速", `{}`, ""},
		{"seedream-5.5-高速", `{"size":"auto"}`, ""},
		{"seedream-5.5-高速", `{"size":"16:9"}`, ""},
		{"seedream-5.5-高速", `{"resolution":768}`, "768"},
		{"seedream-5-5", `{"resolution":768}`, ""},
		{"seedream-5-5", `{"size":"2K"}`, "standard"},
		{"seedream-5-5", `{"resolution":"4K"}`, "4k"},
		{"seedream-5.5", `{"size":"4K"}`, "4k"},
		{"seedream-5-5", `{"size":"2816x1584"}`, "standard"},
		{"seedream-5-5", `{"size":"4096x2048"}`, ""},
		{"seedream-5-5", `{"size":"4K","resolution":"unknown"}`, ""},
		{"seedream-5-5", `{}`, ""},
		{"flux-3-image", `{"resolution":"4K"}`, "4k"},
		{"flux-3-image", `{"resolution":768}`, "768"},
		{"flux-3-image", `{}`, "1k"},
		{"gemini-nano-banana-3", `{"resolution":"8K"}`, "8k"},
		{"gemini-nano-banana-3", `{"resolution":"4k"}`, "4k"},
		{"gemini-nano-banana-3", `{"resolution":"2k"}`, "2k"},
		{"gemini-nano-banana-3", `{}`, "1k"},
		{"gemini-nano-banana-3", `{"size":"8K"}`, "8k"},
		{"gemini-nano-banana-3", `{"size":"4096x2048"}`, ""},
		{"nano-banana-3", `{"resolution":"8K"}`, "8k"},
		{"other", `{"resolution":"2k"}`, ""},
	} {
		var fields outboundImageFields
		require.NoError(t, common.UnmarshalJsonStr(tc.body, &fields))
		assert.Equal(t, tc.tier, fields.purchaseTier(tc.target), tc.body)
	}
}

func TestImageTransferActualSettlement(t *testing.T) {
	service.InitHttpClient()
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	require.NoError(t, err)
	require.NoError(t, db.AutoMigrate(&model.User{}, &model.Channel{}, &model.Log{}, &model.QuotaData{}))
	oldDB, oldLog, oldEnabled := model.DB, model.LOG_DB, common.LogConsumeEnabled
	model.DB, model.LOG_DB, common.LogConsumeEnabled = db, db, false
	t.Cleanup(func() {
		model.DB, model.LOG_DB, common.LogConsumeEnabled = oldDB, oldLog, oldEnabled
		conn, _ := db.DB()
		_ = conn.Close()
	})
	const name = "seedream-5-5"
	const path = "/v1/images/generations"
	const expression = `tier("2k",fixed(0.165))*image_count`
	for _, tc := range []struct {
		name, fields string
		units, refs  int
		override     bool
	}{
		{"layers", `"image":"https://cdn.example/a.png","layer_decomposition":true,"layer_decomposition_options":{"max_images":6}`, 6, 1, false},
		{"independent", `"images":["https://cdn.example/a.png","https://cdn.example/b.png"],"n":4`, 4, 2, false},
		{"two without reference", `"n":2`, 2, 0, false},
		{"two with reference", `"image":"https://cdn.example/a.png","n":2`, 2, 1, false},
		{"stale n override", `"image":"https://cdn.example/a.png","n":4`, 4, 1, true},
		{"removed n", `"image":"https://cdn.example/a.png","n":4`, 4, 1, true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			var submissions atomic.Int32
			srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				submissions.Add(1)
				data, err := io.ReadAll(r.Body)
				assert.NoError(t, err)
				assert.Equal(t, "2816x1584", ojson.GetBytes(data, "resolution").String())
				assert.Equal(t, "seedream-5.5-官转", ojson.GetBytes(data, "model").String())
				if tc.name == "layers" {
					assert.EqualValues(t, 6, ojson.GetBytes(data, "provider_options.layer_max_count").Int())
				}
				w.Header().Set("Content-Type", "application/json")
				if tc.units == 2 {
					assert.EqualValues(t, 2, ojson.GetBytes(data, "n").Int())
					_, _ = io.WriteString(w, `{"data":[{"url":"https://cdn.example/result1.png"}]}`)
					return
				}
				_, _ = io.WriteString(w, `{"data":[{"url":"https://cdn.example/result1.png"},{"url":"https://cdn.example/result2.png"}]}`)
			}))
			defer srv.Close()
			rec := httptest.NewRecorder()
			c, _ := gin.CreateTestContext(rec)
			defer common.CleanupBodyStorage(c)
			c.Request = httptest.NewRequest(http.MethodPost, path, strings.NewReader(`{"model":"`+name+`","prompt":"lamp","size":"2816x1584",`+tc.fields+`}`))
			c.Request.Header.Set("Content-Type", "application/json")
			common.SetContextKey(c, constant.ContextKeyChannelType, constant.ChannelTypeAdvancedCustom)
			common.SetContextKey(c, constant.ContextKeyChannelBaseUrl, srv.URL)
			common.SetContextKey(c, constant.ContextKeyChannelKey, "fixture")
			common.SetContextKey(c, constant.ContextKeyOriginalModel, name)
			common.SetContextKey(c, constant.ContextKeyChannelOtherSetting, dto.ChannelOtherSettings{AdvancedCustom: &dto.AdvancedCustomConfig{Routes: []dto.AdvancedCustomRoute{{IncomingPath: path, UpstreamPath: path}}}})
			c.Set("model_mapping", `{"seedream-5-5":"seedream-5.5-官转"}`)
			limits, ok := model.SplitProductLimits(name, "seedream-5.5-官转")
			require.True(t, ok)
			c.Set(model.ContractImageVariantKey, &model.ModelContractVariant{ImageProduct: "seedream-5-5-官转", Capabilities: limits})
			if tc.name == "removed n" {
				common.SetContextKey(c, constant.ContextKeyChannelParamOverride, map[string]any{"operations": []any{map[string]any{"mode": "delete", "path": "n"}}})
			} else if tc.override {
				common.SetContextKey(c, constant.ContextKeyChannelParamOverride, map[string]any{"n": 1})
			}
			req, err := helper.GetAndValidOpenAIImageRequest(c, relayconstant.RelayModeImagesGenerations)
			require.NoError(t, err)
			info := relaycommon.GenRelayInfoImage(c, req)
			bill := &recordedSettlement{}
			info.Billing = bill
			in, err := helper.ResolveImageBillingRequestInput(c, info, billingexpr.RequestInput{})
			require.NoError(t, err)
			info.BillingRequestInput = &in
			info.PriceData = hosttypes.PriceData{GroupRatioInfo: hosttypes.GroupRatioInfo{GroupRatio: 1}}
			info.TieredBillingSnapshot = &billingexpr.BillingSnapshot{BillingMode: "tiered_expr", ExprString: expression, ExprHash: billingexpr.ExprHashString(expression), GroupRatio: 1, QuotaPerUnit: common.QuotaPerUnit, EstimatedImageCount: in.ImageCount}
			apiErr := ImageHelper(c, info)
			if tc.override {
				require.NotNil(t, apiErr)
				require.Equal(t, 409, apiErr.StatusCode)
				require.Zero(t, submissions.Load())
				require.Empty(t, bill.settled)
				return
			}
			require.Nil(t, apiErr)
			require.EqualValues(t, 1, submissions.Load())
			require.Equal(t, tc.units, info.RequestedImageCount())
			receipt := ojson.GetBytes(rec.Body.Bytes(), "image_delivery")
			if tc.units == 2 {
				assert.JSONEq(t, `{"status":"partial","requested":2,"delivered":1}`, receipt.Raw)
				assert.Equal(t, "https://cdn.example/result1.png", ojson.GetBytes(rec.Body.Bytes(), "data.0.url").Str)
				assert.Equal(t, []int{common.QuotaRound((0.165 + float64(tc.refs)*0.04) * common.QuotaPerUnit)}, bill.settled)
				log, ok := common.GetContextKeyType[*model.RecordConsumeLogParams](c, constant.ContextKeyConsumeLog)
				require.True(t, ok)
				assert.Equal(t, 1, log.Other.Snapshot()["image_count"])
				// The transfer provider charged both requested slots even when it delivered one.
				assert.EqualValues(t, 2, ojson.GetBytes([]byte(log.Other.JSONString()), "admin_info.image_purchase_count").Int())
				return
			}
			if tc.name == "layers" {
				assert.False(t, receipt.Exists(), "a layer limit is not a promised output count")
			} else {
				assert.JSONEq(t, `{"status":"partial","requested":4,"delivered":2}`, receipt.Raw)
				assert.Equal(t, "https://cdn.example/result2.png", ojson.GetBytes(rec.Body.Bytes(), "data.1.url").Str)
			}
			require.Equal(t, []int{common.QuotaRound((0.165*2 + float64(tc.refs)*0.04) * common.QuotaPerUnit)}, bill.settled)
			log, ok := common.GetContextKeyType[*model.RecordConsumeLogParams](c, constant.ContextKeyConsumeLog)
			require.True(t, ok)
			other := log.Other.Snapshot()
			require.Equal(t, 2, other["image_count"])
			require.Equal(t, tc.refs, other["reference_image_count"])
			require.Equal(t, "2k", info.ImageCostTier)
		})
	}
}

func TestImageSizeConsumeLog(t *testing.T) {
	service.InitHttpClient()
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	require.NoError(t, err)
	require.NoError(t, db.AutoMigrate(&model.User{}, &model.Channel{}, &model.Log{}, &model.QuotaData{}))
	previousDB, previousLogDB, previousLogConsume := model.DB, model.LOG_DB, common.LogConsumeEnabled
	model.DB, model.LOG_DB, common.LogConsumeEnabled = db, db, false
	t.Cleanup(func() {
		model.DB, model.LOG_DB, common.LogConsumeEnabled = previousDB, previousLogDB, previousLogConsume
	})

	var pngBody bytes.Buffer
	require.NoError(t, png.Encode(&pngBody, image.NewGray(image.Rect(0, 0, 1254, 1254))))
	encoded := base64.StdEncoding.EncodeToString(pngBody.Bytes())
	const imageURL = `{"url":"https://cdn.invalid/foo.png","size":"1254x1254"}`
	inline := `{"b64_json":"data:image/png;base64,` + encoded + `","size":"1024x1024"}`
	for _, tc := range []struct {
		name, requested, override, sent, payload string
		model, costTier                          string
		passThrough, async, removeSize           bool
		actual                                   []string
		unknown                                  int
		mismatch, upstreamMismatch               any
	}{
		{name: "request pricing uses standard seedream preset", model: "seedream-5-5", costTier: "standard", requested: "2816x1584", sent: "2816x1584", payload: imageURL, unknown: 1},
		{name: "request pricing uses final seedream tier", model: "seedream-5-5", costTier: "4k", requested: "2K", override: "4K", sent: "4K", payload: imageURL, unknown: 1},
		{name: "request pricing cannot infer a custom seedream tier", model: "seedream-5-5", requested: "4096x2048", sent: "4096x2048", payload: imageURL, unknown: 1},
		{name: "request pricing counts only saved outputs", model: "gpt-image-2", requested: "1K", sent: "1K", async: true, payload: inline + `,` + inline, actual: []string{"1254x1254", "1254x1254"}},
		{name: "request pricing counts independent outputs once", model: "gpt-image-2", requested: "1K", sent: "1K", payload: imageURL + `,` + imageURL + `,{"revised_prompt":"unused"}`, unknown: 2},
		{name: "unchanged synchronous request", requested: "1024x1024", sent: "1024x1024", payload: inline, actual: []string{"1254x1254"}, mismatch: true, upstreamMismatch: true},
		{name: "asynchronous channel override", requested: "1024x1024", override: "1254x1254", sent: "1254x1254", async: true, payload: inline, actual: []string{"1254x1254"}, mismatch: true, upstreamMismatch: false},
		{name: "deleted size does not inherit request", requested: "1024x1024", removeSize: true, payload: inline, actual: []string{"1254x1254"}, mismatch: true},
		{name: "passthrough ignores override", requested: "1254x1254", override: "1024x1024", sent: "1254x1254", passThrough: true, payload: inline, actual: []string{"1254x1254"}, mismatch: false, upstreamMismatch: false},
		{name: "unknown output is not a match", requested: "1024x1024", sent: "1024x1024", payload: imageURL, unknown: 1},
		{name: "partial output cannot establish match", requested: "1254x1254", sent: "1254x1254", payload: inline + `,{"b64_json":"YQ=="}`, actual: []string{"1254x1254"}, unknown: 1},
		{name: "tier has no pixel comparison", requested: "1K", sent: "1K", payload: inline, actual: []string{"1254x1254"}},
		{name: "unrecognized input is not logged", requested: "not-a-size", sent: "not-a-size", payload: imageURL, unknown: 1},
	} {
		t.Run(tc.name, func(t *testing.T) {
			var submissions atomic.Int32
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				submissions.Add(1)
				body, err := io.ReadAll(r.Body)
				assert.NoError(t, err)
				assert.Equal(t, tc.sent, ojson.GetBytes(body, "size").Str)
				assert.Equal(t, "low", ojson.GetBytes(body, "quality").Str)
				assert.Equal(t, int64(1), ojson.GetBytes(body, "n").Int())
				assert.False(t, ojson.GetBytes(body, "async").Exists())
				w.Header().Set("Content-Type", "application/json")
				_, _ = io.WriteString(w, `{"size":"1024x1024","data":[`+tc.payload+`]}`)
			}))
			t.Cleanup(server.Close)
			rec := httptest.NewRecorder()
			c, _ := gin.CreateTestContext(rec)
			t.Cleanup(func() { common.CleanupBodyStorage(c) })
			name := cmp.Or(tc.model, "gpt-image-2")
			request := `{"model":"` + name + `","prompt":"a cat","n":1,"quality":"low","size":"` + tc.requested + `"}`
			c.Request = httptest.NewRequest(http.MethodPost, "/v1/images/generations", strings.NewReader(request))
			c.Request.Header.Set("Content-Type", "application/json")
			common.SetContextKey(c, constant.ContextKeyChannelType, constant.ChannelTypeOpenAI)
			common.SetContextKey(c, constant.ContextKeyChannelBaseUrl, server.URL)
			common.SetContextKey(c, constant.ContextKeyChannelKey, "fixture-key")
			common.SetContextKey(c, constant.ContextKeyOriginalModel, name)
			common.SetContextKey(c, constant.ContextKeyChannelSetting, dto.ChannelSettings{PassThroughBodyEnabled: tc.passThrough})
			if tc.override != "" || tc.removeSize {
				op := map[string]any{"path": "size", "mode": "delete"}
				if !tc.removeSize {
					op["mode"], op["value"] = "set", tc.override
				}
				common.SetContextKey(c, constant.ContextKeyChannelParamOverride, map[string]any{"operations": []any{op}})
			}
			req, err := helper.GetAndValidOpenAIImageRequest(c, relayconstant.RelayModeImagesGenerations)
			require.NoError(t, err)
			info := &relaycommon.RelayInfo{
				Request: req, OriginModelName: req.Model, RelayMode: relayconstant.RelayModeImagesGenerations,
				RequestURLPath: c.Request.URL.Path, Billing: &imageReservation{limit: 500000},
				PriceData:  hosttypes.PriceData{UsePrice: true, ModelPrice: 0.04, GroupRatioInfo: hosttypes.GroupRatioInfo{GroupRatio: 1}},
				ImageSizes: relaycommon.ImageSizes{Upstream: "512x512", Actual: []string{"512x512"}, Unknown: 2},
			}
			if tc.model != "" {
				const expr = `tier("request", fixed(0.04))`
				info.PriceData.UsePrice = false
				info.TieredBillingSnapshot = &billingexpr.BillingSnapshot{BillingMode: "tiered_expr", ExprString: expr, ExprHash: billingexpr.ExprHashString(expr), GroupRatio: 1, QuotaPerUnit: common.QuotaPerUnit}
			}
			if tc.async {
				common.SetContextKey(c, constant.ContextKeyAsyncImageTaskId, "img_test")
				require.Nil(t, ImageHelperWithDelivery(c, info, func() (int, error) {
					assert.Contains(t, rec.Body.String(), encoded)
					return 1, nil
				}))
			} else {
				require.Nil(t, ImageHelper(c, info))
			}
			assert.Equal(t, int32(1), submissions.Load())
			log, ok := common.GetContextKeyType[*model.RecordConsumeLogParams](c, constant.ContextKeyConsumeLog)
			require.True(t, ok)
			require.NotNil(t, log)
			other := log.Other.Snapshot()
			count := len(tc.actual) + tc.unknown
			if tc.async {
				count = 1 // Only one artifact reached storage.
			}
			assert.Equal(t, count, other["image_count"])
			if tc.model == "" {
				assert.Equal(t, 20000*count, log.Quota)
			} else {
				assert.Equal(t, 20000, log.Quota)
				assert.Equal(t, "request", other["matched_tier"])
			}
			assert.Equal(t, tc.costTier, ojson.Get(log.Other.JSONString(), "admin_info.image_cost_tier").Str)
			assert.NotContains(t, other, "image_cost_tier")
			if tc.requested == "not-a-size" {
				assert.NotContains(t, other, "image_requested_size")
				assert.NotContains(t, other, "image_upstream_size")
			} else {
				assert.Equal(t, tc.requested, other["image_requested_size"])
				if tc.removeSize {
					assert.NotContains(t, other, "image_upstream_size")
				} else {
					assert.Equal(t, tc.sent, other["image_upstream_size"])
				}
			}
			if tc.actual == nil {
				assert.NotContains(t, other, "image_actual_sizes")
			} else {
				assert.Equal(t, tc.actual, other["image_actual_sizes"])
			}
			if tc.unknown > 0 {
				assert.Equal(t, tc.unknown, other["image_unknown_size_count"])
			} else {
				assert.NotContains(t, other, "image_unknown_size_count")
			}
			assert.Equal(t, tc.mismatch, other["image_size_mismatch"])
			assert.Equal(t, tc.upstreamMismatch, other["image_upstream_size_mismatch"])
			assert.NotContains(t, log.Other.JSONString(), encoded)
			assert.NotContains(t, log.Other.JSONString(), "cdn.invalid")
		})
	}
}

func TestImageHelperFollowsAcceptedImage(t *testing.T) {
	service.InitHttpClient()
	previousInterval, previousLogConsume := service.UpstreamImagePollInterval, common.LogConsumeEnabled
	service.UpstreamImagePollInterval, common.LogConsumeEnabled = 5*time.Millisecond, false
	t.Cleanup(func() {
		service.UpstreamImagePollInterval, common.LogConsumeEnabled = previousInterval, previousLogConsume
	})
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	require.NoError(t, err)
	require.NoError(t, db.AutoMigrate(&model.User{}, &model.Channel{}, &model.Log{}, &model.QuotaData{}))
	previousDB, previousLogDB := model.DB, model.LOG_DB
	model.DB, model.LOG_DB = db, db
	t.Cleanup(func() { model.DB, model.LOG_DB = previousDB, previousLogDB })

	const (
		reconciling = `{"status":"reconciling","reason":"synchronous_wait_timeout","safe_to_retry":false,"status_url":"HOST/v1/images/tasks/9"}`
		finished    = `{"created":1730000100,"status":"completed","data":[{"url":"https://cdn.example/late.png"}]}`
	)
	for _, tc := range []struct {
		name string
		// status and accepted are the answer to the order. The task is served
		// at path, with pending first and result after that.
		status                          int
		accepted, path, pending, result string
		wantStatus                      int
		wantError, wantTask             string
	}{
		{name: "finished", status: http.StatusAccepted, accepted: reconciling, result: finished, wantTask: "HOST/v1/images/tasks/9"},
		{name: "200 location only", status: http.StatusOK, accepted: `{"status":"processing"}`, result: finished, wantTask: "/v1/images/tasks/9"},
		{name: "partial success", status: http.StatusOK, accepted: `{"data":[{"status":"failed","error":{"message":"worker lost"},"url":"https://cdn.example/stale.png"},{"url":"https://cdn.example/late.png","image_index":1}],"usage":{"image_count":2}}`},
		{name: "batch still pending", status: http.StatusOK, accepted: `{"task_id":"9","data":[{"status":"failed","url":"https://cdn.example/stale.png"},{"status":"running","url":"https://cdn.example/preview.png"}]}`, result: finished, wantTask: "9"},
		{name: "batch all failed", status: http.StatusOK, accepted: `{"data":[{"status":"failed","url":"https://cdn.example/stale.png"},{"status":"failed","error":{"message":"worker lost"}}]}`, wantStatus: http.StatusBadGateway, wantError: "image"},
		{name: "unsafe corrupt final", status: http.StatusOK, accepted: `{"status":"completed","safe_to_retry":false,"data":[{"b64_json":"!!!!"}]}`, wantStatus: http.StatusBadGateway, wantError: "image"},
		{name: "corrupt after hold", status: http.StatusAccepted, accepted: reconciling, result: `{"status":"completed","data":[{"b64_json":"!!!!"}]}`, wantTask: "HOST/v1/images/tasks/9", wantStatus: http.StatusBadGateway, wantError: "image"},
		{name: "failed", status: http.StatusAccepted, accepted: reconciling, result: `{"status":"failed","error":{"message":"no capacity"}}`, wantStatus: http.StatusBadGateway, wantError: "no capacity", wantTask: "HOST/v1/images/tasks/9"},
		{name: "status on another host", status: http.StatusAccepted, accepted: strings.ReplaceAll(reconciling, "HOST", "https://elsewhere.example"), wantStatus: http.StatusBadGateway, wantError: "returned no image", wantTask: "https://elsewhere.example/v1/images/tasks/9"},
		{name: "relative link in a normal answer", status: http.StatusOK, accepted: `{"id":"img_9","task_id":"img_9","status":"queued","poll_url":"/v1/images/tasks/9"}`, result: finished, wantTask: "img_9"},
		{name: "task ID only, in envelopes", status: http.StatusOK, accepted: `{"code":200,"data":[{"status":"submitted","task_id":"task_9"}]}`,
			path: "/v1/tasks/task_9", pending: `{"code":200,"data":{"status":"processing"}}`,
			result: `{"code":200,"data":{"status":"completed","result":{"images":[{"url":["https://cdn.example/late.png"]}]}}}`, wantTask: "task_9"},
		{name: "order reported as a success", status: http.StatusOK, accepted: `{"status":"success","data":{"task_id":"9"}}`, result: finished, wantTask: "9"},
		{name: "task ID the upstream does not serve", status: http.StatusCreated, accepted: `{"id":"9","status":"processing"}`, path: "/nowhere", wantStatus: http.StatusBadGateway, wantError: "could not be queried", wantTask: "9"},
		{name: "finished without an image", status: http.StatusOK, accepted: `{"task_id":"9","status":"pending","poll_url":"/v1/images/tasks/9"}`, result: `{"status":"succeeded","data":[]}`, wantStatus: http.StatusBadGateway, wantError: "without an image", wantTask: "9"},
		{name: "ordinary image that also has an ID", status: http.StatusOK, accepted: `{"id":"9","task_id":"9","data":[{"url":"https://cdn.example/late.png"}]}`},
		{name: "synchronous wrapped result", status: http.StatusOK, accepted: `{"status":"completed","result":{"images":["https://cdn.example/late.png"]}}`},
		{name: "created with final image", status: http.StatusCreated, accepted: finished},
		{name: "large wrapped final image", status: http.StatusCreated, accepted: `{"status":"completed","result":{"images":["https://cdn.example/late.png"]},"padding":"` + strings.Repeat("a", 270000) + `"}`},
		{name: "large preview while running", status: http.StatusOK, accepted: `{"task_id":"9","status":"processing","data":[{"b64_json":"` + strings.Repeat("YQAA", 68000) + `"}]}`, result: finished, wantTask: "9"},
		{name: "accepted with bare ID", status: http.StatusAccepted, accepted: `{"id":"9"}`, result: finished, wantTask: "9"},
		{name: "accepted with temporary error", status: http.StatusAccepted, accepted: `{"task_id":"9","error":{"message":"queued with delay"}}`, result: finished, wantTask: "9"},
		{name: "preview while running", status: http.StatusOK, accepted: `{"task_id":"9","status":"processing","data":[{"url":"https://cdn.example/preview.png"}]}`, result: finished, wantTask: "9"},
		{name: "failed response with stale image", status: http.StatusOK, accepted: `{"status":"failed","error":{"message":"worker lost"},"data":[{"url":"https://cdn.example/preview.png"}]}`, wantStatus: http.StatusBadGateway, wantError: "worker lost"},
		{name: "explicit failed order without ID", status: http.StatusOK, accepted: `{"data":{"status":"failed","error":{"message":"no capacity"}},"message":"ok"}`, wantStatus: http.StatusBadGateway, wantError: "no capacity"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			var submissions, polls atomic.Int32
			var server *httptest.Server
			server = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				w.Header().Set("Content-Type", "application/json")
				if r.Method == http.MethodPost {
					submissions.Add(1)
					if tc.name == "200 location only" {
						w.Header().Set("Location", "/v1/images/tasks/9")
					}
					w.WriteHeader(tc.status)
					_, _ = io.WriteString(w, strings.ReplaceAll(tc.accepted, "HOST", server.URL))
					return
				}
				assert.Equal(t, "Bearer test-key", r.Header.Get("Authorization"))
				if r.URL.Path != cmp.Or(tc.path, "/v1/images/tasks/9") {
					w.WriteHeader(http.StatusNotFound)
					_, _ = io.WriteString(w, `{"message":"no such route"}`)
					return
				}
				if polls.Add(1) == 1 {
					_, _ = io.WriteString(w, cmp.Or(tc.pending, `{"status":"reconciling"}`))
					return
				}
				_, _ = io.WriteString(w, tc.result)
			}))
			defer server.Close()

			rec := httptest.NewRecorder()
			c, _ := gin.CreateTestContext(rec)
			c.Request = httptest.NewRequest(http.MethodPost, "/v1/images/generations", strings.NewReader(`{"model":"gpt-image-1","prompt":"a cat"}`))
			c.Request.Header.Set("Content-Type", "application/json")
			common.SetContextKey(c, constant.ContextKeyChannelType, constant.ChannelTypeOpenAI)
			common.SetContextKey(c, constant.ContextKeyChannelBaseUrl, server.URL)
			common.SetContextKey(c, constant.ContextKeyChannelKey, "test-key")
			common.SetContextKey(c, constant.ContextKeyOriginalModel, "gpt-image-1")
			req, err := helper.GetAndValidOpenAIImageRequest(c, relayconstant.RelayModeImagesGenerations)
			require.NoError(t, err)
			info := &relaycommon.RelayInfo{
				Request:         req,
				OriginModelName: "gpt-image-1",
				RelayMode:       relayconstant.RelayModeImagesGenerations,
				RequestURLPath:  c.Request.URL.Path,
				Billing:         &imageReservation{limit: 500000},
				PriceData:       hosttypes.PriceData{UsePrice: true, ModelPrice: 0.04, GroupRatioInfo: hosttypes.GroupRatioInfo{GroupRatio: 1}},
			}
			apiErr := ImageHelper(c, info)
			assert.Equal(t, int32(1), submissions.Load(), "the accepted image is not ordered again")
			assert.Equal(t, strings.ReplaceAll(tc.wantTask, "HOST", server.URL), common.GetContextKeyString(c, constant.ContextKeyUpstreamImageTaskId))
			if tc.wantStatus == 0 {
				require.Nil(t, apiErr)
				assert.Equal(t, http.StatusOK, rec.Code)
				assert.Contains(t, rec.Body.String(), "https://cdn.example/late.png")
				if tc.name == "partial success" {
					assert.NotContains(t, rec.Body.String(), "stale.png")
					assert.Contains(t, rec.Body.String(), `"image_index":1`)
					assert.Contains(t, rec.Body.String(), `"usage"`)
					assert.Equal(t, float64(1), info.PriceData.OtherRatios()["n"])
				}
				return
			}
			require.NotNil(t, apiErr)
			assert.Equal(t, tc.wantStatus, apiErr.StatusCode)
			assert.Contains(t, apiErr.Error(), tc.wantError)
			if tc.name == "unsafe corrupt final" || tc.name == "corrupt after hold" {
				assert.Equal(t, "stop", service.DecideRelayRetry(c, apiErr, 2).Action)
			}
			assert.Empty(t, rec.Body.String())
			if tc.result == "" {
				assert.Zero(t, polls.Load())
			}
		})
	}
}

func TestFollowUpstreamImageTaskExpandedFormatsAndSkipRetry(t *testing.T) {
	service.InitHttpClient()
	prevInterval := service.UpstreamImagePollInterval
	service.UpstreamImagePollInterval = 5 * time.Millisecond
	t.Cleanup(func() { service.UpstreamImagePollInterval = prevInterval })

	pngBytes := []byte{
		0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
		0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
		0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
		0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4,
		0x89, 0x00, 0x00, 0x00, 0x0a, 0x49, 0x44, 0x41,
		0x54, 0x78, 0x9c, 0x63, 0x00, 0x01, 0x00, 0x00,
		0x05, 0x00, 0x01, 0x0d, 0x0a, 0x2d, 0xb4, 0x00,
		0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae,
		0x42, 0x60, 0x82,
	}

	t.Run("202 empty body with Location and binary image poll", func(t *testing.T) {
		var server *httptest.Server
		server = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if r.Method == http.MethodPost {
				w.Header().Set("Location", "/v1/media/tasks/bin-1")
				w.WriteHeader(http.StatusAccepted)
				return
			}
			w.Header().Set("Content-Type", "image/png")
			_, _ = w.Write(pngBytes)
		}))
		defer server.Close()
		c, _ := gin.CreateTestContext(httptest.NewRecorder())
		c.Request = httptest.NewRequest(http.MethodPost, "/v1/images/generations", nil)
		common.SetContextKey(c, constant.ContextKeyUpstreamRequestOrigin, server.URL)
		info := &relaycommon.RelayInfo{RelayMode: relayconstant.RelayModeImagesGenerations, ChannelMeta: &relaycommon.ChannelMeta{ApiType: constant.APITypeOpenAI, ApiKey: "k"}}
		req, _ := http.NewRequest(http.MethodPost, server.URL+"/v1/images/generations", nil)
		initResp := &http.Response{StatusCode: http.StatusAccepted, Header: http.Header{"Location": {"/v1/media/tasks/bin-1"}}, Body: io.NopCloser(strings.NewReader("")), Request: req}
		out, apiErr := service.FollowUpstreamImageTask(c, info, initResp)
		require.Nil(t, apiErr)
		require.NotNil(t, out)
		body, err := io.ReadAll(out.Body)
		require.NoError(t, err)
		assert.Contains(t, string(body), `"b64_json"`)
		assert.True(t, common.GetContextKeyBool(c, constant.ContextKeyUpstreamAsync))
	})

	t.Run("Google LRO done false then done true", func(t *testing.T) {
		var polls atomic.Int32
		server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			w.Header().Set("Content-Type", "application/json")
			if r.URL.Path != "/v1beta/operations/op-1" {
				w.WriteHeader(http.StatusNotFound)
				return
			}
			if polls.Add(1) == 1 {
				_, _ = io.WriteString(w, `{"name":"operations/op-1","done":false}`)
				return
			}
			_, _ = io.WriteString(w, `{"name":"operations/op-1","done":true,"response":{"candidates":[{"content":{"parts":[{"inlineData":{"mimeType":"image/png","data":"aGVsbG8="}}]}}]}}`)
		}))
		defer server.Close()
		c, _ := gin.CreateTestContext(httptest.NewRecorder())
		c.Request = httptest.NewRequest(http.MethodPost, "/v1beta/models/gemini-nano-banana-3:generateContent", nil)
		common.SetContextKey(c, constant.ContextKeyUpstreamRequestOrigin, server.URL)
		info := &relaycommon.RelayInfo{RelayFormat: types.RelayFormatGemini, ChannelMeta: &relaycommon.ChannelMeta{ApiType: constant.APITypeGemini, ApiKey: "k"}}
		req, _ := http.NewRequest(http.MethodPost, server.URL+"/v1beta/models/gemini-nano-banana-3:generateContent", nil)
		initResp := &http.Response{StatusCode: http.StatusOK, Header: http.Header{"Content-Type": {"application/json"}}, Body: io.NopCloser(strings.NewReader(`{"name":"operations/op-1","done":false}`)), Request: req}
		out, apiErr := service.FollowUpstreamImageTask(c, info, initResp)
		require.Nil(t, apiErr)
		body, err := io.ReadAll(out.Body)
		require.NoError(t, err)
		assert.Contains(t, string(body), `"candidates"`)
		assert.Equal(t, "operations/op-1", common.GetContextKeyString(c, constant.ContextKeyUpstreamImageTaskId))
	})

	t.Run("guessed /v1/media/tasks path and explicit terminal failed vs skip-retry", func(t *testing.T) {
		server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			w.Header().Set("Content-Type", "application/json")
			if r.URL.Path != "/v1/media/tasks/studio_1" {
				w.WriteHeader(http.StatusNotFound)
				return
			}
			_, _ = io.WriteString(w, `{"status":"failed","error":{"message":"transient worker crash"}}`)
		}))
		defer server.Close()
		c, _ := gin.CreateTestContext(httptest.NewRecorder())
		c.Request = httptest.NewRequest(http.MethodPost, "/v1/images/edits", nil)
		common.SetContextKey(c, constant.ContextKeyUpstreamRequestOrigin, server.URL)
		info := &relaycommon.RelayInfo{RelayMode: relayconstant.RelayModeImagesEdits, ChannelMeta: &relaycommon.ChannelMeta{ApiType: constant.APITypeOpenAI, ApiKey: "k"}}
		req, _ := http.NewRequest(http.MethodPost, server.URL+"/v1/images/edits", nil)

		// Without safe_to_retry:false, explicit terminal failure may retry another channel.
		respRetry := &http.Response{StatusCode: http.StatusAccepted, Header: http.Header{"Content-Type": {"application/json"}}, Body: io.NopCloser(strings.NewReader(`{"id":"studio_1","status":"queued"}`)), Request: req}
		_, errRetry := service.FollowUpstreamImageTask(c, info, respRetry)
		require.NotNil(t, errRetry)
		assert.False(t, types.IsSkipRetryError(errRetry))

		// With safe_to_retry:false / reconciliation hold, must NOT retry another channel.
		respHold := &http.Response{StatusCode: http.StatusAccepted, Header: http.Header{"Content-Type": {"application/json"}}, Body: io.NopCloser(strings.NewReader(`{"id":"studio_1","status":"reconciling","safe_to_retry":false,"reconciliation":{"outcome":"hold"},"gateway_media":{"delivery":"unconfirmed"}}`)), Request: req}
		_, errHold := service.FollowUpstreamImageTask(c, info, respHold)
		require.NotNil(t, errHold)
		assert.True(t, types.IsSkipRetryError(errHold))
	})

	t.Run("cross-host status URL returns SkipRetry without polling", func(t *testing.T) {
		c, _ := gin.CreateTestContext(httptest.NewRecorder())
		c.Request = httptest.NewRequest(http.MethodPost, "/v1/images/edits", nil)
		common.SetContextKey(c, constant.ContextKeyUpstreamRequestOrigin, "https://upstream.example")
		info := &relaycommon.RelayInfo{RelayMode: relayconstant.RelayModeImagesEdits, ChannelMeta: &relaycommon.ChannelMeta{ApiType: constant.APITypeOpenAI, ApiKey: "k"}}
		req, _ := http.NewRequest(http.MethodPost, "https://upstream.example/v1/images/edits", nil)
		initResp := &http.Response{StatusCode: http.StatusAccepted, Header: http.Header{"Content-Type": {"application/json"}}, Body: io.NopCloser(strings.NewReader(`{"status":"reconciling","status_url":"https://other.example/tasks/1"}`)), Request: req}
		_, apiErr := service.FollowUpstreamImageTask(c, info, initResp)
		require.NotNil(t, apiErr)
		assert.True(t, types.IsSkipRetryError(apiErr))
	})

	t.Run("chat completion image payload is returned unchanged", func(t *testing.T) {
		c, _ := gin.CreateTestContext(httptest.NewRecorder())
		c.Request = httptest.NewRequest(http.MethodPost, "/v1/chat/completions", nil)
		common.SetContextKey(c, constant.ContextKeyUpstreamRequestOrigin, "https://upstream.example")
		info := &relaycommon.RelayInfo{RelayMode: relayconstant.RelayModeChatCompletions, ChannelMeta: &relaycommon.ChannelMeta{ApiType: constant.APITypeOpenAI, ApiKey: "k"}}
		raw := `{"id":"chatcmpl-1","choices":[{"message":{"role":"assistant","content":"![img](https://cdn.example/a.png)"}}]}`
		initResp := &http.Response{StatusCode: http.StatusOK, Header: http.Header{"Content-Type": {"application/json"}}, Body: io.NopCloser(strings.NewReader(raw))}
		out, apiErr := service.FollowUpstreamImageTask(c, info, initResp)
		require.Nil(t, apiErr)
		body, err := io.ReadAll(out.Body)
		require.NoError(t, err)
		assert.Equal(t, raw, string(body))
		assert.False(t, common.GetContextKeyBool(c, constant.ContextKeyUpstreamAsync))
	})
}

func TestImagePollFailureAndRecovery(t *testing.T) {
	service.InitHttpClient()
	prevInterval := service.UpstreamImagePollInterval
	service.UpstreamImagePollInterval = 0
	t.Cleanup(func() { service.UpstreamImagePollInterval = prevInterval })
	for _, tc := range []struct {
		name, first, code string
		status            int
		stop              bool
	}{
		{"temporary read failure", `{"error":{"message":"busy"}}`, "", 503, false},
		{"query timeout", `{"message":"timeout"}`, "", 408, false},
		{"query forbidden", `{"error":{"code":"forbidden","type":"query_denied","message":"not allowed https://example.com/?signature=private"}}`, "forbidden", 403, true},
		{"query missing", `{"error":{"code":"missing","type":"query_denied","message":"not found"}}`, "missing", 404, true},
		{"throttle is not task failure", `{"status":"error","error":{"message":"slow down"}}`, "", 429, false},
		{"query error with HTTP success", `{"error":{"message":"query busy"}}`, "", 200, false},
		{"failed different task", `{"task_id":"other","status":"failed","error":{"message":"not this task"}}`, "", 200, false},
		{"completed different task", `{"task_id":"other","status":"done","data":[{"url":"https://cdn.example/wrong.png"}]}`, "", 200, false},
		{"mismatched bare ID", `{"id":"other","status":"completed","data":[{"url":"https://cdn.example/wrong.png"}]}`, "", 200, false},
		{"type-only policy refusal", `{"status":"failed","error":{"type":"content_policy_violation","message":"refused"}}`, string(types.ErrorCodeBadResponseStatusCode), 200, true},
		{"reported failure on server error", `{"task_id":"9","status":"failed","error":{"code":"no_capacity","type":"worker_error","message":"capacity exhausted"}}`, "no_capacity", 503, false},
		{"policy in nested code", `{"data":{"status":"failed","error":{"code":"content_policy_violation","message":"refused"}}}`, "content_policy_violation", 200, true},
		{"unsafe failure", `{"status":"failed","safe_to_retry":false,"error":{"code":"channel:busy","message":"busy"}}`, string(types.ErrorCodeBadResponseStatusCode), 200, true},
		{"unconfirmed on transient query", `{"safe_to_retry":false,"error":{"message":"busy"}}`, "worker_failed", 503, true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			var polls atomic.Int32
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				assert.Equal(t, http.MethodGet, r.Method)
				assert.Equal(t, "/task/9", r.URL.Path)
				w.Header().Set("Content-Type", "application/json")
				if polls.Add(1) == 1 {
					w.WriteHeader(tc.status)
					_, _ = io.WriteString(w, tc.first)
					return
				}
				if tc.code == "worker_failed" {
					_, _ = io.WriteString(w, `{"status":"failed","error":{"code":"worker_failed","message":"failed"}}`)
					return
				}
				_, _ = io.WriteString(w, `{"status":"done","data":[{"url":"https://cdn.example/final.png"}]}`)
			}))
			defer server.Close()
			c, _ := gin.CreateTestContext(httptest.NewRecorder())
			c.Request = httptest.NewRequest(http.MethodPost, "/v1/images/generations", nil)
			common.SetContextKey(c, constant.ContextKeyUpstreamRequestOrigin, server.URL)
			info := &relaycommon.RelayInfo{RelayMode: relayconstant.RelayModeImagesGenerations, ChannelMeta: &relaycommon.ChannelMeta{ApiType: constant.APITypeOpenAI, ChannelId: 31}}
			resp := &http.Response{StatusCode: 202, Header: http.Header{"Location": {"/task/9?signature=private"}}, Body: io.NopCloser(strings.NewReader(`{"task_id":"9","status":"queued"}`))}
			out, apiErr := service.FollowUpstreamImageTask(c, info, resp)
			if tc.code == "" {
				require.Nil(t, apiErr)
				require.NotNil(t, out)
				defer out.Body.Close()
				body, err := io.ReadAll(out.Body)
				require.NoError(t, err)
				assert.Contains(t, string(body), "final.png")
				assert.EqualValues(t, 2, polls.Load())
				events := service.RequestPolicy(c).Events()
				require.NotEmpty(t, events)
				assert.True(t, slices.ContainsFunc(events, func(event service.PolicyEvent) bool {
					return event.ChannelID == 31 && event.Status == tc.status && event.Decision.Action == "poll_retry" && event.Poll == 1
				}))
				assert.Equal(t, "completed", events[len(events)-1].Decision.Reason)
				assert.Equal(t, 2, events[len(events)-1].Poll)
				return
			}
			require.NotNil(t, apiErr)
			assert.Nil(t, out)
			assert.Equal(t, tc.code, string(apiErr.GetErrorCode()))
			assert.Equal(t, tc.stop, types.IsSkipRetryError(apiErr))
			if tc.stop {
				assert.Equal(t, "stop", service.DecideRelayRetry(c, apiErr, 2).Action)
			}
			if tc.status == 403 || tc.status == 404 {
				events := service.RequestPolicy(c).Events()
				require.NotEmpty(t, events)
				last := events[len(events)-1]
				assert.Equal(t, tc.status, last.Status)
				assert.Equal(t, tc.code, last.ErrorCode)
				assert.Equal(t, "query_denied", last.ErrorType)
				assert.Contains(t, last.ErrorDetail, "not ")
				assert.NotContains(t, last.ErrorDetail, "private")
				assert.EqualValues(t, 1, polls.Load())
			}
			if tc.code == "no_capacity" {
				events := service.RequestPolicy(c).Events()
				require.NotEmpty(t, events)
				assert.Equal(t, "failed", events[len(events)-1].Decision.Reason)
				assert.Equal(t, tc.status, events[len(events)-1].Status, "retain the actual upstream HTTP status")
				assert.Equal(t, http.StatusBadGateway, apiErr.StatusCode, "routing uses the normalized error")
				assert.Equal(t, "worker_error", apiErr.ToOpenAIError().Type)
				assert.Equal(t, "capacity exhausted", apiErr.Error())
				assert.EqualValues(t, 1, polls.Load())
			}
			if tc.code == "content_policy_violation" || tc.name == "type-only policy refusal" {
				assert.Equal(t, http.StatusBadRequest, apiErr.StatusCode)
				assert.True(t, service.ClassifyChannelAttemptOutcome(c, apiErr).Ignore)
			}
		})
	}
}

func TestImageHelperDisableImageStreamEndToEnd(t *testing.T) {
	gin.SetMode(gin.TestMode)
	service.InitHttpClient()

	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	require.NoError(t, err)
	require.NoError(t, db.AutoMigrate(&model.User{}, &model.Channel{}, &model.Log{}, &model.QuotaData{}))

	oldDB := model.DB
	oldLogDB := model.LOG_DB
	oldLogConsume := common.LogConsumeEnabled
	model.DB = db
	model.LOG_DB = db
	common.LogConsumeEnabled = false
	t.Cleanup(func() {
		model.DB = oldDB
		model.LOG_DB = oldLogDB
		common.LogConsumeEnabled = oldLogConsume
	})

	t.Run("non-passthrough JSON strips stream and partial_images and converts JSON to SSE", func(t *testing.T) {
		var upstreamBody []byte
		var upstreamAccept string
		server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			var err error
			upstreamBody, err = io.ReadAll(r.Body)
			require.NoError(t, err)
			upstreamAccept = r.Header.Get("Accept")
			w.Header().Set("Content-Type", "application/json")
			w.WriteHeader(http.StatusOK)
			_, _ = io.WriteString(w, `{"created":1730000100,"data":[{"url":"https://cdn.example/out.png","revised_prompt":"golden cat"}]}`)
		}))
		defer server.Close()

		rec := httptest.NewRecorder()
		c, _ := gin.CreateTestContext(rec)
		rawReq := `{"model":"gpt-image-1","prompt":"a cat","stream":true,"partial_images":2,"async":false,"quality":"high"}`
		c.Request = httptest.NewRequest(http.MethodPost, "/v1/images/generations", strings.NewReader(rawReq))
		c.Request.Header.Set("Content-Type", "application/json")
		c.Request.Header.Set("Accept", "text/event-stream")
		common.SetContextKey(c, constant.ContextKeyChannelType, constant.ChannelTypeOpenAI)
		common.SetContextKey(c, constant.ContextKeyChannelBaseUrl, server.URL)
		common.SetContextKey(c, constant.ContextKeyChannelKey, "test-key")
		common.SetContextKey(c, constant.ContextKeyOriginalModel, "gpt-image-1")
		common.SetContextKey(c, constant.ContextKeyChannelSetting, dto.ChannelSettings{
			DisableImageStream: true,
		})

		req, err := helper.GetAndValidOpenAIImageRequest(c, relayconstant.RelayModeImagesGenerations)
		require.NoError(t, err)
		info := &relaycommon.RelayInfo{
			Request:         req,
			OriginModelName: "gpt-image-1",
			RelayMode:       relayconstant.RelayModeImagesGenerations,
			RequestURLPath:  c.Request.URL.Path,
			IsStream:        true,
			DisablePing:     true,
			Billing:         &imageReservation{limit: 500000},
			PriceData:       hosttypes.PriceData{UsePrice: true, ModelPrice: 0.04, GroupRatioInfo: hosttypes.GroupRatioInfo{GroupRatio: 1}},
		}

		apiErr := ImageHelper(c, info)
		require.Nil(t, apiErr)
		assert.True(t, info.IsStream)
		assert.Equal(t, "application/json", upstreamAccept)
		assert.False(t, ojson.GetBytes(upstreamBody, "stream").Exists(), string(upstreamBody))
		assert.False(t, ojson.GetBytes(upstreamBody, "partial_images").Exists(), string(upstreamBody))
		assert.False(t, ojson.GetBytes(upstreamBody, "async").Exists(), string(upstreamBody))
		assert.Equal(t, "high", ojson.GetBytes(upstreamBody, "quality").String())

		assert.Contains(t, rec.Header().Get("Content-Type"), "text/event-stream")
		assert.Contains(t, rec.Body.String(), "event: image_generation.completed")
		assert.Contains(t, rec.Body.String(), `"url":"https://cdn.example/out.png"`)
		assert.Contains(t, rec.Body.String(), "data: [DONE]")
	})

	t.Run("passthrough JSON strips stream, partial_images, async and preserves custom fields", func(t *testing.T) {
		var upstreamBody []byte
		var upstreamAccept string
		server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			var err error
			upstreamBody, err = io.ReadAll(r.Body)
			require.NoError(t, err)
			upstreamAccept = r.Header.Get("Accept")
			w.Header().Set("Content-Type", "application/json")
			w.WriteHeader(http.StatusOK)
			_, _ = io.WriteString(w, `{"created":1730000101,"data":[{"url":"https://cdn.example/pt.png"}]}`)
		}))
		defer server.Close()

		rec := httptest.NewRecorder()
		c, _ := gin.CreateTestContext(rec)
		rawReq := `{"model":"gpt-image-1","prompt":"a cat","custom_keep":"ok","stream":true,"partial_images":3,"async":false,"size":"1024x1024"}`
		c.Request = httptest.NewRequest(http.MethodPost, "/v1/images/generations", strings.NewReader(rawReq))
		c.Request.Header.Set("Content-Type", "application/json")
		common.SetContextKey(c, constant.ContextKeyChannelType, constant.ChannelTypeOpenAI)
		common.SetContextKey(c, constant.ContextKeyChannelBaseUrl, server.URL)
		common.SetContextKey(c, constant.ContextKeyChannelKey, "test-key")
		common.SetContextKey(c, constant.ContextKeyOriginalModel, "gpt-image-1")
		common.SetContextKey(c, constant.ContextKeyChannelSetting, dto.ChannelSettings{
			PassThroughBodyEnabled: true,
			DisableImageStream:     true,
		})

		req, err := helper.GetAndValidOpenAIImageRequest(c, relayconstant.RelayModeImagesGenerations)
		require.NoError(t, err)
		info := &relaycommon.RelayInfo{
			Request:         req,
			OriginModelName: "gpt-image-1",
			RelayMode:       relayconstant.RelayModeImagesGenerations,
			RequestURLPath:  c.Request.URL.Path,
			IsStream:        true,
			DisablePing:     true,
			Billing:         &imageReservation{limit: 500000},
			PriceData:       hosttypes.PriceData{UsePrice: true, ModelPrice: 0.04, GroupRatioInfo: hosttypes.GroupRatioInfo{GroupRatio: 1}},
		}

		apiErr := ImageHelper(c, info)
		require.Nil(t, apiErr)
		assert.True(t, info.IsStream)
		assert.Empty(t, upstreamAccept)
		assert.Equal(t, `{"model":"gpt-image-1","prompt":"a cat","custom_keep":"ok","size":"1024x1024"}`, string(upstreamBody))
		assert.Contains(t, rec.Body.String(), "event: image_generation.completed")
		assert.Contains(t, rec.Body.String(), "data: [DONE]")
	})

	t.Run("passthrough JSON strips async false even when disable_image_stream is false", func(t *testing.T) {
		var upstreamBody []byte
		server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			var err error
			upstreamBody, err = io.ReadAll(r.Body)
			require.NoError(t, err)
			w.Header().Set("Content-Type", "application/json")
			w.WriteHeader(http.StatusOK)
			_, _ = io.WriteString(w, `{"created":1730000102,"data":[{"url":"https://cdn.example/sync.png"}]}`)
		}))
		defer server.Close()

		rec := httptest.NewRecorder()
		c, _ := gin.CreateTestContext(rec)
		rawReq := `{"model":"gpt-image-1","prompt":"a cat","async":false,"stream":true}`
		c.Request = httptest.NewRequest(http.MethodPost, "/v1/images/generations", strings.NewReader(rawReq))
		c.Request.Header.Set("Content-Type", "application/json")
		common.SetContextKey(c, constant.ContextKeyChannelType, constant.ChannelTypeOpenAI)
		common.SetContextKey(c, constant.ContextKeyChannelBaseUrl, server.URL)
		common.SetContextKey(c, constant.ContextKeyChannelKey, "test-key")
		common.SetContextKey(c, constant.ContextKeyOriginalModel, "gpt-image-1")
		common.SetContextKey(c, constant.ContextKeyChannelSetting, dto.ChannelSettings{
			PassThroughBodyEnabled: true,
			DisableImageStream:     false,
		})

		req, err := helper.GetAndValidOpenAIImageRequest(c, relayconstant.RelayModeImagesGenerations)
		require.NoError(t, err)
		info := &relaycommon.RelayInfo{
			Request:         req,
			OriginModelName: "gpt-image-1",
			RelayMode:       relayconstant.RelayModeImagesGenerations,
			RequestURLPath:  c.Request.URL.Path,
			IsStream:        true,
			DisablePing:     true,
			Billing:         &imageReservation{limit: 500000},
			PriceData:       hosttypes.PriceData{UsePrice: true, ModelPrice: 0.04, GroupRatioInfo: hosttypes.GroupRatioInfo{GroupRatio: 1}},
		}

		apiErr := ImageHelper(c, info)
		require.Nil(t, apiErr)
		assert.False(t, ojson.GetBytes(upstreamBody, "async").Exists(), string(upstreamBody))
		assert.True(t, ojson.GetBytes(upstreamBody, "stream").Bool(), string(upstreamBody))
	})

	t.Run("passthrough multipart strips stream, partial_images, async and preserves all files", func(t *testing.T) {
		var upstreamBody []byte
		var upstreamContentType string
		var upstreamAccept string
		server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			var err error
			upstreamBody, err = io.ReadAll(r.Body)
			require.NoError(t, err)
			upstreamContentType = r.Header.Get("Content-Type")
			upstreamAccept = r.Header.Get("Accept")
			w.Header().Set("Content-Type", "application/json")
			w.WriteHeader(http.StatusOK)
			_, _ = io.WriteString(w, `{"created":1730000103,"data":[{"url":"https://cdn.example/edit.png"}]}`)
		}))
		defer server.Close()

		var formBuf bytes.Buffer
		writer := multipart.NewWriter(&formBuf)
		require.NoError(t, writer.WriteField("model", "gpt-image-1"))
		require.NoError(t, writer.WriteField("prompt", "make it sunny"))
		require.NoError(t, writer.WriteField("size", "1024x1024"))
		require.NoError(t, writer.WriteField("stream", "true"))
		require.NoError(t, writer.WriteField("partial_images", "2"))
		require.NoError(t, writer.WriteField("async", "false"))
		require.NoError(t, writer.WriteField("custom_field", "keep-me"))
		for _, img := range []struct {
			field, name, content string
		}{
			{field: "image[]", name: "first.png", content: "png-one"},
			{field: "image[]", name: "second.png", content: "png-two"},
			{field: "mask", name: "mask.png", content: "png-mask"},
			{field: "markup", name: "markup.png", content: "png-markup"},
		} {
			part, err := writer.CreateFormFile(img.field, img.name)
			require.NoError(t, err)
			_, err = part.Write([]byte(img.content))
			require.NoError(t, err)
		}
		require.NoError(t, writer.Close())

		rec := httptest.NewRecorder()
		c, _ := gin.CreateTestContext(rec)
		c.Request = httptest.NewRequest(http.MethodPost, "/v1/images/edits", bytes.NewReader(formBuf.Bytes()))
		c.Request.Header.Set("Content-Type", writer.FormDataContentType())
		c.Request.Header.Set("Accept", "text/event-stream")
		common.SetContextKey(c, constant.ContextKeyChannelType, constant.ChannelTypeOpenAI)
		common.SetContextKey(c, constant.ContextKeyChannelBaseUrl, server.URL)
		common.SetContextKey(c, constant.ContextKeyChannelKey, "test-key")
		common.SetContextKey(c, constant.ContextKeyOriginalModel, "gpt-image-1")
		common.SetContextKey(c, constant.ContextKeyChannelSetting, dto.ChannelSettings{
			PassThroughBodyEnabled: true,
			DisableImageStream:     true,
		})

		req, err := helper.GetAndValidOpenAIImageRequest(c, relayconstant.RelayModeImagesEdits)
		require.NoError(t, err)
		info := &relaycommon.RelayInfo{
			Request:         req,
			OriginModelName: "gpt-image-1",
			RelayMode:       relayconstant.RelayModeImagesEdits,
			RequestURLPath:  c.Request.URL.Path,
			IsStream:        true,
			DisablePing:     true,
			Billing:         &imageReservation{limit: 500000},
			PriceData:       hosttypes.PriceData{UsePrice: true, ModelPrice: 0.04, GroupRatioInfo: hosttypes.GroupRatioInfo{GroupRatio: 1}},
		}

		apiErr := ImageHelper(c, info)
		require.Nil(t, apiErr)
		assert.True(t, info.IsStream)
		assert.Equal(t, "application/json", upstreamAccept)

		parsedReq := httptest.NewRequest(http.MethodPost, "/v1/images/edits", bytes.NewReader(upstreamBody))
		parsedReq.Header.Set("Content-Type", upstreamContentType)
		require.NoError(t, parsedReq.ParseMultipartForm(32<<20))

		assert.False(t, parsedReq.PostForm.Has("stream"))
		assert.False(t, parsedReq.PostForm.Has("partial_images"))
		assert.False(t, parsedReq.PostForm.Has("async"))
		assert.Equal(t, "make it sunny", parsedReq.PostForm.Get("prompt"))
		assert.Equal(t, "1024x1024", parsedReq.PostForm.Get("size"))
		assert.Equal(t, relaycommon.ImageSizes{Requested: "1024x1024", Upstream: "1024x1024", Unknown: 1}, info.ImageSizes)
		assert.Equal(t, "keep-me", parsedReq.PostForm.Get("custom_field"))
		require.Len(t, parsedReq.MultipartForm.File["image[]"], 2)
		require.Len(t, parsedReq.MultipartForm.File["mask"], 1)
		require.Len(t, parsedReq.MultipartForm.File["markup"], 1)

		f0, err := parsedReq.MultipartForm.File["image[]"][0].Open()
		require.NoError(t, err)
		b0, err := io.ReadAll(f0)
		require.NoError(t, err)
		_ = f0.Close()
		assert.Equal(t, "png-one", string(b0))

		assert.Contains(t, rec.Header().Get("Content-Type"), "text/event-stream")
		assert.Contains(t, rec.Body.String(), "event: image_generation.completed")
		assert.Contains(t, rec.Body.String(), `"url":"https://cdn.example/edit.png"`)
		assert.Contains(t, rec.Body.String(), "data: [DONE]")
	})

	t.Run("preserves original multipart boundary across retry to passthrough channel", func(t *testing.T) {
		var attempt atomic.Int32
		var secondBody []byte
		var secondCT string
		server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if attempt.Add(1) == 1 {
				w.Header().Set("Content-Type", "application/json")
				w.WriteHeader(http.StatusBadGateway)
				_, _ = io.WriteString(w, `{"error":{"message":"temporary upstream failure","type":"upstream_error"}}`)
				return
			}
			var err error
			secondBody, err = io.ReadAll(r.Body)
			require.NoError(t, err)
			secondCT = r.Header.Get("Content-Type")
			w.Header().Set("Content-Type", "application/json")
			w.WriteHeader(http.StatusOK)
			_, _ = io.WriteString(w, `{"created":1730000104,"data":[{"url":"https://cdn.example/retry-edit.png"}]}`)
		}))
		defer server.Close()

		var formBuf bytes.Buffer
		writer := multipart.NewWriter(&formBuf)
		require.NoError(t, writer.WriteField("model", "gpt-image-1"))
		require.NoError(t, writer.WriteField("prompt", "keep boundary"))
		part, err := writer.CreateFormFile("image", "orig.png")
		require.NoError(t, err)
		_, err = part.Write([]byte("orig-png-bytes"))
		require.NoError(t, err)
		require.NoError(t, writer.Close())
		origCT := writer.FormDataContentType()

		rec := httptest.NewRecorder()
		c, _ := gin.CreateTestContext(rec)
		c.Request = httptest.NewRequest(http.MethodPost, "/v1/images/edits", bytes.NewReader(formBuf.Bytes()))
		c.Request.Header.Set("Content-Type", origCT)
		common.SetContextKey(c, constant.ContextKeyChannelType, constant.ChannelTypeOpenAI)
		common.SetContextKey(c, constant.ContextKeyChannelBaseUrl, server.URL)
		common.SetContextKey(c, constant.ContextKeyChannelKey, "test-key")
		common.SetContextKey(c, constant.ContextKeyOriginalModel, "gpt-image-1")
		common.SetContextKey(c, constant.ContextKeyChannelSetting, dto.ChannelSettings{
			PassThroughBodyEnabled: false,
		})

		req, err := helper.GetAndValidOpenAIImageRequest(c, relayconstant.RelayModeImagesEdits)
		require.NoError(t, err)
		info1 := &relaycommon.RelayInfo{
			Request:         req,
			OriginModelName: "gpt-image-1",
			RelayMode:       relayconstant.RelayModeImagesEdits,
			RequestURLPath:  c.Request.URL.Path,
			Billing:         &imageReservation{limit: 500000},
			PriceData:       hosttypes.PriceData{UsePrice: true, ModelPrice: 0.04, GroupRatioInfo: hosttypes.GroupRatioInfo{GroupRatio: 1}},
		}
		apiErr := ImageHelper(c, info1)
		require.NotNil(t, apiErr)
		assert.Equal(t, http.StatusBadGateway, apiErr.StatusCode)
		assert.NotEqual(t, origCT, c.Request.Header.Get("Content-Type"), "non-passthrough attempt overwrites Content-Type")

		// Simulate retry onto a passthrough channel using the replayable body storage.
		storage, err := common.GetBodyStorage(c)
		require.NoError(t, err)
		c.Request.Body = io.NopCloser(storage)
		common.SetContextKey(c, constant.ContextKeyChannelSetting, dto.ChannelSettings{
			PassThroughBodyEnabled: true,
		})
		info2 := &relaycommon.RelayInfo{
			Request:         req,
			OriginModelName: "gpt-image-1",
			RelayMode:       relayconstant.RelayModeImagesEdits,
			RequestURLPath:  c.Request.URL.Path,
			Billing:         &imageReservation{limit: 500000},
			PriceData:       hosttypes.PriceData{UsePrice: true, ModelPrice: 0.04, GroupRatioInfo: hosttypes.GroupRatioInfo{GroupRatio: 1}},
		}
		apiErr = ImageHelper(c, info2)
		require.Nil(t, apiErr)
		assert.Equal(t, origCT, secondCT)

		parsedReq := httptest.NewRequest(http.MethodPost, "/v1/images/edits", bytes.NewReader(secondBody))
		parsedReq.Header.Set("Content-Type", secondCT)
		require.NoError(t, parsedReq.ParseMultipartForm(32<<20))
		assert.Equal(t, "keep boundary", parsedReq.PostForm.Get("prompt"))
		require.Len(t, parsedReq.MultipartForm.File["image"], 1)
	})
}
