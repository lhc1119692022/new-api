package controller

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"io"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/MoeForge/moego/ojson"
	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/i18n"
	"github.com/QuantumNous/new-api/middleware"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/relay/channel/gemini"
	"github.com/QuantumNous/new-api/relay/channel/jimeng"
	"github.com/QuantumNous/new-api/relay/channel/minimax"
	"github.com/QuantumNous/new-api/relay/channel/openai"
	"github.com/QuantumNous/new-api/relay/channel/zhipu_4v"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	relayconstant "github.com/QuantumNous/new-api/relay/constant"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/QuantumNous/new-api/relaykit/types"
	"github.com/QuantumNous/new-api/service"
	"github.com/QuantumNous/new-api/setting/config"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"github.com/QuantumNous/new-api/setting/ratio_setting"
	"github.com/QuantumNous/new-api/setting/system_setting"
	"github.com/gin-gonic/gin"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func setupAsyncImageTestDB(t *testing.T) {
	t.Helper()
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	require.NoError(t, err)
	require.NoError(t, db.AutoMigrate(&model.Task{}, &model.MediaRelayObject{}, &model.MediaDailyTraffic{}, &model.MediaTrafficOverride{}))

	oldDB := model.DB
	oldSecret := common.CryptoSecret
	oldServerAddr := system_setting.ServerAddress
	oldTaskPublic := system_setting.TaskPublicAddress

	model.DB = db
	common.CryptoSecret = "test-crypto-secret-for-image-tasks"
	system_setting.ServerAddress = "https://magirouter.example"
	system_setting.TaskPublicAddress = ""
	t.Setenv("IMAGE_ARTIFACT_DIR", t.TempDir())

	t.Cleanup(func() {
		model.DB = oldDB
		common.CryptoSecret = oldSecret
		system_setting.ServerAddress = oldServerAddr
		system_setting.TaskPublicAddress = oldTaskPublic
	})
}

func TestIsAsyncImageRequest(t *testing.T) {
	gin.SetMode(gin.TestMode)

	cases := []struct {
		name   string
		target string
		header string
		want   bool
	}{
		{name: "query true", target: "/v1/images/edits?async=true", want: true},
		{name: "query 1", target: "/v1/images/generations?async=1", want: true},
		{name: "header true", target: "/v1/images/edits", header: "true", want: true},
		{name: "query false", target: "/v1/images/edits?async=false", want: false},
		{name: "default sync", target: "/v1/images/edits", want: false},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			recorder := httptest.NewRecorder()
			ctx, _ := gin.CreateTestContext(recorder)
			ctx.Request = httptest.NewRequest(http.MethodPost, tc.target, nil)
			if tc.header != "" {
				ctx.Request.Header.Set("X-Async", tc.header)
			}
			assert.Equal(t, tc.want, IsAsyncImageRequest(ctx))
		})
	}

	t.Run("json body async true and false keep body replayable", func(t *testing.T) {
		for _, tc := range []struct {
			name string
			body string
			want bool
		}{
			{name: "json async true", body: `{"model":"gpt-image-1","prompt":"cat","async":true}`, want: true},
			{name: "json async false", body: `{"model":"gpt-image-1","prompt":"cat","async":false}`, want: false},
			{name: "json async string ignored", body: `{"model":"gpt-image-1","prompt":"cat","async":"true"}`, want: false},
			{name: "json array ignored", body: `[{"async":true}]`, want: false},
		} {
			t.Run(tc.name, func(t *testing.T) {
				ctx, _ := gin.CreateTestContext(httptest.NewRecorder())
				ctx.Request = httptest.NewRequest(http.MethodPost, "/v1/images/generations", strings.NewReader(tc.body))
				ctx.Request.Header.Set("Content-Type", "application/json")
				t.Cleanup(func() { common.CleanupBodyStorage(ctx) })

				assert.Equal(t, tc.want, IsAsyncImageRequest(ctx))

				storage, err := common.GetBodyStorage(ctx)
				require.NoError(t, err)
				storedBytes, err := storage.Bytes()
				require.NoError(t, err)
				assert.Equal(t, tc.body, string(storedBytes))

				directBytes, err := io.ReadAll(ctx.Request.Body)
				require.NoError(t, err)
				assert.Equal(t, tc.body, string(directBytes))
			})
		}
	})

	t.Run("disk-backed json body async check stays safe and replayable", func(t *testing.T) {
		previous := common.GetDiskCacheConfig()
		common.SetDiskCacheConfig(common.DiskCacheConfig{Enabled: true, ThresholdMB: 0, MaxSizeMB: 16, Path: t.TempDir()})
		t.Cleanup(func() { common.SetDiskCacheConfig(previous) })

		for _, tc := range []struct {
			name string
			body string
			want bool
		}{
			{name: "disk true", body: `{"model":"gpt-image-1","prompt":"disk cat","async":true}`, want: true},
			{name: "disk false", body: `{"model":"gpt-image-1","prompt":"disk cat","async":false}`, want: false},
		} {
			t.Run(tc.name, func(t *testing.T) {
				ctx, _ := gin.CreateTestContext(httptest.NewRecorder())
				ctx.Request = httptest.NewRequest(http.MethodPost, "/v1/images/generations", strings.NewReader(tc.body))
				ctx.Request.Header.Set("Content-Type", "application/json")
				t.Cleanup(func() { common.CleanupBodyStorage(ctx) })

				assert.Equal(t, tc.want, IsAsyncImageRequest(ctx))

				storage, err := common.GetBodyStorage(ctx)
				require.NoError(t, err)
				assert.True(t, storage.IsDisk())
				raw, err := storage.Bytes()
				require.NoError(t, err)
				assert.Equal(t, tc.body, string(raw))
			})
		}
	})

	t.Run("multipart form async field stays reusable", func(t *testing.T) {
		for _, tc := range []struct {
			name  string
			async string
			want  bool
		}{
			{name: "multipart true", async: "true", want: true},
			{name: "multipart 1", async: "1", want: true},
			{name: "multipart false", async: "false", want: false},
		} {
			t.Run(tc.name, func(t *testing.T) {
				var buf bytes.Buffer
				writer := multipart.NewWriter(&buf)
				require.NoError(t, writer.WriteField("model", "gpt-image-1"))
				require.NoError(t, writer.WriteField("prompt", "edit me"))
				require.NoError(t, writer.WriteField("async", tc.async))
				part, err := writer.CreateFormFile("image", "in.png")
				require.NoError(t, err)
				_, err = part.Write([]byte("png-data"))
				require.NoError(t, err)
				require.NoError(t, writer.Close())

				ctx, _ := gin.CreateTestContext(httptest.NewRecorder())
				ctx.Request = httptest.NewRequest(http.MethodPost, "/v1/images/edits", bytes.NewReader(buf.Bytes()))
				ctx.Request.Header.Set("Content-Type", writer.FormDataContentType())
				t.Cleanup(func() { common.CleanupBodyStorage(ctx) })

				assert.Equal(t, tc.want, IsAsyncImageRequest(ctx))

				form, err := common.ParseMultipartFormReusable(ctx)
				require.NoError(t, err)
				assert.Equal(t, "edit me", form.Value["prompt"][0])
				require.Len(t, form.File["image"], 1)
			})
		}
	})
}

func TestSnapshotAsyncImageRequestSanitizesPayload(t *testing.T) {
	gin.SetMode(gin.TestMode)

	t.Run("json snapshot strips async, stream, partial_images and sse accept header", func(t *testing.T) {
		raw := `{"model":"gpt-image-1","prompt":"sunset","async":true,"stream":true,"partial_images":2,"size":"1024x1024"}`
		ctx, _ := gin.CreateTestContext(httptest.NewRecorder())
		ctx.Request = httptest.NewRequest(http.MethodPost, "/v1/images/generations?async=true&keep=1", strings.NewReader(raw))
		ctx.Request.Header.Set("Content-Type", "application/json")
		ctx.Request.Header.Set("Accept", "text/event-stream")
		ctx.Request.Header.Set("X-Async", "true")
		ctx.Set(common.KeyRequestBody, []byte(raw))
		ctx.Set("custom_key", "kept")

		snap, err := snapshotAsyncImageRequest(ctx, []byte(raw))
		require.NoError(t, err)
		assert.Equal(t, "/v1/images/generations?keep=1", snap.rawURL)
		assert.Equal(t, "application/json", snap.headers.Get("Accept"))
		assert.Empty(t, snap.headers.Get("X-Async"))
		assert.Equal(t, `{"model":"gpt-image-1","prompt":"sunset","size":"1024x1024"}`, string(snap.body))
		assert.NotContains(t, snap.keys, common.KeyRequestBody)
		assert.Equal(t, "kept", snap.keys["custom_key"])
	})

	t.Run("multipart snapshot strips async, stream, partial_images and stays parseable in background context", func(t *testing.T) {
		var buf bytes.Buffer
		writer := multipart.NewWriter(&buf)
		require.NoError(t, writer.WriteField("model", "gpt-image-1"))
		require.NoError(t, writer.WriteField("prompt", "recolor sky"))
		require.NoError(t, writer.WriteField("async", "true"))
		require.NoError(t, writer.WriteField("stream", "true"))
		require.NoError(t, writer.WriteField("partial_images", "3"))
		part, err := writer.CreateFormFile("image", "sky.png")
		require.NoError(t, err)
		_, err = part.Write([]byte("sky-bytes"))
		require.NoError(t, err)
		maskPart, err := writer.CreateFormFile("mask", "mask.png")
		require.NoError(t, err)
		_, err = maskPart.Write([]byte("mask-bytes"))
		require.NoError(t, err)
		require.NoError(t, writer.Close())

		ctx, _ := gin.CreateTestContext(httptest.NewRecorder())
		ctx.Request = httptest.NewRequest(http.MethodPost, "/v1/images/edits?async=1", bytes.NewReader(buf.Bytes()))
		ctx.Request.Header.Set("Content-Type", writer.FormDataContentType())
		t.Cleanup(func() { common.CleanupBodyStorage(ctx) })
		form, err := common.ParseMultipartFormReusable(ctx)
		require.NoError(t, err)
		ctx.Request.MultipartForm = form

		snap, err := snapshotAsyncImageRequest(ctx, buf.Bytes())
		require.NoError(t, err)
		assert.Equal(t, "/v1/images/edits", snap.rawURL)
		assert.NotContains(t, snap.keys, "_original_multipart_ct")

		bgCtx, _ := newAsyncImageBackgroundContext(context.Background(), snap, "img_mp_test")
		t.Cleanup(func() { common.CleanupBodyStorage(bgCtx) })
		replayedForm, err := common.ParseMultipartFormReusable(bgCtx)
		require.NoError(t, err)
		assert.Empty(t, replayedForm.Value["async"])
		assert.Empty(t, replayedForm.Value["stream"])
		assert.Empty(t, replayedForm.Value["partial_images"])
		assert.Equal(t, []string{"recolor sky"}, replayedForm.Value["prompt"])
		require.Len(t, replayedForm.File["image"], 1)
		require.Len(t, replayedForm.File["mask"], 1)
		f, err := replayedForm.File["image"][0].Open()
		require.NoError(t, err)
		b, err := io.ReadAll(f)
		require.NoError(t, err)
		_ = f.Close()
		assert.Equal(t, "sky-bytes", string(b))
	})
}

func TestRelayAsyncImageSubmitReturnsPollURLAndStripsUpstreamFlags(t *testing.T) {
	gin.SetMode(gin.TestMode)
	service.InitHttpClient()
	setupAsyncImageTestDB(t)
	// SQLite :memory: creates an unrelated empty schema on each connection.
	// The refund worker and the test must observe the same wallet.
	walletDB, err := model.DB.DB()
	require.NoError(t, err)
	walletDB.SetMaxOpenConns(1)
	require.NoError(t, model.DB.AutoMigrate(&model.User{}, &model.UserSubscription{}, &model.Channel{}, &model.Ability{}, &model.Token{}, &model.Option{}, &model.Log{}, &model.QuotaData{}))

	oldLogDB := model.LOG_DB
	oldLogConsume, oldLogError := common.LogConsumeEnabled, constant.ErrorLogEnabled
	oldMemoryCache := common.MemoryCacheEnabled
	oldRedisEnabled := common.RedisEnabled
	oldModelPrices := ratio_setting.ModelPrice2JSONString()
	model.LOG_DB = model.DB
	common.LogConsumeEnabled, constant.ErrorLogEnabled = true, true
	common.MemoryCacheEnabled = true
	common.RedisEnabled = false
	require.NoError(t, ratio_setting.UpdateModelPriceByJSONString(`{"gpt-image-1":0.04}`))
	t.Cleanup(func() {
		model.LOG_DB = oldLogDB
		common.LogConsumeEnabled, constant.ErrorLogEnabled = oldLogConsume, oldLogError
		common.MemoryCacheEnabled = oldMemoryCache
		common.RedisEnabled = oldRedisEnabled
		_ = ratio_setting.UpdateModelPriceByJSONString(oldModelPrices)
	})

	oldOptions := config.GlobalConfig.ExportAllConfigs()
	t.Cleanup(func() { require.NoError(t, config.GlobalConfig.LoadFromDB(oldOptions)) })
	require.NoError(t, config.GlobalConfig.LoadFromDB(map[string]string{
		"billing_setting.billing_mode":    `{"gpt-image-1":"tiered_expr"}`,
		"billing_setting.billing_expr":    `{"gpt-image-1":"tier(\"image\", fixed(0.138)) * image_count"}`,
		"group_ratio_setting.group_ratio": `{"default":1}`,
		"quota_setting.trust_quota_usd":   "0",
	}))
	var upstreamBody []byte
	var upstreamPath string
	var upstreamAccept string
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var err error
		upstreamBody, err = io.ReadAll(r.Body)
		require.NoError(t, err)
		upstreamPath = r.URL.RequestURI()
		upstreamAccept = r.Header.Get("Accept")
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusOK)
		if ojson.GetBytes(upstreamBody, "prompt").Str == "failed" {
			_, _ = io.WriteString(w, `{"data":[{"b64_json":"!!!!"}]}`)
			return
		}
		_, _ = io.WriteString(w, `{"created":1730000200,"data":[{"url":"https://cdn.example/async-done.png"},{"url":"https://cdn.example/second.png"},{"b64_json":"invalid!!"},{"b64_json":"invalid!!"},{"b64_json":"invalid!!"}]}`)
	}))
	defer server.Close()

	require.NoError(t, model.DB.Create(&model.User{
		Id:       6,
		Username: "async-user",
		Status:   common.UserStatusEnabled,
		Quota:    10_000_000,
		Group:    "default",
	}).Error)
	channel := &model.Channel{
		Id:      42,
		Type:    constant.ChannelTypeOpenAI,
		Key:     "test-upstream-key",
		BaseURL: &server.URL,
		Status:  common.ChannelStatusEnabled,
		Name:    "openai-passthrough-async",
		Models:  "gpt-image-1",
		Group:   "default",
	}
	channel.SetSetting(dto.ChannelSettings{PassThroughBodyEnabled: true})
	require.NoError(t, model.DB.Create(channel).Error)
	require.NoError(t, model.DB.Create(&model.Ability{
		Group:     "default",
		Model:     "gpt-image-1",
		ChannelId: 42,
		Enabled:   true,
	}).Error)
	model.InitChannelCache()

	for _, prompt := range []string{"neon city", "failed"} {
		t.Run(prompt, func(t *testing.T) {
			before, err := model.GetUserQuota(6, true)
			require.NoError(t, err)
			raw := `{"model":"gpt-image-1","prompt":"` + prompt + `","n":4,"async":true,"stream":true,"partial_images":2,"size":"1024x1024"}`
			rec := httptest.NewRecorder()
			ctx, _ := gin.CreateTestContext(rec)
			ctx.Request = httptest.NewRequest(http.MethodPost, "/v1/images/generations", strings.NewReader(raw))
			ctx.Request.Header.Set("Content-Type", "application/json")
			ctx.Request.Header.Set("Accept", "text/event-stream")
			ctx.Set("id", 6)
			ctx.Set("group", "default")
			ctx.Set("token_group", "default")
			ctx.Set("token_unlimited_quota", true)
			ctx.Set("channel_id", 42)
			ctx.Set("channel_type", constant.ChannelTypeOpenAI)
			ctx.Set("channel_name", channel.Name)
			ctx.Set("channel_key", channel.Key)
			ctx.Set("base_url", server.URL)
			ctx.Set("channel_setting", channel.GetSetting())
			ctx.Set("original_model", "gpt-image-1")
			t.Cleanup(func() { common.CleanupBodyStorage(ctx) })

			require.True(t, IsAsyncImageRequest(ctx))
			RelayAsyncImage(ctx)
			require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())

			var submitResp struct {
				ID             string `json:"id"`
				TaskID         string `json:"task_id"`
				Status         string `json:"status"`
				Model          string `json:"model"`
				CreatedAt      int64  `json:"created_at"`
				PollURL        string `json:"poll_url"`
				PollIntervalMs int    `json:"poll_interval_ms"`
			}
			require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &submitResp))
			assert.NotEmpty(t, submitResp.ID)
			assert.Equal(t, submitResp.ID, submitResp.TaskID)
			assert.Equal(t, "queued", submitResp.Status)
			assert.Equal(t, "gpt-image-1", submitResp.Model)
			assert.Positive(t, submitResp.CreatedAt)
			assert.Equal(t, "/v1/images/tasks/"+submitResp.TaskID, submitResp.PollURL)
			assert.Equal(t, 2000, submitResp.PollIntervalMs)

			waitCtx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
			defer cancel()
			require.NoError(t, ShutdownAsyncImageTasks(waitCtx))

			assert.Equal(t, "/v1/images/generations", upstreamPath)
			assert.Equal(t, "application/json", upstreamAccept)
			assert.False(t, ojson.GetBytes(upstreamBody, "async").Exists(), string(upstreamBody))
			assert.False(t, ojson.GetBytes(upstreamBody, "stream").Exists(), string(upstreamBody))
			assert.False(t, ojson.GetBytes(upstreamBody, "partial_images").Exists(), string(upstreamBody))
			assert.Equal(t, "1024x1024", ojson.GetBytes(upstreamBody, "size").String())

			var stored model.Task
			require.NoError(t, model.DB.Where("task_id = ?", submitResp.TaskID).First(&stored).Error)
			assert.EqualValues(t, 4, ojson.GetBytes(upstreamBody, "n").Int())
			require.NoError(t, service.WaitPendingBillingRefunds(waitCtx))
			want := 138000
			if prompt == "failed" {
				assert.EqualValues(t, model.TaskStatusFailure, stored.Status)
				want = 0
			} else {
				assert.EqualValues(t, model.TaskStatusSuccess, stored.Status)
				result, err := service.ParseOpenAIImageTaskResult(&stored)
				require.NoError(t, err)
				require.Len(t, result.Images, 2)
				assert.JSONEq(t, `{"status":"partial","requested":4,"delivered":2}`, ojson.GetBytes(stored.Data, "image_delivery").Raw)
			}
			balance, err := model.GetUserQuota(6, true)
			require.NoError(t, err)
			assert.Equal(t, want, stored.Quota)
			assert.Equal(t, want, before-balance, "only deliverable images are payable")
			var logs []model.Log
			require.NoError(t, model.LOG_DB.Where("user_id = ? AND other LIKE ?", 6, "%"+submitResp.TaskID+"%").Find(&logs).Error)
			require.Len(t, logs, 1, "one final record per public task")
			assert.Equal(t, submitResp.TaskID, ojson.Get(logs[0].Other, "task_id").Str)
			assert.True(t, ojson.Get(logs[0].Other, "is_task").Bool(), "errors and deliveries must both retain async mode")
			assert.Equal(t, want, logs[0].Quota)
			if prompt == "failed" {
				assert.Equal(t, model.LogTypeError, logs[0].Type)
			} else {
				assert.Equal(t, model.LogTypeConsume, logs[0].Type)
			}
		})
	}
}

func setupImageBillingGroups(t *testing.T) {
	t.Helper()
	ratios := ratio_setting.GroupRatio2JSONString()
	managed := ratio_setting.UserManagementGroups2JSONString()
	t.Cleanup(func() {
		assert.NoError(t, ratio_setting.UpdateGroupRatioByJSONString(ratios))
		assert.NoError(t, ratio_setting.UpdateUserManagementGroupsByJSONString(managed))
	})
	require.NoError(t, ratio_setting.UpdateGroupRatioByJSONString(`{"image-line":1,"「生图」专线":1.2,"members":1}`))
	require.NoError(t, ratio_setting.UpdateUserManagementGroupsByJSONString(`{"members":"member tier"}`))
}

func TestImageGroupHeaderReflectsFinalAttempt(t *testing.T) {
	setupImageBillingGroups(t)
	rec := httptest.NewRecorder()
	ctx, _ := gin.CreateTestContext(rec)
	const header = "X-MagiRouter-Group"
	setBillingGroupHeader(ctx, "image-line")
	assert.Equal(t, "image-line", rec.Header().Get(header))
	setBillingGroupHeader(ctx, "「生图」专线")
	assert.Equal(t, "%E3%80%8C%E7%94%9F%E5%9B%BE%E3%80%8D%E4%B8%93%E7%BA%BF", rec.Header().Get(header))
	for _, group := range []string{"auto", "", "members", "default", "custom channel"} {
		setBillingGroupHeader(ctx, "image-line")
		setBillingGroupHeader(ctx, group)
		assert.Empty(t, rec.Header().Get(header), group)
	}
}

func TestImageTaskQueryDatabaseMatrix(t *testing.T) {
	gin.SetMode(gin.TestMode)
	require.NoError(t, i18n.Init())
	oldSecret, oldErrorLog := common.CryptoSecret, constant.ErrorLogEnabled
	common.CryptoSecret, constant.ErrorLogEnabled = "image-task-query-matrix", true
	t.Cleanup(func() { common.CryptoSecret, constant.ErrorLogEnabled = oldSecret, oldErrorLog })
	for _, dialect := range []struct{ kind, env string }{{"sqlite", ""}, {"mysql", "TEST_MYSQL_DSN"}, {"postgres", "TEST_POSTGRES_DSN"}} {
		t.Run(dialect.kind, func(t *testing.T) {
			dsn := os.Getenv(dialect.env)
			if dialect.env != "" && dsn == "" {
				t.Skipf("%s not configured", dialect.env)
			}
			db := modelManagementDB(t, dialect.kind, dsn)
			require.NoError(t, db.AutoMigrate(&model.Token{}, &model.Task{}, &model.Log{}))
			user := model.User{Username: "query-owner", Status: common.UserStatusEnabled, Group: "default", Quota: 450, UsedQuota: 50}
			require.NoError(t, db.Create(&user).Error)
			owner := model.Token{UserId: user.Id, Key: "imageowner", Status: common.TokenStatusEnabled, RemainQuota: 50, ExpiredTime: -1}
			peer := model.Token{UserId: user.Id, Key: "otherkey", Status: common.TokenStatusEnabled, RemainQuota: 50, ExpiredTime: -1}
			require.NoError(t, owner.Insert())
			require.NoError(t, peer.Insert())
			reserved, err := model.TryReserveTokenQuota(owner.Id, owner.Key, 50, false)
			require.NoError(t, err)
			require.True(t, reserved)
			task := model.Task{
				TaskID: "img_paid", Platform: constant.TaskPlatformOpenAIImage, UserId: user.Id, Group: user.Group,
				Status: model.TaskStatusSuccess, ChannelId: 155, Quota: 50,
				Properties:  model.Properties{OriginModelName: "gpt-image-2"},
				PrivateData: model.TaskPrivateData{TokenId: owner.Id, Execution: &model.TaskExecutionSnapshot{RequestID: "req-paid"}},
			}
			require.NoError(t, task.Insert())
			require.NoError(t, db.Create(&model.Log{Type: model.LogTypeConsume, UserId: user.Id, TokenId: owner.Id,
				CreatedAt: common.GetTimestamp(), Quota: task.Quota, RequestId: "req-paid"}).Error)
			engine := gin.New()
			engine.GET("/v1/images/tasks/:task_id", middleware.RequestId(), middleware.ImageTaskQueryAuth(), GetOpenAIImageTask)
			query := func(key string) *httptest.ResponseRecorder {
				req := httptest.NewRequest(http.MethodGet, "/v1/images/tasks/"+task.TaskID, nil)
				req.Header.Set("Authorization", "Bearer sk-"+key)
				rec := httptest.NewRecorder()
				engine.ServeHTTP(rec, req)
				return rec
			}
			assert.Equal(t, http.StatusNotFound, query(peer.Key).Code)
			// The result is temporarily unavailable. Each real GET has its own
			// error event, but no additional billable request or channel attempt.
			var ids []string
			for range 2 {
				rec := query(owner.Key)
				require.Equal(t, http.StatusInternalServerError, rec.Code)
				ids = append(ids, rec.Header().Get(common.RequestIdKey))
			}
			assert.NotEqual(t, ids[0], ids[1])
			task.SetData(service.OpenAIImageTaskResult{Created: 123, Images: []service.OpenAIImageArtifact{{Key: "image-1"}}})
			require.NoError(t, db.Save(&task).Error)
			result := query(owner.Key)
			require.Equal(t, http.StatusOK, result.Code)
			assert.Contains(t, result.Body.String(), "/v1/tasks/img_paid/artifacts/image-1/content?access=")
			// A slow synchronous response may already have committed the keepalive headers.
			// The authenticated receipt query returns no artifact or download charge.
			engine.HEAD("/v1/images/tasks/:task_id", middleware.RequestId(), middleware.ImageTaskQueryAuth(), GetOpenAIImageTask)
			for _, key := range []string{peer.Key, owner.Key} {
				req := httptest.NewRequest(http.MethodHead, "/v1/images/tasks/"+task.TaskID, nil)
				req.Header.Set("Authorization", "Bearer sk-"+key)
				rec := httptest.NewRecorder()
				engine.ServeHTTP(rec, req)
				if key == peer.Key {
					assert.Equal(t, 404, rec.Code)
					assert.Empty(t, rec.Header().Get("X-MagiRouter-Quota"))
					continue
				}
				assert.Equal(t, http.StatusOK, rec.Code)
				assert.Empty(t, rec.Body.String())
				assert.Equal(t, task.TaskID, rec.Header().Get("X-MagiRouter-Image-Id"))
				assert.Equal(t, "50", rec.Header().Get("X-MagiRouter-Quota"))
				assert.Equal(t, "gpt-image-2", rec.Header().Get("X-MagiRouter-Model"))
			}
			var logs []model.Log
			require.NoError(t, db.Order("id").Find(&logs).Error)
			require.Len(t, logs, 3)
			assert.Equal(t, model.LogTypeConsume, logs[0].Type)
			for i, entry := range logs[1:] {
				assert.Equal(t, model.LogTypeError, entry.Type)
				assert.Equal(t, ids[i], entry.RequestId)
				assert.Equal(t, owner.Id, entry.TokenId)
				assert.Zero(t, entry.Quota)
				assert.Zero(t, entry.ChannelId)
				assert.Contains(t, entry.Other, `"submit_request_id":"req-paid"`)
				assert.Contains(t, entry.Other, `"task_id":"img_paid"`)
			}
			stats, err := model.SumUsedQuota(model.LogTypeConsume, 0, 0, "", "", "", 0, "", false)
			require.NoError(t, err)
			assert.Equal(t, task.Quota, stats.Quota)
			assert.Equal(t, 1, stats.Rpm)
			require.NoError(t, db.First(&user, user.Id).Error)
			assert.Equal(t, 450, user.Quota)
			assert.Equal(t, 50, user.UsedQuota)
			current, err := model.GetTokenById(owner.Id)
			require.NoError(t, err)
			assert.Zero(t, current.RemainQuota)
			assert.Equal(t, task.Quota, current.UsedQuota)
		})
	}
}

func TestSyncImageURLDelivery(t *testing.T) {
	raw := probePNG(t)
	png := base64.StdEncoding.EncodeToString(raw)
	allowPrivateTaskMediaTest(t)
	t.Setenv("SYNC_IMAGE_RETENTION_ENABLED", "false")
	cdn := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		assert.Equal(t, http.MethodGet, r.Method)
		assert.Empty(t, r.Header.Get("Authorization"))
		assert.Empty(t, r.Header.Get("Cookie"))
		switch r.URL.Path {
		case "/png":
			_, _ = w.Write(raw)
		case "/html":
			_, _ = io.WriteString(w, "<html>not an image</html>")
		case "/short":
			_, _ = w.Write(raw[:35])
		case "/large":
			w.Header().Set("Content-Length", "33554433")
		default:
			w.WriteHeader(http.StatusBadGateway)
		}
	}))
	defer cdn.Close()
	for _, tc := range []struct {
		name, format, path, result string
		object, batch              bool
	}{
		{name: "GPT image default", path: "/png", result: "verified"},
		{name: "object", format: "b64_json", path: "/png", result: "verified", object: true},
		{name: "URL requested", format: "url", path: "/png", result: "not_needed"},
		{name: "status", path: "/unavailable", result: "fetch_status"},
		{name: "HTML", path: "/html", result: "invalid_header"},
		{name: "truncated", path: "/short", result: "decode_failed"},
		{name: "large", path: "/large", result: "size_limit"},
		{name: "batch fallback", path: "/html", result: "invalid_header", batch: true},
		{name: "explicit Base64 failed download", format: "b64_json", path: "/unavailable", result: "fetch_status"},
		{name: "explicit Base64 invalid batch", format: "b64_json", path: "/html", result: "invalid_header", batch: true},
		{name: "explicit Base64 truncated", format: "b64_json", path: "/short", result: "decode_failed"},
		{name: "explicit Base64 oversize", format: "b64_json", path: "/large", result: "size_limit"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			rec := httptest.NewRecorder()
			c, _ := gin.CreateTestContext(rec)
			c.Request = httptest.NewRequest(http.MethodPost, "/v1/images/edits", nil)
			c.Request.Header.Set("Authorization", "Bearer synthetic")
			c.Request.Header.Set("Cookie", "synthetic=1")
			info := &relaycommon.RelayInfo{Request: &dto.ImageRequest{ResponseFormat: tc.format}, ChannelMeta: &relaycommon.ChannelMeta{}, OriginModelName: "gpt-image-2.5-sunburst"}
			finish := service.TrackImageRequest(c, info)
			data := `{"url":"` + cdn.URL + tc.path + `?private-marker","revised_prompt":"kept"}`
			count := 1
			if tc.batch {
				data = `{"url":"` + cdn.URL + `/png"},` + data
				count++
			}
			if !tc.object {
				data = "[" + data + "]"
			}
			body := `{"created":123,"data":` + data + `,"usage":{"output_tokens":17}}`
			resp := &http.Response{StatusCode: 200, Header: http.Header{"Etag": {"upstream"}}, Body: io.NopCloser(strings.NewReader(body))}
			usage, apiErr := openai.OpenaiImageHandler(c, info, resp)
			finish(apiErr)
			assert.EqualValues(t, count, info.DeliveredImageCount)
			other := model.NewLogOther()
			service.AppendRelayLogAdminInfo(c, info, other)
			log := other.JSONString()
			assert.NotContains(t, log, "private-marker")
			assert.Equal(t, tc.result, ojson.Get(log, "admin_info.image_delivery.fetch").String())
			if tc.format == "b64_json" && tc.result != "verified" {
				require.NotNil(t, apiErr)
				assert.Equal(t, http.StatusBadGateway, apiErr.StatusCode)
				assert.Equal(t, "stop", service.DecideRelayRetry(c, apiErr, 3).Action)
				assert.NotContains(t, apiErr.Error(), "private-marker")
				assert.Nil(t, usage)
				assert.False(t, c.Writer.Written())
				assert.Empty(t, rec.Body.String())
				assert.Equal(t, "not_attempted", ojson.Get(log, "admin_info.image_delivery.write").Str)
				return
			}
			require.Nil(t, apiErr)
			assert.Equal(t, 17, usage.CompletionTokens)
			assert.Equal(t, "gateway_written", ojson.Get(log, "admin_info.image_delivery.write").String())
			if tc.result != "verified" {
				assert.Equal(t, body, rec.Body.String())
				return
			}
			assert.Equal(t, []string{"2x1"}, info.ImageSizes.Actual)
			assert.Zero(t, info.ImageSizes.Unknown)
			assert.Empty(t, rec.Header().Get("ETag"))
			assert.NotContains(t, rec.Body.String(), "private-marker")
			assert.Contains(t, rec.Body.String(), `"revised_prompt":"kept"`)
			assert.Contains(t, rec.Body.String(), `"b64_json":"`+png+`"`)
			assert.Contains(t, rec.Body.String(), `"output_tokens":17`)
		})
	}
}

func TestSyncImageMixedDelivery(t *testing.T) {
	setupAsyncImageTestDB(t)
	allowPrivateTaskMediaTest(t)
	t.Setenv("SYNC_IMAGE_RETENTION_ENABLED", "true")
	raw := probePNG(t)
	encoded := base64.StdEncoding.EncodeToString(raw)
	var reads atomic.Int32
	cdn := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		reads.Add(1)
		_, _ = w.Write(raw)
	}))
	defer cdn.Close()
	location := `"url":"` + cdn.URL + `/image?private-marker"`
	inline := `"b64_json":"` + encoded + `"`
	for _, tc := range []struct {
		id, body string
		count    int
		reads    int32
	}{
		{"distinct", `{"data":[{"image_index":0,` + location + `},{"image_index":1,` + inline + `}]}`, 2, 1},
		{"split", `{"data":[{"image_index":0,` + location + `},{"image_index":0,` + inline + `}]}`, 1, 0},
		{"same", `{"data":[{` + location + `,` + inline + `}]}`, 1, 0},
		{"separate", `{"data":[{` + location + `},{` + inline + `}],"usage":{"generated_images":2}}`, 2, 1},
		{"unindexed", `{"data":[{` + location + `},{` + inline + `}]}`, 1, 0},
	} {
		t.Run(tc.id, func(t *testing.T) {
			rec := httptest.NewRecorder()
			c, _ := gin.CreateTestContext(rec)
			c.Request = httptest.NewRequest(http.MethodPost, "/v1/images/edits", nil)
			c.Set(common.RequestIdKey, tc.id)
			info := &relaycommon.RelayInfo{UserId: 6, TokenId: 17, OriginModelName: "gpt-image-2", Request: &dto.ImageRequest{ResponseFormat: "b64_json"}, ChannelMeta: &relaycommon.ChannelMeta{}}
			before := reads.Load()
			finish := service.TrackImageRequest(c, info)
			_, apiErr := openai.OpenaiImageHandler(c, info, &http.Response{StatusCode: 200, Header: make(http.Header), Body: io.NopCloser(strings.NewReader(tc.body))})
			finish(apiErr)
			require.Nil(t, apiErr)
			assert.Equal(t, tc.reads, reads.Load()-before)
			assert.Equal(t, tc.count, info.DeliveredImageCount)
			assert.NotContains(t, rec.Body.String(), "private-marker")
			entries := ojson.Get(rec.Body.String(), "data").Array()
			require.Len(t, entries, tc.count)
			for _, item := range entries {
				assert.Equal(t, encoded, item.Get("b64_json").Str)
			}
			row, found, err := model.GetByTaskId(6, "img_"+tc.id)
			require.NoError(t, err)
			require.True(t, found)
			result, err := service.ParseOpenAIImageTaskResult(row)
			require.NoError(t, err)
			require.NotNil(t, result)
			require.Len(t, result.Images, tc.count)
		})
	}
}

func TestSyncImageChannelDelivery(t *testing.T) {
	allowPrivateTaskMediaTest(t)
	raw := probePNG(t)
	cdn := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = w.Write(raw)
	}))
	defer cdn.Close()
	for _, tc := range []struct {
		name string
		body string
		do   func(*gin.Context, *http.Response, *relaycommon.RelayInfo) (any, *types.NewAPIError)
	}{
		{"jimeng", `{"code":10000,"data":{"image_urls":["` + cdn.URL + `"]}}`, (&jimeng.Adaptor{}).DoResponse},
		{"minimax", `{"data":{"image_urls":["` + cdn.URL + `"]}}`, (&minimax.Adaptor{}).DoResponse},
		{"zhipu", `{"data":[{"image_url":"` + cdn.URL + `"}]}`, (&zhipu_4v.Adaptor{}).DoResponse},
	} {
		t.Run(tc.name, func(t *testing.T) {
			rec := httptest.NewRecorder()
			c, _ := gin.CreateTestContext(rec)
			c.Request = httptest.NewRequest(http.MethodPost, "/v1/images/generations", nil)
			info := &relaycommon.RelayInfo{RelayMode: relayconstant.RelayModeImagesGenerations, Request: &dto.ImageRequest{ResponseFormat: "b64_json"}, ChannelMeta: &relaycommon.ChannelMeta{}}
			finish := service.TrackImageRequest(c, info)
			_, apiErr := tc.do(c, &http.Response{StatusCode: 200, Header: make(http.Header), Body: io.NopCloser(strings.NewReader(tc.body))}, info)
			finish(apiErr)
			require.Nil(t, apiErr)
			assert.Equal(t, base64.StdEncoding.EncodeToString(raw), ojson.Get(rec.Body.String(), "data.0.b64_json").Str)
			assert.NotContains(t, rec.Body.String(), cdn.URL)
			other := model.NewLogOther()
			service.AppendRelayLogAdminInfo(c, info, other)
			assert.Equal(t, "verified", ojson.Get(other.JSONString(), "admin_info.image_delivery.fetch").Str)
		})
	}
}

func TestSyncImageRetention(t *testing.T) {
	setupImageBillingGroups(t)
	setupAsyncImageTestDB(t)
	allowPrivateTaskMediaTest(t)
	t.Setenv("SYNC_IMAGE_RETENTION_ENABLED", "true")
	t.Setenv("IMAGE_ARTIFACT_TTL_HOURS", "2")
	t.Setenv("SYNC_IMAGE_RETENTION_MINUTES", "")
	t.Setenv("SYNC_IMAGE_EXCEPTION_RETENTION_MINUTES", "")
	raw := probePNG(t)
	encoded := base64.StdEncoding.EncodeToString(raw)
	var reads atomic.Int32
	cdn := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		reads.Add(1)
		_, _ = w.Write(raw)
	}))
	defer cdn.Close()
	const userID, tokenID = 6, 17
	const modelName = "gpt-image-2.5-sunburst"
	for _, tc := range []struct {
		id, format, retention string
		fromURL, noStore      bool
		multipart, disconnect bool
		shortBatch, itemError bool
		sequence              bool
	}{
		{id: "inline", retention: "local"},
		{id: "short-batch", shortBatch: true, retention: "local"},
		{id: "sequence-ceiling", sequence: true, retention: "local"},
		{id: "item-error", itemError: true, retention: "local"},
		{id: "download", fromURL: true, retention: "local"},
		{id: "keep-url", format: "url", fromURL: true, retention: "local"},
		{id: "private", noStore: true, retention: "disabled"},
		{id: "private-form", noStore: true, multipart: true, retention: "disabled"},
		{id: "disconnected", disconnect: true, retention: "recovered"},
	} {
		t.Run(tc.id, func(t *testing.T) {
			rec := httptest.NewRecorder()
			c, _ := gin.CreateTestContext(rec)
			c.Request = httptest.NewRequest(http.MethodPost, "/v1/images/edits", nil)
			c.Set(common.RequestIdKey, tc.id)
			req := &dto.ImageRequest{ResponseFormat: tc.format, Model: modelName}
			if tc.multipart {
				c.Request.MultipartForm = &multipart.Form{Value: map[string][]string{"store": {"false"}}}
			} else if tc.noStore {
				require.NoError(t, json.Unmarshal([]byte(`{"model":"`+modelName+`","store":false}`), req))
			}
			if tc.disconnect {
				ctx, cancel := context.WithCancel(c.Request.Context())
				cancel()
				c.Request = c.Request.WithContext(ctx)
			}
			info := &relaycommon.RelayInfo{Request: req, TokenId: tokenID, UserId: userID, OriginModelName: modelName, RelayMode: relayconstant.RelayModeImagesEdits, ChannelMeta: &relaycommon.ChannelMeta{ChannelId: 231}}
			if tc.shortBatch || tc.sequence {
				info.ImageRequestCount = 2
			}
			if tc.sequence {
				require.NoError(t, common.UnmarshalJsonStr(`{"model":"seedream-5.0-pro","sequential_image_generation":"auto"}`, req))
				info.OriginModelName = req.Model
			}
			finish := service.TrackImageRequest(c, info)
			item := `"b64_json":"` + encoded + `"`
			if tc.fromURL {
				item = `"url":"` + cdn.URL + `/image?private-marker"`
			}
			body := `{"data":[{` + item + `,"revised_prompt":"private-text"}]}`
			if tc.itemError {
				body = `{"data":[{` + item + `},{"error":{"message":"private-error"}}]}`
			}
			before := reads.Load()
			_, apiErr := openai.OpenaiImageHandler(c, info, &http.Response{StatusCode: 200, Header: make(http.Header), Body: io.NopCloser(strings.NewReader(body))})
			other := model.NewLogOther()
			service.AppendRelayLogAdminInfo(c, info, other)
			common.SetContextKey(c, constant.ContextKeyConsumeLog, &model.RecordConsumeLogParams{Quota: 90000})
			finish(apiErr)
			require.Nil(t, apiErr)
			diagnostic := other.JSONString()
			assert.NotContains(t, diagnostic, "private-")
			assert.NotContains(t, diagnostic, encoded)
			assert.Equal(t, tc.retention, ojson.Get(diagnostic, "admin_info.image_delivery.retention").Str)
			if tc.disconnect {
				assert.Empty(t, rec.Body.String())
				assert.Equal(t, "disconnected", ojson.Get(diagnostic, "admin_info.image_delivery.write").Str)
			} else if tc.format == "url" {
				assert.Equal(t, body, rec.Body.String())
			} else {
				assert.Equal(t, encoded, ojson.Get(rec.Body.String(), "data.0.b64_json").Str)
			}
			taskID := "img_" + tc.id
			row, found, err := model.GetByTaskId(userID, taskID)
			require.NoError(t, err)
			if tc.noStore {
				assert.False(t, found)
				assert.False(t, ojson.Get(diagnostic, "image_task_id").Exists())
				return
			}
			require.True(t, found)
			assert.Equal(t, taskID, ojson.Get(diagnostic, "image_task_id").Str)
			assert.Equal(t, 90000, row.Quota)
			assert.Equal(t, model.TaskStatus(model.TaskStatusSuccess), row.Status)
			assert.True(t, row.ResultRetrievable())
			if tc.disconnect {
				assert.Equal(t, taskID, common.GetContextKeyString(c, constant.ContextKeyRecoveredTaskId))
				assert.Zero(t, row.PrivateData.ImageResultExpiresAt)
				var recovered model.MediaRelayObject
				require.NoError(t, model.DB.Where("file_name = ?", ojson.GetBytesNoCopy(row.Data, "images.0.local_file").Str).First(&recovered).Error)
				assert.InDelta(t, time.Now().Add(2*time.Hour).Unix(), recovered.ExpiresAt, 3)
				return
			}
			assert.NotContains(t, string(row.Data), "private-")
			assert.Empty(t, row.PrivateData.StoredArtifacts)
			wantTTL := 30 * time.Minute
			if tc.shortBatch || tc.itemError || tc.sequence {
				wantTTL = 6 * time.Hour
			}
			assert.InDelta(t, time.Now().Add(wantTTL).Unix(), row.PrivateData.ImageResultExpiresAt, 3)
			file := ojson.GetBytesNoCopy(row.Data, "images.0.local_file").Str
			var object model.MediaRelayObject
			require.NoError(t, model.DB.Where("file_name = ?", file).First(&object).Error)
			assert.Equal(t, row.PrivateData.ImageResultExpiresAt, object.ExpiresAt)
			assert.Equal(t, int64(len(raw)), object.SizeBytes)
			assert.Equal(t, row.PrivateData.ImageResultExpiresAt, ojson.Get(diagnostic, "admin_info.image_delivery.expires_at").Int())
			get := func(user, token int) *httptest.ResponseRecorder {
				r := httptest.NewRecorder()
				query, _ := gin.CreateTestContext(r)
				query.Request = httptest.NewRequest(http.MethodGet, "/v1/images/tasks/"+taskID+"?response_format=b64_json", nil)
				query.Params = gin.Params{{Key: "task_id", Value: taskID}}
				query.Set("id", user)
				query.Set("token_id", token)
				GetOpenAIImageTask(query)
				return r
			}
			assert.Equal(t, http.StatusNotFound, get(userID+1, tokenID).Code)
			assert.Equal(t, http.StatusNotFound, get(userID, tokenID+1).Code)
			got := get(userID, tokenID)
			require.Equal(t, http.StatusOK, got.Code)
			assert.Equal(t, encoded, ojson.Get(got.Body.String(), "data.0.b64_json").Str)
			assert.Equal(t, "completed", ojson.Get(got.Body.String(), "status").Str)
			for _, payload := range [][]byte{rec.Body.Bytes(), row.Data, got.Body.Bytes()} {
				receipt := ojson.GetBytes(payload, "image_delivery")
				if tc.shortBatch {
					assert.JSONEq(t, `{"status":"partial","requested":2,"delivered":1}`, receipt.Raw)
				} else {
					assert.False(t, receipt.Exists())
				}
			}
			if tc.fromURL {
				assert.Equal(t, int32(1), reads.Load()-before, "retrieval reuses the verified download")
			} else {
				assert.Equal(t, before, reads.Load())
			}
			// Changing file times must not apply the old two-hour TTL to a sync copy.
			path := filepath.Join(service.ResolveImageArtifactDir(), file)
			old := time.Now().Add(-3 * time.Hour)
			require.NoError(t, os.Chtimes(path, old, old))
			assert.Equal(t, http.StatusOK, get(userID, tokenID).Code)
			row.PrivateData.ImageResultExpiresAt = time.Now().Unix()
			require.NoError(t, row.Update())
			assert.Equal(t, http.StatusNotFound, get(userID, tokenID).Code)
			artifacts, err := projectTaskArtifacts(row)
			require.NoError(t, err)
			assert.Empty(t, artifacts)
		})
	}
}

func TestSyncImageLocalStorageWindows(t *testing.T) {
	owner := setupGenericTaskTest(t)
	allowPrivateTaskMediaTest(t)
	t.Setenv("IMAGE_ARTIFACT_DIR", t.TempDir())
	t.Setenv("SYNC_IMAGE_RETENTION_ENABLED", "true")
	t.Setenv("SYNC_IMAGE_RETENTION_MINUTES", "5")
	t.Setenv("SYNC_IMAGE_EXCEPTION_RETENTION_MINUTES", "40")
	_, objects := startMockMediaRelayOSS(t)
	previous := service.PersistTaskArtifactsFunc
	t.Cleanup(func() { service.PersistTaskArtifactsFunc = previous })
	var scheduled []string
	service.PersistTaskArtifactsFunc = func(task *model.Task) { scheduled = append(scheduled, task.TaskID) }
	service.ScheduleTaskArtifactPersistence(owner)
	require.Equal(t, []string{owner.TaskID}, scheduled, "the configured object store must accept ordinary tasks")

	raw := probePNG(t)
	var reads atomic.Int32
	cdn := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		reads.Add(1)
		switch r.URL.Path {
		case "/lost":
			w.WriteHeader(http.StatusGone)
		case "/truncated":
			_, _ = w.Write(raw[:35])
		default:
			_, _ = w.Write(raw)
		}
	}))
	defer cdn.Close()
	good := `{"url":"` + cdn.URL + `/good"}`
	bad := `{"url":"` + cdn.URL + `/lost"}`
	var deadlines []int64
	for _, tc := range []struct {
		id, items string
		ttl       time.Duration
	}{
		{"normal", good, 5 * time.Minute},
		{"partial", good + "," + bad, 40 * time.Minute},
		{"failed-first", bad + "," + good, 40 * time.Minute},
		{"invalid-first", `{"url":"` + cdn.URL + `/truncated"},` + good, 40 * time.Minute},
		{"missing", bad, 0},
	} {
		rec := httptest.NewRecorder()
		c, _ := gin.CreateTestContext(rec)
		c.Request = httptest.NewRequest(http.MethodPost, "/v1/images/edits", nil)
		c.Set(common.RequestIdKey, tc.id)
		info := &relaycommon.RelayInfo{UserId: owner.UserId, TokenId: 17, OriginModelName: "gpt-image-2", Request: &dto.ImageRequest{}, ChannelMeta: &relaycommon.ChannelMeta{}}
		finish := service.TrackImageRequest(c, info)
		body := `{"created":1,"data":[` + tc.items + `]}`
		_, apiErr := openai.OpenaiImageHandler(c, info, &http.Response{StatusCode: 200, Header: make(http.Header), Body: io.NopCloser(strings.NewReader(body))})
		finish(apiErr)
		require.Nil(t, apiErr)
		if tc.id != "normal" {
			assert.Equal(t, body, rec.Body.String(), "fall back to the complete provider reply")
			other := model.NewLogOther()
			service.AppendRelayLogAdminInfo(c, info, other)
			delivery := ojson.Get(other.JSONString(), "admin_info.image_delivery")
			if tc.id == "invalid-first" {
				assert.Equal(t, "decode_failed", delivery.Get("fetch").Str)
				assert.EqualValues(t, len(raw)+35, delivery.Get("fetch_bytes").Int())
			} else {
				assert.Equal(t, "fetch_status", delivery.Get("fetch").Str)
				assert.EqualValues(t, http.StatusGone, delivery.Get("fetch_status").Int())
			}
		}
		row, found, err := model.GetByTaskId(owner.UserId, "img_"+tc.id)
		require.NoError(t, err)
		if tc.ttl == 0 {
			assert.False(t, found, "no copy if all downloads failed")
			continue
		}
		require.True(t, found)
		assert.NotContains(t, string(row.Data), cdn.URL)
		result, err := service.ParseOpenAIImageTaskResult(row)
		require.NoError(t, err)
		require.NotNil(t, result)
		require.Len(t, result.Images, 1)
		stored, err := service.ReadLocalImageArtifact(result.Images[0].LocalFile)
		require.NoError(t, err)
		assert.Equal(t, raw, stored)
		assert.InDelta(t, time.Now().Add(tc.ttl).Unix(), row.PrivateData.ImageResultExpiresAt, 3)
		deadlines = append(deadlines, row.PrivateData.ImageResultExpiresAt)
	}
	assert.Equal(t, int32(8), reads.Load(), "one fetch per URL regardless of failure order")
	assert.Equal(t, []string{owner.TaskID}, scheduled)
	assert.Empty(t, objects())
	check := func(at int64, copies int) {
		t.Helper()
		quota, err := model.GetUserMediaTrafficQuota(owner.UserId, time.Unix(at, 0))
		require.NoError(t, err)
		assert.Equal(t, int64(copies*len(raw)), quota.StorageUsedBytes)
	}
	check(deadlines[0]-1, 4)
	check(deadlines[0], 3)
	check(deadlines[1]-1, 3)
	check(deadlines[3], 0)
}

func TestRecoveredImageTaskLifecycle_Base64AndURL(t *testing.T) {
	setupImageBillingGroups(t)
	gin.SetMode(gin.TestMode)
	setupAsyncImageTestDB(t)

	// 1x1 valid PNG bytes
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
	b64 := base64.StdEncoding.EncodeToString(pngBytes)

	t.Run("recovers base64 image, serves artifact content, and supports b64_json retrieval", func(t *testing.T) {
		recorder := httptest.NewRecorder()
		ctx, _ := gin.CreateTestContext(recorder)
		ctx.Request = httptest.NewRequest(http.MethodPost, "/v1/images/edits", nil)
		ctx.Set(common.RequestIdKey, "req-b64-499")

		info := &relaycommon.RelayInfo{
			TokenId:         17,
			RelayMode:       relayconstant.RelayModeImagesEdits,
			UserId:          6,
			UsingGroup:      "image-line",
			OriginModelName: "gpt-image-2.5-sunburst",
			ChannelMeta: &relaycommon.ChannelMeta{
				ChannelId:         83,
				UpstreamModelName: "gpt-image-2.5-sunburst-firefly",
			},
		}
		payload := []byte(`{"created":1730000000,"data":[{"b64_json":"` + b64 + `","revised_prompt":"polished floor"}]}`)
		taskID := service.SaveRecoveredImageTask(ctx, info, payload)
		require.Equal(t, "img_req-b64-499", taskID)
		var stored model.MediaRelayObject
		require.NoError(t, model.DB.Where("user_id = ?", info.UserId).First(&stored).Error)
		assert.Equal(t, int64(len(pngBytes)), stored.SizeBytes)
		assert.Empty(t, stored.PublicURL)
		assert.Equal(t, taskID, common.GetContextKeyString(ctx, constant.ContextKeyRecoveredTaskId))

		// Dashboard artifact projection
		artRec := httptest.NewRecorder()
		artCtx, _ := gin.CreateTestContext(artRec)
		artCtx.Request = httptest.NewRequest(http.MethodGet, "/api/task/"+taskID+"/artifacts", nil)
		artCtx.Params = gin.Params{{Key: "task_id", Value: taskID}}
		artCtx.Set("id", 6)
		GetDashboardTaskArtifacts(artCtx)
		require.Equal(t, http.StatusOK, artRec.Code)
		var artResp struct {
			Success bool `json:"success"`
			Data    struct {
				TaskID    string                 `json:"task_id"`
				Artifacts []taskArtifactResponse `json:"artifacts"`
			} `json:"data"`
		}
		require.NoError(t, json.Unmarshal(artRec.Body.Bytes(), &artResp))
		require.True(t, artResp.Success)
		require.Len(t, artResp.Data.Artifacts, 1)
		assert.Equal(t, "image-1", artResp.Data.Artifacts[0].Key)
		assert.Equal(t, "image", artResp.Data.Artifacts[0].Type)
		assert.Equal(t, "image/png", artResp.Data.Artifacts[0].MimeType)
		assert.Contains(t, artResp.Data.Artifacts[0].ContentURL, "/v1/tasks/"+taskID+"/artifacts/image-1/content?access=")

		// Artifact binary content endpoint
		binRec := httptest.NewRecorder()
		binCtx, _ := gin.CreateTestContext(binRec)
		binCtx.Request = httptest.NewRequest(http.MethodGet, "/v1/tasks/"+taskID+"/artifacts/image-1/content", nil)
		binCtx.Params = gin.Params{{Key: "key", Value: taskID}, {Key: "artifact_key", Value: "image-1"}}
		binCtx.Set("id", 6)
		TaskArtifactContent(binCtx)
		require.Equal(t, http.StatusOK, binRec.Code)
		assert.Equal(t, "image/png", binRec.Header().Get("Content-Type"))
		assert.Equal(t, pngBytes, binRec.Body.Bytes())

		// OpenAI image task retrieval (URL default)
		urlRec := httptest.NewRecorder()
		urlCtx, _ := gin.CreateTestContext(urlRec)
		urlCtx.Request = httptest.NewRequest(http.MethodGet, "/v1/images/tasks/"+taskID+"?response_format=url", nil)
		urlCtx.Params = gin.Params{{Key: "task_id", Value: taskID}}
		urlCtx.Set("id", 6)
		urlCtx.Set("token_id", info.TokenId)
		GetOpenAIImageTask(urlCtx)
		require.Equal(t, http.StatusOK, urlRec.Code)
		assert.Equal(t, "image-line", urlRec.Header().Get("X-MagiRouter-Group"))
		var taskResp struct {
			ID     string `json:"id"`
			TaskID string `json:"task_id"`
			Status string `json:"status"`
			Model  string `json:"model"`
			Data   []struct {
				URL           string `json:"url"`
				B64JSON       string `json:"b64_json"`
				RevisedPrompt string `json:"revised_prompt"`
			} `json:"data"`
		}
		require.NoError(t, json.Unmarshal(urlRec.Body.Bytes(), &taskResp))
		assert.Equal(t, taskID, taskResp.TaskID)
		assert.Equal(t, "completed", taskResp.Status)
		assert.Equal(t, "gpt-image-2.5-sunburst", taskResp.Model)
		require.Len(t, taskResp.Data, 1)
		assert.Contains(t, taskResp.Data[0].URL, "/v1/tasks/"+taskID+"/artifacts/image-1/content?access=")
		assert.Equal(t, "polished floor", taskResp.Data[0].RevisedPrompt)

		// OpenAI image task retrieval (b64_json)
		b64Rec := httptest.NewRecorder()
		b64Ctx, _ := gin.CreateTestContext(b64Rec)
		b64Ctx.Request = httptest.NewRequest(http.MethodGet, "/v1/images/tasks/"+taskID+"?response_format=b64_json", nil)
		b64Ctx.Params = gin.Params{{Key: "task_id", Value: taskID}}
		b64Ctx.Set("id", 6)
		b64Ctx.Set("token_id", info.TokenId)
		GetOpenAIImageTask(b64Ctx)
		require.Equal(t, http.StatusOK, b64Rec.Code)
		taskResp.Data = nil
		require.NoError(t, json.Unmarshal(b64Rec.Body.Bytes(), &taskResp))
		require.Len(t, taskResp.Data, 1)
		assert.Equal(t, b64, taskResp.Data[0].B64JSON)
		var usage model.MediaDailyTraffic
		require.NoError(t, model.DB.Where("user_id = ?", 6).First(&usage).Error)
		assert.Equal(t, int64(2*len(pngBytes)), usage.DownloadBytes)
		require.NoError(t, model.ReserveMediaDownload(6, operation_setting.DefaultMediaDownloadLimitMB*operation_setting.BytesPerMiB-usage.DownloadBytes, time.Now()))
		for _, retrieve := range []struct {
			original *gin.Context
			handler  gin.HandlerFunc
		}{{binCtx, TaskArtifactContent}, {b64Ctx, GetOpenAIImageTask}} {
			denied := httptest.NewRecorder()
			requestCtx, _ := gin.CreateTestContext(denied)
			requestCtx.Set("id", 6)
			requestCtx.Set("token_id", info.TokenId)
			requestCtx.Request = retrieve.original.Request.Clone(t.Context())
			requestCtx.Params = retrieve.original.Params
			retrieve.handler(requestCtx)
			assert.Equal(t, http.StatusTooManyRequests, denied.Code)
			assert.NotContains(t, denied.Body.String(), b64)
		}

		// Cross-user isolation
		otherRec := httptest.NewRecorder()
		otherCtx, _ := gin.CreateTestContext(otherRec)
		otherCtx.Request = httptest.NewRequest(http.MethodGet, "/v1/images/tasks/"+taskID, nil)
		otherCtx.Params = gin.Params{{Key: "task_id", Value: taskID}}
		otherCtx.Set("id", 99)
		otherCtx.Set("token_id", info.TokenId)
		GetOpenAIImageTask(otherCtx)
		assert.Equal(t, http.StatusNotFound, otherRec.Code)
	})

	t.Run("keeps the final image of a native Gemini answer whose client has left", func(t *testing.T) {
		clientCtx, leave := context.WithCancel(context.Background())
		leave()
		ctx, _ := gin.CreateTestContext(httptest.NewRecorder())
		ctx.Request = httptest.NewRequest(http.MethodPost, "/v1beta/models/gemini-nano-banana-3:generateContent", nil).WithContext(clientCtx)
		ctx.Set(common.RequestIdKey, "req-gemini-499")
		info := &relaycommon.RelayInfo{UserId: 6, TokenId: 17, UsingGroup: "image-line", OriginModelName: "gemini-nano-banana-3", ChannelMeta: &relaycommon.ChannelMeta{ChannelId: 103}}
		answer := `{"candidates":[{"finishReason":"STOP","content":{"parts":[{"thought":true,"inlineData":{"mimeType":"image/png","data":"` + b64 + `"}},{"text":"done"},{"inlineData":{"mimeType":"image/png","data":"` + b64 + `"}}]}}],"usageMetadata":{"promptTokenCount":1,"candidatesTokenCount":100,"totalTokenCount":101}}`
		usage, apiErr := gemini.GeminiTextGenerationHandler(ctx, info, &http.Response{StatusCode: http.StatusOK, Header: http.Header{}, Body: io.NopCloser(strings.NewReader(answer))})
		require.Nil(t, apiErr)
		assert.Equal(t, 100, usage.CompletionTokens)

		var task model.Task
		require.NoError(t, model.DB.Where("task_id = ?", "img_req-gemini-499").First(&task).Error)
		assert.Equal(t, model.TaskStatus(model.TaskStatusSuccess), task.Status)
		assert.Equal(t, task.TaskID, common.GetContextKeyString(ctx, constant.ContextKeyRecoveredTaskId))
		getRec := httptest.NewRecorder()
		getCtx, _ := gin.CreateTestContext(getRec)
		getCtx.Request = httptest.NewRequest(http.MethodGet, "/v1/images/tasks/"+task.TaskID, nil)
		getCtx.Params = gin.Params{{Key: "task_id", Value: task.TaskID}}
		getCtx.Set("id", 6)
		getCtx.Set("token_id", info.TokenId)
		GetOpenAIImageTask(getCtx)
		require.Equal(t, http.StatusOK, getRec.Code)
		assert.Contains(t, getRec.Body.String(), "/artifacts/image-1/content?access=")
		assert.NotContains(t, getRec.Body.String(), "/artifacts/image-2/", "thought images are drafts")
	})

	t.Run("recovers object-shaped URL response and exposes queued/failed statuses", func(t *testing.T) {
		recorder := httptest.NewRecorder()
		ctx, _ := gin.CreateTestContext(recorder)
		ctx.Request = httptest.NewRequest(http.MethodPost, "/v1/images/edits", nil)
		ctx.Set(common.RequestIdKey, "req-url-499")

		info := &relaycommon.RelayInfo{
			TokenId:         17,
			RelayMode:       relayconstant.RelayModeImagesEdits,
			UserId:          6,
			UsingGroup:      "image-line",
			OriginModelName: "gpt-image-2.5-sunburst",
			ChannelMeta:     &relaycommon.ChannelMeta{ChannelId: 83},
		}
		payload := []byte(`{"created":1730000001,"data":{"url":"https://upstream.example/firefly.webp"}}`)
		taskID := service.SaveRecoveredImageTask(ctx, info, payload)
		require.Equal(t, "img_req-url-499", taskID)

		getRec := httptest.NewRecorder()
		getCtx, _ := gin.CreateTestContext(getRec)
		getCtx.Request = httptest.NewRequest(http.MethodGet, "/v1/images/tasks/"+taskID, nil)
		getCtx.Params = gin.Params{{Key: "task_id", Value: taskID}}
		getCtx.Set("id", 6)
		getCtx.Set("token_id", info.TokenId)
		GetOpenAIImageTask(getCtx)
		require.Equal(t, http.StatusOK, getRec.Code)
		assert.Contains(t, getRec.Body.String(), `"status":"completed"`)
		assert.Contains(t, getRec.Body.String(), "/v1/tasks/"+taskID+"/artifacts/image-1/content?access=")

		// Verify queued & failed statuses
		queuedTask := &model.Task{
			PrivateData: model.TaskPrivateData{TokenId: info.TokenId},
			TaskID:      "img_queued_1",
			Platform:    constant.TaskPlatformOpenAIImage,
			UserId:      6,
			Status:      model.TaskStatusQueued,
			Progress:    "0%",
		}
		require.NoError(t, queuedTask.Insert())
		qRec := httptest.NewRecorder()
		qCtx, _ := gin.CreateTestContext(qRec)
		qCtx.Request = httptest.NewRequest(http.MethodGet, "/v1/images/tasks/img_queued_1", nil)
		qCtx.Params = gin.Params{{Key: "task_id", Value: "img_queued_1"}}
		qCtx.Set("id", 6)
		qCtx.Set("token_id", info.TokenId)
		GetOpenAIImageTask(qCtx)
		require.Equal(t, http.StatusOK, qRec.Code)
		assert.Contains(t, qRec.Body.String(), `"status":"queued"`)

		failedTask := &model.Task{
			PrivateData: model.TaskPrivateData{TokenId: info.TokenId},
			TaskID:      "img_failed_1",
			Platform:    constant.TaskPlatformOpenAIImage,
			UserId:      6,
			Status:      model.TaskStatusFailure,
			Progress:    "100%",
			FailReason:  "upstream rate limit exceeded",
		}
		require.NoError(t, failedTask.Insert())
		fRec := httptest.NewRecorder()
		fCtx, _ := gin.CreateTestContext(fRec)
		fCtx.Request = httptest.NewRequest(http.MethodGet, "/v1/images/tasks/img_failed_1", nil)
		fCtx.Params = gin.Params{{Key: "task_id", Value: "img_failed_1"}}
		fCtx.Set("id", 6)
		fCtx.Set("token_id", info.TokenId)
		GetOpenAIImageTask(fCtx)
		require.Equal(t, http.StatusOK, fRec.Code)
		assert.Contains(t, fRec.Body.String(), `"status":"failed"`)
		assert.Contains(t, fRec.Body.String(), "upstream rate limit exceeded")
	})
}

func TestShutdownAsyncImageTasksWaitsAndCancelsOnDeadline(t *testing.T) {
	t.Run("waits for active worker to complete naturally before deadline", func(t *testing.T) {
		taskCtx, cancel := context.WithCancelCause(context.Background())
		asyncImageTasksMu.Lock()
		asyncImageTaskCancels["img_natural_finish"] = cancel
		asyncImageTasksMu.Unlock()
		asyncImageTasksWG.Add(1)

		finishedNaturally := false
		go func() {
			defer func() {
				asyncImageTasksMu.Lock()
				delete(asyncImageTaskCancels, "img_natural_finish")
				asyncImageTasksMu.Unlock()
				cancel(nil)
				asyncImageTasksWG.Done()
			}()
			time.Sleep(40 * time.Millisecond)
			finishedNaturally = taskCtx.Err() == nil
		}()

		shutdownCtx, shutdownCancel := context.WithTimeout(context.Background(), time.Second)
		defer shutdownCancel()
		require.NoError(t, ShutdownAsyncImageTasks(shutdownCtx))
		assert.True(t, finishedNaturally)
	})

	t.Run("cancels remaining worker with shutdown cause when deadline elapses", func(t *testing.T) {
		taskCtx, cancel := context.WithCancelCause(context.Background())
		asyncImageTasksMu.Lock()
		asyncImageTaskCancels["img_shutdown_cancel"] = cancel
		asyncImageTasksMu.Unlock()
		asyncImageTasksWG.Add(1)

		var observedCause error
		go func() {
			defer func() {
				asyncImageTasksMu.Lock()
				delete(asyncImageTaskCancels, "img_shutdown_cancel")
				asyncImageTasksMu.Unlock()
				cancel(nil)
				asyncImageTasksWG.Done()
			}()
			<-taskCtx.Done()
			observedCause = context.Cause(taskCtx)
		}()

		shutdownCtx, shutdownCancel := context.WithTimeout(context.Background(), 30*time.Millisecond)
		defer shutdownCancel()
		err := ShutdownAsyncImageTasks(shutdownCtx)
		assert.ErrorIs(t, err, context.DeadlineExceeded)
		assert.ErrorIs(t, observedCause, errAsyncImageServerShutdown)
	})
}

func TestFailAsyncOpenAIImageTaskOnServerShutdownClearsQuotaAndUsesInterruptedReason(t *testing.T) {
	gin.SetMode(gin.TestMode)
	setupAsyncImageTestDB(t)

	task := &model.Task{
		TaskID:   "img_shutdown_fail",
		Platform: constant.TaskPlatformOpenAIImage,
		UserId:   6,
		Quota:    1_500,
		Status:   model.TaskStatusInProgress,
		Progress: "10%",
	}
	require.NoError(t, task.Insert())

	taskCtx, cancel := context.WithCancelCause(context.Background())
	cancel(errAsyncImageServerShutdown)

	recorder := httptest.NewRecorder()
	bgCtx, _ := gin.CreateTestContext(recorder)
	bgCtx.Request = httptest.NewRequest(http.MethodPost, "/v1/images/generations?async=true", nil).WithContext(taskCtx)

	relayInfo := &relaycommon.RelayInfo{
		UserId:          6,
		OriginModelName: "gpt-image-2.5-sunburst",
	}
	apiErr := types.NewErrorWithStatusCode(errors.New("server shutting down"), types.ErrorCodeBadResponse, http.StatusServiceUnavailable, types.ErrOptionWithSkipRetry())

	failAsyncOpenAIImageTask(bgCtx, task, relayInfo, apiErr)

	var stored model.Task
	require.NoError(t, model.DB.Where("task_id = ?", task.TaskID).First(&stored).Error)
	assert.EqualValues(t, model.TaskStatusFailure, stored.Status)
	assert.Equal(t, service.AsyncImageInterruptedReason, stored.FailReason)
	assert.Zero(t, stored.Quota)
}
