package router

import (
	"bytes"
	"fmt"
	"io"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/i18n"
	"github.com/QuantumNous/new-api/middleware"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/pkg/jsplugin"
	"github.com/QuantumNous/new-api/plugins"
	"github.com/QuantumNous/new-api/service"
	"github.com/QuantumNous/new-api/setting"
	"github.com/QuantumNous/new-api/setting/ratio_setting"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestGenerationRoutesSharePlatformConcurrency(t *testing.T) {
	setupRelayRouterTestDB(t)
	require.NoError(t, i18n.Init())
	enabled, wait := setting.IsUserConcurrencyLimitEnabled(), setting.GetUserConcurrencyLimitWaitTimeoutSeconds()
	t.Cleanup(func() {
		setting.SetUserConcurrencyLimitEnabled(enabled)
		setting.SetUserConcurrencyLimitWaitTimeoutSeconds(wait)
	})
	setting.SetUserConcurrencyLimitEnabled(true)
	setting.SetUserConcurrencyLimitWaitTimeoutSeconds(0)
	owner := model.User{Username: "generation-limit", Group: "default", MaxConcurrency: 1, Status: common.UserStatusEnabled, Quota: 10000}
	require.NoError(t, model.DB.Create(&owner).Error)
	key := model.Token{UserId: owner.Id, Key: "queuefixture", UnlimitedQuota: true, Status: common.TokenStatusEnabled, ExpiredTime: -1}
	require.NoError(t, key.Insert())
	engine := gin.New()
	SetTaskPluginProtocolRouter(engine)
	SetTaskRouter(engine)
	SetVideoRouter(engine)
	SetRelayRouter(engine)
	// A real authorized request holds the only slot while each other creation
	// path is exercised. None should reach a supplier or need a model binding.
	engine.POST("/held", middleware.TokenAuth(), middleware.UserConcurrencyLimit(), func(c *gin.Context) {
		for _, path := range []string{"/v1/images/generations", "/v1/chat/completions", "/v1/audio/speech", "/v1/videos", "/v1/video/generations", "/v1/videos/fixture/remix", "/v1/tasks/fixture", "/mj/submit/imagine"} {
			w := httptest.NewRecorder()
			req := httptest.NewRequest(http.MethodPost, path, strings.NewReader(`{"model":"unbound-fixture"}`))
			req.Header.Set("Authorization", c.GetHeader("Authorization"))
			req.Header.Set("Content-Type", "application/json")
			engine.ServeHTTP(w, req)
			assert.Equal(t, http.StatusTooManyRequests, w.Code, path)
		}
		c.Status(http.StatusNoContent)
	})
	req := httptest.NewRequest(http.MethodPost, "/held", nil)
	req.Header.Set("Authorization", "Bearer sk-"+key.Key)
	w := httptest.NewRecorder()
	engine.ServeHTTP(w, req)
	require.Equal(t, http.StatusNoContent, w.Code)
}

func TestAdaDedicatedChatRoute(t *testing.T) {
	setupRelayRouterTestDB(t)
	require.NoError(t, i18n.Init())
	service.InitHttpClient()
	previousCache, previousRatios := common.MemoryCacheEnabled, ratio_setting.ModelRatio2JSONString()
	common.MemoryCacheEnabled = false
	t.Cleanup(func() {
		common.MemoryCacheEnabled = previousCache
		require.NoError(t, ratio_setting.UpdateModelRatioByJSONString(previousRatios))
	})
	// The public name is priced locally; only the upstream request uses GPT-Ada.
	require.NoError(t, ratio_setting.UpdateModelRatioByJSONString(`{"gpt-ada":1}`))
	require.NoError(t, model.DB.AutoMigrate(&model.Channel{}, &model.Log{}, &model.UserSubscription{}))
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		assert.Equal(t, http.MethodPost, r.Method)
		var body struct {
			Model       string  `json:"model"`
			Temperature float64 `json:"temperature"`
			Input       string  `json:"input"`
		}
		assert.NoError(t, common.DecodeJson(r.Body, &body))
		assert.Equal(t, "GPT-Ada", body.Model)
		w.Header().Set("Content-Type", "application/json")
		if r.URL.Path == "/v1/responses" {
			assert.Equal(t, "test", body.Input)
			_, _ = io.WriteString(w, `{"id":"resp-example","object":"response","status":"completed","model":"GPT-Ada","output":[{"type":"message","role":"assistant","content":[{"type":"output_text","text":"responses-ok"}]}],"usage":{"input_tokens":10,"output_tokens":2,"total_tokens":12}}`)
			return
		}
		assert.Equal(t, "/v1/chat/completions", r.URL.Path)
		assert.Equal(t, 0.7, body.Temperature)
		_, _ = io.WriteString(w, `{"id":"chatcmpl-example","object":"chat.completion","model":"GPT-Ada","choices":[{"index":0,"message":{"role":"assistant","content":"ada-ok"},"finish_reason":"stop"}],"usage":{"prompt_tokens":10,"completion_tokens":2,"total_tokens":12}}`)
	}))
	defer upstream.Close()
	ch := model.Channel{Id: 55, Type: constant.ChannelTypeOpenAI, Name: "ada", Key: "local", BaseURL: &upstream.URL, Models: "gpt-ada", Group: "default", Status: common.ChannelStatusEnabled, ModelMapping: common.GetPointer(`{"gpt-ada":"GPT-Ada"}`)}
	require.NoError(t, model.DB.Create(&ch).Error)
	require.NoError(t, ch.AddAbilities(model.DB))
	controls, err := model.GetPlaygroundChatControls([]string{ch.Group})
	require.NoError(t, err)
	assert.Equal(t, model.PlaygroundChatControls{Fields: []string{"max_tokens", "frequency_penalty", "presence_penalty"}, Sampling: "always"}, controls[ch.Models])
	user := model.User{Username: "ada", Group: ch.Group, Quota: 10000000, Status: common.UserStatusEnabled, AffCode: "ada"}
	require.NoError(t, model.DB.Create(&user).Error)
	require.NoError(t, model.DB.Create(&model.Token{Id: 101, Key: "ada", UserId: user.Id, ExpiredTime: -1, UnlimitedQuota: true, Status: common.TokenStatusEnabled}).Error)
	engine := gin.New()
	SetRelayRouter(engine)
	SetTaskPluginProtocolRouter(engine)
	req := httptest.NewRequest(http.MethodPost, "/v1/chat/completions", strings.NewReader(`{"model":"gpt-ada","messages":[{"role":"user","content":"test"}],"temperature":0.7}`))
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Authorization", "Bearer sk-ada")
	rec := httptest.NewRecorder()
	engine.ServeHTTP(rec, req)
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	assert.Contains(t, rec.Body.String(), "ada-ok")
	req = httptest.NewRequest(http.MethodPost, "/v1/responses", strings.NewReader(`{"model":"gpt-ada","input":"test"}`))
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Authorization", "Bearer sk-ada")
	rec = httptest.NewRecorder()
	engine.ServeHTTP(rec, req)
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	assert.Contains(t, rec.Body.String(), "responses-ok")
}

func TestFilesAndResponsesUseUploadingAccount(t *testing.T) {
	setupRelayRouterTestDB(t)
	require.NoError(t, i18n.Init())
	service.InitHttpClient()
	previousCache := common.MemoryCacheEnabled
	previousRatios := ratio_setting.ModelRatio2JSONString()
	common.MemoryCacheEnabled = false
	t.Cleanup(func() {
		common.MemoryCacheEnabled = previousCache
		require.NoError(t, ratio_setting.UpdateModelRatioByJSONString(previousRatios))
	})
	require.NoError(t, ratio_setting.UpdateModelRatioByJSONString(`{"gpt-6.3-astra":1}`))
	require.NoError(t, model.DB.AutoMigrate(&model.Channel{}, &model.RelayFile{}, &model.Log{}, &model.UserSubscription{}))
	const metadata = `{"id":"file-clip","object":"file","filename":"video.mp4","purpose":"user_data","bytes":4,"created_at":1731000000}`
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		assert.Equal(t, "Bearer account", r.Header.Get("Authorization"))
		assert.Empty(t, r.URL.RawQuery)
		w.Header().Set("Content-Type", "application/json")
		switch r.Method + " " + r.URL.Path {
		case "POST /v1/files":
			assert.Equal(t, "user_data", r.FormValue("purpose"))
			f, _, err := r.FormFile("file")
			if !assert.NoError(t, err) {
				return
			}
			defer f.Close()
			video, err := io.ReadAll(f)
			assert.NoError(t, err)
			assert.Equal(t, []byte{1, 0, 2, 3}, video)
			_, _ = io.WriteString(w, metadata)
		case "GET /v1/files/file-clip":
			_, _ = io.WriteString(w, metadata)
		case "GET /v1/files/file-clip/content":
			w.Header().Set("Content-Type", "video/mp4")
			_, _ = w.Write([]byte{1, 0, 2, 3})
		case "POST /v1/responses":
			var body struct {
				Model string `json:"model"`
				Input []struct {
					Content []map[string]string `json:"content"`
				} `json:"input"`
				Tools []map[string]string `json:"tools"`
			}
			assert.NoError(t, common.DecodeJson(r.Body, &body))
			assert.Equal(t, "gpt-6.3-astra", body.Model)
			if assert.Len(t, body.Input, 1) && assert.Len(t, body.Input[0].Content, 2) {
				assert.Equal(t, "file-clip", body.Input[0].Content[0]["file_id"])
				assert.Equal(t, "input_video_reference", body.Input[0].Content[0]["type"])
				assert.Equal(t, "server", body.Input[0].Content[0]["execution"])
			}
			assert.Equal(t, []map[string]string{{"type": "video_read", "execution": "server"}}, body.Tools)
			_, _ = io.WriteString(w, `{
				"id":"resp-1","model":"gpt-6.3-astra","object":"response","status":"completed",
				"output":[
					{"type":"video_read_call","execution":"server","call_id":"call-1","status":"completed","start_seconds":0,"end_seconds":1},
					{"type":"video_read_call_output","call_id":"call-1","output":{"frames":[{"timestamp_seconds":0.25}]}},
					{"type":"message","role":"assistant","content":[{"type":"output_text","text":"clip received"}]}
				],
				"usage":{"input_tokens":120,"output_tokens":5,"total_tokens":125}
			}`)
		case "DELETE /v1/files/file-clip":
			_, _ = io.WriteString(w, `{"id":"file-clip","object":"file","deleted":true}`)
		default:
			t.Errorf("unexpected upstream route %s", r.URL.Path)
			w.WriteHeader(404)
		}
	}))
	defer upstream.Close()
	for i, key := range []string{"owner", "other"} {
		user := model.User{Username: key, Group: "default", Quota: 10000000, Status: common.UserStatusEnabled, AffCode: key}
		require.NoError(t, model.DB.Create(&user).Error)
		require.NoError(t, model.DB.Create(&model.Token{Id: 101 + i, Key: key, UserId: user.Id, ExpiredTime: -1, UnlimitedQuota: true, Status: common.TokenStatusEnabled}).Error)
	}
	ch := model.Channel{Id: 55, Type: constant.ChannelTypeOpenAI, Name: "videos", Key: "account", BaseURL: &upstream.URL, Models: "gpt-6.3-astra", Group: "default", Status: common.ChannelStatusEnabled}
	require.NoError(t, model.DB.Create(&ch).Error)
	require.NoError(t, ch.AddAbilities(model.DB))
	engine := gin.New()
	SetRelayRouter(engine)
	SetTaskPluginProtocolRouter(engine)
	request := func(key, method, path, contentType string, body io.Reader) *httptest.ResponseRecorder {
		req := httptest.NewRequest(method, path, body)
		req.Header.Set("Content-Type", contentType)
		req.Header.Set("Authorization", "Bearer sk-"+key)
		rec := httptest.NewRecorder()
		engine.ServeHTTP(rec, req)
		return rec
	}
	var buf bytes.Buffer
	writer := multipart.NewWriter(&buf)
	require.NoError(t, writer.WriteField("purpose", "user_data"))
	part, err := writer.CreateFormFile("file", "video.mp4")
	require.NoError(t, err)
	_, err = part.Write([]byte{1, 0, 2, 3})
	require.NoError(t, err)
	require.NoError(t, writer.Close())
	const videoUpload = "/v1/files?tool=video_read"
	invalid := request("owner", "POST", videoUpload+"&model=gpt-6.2-astra", writer.FormDataContentType(), bytes.NewReader(buf.Bytes()))
	assert.Equal(t, http.StatusBadRequest, invalid.Code)
	unverified := request("owner", "POST", videoUpload, writer.FormDataContentType(), bytes.NewReader(buf.Bytes()))
	require.Equal(t, http.StatusServiceUnavailable, unverified.Code, unverified.Body.String())
	rec := request("owner", "POST", "/v1/files", writer.FormDataContentType(), bytes.NewReader(buf.Bytes()))
	require.Equal(t, 200, rec.Code, rec.Body.String())
	assert.JSONEq(t, metadata, rec.Body.String())
	const uri = "/v1/files/file-clip"
	const payload = `{"model":"gpt-6.3-astra","tools":[{"type":"video_read","execution":"server"}],"input":[{"role":"user","content":[{"type":"input_video_reference","execution":"server","file_id":"file-clip"},{"type":"input_text","text":"Describe the clip"}]}]}`
	assert.NotContains(t, request("other", "GET", "/v1/files", "", nil).Body.String(), "file-clip")
	assert.Contains(t, request("owner", "GET", "/v1/files?purpose=user_data", "", nil).Body.String(), "file-clip")
	assert.Equal(t, 404, request("other", "GET", uri+"/content", "", nil).Code)
	assert.Equal(t, 404, request("other", "DELETE", uri, "", nil).Code)
	assert.Equal(t, 404, request("other", "POST", "/v1/responses", "application/json", strings.NewReader(payload)).Code)
	var clip model.RelayFile
	require.NoError(t, model.DB.Where("file_id = ?", "file-clip").Take(&clip).Error)
	require.NoError(t, model.DB.Create(&model.Token{Id: 103, Key: "second", UserId: clip.UserID, ExpiredTime: -1, UnlimitedQuota: true, Status: common.TokenStatusEnabled}).Error)
	assert.Equal(t, 404, request("second", "GET", uri, "", nil).Code)
	createFile := func(id string, created, expires int64, channel int) {
		t.Helper()
		f := clip
		f.ID, f.FileID, f.CreatedAt, f.ExpiresAt, f.ChannelID = 0, id, created, expires, channel
		f.Metadata = strings.ReplaceAll(metadata, "file-clip", id)
		require.NoError(t, model.DB.Create(&f).Error)
	}
	createFile("file-expired", 100, 101, clip.ChannelID)
	createFile("file-older", 110, 0, clip.ChannelID)
	createFile("file-peer", 120, 0, 56)
	assert.Equal(t, 404, request("owner", "GET", "/v1/files/file-expired", "", nil).Code)
	page := request("owner", "GET", "/v1/files?order=asc&after=file-older&limit=1", "", nil)
	require.Equal(t, 200, page.Code, page.Body.String())
	assert.Contains(t, page.Body.String(), `"first_id":"file-peer"`)
	assert.Contains(t, page.Body.String(), `"has_more":true`)
	assert.NotContains(t, page.Body.String(), "file-clip")
	for _, input := range []struct {
		fields string
		status int
	}{
		{`"tools":[{"type":"code_interpreter","container":{"type":"auto","file_ids":["file-clip","file-expired"]}}]`, 404},
		{`"prompt":{"variables":{"clip":{"type":"input_file","file_id":"file-expired"}}}`, 404},
		{`"input":[{"content":[{"file\u005fid":"file-expired","file_id":"file-clip"}]}]`, 404},
		{`"input":[{"content":[{"file_id":"file-clip"},{"file_id":"file-peer"}]}]`, 400},
	} {
		body := `{"model":"gpt-6.3-astra",` + input.fields + `}`
		result := request("owner", "POST", "/v1/responses", "application/json", strings.NewReader(body))
		assert.Equal(t, input.status, result.Code, result.Body.String())
	}
	assert.JSONEq(t, metadata, request("owner", "GET", uri, "", nil).Body.String())
	assert.Equal(t, []byte{1, 0, 2, 3}, request("owner", "GET", uri+"/content", "", nil).Body.Bytes())
	peer := model.Channel{Id: 56, Type: constant.ChannelTypeOpenAI, Name: "peer", Key: "unrelated", BaseURL: &upstream.URL, Models: ch.Models, Group: ch.Group, Status: ch.Status, Priority: common.GetPointer(int64(100))}
	require.NoError(t, model.DB.Create(&peer).Error)
	require.NoError(t, peer.AddAbilities(model.DB))
	rec = request("owner", "POST", "/v1/responses", "application/json", strings.NewReader(payload))
	require.Equal(t, 200, rec.Code, rec.Body.String())
	assert.Contains(t, rec.Body.String(), "clip received")
	assert.Contains(t, rec.Body.String(), `"timestamp_seconds":0.25`)
	require.NoError(t, model.DB.Model(&model.Channel{}).Where("id = ?", ch.Id).Update("key", "rotated").Error)
	assert.Equal(t, http.StatusServiceUnavailable, request("owner", "GET", uri, "", nil).Code)
	require.NoError(t, model.DB.Model(&model.Channel{}).Where("id = ?", ch.Id).Update("key", "account").Error)
	assert.Equal(t, 200, request("owner", "DELETE", uri, "", nil).Code)
	assert.Equal(t, 404, request("owner", "GET", uri, "", nil).Code)
	assert.NotContains(t, request("owner", "GET", "/v1/files", "", nil).Body.String(), "file-clip")

	// The higher-priority peer can accept ordinary files but cannot read video.
	settings := ch.GetSetting()
	settings.AstraVideoReadEnabled = true
	ch.SetSetting(settings)
	require.NoError(t, model.DB.Model(&model.Channel{}).Where("id = ?", ch.Id).Update("setting", ch.Setting).Error)
	rec = request("owner", "POST", videoUpload, writer.FormDataContentType(), bytes.NewReader(buf.Bytes()))
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	assert.JSONEq(t, metadata, rec.Body.String())
	rec = request("owner", "POST", "/v1/responses", "application/json", strings.NewReader(payload))
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	assert.Contains(t, rec.Body.String(), `"timestamp_seconds":0.25`)
}

func TestListModelsSupportsOpenAIAndGeminiAuthentication(t *testing.T) {
	setupRelayRouterTestDB(t)

	user := model.User{
		Username: "models-user",
		Status:   common.UserStatusEnabled,
		Group:    "default",
		Quota:    100,
	}
	require.NoError(t, model.DB.Create(&user).Error)
	require.NoError(t, model.DB.Create(&model.Token{
		UserId:         user.Id,
		Key:            "modelstestkey",
		Status:         common.TokenStatusEnabled,
		ExpiredTime:    -1,
		UnlimitedQuota: true,
	}).Error)

	engine := gin.New()
	SetRelayRouter(engine)

	tests := []struct {
		name           string
		path           string
		headerName     string
		expectedObject string
		expectedField  string
	}{
		{
			name:           "OpenAI bearer token",
			path:           "/v1/models",
			headerName:     "Authorization",
			expectedObject: "list",
			expectedField:  "data",
		},
		{
			name:          "Gemini API key header",
			path:          "/v1/models",
			headerName:    "x-goog-api-key",
			expectedField: "models",
		},
		{
			name:          "Gemini API key query",
			path:          "/v1/models?key=modelstestkey",
			expectedField: "models",
		},
	}

	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			recorder := httptest.NewRecorder()
			request := httptest.NewRequest(http.MethodGet, test.path, nil)
			if test.headerName != "" {
				value := "modelstestkey"
				if test.headerName == "Authorization" {
					value = "Bearer " + value
				}
				request.Header.Set(test.headerName, value)
			}

			engine.ServeHTTP(recorder, request)

			require.Equal(t, http.StatusOK, recorder.Code)
			var payload map[string]any
			require.NoError(t, common.Unmarshal(recorder.Body.Bytes(), &payload))
			assert.Contains(t, payload, test.expectedField)
			assert.NotContains(t, payload, "error")
			if test.expectedObject != "" {
				assert.Equal(t, test.expectedObject, payload["object"])
			}
		})
	}
}

func TestGeminiRelayHandsLongRunningPredictionToPluginRoute(t *testing.T) {
	setupRelayRouterTestDB(t)
	require.NoError(t, i18n.Init())
	user := model.User{Username: "veo-user", Status: common.UserStatusEnabled, Group: "default", Quota: 100}
	require.NoError(t, model.DB.Create(&user).Error)
	require.NoError(t, model.DB.Create(&model.Token{UserId: user.Id, Key: "veotestkey", Status: common.TokenStatusEnabled, ExpiredTime: -1, UnlimitedQuota: true}).Error)

	engine := gin.New()
	SetRelayRouter(engine)
	source, err := plugins.Source("google")
	require.NoError(t, err)
	registry := jsplugin.NewRegistry()
	_, err = registry.RegisterFactory(source, jsplugin.Options{Key: "google"})
	require.NoError(t, err)
	// The plugin route authenticates as in production, then names itself.
	handlers := func(generation *jsplugin.RoutingGeneration, group jsplugin.RouteGroup) []gin.HandlerFunc {
		production := productionPluginRouteHandlers(generation, group)
		return []gin.HandlerFunc{production[0], production[1], production[2], func(c *gin.Context) {
			c.String(http.StatusOK, "plugin %s for user %d", group.Bindings[0].Plugin.Meta.Key, c.GetInt("id"))
		}}
	}
	require.NoError(t, registry.SetGenerationPreparer(newPluginGenerationBuilder(engine.Routes(), nil, handlers).prepare))
	require.Empty(t, registry.RoutingErrors())
	previousRegistry := defaultPluginDispatcher.registry
	defaultPluginDispatcher.registry = registry
	t.Cleanup(func() { defaultPluginDispatcher.registry = previousRegistry })
	engine.NoRoute(defaultPluginDispatcher.dispatch)

	for _, testCase := range []struct {
		method   string
		path     string
		toPlugin bool
	}{
		{method: http.MethodPost, path: "/v1beta/models/veo-3.1-generate-preview:predictLongRunning", toPlugin: true},
		{method: http.MethodGet, path: "/v1beta/models/veo-3.1-generate-preview/operations/task_sample", toPlugin: true},
		{method: http.MethodPost, path: "/v1beta/models/gemini-2.5-flash:generateContent"},
	} {
		t.Run(testCase.path, func(t *testing.T) {
			request := httptest.NewRequest(testCase.method, testCase.path, strings.NewReader(`{}`))
			request.Header.Set("x-goog-api-key", "veotestkey")
			recorder := httptest.NewRecorder()
			engine.ServeHTTP(recorder, request)

			if testCase.toPlugin {
				assert.Equal(t, fmt.Sprintf("plugin google for user %d", user.Id), recorder.Body.String())
				return
			}
			// The relay looks for a Gemini channel serving the model; there is none.
			assert.Equal(t, http.StatusNotFound, recorder.Code)
			assert.Contains(t, recorder.Body.String(), `"code":"model_not_found"`)
		})
	}
}

func setupRelayRouterTestDB(t *testing.T) {
	t.Helper()

	gin.SetMode(gin.TestMode)
	originalIsMasterNode := common.IsMasterNode
	originalRedisEnabled := common.RedisEnabled
	originalSQLitePath := common.SQLitePath
	originalMainDatabaseType := common.MainDatabaseType()
	originalLogDatabaseType := common.LogDatabaseType()
	originalSQLDSN, hadSQLDSN := os.LookupEnv("SQL_DSN")

	common.IsMasterNode = false
	common.RedisEnabled = false
	common.SQLitePath = fmt.Sprintf("file:%s?mode=memory&cache=shared", strings.ReplaceAll(t.Name(), "/", "_"))
	common.SetDatabaseTypes(common.DatabaseTypeSQLite, common.DatabaseTypeSQLite)
	require.NoError(t, os.Setenv("SQL_DSN", "local"))
	require.NoError(t, model.InitDB())
	model.LOG_DB = model.DB
	require.NoError(t, model.DB.AutoMigrate(&model.User{}, &model.Token{}, &model.Ability{}))

	t.Cleanup(func() {
		if sqlDB, err := model.DB.DB(); err == nil {
			_ = sqlDB.Close()
		}
		common.IsMasterNode = originalIsMasterNode
		common.RedisEnabled = originalRedisEnabled
		common.SQLitePath = originalSQLitePath
		common.SetDatabaseTypes(originalMainDatabaseType, originalLogDatabaseType)
		if hadSQLDSN {
			require.NoError(t, os.Setenv("SQL_DSN", originalSQLDSN))
		} else {
			require.NoError(t, os.Unsetenv("SQL_DSN"))
		}
	})
}
