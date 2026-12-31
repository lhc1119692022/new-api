package router

import (
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/i18n"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/pkg/jsplugin"
	"github.com/QuantumNous/new-api/plugins"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestGetOpenAIVideoRouteRendersJimengTask(t *testing.T) {
	gin.SetMode(gin.TestMode)

	previousDB := model.DB
	previousDatabaseType := common.MainDatabaseType()
	previousLogDatabaseType := common.LogDatabaseType()
	previousSQLitePath := common.SQLitePath
	previousMasterNode := common.IsMasterNode
	previousRedisEnabled := common.RedisEnabled
	common.SQLitePath = t.TempDir() + "/router-video.db"
	common.IsMasterNode = false
	common.RedisEnabled = false
	t.Setenv("SQL_DSN", "")
	require.NoError(t, model.InitDB())
	database := model.DB
	require.NoError(t, database.AutoMigrate(&model.User{}, &model.Token{}, &model.Channel{}, &model.Task{}, &model.MediaDailyTraffic{}))
	t.Cleanup(func() {
		sqlDB, closeErr := database.DB()
		require.NoError(t, closeErr)
		require.NoError(t, sqlDB.Close())
		model.DB = previousDB
		common.SetDatabaseTypes(previousDatabaseType, previousLogDatabaseType)
		common.SQLitePath = previousSQLitePath
		common.IsMasterNode = previousMasterNode
		common.RedisEnabled = previousRedisEnabled
	})

	require.NoError(t, database.Create(&model.User{
		Id:          91,
		Username:    "jimeng-fetch-user",
		Role:        common.RoleCommonUser,
		Status:      common.UserStatusEnabled,
		Quota:       100,
		Group:       "default",
		AuthVersion: 1,
	}).Error)
	require.NoError(t, database.Create(&model.Token{
		Id:             1,
		UserId:         91,
		Key:            "jimengfetch",
		Status:         common.TokenStatusEnabled,
		Name:           "jimeng fetch",
		ExpiredTime:    -1,
		UnlimitedQuota: true,
	}).Error)
	require.NoError(t, database.Create(&model.Channel{
		Id:     17,
		Type:   constant.ChannelTypeJimeng,
		Key:    "unused",
		Status: common.ChannelStatusEnabled,
		Name:   "jimeng fetch",
		Models: "jimeng_vgfm_t2v_l20",
		Group:  "default",
	}).Error)

	task := &model.Task{
		CreatedAt: 1710000000,
		UpdatedAt: 1710000060,
		TaskID:    "task_jimeng_public",
		Platform:  constant.TaskPlatform("jimeng"),
		UserId:    91,
		Group:     "default",
		ChannelId: 17,
		Status:    model.TaskStatusSuccess,
		Progress:  "100%",
		PrivateData: model.TaskPrivateData{
			ResultURL: "data:video/mp4;base64,ZGF0YQ==",
		},
	}
	task.SetData(map[string]any{
		"code": 10000,
		"data": map[string]any{
			"status":    "done",
			"task_id":   "jimeng-private-1",
			"video_url": "https://cdn.example/video.mp4",
		},
		"message": "success",
	})
	require.NoError(t, database.Create(task).Error)

	engine := gin.New()
	SetVideoRouter(engine)
	SetTaskPluginProtocolRouter(engine)
	request := httptest.NewRequest(http.MethodGet, "/v1/videos/task_jimeng_public", nil)
	request.Header.Set("Authorization", "Bearer sk-jimengfetch")
	recorder := httptest.NewRecorder()

	engine.ServeHTTP(recorder, request)

	require.Equal(t, http.StatusOK, recorder.Code, recorder.Body.String())
	var response struct {
		ID          string `json:"id"`
		Object      string `json:"object"`
		Status      string `json:"status"`
		Progress    int    `json:"progress"`
		CreatedAt   int64  `json:"created_at"`
		CompletedAt int64  `json:"completed_at"`
	}
	require.NoError(t, common.Unmarshal(recorder.Body.Bytes(), &response))
	assert.Equal(t, "task_jimeng_public", response.ID)
	assert.Equal(t, "video", response.Object)
	assert.Equal(t, "completed", response.Status)
	assert.Equal(t, 100, response.Progress)
	assert.Equal(t, int64(1710000000), response.CreatedAt)
	assert.Equal(t, int64(1710000060), response.CompletedAt)
	assert.NotContains(t, recorder.Body.String(), "cdn.example")
	assert.NotContains(t, recorder.Body.String(), "jimeng-private-1")

	for _, testCase := range []struct {
		name          string
		authorization string
		query         string
		wantStatus    int
	}{
		{name: "missing credential rejected", wantStatus: http.StatusUnauthorized},
		{name: "access rejected", query: "?access=not-a-video-credential", wantStatus: http.StatusUnauthorized},
		{name: "bearer accepted", authorization: "Bearer sk-jimengfetch", wantStatus: http.StatusOK},
	} {
		t.Run(testCase.name, func(t *testing.T) {
			request := httptest.NewRequest(
				http.MethodGet,
				"/v1/videos/task_jimeng_public/content"+testCase.query,
				nil,
			)
			if testCase.authorization != "" {
				request.Header.Set("Authorization", testCase.authorization)
			}
			recorder := httptest.NewRecorder()
			engine.ServeHTTP(recorder, request)
			assert.Equal(t, testCase.wantStatus, recorder.Code, recorder.Body.String())
			if testCase.wantStatus == http.StatusOK {
				assert.Equal(t, "data", recorder.Body.String())
			}
		})
	}
	var usage model.MediaDailyTraffic
	require.NoError(t, database.Where("user_id = ?", task.UserId).First(&usage).Error)
	assert.Equal(t, int64(4), usage.DownloadBytes)
}

func TestVideoTaskQueryAfterFinalReservation(t *testing.T) {
	setupRelayRouterTestDB(t)
	require.NoError(t, i18n.Init())
	require.NoError(t, model.DB.AutoMigrate(&model.Channel{}, &model.Task{}, &model.MediaDailyTraffic{}, &model.Log{}))
	owner := model.User{Username: "video-owner", Status: common.UserStatusEnabled, Group: "default"}
	require.NoError(t, model.DB.Create(&owner).Error)
	const name = "muse-video-2-720p"
	token := model.Token{UserId: owner.Id, Key: "videoquerytest", Status: common.TokenStatusEnabled, ExpiredTime: -1,
		RemainQuota: 50, ModelLimitsEnabled: true, ModelLimits: name}
	require.NoError(t, token.Insert())
	peer := model.Token{UserId: owner.Id, Key: "videopeer", Status: common.TokenStatusEnabled, ExpiredTime: -1, RemainQuota: 1}
	require.NoError(t, peer.Insert())
	task := model.Task{
		TaskID: "task_paid", Platform: "manxiaobai-video", UserId: owner.Id, Group: "default", Action: constant.TaskActionTextToVideo,
		Status: model.TaskStatusQueued, Quota: 50, Properties: model.Properties{OriginModelName: name, Input: "private-prompt"},
		PrivateData: model.TaskPrivateData{TokenId: token.Id, UpstreamTaskID: "private-upstream", Key: "private-channel"},
	}
	require.NoError(t, model.DB.Create(&task).Error)
	engine := gin.New()
	SetVideoRouter(engine)
	SetTaskPluginProtocolRouter(engine)
	SetTaskRouter(engine)
	const statusPath = "/v1/videos/task_paid"
	const legacyPath = "/v1/video/generations/task_paid"
	const contentPath = statusPath + "/content"
	request := func(key, method, path string) *httptest.ResponseRecorder {
		req := httptest.NewRequest(method, path, nil)
		req.Header.Set("Authorization", "Bearer sk-"+key)
		w := httptest.NewRecorder()
		engine.ServeHTTP(w, req)
		return w
	}
	reserved, err := model.TryReserveTokenQuota(token.Id, token.Key, task.Quota, false)
	require.NoError(t, err)
	require.True(t, reserved)
	t.Run("queued at zero balance", func(t *testing.T) {
		w := request(token.Key, http.MethodGet, statusPath)
		require.Equal(t, http.StatusOK, w.Code)
		assert.Contains(t, w.Body.String(), `"status":"queued"`)
		current, err := model.GetTokenById(token.Id)
		require.NoError(t, err)
		assert.Equal(t, common.TokenStatusEnabled, current.Status)
		assert.Zero(t, current.RemainQuota)
	})
	for _, path := range []string{"/v1/videos", "/v1/video/generations", statusPath + "/remix"} {
		assert.Equal(t, http.StatusUnauthorized, request(token.Key, http.MethodPost, path).Code, path)
	}
	assert.Equal(t, http.StatusUnauthorized, request(token.Key, http.MethodGet, "/v1/tasks/"+task.TaskID).Code)
	task.Status, task.Progress = model.TaskStatusSuccess, "100%"
	task.PrivateData.ResultURL = "data:video/mp4;base64,ZGF0YQ=="
	task.SetData(map[string]any{"id": "private-upstream", "url": "https://private-source.invalid/video.mp4"})
	require.NoError(t, model.DB.Save(&task).Error)
	for _, tc := range []struct{ method, path, want string }{
		{http.MethodGet, statusPath, `"status":"completed"`},
		{http.MethodGet, legacyPath, `"status":"SUCCESS"`},
		{http.MethodGet, contentPath, "data"},
		{http.MethodHead, contentPath, ""},
	} {
		t.Run(tc.method+tc.path, func(t *testing.T) {
			w := request(token.Key, tc.method, tc.path)
			require.Equal(t, http.StatusOK, w.Code)
			assert.Equal(t, "private, no-store", w.Header().Get("Cache-Control"))
			if tc.path == contentPath {
				assert.Equal(t, tc.want, w.Body.String())
				assert.Equal(t, "4", w.Header().Get("Content-Length"))
				if tc.method == http.MethodGet {
					var usage model.MediaDailyTraffic
					require.NoError(t, model.DB.Where("user_id = ?", task.UserId).First(&usage).Error)
					assert.Equal(t, int64(4), usage.DownloadBytes)
				}
			} else {
				assert.Contains(t, w.Body.String(), tc.want)
				assert.Contains(t, w.Body.String(), task.TaskID)
				assert.NotContains(t, w.Body.String(), "private-")
				assert.NotContains(t, w.Body.String(), "base64")
			}
		})
		t.Run("same user other key "+tc.method+tc.path, func(t *testing.T) {
			w := request(peer.Key, tc.method, tc.path)
			assert.Equal(t, http.StatusNotFound, w.Code)
			assert.NotContains(t, w.Body.String(), task.TaskID)
		})
	}
	current, err := model.GetTokenById(token.Id)
	require.NoError(t, err)
	assert.Equal(t, common.TokenStatusExhausted, current.Status)
	assert.Zero(t, current.RemainQuota)
	assert.Equal(t, task.Quota, current.UsedQuota)

	for _, tc := range []struct {
		name   string
		change func(*model.Task)
	}{
		{"other user", func(row *model.Task) { row.UserId++ }},
		{"unbound legacy task", func(row *model.Task) { row.PrivateData.TokenId = 0 }},
		{"discarded", func(row *model.Task) { row.PrivateData.ResultDiscarded = true }},
		{"missing scoped model", func(row *model.Task) { row.Properties.OriginModelName = "" }},
		{"image", func(row *model.Task) { row.Platform = constant.TaskPlatformOpenAIImage }},
		{"speech", func(row *model.Task) { row.Platform = constant.TaskPlatformOpenAISpeech }},
		{"music", func(row *model.Task) { row.Platform = constant.TaskPlatformSuno }},
		{"image plugin", func(row *model.Task) { row.Action = constant.TaskActionImageGeneration }},
		{"mixed plugin image route", func(row *model.Task) {
			row.Platform, row.Action = "alibaba", ""
			row.PrivateData.Execution = &model.TaskExecutionSnapshot{RequestPath: "/v1/images/generations"}
		}},
		{"ambiguous mixed plugin", func(row *model.Task) { row.Platform, row.Action = "alibaba", "" }},
	} {
		t.Run(tc.name, func(t *testing.T) {
			row := task
			tc.change(&row)
			require.NoError(t, model.DB.Save(&row).Error)
			for _, path := range []string{statusPath, legacyPath, contentPath} {
				w := request(token.Key, http.MethodGet, path)
				assert.Equal(t, http.StatusNotFound, w.Code, path)
				assert.NotContains(t, w.Body.String(), task.TaskID)
			}
		})
	}
	require.NoError(t, model.DB.Save(&task).Error)
	for _, tc := range []struct {
		name   string
		fields map[string]any
		status int
	}{
		{"disabled", map[string]any{"status": common.TokenStatusDisabled}, http.StatusUnauthorized},
		{"expired", map[string]any{"expired_time": 1}, http.StatusUnauthorized},
		{"ip restriction", map[string]any{"allow_ips": "198.51.100.0/24"}, http.StatusForbidden},
		{"removed group", map[string]any{"group": "removed-video-group"}, http.StatusForbidden},
		{"model revoked", map[string]any{"model_limits": "other-model"}, http.StatusNotFound},
	} {
		t.Run(tc.name, func(t *testing.T) {
			require.NoError(t, model.DB.Model(&token).Updates(tc.fields).Error)
			for _, path := range []string{statusPath, legacyPath, contentPath} {
				w := request(token.Key, http.MethodGet, path+"?model=other-model")
				assert.Equal(t, tc.status, w.Code, path)
				assert.NotContains(t, w.Body.String(), task.TaskID)
			}
			require.NoError(t, model.DB.Model(&token).Updates(map[string]any{
				"status": common.TokenStatusExhausted, "expired_time": -1, "allow_ips": "", "group": "", "model_limits": name,
			}).Error)
		})
	}
	require.NoError(t, model.DB.Model(&owner).Update("status", common.UserStatusDisabled).Error)
	assert.Equal(t, http.StatusForbidden, request(token.Key, http.MethodGet, contentPath).Code)
	require.NoError(t, model.DB.Delete(&token).Error)
	assert.Equal(t, http.StatusUnauthorized, request(token.Key, http.MethodGet, contentPath).Code)
}

func TestGenericVideoTaskQueryAfterFinalReservation(t *testing.T) {
	setupRelayRouterTestDB(t)
	require.NoError(t, i18n.Init())
	require.NoError(t, model.DB.AutoMigrate(&model.Channel{}, &model.Task{}, &model.MediaDailyTraffic{}, &model.Log{}))
	user := model.User{Username: "generic-video", Status: common.UserStatusEnabled, Group: "default"}
	require.NoError(t, model.DB.Create(&user).Error)
	token := model.Token{UserId: user.Id, Key: "genericvideo", Status: common.TokenStatusExhausted, ExpiredTime: -1}
	require.NoError(t, token.Insert())
	engine := gin.New()
	SetVideoRouter(engine)
	SetTaskPluginProtocolRouter(engine)
	for _, tc := range []struct {
		plugin, name, action string
		want                 int
	}{
		{"holo-omni", "gemini-omni-1.2-edit", "video_edit", http.StatusOK},
		{"relay-808", "video-upscale", "video_tool", http.StatusOK},
		{"alibaba", "qwen-image", "video_edit", http.StatusNotFound},
		{"holo-omni", "unlisted", "video_edit", http.StatusNotFound},
	} {
		t.Run(tc.name, func(t *testing.T) {
			task := model.Task{
				TaskID: "task_" + tc.name, Platform: constant.TaskPlatform(tc.plugin), UserId: user.Id,
				Group: "default", Status: model.TaskStatusSuccess, Progress: "100%", Action: tc.action,
				Properties: model.Properties{OriginModelName: tc.name},
				PrivateData: model.TaskPrivateData{TokenId: token.Id, ResultURL: "data:video/mp4;base64,ZGF0YQ==",
					Execution: &model.TaskExecutionSnapshot{RequestPath: "/v1/tasks/" + tc.plugin, TaskPlugin: &model.TaskPluginSnapshot{Key: tc.plugin, APIVersion: 1}}},
			}
			require.NoError(t, model.DB.Create(&task).Error)
			for path, want := range map[string]string{
				"/v1/videos/" + task.TaskID:              `"status":"completed"`,
				"/v1/video/generations/" + task.TaskID:   `"status":"SUCCESS"`,
				"/v1/videos/" + task.TaskID + "/content": "data",
			} {
				request := httptest.NewRequest(http.MethodGet, path, nil)
				request.Header.Set("Authorization", "Bearer sk-"+token.Key)
				w := httptest.NewRecorder()
				engine.ServeHTTP(w, request)
				require.Equal(t, tc.want, w.Code, "%s: %s", path, w.Body.String())
				if tc.want == http.StatusOK {
					assert.Contains(t, w.Body.String(), want, path)
				}
			}
		})
	}
}

func TestGetOpenAIVideoRouteHandsNativeXAITaskToPluginQuery(t *testing.T) {
	setupRelayRouterTestDB(t)
	require.NoError(t, model.DB.AutoMigrate(&model.Channel{}, &model.Task{}))
	require.NoError(t, model.DB.Create(&model.User{Id: 92, Username: "xai-fetch-user", Status: common.UserStatusEnabled, Group: "default", Quota: 100}).Error)
	require.NoError(t, model.DB.Create(&model.Token{UserId: 92, Key: "xaifetch", Status: common.TokenStatusEnabled, ExpiredTime: -1, UnlimitedQuota: true}).Error)
	for taskID, requestPath := range map[string]string{"task_xai_native": "/v1/videos/generations", "task_xai_pinned": "/xai/v1/videos/generations", "task_xai_openai": "/v1/videos"} {
		task := &model.Task{
			CreatedAt:  1710000000,
			UpdatedAt:  1710000060,
			TaskID:     taskID,
			Platform:   constant.TaskPlatform("xai"),
			UserId:     92,
			Group:      "default",
			Status:     model.TaskStatusSuccess,
			Progress:   "100%",
			Properties: model.Properties{OriginModelName: "grok-imagine-video"},
			PrivateData: model.TaskPrivateData{
				UpstreamTaskID: "xai-private-1",
				Execution: &model.TaskExecutionSnapshot{
					RequestPath: requestPath,
					TaskPlugin:  &model.TaskPluginSnapshot{Key: "xai"},
				},
			},
		}
		task.SetData(map[string]any{
			"request_id": "xai-private-1",
			"status":     "done",
			"model":      "grok-imagine-video",
			"video":      map[string]any{"url": "https://cdn.example/xai.mp4", "duration": 8},
		})
		require.NoError(t, model.DB.Create(task).Error)
	}

	engine := gin.New()
	SetVideoRouter(engine)
	SetTaskPluginProtocolRouter(engine)
	source, err := plugins.Source("xai")
	require.NoError(t, err)
	registry := jsplugin.NewRegistry()
	_, err = registry.RegisterFactory(source, jsplugin.Options{Key: "xai"})
	require.NoError(t, err)
	require.NoError(t, registry.SetGenerationPreparer(newPluginGenerationBuilder(engine.Routes(), nil, productionPluginRouteHandlers).prepare))
	require.Empty(t, registry.RoutingErrors())
	previousRegistry := defaultPluginDispatcher.registry
	defaultPluginDispatcher.registry = registry
	t.Cleanup(func() { defaultPluginDispatcher.registry = previousRegistry })

	for _, testCase := range []struct {
		taskID     string
		wantStatus string
		wantObject any
	}{
		// Submitted on the xAI route: xAI's own query response.
		{taskID: "task_xai_native", wantStatus: "done"},
		// The same under /xai.
		{taskID: "task_xai_pinned", wantStatus: "done"},
		// Submitted through POST /v1/videos: the OpenAI video object.
		{taskID: "task_xai_openai", wantStatus: "completed", wantObject: "video"},
	} {
		t.Run(testCase.taskID, func(t *testing.T) {
			request := httptest.NewRequest(http.MethodGet, "/v1/videos/"+testCase.taskID, nil)
			request.Header.Set("Authorization", "Bearer sk-xaifetch")
			recorder := httptest.NewRecorder()
			engine.ServeHTTP(recorder, request)

			require.Equal(t, http.StatusOK, recorder.Code, recorder.Body.String())
			var response map[string]any
			require.NoError(t, common.Unmarshal(recorder.Body.Bytes(), &response))
			assert.Equal(t, testCase.wantStatus, response["status"])
			assert.Equal(t, testCase.wantObject, response["object"])
			assert.NotContains(t, recorder.Body.String(), "xai-private-1")
		})
	}

	t.Run("native handoff requires the original scoped key", func(t *testing.T) {
		owner := model.Token{UserId: 92, Key: "nativeowner", Status: common.TokenStatusExhausted, ExpiredTime: -1,
			ModelLimitsEnabled: true, ModelLimits: "grok-imagine-video"}
		require.NoError(t, owner.Insert())
		task, found, err := model.GetByTaskId(92, "task_xai_native")
		require.NoError(t, err)
		require.True(t, found)
		task.PrivateData.TokenId = owner.Id
		require.NoError(t, model.DB.Save(task).Error)
		req := func(key string) *httptest.ResponseRecorder {
			request := httptest.NewRequest(http.MethodGet, "/v1/videos/"+task.TaskID, nil)
			request.Header.Set("Authorization", "Bearer sk-"+key)
			w := httptest.NewRecorder()
			engine.ServeHTTP(w, request)
			return w
		}
		assert.Equal(t, http.StatusNotFound, req("xaifetch").Code)
		w := req(owner.Key)
		assert.Equal(t, http.StatusOK, w.Code)
		assert.Contains(t, w.Body.String(), `"status":"done"`)
		assert.NotContains(t, w.Body.String(), "xai-private-1")
		// The query exception must not propagate to direct native paths.
		direct := gin.New()
		direct.NoRoute(defaultPluginDispatcher.dispatch)
		request := httptest.NewRequest(http.MethodGet, "/xai/v1/videos/"+task.TaskID, nil)
		request.Header.Set("Authorization", "Bearer sk-"+owner.Key)
		native := httptest.NewRecorder()
		direct.ServeHTTP(native, request)
		assert.Equal(t, http.StatusUnauthorized, native.Code)
		require.NoError(t, model.DB.Model(&owner).Update("model_limits", "other-model").Error)
		assert.Equal(t, http.StatusNotFound, req(owner.Key).Code)
	})
}
