package controller

import (
	"bytes"
	"encoding/base64"
	"fmt"
	"image"
	"image/png"
	"io"
	"maps"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	appI18n "github.com/QuantumNous/new-api/i18n"
	"github.com/QuantumNous/new-api/middleware"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/pkg/jsplugin"
	_ "github.com/QuantumNous/new-api/plugins"
	"github.com/QuantumNous/new-api/relay"
	taskjsplugin "github.com/QuantumNous/new-api/relay/channel/task/jsplugin"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	relayconstant "github.com/QuantumNous/new-api/relay/constant"
	"github.com/QuantumNous/new-api/relay/helper"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/QuantumNous/new-api/service"
	"github.com/QuantumNous/new-api/setting/console_setting"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/require"
)

// The optional exchange directory contains public projections and synthetic
// requests only. No account data, channel settings or HTTP headers are exported.
type clientProjection struct {
	State  string            `json:"state"`
	Group  string            `json:"group"`
	Web    model.Pricing     `json:"web"`
	List   common.RawMessage `json:"list"`
	Source string            `json:"source,omitempty"`
}

type clientSubmission struct {
	Site    string         `json:"site"`
	State   string         `json:"state"`
	Group   string         `json:"group"`
	Path    string         `json:"path"`
	Version string         `json:"version"`
	Variant string         `json:"variant"`
	Body    map[string]any `json:"body"`
}

func replayAccount(t *testing.T) *model.User {
	t.Helper()
	require.NoError(t, appI18n.Init())
	initModelListColumnNames(t)
	configureTokenAutoGroupsTest(t, "2", `["default","vip"]`)
	user := setupTokenAutoGroupsControllerTest(t)
	withSelfUseModeDisabled(t)
	require.NoError(t, model.DB.AutoMigrate(&model.Channel{}, &model.Ability{}, &model.Model{}, &model.Vendor{}, &model.QuotaData{}, &model.PerfMetric{}, &model.Option{}, &model.SystemTask{}, &model.Task{}))
	oldCache, oldDocs := common.MemoryCacheEnabled, console_setting.GetConsoleSetting().DocsConfig
	common.OptionMapRWMutex.Lock()
	oldOptions := common.OptionMap
	common.OptionMap = maps.Clone(oldOptions)
	common.OptionMapRWMutex.Unlock()
	common.MemoryCacheEnabled = false
	t.Cleanup(func() {
		common.MemoryCacheEnabled = oldCache
		common.OptionMapRWMutex.Lock()
		console_setting.GetConsoleSetting().DocsConfig = oldDocs
		common.OptionMap = oldOptions
		common.OptionMapRWMutex.Unlock()
		model.InvalidatePricingCache()
	})
	return user
}

// Use all four real controllers: the playground overlays a key-specific
// contract on public pricing; the other two clients consume /v1/models.
func projectClientCatalog(t *testing.T, user *model.User, state, group string, names ...string) []clientProjection {
	t.Helper()
	token := model.Token{UserId: user.Id, Group: group, Key: "fixture-" + state + group, ExpiredTime: -1, UnlimitedQuota: true, Status: common.TokenStatusEnabled}
	require.NoError(t, model.DB.Create(&token).Error)
	ctx, rec := newTokenAutoGroupsAuthenticatedContext(t, http.MethodGet, "/v1/models", nil, user.Id)
	common.SetContextKey(ctx, constant.ContextKeyTokenGroup, group)
	ListModels(ctx, constant.ChannelTypeOpenAI)
	type catalogItem struct {
		ID       string               `json:"id"`
		Contract *model.ModelContract `json:"model_contract"`
	}
	var list struct {
		Version string        `json:"catalog_version"`
		Data    []catalogItem `json:"data"`
	}
	require.NoError(t, common.Unmarshal(rec.Body.Bytes(), &list))
	require.NotEmpty(t, list.Version)
	ctx, pg := newTokenAutoGroupsAuthenticatedContext(t, http.MethodGet, "/api/user/models?include_chat_controls=true&group="+url.QueryEscape(group)+"&billing_key_id="+strconv.Itoa(token.Id), nil, user.Id)
	GetUserModels(ctx)
	var options struct {
		Version   string                          `json:"catalog_version"`
		Contracts map[string]*model.ModelContract `json:"model_contracts"`
	}
	require.NoError(t, common.Unmarshal(pg.Body.Bytes(), &options))
	require.Equal(t, list.Version, options.Version, pg.Body.String())
	ctx, price := newTokenAutoGroupsAuthenticatedContext(t, http.MethodGet, "/api/pricing", nil, user.Id)
	GetPricing(ctx)
	var prices struct {
		Version string          `json:"catalog_version"`
		Data    []model.Pricing `json:"data"`
	}
	require.NoError(t, common.Unmarshal(price.Body.Bytes(), &prices))
	require.Equal(t, list.Version, prices.Version)
	ctx, media := newTokenAutoGroupsAuthenticatedContext(t, http.MethodGet, "/api/media/pricing", nil, user.Id)
	ctx.Set("token_id", token.Id)
	GetMediaPricing(ctx)
	result := decodeAPIResponse(t, media)
	require.True(t, result.Success, result.Message)
	var quotes struct {
		Version string          `json:"catalog_version"`
		Models  []model.Pricing `json:"models"`
	}
	require.NoError(t, common.Unmarshal(result.Data, &quotes))
	require.Equal(t, list.Version, quotes.Version)
	var projections []clientProjection
	for _, name := range names {
		idx := slices.IndexFunc(list.Data, func(r catalogItem) bool { return r.ID == name })
		require.NotEqual(t, -1, idx, "not in authorized list: %s (%s)", name, group)
		contract := list.Data[idx].Contract
		require.NotNil(t, contract)
		require.NotEmpty(t, contract.Variants, "empty contract: %s (%s)", name, group)
		require.Equal(t, contract, options.Contracts[name], name)
		quote := pricingByModelName(quotes.Models)[name]
		require.Equal(t, contract, quote.ModelContract, name)
		web := pricingByModelName(prices.Data)[name]
		require.NotNil(t, web.ModelContract, name)
		for _, v := range contract.Variants {
			require.Contains(t, web.ModelContract.Variants, v, name)
		}
		require.Equal(t, web.GroupBillingExprs[group], quote.GroupBillingExprs[group], name)
		require.Equal(t, web.BillingExpr, quote.BillingExpr, name)
		web.ModelContract = options.Contracts[name]
		projections = append(projections, clientProjection{State: state, Group: group, Web: web, List: rec.Body.Bytes()})
	}
	return projections
}

func exchangeClientCatalog(t *testing.T, projections []clientProjection) []clientSubmission {
	t.Helper()
	dir := os.Getenv("MAGI_CONTRACT_REPLAY")
	if dir == "" {
		return nil
	}
	if os.Getenv("MAGI_CONTRACT_VERIFY") != "1" {
		data, err := common.Marshal(projections)
		require.NoError(t, err)
		require.NoError(t, os.WriteFile(filepath.Join(dir, "catalog.json"), data, 0600))
		return nil
	}
	data, err := os.ReadFile(filepath.Join(dir, "requests.json"))
	require.NoError(t, err)
	var requests []clientSubmission
	require.NoError(t, common.Unmarshal(data, &requests))
	expected := len(projections) * 3
	for _, p := range projections {
		if p.State == "after" && p.Web.ModelName == "unlisted-4711" || p.State == "edit" && p.Source != "" {
			expected += 3 * 4
		}
	}
	require.Len(t, requests, expected)
	for _, p := range projections {
		for _, site := range []string{"web", "canvas", "studio"} {
			require.True(t, slices.ContainsFunc(requests, func(r clientSubmission) bool {
				return r.Site == site && r.State == p.State && r.Group == p.Group && r.Body["model"] == p.Web.ModelName
			}), "missing %s %s %s", site, p.State, p.Web.ModelName)
		}
	}
	return requests
}

// Run through real selection and conversion. The only image destination is a
// loopback recorder; it deliberately declines the request before settlement.
func replayClientSubmission(t *testing.T, user *model.User, input clientSubmission, status int) (int, map[string]any) {
	t.Helper()
	name, ok := input.Body["model"].(string)
	require.True(t, ok)
	require.Contains(t, []string{"/v1/images/generations", "/v1/videos"}, input.Path)
	wire := make(chan []byte, 2)
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		data, err := io.ReadAll(r.Body)
		if err != nil {
			t.Error(err)
		}
		wire <- data
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusUnprocessableEntity)
		_, _ = io.WriteString(w, `{"error":{"message":"fixture end"}}`)
	}))
	defer upstream.Close()
	engine := gin.New()
	var channelID int
	engine.POST(input.Path, func(c *gin.Context) {
		defer common.CleanupBodyStorage(c)
		common.SetContextKey(c, constant.ContextKeyUserId, user.Id)
		common.SetContextKey(c, constant.ContextKeyUserGroup, user.Group)
		common.SetContextKey(c, constant.ContextKeyUsingGroup, input.Group)
		common.SetContextKey(c, constant.ContextKeyTokenGroup, input.Group)
		c.Next()
	}, middleware.RouteTaskPluginEndpoint(), middleware.PrepareTaskPluginEndpoint(), middleware.Distribute(), func(c *gin.Context) {
		channelID = common.GetContextKeyInt(c, constant.ContextKeyChannelId)
		require.Equal(t, http.StatusNoContent, status, "unexpected selected route")
		require.NotEmpty(t, c.GetString(model.ContractVersionKey))
		require.True(t, model.IsChannelEnabledForGroupModel(input.Group, name, channelID))
		ch, err := model.GetChannelById(channelID, false)
		require.NoError(t, err)
		allowed, _ := model.ChannelSatisfiesFilters(ch, name, service.GetChannelConstraints(c).Filters)
		require.True(t, allowed)
		common.SetContextKey(c, constant.ContextKeyChannelBaseUrl, upstream.URL)
		if input.Path == "/v1/videos" {
			pinned := c.MustGet(jsplugin.ContextKeyPinnedEndpoint).(jsplugin.PinnedEndpoint)
			info := &relaycommon.RelayInfo{OriginModelName: name, TaskRelayInfo: &relaycommon.TaskRelayInfo{}, ChannelMeta: &relaycommon.ChannelMeta{ChannelBaseUrl: upstream.URL, UpstreamModelName: name}}
			require.NoError(t, helper.ModelMappedHelper(c, info, nil))
			adaptor := taskjsplugin.New(pinned.Plugin)
			adaptor.Init(info)
			require.Nil(t, adaptor.ValidateRequestAndSetAction(c, info))
			_, err = adaptor.ExtractUsageFactsValidated(c, info)
			require.NoError(t, err)
			body, err := adaptor.BuildRequestBody(c, info)
			require.NoError(t, err)
			data, err := io.ReadAll(body)
			require.NoError(t, err)
			wire <- data
		} else {
			request, err := helper.GetAndValidOpenAIImageRequest(c, relayconstant.RelayModeImagesGenerations)
			require.NoError(t, err)
			info := relaycommon.GenRelayInfoImage(c, request)
			var events []string
			info.Billing = &taskSubmissionTestBilling{events: &events}
			info.PriceData, err = helper.ModelPriceHelper(c, info, 0, nil)
			require.NoError(t, err)
			require.Equal(t, name, info.GetBillingModelName())
			apiErr := relay.ImageHelper(c, info)
			require.NotNil(t, apiErr)
			require.NotContains(t, events, "settle")
			require.Len(t, wire, 1, "%s %s: %v", input.Site, name, apiErr)
		}
		c.Status(http.StatusNoContent)
	})
	data, err := common.Marshal(input.Body)
	require.NoError(t, err)
	req := httptest.NewRequest(http.MethodPost, input.Path, bytes.NewReader(data))
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("X-Magi-Contract-Version", input.Version)
	req.Header.Set("X-Magi-Contract-Variant", input.Variant)
	rec := httptest.NewRecorder()
	engine.ServeHTTP(rec, req)
	require.Equal(t, status, rec.Code, "%s %s %s %s", input.Site, input.State, name, rec.Body.String())
	if status != http.StatusNoContent {
		require.Zero(t, channelID)
		require.Empty(t, wire)
		return 0, nil
	}
	require.Len(t, wire, 1)
	var payload map[string]any
	require.NoError(t, common.Unmarshal(<-wire, &payload))
	return channelID, payload
}

func TestModelContractClientReplay(t *testing.T) {
	user := replayAccount(t)
	const name = "unlisted-4711"
	const alias = "unlisted-4712"
	const source = "gpt-image-2.6"
	const group = "default"
	const price = `tier("request", fixed(0.1))`
	const transfer = "seedream-5-5"
	const transferPrice = `tier("output", fixed(0.165)) * image_count`
	withTieredBillingConfig(t, map[string]string{name: "tiered_expr", alias: "tiered_expr", transfer: "tiered_expr"}, map[string]string{name: price, alias: price, transfer: transferPrice})
	ch := model.Channel{Id: 901, Type: constant.ChannelTypeOpenAI, Key: "fixture", Models: name + "," + alias, Group: group, Status: common.ChannelStatusEnabled, ModelMapping: common.GetPointer(`{"unlisted-4711":"gpt-image-2.6","unlisted-4712":"gpt-image-2.6"}`)}
	require.NoError(t, model.DB.Create(&ch).Error)
	for _, id := range []string{name, alias} {
		require.NoError(t, model.DB.Create(&model.Model{ModelName: id, Tags: "@mr:catalog:v1=image", Endpoints: `["image-generation"]`}).Error)
		require.NoError(t, model.DB.Create(&model.Ability{Model: id, Group: group, ChannelId: ch.Id, Enabled: true}).Error)
	}
	// A higher priority provider that silently forces n=1 must never win a
	// batch. Keep it eligible for the subsequent single-image control.
	single := ch
	single.Id, single.Models = 904, name
	single.Priority = common.GetPointer(int64(80))
	single.ParamOverride = common.GetPointer(`{"operations":[{"mode":"set","path":"n","value":1}]}`)
	require.NoError(t, model.DB.Create(&single).Error)
	require.NoError(t, model.DB.Create(&model.Ability{Model: name, Group: group, ChannelId: single.Id, Priority: single.Priority, Enabled: true}).Error)
	const path = "/v1/images/generations"
	const target = "seedream-5.5-官转"
	shop := model.Channel{Id: 902, Type: constant.ChannelTypeAdvancedCustom, Key: "fixture", Models: transfer, Group: group, Status: common.ChannelStatusEnabled,
		ModelMapping: common.GetPointer(`{"seedream-5-5":"seedream-5.5-官转"}`)}
	shop.SetOtherSettings(dto.ChannelOtherSettings{AdvancedCustom: &dto.AdvancedCustomConfig{Routes: []dto.AdvancedCustomRoute{{IncomingPath: path, UpstreamPath: path}}}})
	require.NoError(t, model.DB.Create(&shop).Error)
	require.NoError(t, model.DB.Create(&model.Model{ModelName: transfer, Tags: "@mr:catalog:v1=image"}).Error)
	require.NoError(t, model.DB.Create(&model.Ability{Model: transfer, Group: group, ChannelId: shop.Id, Enabled: true}).Error)
	other := model.Channel{Id: 903, Type: constant.ChannelTypeNewAPI, Key: "fixture", Models: transfer, Group: "vip", Status: common.ChannelStatusEnabled}
	require.NoError(t, model.DB.Create(&other).Error)
	require.NoError(t, model.DB.Create(&model.Ability{Model: transfer, Group: "vip", ChannelId: other.Id, Enabled: true}).Error)
	model.InvalidatePricingCache()
	publish := func(outputs int, quality string) {
		declaration := `{"model_overrides":[{"model_id":"%s","capabilities":{"max_outputs":%d,"default_quality":"%s"}},{"model_id":"%s","capabilities":{"max_outputs":2,"default_quality":"low"}}]}`
		require.NoError(t, model.UpdateOption(console_setting.DocsConfigOption, fmt.Sprintf(declaration, name, outputs, quality, alias)))
	}
	publish(2, "low")
	before := projectClientCatalog(t, user, "before", group, name, alias)
	publish(1, "high")
	after := projectClientCatalog(t, user, "after", group, name, alias)
	require.NotEqual(t, before[0].Web.ModelContract.Version, after[0].Web.ModelContract.Version)
	require.Equal(t, before[1].Web.ModelContract, after[1].Web.ModelContract)
	media := projectClientCatalog(t, user, "transfer", group, transfer)
	edit := media[0]
	edit.State = "edit"
	var raster bytes.Buffer
	require.NoError(t, png.Encode(&raster, image.NewGray(image.Rect(0, 0, 1200, 800))))
	edit.Source = "data:image/png;base64," + base64.StdEncoding.EncodeToString(raster.Bytes())
	media = append(media, edit)
	variant := media[0].Web.ModelContract.Variants[0]
	require.Equal(t, "1K", variant.Capabilities.DefaultResolution)
	for _, tc := range []struct {
		w, h  int
		layer bool
		want  string
	}{{0, 0, false, "1K"}, {640, 480, false, "1K"}, {1200, 800, false, "1200x800"}, {1920, 1080, true, "1.5K"}, {2880, 2160, false, "2K"}} {
		request := map[string]any{"model": transfer, "prompt": "lamp"}
		if tc.w > 0 {
			var input bytes.Buffer
			require.NoError(t, png.Encode(&input, image.NewGray(image.Rect(0, 0, tc.w, tc.h))))
			request["image"] = "data:image/png;base64," + base64.StdEncoding.EncodeToString(input.Bytes())
		}
		if tc.layer {
			request["layer_decomposition"] = true
		}
		_, wire := replayClientSubmission(t, user, clientSubmission{Site: "direct", Path: path, Group: group, Version: media[0].Web.ModelContract.Version, Variant: variant.VariantID, Body: request}, http.StatusNoContent)
		require.Equal(t, tc.want, wire["resolution"], "%dx%d", tc.w, tc.h)
	}
	regular := projectClientCatalog(t, user, "normal", "vip", transfer)[0].Web.ModelContract
	require.Equal(t, 1, regular.Variants[0].Capabilities.MaxOutputs)
	require.Zero(t, regular.Variants[0].Capabilities.ReferenceImagePrice)
	require.NotEqual(t, regular.Version, media[0].Web.ModelContract.Version)
	replayClientSubmission(t, user, clientSubmission{Site: "direct", Path: path, Group: "vip", Version: regular.Version, Variant: regular.Variants[0].VariantID, Body: map[string]any{"model": transfer, "prompt": "lamp", "n": 2}}, 400)
	// Use the same public path even if the request omits both defaults. The
	// final DTO and reservation must not silently restore the factory ceilings.
	require.NoError(t, model.UpdateOption(console_setting.DocsConfigOption, `{"model_overrides":[{"model_id":"seedream-5-5","variants":[{"group":"default","capabilities":{"resolutions":["1K"],"default_resolution":"1K","max_layers":6}}]}]}`))
	narrowed := projectClientCatalog(t, user, "narrow", group, transfer)[0].Web.ModelContract
	q := clientSubmission{Site: "direct", Path: path, Version: narrowed.Version, Variant: narrowed.Variants[0].VariantID, Group: group, Body: map[string]any{"model": transfer, "image": "https://cdn.example.test/a.png", "layer_decomposition": true}}
	selected, body := replayClientSubmission(t, user, q, http.StatusNoContent)
	require.Equal(t, shop.Id, selected)
	require.Equal(t, "1K", body["resolution"])
	require.EqualValues(t, 6, body["provider_options"].(map[string]any)["layer_max_count"])
	q.Body["size"] = "2K"
	replayClientSubmission(t, user, q, http.StatusBadRequest)
	// A channel that only accepts tiers must not inherit the pixel encoder's
	// aspect presets, even through an opaque public name.
	const tierDeclaration = `{"model_overrides":[{"model_id":"unlisted-4712","capabilities":{"resolutions":["1K","2K"],"default_resolution":"2K","custom_pixels":false}}]}`
	require.NoError(t, model.UpdateOption(console_setting.DocsConfigOption, tierDeclaration))
	tier := projectClientCatalog(t, user, "tier", group, alias)
	tierContract := tier[0].Web.ModelContract
	require.Empty(t, tierContract.Variants[0].Capabilities.AspectRatios)
	tierInput := clientSubmission{Site: "direct", Path: path, Group: group, Version: tierContract.Version, Variant: tierContract.Variants[0].VariantID, Body: map[string]any{"model": alias, "prompt": "lamp"}}
	_, tierWire := replayClientSubmission(t, user, tierInput, http.StatusNoContent)
	require.Equal(t, "2K", tierWire["size"])
	tierInput.Body["resolution"] = "1K"
	_, tierWire = replayClientSubmission(t, user, tierInput, http.StatusNoContent)
	require.Equal(t, "1K", tierWire["size"])
	require.NotContains(t, tierWire, "resolution")
	delete(tierInput.Body, "resolution")
	tierInput.Body["size"] = "1200x800"
	replayClientSubmission(t, user, tierInput, http.StatusBadRequest)
	// Keep the public model unchanged. One path accepts a single exact raster,
	// the other can batch but accepts tiers only. Neither can do both.
	require.NoError(t, model.UpdateOption(console_setting.DocsConfigOption, `{"model_overrides":[{"model_id":"unlisted-4711","capabilities":{"max_outputs":2,"default_quality":"low"},"variants":[{"channel_id":901,"capabilities":{"custom_pixels":false,"resolutions":["1K","2K"],"default_resolution":"1K"}}]}]}`))
	mixed := projectClientCatalog(t, user, "mixed", group, name)
	combo := mixed[0].Web.ModelContract
	require.Len(t, combo.Variants, 1)
	input := clientSubmission{Site: "direct", Path: path, Group: group, Version: combo.Version, Variant: combo.Variants[0].VariantID, Body: map[string]any{"model": name, "prompt": "lamp", "size": "1280x720", "n": 1}}
	selected, body = replayClientSubmission(t, user, input, http.StatusNoContent)
	require.Equal(t, single.Id, selected)
	require.Equal(t, "1280x720", body["size"])
	input.Body["n"] = 2
	replayClientSubmission(t, user, input, http.StatusBadRequest)
	input.Body["size"] = "2K"
	selected, body = replayClientSubmission(t, user, input, http.StatusNoContent)
	require.Equal(t, ch.Id, selected)
	require.EqualValues(t, 2, body["n"])
	require.Equal(t, "2K", body["size"])
	input.Body["size"] = "4K"
	replayClientSubmission(t, user, input, http.StatusBadRequest)
	requests := exchangeClientCatalog(t, append(append(append(append(before, after...), media...), tier...), mixed...))
	for _, r := range requests {
		if r.State != "mixed" {
			continue
		}
		id, wire := replayClientSubmission(t, user, r, http.StatusNoContent)
		require.Equal(t, ch.Id, id)
		require.EqualValues(t, 2, wire["n"])
		require.Equal(t, "1K", wire["size"])
		require.NotContains(t, wire, "aspect_ratio")
		t.Logf("%s mixed batch uses #%d size=%s n=%v", r.Site, id, wire["size"], wire["n"])
	}
	require.NoError(t, model.UpdateOption(console_setting.DocsConfigOption, tierDeclaration))
	for _, r := range requests {
		if r.State != "tier" {
			continue
		}
		id, wire := replayClientSubmission(t, user, r, http.StatusNoContent)
		require.Equal(t, ch.Id, id)
		require.Equal(t, "2K", wire["size"])
		require.NotContains(t, wire, "aspect_ratio")
	}
	publish(1, "high")
	if len(requests) == 0 {
		return
	}
	for _, site := range []string{"web", "canvas", "studio"} {
		for _, pair := range []struct {
			id      string
			channel int
		}{{name, single.Id}, {transfer, shop.Id}} {
			var prompts []string
			for _, r := range requests {
				if r.Site != site || r.Body["model"] != pair.id || r.State != fmt.Sprintf("series-%d", len(prompts)) {
					continue
				}
				id, wire := replayClientSubmission(t, user, r, http.StatusNoContent)
				require.Equal(t, pair.channel, id)
				require.EqualValues(t, 1, wire["n"])
				if pair.id == transfer {
					require.True(t, wire["image"] == edit.Source)
					require.Equal(t, "1200x800", wire["resolution"])
				} else {
					require.Equal(t, "high", wire["quality"])
				}
				prompts = append(prompts, wire["prompt"].(string))
			}
			require.Equal(t, []string{"same blue cup\nfront", "same blue cup\nside", "same blue cup\ntop", "same blue cup\ndetail"}, prompts)
			t.Logf("series %s: %d independent submissions, channel #%d, n=1", site, len(prompts), pair.channel)
		}
	}
	for _, r := range requests {
		if r.State == "edit" {
			id, wire := replayClientSubmission(t, user, r, http.StatusNoContent)
			require.Equal(t, shop.Id, id)
			require.Equal(t, target, wire["model"])
			require.Equal(t, "1200x800", wire["resolution"])
			require.NotContains(t, wire, "size")
			require.True(t, wire["image"] == edit.Source)
			require.EqualValues(t, 2, wire["n"])
			t.Logf("edit %s %s #%d upstream=%s n=2 resolution=1200x800", r.Site, transfer, id, target)
			continue
		}
		if r.State != "transfer" {
			continue
		}
		require.Equal(t, variant.VariantID, r.Variant)
		id, wire := replayClientSubmission(t, user, r, http.StatusNoContent)
		require.Equal(t, shop.Id, id)
		require.Equal(t, target, wire["model"])
		require.Equal(t, "1024x1024", wire["resolution"], "unmeasured remote references keep the 1K default")
		require.NotContains(t, wire, "size")
		require.Len(t, wire["images"], 14)
		require.EqualValues(t, 16, wire["n"])
		r.Body = maps.Clone(r.Body)
		r.Body["n"] = 17
		replayClientSubmission(t, user, r, http.StatusBadRequest)
	}
	for _, state := range []string{"before", "after"} {
		outputs, quality := 2, "low"
		if state == "after" {
			outputs, quality = 1, "high"
		}
		publish(outputs, quality)
		for _, r := range requests {
			if r.State != state {
				if state == "after" && r.State == "before" && r.Body["model"] == name {
					replayClientSubmission(t, user, r, http.StatusConflict)
				}
				continue
			}
			id, wire := replayClientSubmission(t, user, r, http.StatusNoContent)
			if state == "after" && r.Body["model"] == name {
				require.Equal(t, single.Id, id)
			} else {
				require.Equal(t, ch.Id, id)
			}
			require.Equal(t, source, wire["model"])
			if r.Body["model"] == alias {
				require.Equal(t, "low", wire["quality"])
				continue
			}
			require.Equal(t, quality, wire["quality"])
			require.EqualValues(t, outputs, wire["n"])
			t.Logf("%s %s %s #%d upstream=%s n=%d quality=%s", state, r.Site, name, id, source, outputs, quality)
			r.Body = maps.Clone(r.Body)
			r.Body["n"] = outputs + 1
			replayClientSubmission(t, user, r, http.StatusBadRequest)
		}
	}
}
