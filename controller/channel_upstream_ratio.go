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
}

type UpstreamGroupRatioOption struct {
	Group       string  `json:"group"`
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
	Success     *bool               `json:"success"`
	GroupRatio  map[string]*float64 `json:"group_ratio"`
	UsableGroup map[string]string   `json:"usable_group"`
	Data        common.RawMessage   `json:"data"`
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
		groups = append(groups, UpstreamGroupRatioOption{
			Group:       name,
			Ratio:       ratio,
			Description: strings.TrimSpace(payload.UsableGroup[name]),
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
}

type upstreamPricingCatalog struct {
	source string
	groups []UpstreamGroupRatioOption
	rows   map[string][]common.RawMessage
	fields map[string]map[string]common.RawMessage
	plaza  map[string][]plazaOffer
}

var errUpstreamPricingBlocked = common.NewMessage("Request blocked by SSRF protection")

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

	source.endpoint = candidates[0]
	if len(candidates) > 1 {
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
		if len(via) >= 10 || next.URL.User != nil || !sameTaskMediaOrigin(via[0].URL, next.URL) {
			return http.ErrUseLastResponse
		}
		return service.ValidateSSRFProtectedFetchURL(next.URL.String())
	}
	ctx, cancel := context.WithTimeout(ctx, time.Duration(defaultTimeoutSeconds)*time.Second)
	defer cancel()

	for _, pricingURL := range candidates {
		if fetchModels {
			candidates = append(candidates, strings.TrimSuffix(pricingURL, "/pricing")+"/ratio_config")
		}
		candidates = append(candidates, strings.TrimSuffix(pricingURL, "/pricing")+"/v1/model-plaza")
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
		if strings.HasSuffix(candidateURL, "/v1/model-plaza") {
			if result.indexModelPlaza(bodyBytes) {
				result.source = candidateURL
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
		}
		if fetchModels && result.indexModelPrices(payload.Data) {
			result.source = candidateURL
			return result, nil
		}
		if !fetchModels && len(result.groups) > 0 {
			return result, nil
		}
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
