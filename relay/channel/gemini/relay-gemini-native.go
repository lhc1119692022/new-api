package gemini

import (
	"fmt"
	"io"
	"net/http"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/logger"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/QuantumNous/new-api/relay/helper"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/QuantumNous/new-api/relaykit/types"
	"github.com/QuantumNous/new-api/service"

	"github.com/MoeForge/moego/ojson"
	"github.com/gin-gonic/gin"
)

func GeminiTextGenerationHandler(c *gin.Context, info *relaycommon.RelayInfo, resp *http.Response) (*dto.Usage, *types.NewAPIError) {
	defer service.CloseResponseBodyGracefully(resp)

	// 读取响应体
	responseBody, err := io.ReadAll(resp.Body)
	if err != nil {
		return nil, types.NewOpenAIError(err, types.ErrorCodeReadResponseBodyFailed, http.StatusBadGateway)
	}

	logger.LogDebug(c, "Gemini native response body: %s", responseBody)

	// 解析为 Gemini 原生响应格式
	var geminiResponse dto.GeminiChatResponse
	err = common.Unmarshal(responseBody, &geminiResponse)
	if err != nil {
		if common.IsGeminiNativeImageModel(info.OriginModelName) {
			return nil, types.NewOpenAIError(err, types.ErrorCodeBadResponse, http.StatusBadGateway)
		}
		return nil, types.NewOpenAIError(err, types.ErrorCodeBadResponseBody, http.StatusInternalServerError)
	}
	info.ObserveResponseModel(ojson.GetBytes(responseBody, "modelVersion").Str)
	var grounding geminiGroundingCounter
	grounding.observe(&geminiResponse)
	grounding.commit(info)
	countGeminiBillableFunctionCalls(info, &geminiResponse)

	if len(geminiResponse.Candidates) == 0 && geminiResponse.PromptFeedback != nil && geminiResponse.PromptFeedback.BlockReason != nil {
		info.PerformanceBusinessRejection = true
		common.SetContextKey(c, constant.ContextKeyAdminRejectReason, fmt.Sprintf("gemini_block_reason=%s", *geminiResponse.PromptFeedback.BlockReason))
	}

	// 计算使用量（优先上游 UsageMetadata，缺失时本地估算并保留 Gemini 计费语义）
	usage := buildUsageFromGeminiResponse(c, info, &geminiResponse)
	if err := missingNativeImageForResponse(info, &geminiResponse); err != nil {
		return nil, err
	}

	service.IOCopyBytesGracefully(c, resp, responseBody)
	if _, disconnected := service.GetClientDisconnectInfo(c); disconnected {
		saveUndeliveredImages(c, info, &geminiResponse)
	}

	return &usage, nil
}

// saveUndeliveredImages keeps the final images of a paid response that did not
// reach the client, so that the user can still open them from the usage log.
func saveUndeliveredImages(c *gin.Context, info *relaycommon.RelayInfo, response *dto.GeminiChatResponse) {
	var images dto.ImageResponse
	for _, candidate := range response.Candidates {
		for _, part := range candidate.Content.Parts {
			switch {
			case part.Thought:
			case part.InlineData != nil && strings.HasPrefix(strings.ToLower(part.InlineData.MimeType), "image/"):
				images.Data = append(images.Data, dto.ImageData{B64Json: part.InlineData.Data})
			case part.FileData != nil && strings.HasPrefix(strings.ToLower(part.FileData.MimeType), "image/"):
				images.Data = append(images.Data, dto.ImageData{Url: part.FileData.FileUri})
			}
		}
	}
	if len(images.Data) == 0 {
		return
	}
	body, err := common.Marshal(images)
	if err != nil {
		logger.LogWarn(c, common.LogText("failed to extract recovered image artifacts: %s", err.Error()))
		return
	}
	service.SaveRecoveredImageTask(c, info, body)
}

func NativeGeminiEmbeddingHandler(c *gin.Context, resp *http.Response, info *relaycommon.RelayInfo) (*dto.Usage, *types.NewAPIError) {
	defer service.CloseResponseBodyGracefully(resp)

	responseBody, err := io.ReadAll(resp.Body)
	if err != nil {
		return nil, types.NewOpenAIError(err, types.ErrorCodeBadResponseBody, http.StatusInternalServerError)
	}

	logger.LogDebug(c, "Gemini native embedding response body: %s", responseBody)

	var metadata *dto.GeminiEmbeddingUsageMetadata
	if info.IsGeminiBatchEmbedding {
		var geminiResponse dto.GeminiBatchEmbeddingResponse
		err = common.Unmarshal(responseBody, &geminiResponse)
		if err != nil {
			return nil, types.NewOpenAIError(err, types.ErrorCodeBadResponseBody, http.StatusInternalServerError)
		}
		metadata = geminiResponse.UsageMetadata
	} else {
		var geminiResponse dto.GeminiEmbeddingResponse
		err = common.Unmarshal(responseBody, &geminiResponse)
		if err != nil {
			return nil, types.NewOpenAIError(err, types.ErrorCodeBadResponseBody, http.StatusInternalServerError)
		}
		metadata = geminiResponse.UsageMetadata
	}

	var usage *dto.Usage
	if upstream := metadata.GeminiUsageMetadata(); upstream != nil {
		upstreamUsage := buildUsageFromGeminiMetadata(upstream, info.GetEstimatePromptTokens())
		usage = &upstreamUsage
	} else {
		usage = service.ResponseText2Usage(c, "", info.UpstreamModelName, info.GetEstimatePromptTokens())
	}

	service.IOCopyBytesGracefully(c, resp, responseBody)

	return usage, nil
}

func missingNativeImage(info *relaycommon.RelayInfo) *types.NewAPIError {
	if info.TieredBillingSnapshot != nil && info.TieredBillingSnapshot.EstimatedImageCount != nil && info.BillingImageCount == nil && common.IsGeminiNativeImageModel(info.OriginModelName) {
		return types.NewErrorWithStatusCode(fmt.Errorf("upstream returned no final image"), types.ErrorCodeBadResponseBody, http.StatusBadGateway, types.ErrOptionWithSkipRetry())
	}
	return nil
}

func missingNativeImageForResponse(info *relaycommon.RelayInfo, resp *dto.GeminiChatResponse) *types.NewAPIError {
	if info.TieredBillingSnapshot == nil || info.TieredBillingSnapshot.EstimatedImageCount == nil || info.BillingImageCount != nil || !common.IsGeminiNativeImageModel(info.OriginModelName) {
		return nil
	}
	if isGeminiNonRetryableMissingImage(resp) {
		return missingNativeImage(info)
	}
	return types.NewOpenAIError(fmt.Errorf("upstream returned no final image"), types.ErrorCodeBadResponse, http.StatusBadGateway)
}

func isGeminiNonRetryableMissingImage(resp *dto.GeminiChatResponse) bool {
	if resp == nil {
		return false
	}
	if resp.PromptFeedback != nil && resp.PromptFeedback.BlockReason != nil && strings.TrimSpace(*resp.PromptFeedback.BlockReason) != "" {
		return true
	}
	for _, candidate := range resp.Candidates {
		if candidate.FinishReason != nil {
			switch strings.ToUpper(strings.TrimSpace(*candidate.FinishReason)) {
			case "SAFETY", "RECITATION", "PROHIBITED_CONTENT", "BLOCKLIST", "SPII", "IMAGE_SAFETY", "IMAGE_PROHIBITED_CONTENT", "IMAGE_RECITATION":
				return true
			}
		}
		for _, part := range candidate.Content.Parts {
			if !part.Thought && strings.TrimSpace(part.Text) != "" {
				return true
			}
		}
	}
	return false
}

func GeminiTextGenerationStreamHandler(c *gin.Context, info *relaycommon.RelayInfo, resp *http.Response) (*dto.Usage, *types.NewAPIError) {
	helper.SetEventStreamHeaders(c)

	usage, err := geminiStreamHandler(c, info, resp, func(data string, geminiResponse *dto.GeminiChatResponse) bool {
		err := helper.StringData(c, data)
		if err != nil {
			logger.LogError(c, common.LogText("failed to write stream data: %s", err.Error()))
			return false
		}
		info.SendResponseCount++
		return true
	})
	if err == nil && info.ImageStreamFinished() {
		err = missingNativeImage(info)
	}
	return usage, err
}
