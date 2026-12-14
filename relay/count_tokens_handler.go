package relay

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strings"

	"github.com/MoeForge/moego/ojson"
	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/model"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/QuantumNous/new-api/relay/helper"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/QuantumNous/new-api/relaykit/types"
	"github.com/QuantumNous/new-api/service"
	"github.com/gin-gonic/gin"
)

// ProxyCountTokens forwards native token-counting requests
// (/v1/messages/count_tokens, /v1/responses/input_tokens, and Gemini :countTokens)
// to upstream channels that natively implement those endpoints.
// When no channel is distributed, the channel does not natively support the endpoint,
// or upstream answers 404/405/501, it returns handled=false so callers can fall back
// to local token estimation.
func ProxyCountTokens(c *gin.Context, info *relaycommon.RelayInfo, request dto.Request) (bool, *types.NewAPIError) {
	if c == nil || info == nil || request == nil || c.GetInt("channel_id") <= 0 {
		return false, nil
	}

	info.InitChannelMeta(c)
	if !supportsNativeCountTokens(info) {
		return false, nil
	}

	cloned, err := cloneCountTokensRequest(request)
	if err != nil {
		return true, types.NewErrorWithStatusCode(err, types.ErrorCodeInvalidRequest, http.StatusBadRequest, types.ErrOptionWithSkipRetry())
	}

	if err := helper.ModelMappedHelper(c, info, cloned); err != nil {
		return true, types.NewError(err, types.ErrorCodeChannelModelMappedError, types.ErrOptionWithSkipRetry())
	}
	if err := helper.StripReasoningModelSuffix(info, cloned); err != nil {
		return true, newConvertRequestFailedError(c, info, err)
	}

	if info.RelayFormat == types.RelayFormatGemini && info.UpstreamModelName != "" {
		info.RequestURLPath = rewriteGeminiCountTokensPathModel(info.RequestURLPath, info.UpstreamModelName)
	}

	adaptor := GetAdaptor(info.ApiType)
	if adaptor == nil {
		return false, nil
	}
	adaptor.Init(info)

	jsonData, err := marshalCountTokensPayload(cloned, info.UpstreamModelName)
	if err != nil {
		return true, types.NewError(err, types.ErrorCodeConvertRequestFailed, types.ErrOptionWithSkipRetry())
	}

	if info.RelayFormat == types.RelayFormatClaude || info.RelayFormat == types.RelayFormatOpenAIResponses {
		jsonData, err = relaycommon.RemoveDisabledFieldsForFormat(jsonData, info.RelayFormat, info.ChannelOtherSettings, info.ChannelSetting.PassThroughBodyEnabled)
		if err != nil {
			return true, types.NewError(err, types.ErrorCodeConvertRequestFailed, types.ErrOptionWithSkipRetry())
		}
	}
	if len(info.ParamOverride) > 0 {
		jsonData, err = relaycommon.ApplyParamOverrideWithRelayInfo(jsonData, info)
		if err != nil {
			return true, newAPIErrorFromParamOverride(err)
		}
	}

	body, closer, err := relaycommon.NewOutboundJSONBody(jsonData)
	if err != nil {
		return true, types.NewError(err, types.ErrorCodeConvertRequestFailed, types.ErrOptionWithSkipRetry())
	}
	defer closer.Close()

	if err := model.DebitUpstreamAttempt(common.GetContextKeyString(c, constant.ContextKeyUpstreamSiteKey), c.GetInt("channel_id")); err != nil {
		return false, nil
	}
	resp, err := adaptor.DoRequest(c, info, body)
	if err != nil {
		return true, types.NewOpenAIError(err, types.ErrorCodeDoRequestFailed, http.StatusBadGateway)
	}

	httpResp, ok := resp.(*http.Response)
	if !ok || httpResp == nil {
		return false, nil
	}

	switch httpResp.StatusCode {
	case http.StatusMethodNotAllowed, http.StatusNotImplemented:
		service.CloseResponseBodyGracefully(httpResp)
		return false, nil
	case http.StatusNotFound:
		if info.RelayFormat == types.RelayFormatClaude {
			rawBody, readErr := io.ReadAll(httpResp.Body)
			service.CloseResponseBodyGracefully(httpResp)
			if readErr == nil && isAnthropicModelNotFoundError(rawBody) {
				httpResp.Body = io.NopCloser(bytes.NewReader(rawBody))
				apiErr := service.RelayErrorHandler(c.Request.Context(), httpResp, false)
				service.ResetStatusCode(apiErr, c.GetString("status_code_mapping"))
				return true, apiErr
			}
			return false, nil
		}
		service.CloseResponseBodyGracefully(httpResp)
		return false, nil
	case http.StatusOK:
		defer service.CloseResponseBodyGracefully(httpResp)
		respBody, readErr := io.ReadAll(httpResp.Body)
		if readErr != nil {
			return true, types.NewError(readErr, types.ErrorCodeReadResponseBodyFailed, types.ErrOptionWithSkipRetry())
		}
		contentType := httpResp.Header.Get("Content-Type")
		if strings.TrimSpace(contentType) == "" {
			contentType = "application/json; charset=utf-8"
		}
		c.Data(http.StatusOK, contentType, respBody)
		return true, nil
	default:
		apiErr := service.RelayErrorHandler(c.Request.Context(), httpResp, false)
		service.ResetStatusCode(apiErr, c.GetString("status_code_mapping"))
		return true, apiErr
	}
}

func supportsNativeCountTokens(info *relaycommon.RelayInfo) bool {
	if info == nil || info.ChannelMeta == nil {
		return false
	}
	switch info.RelayFormat {
	case types.RelayFormatClaude:
		switch info.ChannelType {
		case constant.ChannelTypeAnthropic, constant.ChannelTypeNewAPI, constant.ChannelTypeSub2API:
			return true
		}
		if constant.IsAdvancedCustomChannel(info.ChannelType) {
			cfg := info.ChannelOtherSettings.AdvancedCustom
			if cfg == nil {
				return false
			}
			if route, ok := cfg.MatchPathForModel("/v1/messages/count_tokens", info.OriginModelName); ok && route.IsNative() {
				return true
			}
			if route, ok := cfg.MatchPathForModel("/v1/messages", info.OriginModelName); ok && route.IsNative() {
				return true
			}
		}
		return false
	case types.RelayFormatOpenAIResponses:
		switch info.ChannelType {
		case constant.ChannelTypeOpenAI, constant.ChannelTypeAzure, constant.ChannelTypeNewAPI, constant.ChannelTypeSub2API:
			return true
		}
		if constant.IsAdvancedCustomChannel(info.ChannelType) {
			cfg := info.ChannelOtherSettings.AdvancedCustom
			if cfg == nil {
				return false
			}
			if route, ok := cfg.MatchPathForModel("/v1/responses/input_tokens", info.OriginModelName); ok && route.IsNative() {
				return true
			}
			if route, ok := cfg.MatchPathForModel("/v1/responses", info.OriginModelName); ok && route.IsNative() {
				return true
			}
		}
		return false
	case types.RelayFormatGemini:
		switch info.ChannelType {
		case constant.ChannelTypeGemini, constant.ChannelTypeVertexAi, constant.ChannelTypeNewAPI, constant.ChannelTypeSub2API:
			return true
		}
		if constant.IsAdvancedCustomChannel(info.ChannelType) {
			cfg := info.ChannelOtherSettings.AdvancedCustom
			if cfg == nil {
				return false
			}
			cleanPath := strings.Split(info.RequestURLPath, "?")[0]
			if route, ok := cfg.MatchPathForModel(cleanPath, info.OriginModelName); ok && route.IsNative() {
				return true
			}
			if strings.HasSuffix(cleanPath, ":countTokens") {
				fallback := strings.TrimSuffix(cleanPath, ":countTokens") + ":generateContent"
				if route, ok := cfg.MatchPathForModel(fallback, info.OriginModelName); ok && route.IsNative() {
					return true
				}
			}
		}
		return false
	default:
		return false
	}
}

func cloneCountTokensRequest(request dto.Request) (dto.Request, error) {
	switch typed := request.(type) {
	case *dto.ClaudeRequest:
		return common.DeepCopy(typed)
	case *dto.OpenAIResponsesRequest:
		return common.DeepCopy(typed)
	case *dto.GeminiChatRequest:
		return common.DeepCopy(typed)
	default:
		return nil, fmt.Errorf("unsupported count tokens request type: %T", request)
	}
}

func isAnthropicModelNotFoundError(body []byte) bool {
	errType := strings.TrimSpace(strings.ToLower(ojson.GetBytes(body, "error.type").String()))
	if errType != "not_found_error" {
		return false
	}
	msg := strings.ToLower(ojson.GetBytes(body, "error.message").String())
	// Route-level 404s like "Not found" or "Invalid URL" should still allow local fallback.
	return strings.Contains(msg, "model")
}

func marshalCountTokensPayload(request dto.Request, upstreamModel string) ([]byte, error) {
	if geminiReq, ok := request.(*dto.GeminiChatRequest); ok && geminiReq != nil {
		if len(geminiReq.Contents) == 0 && len(geminiReq.Requests) == 0 &&
			(len(geminiReq.Extra["generateContentRequest"]) > 0 || len(geminiReq.Extra["generate_content_request"]) > 0) {
			payload := make(map[string]json.RawMessage, len(geminiReq.Extra))
			for key, val := range geminiReq.Extra {
				if upstreamModel != "" && (key == "generateContentRequest" || key == "generate_content_request") && ojson.GetBytes(val, "model").Exists() {
					doc := ojson.NewDoc(val)
					if err := doc.Set("model", "models/"+strings.TrimPrefix(upstreamModel, "models/")); err == nil {
						val = doc.Bytes()
					}
				}
				payload[key] = val
			}
			return common.Marshal(payload)
		}
		// Google's models.countTokens API rejects a top-level "generationConfig"
		// object (even when empty). Omit it unless the caller explicitly populated it.
		encoded, err := common.Marshal(geminiReq)
		if err != nil {
			return nil, err
		}
		if genCfg := ojson.GetBytes(encoded, "generationConfig"); genCfg.Exists() && genCfg.IsObject() && len(genCfg.Map()) == 0 {
			doc := ojson.NewDoc(encoded)
			if delErr := relaycommon.DeleteJSONMember(doc, "generationConfig"); delErr == nil {
				encoded = doc.Bytes()
			}
		}
		return encoded, nil
	}
	return common.Marshal(request)
}

func rewriteGeminiCountTokensPathModel(requestURLPath string, upstreamModel string) string {
	pathPart, queryPart, hasQuery := strings.Cut(requestURLPath, "?")
	const marker = "/models/"
	idx := strings.Index(pathPart, marker)
	if idx < 0 {
		return requestURLPath
	}
	rest := pathPart[idx+len(marker):]
	_, action, hasColon := strings.Cut(rest, ":")
	if !hasColon {
		return requestURLPath
	}
	rewritten := pathPart[:idx+len(marker)] + upstreamModel + ":" + action
	if hasQuery {
		return rewritten + "?" + queryPart
	}
	return rewritten
}
