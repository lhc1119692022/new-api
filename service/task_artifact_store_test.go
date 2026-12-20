package service

import (
	"context"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"github.com/QuantumNous/new-api/types"
	"github.com/gin-gonic/gin"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func TestDisabledTaskArtifactStoreHasNoStorageBehavior(t *testing.T) {
	store := GetTaskArtifactStore()
	require.NotNil(t, store)
	assert.False(t, store.Enabled())

	task := &model.Task{TaskID: "task-disabled-store"}
	ref, err := store.Resolve(task, "video")
	require.NoError(t, err)
	assert.Nil(t, ref)

	ref, err = store.Persist(t.Context(), task, types.TaskArtifact{Key: "video", Type: "video"}, strings.NewReader("content"))
	assert.Nil(t, ref)
	assert.ErrorIs(t, err, ErrTaskArtifactStoreDisabled)
	assert.ErrorIs(t, store.Serve(&gin.Context{}, task, &StoredArtifactRef{Backend: "s3"}), ErrTaskArtifactStoreDisabled)
	assert.Same(t, store, GetTaskArtifactStore())
}

var _ TaskArtifactStore = disabledArtifactStore{}
var _ TaskArtifactStore = (*mediaRelayTaskArtifactStore)(nil)

func TestMediaRelayTaskArtifactStorePersistResolveAndServe(t *testing.T) {
	database, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	require.NoError(t, err)
	connection, err := database.DB()
	require.NoError(t, err)
	connection.SetMaxOpenConns(1)
	previousDB, previousMain := model.DB, common.MainDatabaseType()
	common.SetMainDatabaseType(common.DatabaseTypeSQLite)
	model.DB = database
	t.Cleanup(func() {
		model.DB = previousDB
		common.SetMainDatabaseType(previousMain)
		_ = connection.Close()
	})
	require.NoError(t, database.AutoMigrate(&model.User{}, &model.MediaRelayObject{}, &model.MediaDailyTraffic{}, &model.MediaTrafficOverride{}))
	owner := &model.User{Username: "artifact-owner", Status: common.UserStatusEnabled}
	require.NoError(t, database.Create(owner).Error)
	var (
		mu      sync.Mutex
		objects = map[string][]byte{}
		mimes   = map[string]string{}
	)
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		key := strings.TrimPrefix(r.URL.Path, "/")
		switch r.Method {
		case http.MethodPut:
			assert.Contains(t, r.Header.Get("Authorization"), "AWS4-HMAC-SHA256")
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
			w.Header().Set("Accept-Ranges", "bytes")
			if r.Header.Get("Range") == "bytes=0-3" {
				w.Header().Set("Content-Range", "bytes 0-3/12")
				w.WriteHeader(http.StatusPartialContent)
				if r.Method == http.MethodGet {
					_, _ = w.Write(data[:4])
				}
				return
			}
			w.WriteHeader(http.StatusOK)
			if r.Method == http.MethodGet {
				_, _ = w.Write(data)
			}
		default:
			w.WriteHeader(http.StatusMethodNotAllowed)
		}
	}))
	defer server.Close()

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

	store := GetTaskArtifactStore()
	require.True(t, store.Enabled())

	task := &model.Task{TaskID: "task_oss_persist_1", UserId: owner.Id, Status: model.TaskStatusSuccess}
	ref, err := store.Persist(t.Context(), task, types.TaskArtifact{
		Key:      "video",
		Type:     "video",
		MimeType: "video/mp4",
	}, strings.NewReader("0123456789ab"))
	require.NoError(t, err)
	require.NotNil(t, ref)
	assert.Equal(t, "magirouter-media-hk", ref.Bucket)
	assert.True(t, strings.HasPrefix(ref.ObjectKey, "magicanva/media/task-artifacts/"))
	assert.True(t, strings.HasSuffix(ref.ObjectKey, ".mp4"))
	assert.NotEmpty(t, ref.PublicURL)
	assert.NotContains(t, ref.PublicURL, "media-oss.magirouter.com")
	assert.Equal(t, int64(12), ref.Size)
	storedObject, err := model.GetReadyMediaRelayObject(ref.ObjectKey, time.Now())
	require.NoError(t, err)
	assert.Equal(t, owner.Id, storedObject.UserId)
	assert.Equal(t, model.MediaRelayObjectStatusReady, storedObject.Status)
	assert.Equal(t, int64(12), storedObject.SizeBytes)
	assert.Equal(t, ref.ExpiresAt, storedObject.ExpiresAt)

	task.PrivateData.StoredArtifacts = map[string]*model.StoredTaskArtifact{
		"video": {
			Backend:   ref.Backend,
			Bucket:    ref.Bucket,
			ObjectKey: ref.ObjectKey,
			PublicURL: ref.PublicURL,
			MimeType:  ref.MimeType,
			Size:      ref.Size,
			StoredAt:  time.Now().Unix(),
			ExpiresAt: ref.ExpiresAt,
		},
	}
	resolved, err := store.Resolve(task, "video")
	require.NoError(t, err)
	require.NotNil(t, resolved)
	assert.Equal(t, ref.PublicURL, resolved.PublicURL)

	gin.SetMode(gin.TestMode)
	rec := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(rec)
	c.Request = httptest.NewRequest(http.MethodGet, "/v1/videos/task_oss_persist_1/content", nil)
	c.Request.Header.Set("Range", "bytes=0-3")
	require.NoError(t, store.Serve(c, task, resolved))
	assert.Equal(t, http.StatusPartialContent, rec.Code)
	assert.Equal(t, "0123", rec.Body.String())
	assert.Equal(t, "video/mp4", rec.Header().Get("Content-Type"))
	head, _ := gin.CreateTestContext(httptest.NewRecorder())
	head.Request = httptest.NewRequest(http.MethodHead, "/v1/videos/task_oss_persist_1/content", nil)
	require.NoError(t, store.Serve(head, task, resolved))
	var usage model.MediaDailyTraffic
	require.NoError(t, database.Where("user_id = ?", owner.Id).First(&usage).Error)
	assert.Equal(t, int64(4), usage.DownloadBytes)
	assert.Equal(t, int64(12), usage.UsedBytes)

	task.PrivateData.StoredArtifacts["video"].PublicURL = "https://media-oss.magirouter.com/legacy"
	legacyRef, err := store.Resolve(task, "video")
	require.NoError(t, err)
	require.NotNil(t, legacyRef)
	assert.Empty(t, legacyRef.PublicURL)

	rawBytes, contentType, err := ReadStoredTaskArtifactBytes(t.Context(), resolved, 1024)
	require.NoError(t, err)
	assert.Equal(t, "video/mp4", contentType)
	assert.Equal(t, "0123456789ab", string(rawBytes))

	t.Run("a failed object write releases its reserved bytes", func(t *testing.T) {
		cancelled, cancel := context.WithCancel(t.Context())
		cancel()
		_, err := store.Persist(cancelled, task, types.TaskArtifact{Key: "other", Type: "video"}, strings.NewReader("other"))
		require.ErrorIs(t, err, context.Canceled)
		quota, err := model.GetUserMediaTrafficQuota(owner.Id, time.Now())
		require.NoError(t, err)
		assert.Equal(t, int64(12), quota.StorageUsedBytes)
		assert.Equal(t, int64(12), quota.UsedBytes)
	})

	t.Run("an upload reservation can block a generated artifact before PUT", func(t *testing.T) {
		pending := &model.MediaRelayObject{ObjectKey: "other-upload"}
		_, err := model.ReserveUserMediaDailyTraffic(owner.Id, operation_setting.DefaultMediaStorageLimitMB*operation_setting.BytesPerMiB-12, time.Now(), pending)
		require.NoError(t, err)
		_, err = store.Persist(t.Context(), task, types.TaskArtifact{Key: "another", Type: "video"}, strings.NewReader("another"))
		require.ErrorIs(t, err, model.ErrMediaStorageExceeded)
		mu.Lock()
		defer mu.Unlock()
		assert.Len(t, objects, 1)
	})
}
