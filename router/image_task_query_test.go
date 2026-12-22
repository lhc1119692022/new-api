package router

import (
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/i18n"
	"github.com/QuantumNous/new-api/middleware"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/service"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func setupImageTaskQuery(t *testing.T) (*gin.Engine, *model.Token, *model.Task) {
	t.Helper()
	setupRelayRouterTestDB(t)
	require.NoError(t, i18n.Init())
	require.NoError(t, model.DB.AutoMigrate(&model.Task{}, &model.Log{}))
	oldSecret, oldErrorLog := common.CryptoSecret, constant.ErrorLogEnabled
	common.CryptoSecret, constant.ErrorLogEnabled = "image-query-test-only", true
	t.Cleanup(func() {
		common.CryptoSecret, constant.ErrorLogEnabled = oldSecret, oldErrorLog
	})

	user := model.User{Username: "query-owner", Status: common.UserStatusEnabled, Group: "default"}
	require.NoError(t, model.DB.Create(&user).Error)
	token := &model.Token{
		UserId: user.Id, Key: "imagequerytest", Status: common.TokenStatusEnabled, ExpiredTime: -1,
		RemainQuota: 50, ModelLimitsEnabled: true, ModelLimits: "gpt-image-2",
	}
	require.NoError(t, token.Insert())
	task := &model.Task{
		TaskID: "img_paid", Platform: constant.TaskPlatformOpenAIImage, UserId: user.Id, Group: "default",
		Status: model.TaskStatusQueued, ChannelId: 155, Quota: 50,
		Properties: model.Properties{OriginModelName: "gpt-image-2", Input: "private-prompt"},
		PrivateData: model.TaskPrivateData{
			TokenId: token.Id, Key: "private-channel-key", UpstreamTaskID: "private-upstream-id",
			Execution: &model.TaskExecutionSnapshot{RequestID: "submission-123", RequestPath: "/private-path"},
		},
	}
	require.NoError(t, task.Insert())
	engine := gin.New()
	engine.Use(middleware.RequestId())
	SetTaskRouter(engine)
	SetTaskPluginProtocolRouter(engine)
	return engine, token, task
}

func imageTaskRequest(engine *gin.Engine, key, method, path string) *httptest.ResponseRecorder {
	req := httptest.NewRequest(method, path, nil)
	if key != "" {
		req.Header.Set("Authorization", "Bearer sk-"+key)
	}
	rec := httptest.NewRecorder()
	engine.ServeHTTP(rec, req)
	return rec
}

func TestImageTaskQueryAfterFinalReservation(t *testing.T) {
	engine, token, task := setupImageTaskQuery(t)
	reserved, err := model.TryReserveTokenQuota(token.Id, token.Key, task.Quota, false)
	require.NoError(t, err)
	require.True(t, reserved)
	path := "/v1/images/tasks/" + task.TaskID
	queued := imageTaskRequest(engine, token.Key, http.MethodGet, path)
	require.Equal(t, http.StatusOK, queued.Code)
	assert.Contains(t, queued.Body.String(), `"status":"queued"`)
	current, err := model.GetTokenById(token.Id)
	require.NoError(t, err)
	assert.Equal(t, common.TokenStatusEnabled, current.Status)
	assert.Zero(t, current.RemainQuota)
	assert.Equal(t, task.Quota, current.UsedQuota)

	// A subsequent ordinary request can mark the token exhausted. Neither
	// state may prevent retrieval, or allow another chargeable operation.
	assert.Equal(t, http.StatusUnauthorized, imageTaskRequest(engine, token.Key, http.MethodPost, "/v1/images/generations").Code)
	assert.Equal(t, http.StatusUnauthorized, imageTaskRequest(engine, token.Key, http.MethodGet, "/v1/tasks/"+task.TaskID).Code)
	var before int64
	require.NoError(t, model.LOG_DB.Model(&model.Log{}).Count(&before).Error)
	task.Status = model.TaskStatusSuccess
	task.SetData(service.OpenAIImageTaskResult{Created: 123, Images: []service.OpenAIImageArtifact{{Key: "image-1", URL: "https://example.invalid/private-source"}}})
	require.NoError(t, model.DB.Save(task).Error)
	for range 2 {
		result := imageTaskRequest(engine, token.Key, http.MethodGet, path)
		require.Equal(t, http.StatusOK, result.Code)
		assert.Equal(t, "private, no-store", result.Header().Get("Cache-Control"))
		assert.Contains(t, result.Body.String(), `"status":"completed"`)
		assert.Contains(t, result.Body.String(), "/v1/tasks/img_paid/artifacts/image-1/content?access=")
		assert.NotContains(t, result.Body.String(), "private-")
	}
	current, err = model.GetTokenById(token.Id)
	require.NoError(t, err)
	assert.Equal(t, common.TokenStatusExhausted, current.Status)
	assert.Zero(t, current.RemainQuota)
	assert.Equal(t, task.Quota, current.UsedQuota)
	var after int64
	require.NoError(t, model.LOG_DB.Model(&model.Log{}).Count(&after).Error)
	assert.Equal(t, before, after)
}

func TestImageTaskQueryAccessBoundaries(t *testing.T) {
	engine, token, task := setupImageTaskQuery(t)
	path := "/v1/images/tasks/" + task.TaskID
	for _, tc := range []struct {
		name   string
		key    string
		path   string
		status int
	}{
		{"missing key", "", path, http.StatusUnauthorized},
		{"unknown key", "unknown", path, http.StatusUnauthorized},
		{"unknown task", token.Key, "/v1/images/tasks/arbitrary-input", http.StatusNotFound},
		{"channel selection forbidden", token.Key + "-4", path, http.StatusForbidden},
	} {
		t.Run(tc.name, func(t *testing.T) {
			rec := imageTaskRequest(engine, tc.key, http.MethodGet, tc.path)
			assert.Equal(t, tc.status, rec.Code)
			assert.NotContains(t, rec.Body.String(), task.TaskID)
		})
	}
	for _, tc := range []struct {
		name   string
		fields map[string]any
		status int
	}{
		{"disabled", map[string]any{"status": common.TokenStatusDisabled}, http.StatusUnauthorized},
		{"expired status", map[string]any{"status": common.TokenStatusExpired}, http.StatusUnauthorized},
		{"exhausted and expired", map[string]any{"status": common.TokenStatusExhausted, "expired_time": 1}, http.StatusUnauthorized},
		{"invalid status", map[string]any{"status": 99}, http.StatusUnauthorized},
		{"ip denied", map[string]any{"allow_ips": "198.51.100.0/24"}, http.StatusForbidden},
		{"group removed", map[string]any{"group": "deleted-image-query-group"}, http.StatusForbidden},
		{"model revoked", map[string]any{"model_limits": "other-model"}, http.StatusNotFound},
	} {
		t.Run(tc.name, func(t *testing.T) {
			require.NoError(t, model.DB.Model(token).Updates(tc.fields).Error)
			rec := imageTaskRequest(engine, token.Key, http.MethodGet, path+"?model=other-model")
			assert.Equal(t, tc.status, rec.Code)
			assert.NotContains(t, rec.Body.String(), task.TaskID)
			require.NoError(t, model.DB.Model(token).Updates(map[string]any{
				"status": common.TokenStatusEnabled, "expired_time": -1, "allow_ips": "", "group": "", "model_limits": "gpt-image-2",
			}).Error)
		})
	}
	for _, tc := range []struct {
		name   string
		mutate func(*model.Task)
	}{
		{"different token of same user", func(row *model.Task) { row.PrivateData.TokenId++ }},
		{"missing token binding", func(row *model.Task) { row.PrivateData.TokenId = 0 }},
		{"different user", func(row *model.Task) { row.UserId++ }},
		{"wrong platform", func(row *model.Task) { row.Platform = "document" }},
		{"discarded result", func(row *model.Task) { row.PrivateData.ResultDiscarded = true }},
		{"missing original model", func(row *model.Task) { row.Properties.OriginModelName = "" }},
	} {
		t.Run(tc.name, func(t *testing.T) {
			row := *task
			tc.mutate(&row)
			require.NoError(t, model.DB.Save(&row).Error)
			rec := imageTaskRequest(engine, token.Key, http.MethodGet, path)
			assert.Equal(t, http.StatusNotFound, rec.Code)
			assert.NotContains(t, rec.Body.String(), task.TaskID)
		})
	}
	require.NoError(t, model.DB.Save(task).Error)
	require.NoError(t, model.DB.Model(&model.User{}).Where("id = ?", token.UserId).Update("status", common.UserStatusDisabled).Error)
	assert.Equal(t, http.StatusForbidden, imageTaskRequest(engine, token.Key, http.MethodGet, path).Code)
	require.NoError(t, model.DB.Delete(&model.User{}, token.UserId).Error)
	assert.Equal(t, http.StatusUnauthorized, imageTaskRequest(engine, token.Key, http.MethodGet, path).Code)
	var count int64
	require.NoError(t, model.LOG_DB.Model(&model.Log{}).Count(&count).Error)
	assert.Zero(t, count, "unverified lookups must not create usage rows")
}

func TestImageTaskQueryErrorAudit(t *testing.T) {
	engine, token, task := setupImageTaskQuery(t)
	task.Status = model.TaskStatusSuccess
	task.SetData(map[string]string{"unexpected": "private-payload"})
	require.NoError(t, model.DB.Save(task).Error)
	rec := imageTaskRequest(engine, token.Key, http.MethodGet, "/v1/images/tasks/"+task.TaskID+"?access=private-secret")
	require.Equal(t, http.StatusInternalServerError, rec.Code)
	var logs []model.Log
	require.NoError(t, model.LOG_DB.Find(&logs).Error)
	require.Len(t, logs, 1)
	entry := logs[0]
	assert.Equal(t, model.LogTypeError, entry.Type)
	assert.Zero(t, entry.Quota)
	assert.Equal(t, token.Id, entry.TokenId)
	assert.Equal(t, token.UserId, entry.UserId)
	assert.NotEmpty(t, entry.RequestId)
	assert.Equal(t, rec.Header().Get(common.RequestIdKey), entry.RequestId)
	assert.Empty(t, entry.UpstreamRequestId)
	assert.NotContains(t, entry.Content+entry.Other, token.Key)
	assert.NotContains(t, entry.Content+entry.Other, "private-")
	var other map[string]any
	require.NoError(t, common.UnmarshalJsonStr(entry.Other, &other))
	assert.Equal(t, "image_task_query_failed", other["error_code"])
	assert.EqualValues(t, http.StatusInternalServerError, other["status_code"])
	assert.Equal(t, task.TaskID, other["task_id"])
	assert.Equal(t, "completed", other["task_status"])
	assert.Equal(t, "submission-123", other["submit_request_id"])
	admin, ok := other["admin_info"].(map[string]any)
	require.True(t, ok)
	assert.EqualValues(t, task.ChannelId, admin["task_channel_id"])
	assert.EqualValues(t, task.Quota, admin["task_quota"])
	visible, err := model.GetLogByTokenId(token.Id)
	require.NoError(t, err)
	require.Len(t, visible, 1)
	assert.NotContains(t, visible[0].Other, "task_channel_id")
	assert.NotContains(t, visible[0].Other, "task_quota")

	constant.ErrorLogEnabled = false
	retry := imageTaskRequest(engine, token.Key, http.MethodGet, "/v1/images/tasks/"+task.TaskID)
	assert.Equal(t, http.StatusInternalServerError, retry.Code)
	var count int64
	require.NoError(t, model.LOG_DB.Model(&model.Log{}).Count(&count).Error)
	assert.EqualValues(t, 1, count, "the error-log setting must not be bypassed")
}
