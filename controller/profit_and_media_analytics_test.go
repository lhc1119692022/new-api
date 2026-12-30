package controller

import (
	"bytes"
	"crypto/sha256"
	"fmt"
	"image"
	"image/png"
	"net/http"
	"net/http/httptest"
	"os"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/middleware"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/service"
	"github.com/QuantumNous/new-api/setting"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"github.com/QuantumNous/new-api/setting/ratio_setting"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

type legacyMediaDailyTraffic struct {
	Id          int    `gorm:"primaryKey;autoIncrement"`
	UserId      int    `gorm:"not null;uniqueIndex:idx_media_daily_user_date"`
	TrafficDate string `gorm:"type:varchar(10);not null;uniqueIndex:idx_media_daily_user_date"`
	UsedBytes   int64  `gorm:"type:bigint;not null;default:0"`
	UploadCount int    `gorm:"type:int;not null;default:0"`
	UpdatedAt   int64  `gorm:"type:bigint;not null;default:0"`
}

func (legacyMediaDailyTraffic) TableName() string { return "media_daily_traffic" }

// The last version of the object index recorded only the file retention deadline.
type legacyMediaRelayObject struct {
	Id          int    `gorm:"primaryKey;autoIncrement"`
	UserId      int    `gorm:"not null;index:idx_media_obj_user_sha"`
	ObjectKey   string `gorm:"type:varchar(512);not null;uniqueIndex"`
	SHA256      string `gorm:"type:varchar(64);not null;default:'';index:idx_media_obj_user_sha"`
	SizeBytes   int64  `gorm:"type:bigint;not null;default:0"`
	ContentType string `gorm:"type:varchar(128);not null;default:''"`
	FileName    string `gorm:"type:varchar(255);not null;default:''"`
	PublicURL   string `gorm:"type:text;not null"`
	Status      string `gorm:"type:varchar(16);not null;default:'pending';index"`
	TrafficDate string `gorm:"type:varchar(10);not null;index"`
	ExpiresAt   int64  `gorm:"type:bigint;not null;default:0;index"`
	CreatedAt   int64  `gorm:"type:bigint;not null;default:0"`
}

func (legacyMediaRelayObject) TableName() string { return "media_relay_objects" }

func TestMediaConcurrencyFollowsVerifiedKey(t *testing.T) {
	db := modelManagementDB(t, "sqlite", "")
	require.NoError(t, db.AutoMigrate(&model.Token{}, &model.UserSubscription{}))
	saveAndRestoreConcurrencySettings(t)
	setting.SetUserConcurrencyLimitEnabled(true)
	setting.SetUserConcurrencyLimitDefault(5)
	require.NoError(t, setting.UpdateUserConcurrencyLimitGroupByJSONString(`{"default":2,"wide":6,"narrow":1,"auto":0}`))
	owner := model.User{Username: "media-limits", Group: "default", Status: common.UserStatusEnabled}
	require.NoError(t, db.Create(&owner).Error)
	for _, tc := range []struct {
		group string
		want  int
	}{{"wide", 6}, {"auto", 0}, {"narrow", 1}, {"inherited", 2}} {
		token := model.Token{UserId: owner.Id, Name: tc.group, Key: "media-limit-" + tc.group, Group: tc.group, UnlimitedQuota: true}
		require.NoError(t, db.Create(&token).Error)
		for _, endpoint := range []struct {
			path string
			read gin.HandlerFunc
		}{{"account", GetMediaAccount}, {"pricing", GetMediaPricing}} {
			ctx, rec := newTokenAutoGroupsAuthenticatedContext(t, http.MethodGet, "/api/media/"+endpoint.path+"?group=wide", nil, owner.Id)
			ctx.Set("token_id", token.Id)
			endpoint.read(ctx)
			require.Equal(t, "no-store", rec.Header().Get("Cache-Control"))
			require.NotContains(t, rec.Body.String(), token.Key)
			envelope := decodeAPIResponse(t, rec)
			require.True(t, envelope.Success)
			var data struct {
				Concurrency *setting.UserConcurrencySummary `json:"concurrency_limit"`
			}
			require.NoError(t, common.Unmarshal(envelope.Data, &data))
			require.NotNil(t, data.Concurrency, endpoint.path)
			require.True(t, data.Concurrency.Enabled)
			require.Equal(t, tc.want, data.Concurrency.EffectiveLimit, "%s %s", tc.group, endpoint.path)
		}
	}
	for _, tokenID := range []int{0, 99999} {
		ctx, rec := newTokenAutoGroupsAuthenticatedContext(t, http.MethodGet, "/api/media/account", nil, owner.Id)
		ctx.Set("token_id", tokenID)
		GetMediaAccount(ctx)
		envelope := decodeAPIResponse(t, rec)
		require.True(t, envelope.Success)
		var data map[string]any
		require.NoError(t, common.Unmarshal(envelope.Data, &data))
		require.Contains(t, data, "concurrency_limit")
		if tokenID == 0 {
			require.Equal(t, float64(2), data["concurrency_limit"].(map[string]any)["effective_limit"])
		} else {
			require.Nil(t, data["concurrency_limit"])
		}
	}
}

func TestMediaBatchUploadCompletesAfterAccountPricingAndKeyViews(t *testing.T) {
	db := modelManagementDB(t, "sqlite", "")
	require.NoError(t, db.AutoMigrate(&model.Token{}, &model.UserSession{}, &model.UserSubscription{}))
	model.InvalidatePricingCache()
	t.Cleanup(model.InvalidatePricingCache)
	owner := model.User{Username: "batch-owner", Role: common.RoleCommonUser, Status: common.UserStatusEnabled, Group: "default", AuthVersion: 1}
	require.NoError(t, db.Create(&owner).Error)
	_, session := createAccessTokenTestSession(t, owner.Id, "batch-owner-session")
	token := model.Token{UserId: owner.Id, Name: "batch", Key: "batchuploadfixture", Status: common.TokenStatusEnabled, ExpiredTime: -1, UnlimitedQuota: true}
	require.NoError(t, db.Create(&token).Error)
	key := "sk-" + token.Key
	oss, objects := startMockMediaRelayOSS(t)

	oldCT, oldNum, oldPeriod := common.CriticalRateLimitEnable, common.CriticalRateLimitNum, common.CriticalRateLimitDuration
	oldGlobal, oldMax, oldDuration := common.GlobalApiRateLimitEnable, common.GlobalApiRateLimitNum, common.GlobalApiRateLimitDuration
	t.Cleanup(func() {
		common.CriticalRateLimitEnable, common.CriticalRateLimitNum, common.CriticalRateLimitDuration = oldCT, oldNum, oldPeriod
		common.GlobalApiRateLimitEnable, common.GlobalApiRateLimitNum, common.GlobalApiRateLimitDuration = oldGlobal, oldMax, oldDuration
	})
	common.CriticalRateLimitEnable, common.CriticalRateLimitNum, common.CriticalRateLimitDuration = true, 20, 1200
	common.GlobalApiRateLimitEnable, common.GlobalApiRateLimitNum, common.GlobalApiRateLimitDuration = true, 360, 180
	router := gin.New()
	require.NoError(t, router.SetTrustedProxies(nil))
	router.Use(middleware.GlobalAPIRateLimit())
	router.POST("/api/token/:id/key", middleware.UserAuth(), middleware.TokenOperationAudit(), middleware.CriticalRateLimit(), middleware.DisableCache(), GetTokenKey)
	media := router.Group("/api/media")
	media.GET("/account", middleware.TokenAuthReadOnly(), middleware.MediaRateLimit(), GetMediaAccount)
	media.GET("/pricing", middleware.TokenAuthReadOnly(), middleware.MediaRateLimit(), GetMediaPricing)
	media.POST("/presign", middleware.TokenAuth(), middleware.MediaRateLimit(), PresignMediaUpload)
	media.POST("/complete", middleware.TokenAuth(), middleware.MediaRateLimit(), CompleteMediaUpload)
	request := func(method, path, credential string, body any) []byte {
		t.Helper()
		var payload []byte
		if body != nil {
			encoded, err := common.Marshal(body)
			require.NoError(t, err)
			payload = encoded
		}
		req := httptest.NewRequest(method, path, bytes.NewReader(payload))
		req.RemoteAddr = "192.0.2.218:4321"
		req.Header.Set("Authorization", "Bearer "+credential)
		req.Header.Set("Content-Type", "application/json")
		recorder := httptest.NewRecorder()
		router.ServeHTTP(recorder, req)
		require.Equal(t, http.StatusOK, recorder.Code, "%s %s (scope: %s)", method, path, recorder.Header().Get("X-RateLimit-Scope"))
		response := decodeAPIResponse(t, recorder)
		require.True(t, response.Success, "%s %s: %s", method, path, response.Message)
		return response.Data
	}

	// These 18 calls and both presigns exhausted the old 20-request IP window before either completion.
	for range 9 {
		request(http.MethodGet, "/api/media/account", key, nil)
	}
	for range 5 {
		request(http.MethodGet, "/api/media/pricing", key, nil)
	}
	for range 4 {
		request(http.MethodPost, "/api/token/"+strconv.Itoa(token.Id)+"/key", session, nil)
	}
	type upload struct {
		service.PresignedMediaUpload
		ID int `json:"object_id"`
	}
	var batch [2]upload
	var total int64
	for i := range batch {
		var buf bytes.Buffer
		require.NoError(t, png.Encode(&buf, image.NewNRGBA(image.Rect(0, 0, i+1, 1))))
		size := int64(buf.Len())
		total += size
		data := request(http.MethodPost, "/api/media/presign", key, mediaPresignRequest{
			FileName: fmt.Sprintf("batch-%d.png", i), ContentType: "image/png", SizeBytes: size, SHA256: fmt.Sprintf("%x", sha256.Sum256(buf.Bytes())),
		})
		item := &batch[i]
		require.NoError(t, common.Unmarshal(data, item))
		require.Positive(t, item.ID)
		require.Equal(t, http.MethodPut, item.UploadMethod)
		require.True(t, strings.HasPrefix(item.UploadURL, oss.URL+"/"))
		put, err := http.NewRequestWithContext(t.Context(), item.UploadMethod, item.UploadURL, &buf)
		require.NoError(t, err)
		for name, value := range item.UploadHeaders {
			put.Header.Set(name, value)
		}
		resp, err := oss.Client().Do(put)
		require.NoError(t, err)
		_ = resp.Body.Close()
		require.Equal(t, http.StatusOK, resp.StatusCode)
	}
	require.NotEqual(t, batch[0].ID, batch[1].ID)
	require.Len(t, objects(), 2)

	// Retrying the first confirmation must neither create a third upload nor charge its bytes again.
	for _, item := range []upload{batch[0], batch[1], batch[0]} {
		data := request(http.MethodPost, "/api/media/complete", key, mediaObjectActionRequest{ObjectId: item.ID})
		var completed upload
		require.NoError(t, common.Unmarshal(data, &completed))
		assert.Equal(t, item.ID, completed.ID)
		assert.Equal(t, item.PublicURL, completed.PublicURL)
		stored, err := model.GetUserMediaRelayObject(owner.Id, item.ID)
		require.NoError(t, err)
		assert.Equal(t, model.MediaRelayObjectStatusReady, stored.Status)
	}
	quota, err := model.GetUserMediaTrafficQuota(owner.Id, time.Now())
	require.NoError(t, err)
	assert.Equal(t, 2, quota.UploadCount)
	assert.Equal(t, total, quota.UsedBytes)
	assert.Equal(t, total, quota.StorageUsedBytes)
	assert.Zero(t, quota.DownloadBytes)
}

func TestMediaUploadLinksMeterOnlyReadyContentForOwner(t *testing.T) {
	task := setupGenericTaskTest(t)
	startMockMediaRelayOSS(t)
	router := gin.New()
	router.GET("/api/media/content/*object_key", DownloadMediaObject)
	router.HEAD("/api/media/content/*object_key", DownloadMediaObject)
	owner := router.Group("/api/user/media", func(ctx *gin.Context) { ctx.Set("id", task.UserId) })
	owner.GET("/quota", GetMediaQuota)
	owner.POST("/presign", PresignMediaUpload)
	owner.POST("/complete", CompleteMediaUpload)
	owner.POST("/abort", AbortMediaUpload)
	request := func(method, path, body string) *httptest.ResponseRecorder {
		recorder := httptest.NewRecorder()
		router.ServeHTTP(recorder, httptest.NewRequest(method, path, strings.NewReader(body)))
		return recorder
	}
	presign := `{"file_name":"sample.png","content_type":"image/png","size_bytes":4,"sha256":"` + strings.Repeat("a", 64) + `"}`
	recorder := request(http.MethodPost, "/api/user/media/presign", presign)
	require.Equal(t, http.StatusOK, recorder.Code)
	var response struct {
		Data struct {
			ID          int    `json:"object_id"`
			Key         string `json:"object_key"`
			UploadURL   string `json:"upload_url"`
			PublicURL   string `json:"public_url"`
			SignedUntil int64  `json:"signed_until"`
			ExpiresAt   int64  `json:"expires_at"`
		} `json:"data"`
	}
	require.NoError(t, common.Unmarshal(recorder.Body.Bytes(), &response))
	object := response.Data
	require.NotEmpty(t, object.Key)
	pending, err := model.GetUserMediaRelayObject(task.UserId, object.ID)
	require.NoError(t, err)
	assert.Positive(t, pending.SignedUntil)
	assert.Equal(t, object.SignedUntil, pending.SignedUntil)
	assert.Less(t, pending.SignedUntil, object.ExpiresAt)
	assert.Equal(t, service.MediaDownloadURL(object.Key), object.PublicURL)
	assert.NotContains(t, object.PublicURL, "media-oss.magirouter.com")
	assert.Equal(t, http.StatusNotFound, request(http.MethodGet, object.PublicURL, "").Code)
	put, err := http.NewRequestWithContext(t.Context(), http.MethodPut, object.UploadURL, strings.NewReader("data"))
	require.NoError(t, err)
	put.Header.Set("Content-Type", "image/png")
	uploaded, err := http.DefaultClient.Do(put)
	require.NoError(t, err)
	_ = uploaded.Body.Close()
	require.Equal(t, http.StatusOK, uploaded.StatusCode)
	completed := request(http.MethodPost, "/api/user/media/complete", `{"object_id":`+strconv.Itoa(object.ID)+`}`)
	require.Equal(t, http.StatusOK, completed.Code)
	assert.Contains(t, completed.Body.String(), object.PublicURL)
	cancelled := request(http.MethodPost, "/api/user/media/abort", `{"object_id":`+strconv.Itoa(object.ID)+`}`)
	assert.Contains(t, cancelled.Body.String(), `"aborted":false`)
	assert.Equal(t, http.StatusOK, request(http.MethodHead, object.PublicURL, "").Code)
	require.Equal(t, "data", request(http.MethodGet, object.PublicURL, "").Body.String())
	assert.Contains(t, request(http.MethodPost, "/api/user/media/presign", presign).Body.String(), `"reused":true`)
	quota, err := model.GetUserMediaTrafficQuota(task.UserId, time.Now())
	require.NoError(t, err)
	assert.Equal(t, int64(4), quota.StorageUsedBytes)
	assert.Equal(t, int64(4), quota.DownloadBytes)
	missing := request(http.MethodPost, "/api/user/media/presign", `{"file_name":"closed.png","content_type":"image/png","size_bytes":7}`)
	require.Equal(t, http.StatusOK, missing.Code)
	require.NoError(t, common.Unmarshal(missing.Body.Bytes(), &response))
	require.NoError(t, model.DB.Model(&model.MediaRelayObject{}).Where("id = ?", response.Data.ID).
		Update("signed_until", time.Now().Add(-6*time.Minute).Unix()).Error)
	account := request(http.MethodGet, "/api/user/media/quota", "")
	require.Equal(t, http.StatusOK, account.Code)
	var current struct {
		Data model.MediaTrafficQuotaSummary `json:"data"`
	}
	require.NoError(t, common.Unmarshal(account.Body.Bytes(), &current))
	assert.Equal(t, int64(4), current.Data.StorageUsedBytes)
	assert.Positive(t, current.Data.ImageRetentionHours)
	require.NoError(t, model.ReserveMediaDownload(task.UserId, quota.RemainingBytes, time.Now()))
	blocked := request(http.MethodGet, object.PublicURL, "")
	assert.Equal(t, http.StatusTooManyRequests, blocked.Code)
	assert.Contains(t, blocked.Body.String(), "MEDIA_DAILY_DOWNLOAD_EXCEEDED")
	require.NoError(t, model.DB.Model(&model.MediaRelayObject{}).Where("id = ?", object.ID).Update("expires_at", time.Now().Unix()).Error)
	assert.Equal(t, http.StatusNotFound, request(http.MethodGet, object.PublicURL, "").Code)
}

func TestPublicAssets(t *testing.T) {
	dir := t.TempDir()
	t.Setenv("MEDIA_PUBLIC_ASSET_DIR", dir)
	t.Setenv("MEDIA_ASSET_BUCKET", "")
	router := gin.New()
	public := router.Group(service.PublicAssetPath)
	public.GET("", ListPublicAssets)
	public.GET("/:group/:name", DownloadPublicAsset)
	public.HEAD("/:group/:name", DownloadPublicAsset)
	get := func(method, target string) *httptest.ResponseRecorder {
		response := httptest.NewRecorder()
		router.ServeHTTP(response, httptest.NewRequest(method, target, nil))
		return response
	}
	assert.Equal(t, http.StatusServiceUnavailable, get(http.MethodGet, service.PublicAssetPath).Code)
	catalog := `{"items":[
		{"id":"lead","kind":"character","purpose":"library","name":"Lead","description":"Blue coat","cover":"lead.png"},
		{"id":"fixed","kind":"style","purpose":"library","name":"Preset","description":"Support only"},
		{"id":"extra","kind":"character","purpose":"support","name":"Extra","description":"Hidden"},
		{"id":"lead","kind":"character","purpose":"library","name":"Duplicate","description":"Duplicate"}
	]}`
	require.NoError(t, os.WriteFile(dir+"/library.json", []byte(catalog), 0o600))
	result := get(http.MethodGet, service.PublicAssetPath)
	require.Equal(t, http.StatusOK, result.Code)
	var body struct {
		Data struct {
			Items []service.PublicCharacter `json:"items"`
		} `json:"data"`
	}
	require.NoError(t, common.Unmarshal(result.Body.Bytes(), &body))
	require.Len(t, body.Data.Items, 1)
	assert.Equal(t, "Lead", body.Data.Items[0].Name)
	assert.Equal(t, service.PublicAssetPath+"/characters/lead.png", body.Data.Items[0].ImageURL)
	require.NoError(t, os.Mkdir(dir+"/drama-styles", 0o755))
	image := []byte("\x89PNG\r\n\x1a\n")
	require.NoError(t, os.WriteFile(dir+"/drama-styles/ink.png", image, 0o600))
	url := service.PublicAssetURL("drama-styles", "ink.png")
	cover := get(http.MethodGet, url)
	assert.Equal(t, http.StatusOK, cover.Code)
	assert.Equal(t, image, cover.Body.Bytes())
	assert.Equal(t, "image/png", cover.Header().Get("Content-Type"))
	assert.Equal(t, "nosniff", cover.Header().Get("X-Content-Type-Options"))
	assert.Contains(t, cover.Header().Get("Cache-Control"), "public")
	assert.Empty(t, get(http.MethodHead, url).Body.Bytes())
	assert.Equal(t, http.StatusNotFound, get(http.MethodPost, url).Code)
	assert.Empty(t, service.PublicAssetURL("drama-styles", "../ink.png"))
	assert.Empty(t, service.PublicAssetURL("private", "ink.png"))
	require.NoError(t, os.WriteFile(dir+"/drama-styles/other.png", []byte("<html>"), 0o600))
	assert.Equal(t, http.StatusNotFound, get(http.MethodGet, service.PublicAssetPath+"/drama-styles/other.png").Code)
}

func TestPersonalMediaAssets(t *testing.T) {
	owner, _ := setupAccessTokenAudit(t)
	_, session := createAccessTokenTestSession(t, owner.Id, "asset-owner")
	reader, _ := createScopedAccessToken(t, owner.Id, 0, "profile:read")
	other := model.User{Username: "asset-other", Role: common.RoleCommonUser, Status: common.UserStatusEnabled, AuthVersion: 1, AffCode: "asset-02"}
	require.NoError(t, model.DB.Create(&other).Error)
	_, otherSession := createAccessTokenTestSession(t, other.Id, "asset-other")
	_, objects := startMockMediaRelayOSS(t)
	const path = "/api/user/media/assets"
	router := gin.New()
	router.GET("/api/media/content/*object_key", DownloadMediaObject)
	private := router.Group(path, middleware.DisableCache(), middleware.UserAuth())
	private.POST("", SaveMediaAsset)
	private.POST("/move", MoveMediaAssets)
	private.GET("", ListMediaAssets)
	private.GET("/:id/content", DownloadMediaAsset)
	private.HEAD("/:id/content", DownloadMediaAsset)
	private.DELETE("/:id", DeleteMediaAsset)
	request := func(method, target, account, kind, body string) *httptest.ResponseRecorder {
		req := httptest.NewRequest(method, target, strings.NewReader(body))
		if account != "" {
			req.Header.Set("Authorization", "Bearer "+account)
		}
		req.Header.Set("X-Asset-Title", "%E5%8E%9F%E4%BB%B6")
		if body == "first take" {
			req.Header.Set("X-Asset-Library", "prompt")
			req.Header.Set("X-Asset-Category", "image")
		}
		req.Header.Set("Content-Type", kind)
		response := httptest.NewRecorder()
		router.ServeHTTP(response, req)
		return response
	}
	t.Setenv("MEDIA_ASSET_BUCKET", "")
	assert.Equal(t, http.StatusUnauthorized, request(http.MethodGet, path, "", "", "").Code)
	assert.Equal(t, http.StatusForbidden, request(http.MethodGet, path, reader, "", "").Code)
	assert.Equal(t, http.StatusServiceUnavailable, request(http.MethodPost, path, session, "text/plain", "local only").Code)
	assert.Empty(t, objects())
	const bucket = "personal-asset-test"
	t.Setenv("MEDIA_ASSET_BUCKET", bucket)
	assert.Equal(t, http.StatusBadRequest, request(http.MethodPost, path, session, "image/png", "not an image").Code)
	assert.Equal(t, http.StatusBadRequest, request(http.MethodPost, path, session, "text/plain", "").Code)
	const original = "first take"
	saved := request(http.MethodPost, path, session, "text/plain", original)
	require.Equal(t, http.StatusOK, saved.Code, saved.Body.String())
	var response struct {
		Data struct {
			Item   mediaAssetView `json:"item"`
			Reused bool           `json:"reused"`
		} `json:"data"`
	}
	require.NoError(t, common.Unmarshal(saved.Body.Bytes(), &response))
	item := response.Data.Item
	assert.False(t, response.Data.Reused)
	assert.Equal(t, "原件", item.Title)
	assert.Equal(t, "prompt", item.LibraryKind)
	assert.Equal(t, "image", item.LibraryCategory)
	assert.Equal(t, int64(len(original)), item.SizeBytes)
	assert.NotContains(t, saved.Body.String(), bucket)
	assert.NotContains(t, saved.Body.String(), "public_url")
	asset, err := model.GetMediaAsset(owner.Id, bucket, item.ID)
	require.NoError(t, err)
	assert.Zero(t, asset.ExpiresAt)
	assert.Empty(t, asset.PublicURL)
	assert.True(t, strings.HasPrefix(asset.ObjectKey, "magicanva/assets/u"+strconv.Itoa(owner.Id)+"/"))
	assert.Equal(t, original, string(objects()[bucket+"/"+asset.ObjectKey]))
	assert.Equal(t, http.StatusNotFound, request(http.MethodGet, "/api/media/content/"+asset.ObjectKey, "", "", "").Code)
	_, err = model.GetUserMediaRelayObject(owner.Id, item.ID)
	assert.ErrorIs(t, err, model.ErrMediaRelayObjectNotFound)
	_, err = model.AbortUserMediaRelayObject(owner.Id, item.ID, time.Now())
	assert.ErrorIs(t, err, model.ErrMediaRelayObjectNotFound)

	duplicate := request(http.MethodPost, path, session, "text/plain", original)
	require.NoError(t, common.Unmarshal(duplicate.Body.Bytes(), &response))
	assert.True(t, response.Data.Reused)
	assert.Equal(t, item.ID, response.Data.Item.ID)
	assert.Len(t, objects(), 1)
	idPath := path + "/" + strconv.Itoa(item.ID)
	assert.Contains(t, request(http.MethodGet, path, otherSession, "", "").Body.String(), `"items":[]`)
	assert.Equal(t, http.StatusNotFound, request(http.MethodGet, idPath+"/content", otherSession, "", "").Code)
	assert.Equal(t, http.StatusNotFound, request(http.MethodDelete, idPath, otherSession, "", "").Code)
	assert.Equal(t, http.StatusOK, request(http.MethodHead, idPath+"/content", session, "", "").Code)
	got := request(http.MethodGet, idPath+"/content", session, "", "")
	require.Equal(t, original, got.Body.String())
	assert.Contains(t, got.Header().Get("Cache-Control"), "no-store")
	quota, err := model.GetUserMediaTrafficQuota(owner.Id, time.Now())
	require.NoError(t, err)
	assert.True(t, quota.AssetStorageEnabled)
	assert.Equal(t, item.SizeBytes, quota.AssetStorageUsedBytes)
	assert.Zero(t, quota.StorageUsedBytes)
	assert.Equal(t, item.SizeBytes, quota.DailyDownloadUsedBytes)
	require.NoError(t, model.ReserveMediaDownload(owner.Id, quota.RemainingBytes, time.Now()))
	assert.Equal(t, http.StatusTooManyRequests, request(http.MethodGet, idPath+"/content", session, "", "").Code)
	assert.Equal(t, http.StatusOK, request(http.MethodGet, path, session, "", "").Code)

	// Simulate a crash after the bucket accepted the PUT but before publication.
	require.NoError(t, model.DB.Model(asset).Updates(map[string]any{"status": model.MediaRelayObjectStatusPending, "signed_until": time.Now().Add(-time.Hour).Unix()}).Error)
	assert.Equal(t, http.StatusConflict, request(http.MethodPost, path, session, "text/plain", original).Code)
	service.ReconcileUserMediaUploads(t.Context(), owner.Id, time.Now())
	assert.Contains(t, request(http.MethodGet, path, session, "", "").Body.String(), item.SHA256)
	reservation := &model.MediaRelayObject{ObjectKey: "pending-job", ExpiresAt: time.Now().Add(time.Hour).Unix()}
	_, err = model.ReserveUserMediaDailyTraffic(owner.Id, quota.StorageLimitBytes, time.Now(), reservation)
	require.NoError(t, err)
	blocked := request(http.MethodDelete, idPath, session, "", "")
	assert.Equal(t, http.StatusTooManyRequests, blocked.Code)
	assert.Contains(t, blocked.Body.String(), "ASSET_TRASH_FULL")
	assert.Equal(t, original, string(objects()[bucket+"/"+asset.ObjectKey]))
	_, err = model.AbortUserMediaRelayObject(owner.Id, reservation.Id, time.Now())
	require.NoError(t, err)
	trash := request(http.MethodDelete, idPath, session, "", "")
	require.Equal(t, http.StatusOK, trash.Code, trash.Body.String())
	require.NoError(t, common.Unmarshal(trash.Body.Bytes(), &response))
	trashed := response.Data.Item
	require.NotEqual(t, item.ID, trashed.ID)
	assert.Equal(t, item.SHA256, trashed.SHA256)
	assert.Equal(t, item.LibraryKind, trashed.LibraryKind)
	assert.Equal(t, int64(3*86400), trashed.ExpiresAt-trashed.CreatedAt)
	require.Len(t, objects(), 1)
	for key, raw := range objects() {
		assert.True(t, strings.HasPrefix(key, "magirouter-media-hk/magicanva/recycle/"))
		assert.NotContains(t, key, "/magicanva/media/")
		assert.Equal(t, original, string(raw))
	}
	recycle, err := model.GetTrashedMediaAsset(owner.Id, "magirouter-media-hk", trashed.ID, time.Now())
	require.NoError(t, err)
	assert.Equal(t, http.StatusNotFound, request(http.MethodGet, "/api/media/content/"+recycle.ObjectKey, "", "", "").Code)
	reused, err := model.FindReusableMediaRelayObject(owner.Id, item.SHA256, item.SizeBytes, time.Now())
	require.NoError(t, err)
	assert.Nil(t, reused, "a private trash object must never become a public upload link")
	assert.Contains(t, request(http.MethodGet, path+"?scope=trash", session, "", "").Body.String(), item.SHA256)
	assert.NotContains(t, request(http.MethodGet, path+"?scope=trash", otherSession, "", "").Body.String(), item.SHA256)
	assert.Equal(t, http.StatusNotFound, request(http.MethodGet, idPath+"/content", session, "", "").Code)
	quota, err = model.GetUserMediaTrafficQuota(owner.Id, time.Now())
	require.NoError(t, err)
	assert.Zero(t, quota.AssetStorageUsedBytes)
	assert.Equal(t, item.SizeBytes, quota.StorageUsedBytes)
	assert.Zero(t, quota.RemainingBytes)
	restore := `{"action":"restore","ids":[` + strconv.Itoa(trashed.ID) + `]}`
	assert.Contains(t, request(http.MethodPost, path+"/move", otherSession, "application/json", restore).Body.String(), "ASSET_NOT_FOUND")
	assert.Equal(t, http.StatusForbidden, request(http.MethodPost, path+"/move", reader, "application/json", restore).Code)
	filler, _, err := model.ReserveMediaAsset(owner.Id, "another asset", "video/mp4", "filler", strings.Repeat("c", 64), quota.AssetStorageLimitBytes, time.Now(), model.MediaAssetLibrary{})
	require.NoError(t, err)
	assert.Contains(t, request(http.MethodPost, path+"/move", session, "application/json", restore).Body.String(), "ASSET_STORAGE_EXCEEDED")
	assert.Contains(t, request(http.MethodGet, path+"?scope=trash", session, "", "").Body.String(), item.SHA256)
	require.NoError(t, model.ReleaseMissingMediaUpload(owner.Id, filler.Id, time.Now()))
	assert.Equal(t, http.StatusBadRequest, request(http.MethodPost, path+"/move", session, "application/json", `{"action":"trash","ids":[1,1]}`).Code)
	assert.Contains(t, request(http.MethodPost, path+"/move", session, "application/json", restore).Body.String(), item.SHA256)
	assert.Contains(t, request(http.MethodPost, path+"/move", session, "application/json", restore).Body.String(), "ASSET_NOT_FOUND")
	assert.Contains(t, request(http.MethodGet, path+"?scope=trash", session, "", "").Body.String(), `"items":[]`)
	quota, err = model.GetUserMediaTrafficQuota(owner.Id, time.Now())
	require.NoError(t, err)
	assert.Equal(t, item.SizeBytes, quota.AssetStorageUsedBytes)
	assert.Zero(t, quota.StorageUsedBytes)
	assert.Zero(t, quota.RemainingBytes)
	require.Len(t, objects(), 1)
	for key, raw := range objects() {
		assert.True(t, strings.HasPrefix(key, bucket+"/magicanva/assets/"))
		assert.Equal(t, original, string(raw))
	}
	items, err := model.ListMediaAssets(owner.Id, bucket, 0, 10)
	require.NoError(t, err)
	require.Len(t, items, 1)
	assert.Equal(t, "prompt", items[0].LibraryKind)
	assert.Equal(t, "image", items[0].LibraryCategory)
	another := request(http.MethodPost, path, session, "text/plain", "second take")
	require.Equal(t, http.StatusOK, another.Code)
	require.NoError(t, common.Unmarshal(another.Body.Bytes(), &response))
	batch := `{"action":"trash","ids":[` + strconv.Itoa(items[0].Id) + `,` + strconv.Itoa(response.Data.Item.ID) + `,98765]}`
	result := request(http.MethodPost, path+"/move", session, "application/json", batch)
	require.Equal(t, http.StatusOK, result.Code)
	assert.Contains(t, result.Body.String(), "ASSET_NOT_FOUND")
	assert.Equal(t, 2, strings.Count(result.Body.String(), `"expires_at"`))
	rows, err := model.ListMediaTrash(owner.Id, "magirouter-media-hk", 0, 10, time.Now())
	require.NoError(t, err)
	require.Len(t, rows, 2)
	future := time.Now().Add(4 * 24 * time.Hour)
	rows, err = model.ListMediaTrash(owner.Id, "magirouter-media-hk", 0, 10, future)
	require.NoError(t, err)
	assert.Empty(t, rows)
	quota, err = model.GetUserMediaTrafficQuota(owner.Id, future)
	require.NoError(t, err)
	assert.Zero(t, quota.StorageUsedBytes)
	assert.Zero(t, quota.AssetStorageUsedBytes)
}

func TestPersonalMediaFavorites(t *testing.T) {
	owner, _ := setupAccessTokenAudit(t)
	_, session := createAccessTokenTestSession(t, owner.Id, "fav-owner")
	reader, _ := createScopedAccessToken(t, owner.Id, 0, "profile:read")
	other := model.User{Username: "fav-other", Role: common.RoleCommonUser, Status: common.UserStatusEnabled, AuthVersion: 1, AffCode: "fav-02"}
	require.NoError(t, model.DB.Create(&other).Error)
	_, otherSession := createAccessTokenTestSession(t, other.Id, "fav-other")
	_, _ = startMockMediaRelayOSS(t)
	require.NoError(t, model.DB.AutoMigrate(&model.MediaAssetFavorite{}))

	const favPath = "/api/user/media/favorites"
	const assetPath = "/api/user/media/assets"
	router := gin.New()
	media := router.Group("/api/user/media", middleware.DisableCache(), middleware.UserAuth())
	media.POST("/assets", SaveMediaAsset)
	media.POST("/assets/move", MoveMediaAssets)
	media.GET("/favorites", ListMediaFavorites)
	media.PUT("/favorites/:target_type/:target_key", PutMediaFavorite)
	media.DELETE("/favorites/:target_type/:target_key", DeleteMediaFavorite)

	do := func(method, target, token, contentType, body string) *httptest.ResponseRecorder {
		req := httptest.NewRequest(method, target, strings.NewReader(body))
		if token != "" {
			req.Header.Set("Authorization", "Bearer "+token)
		}
		if contentType != "" {
			req.Header.Set("Content-Type", contentType)
		}
		req.Header.Set("X-Asset-Title", "%E6%94%B6%E8%97%8F%E6%B5%8B%E8%AF%95")
		rec := httptest.NewRecorder()
		router.ServeHTTP(rec, req)
		return rec
	}

	sampleHash := strings.Repeat("a", 64)
	t.Setenv("MEDIA_ASSET_BUCKET", "")

	// Auth checks
	assert.Equal(t, http.StatusUnauthorized, do(http.MethodGet, favPath, "", "", "").Code)
	assert.Equal(t, http.StatusForbidden, do(http.MethodGet, favPath, reader, "", "").Code)
	assert.Equal(t, http.StatusForbidden, do(http.MethodPut, favPath+"/public/public-lead", reader, "", "").Code)

	// Unconfigured bucket: list and public favorites still work, cloud favorite returns 503
	empty := do(http.MethodGet, favPath, session, "", "")
	require.Equal(t, http.StatusOK, empty.Code, empty.Body.String())
	assert.Contains(t, empty.Body.String(), `"items":[]`)
	pubPut := do(http.MethodPut, favPath+"/public/public-lead", session, "", "")
	require.Equal(t, http.StatusOK, pubPut.Code, pubPut.Body.String())
	assert.Contains(t, pubPut.Body.String(), `"target_type":"public"`)
	assert.Contains(t, pubPut.Body.String(), `"target_key":"public-lead"`)
	cloudDisabled := do(http.MethodPut, favPath+"/cloud/"+sampleHash, session, "", "")
	assert.Equal(t, http.StatusServiceUnavailable, cloudDisabled.Code)
	assert.Contains(t, cloudDisabled.Body.String(), "ASSET_STORAGE_DISABLED")

	// Input validation
	for _, invalid := range []string{
		"/other/public-lead",
		"/public/UPPER",
		"/public/" + strings.Repeat("a", 81),
		"/public/-bad",
		"/cloud/" + strings.Repeat("A", 64),
		"/cloud/abc123",
	} {
		assert.Equal(t, http.StatusBadRequest, do(http.MethodPut, favPath+invalid, session, "", "").Code, invalid)
		assert.Equal(t, http.StatusBadRequest, do(http.MethodDelete, favPath+invalid, session, "", "").Code, invalid)
	}

	// With personal bucket enabled
	const bucket = "fav-asset-test"
	t.Setenv("MEDIA_ASSET_BUCKET", bucket)
	saved := do(http.MethodPost, assetPath, session, "text/plain", "favorite original content")
	require.Equal(t, http.StatusOK, saved.Code, saved.Body.String())
	var savedResp struct {
		Data struct {
			Item mediaAssetView `json:"item"`
		} `json:"data"`
	}
	require.NoError(t, common.Unmarshal(saved.Body.Bytes(), &savedResp))
	item := savedResp.Data.Item

	// Other user cannot favorite owner's asset by SHA-256
	otherAttempt := do(http.MethodPut, favPath+"/cloud/"+item.SHA256, otherSession, "", "")
	assert.Equal(t, http.StatusNotFound, otherAttempt.Code)
	assert.Contains(t, otherAttempt.Body.String(), "ASSET_NOT_FOUND")

	// Owner favorites cloud asset idempotently
	put1 := do(http.MethodPut, favPath+"/cloud/"+item.SHA256, session, "", "")
	require.Equal(t, http.StatusOK, put1.Code, put1.Body.String())
	put2 := do(http.MethodPut, favPath+"/cloud/"+item.SHA256, session, "", "")
	require.Equal(t, http.StatusOK, put2.Code, put2.Body.String())
	rows, err := model.ListMediaFavorites(owner.Id)
	require.NoError(t, err)
	assert.Len(t, rows, 2)

	// Isolation: other user sees empty list
	assert.Contains(t, do(http.MethodGet, favPath, otherSession, "", "").Body.String(), `"items":[]`)

	// Recycle and restore changes asset ID while preserving SHA-256 favorite
	trashResp := do(http.MethodPost, assetPath+"/move", session, "application/json", `{"action":"trash","ids":[`+strconv.Itoa(item.ID)+`]}`)
	require.Equal(t, http.StatusOK, trashResp.Code, trashResp.Body.String())
	var moveResp struct {
		Data struct {
			Results []struct {
				Item mediaAssetView `json:"item"`
			} `json:"results"`
		} `json:"data"`
	}
	require.NoError(t, common.Unmarshal(trashResp.Body.Bytes(), &moveResp))
	require.Len(t, moveResp.Data.Results, 1)
	trashedID := moveResp.Data.Results[0].Item.ID
	restoreResp := do(http.MethodPost, assetPath+"/move", session, "application/json", `{"action":"restore","ids":[`+strconv.Itoa(trashedID)+`]}`)
	require.Equal(t, http.StatusOK, restoreResp.Code, restoreResp.Body.String())
	require.NoError(t, common.Unmarshal(restoreResp.Body.Bytes(), &moveResp))
	require.NotEqual(t, item.ID, moveResp.Data.Results[0].Item.ID)
	assert.Equal(t, item.SHA256, moveResp.Data.Results[0].Item.SHA256)
	listResp := do(http.MethodGet, favPath, session, "", "")
	require.Equal(t, http.StatusOK, listResp.Code)
	assert.Contains(t, listResp.Body.String(), item.SHA256)

	// Deleting favorites works idempotently and even after cloud asset is trashed
	trashAgain := do(http.MethodPost, assetPath+"/move", session, "application/json", `{"action":"trash","ids":[`+strconv.Itoa(moveResp.Data.Results[0].Item.ID)+`]}`)
	require.Equal(t, http.StatusOK, trashAgain.Code, trashAgain.Body.String())
	delCloud := do(http.MethodDelete, favPath+"/cloud/"+item.SHA256, session, "", "")
	require.Equal(t, http.StatusOK, delCloud.Code)
	delCloudRepeat := do(http.MethodDelete, favPath+"/cloud/"+item.SHA256, session, "", "")
	require.Equal(t, http.StatusOK, delCloudRepeat.Code)
	delPub := do(http.MethodDelete, favPath+"/public/public-lead", session, "", "")
	require.Equal(t, http.StatusOK, delPub.Code)
	assert.Contains(t, do(http.MethodGet, favPath, session, "", "").Body.String(), `"items":[]`)
}

func TestPersonalMediaFavoritesDialects(t *testing.T) {
	for _, dialect := range []struct{ kind, env string }{
		{"sqlite", ""},
		{"mysql", "TEST_MYSQL_DSN"},
		{"postgres", "TEST_POSTGRES_DSN"},
	} {
		if dialect.env != "" && os.Getenv(dialect.env) == "" {
			continue
		}
		t.Run(dialect.kind, func(t *testing.T) {
			db := modelManagementDB(t, dialect.kind, os.Getenv(dialect.env))
			if dialect.kind == "sqlite" {
				connection, err := db.DB()
				require.NoError(t, err)
				connection.SetMaxOpenConns(1)
			}
			// Run AutoMigrate twice to prove upgrade compatibility and idempotency.
			require.NoError(t, db.AutoMigrate(&model.User{}, &model.MediaRelayObject{}, &model.MediaAssetFavorite{}))
			require.NoError(t, db.AutoMigrate(&model.User{}, &model.MediaRelayObject{}, &model.MediaAssetFavorite{}))

			owner := model.User{Username: "fav-dialect-user", AffCode: "favd01", Status: common.UserStatusEnabled}
			require.NoError(t, db.Create(&owner).Error)

			now := time.Date(2026, 12, 22, 4, 0, 0, 0, time.UTC)
			cloudHash := strings.Repeat("b", 64)
			first, err := model.PutMediaFavorite(owner.Id, model.MediaFavoriteTargetCloud, cloudHash, now)
			require.NoError(t, err)
			dup, err := model.PutMediaFavorite(owner.Id, model.MediaFavoriteTargetCloud, cloudHash, now.Add(time.Minute))
			require.NoError(t, err)
			assert.Equal(t, first.Id, dup.Id)

			_, err = model.PutMediaFavorite(owner.Id, model.MediaFavoriteTargetPublic, "public-lead", now.Add(2*time.Minute))
			require.NoError(t, err)

			rows, err := model.ListMediaFavorites(owner.Id)
			require.NoError(t, err)
			require.Len(t, rows, 2)
			assert.Equal(t, model.MediaFavoriteTargetPublic, rows[0].TargetType)
			assert.Equal(t, "public-lead", rows[0].TargetKey)
			assert.Equal(t, model.MediaFavoriteTargetCloud, rows[1].TargetType)
			assert.Equal(t, cloudHash, rows[1].TargetKey)

			require.NoError(t, model.DeleteMediaFavorite(owner.Id, model.MediaFavoriteTargetPublic, "public-lead"))
			rows, err = model.ListMediaFavorites(owner.Id)
			require.NoError(t, err)
			require.Len(t, rows, 1)
			assert.Equal(t, cloudHash, rows[0].TargetKey)
		})
	}
}

func TestMediaUploadReservationRecovery(t *testing.T) {
	for _, dialect := range []struct{ kind, env string }{{"sqlite", ""}, {"mysql", "TEST_MYSQL_DSN"}, {"postgres", "TEST_POSTGRES_DSN"}} {
		if dialect.env != "" && os.Getenv(dialect.env) == "" {
			continue
		}
		t.Run(dialect.kind, func(t *testing.T) {
			db := modelManagementDB(t, dialect.kind, os.Getenv(dialect.env))
			if dialect.kind == "sqlite" {
				connection, err := db.DB()
				require.NoError(t, err)
				connection.SetMaxOpenConns(1)
			}
			oss, _ := startMockMediaRelayOSS(t)
			cfg := operation_setting.GetMediaRelaySettingSnapshot()
			owner := model.User{Username: "upload-test", AffCode: "upltest1", Status: common.UserStatusEnabled}
			require.NoError(t, db.Create(&owner).Error)
			now := time.Date(2026, 12, 12, 2, 0, 0, 0, time.UTC)
			day, _ := operation_setting.MediaTrafficDayWindow(now)
			// Two unfinished transfers still fit; the third must be held until reconciliation.
			limit := int64(cfg.StorageLimitMB) * operation_setting.BytesPerMiB
			size := limit / 2
			makeObject := func() *model.MediaRelayObject {
				key := service.BuildMediaRelayObjectKey(cfg.KeyPrefix, owner.Id, day, "", "test.png", "image/png")
				return &model.MediaRelayObject{
					ObjectKey: key, ContentType: "image/png", FileName: "test.png", PublicURL: service.MediaDownloadURL(key),
					SignedUntil: now.Add(10 * time.Minute).Unix(), ExpiresAt: now.Add(24 * time.Hour).Unix(),
				}
			}
			upload := func(object *model.MediaRelayObject) {
				request, err := http.NewRequestWithContext(t.Context(), http.MethodPut, oss.URL+"/"+cfg.Bucket+"/"+object.ObjectKey, strings.NewReader("data"))
				require.NoError(t, err)
				response, err := http.DefaultClient.Do(request)
				require.NoError(t, err)
				_ = response.Body.Close()
				require.Equal(t, http.StatusOK, response.StatusCode)
			}
			checkStorage := func(at time.Time, expected int64) {
				quota, err := model.GetUserMediaTrafficQuota(owner.Id, at)
				require.NoError(t, err)
				assert.Equal(t, expected, quota.StorageUsedBytes)
				assert.Equal(t, expected, quota.UsedBytes)
				assert.Zero(t, quota.DownloadBytes)
			}
			first, late, third := makeObject(), makeObject(), makeObject()
			_, err := model.ReserveUserMediaDailyTraffic(owner.Id, size, now, first)
			require.NoError(t, err)
			_, err = model.ReserveUserMediaDailyTraffic(owner.Id, size, now, late)
			require.NoError(t, err)
			_, err = model.ReserveUserMediaDailyTraffic(owner.Id, size, now, third)
			require.ErrorIs(t, err, model.ErrMediaStorageExceeded)
			service.ReconcileUserMediaUploads(t.Context(), owner.Id, now.Add(14*time.Minute))
			checkStorage(now, 2*size)

			expired := now.Add(15 * time.Minute)
			var workers sync.WaitGroup
			for range 2 {
				workers.Go(func() { service.ReconcileUserMediaUploads(t.Context(), owner.Id, expired) })
			}
			workers.Wait()
			checkStorage(expired, 0)
			_, err = model.ReserveUserMediaDailyTraffic(owner.Id, size, expired, third)
			require.NoError(t, err)
			upload(third)
			service.ReconcileUserMediaUploads(t.Context(), owner.Id, expired.Add(time.Hour))
			checkStorage(expired, 4)
			stored, err := model.GetUserMediaRelayObject(owner.Id, third.Id)
			require.NoError(t, err)
			assert.Equal(t, model.MediaRelayObjectStatusReady, stored.Status)
			assert.Equal(t, third.ExpiresAt, stored.ExpiresAt)

			// The PUT started before signature expiry and completed after reclamation.
			upload(late)
			other := makeObject()
			_, err = model.ReserveUserMediaDailyTraffic(owner.Id, limit-4, expired, other)
			require.NoError(t, err)
			_, _, err = model.CompleteVerifiedMediaUpload(owner.Id, late.Id, 4, expired)
			require.ErrorIs(t, err, model.ErrMediaStorageExceeded)
			checkStorage(expired, limit)
			_, err = model.AbortUserMediaRelayObject(owner.Id, other.Id, expired)
			require.NoError(t, err)
			for range 2 {
				_, _, err := model.CompleteVerifiedMediaUpload(owner.Id, late.Id, 4, expired)
				require.NoError(t, err)
			}
			checkStorage(expired, 8)
			_, err = model.AbortUserMediaRelayObject(owner.Id, first.Id, expired)
			require.NoError(t, err)
			_, _, err = model.CompleteVerifiedMediaUpload(owner.Id, first.Id, 4, expired)
			require.Error(t, err, "an explicit cancellation cannot be revived")

			legacy := makeObject()
			legacy.SignedUntil = 0
			_, err = model.ReserveUserMediaDailyTraffic(owner.Id, size, now, legacy)
			require.NoError(t, err)
			service.ReconcileUserMediaUploads(t.Context(), owner.Id, expired)
			checkStorage(expired, size+8)
			service.ReconcileUserMediaUploads(t.Context(), owner.Id, now.Add(66*time.Minute))
			checkStorage(expired, 8)
			offline := makeObject()
			_, err = model.ReserveUserMediaDailyTraffic(owner.Id, size, now, offline)
			require.NoError(t, err)
			oss.Close()
			service.ReconcileUserMediaUploads(t.Context(), owner.Id, expired)
			checkStorage(expired, size+8)
		})
	}
}

func TestMediaUploadReservationImageRetention(t *testing.T) {
	task := setupGenericTaskTest(t)
	startMockMediaRelayOSS(t)
	dir := t.TempDir()
	t.Setenv("IMAGE_ARTIFACT_DIR", dir)
	t.Setenv("IMAGE_ARTIFACT_TTL_HOURS", "")
	require.NoError(t, os.WriteFile(dir+"/fixture.png", []byte("01234567890"), 0600))
	now := time.Now()
	require.NoError(t, service.RegisterLocalImageArtifacts(task.UserId, &service.OpenAIImageTaskResult{
		Images: []service.OpenAIImageArtifact{{LocalFile: "fixture.png", MimeType: "image/png"}},
	}))
	quota, err := model.GetUserMediaTrafficQuota(task.UserId, now.Add(71*time.Hour))
	require.NoError(t, err)
	assert.Equal(t, 72, quota.ImageRetentionHours)
	assert.Equal(t, int64(11), quota.StorageUsedBytes)
	quota, err = model.GetUserMediaTrafficQuota(task.UserId, now.Add(73*time.Hour))
	require.NoError(t, err)
	assert.Zero(t, quota.StorageUsedBytes)
	t.Setenv("IMAGE_ARTIFACT_TTL_HOURS", "17")
	quota, err = model.GetUserMediaTrafficQuota(task.UserId, now)
	require.NoError(t, err)
	assert.Equal(t, 17, quota.ImageRetentionHours)
}

func TestMediaLimitsDatabaseMatrix(t *testing.T) {
	for _, dialect := range []struct{ kind, env string }{{"sqlite", ""}, {"mysql", "TEST_MYSQL_DSN"}, {"postgres", "TEST_POSTGRES_DSN"}} {
		if dialect.env != "" && os.Getenv(dialect.env) == "" {
			continue
		}
		for _, mode := range []string{"fresh", "upgrade"} {
			t.Run(dialect.kind+"/"+mode, func(t *testing.T) {
				database := modelManagementDB(t, dialect.kind, os.Getenv(dialect.env))
				if dialect.kind == "sqlite" {
					connection, err := database.DB()
					require.NoError(t, err)
					connection.SetMaxOpenConns(1)
				}
				now := time.Date(2026, 12, 12, 15, 59, 59, 0, time.UTC)
				day, _ := operation_setting.MediaTrafficDayWindow(now)
				owner := model.User{Username: "owner", AffCode: "quota001", Status: common.UserStatusEnabled}
				other := model.User{Username: "another", AffCode: "quota002", Status: common.UserStatusEnabled}
				require.NoError(t, database.Create(&owner).Error)
				require.NoError(t, database.Create(&other).Error)
				const storageLimit = operation_setting.DefaultMediaStorageLimitMB * operation_setting.BytesPerMiB
				const downloadLimit = operation_setting.DefaultMediaDownloadLimitMB * operation_setting.BytesPerMiB
				var oldUploads, oldStorage int64
				require.NoError(t, database.AutoMigrate(&model.SystemTask{}))
				if mode == "upgrade" {
					require.NoError(t, database.Create(&[]model.Option{
						{Key: "media_relay_setting.storage_limit_mb", Value: "500"},
						{Key: "media_relay_setting.daily_download_limit_mb", Value: "1024"},
						{Key: "media_relay_setting.asset_storage_limit_mb", Value: "300"},
					}).Error)
					require.NoError(t, database.AutoMigrate(&legacyMediaDailyTraffic{}, &legacyMediaRelayObject{}, &model.MediaTrafficOverride{}, &model.Task{}))
					oldUploads, oldStorage = 123, 100*operation_setting.BytesPerMiB
					require.NoError(t, database.Create(&legacyMediaRelayObject{
						UserId: owner.Id, ObjectKey: "old-record", SizeBytes: 99, Status: model.MediaRelayObjectStatusAborted,
						CreatedAt: now.Unix() - 20, ExpiresAt: now.Unix() + 86400, TrafficDate: day,
					}).Error)
					require.NoError(t, database.Create(&legacyMediaDailyTraffic{UserId: owner.Id, TrafficDate: day, UsedBytes: oldUploads, UploadCount: 2}).Error)
					require.NoError(t, database.Create(&model.Task{UserId: owner.Id, Status: model.TaskStatusSuccess, UpdatedAt: now.Unix(), PrivateData: model.TaskPrivateData{
						StoredArtifacts: map[string]*model.StoredTaskArtifact{
							"video":   {ObjectKey: "previous-video", Size: oldStorage, StoredAt: now.Unix() - 86400, ExpiresAt: now.Unix() + 3600},
							"expired": {ObjectKey: "expired-video", Size: oldStorage, StoredAt: now.Unix() - 86400, ExpiresAt: now.Unix()},
						},
					}}).Error)
				}
				for range 2 {
					require.NoError(t, database.AutoMigrate(&model.MediaDailyTraffic{}, &model.MediaRelayObject{}, &model.MediaTrafficOverride{}, &model.Task{}))
					require.NoError(t, model.InitializeMediaArtifactStorage(now))
					require.NoError(t, model.MigrateMediaLimits())
				}
				require.True(t, database.Migrator().HasIndex(&model.MediaDailyTraffic{}, "idx_media_daily_user_date"))
				require.True(t, database.Migrator().HasIndex(&model.MediaRelayObject{}, "idx_media_obj_user_sha"))
				if mode == "upgrade" {
					for key, want := range map[string]string{"storage_limit_mb": "2048", "daily_download_limit_mb": "2048", "asset_storage_limit_mb": "300"} {
						var setting model.Option
						require.NoError(t, database.Where(&model.Option{Key: "media_relay_setting." + key}).First(&setting).Error)
						assert.Equal(t, want, setting.Value)
					}
					var oldRecord model.MediaRelayObject
					require.NoError(t, database.Where("object_key = ?", "old-record").First(&oldRecord).Error)
					assert.Zero(t, oldRecord.SignedUntil)
					assert.Empty(t, oldRecord.AssetBucket)
					assert.Equal(t, now.Unix()+86400, oldRecord.ExpiresAt)
					assert.Equal(t, int64(99), oldRecord.SizeBytes)
					assert.Error(t, database.Create(&model.MediaRelayObject{UserId: owner.Id, ObjectKey: oldRecord.ObjectKey}).Error)
				}
				quota, err := model.GetUserMediaTrafficQuota(owner.Id, now)
				require.NoError(t, err)
				assert.Equal(t, oldUploads, quota.UsedBytes)
				assert.Equal(t, oldStorage, quota.StorageUsedBytes)
				assert.Zero(t, quota.DownloadBytes)
				assert.Equal(t, downloadLimit, quota.RemainingBytes)
				_, err = model.UpsertMediaTrafficOverride(owner.Id, 1, 0, "legacy", other.Id)
				require.NoError(t, err)
				var workers sync.WaitGroup
				var uploads, downloads [2]error
				for index := range 2 {
					workers.Go(func() {
						_, uploads[index] = model.ReserveUserMediaDailyTraffic(owner.Id, storageLimit-oldStorage, now, &model.MediaRelayObject{ObjectKey: "file-" + strconv.Itoa(index)})
						downloads[index] = model.ReserveMediaDownload(owner.Id, downloadLimit, now)
					})
				}
				workers.Wait()
				assert.ElementsMatch(t, []error{nil, model.ErrMediaStorageExceeded}, uploads[:])
				assert.ElementsMatch(t, []error{nil, model.ErrMediaDailyTrafficExceeded}, downloads[:])
				assert.ErrorIs(t, model.ReserveMediaDownload(owner.Id, 1, now), model.ErrMediaDailyTrafficExceeded)
				require.NoError(t, model.RefundMediaDownload(owner.Id, 5, now))
				require.NoError(t, model.ReserveMediaDownload(owner.Id, 5, now))
				require.NoError(t, model.ReserveMediaDownload(other.Id, 12, now))
				require.NoError(t, model.ReserveMediaDownload(owner.Id, downloadLimit, now.Add(time.Second)))
				quota, err = model.ResetUserMediaDailyTraffic(owner.Id, now)
				require.NoError(t, err)
				assert.Equal(t, downloadLimit, quota.DownloadBytes)
				assert.Equal(t, downloadLimit, quota.RemainingBytes)
				assert.Equal(t, storageLimit, quota.StorageUsedBytes)
				require.NoError(t, model.ReserveMediaDownload(owner.Id, 9, now))
				require.NoError(t, model.RefundMediaDownload(owner.Id, 6, now))
				report, err := model.GetAdminMediaTrafficAnalytics(2, "", now)
				require.NoError(t, err)
				assert.Equal(t, downloadLimit+15, report.Summary.RangeDownloadBytes)
				assert.Equal(t, downloadLimit+15, report.DailyTrend[1].DownloadBytes)
				assert.InDelta(t, float64(oldStorage)/(1<<30)/30, report.Summary.RangeStorageGiBMonths, 1e-10)
				require.Len(t, report.TopUsers, 2)
				assert.Equal(t, int64(3), report.TopUsers[0].TodayDownloadBytes)
				assert.Equal(t, storageLimit, report.TopUsers[0].StorageUsedBytes)

				// A full relay must not block collecting an original or make it expire at midnight.
				startMockMediaRelayOSS(t)
				t.Setenv("MEDIA_ASSET_BUCKET", "private-creative-assets")
				const permanent = 300 * operation_setting.BytesPerMiB
				const half = permanent / 2
				first, reused, err := model.ReserveMediaAsset(owner.Id, "first", "image/png", "asset-a", strings.Repeat("a", 64), half, now, model.MediaAssetLibrary{Kind: "style", Category: "自定义"})
				require.NoError(t, err)
				assert.False(t, reused)
				_, _, err = model.CompleteVerifiedMediaUpload(owner.Id, first.Id, half, now)
				require.NoError(t, err)
				var saves [2]error
				for index := range 2 {
					workers.Go(func() {
						digest := strings.Repeat(strconv.Itoa(index), 64)
						_, _, saves[index] = model.ReserveMediaAsset(owner.Id, "next", "video/mp4", "asset-"+digest, digest, half, now, model.MediaAssetLibrary{})
					})
				}
				workers.Wait()
				assert.ElementsMatch(t, []error{nil, model.ErrMediaStorageExceeded}, saves[:])
				_, _, err = model.ReserveMediaAsset(owner.Id, "extra", "text/plain", "extra", strings.Repeat("b", 64), 1, now, model.MediaAssetLibrary{})
				require.ErrorIs(t, err, model.ErrMediaStorageExceeded)
				copy, reused, err := model.ReserveMediaAsset(owner.Id, "duplicate", "image/png", "duplicate", first.SHA256, half, now, model.MediaAssetLibrary{})
				require.NoError(t, err)
				assert.True(t, reused)
				assert.Equal(t, first.Id, copy.Id)
				assert.Equal(t, "style", copy.LibraryKind)
				assert.Equal(t, "自定义", copy.LibraryCategory)
				quota, err = model.GetUserMediaTrafficQuota(owner.Id, now)
				require.NoError(t, err)
				assert.Equal(t, permanent, quota.AssetStorageUsedBytes)
				assert.Equal(t, storageLimit, quota.StorageUsedBytes)
				report, err = model.GetAdminMediaTrafficAnalytics(2, "owner", now)
				require.NoError(t, err)
				require.Len(t, report.TopUsers, 1)
				assert.Equal(t, permanent, report.TopUsers[0].AssetStorageUsedBytes)
				assert.Equal(t, storageLimit, report.TopUsers[0].StorageUsedBytes)
				quota, err = model.GetUserMediaTrafficQuota(owner.Id, now.AddDate(1, 0, 0))
				require.NoError(t, err)
				assert.Equal(t, permanent, quota.AssetStorageUsedBytes)
				assert.Equal(t, downloadLimit, quota.RemainingBytes)
				local := []model.MediaRelayObject{{FileName: "temporary.png", SizeBytes: 1, ExpiresAt: now.Unix() + 3600}}
				assert.ErrorIs(t, model.RegisterLocalMediaStorage(owner.Id, local, now), model.ErrMediaStorageExceeded)
				require.NoError(t, model.RegisterLocalMediaStorage(other.Id, local, now))
				require.NoError(t, model.ReleaseLocalMediaStorage(other.Id, "temporary.png", now))
				quota, err = model.GetUserMediaTrafficQuota(other.Id, now)
				require.NoError(t, err)
				assert.Zero(t, quota.StorageUsedBytes)
				assert.Error(t, database.Create(&model.MediaDailyTraffic{UserId: owner.Id, TrafficDate: day}).Error)
			})
		}
	}
}

func TestProfitAndMediaAnalyticsPermissions(t *testing.T) {
	gin.SetMode(gin.TestMode)
	admin, _ := setupAccessTokenAudit(t)
	previousOptionMap := common.OptionMap
	common.OptionMapRWMutex.Lock()
	if common.OptionMap == nil {
		common.OptionMap = make(map[string]string)
	}
	common.OptionMapRWMutex.Unlock()
	previousProfitCfg := operation_setting.GetProfitAnalyticsSettingSnapshot()
	previousMediaCfg := operation_setting.GetMediaRelaySettingSnapshot()
	t.Cleanup(func() {
		if optionMap, err := previousProfitCfg.ToOptionMap(); err == nil && model.DB != nil {
			_ = model.UpdateOptionsBulk(optionMap)
		}
		common.OptionMapRWMutex.Lock()
		*operation_setting.GetMediaRelaySetting() = previousMediaCfg
		common.OptionMap = previousOptionMap
		common.OptionMapRWMutex.Unlock()
	})
	require.NoError(t, model.DB.AutoMigrate(
		&model.Option{},
		&model.SystemTask{},
		&model.TopUp{},
		&model.SubscriptionPlan{},
		&model.SubscriptionOrder{},
		&model.UserSubscription{},
		&model.QuotaData{},
		&model.Channel{},
		&model.Redemption{},
		&model.Checkin{},
		&model.MediaDailyTraffic{},
		&model.MediaTrafficOverride{},
		&model.MediaRelayObject{},
	))
	_, adminSession := createAccessTokenTestSession(t, admin.Id, "analytics-admin")
	root := &model.User{Username: "analytics-root", Role: common.RoleRootUser, Status: common.UserStatusEnabled, AuthVersion: 1, AffCode: "ana-root"}
	require.NoError(t, model.DB.Create(root).Error)
	_, rootSession := createAccessTokenTestSession(t, root.Id, "analytics-root")
	normalUser := &model.User{Username: "analytics-user", Role: common.RoleCommonUser, Status: common.UserStatusEnabled, AuthVersion: 1, AffCode: "ana-user"}
	require.NoError(t, model.DB.Create(normalUser).Error)
	_, userSession := createAccessTokenTestSession(t, normalUser.Id, "analytics-user")

	logReader, _ := createScopedAccessToken(t, admin.Id, 0, "log:read")
	rootLogReader, _ := createScopedAccessToken(t, root.Id, 0, "log:read")
	rootOpsWriter, _ := createScopedAccessToken(t, root.Id, 0, "ops:write")
	optReader, _ := createScopedAccessToken(t, root.Id, 0, "option:read")
	optWriter, _ := createScopedAccessToken(t, root.Id, 0, "option:write")

	router := gin.New()
	router.GET("/api/data/profit", middleware.AdminAuth(), GetProfitAnalytics)
	router.GET("/api/data/profit/deleted-user-records", middleware.RootAuth(), GetProfitDeletedUserRecords)
	router.POST("/api/data/profit/deleted-user-records/cleanup", middleware.RootAuth(), CleanupProfitDeletedUserRecords)
	router.GET("/api/data/media_traffic", middleware.AdminAuth(), GetAdminMediaTrafficAnalytics)
	router.GET("/api/data/media_traffic/objects", middleware.AdminAuth(), ListAdminMediaTrafficObjects)
	router.GET("/api/data/media_traffic/overrides", middleware.AdminAuth(), ListAdminMediaTrafficOverrides)
	router.GET("/api/option/profit_analytics", middleware.RootAuth(), GetProfitAnalyticsSettings)
	router.PUT("/api/option/profit_analytics", middleware.RootAuth(), UpdateProfitAnalyticsSettings)
	router.POST("/api/option/profit_analytics/sync_prices", middleware.RootAuth(), SyncProfitPrices)
	router.PUT("/api/option/media_relay", middleware.RootAuth(), UpdateMediaRelayConfig)

	for _, tc := range []struct {
		name, method, path, credential, body string
		status                               int
	}{
		{"profit anonymous", http.MethodGet, "/api/data/profit", "", "", http.StatusUnauthorized},
		{"profit normal user", http.MethodGet, "/api/data/profit", userSession, "", http.StatusForbidden},
		{"profit admin session", http.MethodGet, "/api/data/profit", adminSession, "", http.StatusOK},
		{"profit log:read PAT", http.MethodGet, "/api/data/profit", logReader, "", http.StatusOK},
		{"media traffic admin session", http.MethodGet, "/api/data/media_traffic", adminSession, "", http.StatusOK},
		{"media objects admin session", http.MethodGet, "/api/data/media_traffic/objects", adminSession, "", http.StatusOK},
		{"media overrides admin session", http.MethodGet, "/api/data/media_traffic/overrides", adminSession, "", http.StatusOK},
		{"media settings non-root admin", http.MethodPut, "/api/option/media_relay", adminSession, `{}`, http.StatusForbidden},
		{"media settings zero storage", http.MethodPut, "/api/option/media_relay", rootSession, `{"storage_limit_mb":0}`, http.StatusBadRequest},
		{"media settings zero asset space", http.MethodPut, "/api/option/media_relay", rootSession, `{"asset_storage_limit_mb":0}`, http.StatusBadRequest},
		{"media settings negative price", http.MethodPut, "/api/option/media_relay", rootSession, `{"download_price_usd_per_gib":-1}`, http.StatusBadRequest},
		{"media settings save", http.MethodPut, "/api/option/media_relay", rootSession, `{"storage_limit_mb":750,"asset_storage_limit_mb":310,"daily_download_limit_mb":300,"download_bonuses_enabled":true,"storage_price_usd_per_gib_month":0.02,"download_price_usd_per_gib":0.075,"temp_global_bonus_mb":20}`, http.StatusOK},
		{"profit settings non-root admin", http.MethodGet, "/api/option/profit_analytics", adminSession, "", http.StatusForbidden},
		{"profit settings root option:read PAT", http.MethodGet, "/api/option/profit_analytics", optReader, "", http.StatusOK},
		{"profit settings write with read PAT", http.MethodPut, "/api/option/profit_analytics", optReader, `{"default_cost_ratio":0.4}`, http.StatusForbidden},
		{"profit settings write with root session", http.MethodPut, "/api/option/profit_analytics", rootSession, `{"default_cost_ratio":0.4}`, http.StatusOK},
		{"profit settings write with write PAT", http.MethodPut, "/api/option/profit_analytics", optWriter, `{"default_cost_ratio":0.45}`, http.StatusOK},
		{"sync prices non-root", http.MethodPost, "/api/option/profit_analytics/sync_prices", adminSession, `{}`, http.StatusForbidden},
		{"sync prices root read-only PAT", http.MethodPost, "/api/option/profit_analytics/sync_prices", optReader, `{}`, http.StatusForbidden},
		{"sync prices root writer PAT", http.MethodPost, "/api/option/profit_analytics/sync_prices", optWriter, `{}`, http.StatusOK},
		{"sync prices root session", http.MethodPost, "/api/option/profit_analytics/sync_prices", rootSession, `{}`, http.StatusOK},
		{"profit deleted-user preview non-root admin", http.MethodGet, "/api/data/profit/deleted-user-records", adminSession, "", http.StatusForbidden},
		{"profit deleted-user preview root log:read PAT", http.MethodGet, "/api/data/profit/deleted-user-records", rootLogReader, "", http.StatusOK},
		{"profit deleted-user cleanup non-root admin", http.MethodPost, "/api/data/profit/deleted-user-records/cleanup", adminSession, `{}`, http.StatusForbidden},
		{"profit deleted-user cleanup with read PAT", http.MethodPost, "/api/data/profit/deleted-user-records/cleanup", rootLogReader, `{}`, http.StatusForbidden},
		{"profit deleted-user cleanup with root session", http.MethodPost, "/api/data/profit/deleted-user-records/cleanup", rootSession, `{}`, http.StatusOK},
		{"profit deleted-user cleanup with ops:write PAT", http.MethodPost, "/api/data/profit/deleted-user-records/cleanup", rootOpsWriter, `{}`, http.StatusOK},
	} {
		t.Run(tc.name, func(t *testing.T) {
			resp := accessTokenRequest(router, tc.method, tc.path, tc.credential, "", tc.body)
			require.Equal(t, tc.status, resp.Code, resp.Body.String())
		})
	}
	quota, err := model.GetUserMediaTrafficQuota(normalUser.Id, time.Now())
	require.NoError(t, err)
	assert.Equal(t, 750*operation_setting.BytesPerMiB, quota.StorageLimitBytes)
	assert.Equal(t, 310*operation_setting.BytesPerMiB, quota.AssetStorageLimitBytes)
	assert.Equal(t, 320*operation_setting.BytesPerMiB, quota.EffectiveDailyBytes)
	report, err := model.GetAdminMediaTrafficAnalytics(1, "", time.Now())
	require.NoError(t, err)
	assert.Equal(t, 0.02, report.Config.StoragePriceUSDPerGiBMonth)
	assert.Equal(t, 0.075, report.Config.DownloadPriceUSDPerGiB)
}

func TestProfitChannelSettingsRequireCostPermission(t *testing.T) {
	ctx, _ := gin.CreateTestContext(httptest.NewRecorder())
	ch := &model.Channel{ProfitCost: &model.ChannelProfitCost{DefaultRule: operation_setting.ProfitChannelCostConfig{PricingMode: "free"}}}
	ctx.Set("role", common.RoleAdminUser)
	require.Error(t, validateChannelCostEdit(ctx, ch))
	require.False(t, canAccessChannelCosts(ctx, "option:read"))
	ctx.Set("role", common.RoleRootUser)
	ctx.Set("use_access_token", true)
	ctx.Set("access_token_scopes", []string{"channel:write", "option:read"})
	require.True(t, canAccessChannelCosts(ctx, "option:read"))
	require.Error(t, validateChannelCostEdit(ctx, ch))
	ctx.Set("access_token_scopes", []string{"channel:write", "option:write"})
	require.NoError(t, validateChannelCostEdit(ctx, ch))
	ch.ProfitCost.Overrides = []operation_setting.ProfitRouteCost{{ModelName: "alias", ProfitChannelCostConfig: operation_setting.ProfitChannelCostConfig{PricingMode: "per_request"}}}
	require.Error(t, validateChannelCostEdit(ctx, ch))
}

func TestProfitAndMediaAnalyticsDatabaseMatrix(t *testing.T) {
	gin.SetMode(gin.TestMode)

	for _, dialect := range []struct{ kind, env string }{
		{"sqlite", ""},
		{"mysql", "TEST_MYSQL_DSN"},
		{"postgres", "TEST_POSTGRES_DSN"},
	} {
		t.Run(dialect.kind, func(t *testing.T) {
			if dialect.env != "" && os.Getenv(dialect.env) == "" {
				t.Skip("set " + dialect.env + " to run this database")
			}

			previousProfitCfg := operation_setting.GetProfitAnalyticsSettingSnapshot()
			previousQuotaPerUnit := common.QuotaPerUnit
			previousDisplayType := operation_setting.GetQuotaDisplayType()
			previousExchangeRate := operation_setting.USDExchangeRate
			previousPrice := operation_setting.Price
			previousGroupRatios, _ := common.Marshal(ratio_setting.GetGroupRatioCopy())
			previousModelPrices, _ := common.Marshal(ratio_setting.GetModelPriceCopy())
			t.Cleanup(func() {
				common.QuotaPerUnit = previousQuotaPerUnit
				operation_setting.USDExchangeRate = previousExchangeRate
				operation_setting.Price = previousPrice
				operation_setting.GetGeneralSetting().QuotaDisplayType = previousDisplayType
				if len(previousGroupRatios) > 0 {
					_ = ratio_setting.UpdateGroupRatioByJSONString(string(previousGroupRatios))
				}
				if len(previousModelPrices) > 0 {
					_ = ratio_setting.UpdateModelPriceByJSONString(string(previousModelPrices))
				}
				if optionMap, err := previousProfitCfg.ToOptionMap(); err == nil && model.DB != nil {
					_ = model.UpdateOptionsBulk(optionMap)
				}
			})

			db := modelManagementDB(t, dialect.kind, os.Getenv(dialect.env))
			require.NoError(t, db.AutoMigrate(
				&model.SystemTask{},
				&model.TopUp{},
				&model.SubscriptionPlan{},
				&model.SubscriptionOrder{},
				&model.UserSubscription{},
				&model.QuotaData{},
				&model.Redemption{},
				&model.Checkin{},
				&model.MediaDailyTraffic{},
				&model.MediaTrafficOverride{},
				&model.MediaRelayObject{},
			))

			common.QuotaPerUnit = 500000
			operation_setting.GetGeneralSetting().QuotaDisplayType = operation_setting.QuotaDisplayTypeCNY
			operation_setting.USDExchangeRate = 7.0
			operation_setting.Price = 7.0
			require.NoError(t, ratio_setting.UpdateGroupRatioByJSONString(`{"default":1,"vip":1.2}`))
			require.NoError(t, ratio_setting.UpdateModelPriceByJSONString(`{"flux-pro-test":0.01}`))

			now := time.Now()
			todayDate, _ := operation_setting.MediaTrafficDayWindow(now)
			yesterdayDate, _ := operation_setting.MediaTrafficDayWindow(now.AddDate(0, 0, -1))

			// Seed users, channels, plan, orders, quota_data, liability, and media traffic.
			userA := &model.User{Username: "alice", DisplayName: "Alice", Role: common.RoleCommonUser, Group: "vip", Quota: 1000000, Status: common.UserStatusEnabled, AffCode: "alice-aff"}
			userB := &model.User{Username: "bob", DisplayName: "Bob", Role: common.RoleCommonUser, Group: "default", Quota: 500000, Status: common.UserStatusEnabled, AffCode: "bob-aff"}
			adminTester := &model.User{Username: "admin_tester", DisplayName: "Admin Tester", Role: common.RoleAdminUser, Group: "vip", Quota: 9000000, Status: common.UserStatusEnabled, AffCode: "adm-aff"}
			rootTester := &model.User{Username: "root_tester", DisplayName: "Root Tester", Role: common.RoleRootUser, Group: "default", Quota: 5000000, Status: common.UserStatusEnabled, AffCode: "root-aff"}
			require.NoError(t, db.Create(userA).Error)
			require.NoError(t, db.Create(userB).Error)
			require.NoError(t, db.Create(adminTester).Error)
			require.NoError(t, db.Create(rootTester).Error)

			chRelay := &model.Channel{Name: "OpenAI Relay", Type: 1, Key: "sk-1", Group: "vip", Status: common.ChannelStatusEnabled, Models: "gpt-4o", Balance: 120, BalanceUpdatedTime: now.Unix()}
			chPool := &model.Channel{Name: "Pro Pool", Type: 1, Key: "sk-2", Group: "default", Status: common.ChannelStatusEnabled, Models: "gpt-5"}
			chImage := &model.Channel{Name: "Flux Per-Image", Type: 1, Key: "sk-3", Group: "default", Status: common.ChannelStatusEnabled, Models: "flux-pro-test"}
			require.NoError(t, db.Create(chRelay).Error)
			require.NoError(t, db.Create(chPool).Error)
			require.NoError(t, db.Create(chImage).Error)

			plan := &model.SubscriptionPlan{Title: "Pro Monthly", PriceAmount: 70, Currency: "CNY", DurationUnit: "month", DurationValue: 1, TotalAmount: 2000000, Enabled: true}
			require.NoError(t, db.Create(plan).Error)

			nowUnix := now.Unix()
			hourBucket := nowUnix - (nowUnix % 3600)

			// Wallet top-up (100 CNY via alipay) + mirrored subscription TopUp (70 CNY) + direct subscription order (70 CNY via wxpay) + balance-paid subscription (70 CNY, excluded from cash).
			require.NoError(t, db.Create(&model.TopUp{
				UserId: userA.Id, Amount: 14, Money: 100, TradeNo: "TOPUP-1", PaymentMethod: "alipay", PaymentProvider: "epay",
				CreateTime: nowUnix - 120, CompleteTime: nowUnix - 60, Status: common.TopUpStatusSuccess,
			}).Error)
			require.NoError(t, db.Create(&model.TopUp{
				UserId: userB.Id, Amount: 0, Money: 70, TradeNo: "SUB-DIRECT-1", PaymentMethod: "wxpay", PaymentProvider: "epay",
				CreateTime: nowUnix - 120, CompleteTime: nowUnix - 30, Status: common.TopUpStatusSuccess,
			}).Error)
			require.NoError(t, db.Create(&model.SubscriptionOrder{
				UserId: userB.Id, PlanId: plan.Id, Money: 70, TradeNo: "SUB-DIRECT-1", PaymentMethod: "wxpay", PaymentProvider: "epay",
				CreateTime: nowUnix - 120, CompleteTime: nowUnix - 30, Status: common.TopUpStatusSuccess,
			}).Error)
			require.NoError(t, db.Create(&model.SubscriptionOrder{
				UserId: userA.Id, PlanId: plan.Id, Money: 70, TradeNo: "SUB-BAL-1", PaymentMethod: model.PaymentMethodBalance, PaymentProvider: model.PaymentProviderBalance,
				CreateTime: nowUnix - 100, CompleteTime: nowUnix - 20, Status: common.TopUpStatusSuccess,
			}).Error)
			// Admin test orders & subscriptions (must be excluded when exclude_admins=true).
			require.NoError(t, db.Create(&model.TopUp{
				UserId: adminTester.Id, Amount: 28, Money: 200, TradeNo: "ADMIN-TOPUP-1", PaymentMethod: "alipay", PaymentProvider: "epay",
				CreateTime: nowUnix - 90, CompleteTime: nowUnix - 15, Status: common.TopUpStatusSuccess,
			}).Error)
			require.NoError(t, db.Create(&model.SubscriptionOrder{
				UserId: rootTester.Id, PlanId: plan.Id, Money: 140, TradeNo: "ROOT-SUB-1", PaymentMethod: "wxpay", PaymentProvider: "epay",
				CreateTime: nowUnix - 80, CompleteTime: nowUnix - 10, Status: common.TopUpStatusSuccess,
			}).Error)

			// Active subscription remaining quota (1.5M) + redeemed code (500k) + checkin (100k).
			require.NoError(t, db.Create(&model.UserSubscription{
				UserId: userB.Id, PlanId: plan.Id, AmountTotal: 2000000, AmountUsed: 500000,
				StartTime: nowUnix - 3600, EndTime: nowUnix + 86400, Status: "active",
			}).Error)
			require.NoError(t, db.Create(&model.UserSubscription{
				UserId: adminTester.Id, PlanId: plan.Id, AmountTotal: 4000000, AmountUsed: 0,
				StartTime: nowUnix - 3600, EndTime: nowUnix + 86400, Status: "active",
			}).Error)
			// Redemption created by adminTester but redeemed by normal userA (must be KEPT).
			require.NoError(t, db.Create(&model.Redemption{
				UserId: adminTester.Id, Key: "12345678901234567890123456789012", Status: common.RedemptionCodeStatusUsed,
				Name: "Promo", Quota: 500000, CreatedTime: nowUnix - 500, RedeemedTime: nowUnix - 50, UsedUserId: userA.Id,
			}).Error)
			// Redemption redeemed by adminTester (must be EXCLUDED when exclude_admins=true).
			require.NoError(t, db.Create(&model.Redemption{
				UserId: rootTester.Id, Key: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", Status: common.RedemptionCodeStatusUsed,
				Name: "Admin Test Code", Quota: 750000, CreatedTime: nowUnix - 400, RedeemedTime: nowUnix - 45, UsedUserId: adminTester.Id,
			}).Error)
			require.NoError(t, db.Create(&model.Checkin{
				UserId: userB.Id, CheckinDate: todayDate, QuotaAwarded: 100000, CreatedAt: nowUnix - 40,
			}).Error)
			require.NoError(t, db.Create(&model.Checkin{
				UserId: adminTester.Id, CheckinDate: todayDate, QuotaAwarded: 300000, CreatedAt: nowUnix - 35,
			}).Error)

			// QuotaData: chRelay billed 5,000,000 quota ($10 = 70 CNY); chPool billed 2,500,000 quota ($5 = 35 CNY).
			require.NoError(t, db.Create(&model.QuotaData{
				UserID: userA.Id, Username: userA.Username, ModelName: "gpt-4o", CreatedAt: hourBucket,
				UseGroup: "vip", ChannelID: chRelay.Id, Count: 20, Quota: 5000000, TokenUsed: 12000,
			}).Error)
			require.NoError(t, db.Create(&model.QuotaData{
				UserID: userB.Id, Username: userB.Username, ModelName: "gpt-5", CreatedAt: hourBucket,
				UseGroup: "default", ChannelID: chPool.Id, Count: 10, Quota: 2500000, TokenUsed: 8000,
			}).Error)
			// Admin test QuotaData (must be excluded when exclude_admins=true).
			require.NoError(t, db.Create(&model.QuotaData{
				UserID: adminTester.Id, Username: adminTester.Username, ModelName: "gpt-4o", CreatedAt: hourBucket,
				UseGroup: "vip", ChannelID: chRelay.Id, Count: 50, Quota: 10000000, TokenUsed: 40000,
			}).Error)

			// Update profit cost settings via controller:
			// chRelay uses quick ratio mode (upstream 0.72 / platform 1.2 => derived cost_ratio=0.6),
			// chImage uses unit_price mode (upstream 0.056 / platform 0.07 => derived cost_ratio=0.8),
			// chPool ratio=0 & fixed=300/mo, default fee=1%, extra server=300/mo, exclude_admin_users=true.
			zeroRatio := 0.0
			relayUpstream := 0.72
			relayPlatform := 1.2
			imageUpstream := 0.056
			imagePlatform := 0.07
			cfgPayload := operation_setting.ProfitAnalyticsSetting{
				ExcludeAdminUsers: true,
				DefaultCostRatio:  0.5,
				PaymentFeeRate:    0.01,
				PaymentFeeRates:   map[string]float64{"alipay": 0.02},
				ChannelCosts: map[string]operation_setting.ProfitChannelCostConfig{
					strconv.Itoa(chRelay.Id): {
						PricingMode:      operation_setting.ProfitPricingModeRatio,
						UpstreamValue:    &relayUpstream,
						PlatformValue:    &relayPlatform,
						MonthlyFixedCost: 0,
						Note:             "API relay",
					},
					strconv.Itoa(chPool.Id): {CostRatio: &zeroRatio, MonthlyFixedCost: 300, Note: "Pro pool monthly"},
					strconv.Itoa(chImage.Id): {
						PricingMode:      operation_setting.ProfitPricingModeUnitPrice,
						UpstreamValue:    &imageUpstream,
						PlatformValue:    &imagePlatform,
						MonthlyFixedCost: 0,
						Note:             "Per-image markup",
					},
				},
				ExtraFixedCosts: []operation_setting.ProfitFixedCostItem{
					{Id: "srv-1", Name: "US+HK Servers", Category: "server", MonthlyCost: 300, Enabled: true},
				},
			}
			rawCfg, err := common.Marshal(cfgPayload)
			require.NoError(t, err)
			rec := httptest.NewRecorder()
			ctx, _ := gin.CreateTestContext(rec)
			ctx.Request = httptest.NewRequest(http.MethodPut, "/api/option/profit_analytics", bytes.NewReader(rawCfg))
			ctx.Request.Header.Set("Content-Type", "application/json")
			ctx.Set("id", 1)
			ctx.Set("username", "root")
			ctx.Set("role", common.RoleRootUser)
			UpdateProfitAnalyticsSettings(ctx)
			require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())

			// Query 30-day profit analytics (rangeDays=30 -> amortizeFactor=1.0 -> fixed=300+300=600).
			rec = httptest.NewRecorder()
			ctx, _ = gin.CreateTestContext(rec)
			ctx.Request = httptest.NewRequest(http.MethodGet, "/api/data/profit?days=30", nil)
			GetProfitAnalytics(ctx)
			require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())

			var profitResp struct {
				Success bool                        `json:"success"`
				Data    model.ProfitAnalyticsReport `json:"data"`
			}
			require.NoError(t, common.Unmarshal(rec.Body.Bytes(), &profitResp))
			require.True(t, profitResp.Success)

			report := profitResp.Data
			assert.Equal(t, 30, report.Summary.RangeDays)
			assert.True(t, report.Summary.ExcludeAdminUsers)
			assert.Equal(t, 2, report.Summary.ExcludedAdminCount)
			assert.InDelta(t, 1.0, report.PricingRef.DefaultGroupRatio, 0.0001)
			assert.InDelta(t, 1.2, report.PricingRef.GroupRatios["vip"], 0.0001)
			// Cash revenue = 100 (wallet topup) + 70 (direct subscription) = 170; mirrored topup NOT double-counted; balance sub = 70 reported separately.
			assert.InDelta(t, 170.0, report.Summary.CashRevenue, 0.01)
			assert.InDelta(t, 100.0, report.Summary.WalletTopUpMoney, 0.01)
			assert.Equal(t, 1, report.Summary.WalletTopUpOrders)
			assert.InDelta(t, 70.0, report.Summary.SubscriptionDirectMoney, 0.01)
			assert.Equal(t, 1, report.Summary.SubscriptionDirectOrders)
			assert.InDelta(t, 70.0, report.Summary.SubscriptionBalanceMoney, 0.01)
			assert.Equal(t, 1, report.Summary.SubscriptionBalanceCount)
			// Payment fee = 100*2% (alipay) + 70*1% (wxpay default) = 2.70.
			assert.InDelta(t, 2.70, report.Summary.PaymentFeeCost, 0.01)
			// Billed = (5M + 2.5M)/500k = $15 = 105 CNY. Upstream variable cost = 70*0.6 + 35*0 = 42 CNY.
			assert.InDelta(t, 15.0, report.Summary.BilledUSD, 0.01)
			assert.InDelta(t, 105.0, report.Summary.BilledLocal, 0.01)
			assert.InDelta(t, 42.0, report.Summary.UpstreamVariableCost, 0.01)
			assert.InDelta(t, 300.0, report.Summary.ChannelFixedCost, 0.01)
			assert.InDelta(t, 300.0, report.Summary.PlatformFixedCost, 0.01)
			assert.InDelta(t, 63.0, report.Summary.BilledGrossProfit, 0.01)
			assert.Equal(t, int64(1500000), report.Liability.UserRemainingQuota)
			assert.Equal(t, int64(1500000), report.Liability.SubscriptionRemainingQuota)
			assert.Equal(t, int64(500000), report.Liability.RedeemedQuota)
			assert.Equal(t, int64(100000), report.Liability.CheckinQuota)
			assert.Len(t, report.DailyTrend, 30)
			assert.Len(t, report.Models, 2)
			assert.Len(t, report.Groups, 2)
			assert.Len(t, report.RecentOrders, 3)
			assert.Equal(t, 2, report.Summary.ActiveUsers)
			assert.Equal(t, 2, report.Summary.PayingUsers)
			assert.Equal(t, "day", report.Summary.BucketUnit)
			assert.InDelta(t, 62.30, report.Summary.CashVsBilledDiff, 0.01)
			assert.InDelta(t, 161.90, report.Summary.CashCoverageRatio, 0.05)

			// Verify upstream channel balance & drain summary.
			assert.Equal(t, 3, report.ChannelFinance.TotalChannels)
			assert.Equal(t, 2, report.ChannelFinance.ActiveChannels)
			assert.Equal(t, 1, report.ChannelFinance.BalanceTrackedChannels)
			assert.InDelta(t, 120.0, report.ChannelFinance.TotalBalanceUSD, 0.01)
			assert.InDelta(t, 840.0, report.ChannelFinance.TotalBalanceLocal, 0.01)
			assert.InDelta(t, 42.0, report.ChannelFinance.PeriodUpstreamDrain, 0.01)
			assert.InDelta(t, 6.0, report.ChannelFinance.PeriodUpstreamDrainUSD, 0.01)

			// Verify user-level breakdown reaches user layer and excludes admins.
			require.Len(t, report.Users, 2)
			userByID := make(map[int]model.ProfitUserBreakdown, len(report.Users))
			for _, u := range report.Users {
				userByID[u.UserId] = u
			}
			require.Contains(t, userByID, userA.Id)
			alice := userByID[userA.Id]
			assert.Equal(t, "alice", alice.Username)
			assert.InDelta(t, 100.0, alice.CashPaid, 0.01)
			assert.InDelta(t, 98.0, alice.NetCashPaid, 0.01)
			assert.InDelta(t, 70.0, alice.BilledLocal, 0.01)
			assert.InDelta(t, 42.0, alice.EstimatedCost, 0.01)
			assert.InDelta(t, 28.0, alice.GrossProfit, 0.01)
			assert.InDelta(t, 14.0, alice.RemainingWalletLocal, 0.01)
			assert.InDelta(t, 7.0, alice.RedeemedLocal, 0.01)
			require.Len(t, alice.TopChannels, 1)
			assert.Equal(t, chRelay.Id, alice.TopChannels[0].ChannelId)
			assert.InDelta(t, 0.6, alice.TopChannels[0].CostRatio, 0.000001)
			assert.InDelta(t, 28, alice.TopChannels[0].GrossProfit, 0.000001)
			require.Len(t, alice.TopModels, 1)
			assert.Equal(t, "gpt-4o", alice.TopModels[0].ModelName)
			assert.Equal(t, 40.0, alice.TopModels[0].MarginRate)

			require.Contains(t, userByID, userB.Id)
			bob := userByID[userB.Id]
			assert.InDelta(t, 70.0, bob.CashPaid, 0.01)
			assert.InDelta(t, 35.0, bob.BilledLocal, 0.01)
			assert.InDelta(t, 0.0, bob.EstimatedCost, 0.01)
			assert.InDelta(t, 7.0, bob.RemainingWalletLocal, 0.01)
			assert.InDelta(t, 21.0, bob.RemainingSubLocal, 0.01)
			assert.InDelta(t, 1.4, bob.CheckinLocal, 0.01)

			// Verify per-channel pricing_mode derivation and auto-fill suggestions.
			chByID := make(map[int]model.ProfitChannelBreakdown, len(report.Channels))
			for _, ch := range report.Channels {
				chByID[ch.ChannelId] = ch
			}
			require.Contains(t, chByID, chRelay.Id)
			assert.Equal(t, operation_setting.ProfitPricingModeRatio, chByID[chRelay.Id].PricingMode)
			assert.InDelta(t, 0.6, chByID[chRelay.Id].CostRatio, 0.0001)
			assert.InDelta(t, 1.2, chByID[chRelay.Id].SuggestedGroupRatio, 0.0001)
			assert.InDelta(t, 120.0, chByID[chRelay.Id].Balance, 0.01)
			assert.InDelta(t, 840.0, chByID[chRelay.Id].BalanceLocal, 0.01)
			assert.InDelta(t, 6.0, chByID[chRelay.Id].VariableCostUSD, 0.01)
			assert.Equal(t, 1, chByID[chRelay.Id].ActiveUsers)

			// Verify range=today and range=24h return hourly buckets.
			rec = httptest.NewRecorder()
			ctx, _ = gin.CreateTestContext(rec)
			ctx.Request = httptest.NewRequest(http.MethodGet, "/api/data/profit?range=today", nil)
			GetProfitAnalytics(ctx)
			require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
			var todayResp struct {
				Success bool                        `json:"success"`
				Data    model.ProfitAnalyticsReport `json:"data"`
			}
			require.NoError(t, common.Unmarshal(rec.Body.Bytes(), &todayResp))
			assert.Equal(t, "today", todayResp.Data.Summary.RangeKey)
			assert.Equal(t, "hour", todayResp.Data.Summary.BucketUnit)
			assert.Equal(t, 1, todayResp.Data.Summary.RangeDays)
			assert.GreaterOrEqual(t, len(todayResp.Data.DailyTrend), 1)
			assert.InDelta(t, 105.0, todayResp.Data.Summary.BilledLocal, 0.01)

			rec = httptest.NewRecorder()
			ctx, _ = gin.CreateTestContext(rec)
			ctx.Request = httptest.NewRequest(http.MethodGet, "/api/data/profit?range=24h", nil)
			GetProfitAnalytics(ctx)
			require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
			var h24Resp struct {
				Success bool                        `json:"success"`
				Data    model.ProfitAnalyticsReport `json:"data"`
			}
			require.NoError(t, common.Unmarshal(rec.Body.Bytes(), &h24Resp))
			assert.Equal(t, "24h", h24Resp.Data.Summary.RangeKey)
			assert.Equal(t, "hour", h24Resp.Data.Summary.BucketUnit)
			assert.Len(t, h24Resp.Data.DailyTrend, 24)
			assert.InDelta(t, 170.0, h24Resp.Data.Summary.CashRevenue, 0.01)

			rec = httptest.NewRecorder()
			ctx, _ = gin.CreateTestContext(rec)
			ctx.Request = httptest.NewRequest(http.MethodGet, "/api/data/profit?range=invalid", nil)
			GetProfitAnalytics(ctx)
			assert.Equal(t, http.StatusBadRequest, rec.Code)
			require.NotNil(t, chByID[chRelay.Id].UpstreamValue)
			require.NotNil(t, chByID[chRelay.Id].PlatformValue)
			assert.InDelta(t, 0.72, *chByID[chRelay.Id].UpstreamValue, 0.0001)
			assert.InDelta(t, 1.2, *chByID[chRelay.Id].PlatformValue, 0.0001)

			require.Contains(t, chByID, chImage.Id)
			assert.Equal(t, operation_setting.ProfitPricingModeUnitPrice, chByID[chImage.Id].PricingMode)
			assert.InDelta(t, 0.8, chByID[chImage.Id].CostRatio, 0.0001)
			assert.InDelta(t, 0.07, chByID[chImage.Id].SuggestedUnitPrice, 0.0001)
			assert.Equal(t, "flux-pro-test", chByID[chImage.Id].SuggestedUnitPriceModel)

			// Query with exclude_admins=false -> admin & root test data are included.
			rec = httptest.NewRecorder()
			ctx, _ = gin.CreateTestContext(rec)
			ctx.Request = httptest.NewRequest(http.MethodGet, "/api/data/profit?days=30&exclude_admins=false", nil)
			GetProfitAnalytics(ctx)
			require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
			var includeAdminResp struct {
				Success bool                        `json:"success"`
				Data    model.ProfitAnalyticsReport `json:"data"`
			}
			require.NoError(t, common.Unmarshal(rec.Body.Bytes(), &includeAdminResp))
			require.True(t, includeAdminResp.Success)
			assert.False(t, includeAdminResp.Data.Summary.ExcludeAdminUsers)
			assert.Equal(t, 0, includeAdminResp.Data.Summary.ExcludedAdminCount)
			assert.InDelta(t, 510.0, includeAdminResp.Data.Summary.CashRevenue, 0.01)
			assert.InDelta(t, 245.0, includeAdminResp.Data.Summary.BilledLocal, 0.01)
			assert.Equal(t, 3, includeAdminResp.Data.Summary.ActiveUsers)
			assert.Equal(t, 4, includeAdminResp.Data.Summary.PayingUsers)
			assert.Equal(t, int64(15500000), includeAdminResp.Data.Liability.UserRemainingQuota)
			assert.Equal(t, int64(5500000), includeAdminResp.Data.Liability.SubscriptionRemainingQuota)
			assert.Equal(t, int64(1250000), includeAdminResp.Data.Liability.RedeemedQuota)
			assert.Equal(t, int64(400000), includeAdminResp.Data.Liability.CheckinQuota)
			assert.Len(t, includeAdminResp.Data.RecentOrders, 5)

			// Invalid exclude_admins parameter returns 400.
			rec = httptest.NewRecorder()
			ctx, _ = gin.CreateTestContext(rec)
			ctx.Request = httptest.NewRequest(http.MethodGet, "/api/data/profit?days=30&exclude_admins=invalid", nil)
			GetProfitAnalytics(ctx)
			assert.Equal(t, http.StatusBadRequest, rec.Code)

			// Invalid quick-calc setting (platform_value <= 0) returns 400.
			badPlatform := 0.0
			badCfg := operation_setting.ProfitAnalyticsSetting{
				DefaultCostRatio: 0.5,
				ChannelCosts: map[string]operation_setting.ProfitChannelCostConfig{
					strconv.Itoa(chRelay.Id): {
						PricingMode:   operation_setting.ProfitPricingModeRatio,
						UpstreamValue: &relayUpstream,
						PlatformValue: &badPlatform,
					},
				},
			}
			rawBadCfg, err := common.Marshal(badCfg)
			require.NoError(t, err)
			rec = httptest.NewRecorder()
			ctx, _ = gin.CreateTestContext(rec)
			ctx.Request = httptest.NewRequest(http.MethodPut, "/api/option/profit_analytics", bytes.NewReader(rawBadCfg))
			ctx.Request.Header.Set("Content-Type", "application/json")
			UpdateProfitAnalyticsSettings(ctx)
			assert.Equal(t, http.StatusBadRequest, rec.Code)

			// A sub-cent charge on a sixth channel must still be visible when
			// reconciling an individual user's usage with the site summary.
			for i := range 5 {
				require.NoError(t, db.Create(&model.QuotaData{
					UserID: userA.Id, Username: userA.Username, CreatedAt: hourBucket,
					ModelName: "small-" + strconv.Itoa(i), ChannelID: 1000 + i, UseGroup: "vip",
					Count: 1, Quota: 100, TokenUsed: 25,
				}).Error)
			}
			rec = httptest.NewRecorder()
			ctx, _ = gin.CreateTestContext(rec)
			ctx.Request = httptest.NewRequest(http.MethodGet, "/api/data/profit?range=today&user_search=ALICE", nil)
			GetProfitAnalytics(ctx)
			require.Equal(t, http.StatusOK, rec.Code)
			var filtered struct{ Data model.ProfitAnalyticsReport }
			require.NoError(t, common.Unmarshal(rec.Body.Bytes(), &filtered))
			require.Len(t, filtered.Data.Users, 1)
			assert.Equal(t, 2, filtered.Data.UserCount)
			detail := filtered.Data.Users[0]
			require.Len(t, detail.TopChannels, 6)
			require.Len(t, detail.TopModels, 6)
			assert.InDelta(t, 70.007, detail.BilledLocal, 0.000001)
			assert.InDelta(t, 0.0014, detail.TopChannels[5].BilledLocal, 0.000001)
			assert.InDelta(t, 0.0014, detail.TopModels[5].BilledLocal, 0.000001)
			assert.Greater(t, filtered.Data.Summary.BilledLocal, detail.BilledLocal)

			// The same procurement rule covers every model routed to a channel.
			require.NoError(t, db.AutoMigrate(&model.Log{}, &model.PerfMetric{}, &model.UserSession{}))
			byCall, byOutput := 0.08, 0.035
			cfgPayload.ChannelCosts = map[string]operation_setting.ProfitChannelCostConfig{
				strconv.Itoa(chRelay.Id): {PricingMode: "per_request", UpstreamValue: &byCall},
				strconv.Itoa(chPool.Id):  {PricingMode: "free"},
				strconv.Itoa(chImage.Id): {PricingMode: "per_output", UpstreamValue: &byOutput},
			}
			require.NoError(t, cfgPayload.Validate())
			require.NoError(t, db.Create(&model.QuotaData{
				UserID: userA.Id, Username: userA.Username, ModelName: "video", CreatedAt: hourBucket,
				UseGroup: "vip", ChannelID: chRelay.Id, Count: 2, Quota: 50000,
			}).Error)
			require.NoError(t, db.Create(&model.Log{
				UserId: userA.Id, Type: model.LogTypeConsume, CreatedAt: hourBucket,
				Group: "vip", ChannelId: chRelay.Id, ModelName: "video",
				Other: `{"is_task":true,"actual_quota":50000,"pre_consumed_quota":40000}`,
			}).Error)
			require.NoError(t, db.Create(&model.QuotaData{
				UserID: userA.Id, Username: userA.Username, ModelName: "batch", CreatedAt: hourBucket,
				UseGroup: "vip", ChannelID: chImage.Id, Count: 4, Quota: 100000,
			}).Error)
			for _, other := range []string{
				`{"image_count":3,"content_parts":[{"key":"Image count {{count}}","params":{"count":3}}]}`,
				`{"content_parts":[{"key":"Image count {{count}}","params":{"count":2}}]}`,
				`{"usage_facts":{"output_count":4}}`,
				`{}`,
			} {
				require.NoError(t, db.Create(&model.Log{
					UserId: userA.Id, Type: model.LogTypeConsume, CreatedAt: hourBucket,
					Group: "vip", ChannelId: chImage.Id, ModelName: "batch", Other: other,
				}).Error)
			}
			options, err := cfgPayload.ToOptionMap()
			require.NoError(t, err)
			require.NoError(t, model.UpdateOptionsBulk(options))
			costReport, err := model.GetProfitAnalytics(hourBucket, nowUnix, model.ProfitAnalyticsOptions{})
			require.NoError(t, err)
			for _, ch := range costReport.Channels {
				chByID[ch.ChannelId] = ch
			}
			assert.InDelta(t, 1.68, chByID[chRelay.Id].VariableCost, 0.000001)
			assert.Equal(t, int64(21), chByID[chRelay.Id].CostUnits)
			assert.Equal(t, int64(10), chByID[chImage.Id].CostUnits)
			assert.Equal(t, int64(1), chByID[chImage.Id].FallbackUnits)
			assert.InDelta(t, 0.35, chByID[chImage.Id].VariableCost, 0.000001)
			assert.Zero(t, chByID[chPool.Id].VariableCost)
			assert.Equal(t, 100.0, chByID[chPool.Id].MarginRate)
			assert.InDelta(t, 2.03, costReport.Summary.UpstreamVariableCost, 0.005)
			require.NotEmpty(t, costReport.Users)
			assert.InDelta(t, 2.03, costReport.Users[0].EstimatedCost, 0.005)
			overview, err := model.GetSiteOverviewBase(model.SiteOverviewOptions{Range: "24h", Now: now})
			require.NoError(t, err)
			assert.Equal(t, costReport.Summary.UpstreamVariableCost, overview.Finance.UpstreamVariableCost)

			// The same model can be free across channels, with a rate exception
			// for one selling group. Equal implicit ratios resolve via ratio diff
			// instead of requiring manual confirmation.
			require.NoError(t, db.Model(chImage).Update("setting", `{"upstream_group_ratio":1}`).Error)
			for _, group := range []string{"default", "vip"} {
				require.NoError(t, db.Create(&model.QuotaData{UserID: userA.Id, Username: userA.Username, ModelName: "video", CreatedAt: hourBucket, UseGroup: group, ChannelID: chImage.Id, Count: 1, Quota: 500000}).Error)
			}
			delete(cfgPayload.ChannelCosts, strconv.Itoa(chImage.Id))
			options, err = cfgPayload.ToOptionMap()
			require.NoError(t, err)
			require.NoError(t, model.UpdateOptionsBulk(options))
			settledEqual, err := model.GetProfitAnalytics(hourBucket, nowUnix, model.ProfitAnalyticsOptions{})
			require.NoError(t, err)
			assert.InDelta(t, 0.007, settledEqual.Summary.PendingBilled, 0.000001)
			for _, channel := range settledEqual.Channels {
				if channel.ChannelId == chImage.Id {
					assert.Empty(t, channel.PendingRoutes)
					assert.Equal(t, model.ProfitCostSourceChannel, channel.CostSource)
				}
			}
			// Clearing upstream_group_ratio without an explicit rule marks usage pending.
			require.NoError(t, db.Model(chImage).Update("setting", `{}`).Error)
			pending, err := model.GetProfitAnalytics(hourBucket, nowUnix, model.ProfitAnalyticsOptions{})
			require.NoError(t, err)
			assert.InDelta(t, 15.407, pending.Summary.PendingBilled, 0.000001)
			for _, channel := range pending.Channels {
				if channel.ChannelId == chImage.Id {
					assert.Contains(t, channel.PendingRoutes, model.ProfitRoute{ChannelID: chImage.Id, ModelName: "video", UseGroup: "default"})
				}
			}
			buy, sell := 3.2, 4.0
			cfgPayload.RouteCosts = []operation_setting.ProfitRouteCost{
				{ModelName: "video", ProfitChannelCostConfig: operation_setting.ProfitChannelCostConfig{PricingMode: "free"}},
				{ChannelID: chImage.Id, ModelName: "video", UseGroup: "default", ProfitChannelCostConfig: operation_setting.ProfitChannelCostConfig{PricingMode: "exchange_rate", UpstreamValue: &buy, PlatformValue: &sell}},
				{ChannelID: chImage.Id, ModelName: "batch", ProfitChannelCostConfig: operation_setting.ProfitChannelCostConfig{PricingMode: "per_output", UpstreamValue: &byOutput}},
			}
			require.NoError(t, cfgPayload.Validate())
			options, err = cfgPayload.ToOptionMap()
			require.NoError(t, err)
			require.NoError(t, model.UpdateOptionsBulk(options))
			resolved, err := model.GetProfitAnalytics(hourBucket, nowUnix, model.ProfitAnalyticsOptions{})
			require.NoError(t, err)
			assert.InDelta(t, 0.007, resolved.Summary.PendingBilled, 0.000001)
			assert.InDelta(t, 1.6+0.35+5.6, resolved.Summary.UpstreamVariableCost, 0.000001)
			require.Len(t, resolved.CostSettings.RouteCosts, 3)
			for _, user := range resolved.Users {
				if user.UserId != userA.Id {
					continue
				}
				routes := 0
				for _, item := range user.TopChannels {
					if item.RouteModel != "video" {
						continue
					}
					routes++
					if item.UseGroup == "default" {
						assert.InDelta(t, 20, item.MarginRate, 0.000001)
					} else {
						assert.Zero(t, item.EstimatedCost)
					}
				}
				assert.Equal(t, 3, routes)
			}

			// Saving one channel must not replace another channel's rules or
			// the shared price for "video", even when a client supplies a foreign ID.
			period := model.ProfitAnalyticsOptions{UserSearch: "alice"}
			channelSetting := `{"upstream_group_ratio":0.08}`
			groupRatio, outputRatio, cacheRatio := 0.08, 3.0, 0.25
			priceList := model.ChannelPriceList{UpstreamPrices: map[string]operation_setting.UpstreamModelPrice{
				"text": {PricingMode: "ratio", UpstreamModel: "text", UpstreamValue: 1.5, CompletionRatio: &outputRatio, CacheRatio: &cacheRatio, AboveTokens: 1000000,
					LongContext: &operation_setting.UpstreamModelPrice{PricingMode: "ratio", UpstreamModel: "text", UpstreamValue: 3, CompletionRatio: &outputRatio, CacheRatio: &cacheRatio}},
				"image": {PricingMode: "ratio", UpstreamModel: "image", UpstreamValue: 10, CompletionRatio: common.GetPointer(0.0), CacheRatio: &cacheRatio, ImageRatio: common.GetPointer(1.6), ImageOutputRatio: common.GetPointer(6.0), ImageCacheRatio: common.GetPointer(0.4)},
				"clip":  {PricingMode: "per_request", UpstreamModel: "clip", UpstreamValue: 0.5},
				"movie": {PricingMode: "per_second", UpstreamModel: "movie", UpstreamValue: 0.5},
				"print": {PricingMode: "per_output", UpstreamModel: "print", UpstreamValue: 0.08},
			}, UnsupportedModels: []string{"dynamic"}}
			newChannels := []model.Channel{{
				Name: "Costed", Key: "test-key", Type: 1, Models: "text,image,clip,video,dynamic,movie,print", Group: "vip,default",
				Setting: &channelSetting, Status: common.ChannelStatusEnabled,
				ProfitCost: &model.ChannelProfitCost{ChannelPriceList: priceList},
			}}
			require.NoError(t, model.BatchInsertChannels(newChannels))
			edited := &newChannels[0]
			require.Positive(t, edited.Id)
			edited.ProfitCost = &model.ChannelProfitCost{
				Overrides: []operation_setting.ProfitRouteCost{
					{
						ChannelID:               chRelay.Id,
						ModelName:               "clip",
						UseGroup:                "vip",
						ProfitChannelCostConfig: operation_setting.ProfitChannelCostConfig{PricingMode: "ratio", UpstreamValue: &groupRatio},
					},
					{
						ChannelID:               chRelay.Id,
						ModelName:               "clip",
						UseGroup:                "default",
						ProfitChannelCostConfig: operation_setting.ProfitChannelCostConfig{PricingMode: "per_request", UpstreamValue: common.GetPointer(0.5)},
					},
					{
						ChannelID:               chRelay.Id,
						ModelName:               "movie",
						UseGroup:                "vip",
						ProfitChannelCostConfig: operation_setting.ProfitChannelCostConfig{PricingMode: "per_second", UpstreamValue: common.GetPointer(0.5)},
					},
					{
						ChannelID:               chRelay.Id,
						ModelName:               "print",
						UseGroup:                "default",
						ProfitChannelCostConfig: operation_setting.ProfitChannelCostConfig{PricingMode: "per_output", UpstreamValue: common.GetPointer(0.08)},
					},
				},
			}
			require.NoError(t, edited.Update())
			var operating struct{ Success bool }
			modelManagementRequest(t, UpdateProfitAnalyticsSettings, http.MethodPut, "/api/option/profit_analytics", gin.H{
				"operating_only": true, "exclude_admin_users": true, "payment_fee_rate": 0.02, "channel_costs": gin.H{}, "route_costs": []any{},
			}, &operating)
			require.True(t, operating.Success)
			require.NoError(t, edited.LoadProfitCost())
			require.Len(t, edited.ProfitCost.Overrides, 4)
			for _, override := range edited.ProfitCost.Overrides {
				require.Equal(t, edited.Id, override.ChannelID)
			}
			require.Len(t, edited.ProfitCost.SharedRules, 1)
			require.Len(t, edited.ProfitCost.UpstreamPrices, 5)
			require.NoError(t, chRelay.LoadProfitCost())
			assert.Equal(t, "per_request", chRelay.ProfitCost.DefaultRule.PricingMode)
			for _, pair := range [][2]string{{"text", "default"}, {"text", "vip"}, {"image", "vip"}, {"image", "default"}, {"clip", "default"}, {"clip", "vip"}, {"video", "vip"}, {"dynamic", "vip"}, {"movie", "vip"}, {"print", "default"}} {
				require.NoError(t, db.Create(&model.QuotaData{
					UserID: userA.Id, Username: userA.Username, CreatedAt: hourBucket, ChannelID: edited.Id, ModelName: pair[0], UseGroup: pair[1], Count: 1, Quota: 500000,
				}).Error)
			}
			// One incomplete request must not hide the other costs in the same hour.
			for _, name := range []string{"text", "movie"} {
				require.NoError(t, db.Create(&model.QuotaData{
					UserID: userA.Id, Username: userA.Username, CreatedAt: hourBucket, ChannelID: edited.Id, ModelName: name, UseGroup: "vip", Count: 1, Quota: 100000,
				}).Error)
			}
			require.NoError(t, db.Create(&model.Log{
				UserId: userA.Id, CreatedAt: hourBucket, Type: model.LogTypeConsume, ChannelId: edited.Id, Group: "default",
				ModelName: "text", PromptTokens: 1000000, CompletionTokens: 100000, Other: `{"cache_tokens":400000}`,
			}).Error)
			require.NoError(t, db.Create(&[]model.Log{
				{UserId: userA.Id, CreatedAt: hourBucket, Type: model.LogTypeConsume, ChannelId: edited.Id, Group: "vip", ModelName: "text", PromptTokens: 1100000, CompletionTokens: 100000, Quota: 500000, Other: `{"cache_tokens":400000}`},
				{UserId: userA.Id, CreatedAt: hourBucket, Type: model.LogTypeConsume, ChannelId: edited.Id, Group: "vip", ModelName: "text", Quota: 100000, Other: `{"tool_surcharges":[{}]}`},
				{UserId: userA.Id, CreatedAt: hourBucket, Type: model.LogTypeConsume, ChannelId: edited.Id, Group: "vip", ModelName: "movie", Quota: 500000, Other: `{"usage_facts":{"seconds":3.5}}`},
				{UserId: userA.Id, CreatedAt: hourBucket, Type: model.LogTypeConsume, ChannelId: edited.Id, Group: "default", ModelName: "print", Quota: 500000, Other: `{"output_count":3}`},
				{UserId: userA.Id, CreatedAt: hourBucket, Type: model.LogTypeConsume, ChannelId: edited.Id, Group: "vip", ModelName: "image", PromptTokens: 1972, CompletionTokens: 2010, Other: `{"image_output":1508,"billing_tokens":{"img":1508,"img_o":2010}}`},
				{UserId: userA.Id, CreatedAt: hourBucket, Type: model.LogTypeConsume, ChannelId: edited.Id, Group: "default", ModelName: "image", PromptTokens: 1972, CompletionTokens: 2010, Other: `{"image_output":1508}`},
			}).Error)
			reportWithPrices, err := model.GetProfitAnalytics(hourBucket, nowUnix, period)
			require.NoError(t, err)
			require.Len(t, reportWithPrices.Users, 1)
			routes := make(map[string]model.ProfitUserChannelItem)
			for _, item := range reportWithPrices.Users[0].TopChannels {
				if item.ChannelId == edited.Id {
					routes[item.RouteModel+"/"+item.UseGroup] = item
				}
			}
			require.Len(t, routes, 10)
			// Default models fall back to channel ratio diff (0.08 / group ratio).
			assert.InDelta(t, 7.0*0.08, routes["text/default"].EstimatedCost, 0.000001)
			assert.Equal(t, model.ProfitCostSourceChannel, routes["text/default"].CostSource)
			assert.InDelta(t, 8.4*(0.08/1.2), routes["text/vip"].EstimatedCost, 0.0001)
			assert.Equal(t, model.ProfitCostSourceChannel, routes["text/vip"].CostSource)
			// Per-model overrides compute per-second, per-output, and per-request costs.
			assert.InDelta(t, 3.5*0.5, routes["movie/vip"].EstimatedCost, 0.000001)
			assert.InDelta(t, 3*0.08, routes["print/default"].EstimatedCost, 0.000001)
			assert.InDelta(t, 1.4, routes["movie/vip"].PendingBilled, 0.000001)
			assert.Equal(t, int64(1), routes["movie/vip"].PendingRequests)
			assert.InDelta(t, 7.0*(0.08/1.2), routes["image/vip"].EstimatedCost, 0.0001)
			assert.Equal(t, model.ProfitCostSourceChannel, routes["image/default"].CostSource)
			assert.InDelta(t, 0.5, routes["clip/default"].EstimatedCost, 0.000001)
			assert.InDelta(t, 7.0*0.08/1.2, routes["clip/vip"].EstimatedCost, 0.000005)
			assert.Equal(t, "override", routes["clip/vip"].CostSource)
			assert.Equal(t, 100.0, routes["video/vip"].MarginRate)
			assert.Equal(t, model.ProfitCostSourceChannel, routes["dynamic/vip"].CostSource)
			overview, err = model.GetSiteOverviewBase(model.SiteOverviewOptions{Range: "24h", Now: now})
			require.NoError(t, err)
			assert.Equal(t, reportWithPrices.Summary.UpstreamVariableCost, overview.Finance.UpstreamVariableCost)
			// A ratio-only edit can arrive before the next catalogue refresh.
			// Keep independently priced items, but require a fresh token schedule.
			edited.Setting = common.GetPointer(`{"upstream_group_ratio":0}`)
			edited.ProfitCost = nil
			require.NoError(t, edited.Update())
			require.NoError(t, edited.LoadProfitCost())
			require.Len(t, edited.ProfitCost.UpstreamPrices, 3)
			assert.Equal(t, 0.08, edited.ProfitCost.UpstreamPrices["print"].UpstreamValue)
			assert.Contains(t, edited.ProfitCost.UnsupportedModels, "dynamic")
			zeroMultiplier, err := model.GetProfitAnalytics(hourBucket, nowUnix, period)
			require.NoError(t, err)
			require.Len(t, zeroMultiplier.Users, 1)
			var printCost float64
			for _, item := range zeroMultiplier.Users[0].TopChannels {
				if item.ChannelId == edited.Id && item.RouteModel == "print" {
					printCost = item.EstimatedCost
				}
			}
			assert.InDelta(t, 3*0.08, printCost, 0.000001)
			edited.BaseURL = common.GetPointer("https://changed.example")
			require.NoError(t, edited.LoadProfitCost())
			assert.Empty(t, edited.ProfitCost.UpstreamPrices)

			// Seed media traffic & objects for Media Traffic analytics verification.
			require.NoError(t, db.Create(&model.MediaDailyTraffic{
				UserId: userA.Id, TrafficDate: todayDate, UsedBytes: 450 * operation_setting.BytesPerMiB, UploadCount: 4, UpdatedAt: nowUnix,
			}).Error)
			require.NoError(t, db.Create(&model.MediaDailyTraffic{
				UserId: userB.Id, TrafficDate: yesterdayDate, UsedBytes: 100 * operation_setting.BytesPerMiB, UploadCount: 2, UpdatedAt: nowUnix - 86400,
			}).Error)
			require.NoError(t, db.Create(&model.MediaTrafficOverride{
				UserId: userA.Id, ExtraDailyBytes: 500 * operation_setting.BytesPerMiB, ExpiresAt: nowUnix + 86400, Note: "VIP boost", UpdatedAt: nowUnix,
			}).Error)
			require.NoError(t, db.Create(&model.MediaRelayObject{
				UserId: userA.Id, ObjectKey: "media/a1.png", SHA256: "a1", SizeBytes: 20 * operation_setting.BytesPerMiB,
				ContentType: "image/png", FileName: "hero.png", PublicURL: "https://cdn.example/a1.png",
				Status: model.MediaRelayObjectStatusReady, TrafficDate: todayDate, ExpiresAt: nowUnix + 86400, CreatedAt: nowUnix,
			}).Error)
			require.NoError(t, db.Create(&model.MediaRelayObject{
				UserId: userA.Id, ObjectKey: "media/a2.mp4", SHA256: "a2", SizeBytes: 80 * operation_setting.BytesPerMiB,
				ContentType: "video/mp4", FileName: "clip.mp4", PublicURL: "https://cdn.example/a2.mp4",
				Status: model.MediaRelayObjectStatusReady, TrafficDate: todayDate, ExpiresAt: nowUnix - 10, CreatedAt: nowUnix - 100,
			}).Error)
			require.NoError(t, db.Create(&model.MediaRelayObject{
				UserId: userB.Id, ObjectKey: "media/b1.pdf", SHA256: "b1", SizeBytes: 10 * operation_setting.BytesPerMiB,
				ContentType: "application/pdf", FileName: "spec.pdf", PublicURL: "https://cdn.example/b1.pdf",
				Status: model.MediaRelayObjectStatusAborted, TrafficDate: yesterdayDate, ExpiresAt: nowUnix + 86400, CreatedAt: nowUnix - 86400,
			}).Error)

			rec = httptest.NewRecorder()
			ctx, _ = gin.CreateTestContext(rec)
			ctx.Request = httptest.NewRequest(http.MethodGet, "/api/data/media_traffic?days=7", nil)
			GetAdminMediaTrafficAnalytics(ctx)
			require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())

			var mediaResp struct {
				Success bool                              `json:"success"`
				Data    model.MediaTrafficAnalyticsReport `json:"data"`
			}
			require.NoError(t, common.Unmarshal(rec.Body.Bytes(), &mediaResp))
			require.True(t, mediaResp.Success)
			assert.Equal(t, 450*operation_setting.BytesPerMiB, mediaResp.Data.Summary.TodayUsedBytes)
			assert.Equal(t, 100*operation_setting.BytesPerMiB, mediaResp.Data.Summary.YesterdayUsedBytes)
			assert.Equal(t, 550*operation_setting.BytesPerMiB, mediaResp.Data.Summary.RangeUsedBytes)
			assert.Equal(t, int64(1), mediaResp.Data.Summary.ActiveObjectsCount)
			assert.Equal(t, 20*operation_setting.BytesPerMiB, mediaResp.Data.Summary.ActiveObjectsBytes)
			assert.Equal(t, int64(2), mediaResp.Data.Summary.ReadyObjectsCount)
			assert.Equal(t, int64(1), mediaResp.Data.Summary.AbortedObjectsCount)
			assert.Equal(t, 0, mediaResp.Data.Summary.ActiveOverridesCount)
			assert.Zero(t, mediaResp.Data.Summary.RangeDownloadBytes)
			assert.Equal(t, operation_setting.DefaultMediaStorageLimitMB, mediaResp.Data.Config.StorageLimitMB)
			assert.Equal(t, operation_setting.DefaultMediaAssetLimitMB, mediaResp.Data.Config.AssetStorageLimitMB)
			assert.Equal(t, operation_setting.DefaultMediaDownloadLimitMB, mediaResp.Data.Config.DailyDownloadLimitMB)
			assert.Len(t, mediaResp.Data.DailyTrend, 7)
			assert.Len(t, mediaResp.Data.TopUsers, 2)
			assert.Equal(t, "alice", mediaResp.Data.TopUsers[0].Username)

			// Filterable paginated media objects endpoint.
			rec = httptest.NewRecorder()
			ctx, _ = gin.CreateTestContext(rec)
			ctx.Request = httptest.NewRequest(http.MethodGet, "/api/data/media_traffic/objects?status=ready&category=image&keyword=hero", nil)
			ListAdminMediaTrafficObjects(ctx)
			require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())

			var objResp struct {
				Success bool `json:"success"`
				Data    struct {
					Items []model.MediaRelayObjectAdminView `json:"items"`
					Total int64                             `json:"total"`
				} `json:"data"`
			}
			require.NoError(t, common.Unmarshal(rec.Body.Bytes(), &objResp))
			require.True(t, objResp.Success)
			assert.Equal(t, int64(1), objResp.Data.Total)
			require.Len(t, objResp.Data.Items, 1)
			assert.Equal(t, "hero.png", objResp.Data.Items[0].FileName)
			assert.Equal(t, "alice", objResp.Data.Items[0].Username)
			assert.False(t, objResp.Data.Items[0].Expired)
		})
	}
}

func TestProfitDeletedUserRecordsPreviewAndCleanup(t *testing.T) {
	gin.SetMode(gin.TestMode)

	for _, dialect := range []struct{ kind, env string }{
		{"sqlite", ""},
		{"mysql", "TEST_MYSQL_DSN"},
		{"postgres", "TEST_POSTGRES_DSN"},
	} {
		t.Run(dialect.kind, func(t *testing.T) {
			if dialect.env != "" && os.Getenv(dialect.env) == "" {
				t.Skip("set " + dialect.env + " to run this database")
			}

			previousProfitCfg := operation_setting.GetProfitAnalyticsSettingSnapshot()
			previousQuotaPerUnit := common.QuotaPerUnit
			previousDisplayType := operation_setting.GetQuotaDisplayType()
			previousExchangeRate := operation_setting.USDExchangeRate
			previousPrice := operation_setting.Price
			t.Cleanup(func() {
				common.QuotaPerUnit = previousQuotaPerUnit
				operation_setting.USDExchangeRate = previousExchangeRate
				operation_setting.Price = previousPrice
				operation_setting.GetGeneralSetting().QuotaDisplayType = previousDisplayType
				if optionMap, err := previousProfitCfg.ToOptionMap(); err == nil && model.DB != nil {
					_ = model.UpdateOptionsBulk(optionMap)
				}
			})

			db := modelManagementDB(t, dialect.kind, os.Getenv(dialect.env))
			require.NoError(t, db.AutoMigrate(
				&model.TopUp{},
				&model.SubscriptionPlan{},
				&model.SubscriptionOrder{},
				&model.UserSubscription{},
				&model.QuotaData{},
				&model.Channel{},
				&model.Redemption{},
				&model.Checkin{},
				&model.Log{},
			))

			common.QuotaPerUnit = 500000
			operation_setting.USDExchangeRate = 1
			operation_setting.Price = 1
			operation_setting.GetGeneralSetting().QuotaDisplayType = "USD"

			now := time.Now()
			nowUnix := now.Unix()
			hourBucket := nowUnix - (nowUnix % 3600)

			activeUser := &model.User{Username: "active_payer", DisplayName: "Active Payer", Role: common.RoleCommonUser, Status: common.UserStatusEnabled, Quota: 500000, AffCode: "act-1"}
			hardDeletedUser := &model.User{Username: "ghost_hard", DisplayName: "Ghost Hard", Role: common.RoleCommonUser, Status: common.UserStatusEnabled, AffCode: "gh-1"}
			softDeletedUser := &model.User{Username: "ghost_soft", DisplayName: "Ghost Soft", Role: common.RoleCommonUser, Status: common.UserStatusEnabled, AffCode: "gs-1"}
			require.NoError(t, db.Create(activeUser).Error)
			require.NoError(t, db.Create(hardDeletedUser).Error)
			require.NoError(t, db.Create(softDeletedUser).Error)

			hardDeletedID := hardDeletedUser.Id
			softDeletedID := softDeletedUser.Id
			require.NoError(t, db.Unscoped().Delete(hardDeletedUser).Error)
			require.NoError(t, db.Delete(softDeletedUser).Error)

			liveChannel := &model.Channel{Name: "Live Channel", Type: 1, Status: common.ChannelStatusEnabled, Group: "default", Key: "sk-live"}
			require.NoError(t, db.Create(liveChannel).Error)
			deletedChannelID := liveChannel.Id + 99

			plan := &model.SubscriptionPlan{Title: "Pro Plan", PriceAmount: 20, TotalAmount: 1000000, Enabled: true}
			require.NoError(t, db.Create(plan).Error)

			// Active user records (must never be touched).
			require.NoError(t, db.Create(&model.TopUp{
				UserId: activeUser.Id, Amount: 50, Money: 50, TradeNo: "T-ACTIVE-1",
				PaymentMethod: "stripe", Status: common.TopUpStatusSuccess, CreateTime: nowUnix - 3600, CompleteTime: nowUnix - 3500,
			}).Error)
			require.NoError(t, db.Create(&model.QuotaData{
				UserID: activeUser.Id, Username: activeUser.Username, ModelName: "gpt-4o",
				ChannelID: liveChannel.Id, UseGroup: "default", CreatedAt: hourBucket, Count: 5, Quota: 500000, TokenUsed: 2000,
			}).Error)
			require.NoError(t, db.Create(&model.UserSubscription{
				UserId: activeUser.Id, PlanId: plan.Id, AmountTotal: 1000000, AmountUsed: 0,
				StartTime: nowUnix - 3600, EndTime: nowUnix + 86400, Status: "active",
			}).Error)
			require.NoError(t, db.Create(&model.Redemption{
				UserId: activeUser.Id, Key: "ACTIVEUSEDREDEMPTIONKEY000000001", Name: "Active Used",
				Status: common.RedemptionCodeStatusUsed, Quota: 100000, CreatedTime: nowUnix - 3600, RedeemedTime: nowUnix - 1800, UsedUserId: activeUser.Id,
			}).Error)
			require.NoError(t, db.Create(&model.Redemption{
				UserId: activeUser.Id, Key: "UNUSEDREDEMPTIONKEY0000000000002", Name: "Unused Code",
				Status: common.RedemptionCodeStatusEnabled, Quota: 100000, CreatedTime: nowUnix - 3600, UsedUserId: 0,
			}).Error)
			require.NoError(t, db.Create(&model.Checkin{
				UserId: activeUser.Id, CheckinDate: now.Format("2006-01-02"), QuotaAwarded: 5000, CreatedAt: nowUnix - 600,
			}).Error)

			// Hard-deleted user records (matches reported scenario: topup + usage on deleted channel).
			require.NoError(t, db.Create(&model.TopUp{
				UserId: hardDeletedID, Amount: 1, Money: 1, TradeNo: "T-HARD-1",
				PaymentMethod: "alipay", Status: common.TopUpStatusSuccess, CreateTime: nowUnix - 7200, CompleteTime: nowUnix - 7100,
			}).Error)
			require.NoError(t, db.Create(&model.QuotaData{
				UserID: hardDeletedID, Username: "ghost_hard", ModelName: "gpt-4o-mini",
				ChannelID: deletedChannelID, UseGroup: "default", CreatedAt: hourBucket, Count: 2, Quota: 10000, TokenUsed: 64000,
			}).Error)
			require.NoError(t, db.Create(&model.Checkin{
				UserId: hardDeletedID, CheckinDate: now.Format("2006-01-02"), QuotaAwarded: 2000, CreatedAt: nowUnix - 300,
			}).Error)

			// Soft-deleted user records (subscription order + mirrored topup + pending topup + usage + liability).
			require.NoError(t, db.Create(&model.SubscriptionOrder{
				UserId: softDeletedID, PlanId: plan.Id, Money: 20, TradeNo: "SUB-SOFT-1",
				PaymentMethod: "stripe", Status: common.TopUpStatusSuccess, CreateTime: nowUnix - 5000, CompleteTime: nowUnix - 4900,
			}).Error)
			require.NoError(t, db.Create(&model.TopUp{
				UserId: softDeletedID, Amount: 20, Money: 20, TradeNo: "SUB-SOFT-1",
				PaymentMethod: "stripe", Status: common.TopUpStatusSuccess, CreateTime: nowUnix - 5000, CompleteTime: nowUnix - 4900,
			}).Error)
			require.NoError(t, db.Create(&model.TopUp{
				UserId: softDeletedID, Amount: 5, Money: 5, TradeNo: "T-SOFT-PENDING",
				PaymentMethod: "alipay", Status: common.TopUpStatusPending, CreateTime: nowUnix - 4000, CompleteTime: 0,
			}).Error)
			require.NoError(t, db.Create(&model.QuotaData{
				UserID: softDeletedID, Username: "ghost_soft", ModelName: "gpt-4o",
				ChannelID: liveChannel.Id, UseGroup: "default", CreatedAt: hourBucket, Count: 1, Quota: 50000, TokenUsed: 1000,
			}).Error)
			require.NoError(t, db.Create(&model.UserSubscription{
				UserId: softDeletedID, PlanId: plan.Id, AmountTotal: 500000, AmountUsed: 0,
				StartTime: nowUnix - 4900, EndTime: nowUnix + 86400, Status: "active",
			}).Error)
			require.NoError(t, db.Create(&model.Redemption{
				UserId: activeUser.Id, Key: "SOFTUSEDREDEMPTIONKEY00000000003", Name: "Soft Used",
				Status: common.RedemptionCodeStatusUsed, Quota: 250000, CreatedTime: nowUnix - 3600, RedeemedTime: nowUnix - 1200, UsedUserId: softDeletedID,
			}).Error)

			// 1. Report marks deleted users/channels and summarizes orphaned deleted-user records.
			rec := httptest.NewRecorder()
			ctx, _ := gin.CreateTestContext(rec)
			ctx.Request = httptest.NewRequest(http.MethodGet, "/api/data/profit?days=30", nil)
			GetProfitAnalytics(ctx)
			require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())

			var reportResp struct {
				Success bool                        `json:"success"`
				Data    model.ProfitAnalyticsReport `json:"data"`
			}
			require.NoError(t, common.Unmarshal(rec.Body.Bytes(), &reportResp))
			require.True(t, reportResp.Success)
			assert.InDelta(t, 71.0, reportResp.Data.Summary.CashRevenue, 0.01)
			assert.Equal(t, 2, reportResp.Data.OrphanedDeletedUsers.UserCount)
			assert.Equal(t, int64(2), reportResp.Data.OrphanedDeletedUsers.TopUpOrders)
			assert.Equal(t, int64(1), reportResp.Data.OrphanedDeletedUsers.CompletedTopUpOrders)
			assert.InDelta(t, 1.0, reportResp.Data.OrphanedDeletedUsers.CompletedTopUpMoney, 0.01)
			assert.Equal(t, int64(1), reportResp.Data.OrphanedDeletedUsers.SubscriptionOrders)
			assert.Equal(t, int64(1), reportResp.Data.OrphanedDeletedUsers.CompletedSubOrders)
			assert.InDelta(t, 20.0, reportResp.Data.OrphanedDeletedUsers.CompletedSubMoney, 0.01)
			assert.Equal(t, int64(2), reportResp.Data.OrphanedDeletedUsers.QuotaDataRecords)
			assert.Equal(t, int64(3), reportResp.Data.OrphanedDeletedUsers.QuotaDataRequests)
			assert.Equal(t, int64(1), reportResp.Data.OrphanedDeletedUsers.UserSubscriptions)
			assert.Equal(t, int64(1), reportResp.Data.OrphanedDeletedUsers.UsedRedemptions)
			assert.Equal(t, int64(1), reportResp.Data.OrphanedDeletedUsers.Checkins)
			assert.Equal(t, int64(8), reportResp.Data.OrphanedDeletedUsers.TotalRecords)

			orderByTrade := make(map[string]model.ProfitRecentOrderItem, len(reportResp.Data.RecentOrders))
			for _, order := range reportResp.Data.RecentOrders {
				orderByTrade[order.TradeNo] = order
			}
			assert.False(t, orderByTrade["T-ACTIVE-1"].UserDeleted)
			assert.True(t, orderByTrade["T-HARD-1"].UserDeleted)
			assert.Equal(t, "ghost_hard", orderByTrade["T-HARD-1"].Username)
			assert.True(t, orderByTrade["SUB-SOFT-1"].UserDeleted)
			assert.Equal(t, "ghost_soft", orderByTrade["SUB-SOFT-1"].Username)

			channelByID := make(map[int]model.ProfitChannelBreakdown, len(reportResp.Data.Channels))
			for _, ch := range reportResp.Data.Channels {
				channelByID[ch.ChannelId] = ch
			}
			assert.False(t, channelByID[liveChannel.Id].ChannelDeleted)
			assert.True(t, channelByID[deletedChannelID].ChannelDeleted)

			// 2. Detailed preview endpoint lists both deleted users and never includes the active user.
			rec = httptest.NewRecorder()
			ctx, _ = gin.CreateTestContext(rec)
			ctx.Request = httptest.NewRequest(http.MethodGet, "/api/data/profit/deleted-user-records", nil)
			GetProfitDeletedUserRecords(ctx)
			require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())

			var previewResp struct {
				Success bool                                  `json:"success"`
				Data    model.ProfitDeletedUserRecordsPreview `json:"data"`
			}
			require.NoError(t, common.Unmarshal(rec.Body.Bytes(), &previewResp))
			require.True(t, previewResp.Success)
			require.Len(t, previewResp.Data.Users, 2)
			previewByID := make(map[int]model.ProfitDeletedUserOrphanUserItem, 2)
			for _, item := range previewResp.Data.Users {
				previewByID[item.UserId] = item
			}
			assert.NotContains(t, previewByID, activeUser.Id)
			assert.False(t, previewByID[hardDeletedID].SoftDeleted)
			assert.Equal(t, "ghost_hard", previewByID[hardDeletedID].Username)
			assert.True(t, previewByID[softDeletedID].SoftDeleted)
			assert.Equal(t, "ghost_soft", previewByID[softDeletedID].Username)

			// 3. Rejects cleaning an active user or selecting zero categories.
			rec = httptest.NewRecorder()
			ctx, _ = gin.CreateTestContext(rec)
			ctx.Request = httptest.NewRequest(
				http.MethodPost,
				"/api/data/profit/deleted-user-records/cleanup",
				bytes.NewBufferString(`{"user_id":`+strconv.Itoa(activeUser.Id)+`}`),
			)
			CleanupProfitDeletedUserRecords(ctx)
			assert.Equal(t, http.StatusBadRequest, rec.Code)

			rec = httptest.NewRecorder()
			ctx, _ = gin.CreateTestContext(rec)
			ctx.Request = httptest.NewRequest(
				http.MethodPost,
				"/api/data/profit/deleted-user-records/cleanup",
				bytes.NewBufferString(`{"include_topups":false,"include_subscription_orders":false,"include_quota_data":false,"include_user_subscriptions":false,"include_used_redemptions":false,"include_checkins":false}`),
			)
			CleanupProfitDeletedUserRecords(ctx)
			assert.Equal(t, http.StatusBadRequest, rec.Code)

			// 4. Clean up only the hard-deleted user's records.
			rec = httptest.NewRecorder()
			ctx, _ = gin.CreateTestContext(rec)
			ctx.Set("id", activeUser.Id)
			ctx.Set("role", common.RoleRootUser)
			ctx.Request = httptest.NewRequest(
				http.MethodPost,
				"/api/data/profit/deleted-user-records/cleanup",
				bytes.NewBufferString(`{"user_id":`+strconv.Itoa(hardDeletedID)+`}`),
			)
			CleanupProfitDeletedUserRecords(ctx)
			require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())

			var cleanupResp struct {
				Success bool                                 `json:"success"`
				Data    model.ProfitDeletedUserCleanupResult `json:"data"`
			}
			require.NoError(t, common.Unmarshal(rec.Body.Bytes(), &cleanupResp))
			require.True(t, cleanupResp.Success)
			assert.Equal(t, hardDeletedID, cleanupResp.Data.TargetUserId)
			assert.Equal(t, int64(1), cleanupResp.Data.TopUpsDeleted)
			assert.Equal(t, int64(1), cleanupResp.Data.QuotaDataDeleted)
			assert.Equal(t, int64(1), cleanupResp.Data.CheckinsDeleted)
			assert.Equal(t, int64(3), cleanupResp.Data.TotalDeleted)

			// Deleted channel row & hard-deleted $1 top-up disappear from Profit Analytics immediately.
			rec = httptest.NewRecorder()
			ctx, _ = gin.CreateTestContext(rec)
			ctx.Request = httptest.NewRequest(http.MethodGet, "/api/data/profit?days=30", nil)
			GetProfitAnalytics(ctx)
			require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
			require.NoError(t, common.Unmarshal(rec.Body.Bytes(), &reportResp))
			assert.InDelta(t, 70.0, reportResp.Data.Summary.CashRevenue, 0.01)
			for _, ch := range reportResp.Data.Channels {
				assert.NotEqual(t, deletedChannelID, ch.ChannelId)
			}

			// 5. Partial cleanup of soft-deleted user's subscription orders also removes mirrored top_ups row.
			rec = httptest.NewRecorder()
			ctx, _ = gin.CreateTestContext(rec)
			ctx.Set("id", activeUser.Id)
			ctx.Set("role", common.RoleRootUser)
			ctx.Request = httptest.NewRequest(
				http.MethodPost,
				"/api/data/profit/deleted-user-records/cleanup",
				bytes.NewBufferString(`{"user_id":`+strconv.Itoa(softDeletedID)+`,"include_topups":false,"include_subscription_orders":true,"include_quota_data":false,"include_user_subscriptions":false,"include_used_redemptions":false,"include_checkins":false}`),
			)
			CleanupProfitDeletedUserRecords(ctx)
			require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
			require.NoError(t, common.Unmarshal(rec.Body.Bytes(), &cleanupResp))
			assert.Equal(t, int64(1), cleanupResp.Data.SubOrdersDeleted)
			assert.Equal(t, int64(0), cleanupResp.Data.TopUpsDeleted)

			var mirroredLeft int64
			require.NoError(t, db.Model(&model.TopUp{}).Where("trade_no = ?", "SUB-SOFT-1").Count(&mirroredLeft).Error)
			assert.Equal(t, int64(0), mirroredLeft)

			// 6. Clean up all remaining deleted-user records with empty default body.
			rec = httptest.NewRecorder()
			ctx, _ = gin.CreateTestContext(rec)
			ctx.Set("id", activeUser.Id)
			ctx.Set("role", common.RoleRootUser)
			ctx.Request = httptest.NewRequest(http.MethodPost, "/api/data/profit/deleted-user-records/cleanup", nil)
			CleanupProfitDeletedUserRecords(ctx)
			require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
			require.NoError(t, common.Unmarshal(rec.Body.Bytes(), &cleanupResp))
			assert.Equal(t, int64(1), cleanupResp.Data.TopUpsDeleted)
			assert.Equal(t, int64(1), cleanupResp.Data.QuotaDataDeleted)
			assert.Equal(t, int64(1), cleanupResp.Data.UserSubsDeleted)
			assert.Equal(t, int64(1), cleanupResp.Data.RedemptionsDeleted)
			assert.Equal(t, int64(4), cleanupResp.Data.TotalDeleted)

			// Verify active user records and unused redemption code remain intact, and zero orphans left.
			rec = httptest.NewRecorder()
			ctx, _ = gin.CreateTestContext(rec)
			ctx.Request = httptest.NewRequest(http.MethodGet, "/api/data/profit?days=30", nil)
			GetProfitAnalytics(ctx)
			require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
			require.NoError(t, common.Unmarshal(rec.Body.Bytes(), &reportResp))
			assert.InDelta(t, 50.0, reportResp.Data.Summary.CashRevenue, 0.01)
			assert.Equal(t, int64(0), reportResp.Data.OrphanedDeletedUsers.TotalRecords)

			var activeTopUps, activeQuota, activeSubs, activeRedemptions, unusedRedemptions, activeCheckins int64
			require.NoError(t, db.Model(&model.TopUp{}).Where("user_id = ?", activeUser.Id).Count(&activeTopUps).Error)
			require.NoError(t, db.Model(&model.QuotaData{}).Where("user_id = ?", activeUser.Id).Count(&activeQuota).Error)
			require.NoError(t, db.Model(&model.UserSubscription{}).Where("user_id = ?", activeUser.Id).Count(&activeSubs).Error)
			require.NoError(t, db.Model(&model.Redemption{}).Where("used_user_id = ?", activeUser.Id).Count(&activeRedemptions).Error)
			require.NoError(t, db.Model(&model.Redemption{}).Where("status = ?", common.RedemptionCodeStatusEnabled).Count(&unusedRedemptions).Error)
			require.NoError(t, db.Model(&model.Checkin{}).Where("user_id = ?", activeUser.Id).Count(&activeCheckins).Error)
			assert.Equal(t, int64(1), activeTopUps)
			assert.Equal(t, int64(1), activeQuota)
			assert.Equal(t, int64(1), activeSubs)
			assert.Equal(t, int64(1), activeRedemptions)
			assert.Equal(t, int64(1), unusedRedemptions)
			assert.Equal(t, int64(1), activeCheckins)
		})
	}
}
