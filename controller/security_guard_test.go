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
	prevCryptoSecret := common.CryptoSecret
	common.CryptoSecret = "security-guard-controller-test-secret"
	t.Cleanup(func() {
		common.OptionMapRWMutex.Lock()
		common.OptionMap = prevOptionMap
		common.OptionMapRWMutex.Unlock()
		common.CryptoSecret = prevCryptoSecret
		service.ResetSecurityGuardStatsForTest()
		requestplugin.ResetInstanceRuntimeStatsForTest()
	})
	restoreCfg := security_guard_setting.SetConfigForTest(security_guard_setting.DefaultConfig())
	t.Cleanup(restoreCfg)
	gin.SetMode(gin.TestMode)

	// 1. GET state returns redacted defaults and 5 categories.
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
	assert.False(t, stateResp.Data.Config.Prefilter.Enabled)
	assert.False(t, stateResp.Data.Config.AIReview.Enabled)

	// 2. PUT config stores encrypted API key and masks it in response.
	cfg := stateResp.Data.Config
	cfg.Prefilter.Enabled = true
	cfg.AIReview.APIKey = "sk-controller-secret-9876"
	cfg.AIReview.Endpoint = "https://api.deepseek.com/v1/responses"
	cfg.AIReview.Model = "deepseek-flash"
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
	assert.True(t, savedResp.Data.Config.AIReview.HasAPIKey)
	assert.Empty(t, savedResp.Data.Config.AIReview.APIKey)
	assert.Contains(t, savedResp.Data.Config.AIReview.APIKeyMasked, "****")
	assert.NotContains(t, rec.Body.String(), "sk-controller-secret-9876")

	var storedOption model.Option
	require.NoError(t, db.Where("key = ?", security_guard_setting.ConfigOption).First(&storedOption).Error)
	assert.Contains(t, storedOption.Value, "enc:v1:")
	assert.NotContains(t, storedOption.Value, "sk-controller-secret-9876")

	// 3. Updating with blank API key retains existing key.
	retain := savedResp.Data.Config
	retain.AIReview.APIKey = ""
	retain.Prefilter.Categories[0].CustomWords = []string{"custom-term-1"}
	retainBytes, err := json.Marshal(retain)
	require.NoError(t, err)

	rec = httptest.NewRecorder()
	c, _ = gin.CreateTestContext(rec)
	c.Request = httptest.NewRequest(http.MethodPut, "/api/request_plugin/security", strings.NewReader(string(retainBytes)))
	c.Request.Header.Set("Content-Type", "application/json")
	UpdateSecurityGuardConfig(c)
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	assert.Equal(t, "sk-controller-secret-9876", security_guard_setting.GetConfig().AIReview.APIKey)

	// 4. Clearing API key via clear_api_key works.
	clearReq := retain
	clearReq.AIReview.ClearAPIKey = true
	clearBytes, err := json.Marshal(clearReq)
	require.NoError(t, err)
	rec = httptest.NewRecorder()
	c, _ = gin.CreateTestContext(rec)
	c.Request = httptest.NewRequest(http.MethodPut, "/api/request_plugin/security", strings.NewReader(string(clearBytes)))
	c.Request.Header.Set("Content-Type", "application/json")
	UpdateSecurityGuardConfig(c)
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	assert.Empty(t, security_guard_setting.GetConfig().AIReview.APIKey)

	// 5. Invalid endpoint is rejected.
	bad := retain
	bad.AIReview.Endpoint = "http://evil.example.com/v1/responses"
	badBytes, err := json.Marshal(bad)
	require.NoError(t, err)
	rec = httptest.NewRecorder()
	c, _ = gin.CreateTestContext(rec)
	c.Request = httptest.NewRequest(http.MethodPut, "/api/request_plugin/security", strings.NewReader(string(badBytes)))
	c.Request.Header.Set("Content-Type", "application/json")
	UpdateSecurityGuardConfig(c)
	assert.Equal(t, http.StatusBadRequest, rec.Code)

	// 6. Category words endpoint returns built-in + custom words.
	rec = httptest.NewRecorder()
	c, _ = gin.CreateTestContext(rec)
	c.Params = gin.Params{{Key: "id", Value: security_guard_setting.CategoryPolitical}}
	c.Request = httptest.NewRequest(http.MethodGet, "/api/request_plugin/security/categories/political_content_blocked/words", nil)
	GetSecurityGuardCategoryWords(c)
	require.Equal(t, http.StatusOK, rec.Code)
	assert.Contains(t, rec.Body.String(), "custom-term-1")

	// 7. Sync lexicon, clear cache, records, and clear records endpoints.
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

	// 8. Test AI connection against mock server.
	mockAI := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"output":[{"type":"message","content":[{"type":"output_text","text":"{\"action\":\"allow\",\"category\":\"other\",\"risk_score\":0,\"reason\":\"ok\"}"}]}],"usage":{"input_tokens":42,"input_tokens_details":{"cached_tokens":20}}}`))
	}))
	t.Cleanup(mockAI.Close)

	testCfg := security_guard_setting.GetConfig()
	testCfg.AIReview.Endpoint = mockAI.URL + "/v1/responses"
	testCfg.AIReview.Model = "deepseek-flash"
	testCfg.AIReview.APIKey = "sk-test-conn"
	testBytes, err := json.Marshal(testCfg)
	require.NoError(t, err)
	rec = httptest.NewRecorder()
	c, _ = gin.CreateTestContext(rec)
	c.Request = httptest.NewRequest(http.MethodPost, "/api/request_plugin/security/test_ai", strings.NewReader(string(testBytes)))
	c.Request.Header.Set("Content-Type", "application/json")
	TestSecurityGuardAI(c)
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	assert.Contains(t, rec.Body.String(), `"protocol":"openai_responses"`)

	// 9. GetOptions hides security_guard_setting.config and UpdateOption rejects edits.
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

	// 10. Request plugin stats endpoint returns JSON map.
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
