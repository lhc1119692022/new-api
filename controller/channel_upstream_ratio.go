package controller

import (
	"context"
	"errors"
	"io"
	"math"
	"net/http"
	"net/url"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/QuantumNous/new-api/service"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"github.com/gin-gonic/gin"
)

type fetchChannelUpstreamRatiosRequest struct {
	ChannelID          int               `json:"channel_id"`
	Type               int               `json:"type"`
	BaseURL            *string           `json:"base_url"`
	Proxy              *string           `json:"proxy"`
	IncludeModelPrices bool              `json:"include_model_prices"`
	Models             []string          `json:"models"`
	ModelMapping       map[string]string `json:"model_mapping"`
	UpstreamGroupName  *string           `json:"upstream_group_name"`
	UpstreamGroupRatio *float64          `json:"upstream_group_ratio"`
	discoverGroups     bool
	selection          *upstreamPriceSelection
}

// Internal to catalogue review. A normal channel sync or HTTP request must
// not inherit a shortlist, a purchase exclusion or a proposed alias.
type upstreamPriceSelection struct {
	priority   int // zero selects all tiers
	priorities map[string]int
	// Public name or terminal ID to excluded purchase groups; empty means all.
	excluded map[string][]string
}

func (s upstreamPriceSelection) excludes(name, group string) bool {
	groups, restricted := s.excluded[name]
	return restricted && (len(groups) == 0 || group == "" || group == "auto" || group == "all" || slices.Contains(groups, group))
}

type UpstreamGroupRatioOption struct {
	Group       string  `json:"group"`
	GroupID     int64   `json:"group_id,omitempty"`
	Ratio       float64 `json:"ratio"`
	Description string  `json:"description,omitempty"`
}

type fetchChannelUpstreamRatiosResponse struct {
	Supported         bool                                            `json:"supported"`
	Source            string                                          `json:"source,omitempty"`
	Groups            []UpstreamGroupRatioOption                      `json:"groups"`
	ModelPrices       map[string]operation_setting.UpstreamModelPrice `json:"model_prices"`
	UnsupportedModels []string                                        `json:"unsupported_models"`
}

func buildUpstreamPricingCandidateURLs(rawBaseURL string) ([]string, error) {
	trimmed := strings.TrimRight(strings.TrimSpace(rawBaseURL), "/")
	if trimmed == "" {
		return nil, common.NewMessage("Base URL is required to fetch upstream group ratios")
	}
	parsed, err := url.Parse(trimmed)
	if err != nil || parsed.Hostname() == "" || parsed.User != nil || (parsed.Scheme != "http" && parsed.Scheme != "https") {
		return nil, common.NewMessage("Invalid upstream base URL")
	}

	basePath := strings.TrimRight(parsed.EscapedPath(), "/")
	for _, suffix := range []string{"/v1beta", "/v1"} {
		if strings.HasSuffix(strings.ToLower(basePath), suffix) {
			basePath = strings.TrimRight(basePath[:len(basePath)-len(suffix)], "/")
			break
		}
	}

	origin := parsed.Scheme + "://" + parsed.Host
	candidates := make([]string, 0, 2)
	if basePath != "" {
		candidates = append(candidates, origin+basePath+"/api/pricing")
	}
	candidates = append(candidates, origin+"/api/pricing")
	return candidates, nil
}

type upstreamPricingEnvelope struct {
	Success     *bool                        `json:"success"`
	GroupRatio  map[string]*float64          `json:"group_ratio"`
	UsableGroup map[string]common.RawMessage `json:"usable_group"`
	Data        common.RawMessage            `json:"data"`
}

func (payload upstreamPricingEnvelope) groups() []UpstreamGroupRatioOption {
	groups := make([]UpstreamGroupRatioOption, 0, len(payload.GroupRatio))
	for rawName, value := range payload.GroupRatio {
		name := strings.TrimSpace(rawName)
		if name == "" || name == "auto" || value == nil {
			continue
		}
		ratio := *value
		if math.IsNaN(ratio) || math.IsInf(ratio, 0) || ratio < 0 || ratio > dto.MaxUpstreamGroupRatio {
			continue
		}
		// Group descriptions are optional. A nested description (Kazang) must
		// not invalidate the model prices or supply a missing multiplier.
		var description string
		if raw := payload.UsableGroup[rawName]; len(raw) != 0 && common.Unmarshal(raw, &description) != nil {
			var group struct {
				Desc string `json:"desc"`
			}
			if common.Unmarshal(raw, &group) == nil {
				description = group.Desc
			}
		}
		groups = append(groups, UpstreamGroupRatioOption{
			Group:       name,
			Ratio:       ratio,
			Description: strings.TrimSpace(description),
		})
	}
	slices.SortFunc(groups, func(a, b UpstreamGroupRatioOption) int {
		if a.Group != b.Group {
			if a.Group == "default" {
				return -1
			}
			if b.Group == "default" {
				return 1
			}
		}
		return strings.Compare(a.Group, b.Group)
	})
	return groups
}

// A catalogue is shared only across channels with the same public lookup
// target and transport. Model aliases and group selection are applied later.
type upstreamPricingSource struct {
	endpoint string
	fallback string
	proxy    string
	protocol string
	shards   int
	insecure bool
	// Price lookups using the saved name must not consume a different
	// group's offers if the old name was reassigned before ratio detection.
	groupID   int64
	groupName string
}

type upstreamPricingCatalog struct {
	source      string
	groups      []UpstreamGroupRatioOption
	groupModels map[string]map[string]struct{}
	rows        map[string][]common.RawMessage
	fields      map[string]map[string]common.RawMessage
	plaza       map[string][]plazaOffer
}

func (catalog *upstreamPricingCatalog) indexPricingGroupModels(raw common.RawMessage) {
	if len(raw) == 0 {
		return
	}
	var items []struct {
		ModelName    string   `json:"model_name"`
		EnableGroups []string `json:"enable_groups"`
	}
	if err := common.Unmarshal(raw, &items); err != nil {
		return
	}
	groupModels := make(map[string]map[string]struct{})
	for _, item := range items {
		modelName := strings.TrimSpace(item.ModelName)
		if modelName == "" {
			continue
		}
		for _, rawGroup := range item.EnableGroups {
			groupName := strings.TrimSpace(rawGroup)
			if groupName == "" {
				continue
			}
			if groupModels[groupName] == nil {
				groupModels[groupName] = make(map[string]struct{})
			}
			groupModels[groupName][modelName] = struct{}{}
		}
	}
	if len(groupModels) > 0 {
		catalog.groupModels = groupModels
	}
}

var errUpstreamPricingBlocked = common.NewMessage("Request blocked by SSRF protection")
var errUpstreamGroupUnmatched = errors.New("upstream group binding does not match the catalogue")

func modelPlazaURL(pricingURL string) string {
	return strings.TrimSuffix(pricingURL, "/pricing") + "/v1/model-plaza"
}

func (req *fetchChannelUpstreamRatiosRequest) resolveSource(existing *model.Channel) (upstreamPricingSource, error) {
	var source upstreamPricingSource
	var channelSettings dto.ChannelSettings
	baseURL := ""
	if existing != nil {
		if existing.Setting != nil && *existing.Setting != "" && common.UnmarshalJsonStr(*existing.Setting, &channelSettings) != nil {
			return source, common.NewMessage("Invalid parameters")
		}
		if existing.BaseURL != nil {
			baseURL = strings.TrimSpace(*existing.BaseURL)
		}
		if req.Type == 0 {
			req.Type = existing.Type
		}
		if req.Models == nil {
			req.Models = existing.GetModels()
		}
		if req.IncludeModelPrices && req.ModelMapping == nil && strings.TrimSpace(existing.GetModelMapping()) != "" {
			if common.UnmarshalJsonStr(existing.GetModelMapping(), &req.ModelMapping) != nil {
				return source, common.NewMessage("Invalid model mapping format")
			}
		}
	}
	useBinding := channelSettings.UpstreamGroupID != nil || channelSettings.UpstreamGroupSource != ""
	if req.UpstreamGroupName == nil {
		name := channelSettings.UpstreamGroupName
		req.UpstreamGroupName = &name
		if req.UpstreamGroupRatio == nil {
			req.UpstreamGroupRatio = channelSettings.UpstreamGroupRatio
		}
	}
	if req.BaseURL != nil && (req.IncludeModelPrices || strings.TrimSpace(*req.BaseURL) != "") {
		baseURL = strings.TrimSpace(*req.BaseURL)
	}
	if req.IncludeModelPrices && (baseURL == "" || operation_setting.NormalizeUpstreamSiteKey(baseURL) == operation_setting.NormalizeUpstreamSiteKey(constant.GetChannelBaseURL(req.Type))) {
		return source, nil
	}
	if baseURL == "" {
		baseURL = strings.TrimSpace(constant.GetChannelBaseURL(req.Type))
	}
	if req.Proxy != nil {
		trimmedProxy := strings.TrimSpace(*req.Proxy)
		if trimmedProxy != "" {
			if err := service.ValidateProxyURL(trimmedProxy); err != nil {
				return source, common.NewMessage("Invalid channel proxy")
			}
		}
		channelSettings.Proxy = trimmedProxy
	}

	candidates, err := buildUpstreamPricingCandidateURLs(baseURL)
	if err != nil {
		return source, err
	}

	// The inference host is not the console. Its anonymous catalogue has
	// different prices even when the public catalogue revision is identical.
	if !useBinding && (strings.TrimRight(baseURL, "/") == holoGateway || candidates[0] == holoCatalog) {
		return source, nil
	}
	source.endpoint = candidates[0]
	if useBinding && (!req.discoverGroups || channelSettings.UpstreamGroupSource == modelPlazaURL(source.endpoint)) {
		// Never fetch a URL supplied by the binding. Re-derive the public
		// endpoint from the channel, and do not fall back across catalogues.
		source.endpoint = modelPlazaURL(source.endpoint)
		if channelSettings.ValidateUpstreamGroupRatio() != nil || channelSettings.UpstreamGroupSource != source.endpoint {
			return upstreamPricingSource{}, errUpstreamGroupUnmatched
		}
		if req.IncludeModelPrices {
			source.groupID = *channelSettings.UpstreamGroupID
			source.groupName = strings.TrimSpace(*req.UpstreamGroupName)
		}
	} else if req.IncludeModelPrices && source.endpoint == "https://api.yy2img.ai/api/pricing" && slices.ContainsFunc(req.Models, func(name string) bool {
		upstream, cyclic := model.FollowChannelModelMapping(req.ModelMapping, strings.TrimSpace(name))
		return !cyclic && isYY2VideoDeal(upstream)
	}) {
		// The video wallet has a separate catalogue; leave unrelated channels
		// (including image-only channels at the same host) on their own path.
		source.endpoint = videoCatalogYY2
	} else if len(candidates) > 1 {
		source.fallback = candidates[1]
	}
	if channelSettings.Proxy != "" {
		source.proxy = channelSettings.Proxy
		source.protocol = channelSettings.HTTPProtocol
		source.shards = channelSettings.HTTP2ConnectionShards
		source.insecure = channelSettings.TLSInsecureSkipVerify
	}
	return source, nil
}

// The request uses the public pricing endpoints only, with no relay credentials.
func (source upstreamPricingSource) fetch(ctx context.Context, fetchModels bool) (upstreamPricingCatalog, error) {
	var result upstreamPricingCatalog
	if source.endpoint == "" {
		return result, nil
	}
	candidates := []string{source.endpoint}
	if source.fallback != "" {
		candidates = append(candidates, source.fallback)
	}
	pinnedPlaza := strings.HasSuffix(source.endpoint, "/api/v1/model-plaza")
	pinnedYY2 := source.endpoint == videoCatalogYY2
	var client http.Client
	if source.proxy != "" {
		channelSettings := dto.ChannelSettings{HTTPProtocol: source.protocol, HTTP2ConnectionShards: source.shards, TLSInsecureSkipVerify: source.insecure}
		sharedClient, proxyErr := service.GetHttpClientWithProxySettings(source.proxy, channelSettings)
		if proxyErr != nil {
			return result, common.NewMessage("Invalid channel proxy")
		}
		client = *sharedClient
	} else {
		client = *service.GetSSRFProtectedHTTPClient()
	}
	client.CheckRedirect = func(next *http.Request, via []*http.Request) error {
		if pinnedPlaza || pinnedYY2 || len(via) >= 10 || next.URL.User != nil || !sameTaskMediaOrigin(via[0].URL, next.URL) {
			return http.ErrUseLastResponse
		}
		return service.ValidateSSRFProtectedFetchURL(next.URL.String())
	}
	ctx, cancel := context.WithTimeout(ctx, time.Duration(defaultTimeoutSeconds)*time.Second)
	defer cancel()

	if !pinnedPlaza && !pinnedYY2 {
		for _, pricingURL := range candidates {
			if fetchModels {
				candidates = append(candidates, strings.TrimSuffix(pricingURL, "/pricing")+"/ratio_config")
			}
			candidates = append(candidates, modelPlazaURL(pricingURL))
		}
	}
	var fetchErr error
	for _, candidateURL := range candidates {
		if ctx.Err() != nil {
			return result, ctx.Err()
		}
		if result.source != "" && candidateURL != strings.TrimSuffix(result.source, "/pricing")+"/ratio_config" {
			continue
		}
		if validateErr := service.ValidateSSRFProtectedFetchURL(candidateURL); validateErr != nil {
			return result, errUpstreamPricingBlocked
		}
		httpReq, reqErr := http.NewRequestWithContext(ctx, http.MethodGet, candidateURL, nil)
		if reqErr != nil {
			fetchErr = reqErr
			continue
		}
		httpReq.Header.Set("Accept", "application/json")
		resp, doErr := client.Do(httpReq)
		if doErr != nil {
			fetchErr = doErr
			continue
		}
		bodyBytes, readErr := io.ReadAll(io.LimitReader(resp.Body, maxRatioConfigBytes+1))
		resp.Body.Close()
		if readErr != nil || resp.StatusCode >= http.StatusInternalServerError || resp.StatusCode == http.StatusTooManyRequests || len(bodyBytes) > maxRatioConfigBytes {
			fetchErr = errors.New("upstream price list unavailable")
			continue
		}
		if resp.StatusCode != http.StatusOK {
			continue
		}
		if pinnedYY2 {
			if result.indexYY2VideoPrices(bodyBytes) {
				result.source = candidateURL
			}
			return result, nil
		}
		if strings.HasSuffix(candidateURL, "/v1/model-plaza") {
			if result.indexModelPlaza(bodyBytes) {
				result.source = candidateURL
				if source.groupID != 0 && !slices.ContainsFunc(result.groups, func(opt UpstreamGroupRatioOption) bool {
					return opt.GroupID == source.groupID && opt.Group == source.groupName
				}) {
					return upstreamPricingCatalog{}, errUpstreamGroupUnmatched
				}
				// A fallback or redirected catalogue is a valid legacy lookup,
				// but cannot identify a binding for the configured base path.
				if !pinnedPlaza && (candidateURL != modelPlazaURL(source.endpoint) || resp.Request.URL.String() != candidateURL) {
					for i := range result.groups {
						result.groups[i].GroupID = 0
					}
				}
				return result, nil
			}
			continue
		}
		var payload upstreamPricingEnvelope
		if err := common.Unmarshal(bodyBytes, &payload); err != nil || (payload.Success != nil && !*payload.Success) {
			continue
		}
		if groups := payload.groups(); len(groups) > 0 && result.groups == nil {
			result.groups = groups
			result.source = candidateURL
			result.indexPricingGroupModels(payload.Data)
		}
		if fetchModels && result.indexModelPrices(payload.Data) {
			result.source = candidateURL
			return result, nil
		}
		if !fetchModels && len(result.groups) > 0 {
			return result, nil
		}
	}
	if pinnedPlaza && fetchErr == nil {
		return result, errUpstreamGroupUnmatched
	}
	return result, fetchErr
}

func FetchChannelUpstreamRatios(c *gin.Context) {
	var req fetchChannelUpstreamRatiosRequest
	if err := c.ShouldBindJSON(&req); err != nil || req.ChannelID < 0 {
		common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage("Invalid parameters"))
		return
	}
	var existing *model.Channel
	if req.ChannelID > 0 {
		var err error
		existing, err = model.GetChannelById(req.ChannelID, false)
		if err != nil {
			common.ApiError(c, err)
			return
		}
	}
	req.discoverGroups = !req.IncludeModelPrices
	source, err := req.resolveSource(existing)
	if err != nil {
		common.ApiErrorStatus(c, http.StatusBadRequest, err)
		return
	}
	fetchModels := req.IncludeModelPrices && len(req.Models) > 0
	catalog, err := source.fetch(c.Request.Context(), fetchModels)
	if errors.Is(err, errUpstreamPricingBlocked) {
		common.ApiErrorStatus(c, http.StatusForbidden, err)
		return
	}
	if _, invalid := err.(*common.Message); invalid {
		common.ApiErrorStatus(c, http.StatusBadRequest, err)
		return
	}
	if fetchModels && err != nil && catalog.source == "" {
		common.ApiErrorStatus(c, http.StatusBadGateway, common.NewMessage("Failed to fetch upstream prices"))
		return
	}
	result := fetchChannelUpstreamRatiosResponse{
		Supported:         len(catalog.groups) > 0,
		Source:            catalog.source,
		Groups:            append([]UpstreamGroupRatioOption{}, catalog.groups...),
		ModelPrices:       map[string]operation_setting.UpstreamModelPrice{},
		UnsupportedModels: []string{},
	}
	if fetchModels {
		list := catalog.discoverChannelPrices(req)
		result.ModelPrices = list.UpstreamPrices
		result.UnsupportedModels = list.UnsupportedModels
	}
	common.ApiSuccess(c, result)
}

type channelUpstreamRatioCheckOutcome struct {
	ChannelID         int      `json:"channel_id"`
	ChannelName       string   `json:"channel_name"`
	Status            string   `json:"status"`
	Updated           bool     `json:"updated"`
	PreviousRatio     *float64 `json:"previous_ratio,omitempty"`
	CurrentRatio      *float64 `json:"current_ratio,omitempty"`
	UpstreamGroupName string   `json:"upstream_group_name,omitempty"`
	LastCheckTime     int64    `json:"last_check_time"`
	Setting           string   `json:"setting,omitempty"`
	Settings          string   `json:"settings,omitempty"`
}

func channelCandidateUpstreamModels(channel *model.Channel) map[string]struct{} {
	if channel == nil {
		return nil
	}
	models := make(map[string]struct{})
	for _, rawModel := range channel.GetModels() {
		name := strings.TrimSpace(rawModel)
		if name != "" {
			models[name] = struct{}{}
		}
	}
	for _, target := range normalizeChannelModelMapping(channel) {
		name := strings.TrimSpace(target)
		if name != "" {
			models[name] = struct{}{}
		}
	}
	return models
}

func matchUpstreamGroupOption(catalog upstreamPricingCatalog, channel *model.Channel, setting dto.ChannelSettings) (UpstreamGroupRatioOption, bool) {
	groups := catalog.groups
	if setting.UpstreamGroupID != nil || setting.UpstreamGroupSource != "" {
		if setting.ValidateUpstreamGroupRatio() != nil || setting.UpstreamGroupSource != catalog.source {
			return UpstreamGroupRatioOption{}, false
		}
		for _, opt := range groups {
			if opt.GroupID == *setting.UpstreamGroupID {
				return opt, true
			}
		}
		return UpstreamGroupRatioOption{}, false
	}
	currentRatio := setting.UpstreamGroupRatio
	trimmedGroup := strings.TrimSpace(setting.UpstreamGroupName)
	if trimmedGroup != "" {
		for _, opt := range groups {
			if opt.Group == trimmedGroup {
				return opt, true
			}
		}
		return UpstreamGroupRatioOption{}, false
	}
	if len(groups) == 1 {
		return groups[0], true
	}
	if currentRatio == nil {
		return UpstreamGroupRatioOption{}, false
	}
	candidates := groups
	if channel != nil && len(catalog.groupModels) > 0 {
		channelModels := channelCandidateUpstreamModels(channel)
		if len(channelModels) > 0 {
			filtered := make([]UpstreamGroupRatioOption, 0, len(groups))
			for _, opt := range groups {
				groupModels := catalog.groupModels[opt.Group]
				if len(groupModels) == 0 {
					continue
				}
				for modelName := range channelModels {
					if _, ok := groupModels[modelName]; ok {
						filtered = append(filtered, opt)
						break
					}
				}
			}
			if len(filtered) == 0 {
				return UpstreamGroupRatioOption{}, false
			}
			candidates = filtered
		}
	}
	var matched UpstreamGroupRatioOption
	found := false
	for _, opt := range candidates {
		if !nearlyEqual(opt.Ratio, *currentRatio) {
			continue
		}
		if found {
			return UpstreamGroupRatioOption{}, false
		}
		matched = opt
		found = true
	}
	return matched, found
}

func applyUpstreamRatioCatalogCheck(channel *model.Channel, catalog upstreamPricingCatalog, fetchErr error, now int64) (channelUpstreamRatioCheckOutcome, bool, error) {
	channelSetting := channel.GetSetting()
	otherSettings := channel.GetOtherSettings()
	otherSettings.UpstreamRatioUpdateLastCheckTime = now

	outcome := channelUpstreamRatioCheckOutcome{
		ChannelID:         channel.Id,
		ChannelName:       channel.Name,
		UpstreamGroupName: strings.TrimSpace(channelSetting.UpstreamGroupName),
		LastCheckTime:     now,
	}
	if channelSetting.UpstreamGroupRatio != nil {
		prev := *channelSetting.UpstreamGroupRatio
		outcome.CurrentRatio = &prev
	}

	settingChanged := false
	switch {
	case errors.Is(fetchErr, errUpstreamGroupUnmatched):
		otherSettings.UpstreamRatioUpdateLastStatus = dto.UpstreamRatioUpdateStatusUnmatched
	case fetchErr != nil && len(catalog.groups) == 0:
		if errors.Is(fetchErr, errUpstreamPricingBlocked) {
			otherSettings.UpstreamRatioUpdateLastStatus = dto.UpstreamRatioUpdateStatusUnsupported
		} else {
			otherSettings.UpstreamRatioUpdateLastStatus = dto.UpstreamRatioUpdateStatusUnreachable
		}
	case len(catalog.groups) == 0:
		otherSettings.UpstreamRatioUpdateLastStatus = dto.UpstreamRatioUpdateStatusUnsupported
	default:
		opt, matched := matchUpstreamGroupOption(catalog, channel, channelSetting)
		if !matched {
			otherSettings.UpstreamRatioUpdateLastStatus = dto.UpstreamRatioUpdateStatusUnmatched
		} else {
			nextRatio := math.Round(opt.Ratio*1e6) / 1e6
			if strings.TrimSpace(channelSetting.UpstreamGroupName) != opt.Group {
				channelSetting.UpstreamGroupName = opt.Group
				settingChanged = true
			}
			if channelSetting.UpstreamGroupRatio == nil || !nearlyEqual(*channelSetting.UpstreamGroupRatio, nextRatio) {
				if channelSetting.UpstreamGroupRatio != nil {
					prev := *channelSetting.UpstreamGroupRatio
					otherSettings.UpstreamRatioUpdatePreviousRatio = &prev
					outcome.PreviousRatio = &prev
				} else {
					otherSettings.UpstreamRatioUpdatePreviousRatio = nil
				}
				channelSetting.UpstreamGroupRatio = &nextRatio
				otherSettings.UpstreamRatioUpdateLastStatus = dto.UpstreamRatioUpdateStatusUpdated
				otherSettings.UpstreamRatioUpdateLastUpdatedAt = now
				outcome.Updated = true
				settingChanged = true
			} else {
				otherSettings.UpstreamRatioUpdateLastStatus = dto.UpstreamRatioUpdateStatusOK
			}
			outcome.UpstreamGroupName = opt.Group
			outcome.CurrentRatio = &nextRatio
		}
	}

	outcome.Status = otherSettings.UpstreamRatioUpdateLastStatus
	// Do not roll back a manual switch, source change, or disabled check
	// made while the public catalogue was being fetched.
	previousSetting, previousOtherSettings := channel.Setting, channel.OtherSettings
	channel.SetOtherSettings(otherSettings)
	updates := map[string]any{
		"settings": channel.OtherSettings,
	}
	if settingChanged {
		channel.SetSetting(channelSetting)
		updates["setting"] = channel.Setting
		if channel.Setting != nil {
			outcome.Setting = *channel.Setting
		}
	}
	outcome.Settings = channel.OtherSettings
	query := model.DB.Model(&model.Channel{}).Where("id = ?", channel.Id)
	if channelSetting.UpstreamGroupID != nil || channelSetting.UpstreamGroupSource != "" {
		query = query.Where(map[string]any{"setting": previousSetting, "settings": previousOtherSettings, "base_url": channel.BaseURL, "type": channel.Type})
	}
	result := query.Updates(updates)
	if result.Error != nil {
		return outcome, false, result.Error
	}
	if result.RowsAffected == 0 && settingChanged {
		channel.Setting, channel.OtherSettings = previousSetting, previousOtherSettings
		return channelUpstreamRatioCheckOutcome{ChannelID: channel.Id, ChannelName: channel.Name, Status: dto.UpstreamRatioUpdateStatusUnmatched}, false, nil
	}
	if settingChanged {
		model.BumpSyncTopic(model.SyncTopicChannels)
	}
	return outcome, settingChanged, nil
}

func checkChannelUpstreamRatioOnce(ctx context.Context, channel *model.Channel, force bool) (channelUpstreamRatioCheckOutcome, bool, error) {
	now := common.GetTimestamp()
	otherSettings := channel.GetOtherSettings()
	if !force {
		minInterval := getUpstreamModelUpdateMinCheckIntervalSeconds()
		if otherSettings.UpstreamRatioUpdateLastCheckTime > 0 && now-otherSettings.UpstreamRatioUpdateLastCheckTime < minInterval {
			return channelUpstreamRatioCheckOutcome{
				ChannelID:         channel.Id,
				ChannelName:       channel.Name,
				Status:            otherSettings.UpstreamRatioUpdateLastStatus,
				UpstreamGroupName: strings.TrimSpace(channel.GetSetting().UpstreamGroupName),
				LastCheckTime:     otherSettings.UpstreamRatioUpdateLastCheckTime,
			}, false, nil
		}
	}
	var req fetchChannelUpstreamRatiosRequest
	source, err := req.resolveSource(channel)
	if err != nil {
		if !errors.Is(err, errUpstreamGroupUnmatched) {
			err = errUpstreamPricingBlocked
		}
		return applyUpstreamRatioCatalogCheck(channel, upstreamPricingCatalog{}, err, now)
	}
	catalog, fetchErr := source.fetch(ctx, false)
	return applyUpstreamRatioCatalogCheck(channel, catalog, fetchErr, now)
}

func checkChannelsUpstreamRatiosBatch(ctx context.Context, channels []*model.Channel, force bool) (checked, updated, undetectable int, settingChangedAny bool) {
	if len(channels) == 0 {
		return 0, 0, 0, false
	}
	now := common.GetTimestamp()
	minInterval := getUpstreamModelUpdateMinCheckIntervalSeconds()
	sources := make(map[upstreamPricingSource][]*model.Channel)
	immediate := make(map[*model.Channel]error)

	for _, ch := range channels {
		if ch == nil {
			continue
		}
		if !force {
			other := ch.GetOtherSettings()
			if other.UpstreamRatioUpdateLastCheckTime > 0 && now-other.UpstreamRatioUpdateLastCheckTime < minInterval {
				continue
			}
		}
		var req fetchChannelUpstreamRatiosRequest
		source, err := req.resolveSource(ch)
		if err != nil {
			if !errors.Is(err, errUpstreamGroupUnmatched) {
				err = errUpstreamPricingBlocked
			}
			immediate[ch] = err
			continue
		}
		sources[source] = append(sources[source], ch)
	}

	recordOutcome := func(outcome channelUpstreamRatioCheckOutcome, changed bool, err error) {
		if err != nil {
			common.SysLog(common.LogText("upstream ratio update persist failed: channel_id=%d err=%v", outcome.ChannelID, err))
			return
		}
		checked++
		if changed {
			settingChangedAny = true
		}
		if outcome.Updated {
			updated++
		} else if outcome.Status == dto.UpstreamRatioUpdateStatusUnsupported ||
			outcome.Status == dto.UpstreamRatioUpdateStatusUnmatched ||
			outcome.Status == dto.UpstreamRatioUpdateStatusUnreachable {
			undetectable++
		}
	}

	for ch, sourceErr := range immediate {
		outcome, changed, err := applyUpstreamRatioCatalogCheck(ch, upstreamPricingCatalog{}, sourceErr, now)
		recordOutcome(outcome, changed, err)
	}

	type batchResult struct {
		catalog  upstreamPricingCatalog
		fetchErr error
		channels []*model.Channel
	}
	sourceList := make([]upstreamPricingSource, 0, len(sources))
	channelGroups := make([][]*model.Channel, 0, len(sources))
	for source, group := range sources {
		sourceList = append(sourceList, source)
		channelGroups = append(channelGroups, group)
	}
	results := make([]batchResult, len(sourceList))
	slots := make(chan struct{}, maxConcurrentFetches)
	var workers sync.WaitGroup
	for i := range sourceList {
		if ctx != nil && ctx.Err() != nil {
			break
		}
		slots <- struct{}{}
		workers.Go(func() {
			defer func() { <-slots }()
			fetchCtx := ctx
			if fetchCtx == nil {
				fetchCtx = context.Background()
			}
			catalog, err := sourceList[i].fetch(fetchCtx, false)
			results[i] = batchResult{catalog: catalog, fetchErr: err, channels: channelGroups[i]}
		})
	}
	workers.Wait()

	for _, res := range results {
		for _, ch := range res.channels {
			if ctx != nil && ctx.Err() != nil {
				return checked, updated, undetectable, settingChangedAny
			}
			outcome, changed, err := applyUpstreamRatioCatalogCheck(ch, res.catalog, res.fetchErr, now)
			recordOutcome(outcome, changed, err)
		}
	}
	return checked, updated, undetectable, settingChangedAny
}

func DetectChannelUpstreamRatio(c *gin.Context) {
	var req struct {
		ID int `json:"id"`
	}
	if err := c.ShouldBindJSON(&req); err != nil || req.ID <= 0 {
		common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage("Invalid parameters"))
		return
	}
	channel, err := model.GetChannelById(req.ID, false)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	outcome, changed, err := checkChannelUpstreamRatioOnce(c.Request.Context(), channel, true)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	if changed {
		refreshChannelRuntimeCache()
	}
	common.ApiSuccess(c, outcome)
}
