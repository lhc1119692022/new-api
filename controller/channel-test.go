package controller

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"maps"
	"math"
	"math/rand/v2"
	"net/http"
	"net/http/httptest"
	"net/url"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/i18n"
	"github.com/QuantumNous/new-api/middleware"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/pkg/billingexpr"
	channelrouting "github.com/QuantumNous/new-api/pkg/channel_routing"
	"github.com/QuantumNous/new-api/pkg/jsplugin"
	perfmetrics "github.com/QuantumNous/new-api/pkg/perf_metrics"
	"github.com/QuantumNous/new-api/relay"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	relayconstant "github.com/QuantumNous/new-api/relay/constant"
	"github.com/QuantumNous/new-api/relay/helper"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/QuantumNous/new-api/relaykit/types"
	"github.com/QuantumNous/new-api/service"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"github.com/QuantumNous/new-api/setting/ratio_setting"
	hosttypes "github.com/QuantumNous/new-api/types"

	"github.com/MoeForge/moego/ojson"
	"github.com/bytedance/gopkg/util/gopool"
	"github.com/samber/lo"

	"github.com/gin-gonic/gin"
)

type testResult struct {
	context           *gin.Context
	imageInfo         *relaycommon.RelayInfo
	localErr          error
	newAPIError       *types.NewAPIError
	upstreamAttempted bool
}

func baseModelNameForProtocol(modelName string) string {
	lower := strings.ToLower(strings.TrimSpace(modelName))
	if idx := strings.LastIndex(lower, "/"); idx >= 0 && idx+1 < len(lower) {
		lower = lower[idx+1:]
	}
	return lower
}

func isClaudeFamilyModel(modelName string) bool {
	return strings.Contains(baseModelNameForProtocol(modelName), "claude")
}

func isGeminiFamilyModel(modelName string) bool {
	return strings.Contains(baseModelNameForProtocol(modelName), "gemini")
}

func isOpenAIResponsesPreferredModel(modelName string) bool {
	base := baseModelNameForProtocol(modelName)
	if base == "" || perfmetrics.IsRandomTestExcludedByDefault(base) {
		return false
	}
	return common.IsOpenAIResponsesPreferredModel(base)
}

func isLegacyNonTextAutoDetectModel(channel *model.Channel, modelName string) bool {
	lower := strings.ToLower(strings.TrimSpace(modelName))
	if strings.Contains(lower, "rerank") {
		return true
	}
	if strings.Contains(lower, "embedding") ||
		strings.HasPrefix(lower, "m3e") ||
		strings.Contains(lower, "bge-") ||
		strings.Contains(lower, "embed") ||
		(channel != nil && channel.Type == constant.ChannelTypeMokaAI) {
		return true
	}
	if channel != nil && channel.Type == constant.ChannelTypeVolcEngine && strings.Contains(lower, "seedream") {
		return true
	}
	return false
}

// Keep probe-only names local. Task plugins must still select an enabled relay route.
func isChannelTestImageModel(modelName string) bool {
	switch baseModelNameForProtocol(modelName) {
	case "midjourney-v9", "moss-image-sft-1.0":
		return true
	}
	return common.IsImageGenerationModel(modelName)
}

func resolvePreferredChannelTestEndpoint(channel *model.Channel, testModel string) string {
	if channel == nil {
		return ""
	}
	lower := strings.ToLower(strings.TrimSpace(testModel))
	if channel.Type != constant.ChannelTypeTaskPlugin && isChannelTestImageModel(lower) {
		return string(constant.EndpointTypeImageGeneration)
	}
	if isLegacyNonTextAutoDetectModel(channel, testModel) {
		return ""
	}
	if channel.Type == constant.ChannelTypeCodex || common.IsOpenAIResponseOnlyModel(lower) || strings.Contains(lower, "codex") {
		return string(constant.EndpointTypeOpenAIResponse)
	}
	switch channel.Type {
	case constant.ChannelTypeAnthropic, constant.ChannelTypeAws:
		return string(constant.EndpointTypeAnthropic)
	case constant.ChannelTypeGemini, constant.ChannelTypeVertexAi:
		return string(constant.EndpointTypeGemini)
	case constant.ChannelTypeSub2API, constant.ChannelTypeNewAPI:
		switch {
		case isClaudeFamilyModel(lower):
			return string(constant.EndpointTypeAnthropic)
		case isGeminiFamilyModel(lower), common.IsGeminiNativeImageModel(lower):
			return string(constant.EndpointTypeGemini)
		case isOpenAIResponsesPreferredModel(lower):
			return string(constant.EndpointTypeOpenAIResponse)
		}
	case constant.ChannelTypeOpenAI, constant.ChannelTypeAzure, constant.ChannelTypeXai:
		if channel.Type != constant.ChannelTypeXai && common.IsGeminiNativeImageModel(lower) {
			return string(constant.EndpointTypeImageGeneration)
		}
		if isOpenAIResponsesPreferredModel(lower) {
			return string(constant.EndpointTypeOpenAIResponse)
		}
	}
	return ""
}

func normalizeChannelTestEndpoint(channel *model.Channel, testModel string, endpointType string) string {
	normalized := strings.TrimSpace(endpointType)
	if normalized != "" {
		return normalized
	}
	return resolvePreferredChannelTestEndpoint(channel, testModel)
}

// providerTestEndpoints are the endpoints a task plugin channel test tries when
// its plugin's relay routes do not serve the default one, in this order.
var providerTestEndpoints = []constant.EndpointType{
	constant.EndpointTypeOpenAI,
	constant.EndpointTypeOpenAIResponse,
	constant.EndpointTypeAnthropic,
	constant.EndpointTypeGemini,
	constant.EndpointTypeEmbeddings,
	constant.EndpointTypeJinaRerank,
	constant.EndpointTypeImageGeneration,
}

// providerTestEndpoint returns the endpoint a task plugin channel test uses
// for model instead of requestPath, which meta's relay routes that are on for
// the channel (toggles are its plugin_routes) do not serve. ok is false when
// they serve requestPath or none of the test endpoints.
func providerTestEndpoint(meta jsplugin.Meta, toggles map[string]bool, requestPath, model string) (endpoint constant.EndpointType, ok bool) {
	if _, served := meta.ChannelRelayRoute(toggles, requestPath, model); served {
		return "", false
	}
	for _, endpoint := range providerTestEndpoints {
		info, _ := common.GetDefaultEndpointInfo(endpoint)
		if _, served := meta.ChannelRelayRoute(toggles, strings.ReplaceAll(info.Path, "{model}", model), model); served {
			return endpoint, true
		}
	}
	return "", false
}

func resolveChannelTestUserID(c *gin.Context) (int, error) {
	if c != nil {
		if userID := c.GetInt("id"); userID > 0 {
			return userID, nil
		}
	}

	var rootUser model.User
	if err := model.DB.Select("id").Where("role = ?", common.RoleRootUser).First(&rootUser).Error; err != nil {
		return 0, fmt.Errorf("failed to resolve channel test user: %w", err)
	}
	if rootUser.Id == 0 {
		return 0, errors.New("failed to resolve channel test user")
	}
	return rootUser.Id, nil
}

var errChannelTestBillingGroup = common.NewMessage("Billing group required")

// A probe has no API key to choose a route. The operator's group can only
// disambiguate a channel if it is itself one of its billing groups.
func channelTestBillingGroup(channel *model.Channel, userGroup string) string {
	groups := channel.GetGroups()
	if slices.Contains(groups, userGroup) && ratio_setting.IsBillingGroup(userGroup) {
		return userGroup
	}
	ratios := ratio_setting.GetBillingGroupRatioCopy()
	selected := ""
	for _, group := range groups {
		if _, ok := ratios[group]; !ok || group == "" || group == "auto" {
			continue
		}
		if selected != "" && selected != group {
			return ""
		}
		selected = group
	}
	return selected
}

func testChannel(ctx context.Context, channel *model.Channel, testUserID int, testModel string, endpointType string, isStream bool, requestID string) testResult {
	if ctx == nil {
		ctx = context.Background()
	}
	tik := time.Now()
	var unsupportedTestChannelTypes = []int{
		constant.ChannelTypeMidjourney,
		constant.ChannelTypeMidjourneyPlus,
		constant.ChannelTypeSunoAPI,
		constant.ChannelTypeKling,
		constant.ChannelTypeJimeng,
		constant.ChannelTypeDoubaoVideo,
		constant.ChannelTypeVidu,
		constant.ChannelTypeTaskPlugin,
	}
	// A task plugin channel whose plugin has relay routes tests like an
	// Advanced Custom channel.
	plugin, bound := service.PluginOfChannel(channel)
	providerChannel := bound && plugin.Meta.HasProviderPart()
	if lo.Contains(unsupportedTestChannelTypes, channel.Type) && !providerChannel {
		channelTypeName := constant.GetChannelTypeName(channel.Type)
		return testResult{
			localErr: fmt.Errorf("%s channel test is not supported", channelTypeName),
		}
	}
	w := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(w)

	testModel = strings.TrimSpace(testModel)
	if testModel == "" {
		testModel = selectChannelTestModel(channel, "", operation_setting.ChannelTestModelStrategyFixed, "")
	}

	endpointType = normalizeChannelTestEndpoint(channel, testModel, endpointType)

	requestPath := "/v1/chat/completions"

	// 如果指定了端点类型，使用指定的端点类型
	if endpointType != "" {
		if endpointInfo, ok := common.GetDefaultEndpointInfo(constant.EndpointType(endpointType)); ok {
			requestPath = strings.ReplaceAll(endpointInfo.Path, "{model}", testModel)
		}
	} else {
		// 如果没有指定端点类型，使用原有的自动检测逻辑

		if strings.Contains(strings.ToLower(testModel), "rerank") {
			requestPath = "/v1/rerank"
		}

		// 先判断是否为 Embedding 模型
		if strings.Contains(strings.ToLower(testModel), "embedding") ||
			strings.HasPrefix(testModel, "m3e") || // m3e 系列模型
			strings.Contains(testModel, "bge-") || // bge 系列模型
			strings.Contains(testModel, "embed") ||
			channel.Type == constant.ChannelTypeMokaAI { // 其他 embedding 模型
			requestPath = "/v1/embeddings" // 修改请求路径
		}

		// VolcEngine 图像生成模型
		if channel.Type == constant.ChannelTypeVolcEngine && strings.Contains(testModel, "seedream") {
			requestPath = "/v1/images/generations"
		}

		// responses-only models
		if strings.Contains(strings.ToLower(testModel), "codex") {
			requestPath = "/v1/responses"
		}

	}
	// A task plugin channel tests on an endpoint its relay routes serve for the
	// model: the default one when they serve it, else the first they serve.
	if providerChannel && endpointType == "" {
		if endpoint, ok := providerTestEndpoint(plugin.Meta, channel.GetOtherSettings().PluginRoutes, requestPath, testModel); ok {
			endpointType = string(endpoint)
			endpointInfo, _ := common.GetDefaultEndpointInfo(endpoint)
			requestPath = strings.ReplaceAll(endpointInfo.Path, "{model}", testModel)
		}
	}
	// Gemini 原生流式通过 URL action（:streamGenerateContent）表达而非请求体字段，
	// GeminiChatRequest.IsStream 依据请求 URL 判定，合成请求路径需与生产入口保持一致
	if isStream && constant.EndpointType(endpointType) == constant.EndpointTypeGemini {
		requestPath = strings.Replace(requestPath, ":generateContent", ":streamGenerateContent?alt=sse", 1)
	}
	c.Request = httptest.NewRequestWithContext(ctx, http.MethodPost, requestPath, nil)

	cache, err := model.GetUserCache(testUserID)
	if err != nil {
		return testResult{
			localErr:    err,
			newAPIError: nil,
		}
	}
	cache.WriteContext(c)
	c.Set("id", testUserID)

	//c.Request.Header.Set("Authorization", "Bearer "+channel.Key)
	c.Request.Header.Set("Content-Type", "application/json")
	c.Set("channel", channel.Type)
	c.Set("base_url", channel.GetBaseURL())
	group := channelTestBillingGroup(channel, cache.Group)
	if group == "" {
		return testResult{context: c, localErr: errChannelTestBillingGroup}
	}
	common.SetContextKey(c, constant.ContextKeyUsingGroup, group)
	common.SetContextKey(c, constant.ContextKeyTokenGroup, group)

	newAPIError := middleware.SetupContextForSelectedChannel(c, channel, testModel)
	if newAPIError != nil {
		return testResult{
			context:     c,
			localErr:    newAPIError,
			newAPIError: newAPIError,
		}
	}

	// Determine relay format based on endpoint type or request path
	var relayFormat types.RelayFormat
	if endpointType != "" {
		// 根据指定的端点类型设置 relayFormat
		switch constant.EndpointType(endpointType) {
		case constant.EndpointTypeOpenAI:
			relayFormat = types.RelayFormatOpenAI
		case constant.EndpointTypeOpenAIResponse:
			relayFormat = types.RelayFormatOpenAIResponses
		case constant.EndpointTypeOpenAIResponseCompact:
			relayFormat = types.RelayFormatOpenAIResponsesCompaction
		case constant.EndpointTypeAnthropic:
			relayFormat = types.RelayFormatClaude
		case constant.EndpointTypeGemini:
			relayFormat = types.RelayFormatGemini
		case constant.EndpointTypeJinaRerank:
			relayFormat = types.RelayFormatRerank
		case constant.EndpointTypeImageGeneration:
			relayFormat = types.RelayFormatOpenAIImage
		case constant.EndpointTypeEmbeddings:
			relayFormat = types.RelayFormatEmbedding
		default:
			relayFormat = types.RelayFormatOpenAI
		}
	} else {
		// 根据请求路径自动检测
		relayFormat = types.RelayFormatOpenAI
		if c.Request.URL.Path == "/v1/embeddings" {
			relayFormat = types.RelayFormatEmbedding
		}
		if c.Request.URL.Path == "/v1/images/generations" {
			relayFormat = types.RelayFormatOpenAIImage
		}
		if c.Request.URL.Path == "/v1/messages" {
			relayFormat = types.RelayFormatClaude
		}
		if strings.Contains(c.Request.URL.Path, "/v1beta/models") {
			relayFormat = types.RelayFormatGemini
		}
		if c.Request.URL.Path == "/v1/rerank" || c.Request.URL.Path == "/rerank" {
			relayFormat = types.RelayFormatRerank
		}
		if c.Request.URL.Path == "/v1/responses" {
			relayFormat = types.RelayFormatOpenAIResponses
		}
		if strings.HasPrefix(c.Request.URL.Path, "/v1/responses/compact") {
			relayFormat = types.RelayFormatOpenAIResponsesCompaction
		}
	}

	applyChannelTestClientHeaders(c, relayFormat)

	request := buildTestRequest(testModel, endpointType, channel, isStream)
	if relayFormat == types.RelayFormatOpenAIImage || relayFormat == types.RelayFormatGemini {
		relaycommon.RememberImageSize(c, relaycommon.ImageSizeFromRequest(request))
	}

	info, err := relaycommon.GenRelayInfo(c, relayFormat, request, nil)

	if err != nil {
		return testResult{
			context:     c,
			localErr:    err,
			newAPIError: types.NewError(err, types.ErrorCodeGenRelayInfoFailed),
		}
	}

	info.IsChannelTest = true
	info.InitChannelMeta(c)

	err = attachTestBillingRequestInput(info, request)
	if err != nil {
		return testResult{
			context:     c,
			localErr:    err,
			newAPIError: types.NewError(err, types.ErrorCodeJsonMarshalFailed),
		}
	}

	err = helper.ModelMappedHelper(c, info, request)
	if err != nil {
		return testResult{
			context:     c,
			localErr:    err,
			newAPIError: types.NewError(err, types.ErrorCodeChannelModelMappedError),
		}
	}
	if info.RelayFormat == types.RelayFormatGemini &&
		info.OriginModelName != "" &&
		info.UpstreamModelName != "" &&
		info.OriginModelName != info.UpstreamModelName {
		info.RequestURLPath = strings.Replace(info.RequestURLPath, "/models/"+info.OriginModelName+":", "/models/"+info.UpstreamModelName+":", 1)
	}
	if err := helper.ApplyReasoningModelSuffix(c, info, request); err != nil {
		return testResult{
			context:     c,
			localErr:    err,
			newAPIError: types.NewErrorWithStatusCode(err, types.ErrorCodeConvertRequestFailed, http.StatusBadRequest, types.ErrOptionWithSkipRetry()),
		}
	}

	testModel = info.UpstreamModelName
	// 更新请求中的模型名称
	request.SetModelName(testModel)

	// InitChannelMeta resolved the API type, the provider plugin one included.
	apiType := info.ApiType
	if info.RelayMode == relayconstant.RelayModeResponsesCompact &&
		!common.SupportsResponsesCompact(channel.Type, apiType) {
		return testResult{
			context:     c,
			localErr:    fmt.Errorf("responses compaction test is not supported for api type %d", apiType),
			newAPIError: types.NewError(fmt.Errorf("unsupported api type: %d", apiType), types.ErrorCodeInvalidApiType),
		}
	}
	adaptor := relay.GetAdaptor(apiType)
	if adaptor == nil {
		return testResult{
			context:     c,
			localErr:    fmt.Errorf("invalid api type: %d, adaptor is nil", apiType),
			newAPIError: types.NewError(fmt.Errorf("invalid api type: %d, adaptor is nil", apiType), types.ErrorCodeInvalidApiType),
		}
	}

	//// 创建一个用于日志的 info 副本，移除 ApiKey
	//logInfo := info
	//logInfo.ApiKey = ""
	common.SysLog(common.LogText("testing channel %d with model %s , info %+v ", channel.Id, testModel, info.ToString()))

	// Procurement uses the channel's base ratio, not the operator's personal
	// discount. Keep the operator's identity for overrides and audit logs.
	info.UserGroup = ""
	priceData, err := helper.ModelPriceHelper(c, info, 0, request.GetTokenCountMeta())
	info.UserGroup = cache.Group
	if err != nil {
		return testResult{
			context:     c,
			localErr:    err,
			newAPIError: types.NewError(err, types.ErrorCodeModelPriceError, types.ErrOptionWithStatusCode(http.StatusBadRequest)),
		}
	}

	adaptor.Init(info)

	var convertedRequest any
	// 根据 RelayMode 选择正确的转换函数
	switch info.RelayMode {
	case relayconstant.RelayModeEmbeddings:
		// Embedding 请求 - request 已经是正确的类型
		if embeddingReq, ok := request.(*dto.EmbeddingRequest); ok {
			convertedRequest, err = adaptor.ConvertEmbeddingRequest(c, info, *embeddingReq)
		} else {
			return testResult{
				context:     c,
				localErr:    errors.New("invalid embedding request type"),
				newAPIError: types.NewError(errors.New("invalid embedding request type"), types.ErrorCodeConvertRequestFailed),
			}
		}
	case relayconstant.RelayModeImagesGenerations:
		// 图像生成请求 - request 已经是正确的类型
		if imageReq, ok := request.(*dto.ImageRequest); ok {
			convertedRequest, err = adaptor.ConvertImageRequest(c, info, *imageReq)
		} else {
			return testResult{
				context:     c,
				localErr:    errors.New("invalid image request type"),
				newAPIError: types.NewError(errors.New("invalid image request type"), types.ErrorCodeConvertRequestFailed),
			}
		}
	case relayconstant.RelayModeRerank:
		// Rerank 请求 - request 已经是正确的类型
		if rerankReq, ok := request.(*dto.RerankRequest); ok {
			convertedRequest, err = adaptor.ConvertRerankRequest(c, info.RelayMode, *rerankReq)
		} else {
			return testResult{
				context:     c,
				localErr:    errors.New("invalid rerank request type"),
				newAPIError: types.NewError(errors.New("invalid rerank request type"), types.ErrorCodeConvertRequestFailed),
			}
		}
	case relayconstant.RelayModeResponses:
		// Response 请求 - request 已经是正确的类型
		if responseReq, ok := request.(*dto.OpenAIResponsesRequest); ok {
			convertedRequest, err = adaptor.ConvertOpenAIResponsesRequest(c, info, *responseReq)
		} else {
			return testResult{
				context:     c,
				localErr:    errors.New("invalid response request type"),
				newAPIError: types.NewError(errors.New("invalid response request type"), types.ErrorCodeConvertRequestFailed),
			}
		}
	case relayconstant.RelayModeResponsesCompact:
		// Response compaction request - convert to OpenAIResponsesRequest before adapting
		switch req := request.(type) {
		case *dto.OpenAIResponsesCompactionRequest:
			convertedRequest, err = adaptor.ConvertOpenAIResponsesRequest(c, info, dto.OpenAIResponsesRequest{
				Model:              req.Model,
				Input:              req.Input,
				Instructions:       req.Instructions,
				PreviousResponseID: req.PreviousResponseID,
			})
		case *dto.OpenAIResponsesRequest:
			convertedRequest, err = adaptor.ConvertOpenAIResponsesRequest(c, info, *req)
		default:
			return testResult{
				context:     c,
				localErr:    errors.New("invalid response compaction request type"),
				newAPIError: types.NewError(errors.New("invalid response compaction request type"), types.ErrorCodeConvertRequestFailed),
			}
		}
	default:
		switch req := request.(type) {
		case *dto.GeneralOpenAIRequest:
			convertedRequest, err = adaptor.ConvertOpenAIRequest(c, info, req)
		case *dto.ClaudeRequest:
			convertedRequest, err = adaptor.ConvertClaudeRequest(c, info, req)
		case *dto.GeminiChatRequest:
			convertedRequest, err = adaptor.ConvertGeminiRequest(c, info, req)
		default:
			return testResult{
				context:     c,
				localErr:    errors.New("invalid chat request type"),
				newAPIError: types.NewError(errors.New("invalid chat request type"), types.ErrorCodeConvertRequestFailed),
			}
		}
	}

	if err != nil {
		return testResult{
			context:     c,
			localErr:    err,
			newAPIError: types.NewError(err, types.ErrorCodeConvertRequestFailed),
		}
	}
	jsonData, err := common.Marshal(convertedRequest)
	if err != nil {
		return testResult{
			context:     c,
			localErr:    err,
			newAPIError: types.NewError(err, types.ErrorCodeJsonMarshalFailed),
		}
	}

	//jsonData, err = relaycommon.RemoveDisabledFields(jsonData, info.ChannelOtherSettings)
	//if err != nil {
	//	return testResult{
	//		context:     c,
	//		localErr:    err,
	//		newAPIError: types.NewError(err, types.ErrorCodeConvertRequestFailed),
	//	}
	//}

	if len(info.ParamOverride) > 0 {
		jsonData, err = relaycommon.ApplyParamOverrideWithRelayInfo(jsonData, info)
		if err != nil {
			if fixedErr, ok := relaycommon.AsParamOverrideReturnError(err); ok {
				return testResult{
					context:     c,
					localErr:    fixedErr,
					newAPIError: relaycommon.NewAPIErrorFromParamOverride(fixedErr),
				}
			}
			return testResult{
				context:     c,
				localErr:    err,
				newAPIError: types.NewError(err, types.ErrorCodeChannelParamOverrideInvalid),
			}
		}
	}

	imageProbe := relayFormat == types.RelayFormatOpenAIImage || relayFormat == types.RelayFormatGemini && (common.IsGeminiNativeImageModel(info.OriginModelName) || common.IsGeminiNativeImageModel(testModel))
	if imageProbe {
		info.ObserveImageRequest(c, relaycommon.ImageSizeFromJSON(jsonData))
		info.ImageCostTier = relay.ImagePurchaseTierFromJSON(info.UpstreamModelName, jsonData, relayFormat == types.RelayFormatGemini)
	}
	requestBody := bytes.NewBuffer(jsonData)
	c.Request.Body = io.NopCloser(bytes.NewBuffer(jsonData))
	if err := model.CheckUpstreamBudget(channel.UpstreamSiteKey(), channel.Id); err != nil {
		return testResult{context: c, localErr: model.ErrUpstreamBudget, newAPIError: types.NewOpenAIError(model.ErrUpstreamBudget, types.ErrorCodeGetChannelFailed, http.StatusServiceUnavailable)}
	}
	outcome := testResult{context: c, upstreamAttempted: true}
	if imageProbe {
		outcome.imageInfo = info
		if requestID == "" {
			requestID = common.NewRequestId()
		}
		c.Set(common.RequestIdKey, requestID)
		common.SetContextKey(c, constant.ContextKeyRequestStartTime, tik)
		policy := service.RequestPolicy(c)
		policy.StartedAt = tik
		policy.BeginAttempt(channel, info.UsingGroup)
	}
	failed := func(localErr error, apiErr *types.NewAPIError) testResult {
		outcome.localErr, outcome.newAPIError = localErr, apiErr
		return outcome
	}
	resp, err := adaptor.DoRequest(c, info, requestBody)
	if err != nil {
		return failed(err, types.NewOpenAIError(err, types.ErrorCodeDoRequestFailed, http.StatusInternalServerError))
	}
	var httpResp *http.Response
	if resp != nil {
		httpResp = resp.(*http.Response)
		if imageProbe {
			httpResp, newAPIError = service.FollowUpstreamImageTask(c, info, httpResp)
			if newAPIError != nil {
				return failed(newAPIError, newAPIError)
			}
		}
		if httpResp.StatusCode != http.StatusOK {
			var err *types.NewAPIError
			if imageProbe {
				err = service.ImageProbeResponseError(c.Request.Context(), httpResp, common.UpstreamAddresses(c)...)
			} else {
				err = service.RelayErrorHandler(c.Request.Context(), httpResp, true)
			}
			common.SysError(common.LogText(
				"channel test bad response: channel_id=%d name=%s type=%d model=%s endpoint_type=%s status=%d err=%v",
				channel.Id,
				channel.Name,
				channel.Type,
				testModel,
				endpointType,
				httpResp.StatusCode,
				err,
			))
			if imageProbe {
				return failed(fmt.Errorf("HTTP %d: %s", httpResp.StatusCode, err.Error()), err)
			}
			return failed(err, types.NewOpenAIError(err, types.ErrorCodeBadResponse, http.StatusInternalServerError))
		}
	}
	usageA, respErr := adaptor.DoResponse(c, httpResp, info)
	if respErr != nil {
		return failed(respErr, respErr)
	}
	if usageA == nil && isStream {
		common.SetContextKey(c, constant.ContextKeyLocalCountTokens, true)
	}
	usage, usageErr := coerceTestUsage(usageA, isStream, info.GetEstimatePromptTokens())
	if usageErr != nil {
		return failed(usageErr, types.NewOpenAIError(usageErr, types.ErrorCodeBadResponseBody, http.StatusInternalServerError))
	}
	result := w.Result()
	// A final image can follow many preview events and exceed the text log prefix.
	// Inspect the recorder in place rather than copying or logging image bytes.
	respBody := w.Body.Bytes()
	if imageProbe {
		_ = result.Body.Close()
	} else {
		respBody, err = readTestResponseBody(result.Body, isStream)
		if err != nil {
			return failed(err, types.NewOpenAIError(err, types.ErrorCodeReadResponseBodyFailed, http.StatusInternalServerError))
		}
	}
	if bodyErr := validateTestResponseBody(respBody, isStream); bodyErr != nil {
		return failed(bodyErr, types.NewOpenAIError(bodyErr, types.ErrorCodeBadResponseBody, http.StatusInternalServerError))
	}
	content := []*common.Message{common.NewMessage("Model test")}
	if imageProbe {
		delivery := verifyProbeImage(c, respBody, relayFormat)
		if delivery.reason != "" {
			common.SysError(common.LogText("image probe delivery: channel=%d model=%s reason=%s fetch_status=%d", channel.Id, testModel, delivery.reason, delivery.fetchStatus))
			message := common.NewMessage("The returned image is missing, inaccessible or invalid.")
			code := types.ErrorCodeBadResponse
			reason := "image_delivery_invalid"
			if delivery.unconfirmed {
				message = common.NewMessage("Image delivery could not be verified. Check usage logs before retrying.")
				code = channelTestUnconfirmed
				reason = string(code)
			}
			outcome.localErr = message
			outcome.newAPIError = types.NewOpenAIError(message, code, http.StatusBadGateway)
			if delivery.reason == "missing_image" {
				return outcome
			}
			// The provider already returned an output. Keep the original probe
			// cost, but do not let log generation mark delivery as successful.
			content = append(content, message)
			policy := service.RequestPolicy(c)
			policy.OutcomeRecorded = true
			policy.Successful = false
			policy.AddEvent(service.PolicyEvent{
				ChannelID: channel.Id, Status: delivery.fetchStatus, ErrorCode: delivery.reason,
				Decision: service.PolicyDecision{Action: "stop", Reason: reason, Source: "system"},
			})
		} else if len(info.ImageSizes.Actual) == 0 {
			// Only replace the unknown measurement of this single-image probe.
			info.ImageSizes.Actual = []string{delivery.size}
			info.ImageSizes.Unknown = max(0, info.ImageSizes.Unknown-1)
		}
	}
	info.SetEstimatePromptTokens(usage.PromptTokens)

	quota, tieredResult := settleTestQuota(info, priceData, usage)
	tok := time.Now()
	milliseconds := tok.Sub(tik).Milliseconds()
	consumedTime := float64(milliseconds) / 1000.0
	other := buildTestLogOther(c, info, priceData, usage, tieredResult)
	model.RecordConsumeLog(c, testUserID, model.RecordConsumeLogParams{
		ChannelId:        channel.Id,
		PromptTokens:     usage.PromptTokens,
		CompletionTokens: usage.CompletionTokens,
		ModelName:        info.OriginModelName,
		TokenName:        model.ChannelTestTokenName,
		Quota:            quota,
		Content:          content,
		UseTimeSeconds:   int(consumedTime),
		IsStream:         info.IsStream,
		Group:            info.UsingGroup,
		Other:            other,
	})
	if outcome.localErr != nil {
		return outcome
	}
	if imageProbe {
		common.SysLog(common.LogText("image probe: channel=%d model=%s status=%d async=%t", channel.Id, testModel, result.StatusCode, common.GetContextKeyBool(c, constant.ContextKeyUpstreamAsync)))
	} else {
		common.SysLog(common.LogText("testing channel #%d, response: \n%s", channel.Id, string(respBody)))
	}
	return outcome
}

func attachTestBillingRequestInput(info *relaycommon.RelayInfo, request dto.Request) error {
	if info == nil {
		return nil
	}

	input, err := helper.BuildBillingExprRequestInputFromRequest(request, info.RequestHeaders)
	if err != nil {
		return err
	}
	info.BillingRequestInput = &input
	return nil
}

func settleTestQuota(info *relaycommon.RelayInfo, priceData hosttypes.PriceData, usage *dto.Usage) (int, *billingexpr.TieredResult) {
	if usage != nil && info != nil && info.TieredBillingSnapshot != nil {
		isClaudeUsageSemantic := usage.UsageSemantic == "anthropic" || info.GetFinalRequestRelayFormat() == types.RelayFormatClaude
		usedVars := billingexpr.UsedVars(info.TieredBillingSnapshot.ExprString)
		if ok, quota, result := service.TryTieredSettle(info, service.BuildTieredTokenParams(usage, isClaudeUsageSemantic, usedVars)); ok {
			return quota, result
		}
	}

	quota := 0
	if !priceData.UsePrice {
		completionQuota := common.QuotaRound(float64(usage.CompletionTokens) * priceData.CompletionRatio)
		quota = common.QuotaRound(float64(usage.PromptTokens) + float64(completionQuota))
		quota = common.QuotaRound(float64(quota) * priceData.ModelRatio * priceData.GroupRatioInfo.GroupRatio)
		if priceData.ModelRatio != 0 && priceData.GroupRatioInfo.GroupRatio != 0 && quota <= 0 {
			quota = 1
		}
		return quota, nil
	}

	// Fixed-price probes already include the selected group in this quote.
	return priceData.QuotaToPreConsume, nil
}

func buildTestLogOther(c *gin.Context, info *relaycommon.RelayInfo, priceData hosttypes.PriceData, usage *dto.Usage, tieredResult *billingexpr.TieredResult) *model.LogOther {
	other := service.GenerateTextOtherInfo(c, info, priceData.ModelRatio, priceData.GroupRatioInfo.GroupRatio, priceData.CompletionRatio,
		usage.PromptTokensDetails.CachedTokens, priceData.CacheRatio, priceData.ModelPrice, priceData.GroupRatioInfo.GroupSpecialRatio)
	if tieredResult != nil {
		service.InjectTieredBillingInfo(other, info, tieredResult)
	}
	service.AppendProcurementUsage(other, info, usage, common.GetContextKeyBool(c, constant.ContextKeyLocalCountTokens))
	if images := usage.PromptTokensDetails.ImageTokens; images > 0 {
		other.SetPublic("image_output", images)
	}
	return other
}

func coerceTestUsage(usageAny any, isStream bool, estimatePromptTokens int) (*dto.Usage, error) {
	switch u := usageAny.(type) {
	case *dto.Usage:
		return u, nil
	case dto.Usage:
		return &u, nil
	case nil:
		if !isStream {
			return nil, errors.New("usage is nil")
		}
		usage := &dto.Usage{
			PromptTokens: estimatePromptTokens,
		}
		usage.TotalTokens = usage.PromptTokens
		return usage, nil
	default:
		if !isStream {
			return nil, fmt.Errorf("invalid usage type: %T", usageAny)
		}
		usage := &dto.Usage{
			PromptTokens: estimatePromptTokens,
		}
		usage.TotalTokens = usage.PromptTokens
		return usage, nil
	}
}

func readTestResponseBody(body io.ReadCloser, isStream bool) ([]byte, error) {
	defer func() { _ = body.Close() }()
	const maxStreamLogBytes = 8 << 10
	if isStream {
		return io.ReadAll(io.LimitReader(body, maxStreamLogBytes))
	}
	return io.ReadAll(body)
}

func detectErrorFromTestResponseBody(respBody []byte) error {
	b := bytes.TrimSpace(respBody)
	if len(b) == 0 {
		return nil
	}
	if message := detectErrorMessageFromJSONBytes(b); message != "" {
		return fmt.Errorf("upstream error: %s", message)
	}

	for line := range bytes.SplitSeq(b, []byte{'\n'}) {
		line = bytes.TrimSpace(line)
		if len(line) == 0 {
			continue
		}
		if !bytes.HasPrefix(line, []byte("data:")) {
			continue
		}
		payload := bytes.TrimSpace(bytes.TrimPrefix(line, []byte("data:")))
		if len(payload) == 0 || bytes.Equal(payload, []byte("[DONE]")) {
			continue
		}
		if message := detectErrorMessageFromJSONBytes(payload); message != "" {
			return fmt.Errorf("upstream error: %s", message)
		}
	}

	return nil
}

func validateStreamTestResponseBody(respBody []byte) error {
	b := bytes.TrimSpace(respBody)
	if len(b) == 0 {
		return errors.New("stream response body is empty")
	}

	for line := range bytes.SplitSeq(b, []byte{'\n'}) {
		line = bytes.TrimSpace(line)
		if len(line) == 0 || !bytes.HasPrefix(line, []byte("data:")) {
			continue
		}
		payload := bytes.TrimSpace(bytes.TrimPrefix(line, []byte("data:")))
		if len(payload) == 0 || bytes.Equal(payload, []byte("[DONE]")) {
			continue
		}

		return nil
	}

	return errors.New("stream response body does not contain a valid stream event")
}

func validateTestResponseBody(respBody []byte, isStream bool) error {
	if bodyErr := detectErrorFromTestResponseBody(respBody); bodyErr != nil {
		return bodyErr
	}
	if isStream {
		return validateStreamTestResponseBody(respBody)
	}
	return nil
}

func shouldUseStreamForAutomaticChannelTest(channel *model.Channel, testModel string) bool {
	if channel == nil {
		return false
	}
	if channel.Type == constant.ChannelTypeCodex {
		return true
	}
	return normalizeChannelTestEndpoint(channel, testModel, "") == string(constant.EndpointTypeOpenAIResponse)
}

func detectErrorMessageFromJSONBytes(jsonBytes []byte) string {
	if len(jsonBytes) == 0 {
		return ""
	}
	if jsonBytes[0] != '{' && jsonBytes[0] != '[' {
		return ""
	}
	errVal := ojson.GetBytes(jsonBytes, "error")
	if !errVal.Exists() || errVal.Type == ojson.Null {
		return ""
	}

	message := ojson.GetBytes(jsonBytes, "error.message").String()
	if message == "" {
		message = ojson.GetBytes(jsonBytes, "error.error.message").String()
	}
	if message == "" && errVal.Type == ojson.String {
		message = errVal.String()
	}
	if message == "" {
		message = errVal.Raw
	}
	message = strings.TrimSpace(message)
	if message == "" {
		return "upstream returned error payload"
	}
	return message
}

const channelTestProbePrompt = "Service readiness verification context for distributed API gateway operations.\n\n" +
	"The gateway processes interactive model requests across multiple regional edge nodes, " +
	"forwarding authenticated JSON payloads to configured upstream providers while preserving " +
	"unbuffered streaming delivery, persistent HTTP keep-alive pools, TLS session reuse, and " +
	"deterministic retry boundaries. During routine health checks, operators confirm that " +
	"request serialization, protocol translation, authentication headers, response parsing, " +
	"and token usage accounting remain consistent across all supported model families before " +
	"directing live production workloads to each route.\n\n" +
	"To maintain predictable latency and stable prompt cache reuse, routing policies separate " +
	"primary high-priority channels from secondary backup pools so transient upstream failures " +
	"fail over cleanly without disrupting ongoing user conversations. Session affinity binds " +
	"consecutive turns of an active conversation to the same upstream channel whenever it " +
	"remains healthy, reducing repeated prompt prefill overhead and keeping multi-turn agent " +
	"workflows responsive.\n\n" +
	"Health verification operates passively whenever live user traffic already confirms that " +
	"a channel is serving requests normally, and runs periodic fallback checks only after " +
	"extended idle intervals or following automatic circuit isolation. When an upstream route " +
	"encounters repeated transport timeouts or server errors, exponential recovery backoff " +
	"gradually widens the interval between recovery checks so degraded providers can stabilize " +
	"without receiving excessive synthetic traffic. Telemetry pipelines track first-token " +
	"latency, sustained output throughput, and request success rates while excluding synthetic " +
	"connectivity checks from user-facing throughput averages.\n\n" +
	"Protocol adapters also verify that structured responses, usage metadata, finish reasons, " +
	"and error codes map cleanly back to the client format without dropping trailing chunks " +
	"or corrupting UTF-8 boundaries under concurrent load. Every check keeps output strictly " +
	"bounded so routine verification minimizes compute overhead while still exercising the " +
	"complete end-to-end request and response pipeline.\n\n" +
	"Based on this operational summary, confirm that you received the full context and that " +
	"this endpoint is ready to serve requests. Reply with ONLY the exact word OK and nothing else."

const maxChannelTestFallbackModels = 2

func buildChannelTestResponsesInput() json.RawMessage {
	encoded, err := json.Marshal([]map[string]string{
		{
			"role":    "user",
			"content": channelTestProbePrompt,
		},
	})
	if err != nil {
		return json.RawMessage(`[{"role":"user","content":"OK"}]`)
	}
	return json.RawMessage(encoded)
}

func buildTestRequest(model string, endpointType string, channel *model.Channel, isStream bool) dto.Request {
	testResponsesInput := buildChannelTestResponsesInput()

	// 根据端点类型构建不同的测试请求
	if endpointType != "" {
		switch constant.EndpointType(endpointType) {
		case constant.EndpointTypeEmbeddings:
			// 返回 EmbeddingRequest
			return &dto.EmbeddingRequest{
				Model: model,
				Input: []any{"hello world"},
			}
		case constant.EndpointTypeImageGeneration:
			request := &dto.ImageRequest{Model: model, Prompt: "A blue circle on white.", N: lo.ToPtr(uint(1))}
			base := baseModelNameForProtocol(model)
			switch {
			case helper.IsFlux3ImageModel(base), base == "grok-imagine-image-2.0":
				request.Extra = map[string]json.RawMessage{"resolution": []byte(`"1k"`), "aspect_ratio": []byte(`"1:1"`)}
				if base == "grok-imagine-image-2.0" {
					request.Quality = "low"
				}
			case base == "flux-2-pro":
				request.Size = "1:1"
			case base == "midjourney-v9":
				request.Extra = map[string]json.RawMessage{"aspect_ratio": []byte(`"1:1"`)}
			case base == "moss-image-sft-1.0":
				request.Size = "256x256"
				request.Extra = map[string]json.RawMessage{"prompt_enhance": []byte(`false`)}
			case base == "gemini-nano-banana-2.1", base == "nano-banana-2.1":
				request.Size = "512x512"
			case base == "seedream-5-5", base == "seedream-5.5":
				// Seedream generates one image without the OpenAI count field.
				request.N = nil
				request.Size = "1024x1024"
			default:
				request.Size = "1024x1024"
				if strings.HasPrefix(base, "gpt-image-") {
					request.Quality = "low"
				}
			}
			return request
		case constant.EndpointTypeJinaRerank:
			// 返回 RerankRequest
			return &dto.RerankRequest{
				Model:     model,
				Query:     "What is Deep Learning?",
				Documents: []any{"Deep Learning is a subset of machine learning.", "Machine learning is a field of artificial intelligence."},
				TopN:      lo.ToPtr(2),
			}
		case constant.EndpointTypeOpenAIResponse:
			// 返回 OpenAIResponsesRequest
			return &dto.OpenAIResponsesRequest{
				Model:  model,
				Input:  testResponsesInput,
				Stream: lo.ToPtr(isStream),
			}
		case constant.EndpointTypeOpenAIResponseCompact:
			// 返回 OpenAIResponsesCompactionRequest
			return &dto.OpenAIResponsesCompactionRequest{
				Model: model,
				Input: testResponsesInput,
			}
		case constant.EndpointTypeAnthropic:
			return &dto.ClaudeRequest{
				Model:     model,
				Stream:    lo.ToPtr(isStream),
				MaxTokens: lo.ToPtr(uint(16)),
				Messages: []dto.ClaudeMessage{
					{
						Role:    "user",
						Content: channelTestProbePrompt,
					},
				},
			}
		case constant.EndpointTypeGemini:
			if common.IsGeminiNativeImageModel(model) {
				// Some native 2.1 providers reject 512px. Use the playground's
				// shared 1K default once, never a second paid size fallback.
				imageConfig := json.RawMessage(`{"imageSize":"1K","aspectRatio":"1:1"}`)
				return &dto.GeminiChatRequest{
					Contents:         []dto.GeminiChatContent{{Role: "user", Parts: []dto.GeminiPart{{Text: "Draw a blue circle on white."}}}},
					GenerationConfig: dto.GeminiChatGenerationConfig{ResponseModalities: []string{"IMAGE"}, ImageConfig: imageConfig},
				}
			}
			return &dto.GeminiChatRequest{
				Contents: []dto.GeminiChatContent{
					{
						Role:  "user",
						Parts: []dto.GeminiPart{{Text: channelTestProbePrompt}},
					},
				},
				GenerationConfig: dto.GeminiChatGenerationConfig{
					MaxOutputTokens: lo.ToPtr(uint(3000)),
				},
			}
		case constant.EndpointTypeOpenAI:
			req := &dto.GeneralOpenAIRequest{
				Model:  model,
				Stream: lo.ToPtr(isStream),
				Messages: []dto.Message{
					{
						Role:    "user",
						Content: channelTestProbePrompt,
					},
				},
				MaxTokens: lo.ToPtr(uint(16)),
			}
			if isStream {
				req.StreamOptions = &dto.StreamOptions{IncludeUsage: true}
			}
			return req
		}
	}

	// 自动检测逻辑（保持原有行为）
	if strings.Contains(strings.ToLower(model), "rerank") {
		return &dto.RerankRequest{
			Model:     model,
			Query:     "What is Deep Learning?",
			Documents: []any{"Deep Learning is a subset of machine learning.", "Machine learning is a field of artificial intelligence."},
			TopN:      lo.ToPtr(2),
		}
	}

	// 先判断是否为 Embedding 模型
	if strings.Contains(strings.ToLower(model), "embedding") ||
		strings.HasPrefix(model, "m3e") ||
		strings.Contains(model, "bge-") {
		// 返回 EmbeddingRequest
		return &dto.EmbeddingRequest{
			Model: model,
			Input: []any{"hello world"},
		}
	}

	// Responses-only models (e.g. codex series)
	if strings.Contains(strings.ToLower(model), "codex") {
		return &dto.OpenAIResponsesRequest{
			Model:  model,
			Input:  testResponsesInput,
			Stream: lo.ToPtr(isStream),
		}
	}

	// Chat/Completion 请求 - 返回 GeneralOpenAIRequest
	testRequest := &dto.GeneralOpenAIRequest{
		Model:  model,
		Stream: lo.ToPtr(isStream),
		Messages: []dto.Message{
			{
				Role:    "user",
				Content: channelTestProbePrompt,
			},
		},
	}
	if isStream {
		testRequest.StreamOptions = &dto.StreamOptions{IncludeUsage: true}
	}

	if dto.IsOpenAIReasoningOModel(model) {
		testRequest.MaxCompletionTokens = lo.ToPtr(uint(16))
	} else if strings.Contains(model, "thinking") {
		if !strings.Contains(model, "claude") {
			testRequest.MaxTokens = lo.ToPtr(uint(50))
		}
	} else if strings.Contains(model, "gemini") {
		testRequest.MaxTokens = lo.ToPtr(uint(3000))
	} else {
		testRequest.MaxTokens = lo.ToPtr(uint(16))
	}

	return testRequest
}

const (
	maxConcurrentManualTestsPerChannel = 5
	maxConcurrentManualTestsGlobal     = 32
)

type channelTestSlotKey struct {
	channelID int
	model     string
}

type channelTestRejectReason int

const (
	channelTestRejectNone channelTestRejectReason = iota
	channelTestRejectModelBusy
	channelTestRejectTooManyConcurrent
)

type channelTestCoordinator struct {
	mu                 sync.Mutex
	modelInFlight      map[channelTestSlotKey]struct{}
	channelActiveCount map[int]int
	channelManualCount map[int]int
	globalManualCount  int
}

var inFlightChannelTests = &channelTestCoordinator{
	modelInFlight:      make(map[channelTestSlotKey]struct{}),
	channelActiveCount: make(map[int]int),
	channelManualCount: make(map[int]int),
}

func normalizeChannelTestSlotKey(channelID int, modelName string) channelTestSlotKey {
	return channelTestSlotKey{
		channelID: channelID,
		model:     strings.ToLower(strings.TrimSpace(modelName)),
	}
}

func tryAcquireChannelModelTestSlot(channelID int, modelName string) channelTestRejectReason {
	if channelID <= 0 {
		return channelTestRejectNone
	}
	slotKey := normalizeChannelTestSlotKey(channelID, modelName)
	inFlightChannelTests.mu.Lock()
	defer inFlightChannelTests.mu.Unlock()

	if _, exists := inFlightChannelTests.modelInFlight[slotKey]; exists {
		return channelTestRejectModelBusy
	}
	if inFlightChannelTests.channelManualCount[channelID] >= maxConcurrentManualTestsPerChannel ||
		inFlightChannelTests.globalManualCount >= maxConcurrentManualTestsGlobal {
		return channelTestRejectTooManyConcurrent
	}
	inFlightChannelTests.modelInFlight[slotKey] = struct{}{}
	inFlightChannelTests.channelActiveCount[channelID]++
	inFlightChannelTests.channelManualCount[channelID]++
	inFlightChannelTests.globalManualCount++
	return channelTestRejectNone
}

func releaseChannelModelTestSlot(channelID int, modelName string) {
	if channelID <= 0 {
		return
	}
	slotKey := normalizeChannelTestSlotKey(channelID, modelName)
	inFlightChannelTests.mu.Lock()
	defer inFlightChannelTests.mu.Unlock()

	if _, exists := inFlightChannelTests.modelInFlight[slotKey]; !exists {
		return
	}
	delete(inFlightChannelTests.modelInFlight, slotKey)
	if active := inFlightChannelTests.channelActiveCount[channelID] - 1; active > 0 {
		inFlightChannelTests.channelActiveCount[channelID] = active
	} else {
		delete(inFlightChannelTests.channelActiveCount, channelID)
	}
	if manual := inFlightChannelTests.channelManualCount[channelID] - 1; manual > 0 {
		inFlightChannelTests.channelManualCount[channelID] = manual
	} else {
		delete(inFlightChannelTests.channelManualCount, channelID)
	}
	if inFlightChannelTests.globalManualCount > 0 {
		inFlightChannelTests.globalManualCount--
	}
}

func tryAcquireChannelHealthCheckSlot(channelID int, modelName string) bool {
	if channelID <= 0 {
		return true
	}
	slotKey := normalizeChannelTestSlotKey(channelID, modelName)
	inFlightChannelTests.mu.Lock()
	defer inFlightChannelTests.mu.Unlock()

	if inFlightChannelTests.channelActiveCount[channelID] > 0 {
		return false
	}
	if _, exists := inFlightChannelTests.modelInFlight[slotKey]; exists {
		return false
	}
	inFlightChannelTests.modelInFlight[slotKey] = struct{}{}
	inFlightChannelTests.channelActiveCount[channelID]++
	return true
}

func releaseChannelHealthCheckSlot(channelID int, modelName string) {
	if channelID <= 0 {
		return
	}
	slotKey := normalizeChannelTestSlotKey(channelID, modelName)
	inFlightChannelTests.mu.Lock()
	defer inFlightChannelTests.mu.Unlock()

	if _, exists := inFlightChannelTests.modelInFlight[slotKey]; !exists {
		return
	}
	delete(inFlightChannelTests.modelInFlight, slotKey)
	if active := inFlightChannelTests.channelActiveCount[channelID] - 1; active > 0 {
		inFlightChannelTests.channelActiveCount[channelID] = active
	} else {
		delete(inFlightChannelTests.channelActiveCount, channelID)
	}
}

func resetChannelTestSlotsForTest() {
	inFlightChannelTests.mu.Lock()
	defer inFlightChannelTests.mu.Unlock()
	clear(inFlightChannelTests.modelInFlight)
	clear(inFlightChannelTests.channelActiveCount)
	clear(inFlightChannelTests.channelManualCount)
	inFlightChannelTests.globalManualCount = 0
}

// Manual probes do not pass through the relay retry loop. Record a definitive
// failure without changing channel health or charging for another attempt.
func recordManualImageProbeFailure(channelID int, result testResult) {
	if !constant.ErrorLogEnabled || model.LOG_DB == nil || !types.IsRecordErrorLog(result.newAPIError) {
		return
	}
	c, info := result.context, result.imageInfo
	c.Set("token_name", model.ChannelTestTokenName)
	common.SetContextKey(c, constant.ContextKeyOriginalModel, info.OriginModelName)
	common.SetContextKey(c, constant.ContextKeyIsStream, info.IsStream)
	err := service.ImageProbeError(result.newAPIError, common.UpstreamAddresses(c)...)
	policy := service.RequestPolicy(c)
	if !policy.OutcomeRecorded {
		policy.OutcomeRecorded = true
		policy.AddEvent(service.PolicyEvent{
			ChannelID: channelID, Status: err.StatusCode, ErrorCode: string(err.GetErrorCode()),
			ErrorSource: service.RelayErrorSource(result.newAPIError), ErrorDetail: err.Error(),
			Decision: service.PolicyDecision{Action: "stop", Reason: "image_probe_failed", Source: "system"},
		})
	}
	service.RecordRelayErrorLog(c, channelID, err, info)
}

func TestChannel(c *gin.Context) {
	channelId, err := strconv.Atoi(c.Param("id"))
	if err != nil {
		common.ApiError(c, err)
		return
	}
	channel, err := model.CacheGetChannel(channelId)
	if err != nil {
		channel, err = model.GetChannelById(channelId, true)
		if err != nil {
			common.ApiError(c, err)
			return
		}
	}
	//defer func() {
	//	if channel.ChannelInfo.IsMultiKey {
	//		go func() { _ = channel.SaveChannelInfo() }()
	//	}
	//}()
	testModel := c.Query("model")
	endpointType := c.Query("endpoint_type")
	isStream, _ := strconv.ParseBool(c.Query("stream"))
	testUserID, err := resolveChannelTestUserID(c)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	resolvedModel := selectChannelTestModel(channel, testModel, operation_setting.ChannelTestModelStrategyFixed, "")
	switch tryAcquireChannelModelTestSlot(channel.Id, resolvedModel) {
	case channelTestRejectModelBusy:
		msg := common.NewMessage("Channel model is currently being tested")
		body := gin.H{
			"success": false,
			"message": msg.Error(),
		}
		maps.Copy(body, msg.Fields())
		c.JSON(http.StatusConflict, body)
		return
	case channelTestRejectTooManyConcurrent:
		msg := common.NewMessage("Too many concurrent channel tests, please try again later")
		body := gin.H{
			"success": false,
			"message": msg.Error(),
		}
		maps.Copy(body, msg.Fields())
		c.JSON(http.StatusTooManyRequests, body)
		return
	}
	defer releaseChannelModelTestSlot(channel.Id, resolvedModel)
	tik := time.Now()
	requestCtx := context.Background()
	if c.Request != nil {
		requestCtx = c.Request.Context()
	}
	result := testChannel(requestCtx, channel, testUserID, resolvedModel, endpointType, isStream, c.GetString(common.RequestIdKey))
	if result.localErr != nil {
		elapsed := 0.0
		// Plugin routes can resolve to image generation without a recognizable model name.
		if result.imageInfo != nil {
			now := time.Now()
			elapsed = now.Sub(tik).Seconds()
			channel.UpdateTestTimeOnly()
			if result.newAPIError.GetErrorCode() != channelTestUnconfirmed {
				recordManualImageProbeFailure(channel.Id, result)
				if channel.Status == common.ChannelStatusEnabled {
					perfmetrics.RecordChannelProbe(channel.GetGroups(), perfmetrics.ProbeSample{Timestamp: now.Unix(), Model: resolvedModel, Success: false, LatencyMs: now.Sub(tik).Milliseconds()})
				}
			}
		}
		resp := gin.H{
			"success": false,
			"message": result.localErr.Error(),
			"time":    elapsed,
		}
		if result.newAPIError != nil {
			resp["error_code"] = result.newAPIError.GetErrorCode()
		}
		if msg, ok := result.localErr.(*common.Message); ok {
			maps.Copy(resp, msg.Fields())
		}
		c.JSON(http.StatusOK, resp)
		return
	}
	tok := time.Now()
	milliseconds := tok.Sub(tik).Milliseconds()
	if result.newAPIError == nil {
		gopool.Go(func() {
			channel.UpdateResponseTime(milliseconds)
		})
	} else {
		gopool.Go(func() {
			channel.UpdateTestTimeOnly()
		})
	}
	if channel.Status == common.ChannelStatusEnabled || result.newAPIError == nil {
		perfmetrics.RecordChannelProbe(channel.GetGroups(), perfmetrics.ProbeSample{
			Timestamp: tok.Unix(),
			Model:     resolvedModel,
			Success:   result.newAPIError == nil,
			LatencyMs: milliseconds,
		})
	}
	consumedTime := float64(milliseconds) / 1000.0
	if result.newAPIError != nil {
		c.JSON(http.StatusOK, gin.H{
			"success":    false,
			"message":    result.newAPIError.Error(),
			"time":       consumedTime,
			"error_code": result.newAPIError.GetErrorCode(),
		})
		return
	}
	resetKey := ""
	if channel.ChannelInfo.IsMultiKey {
		resetKey = common.GetContextKeyString(result.context, constant.ContextKeyChannelKey)
	}
	service.ResetChannelFailureCount(channel.Id, resetKey)
	channelrouting.ClearModelSoftDemotion(channel.Id, resolvedModel)
	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"message": "",
		"time":    consumedTime,
	})
}

// channelTestSummary records the outcome of one channel test cycle so the
// system task can persist a per-run result for history.
type channelTestSummary struct {
	Tested             int `json:"tested"`
	Succeeded          int `json:"succeeded"`
	Failed             int `json:"failed"`
	Disabled           int `json:"disabled"`
	Enabled            int `json:"enabled"`
	PartialModelFailed int `json:"partial_model_failed,omitempty"`
}

type channelModelProbeOutcome struct {
	model            string
	result           testResult
	milliseconds     int64
	newAPIError      *types.NewAPIError
	shouldBanChannel bool
}

// Local billing constraints are not evidence of an upstream outage.
func (result testResult) skipHealthCheck() bool {
	return result.localErr == model.ErrUpstreamBudget || result.localErr == errChannelTestBillingGroup
}

func testChannelForHealthCheck(ctx context.Context, channel *model.Channel, testUserID int, allowDisable bool, recordRecoveryBackoff bool, disableThreshold int64) channelTestSummary {
	return testChannelForHealthCheckWithOptions(ctx, channel, testUserID, allowDisable, recordRecoveryBackoff, disableThreshold, false, nil)
}

func probeChannelModelForHealthCheck(
	ctx context.Context,
	channel *model.Channel,
	testUserID int,
	modelName string,
	isChannelEnabled bool,
	allowDisable bool,
	disableThreshold int64,
) channelModelProbeOutcome {
	tik := time.Now()
	result := testChannel(ctx, channel, testUserID, modelName, "", shouldUseStreamForAutomaticChannelTest(channel, modelName), "")
	milliseconds := time.Since(tik).Milliseconds()
	shouldBanChannel := false
	newAPIError := result.newAPIError
	if newAPIError != nil {
		shouldBanChannel = service.ShouldDisableChannel(result.newAPIError)
	}
	if isChannelEnabled && allowDisable && common.AutomaticDisableChannelEnabled && !shouldBanChannel {
		if milliseconds > disableThreshold {
			err := errors.New(i18n.Translate("", i18n.MsgChannelResponseTimeExceeded, map[string]any{
				"Seconds":   fmt.Sprintf("%.2f", float64(milliseconds)/1000.0),
				"Threshold": fmt.Sprintf("%.2f", float64(disableThreshold)/1000.0),
			}))
			newAPIError = types.NewOpenAIError(err, types.ErrorCodeChannelResponseTimeExceeded, http.StatusRequestTimeout)
			shouldBanChannel = true
		}
	}
	return channelModelProbeOutcome{
		model:            modelName,
		result:           result,
		milliseconds:     milliseconds,
		newAPIError:      newAPIError,
		shouldBanChannel: shouldBanChannel,
	}
}

func recordPartialModelProbeFailureLogs(channel *model.Channel, testUserID int, failed []channelModelProbeOutcome, succeededCount int) {
	if channel == nil || len(failed) == 0 {
		return
	}
	total := len(failed) + succeededCount
	failedSummaries := make([]string, 0, len(failed))
	for _, item := range failed {
		reason := "unknown error"
		if item.newAPIError != nil {
			upstreamURLs := common.UpstreamAddresses(item.result.context)
			reason = common.LocalLogPreview(item.newAPIError.MaskSensitiveErrorWithStatusCode(upstreamURLs...))
		}
		failedSummaries = append(failedSummaries, fmt.Sprintf("%s (%s)", item.model, reason))
		if constant.ErrorLogEnabled && item.result.context != nil && model.LOG_DB != nil && item.newAPIError != nil {
			upstreamURLs := common.UpstreamAddresses(item.result.context)
			masked := item.newAPIError.MaskSensitiveErrorWithStatusCode(upstreamURLs...)
			content := fmt.Sprintf("Model test partial failure (%d/%d models ok): %s", succeededCount, total, masked)
			other := model.NewLogOther()
			other.SetPublic("status_code", item.newAPIError.StatusCode)
			other.SetPublic("error_code", string(item.newAPIError.GetErrorCode()))
			other.SetAdmin("partial_model_failure", true)
			other.SetAdmin("succeeded_models", succeededCount)
			other.SetAdmin("failed_models", len(failed))
			userGroup := item.result.context.GetString("group")
			model.RecordErrorLog(
				item.result.context,
				testUserID,
				channel.Id,
				item.model,
				"Model test",
				content,
				0,
				int(item.milliseconds/1000),
				shouldUseStreamForAutomaticChannelTest(channel, item.model),
				userGroup,
				other,
			)
		}
	}
	common.SysError(common.LogText(
		"channel #%d (%s) partial model probe failure: %d/%d models ok, failed=[%s]; keeping channel enabled",
		channel.Id,
		channel.Name,
		succeededCount,
		total,
		strings.Join(failedSummaries, "; "),
	))
}

func testChannelForHealthCheckWithOptions(ctx context.Context, channel *model.Channel, testUserID int, allowDisable bool, recordRecoveryBackoff bool, disableThreshold int64, automaticOnly bool, capabilityHints map[string]model.ModelCapabilityHint) channelTestSummary {
	summary := channelTestSummary{}
	// A connectivity check neither proves a top-up nor justifies a paid probe.
	if channel.DisabledForBalance() {
		return summary
	}
	isChannelEnabled := channel.Status == common.ChannelStatusEnabled
	monitorSetting := operation_setting.GetMonitorSetting()
	var chosenModel string
	if automaticOnly {
		var ok bool
		chosenModel, ok = selectAutomaticChannelTestModel(
			channel,
			monitorSetting.ChannelTestModelStrategy,
			monitorSetting.ChannelTestExcludeModels,
			capabilityHints,
		)
		if !ok {
			return summary
		}
	} else {
		chosenModel = selectChannelTestModel(
			channel,
			"",
			monitorSetting.ChannelTestModelStrategy,
			monitorSetting.ChannelTestExcludeModels,
		)
	}
	if !tryAcquireChannelHealthCheckSlot(channel.Id, chosenModel) {
		return summary
	}
	defer releaseChannelHealthCheckSlot(channel.Id, chosenModel)
	tik := time.Now()
	first := probeChannelModelForHealthCheck(ctx, channel, testUserID, chosenModel, isChannelEnabled, allowDisable, disableThreshold)
	if ctx.Err() != nil || first.result.skipHealthCheck() {
		return summary
	}

	summary.Tested++

	if first.newAPIError == nil {
		summary.Succeeded++
		resetKey := ""
		if channel.ChannelInfo.IsMultiKey {
			resetKey = common.GetContextKeyString(first.result.context, constant.ContextKeyChannelKey)
		}
		service.ResetChannelFailureCount(channel.Id, resetKey)
		channelrouting.ClearModelSoftDemotion(channel.Id, first.model)
		if first.result.localErr == nil && first.result.upstreamAttempted {
			groups := channel.GetGroups()
			perfmetrics.RecordChannelProbe(groups, perfmetrics.ProbeSample{
				Timestamp: time.Now().Unix(),
				Model:     first.model,
				Success:   true,
				LatencyMs: first.milliseconds,
			})
			if automaticOnly && isChannelEnabled {
				perfmetrics.RecordConnectivityProbe(groups, first.model, true, first.milliseconds)
			}
		}
		if first.result.localErr == nil && !isChannelEnabled && service.ShouldEnableChannel(nil, channel.Status) {
			service.EnableChannel(channel.Id, common.GetContextKeyString(first.result.context, constant.ContextKeyChannelKey), channel.Name)
			summary.Enabled++
		}
		recordedMs := first.milliseconds
		if channel.ResponseTime > 0 {
			recordedMs = int64(math.Round(0.5*float64(first.milliseconds) + 0.5*float64(channel.ResponseTime)))
		}
		channel.UpdateResponseTime(recordedMs)
		return summary
	}

	// The initially selected model failed. Probe up to two fallback models
	// (stopping on the first success) to distinguish an isolated model error
	// from a channel-wide outage without sweeping every model on the channel.
	failedOutcomes := []channelModelProbeOutcome{first}
	succeededOutcomes := make([]channelModelProbeOutcome, 0)
	fallbackModels := collectChannelFallbackTestModels(
		channel,
		chosenModel,
		monitorSetting.ChannelTestExcludeModels,
		automaticOnly,
		capabilityHints,
	)
	fallbackModels = limitChannelFallbackTestModels(
		fallbackModels,
		monitorSetting.ChannelTestModelStrategy,
		maxChannelTestFallbackModels,
	)
	for _, fallbackModel := range fallbackModels {
		if ctx.Err() != nil {
			return summary
		}
		if common.RequestInterval > 0 {
			select {
			case <-ctx.Done():
				return summary
			case <-time.After(common.RequestInterval):
			}
		}
		outcome := probeChannelModelForHealthCheck(ctx, channel, testUserID, fallbackModel, isChannelEnabled, allowDisable, disableThreshold)
		if ctx.Err() != nil {
			return summary
		}
		if outcome.result.skipHealthCheck() {
			return summary
		}
		if outcome.newAPIError == nil && outcome.result.localErr == nil {
			succeededOutcomes = append(succeededOutcomes, outcome)
			break
		} else {
			failedOutcomes = append(failedOutcomes, outcome)
		}
	}

	if len(succeededOutcomes) > 0 {
		summary.Succeeded++
		summary.PartialModelFailed++
		primarySuccess := succeededOutcomes[0]
		resetKey := ""
		if channel.ChannelInfo.IsMultiKey {
			resetKey = common.GetContextKeyString(primarySuccess.result.context, constant.ContextKeyChannelKey)
		}
		service.ResetChannelFailureCount(channel.Id, resetKey)
		channelrouting.ClearModelSoftDemotion(channel.Id, primarySuccess.model)

		groups := channel.GetGroups()
		nowUnix := time.Now().Unix()
		if isChannelEnabled {
			for _, item := range failedOutcomes {
				if !item.result.upstreamAttempted {
					continue
				}
				perfmetrics.RecordChannelProbe(groups, perfmetrics.ProbeSample{
					Timestamp: nowUnix,
					Model:     item.model,
					Success:   false,
					LatencyMs: item.milliseconds,
				})
				if automaticOnly {
					perfmetrics.RecordConnectivityProbe(groups, item.model, false, item.milliseconds)
				}
			}
		}
		var totalSuccessMs int64
		for _, item := range succeededOutcomes {
			totalSuccessMs += item.milliseconds
			if item.result.localErr == nil && item.result.upstreamAttempted {
				perfmetrics.RecordChannelProbe(groups, perfmetrics.ProbeSample{
					Timestamp: nowUnix,
					Model:     item.model,
					Success:   true,
					LatencyMs: item.milliseconds,
				})
				if automaticOnly && isChannelEnabled {
					perfmetrics.RecordConnectivityProbe(groups, item.model, true, item.milliseconds)
				}
			}
		}
		if primarySuccess.result.localErr == nil && !isChannelEnabled && service.ShouldEnableChannel(nil, channel.Status) {
			service.EnableChannel(channel.Id, resetKey, channel.Name)
			summary.Enabled++
		}
		avgMs := totalSuccessMs / int64(len(succeededOutcomes))
		recordedMs := avgMs
		if channel.ResponseTime > 0 {
			recordedMs = int64(math.Round(0.5*float64(avgMs) + 0.5*float64(channel.ResponseTime)))
		}
		channel.UpdateResponseTime(recordedMs)
		recordPartialModelProbeFailureLogs(channel, testUserID, failedOutcomes, len(succeededOutcomes))
		return summary
	}

	summary.Failed++
	representative := first
	if !representative.shouldBanChannel {
		for _, item := range failedOutcomes[1:] {
			if item.shouldBanChannel {
				representative = item
				break
			}
		}
	}

	if representative.result.upstreamAttempted && isChannelEnabled {
		groups := channel.GetGroups()
		perfmetrics.RecordChannelProbe(groups, perfmetrics.ProbeSample{
			Timestamp: time.Now().Unix(),
			Model:     representative.model,
			Success:   false,
			LatencyMs: representative.milliseconds,
		})
		if automaticOnly {
			perfmetrics.RecordConnectivityProbe(groups, representative.model, false, representative.milliseconds)
		}
	}

	if allowDisable && isChannelEnabled && representative.newAPIError != nil && channel.GetAutoBan() {
		channelErr := *types.NewChannelError(channel.Id, channel.Type, channel.Name, channel.ChannelInfo.IsMultiKey, common.GetContextKeyString(representative.result.context, constant.ContextKeyChannelKey), channel.GetAutoBan())
		if representative.shouldBanChannel {
			processChannelError(representative.result.context, channelErr, representative.newAPIError, nil)
			summary.Disabled++
		} else if service.HandleChannelErrorAndReportDisable(representative.result.context, channelErr, representative.newAPIError) {
			summary.Disabled++
		}
	}

	if recordRecoveryBackoff && channel.Status == common.ChannelStatusAutoDisabled && representative.newAPIError != nil {
		nextFailCount := int(otherInfoInt64(channel.GetOtherInfo(), model.ChannelOtherInfoRecoveryFailCount)) + 1
		delaySeconds := computeRecoveryBackoffDelaySeconds(nextFailCount, monitorSetting.AutoTestChannelMinutes, monitorSetting.RecoveryBackoffMaxMinutes)
		if delaySeconds > 0 {
			if err := model.RecordChannelRecoveryProbeFailure(channel.Id, nextFailCount, tik.Unix()+delaySeconds); err != nil {
				common.SysLog(common.LogText("failed to record recovery backoff: channel_id=%d, error=%v", channel.Id, err))
			}
		}
	}

	channel.UpdateTestTimeOnly()
	return summary
}

const maxConcurrentTestsPerUpstreamHost = 2

func channelUpstreamHostKey(channel *model.Channel) string {
	if channel == nil {
		return ""
	}
	raw := strings.TrimSpace(channel.GetBaseURL())
	if raw == "" {
		return ""
	}
	parsed, err := url.Parse(raw)
	if err != nil || parsed.Host == "" {
		return strings.ToLower(raw)
	}
	return strings.ToLower(parsed.Host)
}

func interleaveChannelsByHost(channels []*model.Channel) []*model.Channel {
	if len(channels) <= 2 {
		return channels
	}
	byHost := make(map[string][]*model.Channel)
	hostOrder := make([]string, 0)
	for _, ch := range channels {
		host := channelUpstreamHostKey(ch)
		if _, seen := byHost[host]; !seen {
			hostOrder = append(hostOrder, host)
		}
		byHost[host] = append(byHost[host], ch)
	}
	if len(hostOrder) <= 1 {
		return channels
	}
	ordered := make([]*model.Channel, 0, len(channels))
	for len(ordered) < len(channels) {
		for _, host := range hostOrder {
			queue := byHost[host]
			if len(queue) == 0 {
				continue
			}
			ordered = append(ordered, queue[0])
			byHost[host] = queue[1:]
		}
	}
	return ordered
}

// runChannelTestWorkers executes independent channel tests with bounded
// concurrency. Results and progress are reduced by the caller goroutine, so
// summary counts and the progress reporter remain serialized.
func runChannelTestWorkers(
	ctx context.Context,
	channels []*model.Channel,
	concurrency int,
	run func(context.Context, *model.Channel) channelTestSummary,
	report func(processed, total int),
) channelTestSummary {
	if ctx == nil {
		ctx = context.Background()
	}
	total := len(channels)
	if report != nil {
		report(0, total)
	}
	if total == 0 {
		return channelTestSummary{}
	}

	workerCount := min(operation_setting.NormalizeChannelTestConcurrency(concurrency), total)
	scheduledChannels := interleaveChannelsByHost(channels)
	hostLimit := min(maxConcurrentTestsPerUpstreamHost, workerCount)
	var hostSemMu sync.Mutex
	hostSems := make(map[string]chan struct{})
	acquireHostSlot := func(host string) func() {
		if host == "" || hostLimit <= 0 || hostLimit >= workerCount {
			return func() {}
		}
		hostSemMu.Lock()
		sem, ok := hostSems[host]
		if !ok {
			sem = make(chan struct{}, hostLimit)
			hostSems[host] = sem
		}
		hostSemMu.Unlock()
		select {
		case sem <- struct{}{}:
			return func() { <-sem }
		case <-ctx.Done():
			return nil
		}
	}
	jobs := make(chan *model.Channel)
	results := make(chan channelTestSummary)

	var workers sync.WaitGroup
	workers.Add(workerCount)
	for range workerCount {
		go func() {
			defer workers.Done()
			for {
				select {
				case <-ctx.Done():
					return
				case channel, ok := <-jobs:
					if !ok {
						return
					}
					if ctx.Err() != nil {
						return
					}

					result := channelTestSummary{}
					if channel != nil && channel.Status != common.ChannelStatusManuallyDisabled {
						releaseHost := acquireHostSlot(channelUpstreamHostKey(channel))
						if releaseHost == nil {
							return
						}
						result = run(ctx, channel)
						releaseHost()
					}

					results <- result

					if common.RequestInterval > 0 {
						select {
						case <-ctx.Done():
							return
						case <-time.After(common.RequestInterval):
						}
					}
				}
			}
		}()
	}

	go func() {
		defer close(jobs)
		for _, channel := range scheduledChannels {
			select {
			case <-ctx.Done():
				return
			case jobs <- channel:
			}
		}
	}()

	go func() {
		workers.Wait()
		close(results)
	}()

	summary := channelTestSummary{}
	processed := 0
	for result := range results {
		summary.Tested += result.Tested
		summary.Succeeded += result.Succeeded
		summary.Failed += result.Failed
		summary.Disabled += result.Disabled
		summary.Enabled += result.Enabled
		summary.PartialModelFailed += result.PartialModelFailed
		processed++
		if report != nil && ctx.Err() == nil {
			report(processed, total)
		}
	}
	return summary
}

// performChannelTests runs channel health checks with the configured bounded
// concurrency and honors cancellation when a system-task runner loses its
// lease.
func performChannelTests(ctx context.Context, channels []*model.Channel, testUserID int, allowDisable bool, recordRecoveryBackoff bool, concurrency int, report func(processed, total int)) channelTestSummary {
	return performChannelTestsWithOptions(ctx, channels, testUserID, allowDisable, recordRecoveryBackoff, concurrency, false, nil, report)
}

func performChannelTestsWithOptions(ctx context.Context, channels []*model.Channel, testUserID int, allowDisable bool, recordRecoveryBackoff bool, concurrency int, automaticOnly bool, capabilityHints map[string]model.ModelCapabilityHint, report func(processed, total int)) channelTestSummary {
	if ctx == nil {
		ctx = context.Background()
	}
	disableThreshold := int64(common.ChannelDisableThreshold * 1000)
	if disableThreshold == 0 {
		disableThreshold = 10000000 // an impossible value
	}
	return runChannelTestWorkers(
		ctx,
		channels,
		concurrency,
		func(ctx context.Context, channel *model.Channel) channelTestSummary {
			return testChannelForHealthCheckWithOptions(ctx, channel, testUserID, allowDisable, recordRecoveryBackoff, disableThreshold, automaticOnly, capabilityHints)
		},
		report,
	)
}

// runChannelTestTask runs one synchronous channel test cycle for the system task
// runner (both the scheduled job and the manual "test all channels" trigger go
// through here). It honors ctx cancellation so a runner that loses its lease
// stops promptly. mode selects the channel set: an empty mode falls back to the
// configured monitor ChannelTestMode (scheduled behavior), while a manual
// trigger passes ChannelTestModeScheduledAll to test every channel. When notify
// is set, the administrators who receive channel notices are notified on
// completion. Cross-instance execution is guarded by the system task per-type
// lock, so no process-local guard is needed.
func runChannelTestTask(ctx context.Context, mode string, notify bool, report func(processed, total int)) (channelTestSummary, error) {
	testUserID, err := resolveChannelTestUserID(nil)
	if err != nil {
		return channelTestSummary{}, err
	}
	channels, err := model.GetAllChannels(0, 0, true, false)
	if err != nil {
		return channelTestSummary{}, err
	}
	if strings.TrimSpace(mode) == "" {
		mode = operation_setting.GetMonitorSetting().ChannelTestMode
	}
	monitorSetting := operation_setting.GetMonitorSetting()
	automaticOnly := !notify
	nowUnix := time.Now().Unix()
	var selected []*model.Channel
	if automaticOnly {
		selected = selectChannelsForAutomaticTestWithPassiveFallback(
			channels,
			mode,
			monitorSetting.ChannelTestPassiveFallbackMinutes,
			nowUnix,
		)
	} else {
		selected = selectChannelsForAutomaticTest(channels, mode)
	}
	capabilityHints := collectChannelModelCapabilityHints(selected)
	selected = filterChannelsWithAutomaticTestModel(
		selected,
		monitorSetting.ChannelTestModelStrategy,
		monitorSetting.ChannelTestExcludeModels,
		capabilityHints,
	)
	if automaticOnly {
		selected = filterChannelsByScheduledCooldown(selected, mode, monitorSetting.AutoTestChannelMinutes, nowUnix)
		selected = filterChannelsByIdleTraffic(selected, mode, monitorSetting.ChannelTestIdleMinutes, nowUnix)
		selected = filterChannelsByRecoveryBackoff(selected, monitorSetting.AutoTestChannelMinutes, monitorSetting.RecoveryBackoffMaxMinutes, nowUnix)
		selected = sampleChannelsForScheduledTest(selected, monitorSetting.ChannelTestSamplePercent)
	}
	allowDisable := mode != operation_setting.ChannelTestModePassiveRecovery || (automaticOnly && monitorSetting.ChannelTestPassiveFallbackMinutes > 0)
	recordRecoveryBackoff := !notify && monitorSetting.RecoveryBackoffMaxMinutes > 0
	concurrency := monitorSetting.ChannelTestConcurrency
	summary := performChannelTestsWithOptions(ctx, selected, testUserID, allowDisable, recordRecoveryBackoff, concurrency, true, capabilityHints, report)
	if notify && (ctx == nil || ctx.Err() == nil) {
		service.NotifyChannelWatchers(dto.NotifyTypeChannelTest, func(lang string) (string, string) {
			return i18n.Translate(lang, i18n.MsgChannelTestCompletedSubject), i18n.Translate(lang, i18n.MsgChannelTestCompletedContent)
		})
	}
	return summary, nil
}

func selectChannelsForAutomaticTest(channels []*model.Channel, mode string) []*model.Channel {
	selected := make([]*model.Channel, 0, len(channels))
	for _, channel := range channels {
		if channel.Status == common.ChannelStatusManuallyDisabled {
			continue
		}
		if mode == operation_setting.ChannelTestModeAutoBanOnly && !channel.GetAutoBan() {
			continue
		}
		if mode == operation_setting.ChannelTestModePassiveRecovery && channel.Status != common.ChannelStatusAutoDisabled {
			continue
		}
		selected = append(selected, channel)
	}
	return selected
}

func selectChannelsForAutomaticTestWithPassiveFallback(channels []*model.Channel, mode string, passiveFallbackMinutes int, nowUnix int64) []*model.Channel {
	if mode != operation_setting.ChannelTestModePassiveRecovery || passiveFallbackMinutes <= 0 {
		return selectChannelsForAutomaticTest(channels, mode)
	}
	fallbackSeconds := int64(passiveFallbackMinutes) * 60
	selected := make([]*model.Channel, 0, len(channels))
	for _, channel := range channels {
		if channel == nil || channel.Status == common.ChannelStatusManuallyDisabled {
			continue
		}
		if channel.Status == common.ChannelStatusAutoDisabled {
			selected = append(selected, channel)
			continue
		}
		if channel.Status != common.ChannelStatusEnabled {
			continue
		}
		lastVerified := max(channel.TestTime, perfmetrics.GetChannelLastTrafficTime(channel.Id))
		if lastVerified <= 0 && channel.CreatedTime > 0 {
			lastVerified = channel.CreatedTime
		}
		if lastVerified <= 0 || nowUnix-lastVerified >= fallbackSeconds {
			selected = append(selected, channel)
		}
	}
	return selected
}

func shouldExcludeFromRandomChannelTest(modelName string, customKeywords []string) bool {
	lower := strings.ToLower(strings.TrimSpace(modelName))
	if lower == "" {
		return true
	}
	if perfmetrics.IsRandomTestExcludedByDefault(lower) {
		return true
	}
	for _, keyword := range customKeywords {
		if keyword != "" && strings.Contains(lower, keyword) {
			return true
		}
	}
	return false
}

func collectChannelModelCapabilityHints(channels []*model.Channel) map[string]model.ModelCapabilityHint {
	if len(channels) == 0 {
		return nil
	}
	seen := make(map[string]struct{})
	names := make([]string, 0, len(channels)*2)
	addName := func(raw string) {
		trimmed := strings.TrimSpace(raw)
		if trimmed == "" {
			return
		}
		if _, ok := seen[trimmed]; !ok {
			seen[trimmed] = struct{}{}
			names = append(names, trimmed)
		}
		if normalized := ratio_setting.RoutingMatchModelName(trimmed); normalized != "" && normalized != trimmed {
			if _, ok := seen[normalized]; !ok {
				seen[normalized] = struct{}{}
				names = append(names, normalized)
			}
		}
	}
	for _, channel := range channels {
		if channel == nil {
			continue
		}
		if channel.TestModel != nil {
			addName(*channel.TestModel)
		}
		for _, modelName := range channel.GetModels() {
			addName(modelName)
		}
	}
	return model.GetModelCapabilityHintsByNames(names)
}

func lookupModelCapabilityHint(modelName string, hints map[string]model.ModelCapabilityHint) model.ModelCapabilityHint {
	if len(hints) == 0 {
		return model.ModelCapabilityHint{}
	}
	if hint, ok := hints[modelName]; ok {
		return hint
	}
	if normalized := ratio_setting.RoutingMatchModelName(modelName); normalized != "" && normalized != modelName {
		if hint, ok := hints[normalized]; ok {
			return hint
		}
	}
	return model.ModelCapabilityHint{}
}

func isModelEligibleForAutomaticChannelTest(modelName string, customKeywords []string, hints map[string]model.ModelCapabilityHint) bool {
	trimmed := strings.TrimSpace(modelName)
	if trimmed == "" {
		return false
	}
	lower := strings.ToLower(trimmed)
	for _, keyword := range customKeywords {
		if keyword != "" && strings.Contains(lower, keyword) {
			return false
		}
	}
	hint := lookupModelCapabilityHint(trimmed, hints)
	return perfmetrics.IsTextCapabilityModel(trimmed, hint.Tags, hint.Endpoints)
}

func collectAutomaticChannelTestModels(channel *model.Channel, excludeRaw string, hints map[string]model.ModelCapabilityHint) []string {
	if channel == nil {
		return nil
	}
	customExcludes := operation_setting.ParseChannelTestExcludeKeywords(excludeRaw)
	rawModels := channel.GetModels()
	candidates := make([]string, 0, len(rawModels))
	for _, raw := range rawModels {
		candidate := strings.TrimSpace(raw)
		if candidate == "" || slices.Contains(candidates, candidate) {
			continue
		}
		if !isModelEligibleForAutomaticChannelTest(candidate, customExcludes, hints) {
			continue
		}
		candidates = append(candidates, candidate)
	}
	return candidates
}

func collectChannelFallbackTestModels(channel *model.Channel, failedModel string, excludeRaw string, automaticOnly bool, hints map[string]model.ModelCapabilityHint) []string {
	if channel == nil {
		return nil
	}
	var candidates []string
	if automaticOnly {
		candidates = collectAutomaticChannelTestModels(channel, excludeRaw, hints)
	} else {
		customExcludes := operation_setting.ParseChannelTestExcludeKeywords(excludeRaw)
		rawModels := channel.GetModels()
		candidates = make([]string, 0, len(rawModels))
		for _, raw := range rawModels {
			candidate := strings.TrimSpace(raw)
			if candidate == "" || slices.Contains(candidates, candidate) {
				continue
			}
			if shouldExcludeFromRandomChannelTest(candidate, customExcludes) {
				continue
			}
			candidates = append(candidates, candidate)
		}
	}
	trimmedFailed := strings.TrimSpace(failedModel)
	remaining := make([]string, 0, len(candidates))
	for _, candidate := range candidates {
		if candidate == trimmedFailed {
			continue
		}
		remaining = append(remaining, candidate)
	}
	return remaining
}

func limitChannelFallbackTestModels(models []string, strategy string, limit int) []string {
	if limit <= 0 || len(models) <= limit {
		return models
	}
	if operation_setting.NormalizeChannelTestModelStrategy(strategy) == operation_setting.ChannelTestModelStrategyRandom {
		shuffled := slices.Clone(models)
		rand.Shuffle(len(shuffled), func(i, j int) {
			shuffled[i], shuffled[j] = shuffled[j], shuffled[i]
		})
		return shuffled[:limit]
	}
	return models[:limit]
}

func selectAutomaticChannelTestModel(channel *model.Channel, strategy string, excludeRaw string, hints map[string]model.ModelCapabilityHint) (string, bool) {
	if channel == nil {
		return "", false
	}
	customExcludes := operation_setting.ParseChannelTestExcludeKeywords(excludeRaw)
	candidates := collectAutomaticChannelTestModels(channel, excludeRaw, hints)
	if operation_setting.NormalizeChannelTestModelStrategy(strategy) == operation_setting.ChannelTestModelStrategyRandom {
		if len(candidates) > 0 {
			return candidates[rand.IntN(len(candidates))], true
		}
	}
	if channel.TestModel != nil {
		pinned := strings.TrimSpace(*channel.TestModel)
		if pinned != "" && isModelEligibleForAutomaticChannelTest(pinned, customExcludes, hints) {
			return pinned, true
		}
	}
	if len(candidates) > 0 {
		return candidates[0], true
	}
	return "", false
}

func filterChannelsWithAutomaticTestModel(channels []*model.Channel, strategy string, excludeRaw string, hints map[string]model.ModelCapabilityHint) []*model.Channel {
	if len(channels) == 0 {
		return channels
	}
	filtered := make([]*model.Channel, 0, len(channels))
	for _, channel := range channels {
		if _, ok := selectAutomaticChannelTestModel(channel, strategy, excludeRaw, hints); ok {
			filtered = append(filtered, channel)
		}
	}
	return filtered
}

// filterChannelsByScheduledCooldown skips enabled channels that were already
// tested (manually in Channel Management or in a recent bulk test) within 80%
// of the scheduled interval so manual and scheduled probes cooperate instead
// of double-testing the same channel.
func filterChannelsByScheduledCooldown(channels []*model.Channel, mode string, intervalMinutes float64, nowUnix int64) []*model.Channel {
	if mode == operation_setting.ChannelTestModePassiveRecovery || intervalMinutes <= 0 {
		return channels
	}
	cooldownSeconds := int64(intervalMinutes * 60.0 * 0.8)
	if cooldownSeconds <= 0 {
		return channels
	}
	filtered := make([]*model.Channel, 0, len(channels))
	for _, channel := range channels {
		if channel == nil {
			continue
		}
		if channel.Status == common.ChannelStatusEnabled && channel.TestTime > 0 && nowUnix-channel.TestTime < cooldownSeconds {
			continue
		}
		filtered = append(filtered, channel)
	}
	return filtered
}

// filterChannelsByIdleTraffic skips enabled channels that have already served
// at least one successful real user request within idleMinutes, because active
// user traffic already verifies channel health. Auto-disabled channels are
// never skipped so recovery probing keeps working.
func filterChannelsByIdleTraffic(channels []*model.Channel, mode string, idleMinutes int, nowUnix int64) []*model.Channel {
	if mode == operation_setting.ChannelTestModePassiveRecovery || idleMinutes <= 0 {
		return channels
	}
	idleSeconds := int64(idleMinutes) * 60
	filtered := make([]*model.Channel, 0, len(channels))
	for _, channel := range channels {
		if channel == nil {
			continue
		}
		if channel.Status == common.ChannelStatusEnabled {
			lastTraffic := perfmetrics.GetChannelLastTrafficTime(channel.Id)
			if lastTraffic > 0 && nowUnix-lastTraffic < idleSeconds {
				continue
			}
		}
		filtered = append(filtered, channel)
	}
	return filtered
}

func otherInfoInt64(info map[string]any, key string) int64 {
	if info == nil {
		return 0
	}
	raw, ok := info[key]
	if !ok || raw == nil {
		return 0
	}
	switch v := raw.(type) {
	case int:
		return int64(v)
	case int64:
		return v
	case float64:
		return int64(v)
	case json.Number:
		if n, err := v.Int64(); err == nil {
			return n
		}
	case string:
		if n, err := strconv.ParseInt(strings.TrimSpace(v), 10, 64); err == nil {
			return n
		}
	}
	return 0
}

// computeRecoveryBackoffDelaySeconds returns the wait duration before the next
// recovery probe for an auto-disabled channel. With baseMinutes=10 and
// maxMinutes=240, the sequence is 10m -> 30m -> 1h -> 2h -> 4h (capped).
func computeRecoveryBackoffDelaySeconds(failCount int, baseMinutes float64, maxMinutes int) int64 {
	if maxMinutes <= 0 {
		return 0
	}
	if baseMinutes <= 0 {
		baseMinutes = 10
	}
	baseSeconds := int64(math.Round(baseMinutes * 60))
	if baseSeconds < 60 {
		baseSeconds = 60
	}
	maxSeconds := int64(maxMinutes) * 60
	if maxSeconds < baseSeconds {
		maxSeconds = baseSeconds
	}
	if failCount <= 0 {
		return baseSeconds
	}
	delay := baseSeconds * 3
	for i := 1; i < failCount && delay < maxSeconds; i++ {
		delay *= 2
	}
	if delay > maxSeconds {
		delay = maxSeconds
	}
	return delay
}

func nextRecoveryTestTimestamp(channel *model.Channel, baseMinutes float64, maxMinutes int) int64 {
	if channel == nil || maxMinutes <= 0 {
		return 0
	}
	info := channel.GetOtherInfo()
	anchor := otherInfoInt64(info, "status_time")
	if channel.TestTime > anchor {
		anchor = channel.TestTime
	}
	failCount := int(otherInfoInt64(info, model.ChannelOtherInfoRecoveryFailCount))
	delay := computeRecoveryBackoffDelaySeconds(failCount, baseMinutes, maxMinutes)
	if nextAt := otherInfoInt64(info, model.ChannelOtherInfoRecoveryNextTestAt); nextAt > 0 {
		if anchor > 0 && delay > 0 && nextAt > anchor+delay {
			return anchor + delay
		}
		return nextAt
	}
	if anchor <= 0 {
		return 0
	}
	return anchor + delay
}

// filterChannelsByRecoveryBackoff throttles scheduled recovery probes for
// auto-disabled channels using exponential backoff so long-term upstream
// outages incur minimal probe overhead while recent failures recover quickly.
func filterChannelsByRecoveryBackoff(channels []*model.Channel, baseMinutes float64, maxMinutes int, nowUnix int64) []*model.Channel {
	if maxMinutes <= 0 {
		return channels
	}
	filtered := make([]*model.Channel, 0, len(channels))
	for _, channel := range channels {
		if channel == nil {
			continue
		}
		if channel.Status == common.ChannelStatusAutoDisabled {
			dueAt := nextRecoveryTestTimestamp(channel, baseMinutes, maxMinutes)
			if dueAt > 0 && nowUnix < dueAt {
				continue
			}
		}
		filtered = append(filtered, channel)
	}
	return filtered
}

func selectChannelTestModel(channel *model.Channel, explicitModel string, strategy string, excludeRaw string) string {
	if trimmed := strings.TrimSpace(explicitModel); trimmed != "" {
		return trimmed
	}
	if channel == nil {
		return "gpt-4o-mini"
	}
	if operation_setting.NormalizeChannelTestModelStrategy(strategy) == operation_setting.ChannelTestModelStrategyRandom {
		customExcludes := operation_setting.ParseChannelTestExcludeKeywords(excludeRaw)
		rawModels := channel.GetModels()
		candidates := make([]string, 0, len(rawModels))
		for _, raw := range rawModels {
			candidate := strings.TrimSpace(raw)
			if candidate == "" || slices.Contains(candidates, candidate) {
				continue
			}
			if shouldExcludeFromRandomChannelTest(candidate, customExcludes) {
				continue
			}
			candidates = append(candidates, candidate)
		}
		if len(candidates) > 0 {
			return candidates[rand.IntN(len(candidates))]
		}
	}
	if channel.TestModel != nil && strings.TrimSpace(*channel.TestModel) != "" {
		return strings.TrimSpace(*channel.TestModel)
	}
	models := channel.GetModels()
	for _, raw := range models {
		if trimmed := strings.TrimSpace(raw); trimmed != "" {
			return trimmed
		}
	}
	return "gpt-4o-mini"
}

func sampleChannelsForScheduledTest(channels []*model.Channel, samplePercent int) []*model.Channel {
	normalized := operation_setting.NormalizeChannelTestSamplePercent(samplePercent)
	if normalized >= operation_setting.MaxChannelTestSamplePercent || len(channels) <= 1 {
		return channels
	}
	count := max(1, int(math.Ceil(float64(len(channels))*float64(normalized)/100.0)))
	if count >= len(channels) {
		return channels
	}
	shuffled := append([]*model.Channel(nil), channels...)
	rand.Shuffle(len(shuffled), func(i, j int) {
		shuffled[i], shuffled[j] = shuffled[j], shuffled[i]
	})
	return shuffled[:count]
}

// TestAllChannels enqueues a channel_test system task instead of running the
// test loop inline. If any channel_test task is already active, the manual run is
// rejected so the caller does not mistake a scheduled run for this manual one.
func TestAllChannels(c *gin.Context) {
	task, created, err := service.EnqueueSystemTask(model.SystemTaskTypeChannelTest, channelTestTaskPayload{
		Mode:   operation_setting.ChannelTestModeScheduledAll,
		Notify: true,
	})
	if err != nil {
		common.ApiError(c, err)
		return
	}
	if !created {
		msg := common.NewMessage("A channel test task is already running or queued. Cannot start this manual task")
		common.ApiErrorStatus(c, http.StatusConflict, msg, gin.H{"data": gin.H{
			"task_id": task.TaskID,
			"status":  task.Status,
			"type":    task.Type,
		}})
		return
	}
	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"message": "",
		"data": gin.H{
			"task_id": task.TaskID,
			"status":  task.Status,
		},
	})
}
func applyChannelTestClientHeaders(c *gin.Context, relayFormat types.RelayFormat) {
	if c == nil || c.Request == nil {
		return
	}
	switch relayFormat {
	case types.RelayFormatClaude:
		c.Request.Header.Set("User-Agent", "Anthropic/JS 0.52.0")
	case types.RelayFormatGemini:
		c.Request.Header.Set("User-Agent", "google-genai-sdk/1.12.0")
		c.Request.Header.Set("X-Goog-Api-Client", "google-genai-sdk/1.12.0")
	default:
		c.Request.Header.Set("User-Agent", "OpenAI/JS 4.104.0")
	}
}
