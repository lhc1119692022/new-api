package controller

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/relay/requestplugin"
	"github.com/QuantumNous/new-api/service"
	"github.com/QuantumNous/new-api/setting/request_plugin_setting"
	"github.com/QuantumNous/new-api/setting/security_guard_setting"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestSecurityGuardAdminEndpointsAndOptionProtection(t *testing.T) {
	db := setupManageUserTestDB(t)
	require.NoError(t, db.AutoMigrate(&model.Option{}, &model.SystemTask{}))
	prevOptionMap := common.OptionMap
	common.OptionMapRWMutex.Lock()
	common.OptionMap = make(map[string]string)
	common.OptionMapRWMutex.Unlock()
	t.Cleanup(func() {
		common.OptionMapRWMutex.Lock()
		common.OptionMap = prevOptionMap
		common.OptionMapRWMutex.Unlock()
		service.ResetSecurityGuardStatsForTest()
		requestplugin.ResetInstanceRuntimeStatsForTest()
	})
	restoreCfg := security_guard_setting.SetConfigForTest(security_guard_setting.DefaultConfig())
	t.Cleanup(restoreCfg)
	gin.SetMode(gin.TestMode)

	// 1. GET state returns defaults and 5 categories enabled by default.
	rec := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(rec)
	c.Request = httptest.NewRequest(http.MethodGet, "/api/request_plugin/security", nil)
	GetSecurityGuardState(c)
	require.Equal(t, http.StatusOK, rec.Code)

	var stateResp struct {
		Success bool                       `json:"success"`
		Data    securityGuardStateResponse `json:"data"`
	}
	require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &stateResp))
	require.True(t, stateResp.Success)
	assert.Len(t, stateResp.Data.Categories, 5)
	assert.Equal(t, security_guard_setting.CurrentSchemaVersion, stateResp.Data.Config.SchemaVersion)
	assert.Equal(t, stateResp.Data.Lexicon.TotalWords, stateResp.Data.Lexicon.ActiveWords)
	assert.Greater(t, stateResp.Data.Lexicon.BlockActiveWords, 0)
	assert.Greater(t, stateResp.Data.Lexicon.TriggerActiveWords, 0)
	assert.Equal(t, stateResp.Data.Lexicon.TotalWords, stateResp.Data.Lexicon.BlockTotalWords+stateResp.Data.Lexicon.TriggerTotalWords)

	// 2. PUT config stores option and auto-syncs lexicon digest.
	cfg := stateResp.Data.Config
	cfg.Prefilter.Enabled = true
	cfg.Prefilter.Categories[0].CustomWords = []string{"custom-term-1"}
	bodyBytes, err := json.Marshal(cfg)
	require.NoError(t, err)

	rec = httptest.NewRecorder()
	c, _ = gin.CreateTestContext(rec)
	c.Request = httptest.NewRequest(http.MethodPut, "/api/request_plugin/security", strings.NewReader(string(bodyBytes)))
	c.Request.Header.Set("Content-Type", "application/json")
	UpdateSecurityGuardConfig(c)
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())

	var savedResp struct {
		Success bool                       `json:"success"`
		Data    securityGuardStateResponse `json:"data"`
	}
	require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &savedResp))
	assert.True(t, savedResp.Data.Config.Prefilter.Enabled)
	assert.False(t, savedResp.Data.Lexicon.NeedsSync)
	assert.Equal(t, 1, savedResp.Data.Lexicon.CustomWords)

	var storedOption model.Option
	require.NoError(t, db.Where("key = ?", security_guard_setting.ConfigOption).First(&storedOption).Error)
	assert.Contains(t, storedOption.Value, "custom-term-1")

	// 3. Category words endpoint returns built-in + custom words.
	rec = httptest.NewRecorder()
	c, _ = gin.CreateTestContext(rec)
	c.Params = gin.Params{{Key: "id", Value: security_guard_setting.CategoryPolitical}}
	c.Request = httptest.NewRequest(http.MethodGet, "/api/request_plugin/security/categories/political_content_blocked/words", nil)
	GetSecurityGuardCategoryWords(c)
	require.Equal(t, http.StatusOK, rec.Code)
	assert.Contains(t, rec.Body.String(), "custom-term-1")

	// 4. Sync lexicon, clear cache, records, and clear records endpoints.
	rec = httptest.NewRecorder()
	c, _ = gin.CreateTestContext(rec)
	c.Request = httptest.NewRequest(http.MethodPost, "/api/request_plugin/security/sync_lexicon", nil)
	SyncSecurityGuardLexicon(c)
	require.Equal(t, http.StatusOK, rec.Code)
	assert.False(t, security_guard_setting.ComputeLexiconDigest(security_guard_setting.GetConfig()).NeedsSync)

	rec = httptest.NewRecorder()
	c, _ = gin.CreateTestContext(rec)
	c.Request = httptest.NewRequest(http.MethodPost, "/api/request_plugin/security/clear_cache", nil)
	ClearSecurityGuardCache(c)
	require.Equal(t, http.StatusOK, rec.Code)

	rec = httptest.NewRecorder()
	c, _ = gin.CreateTestContext(rec)
	c.Request = httptest.NewRequest(http.MethodGet, "/api/request_plugin/security/records?mode=all&task_type=image", nil)
	ListSecurityGuardRecords(c)
	require.Equal(t, http.StatusOK, rec.Code)

	rec = httptest.NewRecorder()
	c, _ = gin.CreateTestContext(rec)
	c.Request = httptest.NewRequest(http.MethodPost, "/api/request_plugin/security/clear_records", nil)
	ClearSecurityGuardRecords(c)
	require.Equal(t, http.StatusOK, rec.Code)

	// 5. fetch_models uses direct api_key passed from Plugin Pipeline editor.
	mockMod := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		assert.Equal(t, "/v1/models", r.URL.Path)
		assert.Equal(t, "Bearer sk-inline-mod", r.Header.Get("Authorization"))
		_, _ = w.Write([]byte(`{"data":[{"id":"gpt-4o-mini"},{"id":"omni-moderation-latest"}]}`))
	}))
	t.Cleanup(mockMod.Close)

	fetchBody := `{"target":"moderation","endpoint":"` + mockMod.URL + `/v1/moderations","api_key":"sk-inline-mod"}`
	rec = httptest.NewRecorder()
	c, _ = gin.CreateTestContext(rec)
	c.Request = httptest.NewRequest(http.MethodPost, "/api/request_plugin/security/fetch_models", strings.NewReader(fetchBody))
	c.Request.Header.Set("Content-Type", "application/json")
	FetchSecurityGuardModels(c)
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	assert.Contains(t, rec.Body.String(), `"models":["omni-moderation-latest","gpt-4o-mini"]`)

	// 6. GetOptions hides security_guard_setting.config and UpdateOption rejects edits.
	common.OptionMapRWMutex.Lock()
	common.OptionMap[security_guard_setting.ConfigOption] = storedOption.Value
	common.OptionMapRWMutex.Unlock()
	t.Cleanup(func() {
		common.OptionMapRWMutex.Lock()
		delete(common.OptionMap, security_guard_setting.ConfigOption)
		common.OptionMapRWMutex.Unlock()
	})

	rec = httptest.NewRecorder()
	c, _ = gin.CreateTestContext(rec)
	c.Request = httptest.NewRequest(http.MethodGet, "/api/option/", nil)
	GetOptions(c)
	require.Equal(t, http.StatusOK, rec.Code)
	assert.NotContains(t, rec.Body.String(), security_guard_setting.ConfigOption)

	rec = httptest.NewRecorder()
	c, _ = gin.CreateTestContext(rec)
	c.Request = httptest.NewRequest(http.MethodPut, "/api/option/", strings.NewReader(`{"key":"security_guard_setting.config","value":"{}"}`))
	c.Request.Header.Set("Content-Type", "application/json")
	UpdateOption(c)
	assert.Contains(t, rec.Body.String(), `"success":false`)

	// 7. Request plugin stats endpoint returns JSON map.
	rec = httptest.NewRecorder()
	c, _ = gin.CreateTestContext(rec)
	c.Request = httptest.NewRequest(http.MethodGet, "/api/request_plugin/stats", nil)
	GetRequestPluginStats(c)
	require.Equal(t, http.StatusOK, rec.Code)
	assert.Contains(t, rec.Body.String(), `"stats":`)
}

func TestRequestPluginNormalizeTaskTypes(t *testing.T) {
	instances, err := normalizeRequestPluginInstances([]request_plugin_setting.Instance{
		{
			Name:      "filter",
			Plugin:    "request-filter",
			Enabled:   false,
			Global:    true,
			TaskTypes: []string{" Image ", "video", "IMAGE", ""},
		},
	})
	require.NoError(t, err)
	assert.Equal(t, []string{"image", "video"}, instances[0].TaskTypes)

	_, err = normalizeRequestPluginInstances([]request_plugin_setting.Instance{
		{
			Name:      "bad-filter",
			Plugin:    "request-filter",
			Enabled:   false,
			Global:    true,
			TaskTypes: []string{"unknown_modality"},
		},
	})
	require.Error(t, err)
}
