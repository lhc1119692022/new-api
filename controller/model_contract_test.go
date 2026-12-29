package controller

import (
	"bufio"
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/setting/console_setting"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/require"
)

func TestModelContractCatalogProjection(t *testing.T) {
	initModelListColumnNames(t)
	configureTokenAutoGroupsTest(t, "2", `["default","vip"]`)
	user := setupTokenAutoGroupsControllerTest(t)
	withSelfUseModeEnabled(t)
	db := model.DB
	require.NoError(t, db.AutoMigrate(&model.Channel{}, &model.Ability{}, &model.Model{}, &model.Vendor{}, &model.QuotaData{}, &model.PerfMetric{}))
	t.Cleanup(model.InvalidatePricingCache)
	const name = "midjourney-v8.2"
	vendor := model.Vendor{Name: "artist", Icon: "a", Status: 1}
	require.NoError(t, db.Create(&vendor).Error)
	require.NoError(t, db.Create(&model.Model{ModelName: name, Description: "shared", Icon: "m", VendorID: vendor.Id, Tags: "@mr:catalog:v1=image"}).Error)
	for i, group := range []string{"vip", "default"} {
		ch := model.Channel{Id: i + 201, Type: constant.ChannelTypeOpenAI, Models: name + ",other", Group: group, Status: common.ChannelStatusEnabled}
		require.NoError(t, db.Create(&ch).Error)
		for _, id := range []string{name, "other"} {
			require.NoError(t, db.Create(&model.Ability{Model: id, Group: group, ChannelId: ch.Id, Enabled: true}).Error)
		}
	}
	token := model.Token{UserId: user.Id, Group: "default", ModelLimitsEnabled: true, ModelLimits: name}
	require.NoError(t, db.Create(&token).Error)
	model.InvalidatePricingCache()
	priceCtx, priceRec := newTokenAutoGroupsAuthenticatedContext(t, http.MethodGet, "/api/media/pricing", nil, user.Id)
	priceCtx.Set("token_id", token.Id)
	GetMediaPricing(priceCtx)
	response := decodeAPIResponse(t, priceRec)
	require.True(t, response.Success, response.Message)
	var media struct {
		Models  []model.Pricing `json:"models"`
		Version string          `json:"catalog_version"`
	}
	require.NoError(t, common.Unmarshal(response.Data, &media))
	require.Len(t, media.Models, 1)
	require.Equal(t, []string{"default"}, media.Models[0].EnableGroup)
	ctx, rec := newTokenAutoGroupsAuthenticatedContext(t, http.MethodGet, "/v1/models", nil, user.Id)
	common.SetContextKey(ctx, constant.ContextKeyTokenGroup, "default")
	common.SetContextKey(ctx, constant.ContextKeyTokenModelLimitEnabled, true)
	common.SetContextKey(ctx, constant.ContextKeyTokenModelLimit, token.GetModelLimitsMap())
	ListModels(ctx, constant.ChannelTypeOpenAI)
	var names struct {
		Version string `json:"catalog_version"`
		Data    []struct {
			ID          string               `json:"id"`
			Contract    *model.ModelContract `json:"model_contract"`
			Description string               `json:"description"`
			VendorName  string               `json:"vendor_name"`
			VendorIcon  string               `json:"vendor_icon"`
		} `json:"data"`
	}
	require.NoError(t, common.Unmarshal(rec.Body.Bytes(), &names))
	require.Len(t, names.Data, 1)
	require.NotEmpty(t, names.Version)
	require.Equal(t, media.Version, names.Version)
	require.Equal(t, name, names.Data[0].ID)
	require.Equal(t, "shared", names.Data[0].Description)
	require.Equal(t, "artist", names.Data[0].VendorName)
	require.Equal(t, "a", names.Data[0].VendorIcon)
	require.Equal(t, media.Models[0].ModelContract, names.Data[0].Contract)
	require.Len(t, names.Data[0].Contract.Variants, 1)
	require.Equal(t, 4000, names.Data[0].Contract.Variants[0].Capabilities.MaxPromptLength)
	publicCtx, publicRec := newTokenAutoGroupsAuthenticatedContext(t, http.MethodGet, "/api/pricing", nil, user.Id)
	GetPricing(publicCtx)
	require.Contains(t, publicRec.Body.String(), `"vendor_name":"artist"`)
	require.Contains(t, publicRec.Body.String(), `"vendor_icon":"a"`)
	require.Contains(t, string(response.Data), `"vendor_name":"artist"`)
	var public struct {
		Version string          `json:"catalog_version"`
		Prices  []model.Pricing `json:"data"`
	}
	require.NoError(t, common.Unmarshal(publicRec.Body.Bytes(), &public))
	require.Equal(t, names.Version, public.Version)
	item := pricingByModelName(public.Prices)[name]
	require.NotNil(t, item.ModelContract)
	require.NotEmpty(t, item.ModelContract.Variants)
	for _, v := range item.ModelContract.Variants {
		require.Equal(t, names.Data[0].Contract.Variants[0].Capabilities, v.Capabilities)
	}
}

// Exercise the streaming handler over HTTP, not a recorder that buffers until EOF.
func TestModelContractEventReplayAndScope(t *testing.T) {
	db := setupModelListControllerTestDB(t)
	withSelfUseModeEnabled(t)
	original := console_setting.GetConsoleSetting().DocsConfig
	setDocs := func(value string) {
		common.OptionMapRWMutex.Lock()
		console_setting.GetConsoleSetting().DocsConfig = value
		common.OptionMapRWMutex.Unlock()
	}
	defer setDocs(original)
	setDocs(`{"model_overrides":[{"model_id":"alias","variants":[{"channel_id":301,"capabilities":{"efforts":["minimal","high"]}},{"channel_id":302,"summary":"other-group-only"}]}]}`)
	defer model.InvalidatePricingCache()
	for i, group := range []string{"default", "vip"} {
		channel := model.Channel{Id: 301 + i, Type: constant.ChannelTypeOpenAI, Group: group, Status: common.ChannelStatusEnabled, Name: "private-line", Models: "alias"}
		require.NoError(t, db.Create(&channel).Error)
		require.NoError(t, db.Create(&model.Ability{Group: group, ChannelId: channel.Id, Model: "alias", Enabled: true}).Error)
	}
	// A disabled catalog item can still have an enabled channel ability. It must
	// not be advertised as a legacy, unrestricted model alongside valid entries.
	retired := model.Model{ModelName: "retired-entry"}
	require.NoError(t, db.Create(&retired).Error)
	require.NoError(t, db.Model(&retired).Update("status", 0).Error)
	require.NoError(t, db.Create(&model.Ability{Group: "default", ChannelId: 301, Model: "retired-entry", Enabled: true}).Error)
	model.InvalidatePricingCache()
	engine := gin.New()
	engine.GET("/api/model-contract/events", ModelContractEvents)
	engine.GET("/api/docs_config", GetDocsConfig)
	engine.GET("/v1/models", func(c *gin.Context) {
		common.SetContextKey(c, constant.ContextKeyUserGroup, "default")
		common.SetContextKey(c, constant.ContextKeyTokenGroup, "default")
		ListModels(c, constant.ChannelTypeOpenAI)
	})
	server := httptest.NewServer(engine)
	defer server.Close()
	ctx, cancel := context.WithTimeout(t.Context(), 5*time.Second)
	defer cancel()
	stream := func() *bufio.Reader {
		req, err := http.NewRequestWithContext(ctx, http.MethodGet, server.URL+"/api/model-contract/events", nil)
		require.NoError(t, err)
		res, err := server.Client().Do(req)
		require.NoError(t, err)
		t.Cleanup(func() { _ = res.Body.Close() })
		require.Equal(t, "text/event-stream", res.Header.Get("Content-Type"))
		return bufio.NewReader(res.Body)
	}
	next := func(reader *bufio.Reader) string {
		line, err := reader.ReadString('\n')
		require.NoError(t, err)
		require.Regexp(t, `^data: [0-9a-f]{32}\n$`, line)
		separator, err := reader.ReadString('\n')
		require.NoError(t, err)
		require.Equal(t, "\n", separator)
		return line
	}
	reader := stream()
	first := next(reader)
	for _, path := range []string{"/api/docs_config", "/v1/models"} {
		recorder := httptest.NewRecorder()
		engine.ServeHTTP(recorder, httptest.NewRequest(http.MethodGet, path, nil))
		require.Equal(t, http.StatusOK, recorder.Code)
		body := recorder.Body.String()
		for _, hidden := range []string{"other-group-only", "private-line", "channel_id", "plugin_key"} {
			require.NotContains(t, body, hidden)
		}
		if path == "/v1/models" {
			require.Contains(t, body, `"model_contract"`)
			require.Contains(t, body, `"variant_id"`)
			var catalog struct {
				Version string `json:"catalog_version"`
			}
			require.NoError(t, common.Unmarshal(recorder.Body.Bytes(), &catalog))
			require.Equal(t, first, "data: "+catalog.Version+"\n", "a fresh catalog covers the initial event, independently of per-model versions")
			require.Contains(t, body, `"minimal"`)
			require.NotContains(t, body, `"vip"`)
			require.NotContains(t, body, `"retired-entry"`)
		}
	}
	model.InvalidatePricingCache()
	require.NoError(t, db.Model(&model.Ability{}).Where("channel_id = ?", 301).Update("enabled", false).Error)
	model.InvalidatePricingCache()
	last := next(reader)
	require.NotEqual(t, first, last, "an unchanged reload must not be broadcast")
	require.Equal(t, last, next(stream()), "a new subscriber must immediately recover the current version")
	require.False(t, strings.Contains(last, "alias"))
}
