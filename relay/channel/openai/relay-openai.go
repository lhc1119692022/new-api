package openai

import (
	"fmt"
	"io"
	"net/http"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/logger"
	"github.com/QuantumNous/new-api/relay/channel/openrouter"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	relayconstant "github.com/QuantumNous/new-api/relay/constant"
	"github.com/QuantumNous/new-api/relay/helper"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/QuantumNous/new-api/relaykit/types"
	"github.com/QuantumNous/new-api/service"
	"github.com/QuantumNous/new-api/tokenkit"

	"github.com/MoeForge/moego/ojson"
	"github.com/gin-gonic/gin"
)

// 强制格式化仍需保留可交付的兼容字段。通用转换 DTO 只描述文本和工具增量，
// 不含完整消息、音频和多模态内容；此投影只用于 OpenAI 流的客户端输出。
type formattedChatFrame struct {
	dto.ChatCompletionsStreamResponse
	Usage   *dto.Usage `json:"usage,omitempty"`
	Choices []struct {
		dto.ChatCompletionsStreamResponseChoice
		Message common.RawMessage `json:"message,omitempty"`
		Delta   struct {
			dto.ChatCompletionsStreamResponseChoiceDelta
			Content      any               `json:"content,omitempty"`
			Audio        common.RawMessage `json:"audio,omitempty"`
			Images       common.RawMessage `json:"images,omitempty"`
			FunctionCall common.RawMessage `json:"function_call,omitempty"`
			Refusal      common.RawMessage `json:"refusal,omitempty"`
		} `json:"delta"`
	} `json:"choices"`
}

func sendStreamData(c *gin.Context, info *relaycommon.RelayInfo, data string, forceFormat bool, thinkToContent bool) error {
	if data == "" {
		return nil
	}

	hideUsage := info.RelayMode == relayconstant.RelayModeChatCompletions && !info.ShouldIncludeUsage
	if !forceFormat && !thinkToContent {
		// 只修改下发副本，保留原始上游帧供结算与倒数第二帧回溯。
		if hideUsage && ojson.GetBytesNoCopy(common.StringToByteSlice(data), "usage").Exists() {
			filtered, err := ojson.DeleteBytes([]byte(data), "usage")
			if err != nil {
				return err
			}
			data = string(filtered)
		}
		return helper.StringData(c, data)
	}

	var lastStreamResponse formattedChatFrame
	if err := common.UnmarshalJsonStr(data, &lastStreamResponse); err != nil {
		return err
	}
	if hideUsage {
		lastStreamResponse.Usage = nil
	}

	if !thinkToContent {
		return helper.ObjectData(c, lastStreamResponse)
	}

	// 末帧可能同时带推理、正文、工具调用和用量。只改写本候选的文字，
	// 不复制整帧补闭合标签，否则会覆盖正文或重复发送工具和用量。
	thinking := &info.ThinkingContentInfo
	first := thinking.IsFirstThinkingContent
	open := thinking.HasSentThinkingContent && !thinking.SendLastThinkingContent
	for i := range lastStreamResponse.Choices {
		delta := &lastStreamResponse.Choices[i].Delta
		text, isText := delta.Content.(string)
		if delta.Content != nil && !isText {
			continue
		}
		reason := delta.GetReasoningContent()
		delta.ReasoningContent, delta.Reasoning = nil, nil
		if reason != "" && first {
			reason = "<think>\n" + reason
			thinking.IsFirstThinkingContent = false
			thinking.HasSentThinkingContent = true
		}
		if text != "" && (open || first && reason != "") {
			reason += "\n</think>\n"
			thinking.SendLastThinkingContent = true
		}
		if reason != "" {
			delta.Content = reason + text
		}
	}

	return helper.ObjectData(c, lastStreamResponse)
}

func OaiStreamHandler(c *gin.Context, info *relaycommon.RelayInfo, resp *http.Response) (*dto.Usage, *types.NewAPIError) {
	if resp == nil || resp.Body == nil {
		logger.LogError(c, common.LogText("invalid response or response body"))
		return nil, types.NewOpenAIError(fmt.Errorf("invalid response"), types.ErrorCodeBadResponse, http.StatusInternalServerError)
	}

	defer service.CloseResponseBodyGracefully(resp)

	model := info.UpstreamModelName
	var responseId string
	var createAt int64 = 0
	var systemFingerprint string
	var containStreamUsage bool
	var responseTextBuilder strings.Builder
	var toolCount int
	var usage = &dto.Usage{}
	var lastStreamData string
	var secondLastStreamData string // 保留倒数第二个stream data；部分兼容网关把完整usage放在倒数第二个事件
	seenStreamToolCalls := make(map[string]struct{})
	var streamFunctionCallNames []string
	checkDelivery := info.RelayMode == relayconstant.RelayModeChatCompletions && !requiresImagePayload(info) && info.ImageRequestCount == 0
	var delivery chatStreamDelivery

	helper.StreamScannerHandler(c, resp, info, func(data string, sr *helper.StreamResult) {
		if lastStreamData != "" {
			if err := HandleStreamFormat(c, info, lastStreamData, info.ChannelSetting.ForceFormat, info.ChannelSetting.ThinkingToContent); err != nil {
				common.SysLog(common.LogText("error handling stream format: %s", err.Error()))
				sr.Error(err)
			}
		}
		if len(data) > 0 {
			if lastStreamData != "" {
				secondLastStreamData = lastStreamData
			}

			lastStreamData = data
			observeStreamChoices(info, data, seenStreamToolCalls, &streamFunctionCallNames)
			if err := processTokenData(info, data, &responseTextBuilder, &toolCount); err != nil {
				logger.LogError(c, common.LogText("error processing stream token data: %s", err.Error()))
				sr.Error(err)
			}
			if checkDelivery && !delivery.delivered {
				delivery.observe(data)
			}
		}
	})

	info.StreamStatus.RequireTerminal()

	// 处理最后的响应
	shouldSendLastResp := true
	if err := handleLastResponse(lastStreamData, &responseId, &createAt, &systemFingerprint, &model, &usage,
		&containStreamUsage, info, &shouldSendLastResp); err != nil {
		logger.LogError(c, common.LogText("error handling last response: %s, lastStreamData: [%s]", err.Error(), lastStreamData))
	}

	// 部分兼容网关把完整的累计usage附在倒数第二个事件上，随后发送一个空的最后事件。
	// 仅当最后一个事件没有有效usage时，回退到倒数第二个事件的完整快照。
	usageFrame := lastStreamData
	if !containStreamUsage && secondLastStreamData != "" {
		var streamResp struct {
			Usage *dto.Usage `json:"usage"`
		}
		err := common.Unmarshal([]byte(secondLastStreamData), &streamResp)
		if err == nil && streamResp.Usage != nil &&
			streamResp.Usage.PromptTokens > 0 &&
			(streamResp.Usage.CompletionTokens > 0 || streamResp.Usage.TotalTokens > 0) {
			usage = dto.MergeUsageNonZero(usage, streamResp.Usage)
			containStreamUsage = true
			usageFrame = secondLastStreamData

			if common.DebugEnabled {
				logger.LogDebug(c, "usage extracted from second last SSE: PromptTokens=%d, CompletionTokens=%d, TotalTokens=%d, InputTokens=%d, OutputTokens=%d",
					usage.PromptTokens, usage.CompletionTokens, usage.TotalTokens,
					usage.InputTokens, usage.OutputTokens)
			}
		}
	}

	// 采购用量不等于用户交付。保留上游回执，但不生成本地估算或成功帧；
	// 请求可能已经受理，交给统一失败流程释放预扣，禁止换渠道重发。
	if checkDelivery && !delivery.hasOutput() && info.StreamStatus.EndReason != relaycommon.StreamEndReasonClientGone {
		if containStreamUsage && service.ValidUsage(usage) {
			applyUsagePostProcessing(info, usage, common.StringToByteSlice(usageFrame))
			service.RecordUndeliveredCost(c, info, usage)
		}
		if info.PerformanceBusinessRejection {
			info.StreamStatus.MarkFailed(constant.FinishReasonContentFilter, "", http.StatusBadRequest)
			return nil, types.NewOpenAIError(fmt.Errorf("upstream content_filter rejection"), types.ErrorCodePromptBlocked, http.StatusBadRequest, types.ErrOptionWithSkipRetry())
		}
		info.StreamStatus.MarkFailed(string(types.ErrorCodeEmptyResponse), "", http.StatusBadGateway)
		return nil, types.NewOpenAIError(fmt.Errorf("upstream chat stream ended without an answer"), types.ErrorCodeEmptyResponse, http.StatusBadGateway, types.ErrOptionWithSkipRetry())
	}

	if info.RelayFormat == types.RelayFormatOpenAI {
		if shouldSendLastResp {
			_ = sendStreamData(c, info, lastStreamData, info.ChannelSetting.ForceFormat, info.ChannelSetting.ThinkingToContent)
		}
	}

	if !containStreamUsage {
		usage = service.ResponseText2Usage(c, responseTextBuilder.String(), info.UpstreamModelName, info.GetEstimatePromptTokens())
		usage.CompletionTokens += toolCount * 7
	}

	applyUsagePostProcessing(info, usage, common.StringToByteSlice(usageFrame))

	for _, name := range streamFunctionCallNames {
		info.CountBillableToolCall(dto.BuildInCallFunctionCall, name)
	}

	// Flush the last buffered delta, but leave the single error frame and
	// stream termination to the controller when there was no final event.
	if failed, _, _, _ := info.StreamStatus.UpstreamFailure(); failed && info.StreamStatus.MissingTerminal() {
		switch info.RelayFormat {
		case types.RelayFormatClaude:
			if lastStreamData != "" && ojson.GetBytesNoCopy(common.StringToByteSlice(lastStreamData), "choices.0").Exists() {
				_ = HandleStreamFormat(c, info, lastStreamData, info.ChannelSetting.ForceFormat, info.ChannelSetting.ThinkingToContent)
			}
			return usage, nil
		case types.RelayFormatOpenAI:
			return usage, nil
		}
	}
	HandleFinalResponse(c, info, lastStreamData, responseId, createAt, model, systemFingerprint, usage, containStreamUsage)

	return usage, nil
}

// 估算器同时收集思考和正文，不能用于证明已交付。只有以可能的思考标签
// 开头时才暂存正文；按候选隔离，防止不同候选的标签相互闭合。
type chatStreamDelivery struct {
	delivered bool
	inline    map[int]*strings.Builder
}

func (d *chatStreamDelivery) observe(data string) {
	for _, choice := range ojson.GetBytesNoCopy(common.StringToByteSlice(data), "choices").Array() {
		index := int(choice.Get("index").Int())
		for _, field := range []string{"delta", "message"} {
			part := choice.Get(field)
			if !part.IsObject() {
				continue
			}
			if part.Get("tool_calls.0").Exists() || part.Get("images.0").Exists() || part.Get("content.0").Exists() {
				d.delivered = true
				return
			}
			for _, path := range []string{"refusal", "function_call.name", "function_call.arguments", "audio.data", "audio.transcript"} {
				if strings.TrimSpace(part.Get(path).Str) != "" {
					d.delivered = true
					return
				}
			}
			text := part.Get("content").Str
			if text == "" {
				continue
			}
			if d.inline[index] == nil {
				trimmed := strings.TrimSpace(text)
				if trimmed == "" {
					continue
				}
				if !strings.HasPrefix(trimmed, "<") {
					d.delivered = true
					return
				}
				if d.inline == nil {
					d.inline = make(map[int]*strings.Builder)
				}
				d.inline[index] = &strings.Builder{}
			}
			if field == "message" {
				d.inline[index].Reset()
			}
			d.inline[index].WriteString(text)
		}
	}
}

func (d *chatStreamDelivery) hasOutput() bool {
	if d.delivered {
		return true
	}
	for _, content := range d.inline {
		text := strings.TrimSpace(content.String())
		for strings.HasPrefix(text, "<think>") {
			_, rest, _ := strings.Cut(text, "</think>")
			text = strings.TrimSpace(rest)
		}
		if text != "" {
			return true
		}
	}
	return false
}

// observeStreamChoices collects billable function call names and records the
// finish reason facts used by health sampling from one parsed chunk.
func observeStreamChoices(info *relaycommon.RelayInfo, data string, seen map[string]struct{}, names *[]string) {
	var streamResponse dto.ChatCompletionsStreamResponse
	if err := common.UnmarshalJsonStr(data, &streamResponse); err != nil {
		return
	}
	for _, choice := range streamResponse.Choices {
		if choice.FinishReason != nil && *choice.FinishReason != "" {
			if *choice.FinishReason == constant.FinishReasonContentFilter {
				info.PerformanceBusinessRejection = true
			}
			info.StreamStatus.MarkCompleted()
		}
		for i, tc := range choice.Delta.ToolCalls {
			name := strings.TrimSpace(tc.Function.Name)
			if name == "" {
				continue
			}
			toolIdx := i
			if tc.Index != nil {
				toolIdx = *tc.Index
			}
			fallbackKey := fmt.Sprintf("index\x00%d\x00%d\x00%s", choice.Index, toolIdx, name)
			activeKey := fmt.Sprintf("active\x00%d\x00%d\x00%s", choice.Index, toolIdx, name)
			callID := strings.TrimSpace(tc.ID)
			if callID != "" {
				idKey := fmt.Sprintf("id\x00%d\x00%s", choice.Index, callID)
				if _, ok := seen[idKey]; ok {
					continue
				}
				seen[idKey] = struct{}{}
				seen[activeKey] = struct{}{}
				if _, delayedID := seen[fallbackKey]; delayedID {
					delete(seen, fallbackKey)
					continue
				}
			} else {
				if _, ok := seen[fallbackKey]; ok {
					continue
				}
				if _, ok := seen[activeKey]; ok {
					continue
				}
				seen[fallbackKey] = struct{}{}
				seen[activeKey] = struct{}{}
			}
			*names = append(*names, name)
		}
	}
}

func OpenaiHandler(c *gin.Context, info *relaycommon.RelayInfo, resp *http.Response) (*dto.Usage, *types.NewAPIError) {
	defer service.CloseResponseBodyGracefully(resp)

	var simpleResponse dto.OpenAITextResponse
	responseBody, err := io.ReadAll(resp.Body)
	if err != nil {
		return nil, types.NewOpenAIError(err, types.ErrorCodeReadResponseBodyFailed, http.StatusInternalServerError)
	}
	// Compatible providers may echo client cache identifiers in the response.
	logger.LogDebug(c, "upstream response body: %d bytes", len(responseBody))
	// Unmarshal to simpleResponse
	if info.ChannelType == constant.ChannelTypeOpenRouter && info.ChannelOtherSettings.IsOpenRouterEnterprise() {
		// 尝试解析为 openrouter enterprise
		var enterpriseResponse openrouter.OpenRouterEnterpriseResponse
		err = common.Unmarshal(responseBody, &enterpriseResponse)
		if err != nil {
			return nil, types.NewOpenAIError(err, types.ErrorCodeBadResponseBody, http.StatusInternalServerError)
		}
		if enterpriseResponse.Success {
			responseBody = enterpriseResponse.Data
		} else {
			logger.LogError(c, common.LogText("openrouter enterprise response success=false, data: %s", enterpriseResponse.Data))
			return nil, types.NewOpenAIError(fmt.Errorf("openrouter response success=false"), types.ErrorCodeBadResponseBody, http.StatusInternalServerError)
		}
	}

	err = common.Unmarshal(responseBody, &simpleResponse)
	if err != nil {
		return nil, types.NewOpenAIError(err, types.ErrorCodeBadResponseBody, http.StatusInternalServerError)
	}

	if oaiError := simpleResponse.GetOpenAIError(); oaiError != nil && oaiError.Type != "" {
		return nil, types.WithOpenAIError(*oaiError, resp.StatusCode)
	}

	info.ObserveResponseModel(simpleResponse.Model)
	for _, choice := range simpleResponse.Choices {
		if choice.FinishReason == constant.FinishReasonContentFilter {
			info.PerformanceBusinessRejection = true
			common.SetContextKey(c, constant.ContextKeyAdminRejectReason, "openai_finish_reason=content_filter")
			break
		}
	}

	for _, choice := range simpleResponse.Choices {
		for _, tc := range choice.Message.ParseToolCalls() {
			info.CountBillableToolCall(dto.BuildInCallFunctionCall, tc.Function.Name)
		}
	}
	info.ApplyVendorToolUsage(responseBody)

	forceFormat := false
	if info.ChannelSetting.ForceFormat {
		forceFormat = true
	}

	usageModified := false
	if simpleResponse.Usage.PromptTokens == 0 {
		completionTokens := simpleResponse.Usage.CompletionTokens
		if completionTokens == 0 {
			for _, choice := range simpleResponse.Choices {
				ctkm := tokenkit.Count(info.UpstreamModelName, choice.Message.StringContent()+choice.Message.GetReasoningContent())
				completionTokens += ctkm
			}
		}
		fallbackUsage := &dto.Usage{
			PromptTokens:     info.GetEstimatePromptTokens(),
			CompletionTokens: completionTokens,
			TotalTokens:      info.GetEstimatePromptTokens() + completionTokens,
		}
		simpleResponse.Usage = *fallbackUsage
		usageModified = true
	}

	applyUsagePostProcessing(info, &simpleResponse.Usage, responseBody)

	switch info.RelayFormat {
	case types.RelayFormatOpenAI:
		if usageModified {
			usageJSON, err := common.Marshal(simpleResponse.Usage)
			if err != nil {
				return nil, types.NewOpenAIError(err, types.ErrorCodeBadResponseBody, http.StatusInternalServerError)
			}
			responseBody, err = ojson.SetRawBytes(responseBody, "usage", usageJSON)
			if err != nil {
				return nil, types.NewOpenAIError(err, types.ErrorCodeBadResponseBody, http.StatusInternalServerError)
			}
		}
		if forceFormat {
			responseBody, err = common.Marshal(simpleResponse)
			if err != nil {
				return nil, types.NewError(err, types.ErrorCodeBadResponseBody)
			}
		} else {
			break
		}
	case types.RelayFormatClaude:
		convertResult, err := service.ConvertResponse(c, info, types.RelayFormatClaude, &simpleResponse)
		if err != nil {
			return nil, types.NewError(err, types.ErrorCodeBadResponseBody)
		}
		claudeRespStr, err := common.Marshal(convertResult.Value)
		if err != nil {
			return nil, types.NewError(err, types.ErrorCodeBadResponseBody)
		}
		responseBody = claudeRespStr
	case types.RelayFormatGemini:
		convertResult, err := service.ConvertResponse(c, info, types.RelayFormatGemini, &simpleResponse)
		if err != nil {
			return nil, types.NewError(err, types.ErrorCodeBadResponseBody)
		}
		geminiRespStr, err := common.Marshal(convertResult.Value)
		if err != nil {
			return nil, types.NewError(err, types.ErrorCodeBadResponseBody)
		}
		responseBody = geminiRespStr
	}

	service.IOCopyBytesGracefully(c, resp, responseBody)

	return &simpleResponse.Usage, nil
}
