package controller

import (
	"encoding/base64"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/middleware"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/service"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"github.com/QuantumNous/new-api/setting/system_setting"
	"github.com/QuantumNous/new-api/types"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func startMockMediaRelayOSS(t *testing.T) (*httptest.Server, func() map[string][]byte) {
	t.Helper()
	previousMain := common.MainDatabaseType()
	common.SetMainDatabaseType(common.DatabaseType(model.DB.Dialector.Name()))
	t.Cleanup(func() { common.SetMainDatabaseType(previousMain) })
	require.NoError(t, model.DB.AutoMigrate(&model.MediaRelayObject{}, &model.MediaDailyTraffic{}, &model.MediaTrafficOverride{}))
	var (
		mu      sync.Mutex
		objects = map[string][]byte{}
		mimes   = map[string]string{}
	)
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		key := strings.TrimPrefix(r.URL.Path, "/")
		switch r.Method {
		case http.MethodDelete:
			mu.Lock()
			delete(objects, key)
			delete(mimes, key)
			mu.Unlock()
			w.WriteHeader(http.StatusNoContent)
		case http.MethodPut:
			if source := strings.TrimPrefix(r.Header.Get("X-Amz-Copy-Source"), "/"); source != "" {
				mu.Lock()
				defer mu.Unlock()
				original, ok := objects[source]
				if !ok {
					w.WriteHeader(http.StatusNotFound)
					return
				}
				objects[key] = append([]byte(nil), original...)
				mimes[key] = mimes[source]
				_, _ = io.WriteString(w, `<CopyObjectResult><ETag>"test"</ETag></CopyObjectResult>`)
				return
			}
			body, err := io.ReadAll(r.Body)
			require.NoError(t, err)
			mu.Lock()
			objects[key] = body
			mimes[key] = r.Header.Get("Content-Type")
			mu.Unlock()
			w.WriteHeader(http.StatusOK)
		case http.MethodGet, http.MethodHead:
			mu.Lock()
			data, ok := objects[key]
			mimeType := mimes[key]
			mu.Unlock()
			if !ok {
				w.WriteHeader(http.StatusNotFound)
				return
			}
			w.Header().Set("Content-Type", mimeType)
			w.Header().Set("Content-Length", strconv.Itoa(len(data)))
			w.WriteHeader(http.StatusOK)
			if r.Method == http.MethodGet {
				_, _ = w.Write(data)
			}
		default:
			w.WriteHeader(http.StatusMethodNotAllowed)
		}
	}))
	t.Cleanup(server.Close)

	target := operation_setting.GetMediaRelaySetting()
	old := *target
	common.OptionMapRWMutex.Lock()
	*target = operation_setting.MediaRelaySetting{
		Enabled:         true,
		Provider:        operation_setting.MediaRelayProviderS3,
		Endpoint:        server.URL,
		Region:          "oss-cn-hongkong",
		Bucket:          "magirouter-media-hk",
		PublicBaseURL:   "https://media-oss.magirouter.com",
		KeyPrefix:       "magicanva/media",
		AccessKeyId:     "ak-test",
		AccessKeySecret: "sk-test",
		ForcePathStyle:  true,
		RetentionDays:   3,
		MaxFileSizeMB:   200,
	}
	common.OptionMapRWMutex.Unlock()
	t.Cleanup(func() {
		common.OptionMapRWMutex.Lock()
		*target = old
		common.OptionMapRWMutex.Unlock()
	})

	snapshot := func() map[string][]byte {
		mu.Lock()
		defer mu.Unlock()
		out := make(map[string][]byte, len(objects))
		for k, v := range objects {
			out[k] = append([]byte(nil), v...)
		}
		return out
	}
	return server, snapshot
}

// Dashboard previews always consume a task/key capability, including after
// persistence has replaced the original result URL with a managed download.
func TestDashboardTaskArtifactsStoredProjection(t *testing.T) {
	for _, kind := range []string{"plugin", "legacy", "image"} {
		t.Run(kind, func(t *testing.T) {
			task := setupGenericTaskTest(t)
			_, objects := startMockMediaRelayOSS(t)
			secret, address := common.CryptoSecret, system_setting.TaskPublicAddress
			t.Cleanup(func() { common.CryptoSecret, system_setting.TaskPublicAddress = secret, address })
			common.CryptoSecret, system_setting.TaskPublicAddress = "fixture-only", "https://gateway.example"
			task.Action = constant.TaskActionImageToVideo
			artifact := types.TaskArtifact{Key: "video", Type: "video", MimeType: "video/mp4"}
			switch kind {
			case "plugin":
				task.Platform = "google"
				task.PrivateData.Execution = &model.TaskExecutionSnapshot{TaskPlugin: &model.TaskPluginSnapshot{Key: "google", APIVersion: 1}}
				task.SetData(map[string]any{"response": map[string]any{"generateVideoResponse": map[string]any{
					"generatedSamples": []any{map[string]any{"video": map[string]any{"uri": "https://source.invalid/movie"}}},
				}}})
			case "image":
				task.Platform, task.Action = constant.TaskPlatformOpenAIImage, constant.TaskActionImageGeneration
				artifact = types.TaskArtifact{Key: "image-1", Type: "image", MimeType: "image/png"}
				task.SetData(service.OpenAIImageTaskResult{Images: []service.OpenAIImageArtifact{{Key: artifact.Key, MimeType: artifact.MimeType, URL: "https://source.invalid/image"}}})
			}
			const payload = "stored-artifact-content"
			stored, err := service.GetTaskArtifactStore().Persist(t.Context(), task, artifact, strings.NewReader(payload))
			require.NoError(t, err)
			require.Len(t, objects(), 1)
			task.PrivateData.StoredArtifacts = map[string]*model.StoredTaskArtifact{artifact.Key: storedRefToModel(stored)}
			task.PrivateData.ResultURL = stored.PublicURL
			require.NoError(t, model.DB.Save(task).Error)

			list := func() string {
				rec := httptest.NewRecorder()
				c, _ := gin.CreateTestContext(rec)
				c.Set("id", task.UserId)
				c.Set("role", common.RoleCommonUser)
				c.Params = gin.Params{{Key: "task_id", Value: task.TaskID}}
				c.Request = httptest.NewRequest(http.MethodGet, "/api/task/"+task.TaskID+"/artifacts", nil)
				GetDashboardTaskArtifacts(c)
				require.Equal(t, http.StatusOK, rec.Code)
				require.Equal(t, "private, no-store", rec.Header().Get("Cache-Control"))
				var response struct {
					Success bool `json:"success"`
					Data    struct {
						Artifacts []taskArtifactResponse `json:"artifacts"`
						Legacy    string                 `json:"legacy_content_url"`
					} `json:"data"`
				}
				require.NoError(t, common.Unmarshal(rec.Body.Bytes(), &response))
				require.True(t, response.Success)
				if !task.ResultRetrievable() {
					require.Empty(t, response.Data.Artifacts)
					require.Empty(t, response.Data.Legacy)
					return ""
				}
				raw := response.Data.Legacy
				if kind != "legacy" {
					require.Len(t, response.Data.Artifacts, 1)
					item := response.Data.Artifacts[0]
					require.Equal(t, artifact.Key, item.Key)
					require.Equal(t, artifact.Type, item.Type)
					raw = item.ContentURL
				}
				u, err := url.Parse(raw)
				require.NoError(t, err)
				require.Equal(t, "/v1/tasks/"+task.TaskID+"/artifacts/"+artifact.Key+"/content", u.Path)
				require.Equal(t, "gateway.example", u.Host)
				require.True(t, service.VerifyTaskArtifactAccess(u.Query().Get("access"), task.TaskID, artifact.Key))
				require.NotContains(t, rec.Body.String(), "source.invalid")
				require.NotContains(t, rec.Body.String(), stored.ObjectKey)
				return u.RequestURI()
			}
			path := list()
			engine := gin.New()
			engine.GET("/v1/tasks/:key/artifacts/:artifact_key/content", middleware.TokenOrTaskArtifactAccessAuth("key", "artifact_key"), TaskArtifactContent)
			get := func() *httptest.ResponseRecorder {
				rec := httptest.NewRecorder()
				engine.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, path, nil))
				return rec
			}
			download := get()
			require.Equal(t, http.StatusOK, download.Code)
			require.Equal(t, payload, download.Body.String())
			task.PrivateData.ResultDiscarded = true
			require.NoError(t, model.DB.Save(task).Error)
			require.Empty(t, list())
			require.Equal(t, http.StatusNotFound, get().Code)
		})
	}
}

func TestPersistLegacyVideoTaskArtifactToOSSAndServeAfterUpstreamExpires(t *testing.T) {
	task := setupGenericTaskTest(t)
	allowPrivateTaskMediaTest(t)
	_, snapshotObjects := startMockMediaRelayOSS(t)

	var upstreamExpired atomic.Bool
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if upstreamExpired.Load() {
			w.WriteHeader(http.StatusGone)
			return
		}
		w.Header().Set("Content-Type", "video/mp4")
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte("mp4-video-payload"))
	}))
	defer upstream.Close()

	task.Action = constant.TaskActionTextToVideo
	task.PrivateData.ResultURL = upstream.URL + "/temp-video.mp4"
	require.NoError(t, model.DB.Save(task).Error)

	persistTaskArtifactsNow(t.Context(), task)

	reloaded, exists, err := model.GetByTaskId(task.UserId, task.TaskID)
	require.NoError(t, err)
	require.True(t, exists)
	require.Contains(t, reloaded.PrivateData.StoredArtifacts, "video")
	stored := reloaded.PrivateData.StoredArtifacts["video"]
	assert.NotEmpty(t, stored.PublicURL)
	assert.NotContains(t, stored.PublicURL, "media-oss.magirouter.com")
	assert.True(t, isManagedMediaRelayURL(operation_setting.GetMediaRelaySettingSnapshot(), stored.PublicURL))
	assert.Equal(t, stored.PublicURL, reloaded.GetResultURL())
	assert.Len(t, snapshotObjects(), 1)

	// Even after upstream temporary link expires (HTTP 410), VideoProxy and
	// TaskArtifactContent both serve the persisted bytes from OSS.
	upstreamExpired.Store(true)

	gin.SetMode(gin.TestMode)
	videoRec := httptest.NewRecorder()
	videoCtx, _ := gin.CreateTestContext(videoRec)
	videoCtx.Set("id", task.UserId)
	videoCtx.Params = gin.Params{{Key: "task_id", Value: task.TaskID}}
	videoCtx.Request = httptest.NewRequest(http.MethodGet, "/v1/videos/"+task.TaskID+"/content", nil)
	VideoProxy(videoCtx)
	assert.Equal(t, http.StatusOK, videoRec.Code)
	assert.Equal(t, "mp4-video-payload", videoRec.Body.String())

	artRec := httptest.NewRecorder()
	artCtx, _ := gin.CreateTestContext(artRec)
	artCtx.Set(middleware.TaskArtifactAccessContextKey, true)
	artCtx.Params = gin.Params{{Key: "key", Value: task.TaskID}, {Key: "artifact_key", Value: "video"}}
	artCtx.Request = httptest.NewRequest(http.MethodGet, "/v1/tasks/"+task.TaskID+"/artifacts/video/content", nil)
	TaskArtifactContent(artCtx)
	assert.Equal(t, http.StatusOK, artRec.Code)
	assert.Equal(t, "mp4-video-payload", artRec.Body.String())
	var usage model.MediaDailyTraffic
	require.NoError(t, model.DB.Where("user_id = ?", task.UserId).First(&usage).Error)
	assert.Equal(t, int64(len("mp4-video-payload")), usage.UsedBytes)
	assert.Equal(t, 2*usage.UsedBytes, usage.DownloadBytes)
	require.NoError(t, model.ReserveMediaDownload(task.UserId, operation_setting.DefaultMediaDownloadLimitMB*operation_setting.BytesPerMiB-usage.DownloadBytes, time.Now()))
	blocked := httptest.NewRecorder()
	blockedCtx, _ := gin.CreateTestContext(blocked)
	blockedCtx.Set("id", task.UserId)
	blockedCtx.Params = videoCtx.Params
	blockedCtx.Request = videoCtx.Request.Clone(t.Context())
	VideoProxy(blockedCtx)
	assert.Equal(t, http.StatusTooManyRequests, blocked.Code)
	assert.NotContains(t, blocked.Body.String(), "mp4-video-payload")
}

func TestPersistAsyncOpenAIImageTaskArtifactsToOSSAndRetrieve(t *testing.T) {
	task := setupGenericTaskTest(t)
	allowPrivateTaskMediaTest(t)
	t.Setenv("IMAGE_ARTIFACT_DIR", t.TempDir())
	_, snapshotObjects := startMockMediaRelayOSS(t)

	var upstreamExpired atomic.Bool
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if upstreamExpired.Load() {
			w.WriteHeader(http.StatusGone)
			return
		}
		w.Header().Set("Content-Type", "image/png")
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte("upstream-png-bytes"))
	}))
	defer upstream.Close()

	task.Platform = constant.TaskPlatformOpenAIImage
	task.PrivateData.TokenId = 17
	b64Payload := base64.StdEncoding.EncodeToString([]byte("b64-png-bytes"))
	responseJSON, err := common.Marshal(map[string]any{
		"created": 1796000000,
		"data": []map[string]any{
			{"b64_json": b64Payload},
			{"url": upstream.URL + "/img2.png"},
		},
	})
	require.NoError(t, err)

	extracted, err := service.ExtractOpenAIImageArtifacts(task.TaskID, responseJSON)
	require.NoError(t, err)
	require.Len(t, extracted.Images, 2)
	require.NotEmpty(t, extracted.Images[0].LocalFile)

	changed := persistOpenAIImageTaskArtifacts(t.Context(), task, extracted)
	require.True(t, changed)
	assert.Empty(t, extracted.Images[0].LocalFile, "local file should be replaced once persisted to OSS")
	for _, image := range extracted.Images {
		assert.NotEmpty(t, image.URL)
		assert.NotContains(t, image.URL, "media-oss.magirouter.com")
	}
	assert.Len(t, snapshotObjects(), 2)

	task.SetData(extracted)
	require.NoError(t, model.DB.Save(task).Error)

	// Upstream disappears; both URL and b64_json retrieval still succeed via OSS.
	upstreamExpired.Store(true)

	gin.SetMode(gin.TestMode)
	urlRec := httptest.NewRecorder()
	urlCtx, _ := gin.CreateTestContext(urlRec)
	urlCtx.Set("id", task.UserId)
	urlCtx.Set("token_id", task.PrivateData.TokenId)
	urlCtx.Params = gin.Params{{Key: "task_id", Value: task.TaskID}}
	urlCtx.Request = httptest.NewRequest(http.MethodGet, "/v1/images/tasks/"+task.TaskID, nil)
	GetOpenAIImageTask(urlCtx)
	require.Equal(t, http.StatusOK, urlRec.Code)
	var urlResp struct {
		Data []struct {
			URL string `json:"url"`
		} `json:"data"`
	}
	require.NoError(t, common.Unmarshal(urlRec.Body.Bytes(), &urlResp))
	require.Len(t, urlResp.Data, 2)
	assert.Equal(t, extracted.Images[0].URL, urlResp.Data[0].URL)
	assert.Equal(t, extracted.Images[1].URL, urlResp.Data[1].URL)

	b64Rec := httptest.NewRecorder()
	b64Ctx, _ := gin.CreateTestContext(b64Rec)
	b64Ctx.Set("id", task.UserId)
	b64Ctx.Set("token_id", task.PrivateData.TokenId)
	b64Ctx.Params = gin.Params{{Key: "task_id", Value: task.TaskID}}
	b64Ctx.Request = httptest.NewRequest(http.MethodGet, "/v1/images/tasks/"+task.TaskID+"?response_format=b64_json", nil)
	GetOpenAIImageTask(b64Ctx)
	require.Equal(t, http.StatusOK, b64Rec.Code)
	var b64Resp struct {
		Data []struct {
			B64JSON string `json:"b64_json"`
		} `json:"data"`
	}
	require.NoError(t, common.Unmarshal(b64Rec.Body.Bytes(), &b64Resp))
	require.Len(t, b64Resp.Data, 2)
	assert.Equal(t, b64Payload, b64Resp.Data[0].B64JSON)
	assert.Equal(t, base64.StdEncoding.EncodeToString([]byte("upstream-png-bytes")), b64Resp.Data[1].B64JSON)
	var usage model.MediaDailyTraffic
	require.NoError(t, model.DB.Where("user_id = ?", task.UserId).First(&usage).Error)
	totalBytes := int64(len("b64-png-bytes") + len("upstream-png-bytes"))
	assert.Equal(t, totalBytes, usage.UsedBytes)
	assert.Equal(t, totalBytes, usage.DownloadBytes)
	second := task.PrivateData.StoredArtifacts[extracted.Images[1].Key]
	secondKey := second.ObjectKey
	second.ObjectKey = "missing-image"
	require.NoError(t, model.DB.Save(task).Error)
	unavailable := httptest.NewRecorder()
	unavailableCtx, _ := gin.CreateTestContext(unavailable)
	unavailableCtx.Set("id", task.UserId)
	unavailableCtx.Set("token_id", task.PrivateData.TokenId)
	unavailableCtx.Params = b64Ctx.Params
	unavailableCtx.Request = b64Ctx.Request.Clone(t.Context())
	GetOpenAIImageTask(unavailableCtx)
	assert.Equal(t, http.StatusBadGateway, unavailable.Code)
	assert.NotContains(t, unavailable.Body.String(), b64Payload)
	require.NoError(t, model.DB.First(&usage).Error)
	assert.Equal(t, totalBytes, usage.DownloadBytes)
	second.ObjectKey = secondKey
	require.NoError(t, model.DB.Save(task).Error)
	remainingOneShort := operation_setting.DefaultMediaDownloadLimitMB*operation_setting.BytesPerMiB - totalBytes + 1
	require.NoError(t, model.ReserveMediaDownload(task.UserId, remainingOneShort-usage.DownloadBytes, time.Now()))
	blocked := httptest.NewRecorder()
	blockedCtx, _ := gin.CreateTestContext(blocked)
	blockedCtx.Set("id", task.UserId)
	blockedCtx.Set("token_id", task.PrivateData.TokenId)
	blockedCtx.Params = b64Ctx.Params
	blockedCtx.Request = b64Ctx.Request.Clone(t.Context())
	GetOpenAIImageTask(blockedCtx)
	assert.Equal(t, http.StatusTooManyRequests, blocked.Code)
	assert.NotContains(t, blocked.Body.String(), b64Payload)
	require.NoError(t, model.DB.First(&usage).Error)
	assert.Equal(t, remainingOneShort, usage.DownloadBytes)
}
