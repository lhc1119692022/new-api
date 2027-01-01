package controller

import (
	"context"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	taskdto "github.com/QuantumNous/new-api/dto"
	"github.com/QuantumNous/new-api/i18n"
	"github.com/QuantumNous/new-api/logger"
	"github.com/QuantumNous/new-api/middleware"
	"github.com/QuantumNous/new-api/model"
	channelrouting "github.com/QuantumNous/new-api/pkg/channel_routing"
	pluginruntime "github.com/QuantumNous/new-api/pkg/jsplugin"
	perfmetrics "github.com/QuantumNous/new-api/pkg/perf_metrics"
	"github.com/QuantumNous/new-api/relay"
	"github.com/QuantumNous/new-api/relay/channel/task/taskcommon"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	relayconstant "github.com/QuantumNous/new-api/relay/constant"
	"github.com/QuantumNous/new-api/relay/helper"
	"github.com/QuantumNous/new-api/relay/requestplugin"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/QuantumNous/new-api/relaykit/types"
	"github.com/QuantumNous/new-api/service"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"github.com/QuantumNous/new-api/setting/ratio_setting"

	"github.com/gin-gonic/gin"
	"github.com/gorilla/websocket"
)

// Return the exact GroupRatio key, never a channel label, group description
// or user-management group. Escape non-ASCII names for HTTP headers.
func setBillingGroupHeader(c *gin.Context, group string) {
	const header = "X-MagiRouter-Group"
	group = strings.TrimSpace(group)
	if !ratio_setting.IsBillingGroup(group) {
		c.Header(header, "")
		return
	}
	c.Header(header, url.PathEscape(group))
}

func relayHandler(c *gin.Context, info *relaycommon.RelayInfo) *types.NewAPIError {
	var err *types.NewAPIError
	switch info.RelayMode {
	case relayconstant.RelayModeImagesGenerations, relayconstant.RelayModeImagesEdits:
		err = relay.ImageHelper(c, info)
	case relayconstant.RelayModeAudioSpeech:
		fallthrough
	case relayconstant.RelayModeAudioTranslation:
		fallthrough
	case relayconstant.RelayModeAudioTranscription:
		err = relay.AudioHelper(c, info)
	case relayconstant.RelayModeRerank:
		err = relay.RerankHelper(c, info)
	case relayconstant.RelayModeEmbeddings:
		err = relay.EmbeddingHelper(c, info)
	case relayconstant.RelayModeResponses, relayconstant.RelayModeResponsesCompact:
		err = relay.ResponsesHelper(c, info)
	case relayconstant.RelayModeAlphaSearch:
		err = relay.AlphaSearchHelper(c, info)
	case relayconstant.RelayModeToolsSearch, relayconstant.RelayModeToolsFetch:
		err = relay.DeepSeekToolsHelper(c, info)
	default:
		err = relay.TextHelper(c, info)
	}
	return err
}

func geminiRelayHandler(c *gin.Context, info *relaycommon.RelayInfo) *types.NewAPIError {
	var err *types.NewAPIError
	if strings.Contains(c.Request.URL.Path, "embed") {
		err = relay.GeminiEmbeddingHandler(c, info)
	} else {
		err = relay.GeminiHelper(c, info)
	}
	return err
}

const (
	imageKeepAliveDelay    = 50 * time.Second
	minImageKeepAliveDelay = 5 * time.Second
	imageKeepAliveInterval = 20 * time.Second
)

func effectiveImageKeepAliveDelay(c *gin.Context) time.Duration {
	if c != nil {
		if startTime := common.GetContextKeyTime(c, constant.ContextKeyRequestStartTime); !startTime.IsZero() {
			remaining := imageKeepAliveDelay - time.Since(startTime)
			if remaining < minImageKeepAliveDelay {
				return minImageKeepAliveDelay
			}
			if remaining < imageKeepAliveDelay {
				return remaining
			}
		}
	}
	return imageKeepAliveDelay
}

func Relay(c *gin.Context, relayFormat types.RelayFormat) {

	requestId := c.GetString(common.RequestIdKey)
	//group := common.GetContextKeyString(c, constant.ContextKeyUsingGroup)
	//originalModel := common.GetContextKeyString(c, constant.ContextKeyOriginalModel)

	var (
		newAPIError *types.NewAPIError
		ws          *websocket.Conn
	)

	if relayFormat == types.RelayFormatOpenAIRealtime {
		var err error
		ws, err = upgrader.Upgrade(c.Writer, c.Request, nil)
		if err != nil {
			helper.WssError(c, ws, types.NewError(err, types.ErrorCodeGetChannelFailed, types.ErrOptionWithSkipRetry()).ToOpenAIError())
			return
		}
		defer ws.Close()
	}

	var relayInfo *relaycommon.RelayInfo
	var settledStreamErr *types.NewAPIError
	var ingressRecord []relaycommon.RequestPluginRecord
	// Registered first so that it runs last: the request plugins' report
	// hooks receive the request once the client has the whole response and
	// the request has settled.
	defer func() {
		requestplugin.Report(c, relayFormat, relayInfo, ingressRecord, newAPIError)
	}()

	defer func() {
		// An interrupted stream may already have delivered and settled output.
		// Report it after billing, outside the retry and refund paths.
		if newAPIError == nil && settledStreamErr != nil {
			newAPIError = settledStreamErr
		}
		if newAPIError != nil {
			service.RecordRequestPolicyTermination(c, newAPIError)
			logger.LogError(c, common.LogText("relay error: %s", common.LocalLogPreview(newAPIError.Error())))
			upstreamURLs := common.UpstreamAddresses(c)
			if relayFormat != types.RelayFormatOpenAIRealtime && c.Writer.Written() &&
				strings.HasPrefix(c.Writer.Header().Get("Content-Type"), "text/event-stream") {
				writeRelayStreamError(c, relayFormat, newAPIError)
				return
			}
			if relayFormat != types.RelayFormatOpenAIRealtime {
				c.Header("Content-Type", "application/json; charset=utf-8")
			}
			switch relayFormat {
			case types.RelayFormatOpenAIRealtime:
				helper.WssError(c, ws, service.SanitizeClientOpenAIError(newAPIError, requestId, upstreamURLs...))
			case types.RelayFormatClaude:
				c.JSON(newAPIError.StatusCode, gin.H{
					"type":  "error",
					"error": service.SanitizeClientClaudeError(newAPIError, requestId, upstreamURLs...),
				})
			default:
				clientErr := service.SanitizeClientOpenAIError(newAPIError, requestId, upstreamURLs...)
				body := gin.H{}
				if service.IsUnconfirmedMidjourneyDelivery(newAPIError) {
					// Clients may otherwise automatically replay a 5xx POST.
					c.Header("X-Should-Retry", "false")
					body["safe_to_retry"] = false
					clientErr.Message = i18n.T(c, i18n.MsgRelayMidjourneyUnconfirmed)
					if requestId != "" {
						clientErr.Message = common.MessageWithRequestId(clientErr.Message, requestId)
					}
				}
				body["error"] = clientErr
				c.JSON(newAPIError.StatusCode, body)
			}
		}
	}()

	// Ingress takes the request plugin plan and may patch the stored body
	// before it is parsed. A Realtime session runs its instances on its
	// events instead.
	var ingressSteps []relaycommon.RequestPluginStep
	if relayFormat == types.RelayFormatOpenAIRealtime {
		requestplugin.StartRealtime(c)
	} else if ingressSteps, ingressRecord, newAPIError = requestplugin.Ingress(c, relayFormat); newAPIError != nil {
		// The request reached no channel; its error log shows what the
		// plugins did.
		ingress := &relaycommon.RelayInfo{}
		ingress.SetRequestPluginIngress(ingressSteps, ingressRecord)
		service.RecordRelayErrorLog(c, 0, newAPIError, ingress)
		return
	}

	request, err := helper.GetAndValidateRequest(c, relayFormat)
	if err != nil {
		// Map "request body too large" to 413 so clients can handle it correctly
		if common.IsRequestBodyTooLargeError(err) || errors.Is(err, common.ErrRequestBodyTooLarge) {
			newAPIError = types.NewErrorWithStatusCode(err, types.ErrorCodeReadRequestBodyFailed, http.StatusRequestEntityTooLarge, types.ErrOptionWithSkipRetry())
		} else {
			newAPIError = types.NewError(err, types.ErrorCodeInvalidRequest, types.ErrOptionWithStatusCode(http.StatusBadRequest), types.ErrOptionWithSkipRetry())
		}
		return
	}

	relayInfo, err = relaycommon.GenRelayInfo(c, relayFormat, request, ws)
	if err != nil {
		newAPIError = types.NewError(err, types.ErrorCodeGenRelayInfoFailed)
		return
	}
	relayInfo.SetRequestPluginIngress(ingressSteps, ingressRecord)

	var finishImageTask func(*types.NewAPIError)
	defer func() {
		recovered := recover()
		resultErr := newAPIError
		if recovered != nil {
			resultErr = types.NewError(fmt.Errorf("relay panic: %v", recovered), types.ErrorCodeBadResponse)
		}
		if relayFormat != types.RelayFormatOpenAIRealtime {
			perfmetrics.RecordRelayResult(c.Request.Context(), relayInfo, resultErr)
		}
		if finishImageTask != nil {
			finishImageTask(resultErr)
		}
		if recovered != nil {
			panic(recovered)
		}
	}()

	generalSettings := operation_setting.GetGeneralSetting()
	if relayFormat == types.RelayFormatClaude && relayInfo.IsStream && generalSettings.PingIntervalEnabled {
		stopKeepAlive := helper.StartStreamKeepAlive(c, time.Duration(generalSettings.PingIntervalSeconds)*time.Second)
		defer stopKeepAlive()
	}

	if newAPIError = relay.PrepareRequestBilling(c, relayInfo); newAPIError != nil {
		return
	}
	defer func() {
		newAPIError = relay.RefundFailedRequestBilling(c, relayInfo, newAPIError)
	}()
	imageRequest := relayFormat == types.RelayFormatOpenAIImage || (relayFormat == types.RelayFormatGemini && common.IsGeminiNativeImageModel(relayInfo.OriginModelName))
	if imageRequest {
		finishImageTask = service.TrackImageRequest(c, relayInfo)
	}
	if !relayInfo.IsStream && relayFormat != types.RelayFormatOpenAIRealtime {
		stopWatch := service.WatchClientDisconnect(c)
		defer stopWatch()
		// Cloudflare drops a request that has not received a byte for about two
		// minutes, which slow images exceed. The status is 200 from the first
		// byte on, so other clients keep getting the real status code.
		if imageRequest && c.GetHeader("CF-Ray") != "" {
			stopKeepAlive := helper.StartJSONKeepAlive(c, effectiveImageKeepAliveDelay(c), imageKeepAliveInterval)
			defer stopKeepAlive()
		}
	}

	retryParam := &service.RetryParam{
		Ctx:         c,
		TokenGroup:  relayInfo.TokenGroup,
		ModelName:   relayInfo.OriginModelName,
		RequestPath: c.Request.URL.Path,
		Retry:       common.GetPointer(0),
	}
	relayInfo.RetryIndex = 0
	relayInfo.LastError = nil

	errorLogRecorded := false
	lastChannelID := 0
	var rateLimitBackoff rateLimitRetryBackoff
	for ; retryParam.GetRetry() <= common.RetryTimes; retryParam.IncreaseRetry() {
		if c.Request != nil {
			if reqErr := c.Request.Context().Err(); reqErr != nil {
				newAPIError = requestContextDoneAPIError(reqErr)
				recordRequestContextStopPolicy(c, lastChannelID, reqErr, newAPIError)
				break
			}
		}
		relayInfo.StreamStatus = nil
		relayInfo.PerformanceBusinessRejection = false
		relayInfo.PerformanceOutputTokens = 0
		relayInfo.PerformancePromptTokens = 0
		relayInfo.PerformanceCachedTokens = 0
		isRetryAttempt := retryParam.GetRetry() > 0 || len(c.GetStringSlice("use_channel")) > 0
		if isRetryAttempt {
			relayInfo.ResetAttemptTiming()
		} else {
			relayInfo.ResetStreamOutputTiming()
		}
		relayInfo.RetryIndex = retryParam.GetRetry()
		channel, channelErr := getChannel(c, relayInfo, retryParam)
		if channelErr != nil {
			logger.LogError(c, channelErr.Error())
			// Why the last upstream refused or timed out tells the user more
			// than that no other channel is left.
			if newAPIError == nil || (newAPIError.StatusCode != http.StatusBadRequest && newAPIError.StatusCode != http.StatusGatewayTimeout && newAPIError.StatusCode != 524) {
				newAPIError = channelErr
			}
			break
		}
		channelKey := common.GetContextKeyString(c, constant.ContextKeyChannelKey)
		if isRetryAttempt {
			if service.RepeatsChannelRejection(c, channel) {
				recordRetryStopPolicy(c, channel.Id, newAPIError, service.PolicyDecision{Action: "stop", Reason: "no_other_channel", Source: "routing"})
				break
			}
			retryIndex := max(retryParam.GetRetry(), len(c.GetStringSlice("use_channel")))
			waited, budgetExceeded, waitErr := rateLimitBackoff.wait(c, channel.Id, channelKey, retryIndex)
			if waitErr != nil {
				newAPIError = requestContextDoneAPIError(waitErr)
				recordRequestContextStopPolicy(c, channel.Id, waitErr, newAPIError)
				break
			}
			if budgetExceeded {
				recordRetryTimeBudgetExhaustedPolicy(c, channel.Id, newAPIError)
				break
			}
			if waited {
				relayInfo.ResetAttemptTiming()
			}
		}
		lastChannelID = channel.Id
		service.AppendUsedChannel(c, channel.Id)
		if billingErr := relay.PrepareBillingForSelectedGroup(c, relayInfo); billingErr != nil {
			newAPIError = billingErr
			break
		}

		bodyStorage, bodyErr := common.GetBodyStorage(c)
		if bodyErr != nil {
			// Ensure consistent 413 for oversized bodies even when error occurs later (e.g., retry path)
			if common.IsRequestBodyTooLargeError(bodyErr) || errors.Is(bodyErr, common.ErrRequestBodyTooLarge) {
				newAPIError = types.NewErrorWithStatusCode(bodyErr, types.ErrorCodeReadRequestBodyFailed, http.StatusRequestEntityTooLarge, types.ErrOptionWithSkipRetry())
			} else {
				newAPIError = types.NewErrorWithStatusCode(bodyErr, types.ErrorCodeReadRequestBodyFailed, http.StatusBadRequest, types.ErrOptionWithSkipRetry())
			}
			break
		}
		c.Request.Body = io.NopCloser(bodyStorage)

		if err := model.CheckUpstreamBudget(common.GetContextKeyString(c, constant.ContextKeyUpstreamSiteKey), channel.Id); err != nil {
			newAPIError = types.NewErrorWithStatusCode(model.ErrUpstreamBudget, types.ErrorCodeGetChannelFailed, http.StatusServiceUnavailable, types.ErrOptionWithSkipRetry())
			break
		}
		// Re-evaluate on every attempt: automatic selection may cross groups.
		if imageRequest {
			setBillingGroupHeader(c, relayInfo.UsingGroup)
		}
		// The request plugins' reply checks read the answer this attempt
		// writes; without a reply instance nothing changes.
		finishReply := requestplugin.Reply(c, relayFormat, relayInfo)
		attemptStart := relayInfo.EffectiveAttemptStartTime()
		func() {
			releaseInFlight := channelrouting.AcquireInFlight(channel.Id, relayInfo.OriginModelName)
			defer releaseInFlight()
			switch relayFormat {
			case types.RelayFormatOpenAIRealtime:
				newAPIError = relay.WssHelper(c, relayInfo)
			case types.RelayFormatClaude:
				newAPIError = relay.ClaudeHelper(c, relayInfo)
			case types.RelayFormatGemini:
				newAPIError = geminiRelayHandler(c, relayInfo)
			default:
				newAPIError = relayHandler(c, relayInfo)
			}
		}()
		finishReply()

		var streamErr *types.NewAPIError
		if newAPIError == nil {
			streamErr = service.SyntheticStreamFailureError(relayInfo.StreamStatus)
			if streamErr != nil && relayInfo.IsStream && !imageRequest && c.Request.Context().Err() == nil && relayInfo.StreamStatus.MissingTerminal() {
				switch relayFormat {
				case types.RelayFormatClaude, types.RelayFormatOpenAI, types.RelayFormatOpenAIResponses:
					settledStreamErr = streamErr
				}
			}
		}
		if relayFormat != types.RelayFormatOpenAIRealtime {
			outcome := service.ClassifyChannelAttemptWithStream(c, newAPIError, relayInfo.StreamStatus)
			if !outcome.Ignore {
				var ttftMs, latencyMs int64
				if !attemptStart.IsZero() {
					if relayInfo.IsStream && relayInfo.HasSendResponse() {
						ttftMs = max(int64(0), relayInfo.FirstResponseTime.Sub(attemptStart).Milliseconds())
					}
					latencyMs = max(int64(0), time.Since(attemptStart).Milliseconds())
				}
				peerMedianMs := channelrouting.PeerMedianTtftMs(model.GetChannelPeerIDs(relayInfo.UsingGroup, relayInfo.OriginModelName))
				channelrouting.RecordAttempt(channel.Id, channelrouting.AttemptSample{
					Model:               relayInfo.OriginModelName,
					TtftMs:              ttftMs,
					LatencyMs:           latencyMs,
					Success:             outcome.Success,
					FailureKind:         outcome.FailureKind,
					InterruptedStream:   outcome.InterruptedStream,
					PeerMedianMs:        peerMedianMs,
					SkipLatencyDemotion: imageRequest || common.IsImageGenerationModel(relayInfo.OriginModelName) || common.IsGeminiNativeImageModel(relayInfo.OriginModelName),
				})
			}
		}

		if newAPIError == nil {
			service.MarkRequestPolicySuccess(c, relayInfo.StreamStatus)
			if streamErr != nil {
				channelErrSnapshot := *types.NewChannelError(channel.Id, channel.Type, channel.Name, channel.ChannelInfo.IsMultiKey, common.GetContextKeyString(c, constant.ContextKeyChannelKey), channel.GetAutoBan())
				disabled := service.HandleChannelErrorAndReportDisable(c, channelErrSnapshot, streamErr)
				if service.ShouldEvictChannelAffinityOnFailure(c, streamErr, disabled) {
					service.ClearCurrentChannelAffinityCache(c)
				}
			}
			relayInfo.LastError = nil
			return
		}

		newAPIError = service.NormalizeViolationFeeError(newAPIError)
		relayInfo.LastError = newAPIError

		decision := service.DecideRelayRetry(c, newAPIError, common.RetryTimes-retryParam.GetRetry())
		service.RecordPolicyFailure(c, channel.Id, newAPIError, decision)
		channelErrSnapshot := *types.NewChannelError(channel.Id, channel.Type, channel.Name, channel.ChannelInfo.IsMultiKey, channelKey, channel.GetAutoBan())
		if decision.Action == "retry" {
			rateLimitBackoff.record(channel.Id, channelKey, newAPIError.StatusCode)
			service.ClearCurrentChannelAffinityCache(c)
			service.HandleChannelError(c, channelErrSnapshot, newAPIError)
			continue
		}
		disabled := processChannelErrorAndReportDisable(c, channelErrSnapshot, newAPIError, relayInfo)
		errorLogRecorded = true
		if service.ShouldEvictChannelAffinityOnFailure(c, newAPIError, disabled) {
			service.ClearCurrentChannelAffinityCache(c)
		}
		break
	}
	if newAPIError != nil && !errorLogRecorded && (lastChannelID > 0 || len(c.GetStringSlice("use_channel")) > 0 || retryParam.GetRetry() > 0) {
		service.RecordRequestPolicyTermination(c, newAPIError)
		service.RecordRelayErrorLog(c, lastChannelID, newAPIError, relayInfo)
	}

	useChannel := c.GetStringSlice("use_channel")
	if len(useChannel) > 1 {
		retryLogStr := common.LogText("retry: %s", strings.Trim(strings.Join(strings.Fields(fmt.Sprint(useChannel)), "->"), "[]"))
		logger.LogInfo(c, retryLogStr)
	}
}

func writeRelayStreamError(c *gin.Context, format types.RelayFormat, apiError *types.NewAPIError) {
	// 心跳提交响应头后，最终错误继续通过同一个流返回。
	status, _ := common.GetContextKeyType[*relaycommon.StreamStatus](c, constant.ContextKeyResponseStreamStatus)
	if status == nil {
		status = relaycommon.NewStreamStatus()
		common.SetContextKey(c, constant.ContextKeyResponseStreamStatus, status)
	}
	status.MarkFailed(string(apiError.GetErrorCode()), string(apiError.GetErrorType()), apiError.StatusCode)
	upstreamURLs := common.UpstreamAddresses(c)
	requestId := c.GetString(common.RequestIdKey)
	if format == types.RelayFormatClaude {
		_ = helper.ClaudeData(c, dto.ClaudeResponse{Type: "error", Error: service.SanitizeClientClaudeError(apiError, requestId, upstreamURLs...)})
		return
	}
	clientErr := service.SanitizeClientOpenAIError(apiError, requestId, upstreamURLs...)
	if format == types.RelayFormatOpenAIResponses {
		// Responses uses a flat error event, not Chat's error + [DONE].
		data, err := common.Marshal(gin.H{"type": "error", "code": clientErr.Code, "message": clientErr.Message, "param": nil})
		if err == nil {
			_ = helper.ResponseChunkData(c, dto.ResponsesStreamResponse{Type: "error"}, string(data))
		}
		return
	}
	_ = helper.ObjectData(c, gin.H{"error": clientErr})
	helper.Done(c)
}

// CountClaudeTokens implements Anthropic's token-counting utility endpoint.
// When routed to a natively compatible upstream channel it proxies directly to
// upstream /v1/messages/count_tokens; otherwise it falls back to local counting.
func CountClaudeTokens(c *gin.Context) {
	request, err := helper.GetAndValidateClaudeRequest(c)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{
			"type": "error",
			"error": gin.H{
				"type":    "invalid_request_error",
				"message": common.MessageWithRequestId(err.Error(), c.GetString(common.RequestIdKey)),
			},
		})
		return
	}

	info := relaycommon.GenRelayInfoClaude(c, request)
	if handled, apiErr := relay.ProxyCountTokens(c, info, request); handled {
		if apiErr != nil {
			statusCode := apiErr.StatusCode
			if statusCode <= 0 {
				statusCode = http.StatusInternalServerError
			}
			c.JSON(statusCode, gin.H{
				"type":  "error",
				"error": service.SanitizeClientClaudeError(apiErr, c.GetString(common.RequestIdKey), common.UpstreamAddresses(c)...),
			})
		}
		return
	}

	inputTokens, err := service.CountRequestToken(c, request.GetTokenCountMeta(), info)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{
			"type": "error",
			"error": gin.H{
				"type":    "api_error",
				"message": common.MessageWithRequestId(err.Error(), c.GetString(common.RequestIdKey)),
			},
		})
		return
	}

	c.JSON(http.StatusOK, gin.H{"input_tokens": inputTokens})
}

// CountOpenAIResponsesInputTokens implements OpenAI's /v1/responses/input_tokens endpoint.
// It proxies to compatible upstreams and falls back to local estimation otherwise.
func CountOpenAIResponsesInputTokens(c *gin.Context) {
	request := &dto.OpenAIResponsesRequest{}
	if err := common.UnmarshalBodyReusableNoCopy(c, request); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{
			"error": gin.H{
				"type":    "invalid_request_error",
				"message": common.MessageWithRequestId(err.Error(), c.GetString(common.RequestIdKey)),
			},
		})
		return
	}
	if request.Model == "" {
		request.Model = common.GetContextKeyString(c, constant.ContextKeyOriginalModel)
	}
	if request.Model == "" {
		c.JSON(http.StatusBadRequest, gin.H{
			"error": gin.H{
				"type":    "invalid_request_error",
				"message": common.MessageWithRequestId("model is required", c.GetString(common.RequestIdKey)),
			},
		})
		return
	}

	info := relaycommon.GenRelayInfoResponses(c, request)
	if handled, apiErr := relay.ProxyCountTokens(c, info, request); handled {
		if apiErr != nil {
			statusCode := apiErr.StatusCode
			if statusCode <= 0 {
				statusCode = http.StatusInternalServerError
			}
			c.JSON(statusCode, gin.H{
				"error": service.SanitizeClientOpenAIError(apiErr, c.GetString(common.RequestIdKey), common.UpstreamAddresses(c)...),
			})
		}
		return
	}

	inputTokens, err := service.CountRequestToken(c, request.GetTokenCountMeta(), info)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{
			"error": gin.H{
				"type":    "api_error",
				"message": common.MessageWithRequestId(err.Error(), c.GetString(common.RequestIdKey)),
			},
		})
		return
	}

	c.JSON(http.StatusOK, gin.H{
		"object":       "response.input_tokens",
		"input_tokens": inputTokens,
	})
}

// CountGeminiTokens implements Google Gemini's :countTokens endpoint.
// It proxies to compatible Gemini/Vertex/NewAPI upstreams and falls back to local estimation.
func CountGeminiTokens(c *gin.Context) {
	request := &dto.GeminiChatRequest{}
	if err := common.UnmarshalBodyReusableNoCopy(c, request); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{
			"error": gin.H{
				"code":    http.StatusBadRequest,
				"message": common.MessageWithRequestId(err.Error(), c.GetString(common.RequestIdKey)),
				"status":  "INVALID_ARGUMENT",
			},
		})
		return
	}
	if len(request.Contents) == 0 && len(request.Requests) == 0 && len(request.Extra["generateContentRequest"]) == 0 && len(request.Extra["generate_content_request"]) == 0 {
		c.JSON(http.StatusBadRequest, gin.H{
			"error": gin.H{
				"code":    http.StatusBadRequest,
				"message": common.MessageWithRequestId("contents is required", c.GetString(common.RequestIdKey)),
				"status":  "INVALID_ARGUMENT",
			},
		})
		return
	}

	info := relaycommon.GenRelayInfoGemini(c, request)
	if handled, apiErr := relay.ProxyCountTokens(c, info, request); handled {
		if apiErr != nil {
			statusCode := apiErr.StatusCode
			if statusCode <= 0 {
				statusCode = http.StatusInternalServerError
			}
			sanitized := service.SanitizeClientOpenAIError(apiErr, c.GetString(common.RequestIdKey), common.UpstreamAddresses(c)...)
			c.JSON(statusCode, gin.H{
				"error": gin.H{
					"code":    statusCode,
					"message": sanitized.Message,
					"status":  sanitized.Type,
				},
			})
		}
		return
	}

	countMeta := request.GetTokenCountMeta()
	if len(request.Contents) == 0 && len(request.Requests) == 0 {
		rawInner := request.Extra["generateContentRequest"]
		if len(rawInner) == 0 {
			rawInner = request.Extra["generate_content_request"]
		}
		if len(rawInner) > 0 {
			var inner dto.GeminiChatRequest
			if unmarshalErr := common.Unmarshal(rawInner, &inner); unmarshalErr == nil {
				countMeta = inner.GetTokenCountMeta()
			}
		}
	}
	inputTokens, err := service.CountRequestToken(c, countMeta, info)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{
			"error": gin.H{
				"code":    http.StatusInternalServerError,
				"message": common.MessageWithRequestId(err.Error(), c.GetString(common.RequestIdKey)),
				"status":  "INTERNAL",
			},
		})
		return
	}

	c.JSON(http.StatusOK, gin.H{"totalTokens": inputTokens})
}

var upgrader = websocket.Upgrader{
	Subprotocols: []string{"realtime", "responses"}, // WS 握手支持的协议，如果有使用 Sec-WebSocket-Protocol，则必须在此声明对应的 Protocol
	CheckOrigin: func(r *http.Request) bool {
		return true // 允许跨域
	},
}

func requestContextDoneAPIError(ctxErr error) *types.NewAPIError {
	if errors.Is(ctxErr, context.Canceled) {
		return types.NewErrorWithStatusCode(
			context.Canceled,
			types.ErrorCodeClientDisconnected,
			499,
			types.ErrOptionWithSkipRetry(),
		)
	}
	return types.NewErrorWithStatusCode(
		ctxErr,
		types.ErrorCodeDoRequestFailed,
		http.StatusRequestTimeout,
		types.ErrOptionWithSkipRetry(),
	)
}

func recordRequestContextStopPolicy(c *gin.Context, channelID int, ctxErr error, apiErr *types.NewAPIError) {
	if c == nil || apiErr == nil {
		return
	}
	decision := service.PolicyDecision{Action: "stop", Reason: "request_timeout", Source: "system"}
	if errors.Is(ctxErr, context.Canceled) {
		decision = service.PolicyDecision{Action: "stop", Reason: "client_disconnected", Source: "client"}
	}
	service.RequestPolicy(c).AddEvent(service.PolicyEvent{
		ChannelID: channelID,
		Status:    apiErr.StatusCode,
		ErrorCode: string(apiErr.GetErrorCode()),
		Decision:  decision,
		Health:    "unchanged",
	})
}

func getChannel(c *gin.Context, info *relaycommon.RelayInfo, retryParam *service.RetryParam) (*model.Channel, *types.NewAPIError) {
	if info.ChannelMeta == nil {
		autoBan := c.GetBool("auto_ban")
		autoBanInt := 1
		if !autoBan {
			autoBanInt = 0
		}
		channel := &model.Channel{
			Id:      c.GetInt("channel_id"),
			Type:    c.GetInt("channel_type"),
			Name:    c.GetString("channel_name"),
			AutoBan: &autoBanInt,
		}
		service.RequestPolicy(c).BeginAttempt(channel, info.UsingGroup)
		return channel, nil
	}
	channel, selectGroup, err := service.CacheGetRandomSatisfiedChannel(retryParam)
	if err != nil {
		return nil, types.NewError(errors.New(i18n.T(c, i18n.MsgRelayRetryGetChannelFailed, map[string]any{"Group": selectGroup, "Model": info.OriginModelName, "Error": err.Error()})), types.ErrorCodeGetChannelFailed, types.ErrOptionWithSkipRetry())
	}
	if channel == nil {
		return nil, types.NewError(errors.New(i18n.T(c, i18n.MsgRelayRetryNoAvailableChannel, map[string]any{"Group": selectGroup, "Model": info.OriginModelName})), types.ErrorCodeGetChannelFailed, types.ErrOptionWithSkipRetry())
	}

	info.PriceData.GroupRatioInfo = helper.HandleGroupRatio(c, info)

	service.RequestPolicy(c).BeginAttempt(channel, selectGroup)
	newAPIError := middleware.SetupContextForSelectedChannel(c, channel, info.OriginModelName)
	if newAPIError != nil {
		return nil, newAPIError
	}
	return channel, nil
}

func processChannelError(c *gin.Context, channelError types.ChannelError, err *types.NewAPIError, relayInfo *relaycommon.RelayInfo) {
	service.ProcessChannelError(c, channelError, err, relayInfo)
}

func processChannelErrorAndReportDisable(c *gin.Context, channelError types.ChannelError, err *types.NewAPIError, relayInfo *relaycommon.RelayInfo) bool {
	return service.ProcessChannelErrorAndReportDisable(c, channelError, err, relayInfo)
}

func RelayMidjourney(c *gin.Context) {
	policy := service.RequestPolicy(c)
	defer func() {
		if policy.Attempts > 0 && !policy.Successful {
			service.RecordRequestPolicyTermination(c, types.NewErrorWithStatusCode(errors.New("Midjourney submission failed"), types.ErrorCodeBadResponseStatusCode, http.StatusBadGateway, types.ErrOptionWithSkipRetry()))
		}
	}()
	var relayInfo *relaycommon.RelayInfo
	var reportErr *types.NewAPIError
	// Registered first so that it runs last: the request plugins' report
	// hooks receive a submission once the client has the response.
	defer func() {
		requestplugin.Report(c, types.RelayFormatMjProxy, relayInfo, nil, reportErr)
	}()
	relayInfo, err := relaycommon.GenRelayInfo(c, types.RelayFormatMjProxy, nil, nil)

	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{
			"description": fmt.Sprintf("failed to generate relay info: %s", err.Error()),
			"type":        "upstream_error",
			"code":        4,
		})
		return
	}

	var mjErr *taskdto.MidjourneyResponse
	switch relayInfo.RelayMode {
	case relayconstant.RelayModeMidjourneyNotify:
		mjErr = relay.RelayMidjourneyNotify(c)
	case relayconstant.RelayModeMidjourneyTaskFetch, relayconstant.RelayModeMidjourneyTaskFetchByCondition:
		mjErr = relay.RelayMidjourneyTask(c, relayInfo.RelayMode)
	case relayconstant.RelayModeMidjourneyTaskImageSeed:
		mjErr = relay.RelayMidjourneyTaskImageSeed(c)
	default:
		if reportErr = midjourneyRequestPlugins(c, relayInfo); reportErr != nil {
			code := constant.MjRequestError
			if reportErr.StatusCode >= http.StatusInternalServerError {
				code = constant.MjErrorUnknown
			}
			c.JSON(reportErr.StatusCode, gin.H{
				"description": common.MessageWithRequestId(reportErr.Error(), c.GetString(common.RequestIdKey)),
				"type":        string(reportErr.GetErrorCode()),
				"code":        code,
			})
			return
		}
		if relayInfo.RelayMode == relayconstant.RelayModeSwapFace {
			mjErr = relay.RelaySwapFace(c, relayInfo)
		} else {
			mjErr = relay.RelayMidjourneySubmit(c, relayInfo)
		}
	}
	//err = relayMidjourneySubmit(c, relayMode)
	log.Println(mjErr)
	if mjErr != nil {
		policy.Successful = false
		statusCode := http.StatusBadRequest
		if mjErr.Code == 30 {
			mjErr.Result = i18n.T(c, i18n.MsgRelayGroupSaturated)
			statusCode = http.StatusTooManyRequests
		}
		reportErr = types.NewErrorWithStatusCode(fmt.Errorf("%s %s", mjErr.Description, mjErr.Result), types.ErrorCodeBadResponseStatusCode, statusCode)
		c.JSON(statusCode, gin.H{
			"description": fmt.Sprintf("%s %s", mjErr.Description, mjErr.Result),
			"type":        "upstream_error",
			"code":        mjErr.Code,
		})
		channelId := c.GetInt("channel_id")
		logger.LogError(c, common.LogText("relay error (channel #%d, status code %d): %s", channelId, statusCode, fmt.Sprintf("%s %s", mjErr.Description, mjErr.Result)))
	}
}

// midjourneyRequestPlugins runs the request plugins of a Midjourney
// submission on its client body before the body is read: the request's
// ingress, then the late ingress of its channel. A Midjourney submission
// has one attempt, so the late record stays with the request's. A stop is
// written to the error log.
func midjourneyRequestPlugins(c *gin.Context, relayInfo *relaycommon.RelayInfo) *types.NewAPIError {
	_, steps, record, apiErr := requestplugin.SubmitIngress(c, types.RelayFormatMjProxy, common.GetContextKeyString(c, constant.ContextKeyOriginalModel))
	relayInfo.SetRequestPluginIngress(steps, record)
	channelID := 0
	if apiErr == nil {
		relayInfo.InitChannelMeta(c)
		channelID = relayInfo.ChannelId
		_, apiErr = requestplugin.TaskAttempt(c, relayInfo)
		relayInfo.SetRequestPluginIngress(relayInfo.RequestPluginSteps, relayInfo.RequestPluginRecord)
	}
	if apiErr != nil {
		service.RecordRelayErrorLog(c, channelID, apiErr, relayInfo)
	}
	return apiErr
}

func RelayNotImplemented(c *gin.Context) {
	err := types.OpenAIError{
		Message: "API not implemented",
		Type:    "new_api_error",
		Param:   "",
		Code:    "api_not_implemented",
	}
	c.JSON(http.StatusNotImplemented, gin.H{
		"error": err,
	})
}

func RelayNotFound(c *gin.Context) {
	// The web fallback may already have applied static-asset cache headers.
	// A missing API or asset can appear after an upgrade; never cache its 404.
	c.Header("Cache-Control", "no-store, no-cache, must-revalidate, private, max-age=0")
	c.Header("Pragma", "no-cache")
	c.Header("Expires", "0")
	err := types.OpenAIError{
		Message: fmt.Sprintf("Invalid URL (%s %s)", c.Request.Method, c.Request.URL.Path),
		Type:    "invalid_request_error",
		Param:   "",
		Code:    "",
	}
	c.JSON(http.StatusNotFound, gin.H{
		"error": err,
	})
}

// RelayTaskPluginEndpoint keeps unclaimed shared-endpoint traffic on its
// existing handler while claimed requests enter the generation-pinned
// host-owned protocol bridge.
func RelayTaskPluginEndpoint(c *gin.Context, fallback gin.HandlerFunc) {
	pinnedValue, exists := c.Get(pluginruntime.ContextKeyPinnedEndpoint)
	if !exists {
		fallback(c)
		return
	}
	pinned, ok := pinnedValue.(pluginruntime.PinnedEndpoint)
	if !ok || pinned.Plugin == nil || pinned.Generation == nil {
		c.JSON(http.StatusInternalServerError, gin.H{
			"error": gin.H{
				"message": "Task protocol request failed",
				"type":    "new_api_error",
				"code":    "task_protocol_error",
			},
		})
		return
	}
	switch pinned.Protocol {
	case "openai_responses":
		serveTaskPluginProtocol(c, pinned, defaultPluginProtocolBridgeDeps())
	case pluginruntime.ProtocolOpenAIImage:
		serveTaskPluginImageProtocol(c, pinned, defaultPluginProtocolBridgeDeps())
	default:
		fallback(c)
	}
}

func RelayTaskFetch(c *gin.Context) {
	relayInfo, err := relaycommon.GenRelayInfo(c, types.RelayFormatTask, nil, nil)
	if err != nil {
		c.JSON(http.StatusInternalServerError, &taskdto.TaskError{
			Code:       "gen_relay_info_failed",
			Message:    err.Error(),
			StatusCode: http.StatusInternalServerError,
		})
		return
	}
	if taskErr := relay.RelayTaskFetch(c, relayInfo.RelayMode); taskErr != nil {
		respondTaskError(c, taskErr)
	}
}

type taskSubmissionOutcome struct {
	Result    *relay.TaskSubmitResult
	Task      *model.Task
	RelayInfo *relaycommon.RelayInfo
}

func RelayTask(c *gin.Context) {
	var relayInfo *relaycommon.RelayInfo
	var taskErr *taskdto.TaskError
	// Registered first so that it runs last: the request plugins' report
	// hooks receive the submission once the client has the response.
	defer func() {
		requestplugin.Report(c, types.RelayFormatTask, relayInfo, nil, taskReportError(taskErr))
	}()
	relayInfo, err := relaycommon.GenRelayInfo(c, types.RelayFormatTask, nil, nil)
	if err != nil {
		respondTaskSubmissionError(c, &taskdto.TaskError{
			Code:       "gen_relay_info_failed",
			Message:    err.Error(),
			StatusCode: http.StatusInternalServerError,
		})
		return
	}
	if action := c.GetString("task_action"); action != "" {
		relayInfo.Action = action
	}

	if taskErr = relay.ResolveOriginTask(c, relayInfo); taskErr != nil {
		respondTaskSubmissionError(c, taskErr)
		return
	}
	if taskErr = relay.ApplyOriginTaskAffinity(c, relayInfo); taskErr != nil {
		respondTaskSubmissionError(c, taskErr)
		return
	}

	var outcome *taskSubmissionOutcome
	outcome, taskErr = executeTaskSubmission(c, relayInfo)
	if taskErr != nil {
		respondTaskSubmissionError(c, taskErr)
		return
	}
	presentTaskSubmission(c, outcome)
}

// taskReportError is the error a task submission's client received, as the
// request plugins' report record shows it; nil when it succeeded.
func taskReportError(taskErr *taskdto.TaskError) *types.NewAPIError {
	if taskErr == nil {
		return nil
	}
	err := taskErr.Error
	if err == nil {
		err = errors.New(taskErr.Message)
	}
	return types.NewErrorWithStatusCode(err, types.ErrorCode(taskErr.Code), taskErr.StatusCode)
}

// executeTaskSubmission owns the retry, billing, and persistence lifecycle.
// It deliberately performs no client response writes so JSON and protocol
// presenters share the same durable task barrier. Its cancellation semantics
// come from c.Request.Context: native task endpoints use the client context,
// while the Responses bridge supplies an independently bounded context.
func executeTaskSubmission(c *gin.Context, relayInfo *relaycommon.RelayInfo) (*taskSubmissionOutcome, *taskdto.TaskError) {
	return executeTaskSubmissionWith(c, relayInfo, relay.RelayTaskSubmit)
}

type taskSubmitAttempt func(*gin.Context, *relaycommon.RelayInfo) (*relay.TaskSubmitResult, *taskdto.TaskError)

func executeTaskSubmissionWith(
	c *gin.Context,
	relayInfo *relaycommon.RelayInfo,
	submit taskSubmitAttempt,
) (*taskSubmissionOutcome, *taskdto.TaskError) {
	policy := service.RequestPolicy(c)
	diagnostics := newTaskPluginSubmitDiagnostics(c)
	diagnostics.start(relayInfo)
	var result *relay.TaskSubmitResult
	var taskErr *taskdto.TaskError
	durable := false
	stage := "start"
	defer func() {
		// The client of a relayed event stream already holds the vendor's
		// work, so the submission is billed instead of refunded.
		if !durable && relayInfo.Billing != nil && !c.Writer.Written() {
			diagnostics.refund(stage)
			relayInfo.Billing.Refund(c)
		}
	}()
	stage = "before_attempt"
	if requestErr := c.Request.Context().Err(); requestErr != nil {
		diagnostics.cancelled("before_attempt", 0)
		return nil, service.TaskErrorWrapperLocal(requestErr, "request_cancelled", http.StatusRequestTimeout)
	}

	// The request plugins' ingress runs once, on the client body, before the
	// submission is validated, priced or reserved; a changed body is decoded
	// again.
	stage = "request_plugins"
	var format types.RelayFormat = types.RelayFormatTask
	if pinnedValue, exists := c.Get(pluginruntime.ContextKeyPinnedEndpoint); exists {
		if pinned, ok := pinnedValue.(pluginruntime.PinnedEndpoint); ok && (pinned.Protocol == string(types.RelayFormatOpenAIResponses) || pinned.Protocol == pluginruntime.ProtocolOpenAIImage) {
			format = types.RelayFormat(pinned.Protocol)
		}
	}
	ingressModel := relayInfo.OriginModelName
	if ingressModel == "" {
		ingressModel = common.GetContextKeyString(c, constant.ContextKeyOriginalModel)
	}
	changed, ingressSteps, ingressRecord, ingressErr := requestplugin.SubmitIngress(c, format, ingressModel)
	relayInfo.SetRequestPluginIngress(ingressSteps, ingressRecord)
	if ingressErr != nil {
		// The submission reached no channel and reserved nothing; its error
		// log shows what the plugins did.
		service.RecordRelayErrorLog(c, 0, ingressErr, relayInfo)
		taskErr = requestplugin.TaskError(ingressErr)
		diagnostics.failed(stage, "request_plugin", taskErr, false)
		return nil, taskErr
	}
	if changed {
		if taskErr = middleware.RefreshTaskPluginRequest(c); taskErr != nil {
			diagnostics.failed(stage, "request_decode", taskErr, false)
			return nil, taskErr
		}
	}

	retryParam := &service.RetryParam{
		Ctx:         c,
		TokenGroup:  relayInfo.TokenGroup,
		ModelName:   relayInfo.OriginModelName,
		RequestPath: c.Request.URL.Path,
		Retry:       common.GetPointer(0),
	}

	errorLogRecorded := false
	lastChannelID := 0
	var rateLimitBackoff rateLimitRetryBackoff
	for ; retryParam.GetRetry() <= common.RetryTimes; retryParam.IncreaseRetry() {
		relayInfo.RetryIndex = retryParam.GetRetry()
		relayInfo.RuntimeHeadersOverride = nil
		relayInfo.UseRuntimeHeadersOverride = false

		stage = "select_channel"
		if requestErr := c.Request.Context().Err(); requestErr != nil {
			diagnostics.cancelled("before_attempt", retryParam.GetRetry()+1)
			taskErr = service.TaskErrorWrapperLocal(requestErr, "request_cancelled", http.StatusRequestTimeout)
			break
		}
		var channel *model.Channel

		if lockedCh, ok := relayInfo.LockedChannel.(*model.Channel); ok && lockedCh != nil {
			channel = lockedCh
			common.SetContextKey(c, constant.ContextKeyUpstreamSiteKey, channel.UpstreamSiteKey())
			policy.BeginAttempt(channel, relayInfo.UsingGroup)
			if retryParam.GetRetry() > 0 {
				if setupErr := middleware.SetupContextForSelectedChannel(c, channel, relayInfo.OriginModelName); setupErr != nil {
					taskErr = service.TaskErrorWrapperLocal(setupErr.Err, "setup_locked_channel_failed", http.StatusInternalServerError)
					break
				}
			}
		} else {
			var channelErr *types.NewAPIError
			channel, channelErr = getChannel(c, relayInfo, retryParam)
			if channelErr != nil {
				logger.LogError(c, channelErr.Error())
				taskErr = service.TaskErrorWrapperLocal(channelErr.Err, "get_channel_failed", channelErr.StatusCode)
				break
			}
		}
		channelKey := common.GetContextKeyString(c, constant.ContextKeyChannelKey)
		isRetryAttempt := retryParam.GetRetry() > 0 || len(c.GetStringSlice("use_channel")) > 0
		if isRetryAttempt {
			if service.RepeatsChannelRejection(c, channel) {
				recordRetryStopPolicy(c, channel.Id, taskSubmissionAPIError(taskErr), service.PolicyDecision{Action: "stop", Reason: "no_other_channel", Source: "routing"})
				break
			}
			retryIndex := max(retryParam.GetRetry(), len(c.GetStringSlice("use_channel")))
			_, budgetExceeded, waitErr := rateLimitBackoff.wait(c, channel.Id, channelKey, retryIndex)
			if waitErr != nil {
				diagnostics.cancelled("backoff", retryParam.GetRetry()+1)
				taskErr = service.TaskErrorWrapperLocal(waitErr, "request_cancelled", http.StatusRequestTimeout)
				break
			}
			if budgetExceeded {
				recordRetryTimeBudgetExhaustedPolicy(c, channel.Id, taskSubmissionAPIError(taskErr))
				break
			}
		}
		lastChannelID = channel.Id
		diagnostics.attempt(retryParam.GetRetry()+1, channel, relayInfo.LockedChannel != nil)

		service.AppendUsedChannel(c, channel.Id)
		bodyStorage, bodyErr := common.GetBodyStorage(c)
		if bodyErr != nil {
			stage = "read_body"
			if common.IsRequestBodyTooLargeError(bodyErr) || errors.Is(bodyErr, common.ErrRequestBodyTooLarge) {
				taskErr = service.TaskErrorWrapperLocal(bodyErr, "read_request_body_failed", http.StatusRequestEntityTooLarge)
			} else {
				taskErr = service.TaskErrorWrapperLocal(bodyErr, "read_request_body_failed", http.StatusBadRequest)
			}
			break
		}
		c.Request.Body = io.NopCloser(bodyStorage)

		stage = "submit"
		if err := model.CheckUpstreamBudget(common.GetContextKeyString(c, constant.ContextKeyUpstreamSiteKey), channel.Id); err != nil {
			taskErr = service.TaskErrorWrapperLocal(model.ErrUpstreamBudget, "upstream_budget_unavailable", http.StatusServiceUnavailable)
			break
		}
		attemptStart := time.Now()
		func() {
			releaseInFlight := channelrouting.AcquireInFlight(channel.Id, relayInfo.OriginModelName)
			defer releaseInFlight()
			result, taskErr = submit(c, relayInfo)
		}()
		if requestErr := c.Request.Context().Err(); requestErr != nil {
			if errors.Is(requestErr, context.DeadlineExceeded) {
				channelrouting.RecordAttempt(channel.Id, channelrouting.AttemptSample{
					Model:               relayInfo.OriginModelName,
					LatencyMs:           max(int64(0), time.Since(attemptStart).Milliseconds()),
					Success:             false,
					FailureKind:         channelrouting.FailureTimeout,
					SkipLatencyDemotion: true,
				})
			}
			diagnostics.cancelled("after_submit", retryParam.GetRetry()+1)
			taskErr = service.TaskErrorWrapperLocal(requestErr, "request_cancelled", http.StatusRequestTimeout)
			break
		}
		if taskErr == nil {
			channelrouting.RecordAttempt(channel.Id, channelrouting.AttemptSample{
				Model:               relayInfo.OriginModelName,
				LatencyMs:           max(int64(0), time.Since(attemptStart).Milliseconds()),
				Success:             true,
				SkipLatencyDemotion: true,
			})
			diagnostics.attemptSucceeded(retryParam.GetRetry()+1, result)
			break
		}

		taskAPIError := taskSubmissionAPIError(taskErr)
		if !taskErr.LocalError {
			outcome := service.ClassifyChannelAttemptWithStream(c, taskAPIError, nil)
			if !outcome.Ignore {
				channelrouting.RecordAttempt(channel.Id, channelrouting.AttemptSample{
					Model:               relayInfo.OriginModelName,
					LatencyMs:           max(int64(0), time.Since(attemptStart).Milliseconds()),
					Success:             outcome.Success,
					FailureKind:         outcome.FailureKind,
					SkipLatencyDemotion: true,
				})
			}
		}
		relayInfo.LastError = taskAPIError
		decision := decideTaskRetry(c, taskErr, common.RetryTimes-retryParam.GetRetry())
		service.RecordPolicyFailure(c, channel.Id, taskAPIError, decision)
		willRetry := decision.Action == "retry"
		if !taskErr.LocalError {
			channelErrSnapshot := *types.NewChannelError(channel.Id, channel.Type, channel.Name, channel.ChannelInfo.IsMultiKey,
				common.GetContextKeyString(c, constant.ContextKeyChannelKey), channel.GetAutoBan())
			if willRetry {
				service.ClearCurrentChannelAffinityCache(c)
				service.HandleChannelError(c, channelErrSnapshot, taskAPIError)
			} else {
				disabled := processChannelErrorAndReportDisable(c, channelErrSnapshot, taskAPIError, relayInfo)
				errorLogRecorded = true
				if service.ShouldEvictChannelAffinityOnFailure(c, taskAPIError, disabled) {
					service.ClearCurrentChannelAffinityCache(c)
				}
			}
		} else if requestplugin.Stopped(taskErr) {
			// A request plugin stopped the attempt; its error log shows what
			// the plugins did.
			service.RecordRelayErrorLog(c, channel.Id, taskReportError(taskErr), relayInfo)
			errorLogRecorded = true
		}

		diagnostics.attemptFailed(retryParam.GetRetry()+1, channel, taskErr, willRetry)
		if !willRetry {
			break
		}
		rateLimitBackoff.record(channel.Id, channelKey, taskErr.StatusCode)
	}
	if taskErr != nil && !errorLogRecorded && (lastChannelID > 0 || len(c.GetStringSlice("use_channel")) > 0 || retryParam.GetRetry() > 0) {
		taskAPIError := taskSubmissionAPIError(taskErr)
		service.RecordRequestPolicyTermination(c, taskAPIError)
		service.RecordRelayErrorLog(c, lastChannelID, taskAPIError, relayInfo)
	}

	useChannel := c.GetStringSlice("use_channel")
	if len(useChannel) > 1 {
		retryLogStr := common.LogText("retry: %s", strings.Trim(strings.Join(strings.Fields(fmt.Sprint(useChannel)), "->"), "[]"))
		logger.LogInfo(c, retryLogStr)
	}

	if taskErr != nil {
		diagnostics.failed(stage, "task_error", taskErr, false)
		return nil, taskErr
	}
	if result == nil {
		taskErr = service.TaskErrorWrapperLocal(errors.New("task submission returned no result"), "task_submit_failed", http.StatusInternalServerError)
		diagnostics.failed("submit", "missing_result", taskErr, false)
		return nil, taskErr
	}
	if requestErr := c.Request.Context().Err(); requestErr != nil {
		diagnostics.cancelled("before_reserve", retryParam.GetRetry()+1)
		return nil, service.TaskErrorWrapperLocal(requestErr, "request_cancelled", http.StatusRequestTimeout)
	}

	// Reserve any submit-time upward billing adjustment before persistence.
	// This keeps insertion failures fully refundable while ensuring settlement
	// after the barrier normally has a zero positive delta. A relayed event
	// stream is billed even when this reserve fails: settlement then charges
	// past the available quota, as it does for any usage above its reservation.
	if relayInfo.Billing != nil {
		stage = "reserve"
		diagnostics.reserve("reserve_start", result.Quota)
		if reserveErr := relayInfo.Billing.Reserve(result.Quota); reserveErr != nil {
			common.SysError(common.LogText("reserve adjusted task billing error: %s", reserveErr.Error()))
			if !c.Writer.Written() {
				taskErr = service.TaskErrorWrapperLocal(errors.New("insufficient quota for adjusted task cost"), string(types.ErrorCodeInsufficientUserQuota), http.StatusForbidden)
				diagnostics.failed("reserve", "insufficient_quota", taskErr, false)
				return nil, taskErr
			}
		} else {
			diagnostics.reserve("reserve_complete", result.Quota)
		}
	}
	if requestErr := c.Request.Context().Err(); requestErr != nil {
		diagnostics.cancelled("before_insert", retryParam.GetRetry()+1)
		return nil, service.TaskErrorWrapperLocal(requestErr, "request_cancelled", http.StatusRequestTimeout)
	}

	stage = "insert"
	task := model.InitTask(result.Platform, relayInfo)
	task.PrivateData.Execution = service.TaskExecutionSnapshotFromContext(c)
	task.PrivateData.UpstreamTaskID = result.UpstreamTaskID
	task.PrivateData.BillingSource = relayInfo.BillingSource
	task.PrivateData.SubscriptionId = relayInfo.SubscriptionId
	task.PrivateData.TokenId = relayInfo.TokenId
	task.PrivateData.NodeName = common.NodeName
	task.PrivateData.BillingContext = &model.TaskBillingContext{
		ModelPrice:      relayInfo.PriceData.ModelPrice,
		GroupRatio:      relayInfo.PriceData.GroupRatioInfo.GroupRatio,
		ModelRatio:      relayInfo.PriceData.ModelRatio,
		OtherRatios:     relayInfo.PriceData.OtherRatios(),
		OriginModelName: relayInfo.OriginModelName,
		PerCallBilling:  common.StringsContains(constant.TaskPricePatches, relayInfo.OriginModelName) || relayInfo.PriceData.UsePrice,
		TieredSnapshot:  relayInfo.TieredBillingSnapshot,
	}
	task.Quota = result.Quota
	task.Data = result.TaskData
	if len(result.PluginState) > 0 {
		task.PrivateData.PluginState = result.PluginState
	}
	// A request plugin instance that may report the task gets it once, at
	// its final state.
	task.PrivateData.RequestPlugins = requestplugin.TaskReport(c, relayInfo)
	task.Action = relayInfo.Action
	if immediate := result.Immediate; immediate != nil {
		task.Status = model.TaskStatus(immediate.Status)
		task.Progress = immediate.Progress
		if immediate.Status == model.TaskStatusSuccess || immediate.Status == model.TaskStatusFailure {
			task.FinishTime = time.Now().Unix()
		}
		if immediate.Status == model.TaskStatusFailure {
			task.FailReason = immediate.Reason
		}
		if immediate.Url != "" {
			task.PrivateData.ResultURL = immediate.Url
		} else if immediate.Status == model.TaskStatusSuccess {
			task.PrivateData.ResultURL = taskcommon.BuildProxyURL(task.TaskID)
		}
	}
	// The presenter reads the in-memory snapshot. Asynchronous tasks also
	// need it in storage for polling and retrieval.
	var insertOmits []string
	immediateTerminal := result.Immediate != nil && (result.Immediate.Status == model.TaskStatusSuccess || result.Immediate.Status == model.TaskStatusFailure)
	if pluginruntime.DiscardsImmediateResult(c) {
		if immediateTerminal {
			task.PrivateData.ResultDiscarded = true
			insertOmits = append(insertOmits, "data")
		} else if pinned, ok := common.GetContextKeyType[pluginruntime.PinnedRoute](c, pluginruntime.ContextKeyPinnedRoute); ok {
			logger.LogWarn(c, common.LogText("task plugin route %s %s declares retainResult: false but returned an asynchronous result; retaining task %s", pinned.Route.Method, pinned.Route.Path, task.TaskID))
		}
	}
	diagnostics.insertStart(task)
	var insertErr error
	if immediateTerminal {
		insertErr = task.InsertWithContext(c.Request.Context(), insertOmits...)
	} else {
		insertErr = service.InsertPendingTask(c.Request.Context(), relayInfo, task, insertOmits...)
	}
	if insertErr != nil {
		common.SysError(common.LogText("insert task error: %s", insertErr.Error()))
		taskErr = service.TaskErrorWrapperLocal(errors.New("failed to persist task"), "task_insert_failed", http.StatusInternalServerError)
		diagnostics.failed("insert", "database_error", taskErr, false)
		// The client of a relayed event stream already holds the vendor's
		// work, so it is settled and logged without a task row.
		if c.Writer.Written() {
			if settleErr := service.SettleBilling(c, relayInfo, result.Quota); settleErr != nil {
				common.SysError(common.LogText("settle task billing error: %s", settleErr.Error()))
				return nil, taskErr
			}
			// A rolled-back INSERT can leave an auto-generated ID in memory.
			task.ID = 0
			service.LogTaskConsumption(c, relayInfo, task)
		}
		return nil, taskErr
	}
	durable = true
	requestplugin.TaskCreated(c)
	if immediateTerminal {
		// Reported once settled, whatever the settlement did.
		defer requestplugin.ReportTask(task)
	}
	stage = "settle"
	diagnostics.durable(task)
	diagnostics.settleStart(task, result.Quota)

	if settleErr := service.SettleBilling(c, relayInfo, result.Quota); settleErr != nil {
		common.SysError(common.LogText("settle task billing error: %s", settleErr.Error()))
		taskErr = service.TaskErrorWrapperLocal(errors.New("failed to settle task billing"), "task_billing_settlement_failed", http.StatusInternalServerError)
		diagnostics.failed("settle", "billing_error", taskErr, true)
		return nil, taskErr
	}
	perfmetrics.RecordImmediateTaskResult(relayInfo, result.Immediate)
	if task.Status != model.TaskStatusFailure {
		service.MarkRequestPolicySuccess(c, nil)
	} else {
		policy.AddEvent(service.PolicyEvent{Decision: service.PolicyDecision{Action: "stop", Reason: "task_failed", Source: "upstream"}})
	}
	service.LogInsertedTaskConsumption(c, relayInfo, task)
	if task.Status == model.TaskStatusSuccess {
		service.ScheduleTaskArtifactPersistence(task)
	}
	diagnostics.complete(task, result.Quota)

	return &taskSubmissionOutcome{Result: result, Task: task, RelayInfo: relayInfo}, nil
}

func presentTaskSubmission(c *gin.Context, outcome *taskSubmissionOutcome) {
	diagnostics := newTaskPluginSubmitDiagnostics(c)
	// A native route that relayed the vendor's event stream has answered.
	if c.Writer.Written() {
		diagnostics.present(outcome.Task, "native_stream")
		return
	}
	otherRatios := outcome.RelayInfo.PriceData.OtherRatios()
	if otherRatios == nil {
		otherRatios = map[string]float64{}
	}
	if ratiosJSON, err := common.Marshal(otherRatios); err == nil {
		c.Header("X-New-Api-Other-Ratios", string(ratiosJSON))
	}
	if pinnedValue, exists := c.Get(pluginruntime.ContextKeyPinnedRoute); exists {
		if pinned, ok := pinnedValue.(pluginruntime.PinnedRoute); ok && pinned.Plugin != nil && pinned.Route.Render != "" {
			view, err := service.BuildTaskPluginView(outcome.Task)
			requestValue, _ := c.Get(pluginruntime.ContextKeyRouteRequest)
			requestContext, _ := requestValue.(pluginruntime.RouteRequestContext)
			if err == nil {
				viewValue, valueErr := taskPluginProtocolJSONValue(view)
				if valueErr == nil {
					if body, callErr := pinned.Plugin.Engine.CallPath(c.Request.Context(), "native", []string{pinned.Route.Render}, requestContext.JSValue(), viewValue); callErr == nil {
						if replyErr := middleware.WriteNativeReply(c, http.StatusOK, body); replyErr == nil {
							diagnostics.present(outcome.Task, "native_presenter")
							return
						} else {
							logger.LogError(c, common.LogText("task plugin native submit presenter failed: %s", replyErr.Error()))
						}
					} else {
						logger.LogError(c, common.LogText("task plugin native submit presenter failed: %s", callErr.Error()))
					}
				} else {
					logger.LogError(c, common.LogText("encode task plugin native submit view failed: %s", valueErr.Error()))
				}
			} else {
				logger.LogError(c, common.LogText("build task plugin native submit view failed: %s", err.Error()))
			}
		}
	}
	if pinnedValue, exists := c.Get(pluginruntime.ContextKeyPinnedEndpoint); exists {
		if pinned, ok := pinnedValue.(pluginruntime.PinnedEndpoint); ok && pinned.Protocol == "openai_video" && pinned.Operation.Name == "create" {
			diagnostics.present(outcome.Task, "openai_video_create")
			c.JSON(http.StatusOK, outcome.Task.ToOpenAIVideo())
			return
		}
	}
	createdAt := outcome.Task.CreatedAt
	if createdAt == 0 {
		createdAt = outcome.Task.SubmitTime
	}
	diagnostics.present(outcome.Task, "host_fallback")
	c.JSON(http.StatusOK, map[string]any{
		"id":         outcome.Task.TaskID,
		"task_id":    outcome.Task.TaskID,
		"status":     "queued",
		"model":      outcome.RelayInfo.OriginModelName,
		"created_at": createdAt,
	})
}

func respondTaskSubmissionError(c *gin.Context, taskErr *taskdto.TaskError) {
	service.RecordRequestPolicyTermination(c, taskSubmissionAPIError(taskErr))
	newTaskPluginSubmitDiagnostics(c).presentError(taskErr)
	// The client of a relayed event stream already has the vendor's events,
	// including any error event; nothing can follow them.
	if c.Writer.Written() {
		return
	}
	if middleware.RespondTaskPluginError(c, taskErr) {
		return
	}
	respondTaskError(c, taskErr)
}

// respondTaskError 统一输出 Task 错误响应（含 429 限流提示改写）
func respondTaskError(c *gin.Context, taskErr *taskdto.TaskError) {
	if taskErr.StatusCode == http.StatusTooManyRequests {
		taskErr.Message = i18n.T(c, i18n.MsgRelayGroupUpstreamSaturated)
		taskErr.Code = "rate_limit_exceeded"
	} else {
		service.SanitizeTaskErrorForClient(taskErr, common.UpstreamAddresses(c)...)
	}
	c.JSON(taskErr.StatusCode, taskErr)
}

// taskSubmissionAPIError adapts a task error for the shared relay error paths.
// TaskError.Error is nil for many local rejections, so fall back to the message.
func taskSubmissionAPIError(taskErr *taskdto.TaskError) *types.NewAPIError {
	err := taskErr.Error
	if err == nil {
		err = errors.New(taskErr.Message)
	}
	return types.NewOpenAIError(err, types.ErrorCodeBadResponseStatusCode, taskErr.StatusCode)
}

// decideTaskRetry is the single retry decision for task submissions. The
// reason is recorded in the request policy decision events of the log details.
func decideTaskRetry(c *gin.Context, taskErr *taskdto.TaskError, retryTimes int) service.PolicyDecision {
	stop := service.PolicyDecision{Action: "stop", Source: "system"}
	retry := service.PolicyDecision{Action: "retry", Reason: "retry_status_matched", Source: "system"}
	retryOrTimeBudgetStop := func() service.PolicyDecision {
		if service.IsRetryTimeBudgetExceeded(c) {
			return service.PolicyDecision{Action: "stop", Reason: "retry_time_budget_exhausted", Source: "global"}
		}
		return retry
	}
	switch {
	case taskErr == nil:
		stop.Reason = "request_completed"
	case c != nil && c.Request != nil && c.Request.Context().Err() != nil:
		if errors.Is(c.Request.Context().Err(), context.Canceled) {
			stop.Reason, stop.Source = "client_disconnected", "client"
		} else {
			stop.Reason = "request_timeout"
		}
	case taskErr.NoRetry:
		stop.Reason = "task_accepted"
	case requestplugin.Stopped(taskErr):
		stop.Reason, stop.Source = "local_rejection", "plugin"
	case service.ShouldSkipRetryAfterChannelAffinityFailure(c):
		stop.Reason, stop.Source = "strict_session", "session_rule"
		if source := service.RequestPolicy(c).SessionModeSource; source != "" {
			stop.Source = source
		}
	case retryTimes <= 0:
		stop.Reason, stop.Source = "attempt_budget_exhausted", "global"
	case service.GetChannelConstraints(c).SuppressesRetry():
		stop.Reason, stop.Source = "pinned_channel", "channel_constraint"
	case taskErr.StatusCode == http.StatusTooManyRequests, taskErr.StatusCode == 307:
		return retryOrTimeBudgetStop()
	case taskErr.StatusCode/100 == 5:
		// 超时不重试，但图片生成允许在预算内切换到其他健康渠道
		if operation_setting.IsAlwaysSkipRetryStatusCode(taskErr.StatusCode) {
			if service.IsImageGenerationRequest(c) && (taskErr.StatusCode == http.StatusGatewayTimeout || taskErr.StatusCode == 524) {
				if service.IsRetryTimeBudgetExceeded(c) {
					return service.PolicyDecision{Action: "stop", Reason: "retry_time_budget_exhausted", Source: "global"}
				}
				return service.PolicyDecision{Action: "retry", Reason: "image_upstream_timeout", Source: "system"}
			}
			stop.Reason = "system_retry_exclusion"
			break
		}
		return retryOrTimeBudgetStop()
	case taskErr.StatusCode == http.StatusBadRequest, taskErr.StatusCode == 408:
		// azure处理超时不重试
		stop.Reason = "status_not_retryable"
	case taskErr.LocalError:
		stop.Reason = "local_rejection"
	case taskErr.StatusCode/100 == 2:
		stop.Reason = "system_retry_exclusion"
	default:
		return retryOrTimeBudgetStop()
	}
	return stop
}
