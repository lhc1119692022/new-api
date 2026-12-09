package newapi

import (
	"errors"
	"io"
	"net/http"
	"net/url"
	"strings"

	"github.com/QuantumNous/new-api/relay/channel"
	"github.com/QuantumNous/new-api/relay/channel/claude"
	"github.com/QuantumNous/new-api/relay/channel/gemini"
	"github.com/QuantumNous/new-api/relay/channel/openai"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	relayconstant "github.com/QuantumNous/new-api/relay/constant"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/QuantumNous/new-api/relaykit/types"

	"github.com/gin-gonic/gin"
)

type Adaptor struct {
	openaiAdaptor openai.Adaptor
	claudeAdaptor claude.Adaptor
	geminiAdaptor gemini.Adaptor
}

func (a *Adaptor) Init(info *relaycommon.RelayInfo) {
	a.openaiAdaptor.Init(info)
	a.claudeAdaptor.Init(info)
	a.geminiAdaptor.Init(info)
}

func (a *Adaptor) GetRequestURL(info *relaycommon.RelayInfo) (string, error) {
	if info.RelayMode == relayconstant.RelayModeAlphaSearch {
		return relaycommon.GetFullRequestURL(info.ChannelBaseUrl, "/v1/alpha/search", info.ChannelType), nil
	}
	if err := relaycommon.ValidateCleanRequestPath(info.RequestURLPath); err != nil {
		return "", err
	}
	requestURLPath := info.RequestURLPath
	if info.RelayFormat == types.RelayFormatGemini || info.RelayMode == relayconstant.RelayModeGemini {
		info.DisablePing = true
		var err error
		requestURLPath, err = normalizeGeminiRelayURLPath(requestURLPath, info.UpstreamModelName, info.IsStream)
		if err != nil {
			return "", err
		}
	}
	fullURL := relaycommon.GetFullRequestURL(info.ChannelBaseUrl, requestURLPath, info.ChannelType)
	if info.RelayFormat == types.RelayFormatClaude && info.ChannelOtherSettings.ClaudeBetaQuery {
		parsedURL, err := url.Parse(fullURL)
		if err != nil {
			return "", err
		}
		query := parsedURL.Query()
		query.Set("beta", "true")
		parsedURL.RawQuery = query.Encode()
		fullURL = parsedURL.String()
	}
	return fullURL, nil
}

func normalizeGeminiRelayURLPath(requestURLPath string, upstreamModel string, isStream bool) (string, error) {
	parsedURL, err := url.Parse(requestURLPath)
	if err != nil {
		return "", err
	}
	if upstreamModel != "" {
		if err := relaycommon.ValidateUpstreamModelForURL(upstreamModel, false); err != nil {
			return "", err
		}
		const marker = "/models/"
		if idx := strings.Index(parsedURL.Path, marker); idx >= 0 {
			rest := parsedURL.Path[idx+len(marker):]
			if _, action, hasColon := strings.Cut(rest, ":"); hasColon {
				parsedURL.Path = parsedURL.Path[:idx+len(marker)] + upstreamModel + ":" + action
				parsedURL.RawPath = ""
			}
		}
	}
	query := parsedURL.Query()
	// Never leak the client's MagiRouter API key (?key=...) to upstream New API / Sub2API relays.
	query.Del("key")
	if isStream && strings.HasSuffix(parsedURL.Path, ":streamGenerateContent") && query.Get("alt") == "" {
		query.Set("alt", "sse")
	}
	parsedURL.RawQuery = query.Encode()
	return parsedURL.String(), nil
}

func (a *Adaptor) SetupRequestHeader(c *gin.Context, req *http.Header, info *relaycommon.RelayInfo) error {
	channel.SetupApiRequestHeader(info, c, req)
	req.Set("Authorization", "Bearer "+info.ApiKey)

	switch info.RelayFormat {
	case types.RelayFormatClaude:
		req.Set("x-api-key", info.ApiKey)
		if req.Get("anthropic-version") == "" {
			anthropicVersion := c.Request.Header.Get("anthropic-version")
			if anthropicVersion == "" {
				anthropicVersion = "2023-06-01"
			}
			req.Set("anthropic-version", anthropicVersion)
		}
		claude.CommonClaudeHeadersOperation(c, req, info)
	case types.RelayFormatGemini:
		req.Set("x-goog-api-key", info.ApiKey)
	}
	return nil
}

func (a *Adaptor) ConvertOpenAIRequest(c *gin.Context, info *relaycommon.RelayInfo, request *dto.GeneralOpenAIRequest) (any, error) {
	if request == nil {
		return nil, errors.New("request is nil")
	}
	if info != nil && info.ReasoningEffort == "" && request.ReasoningEffort != "" {
		info.SetReasoningEffort(request.ReasoningEffort)
	}
	return request, nil
}

func (a *Adaptor) ConvertOpenAIResponsesRequest(c *gin.Context, info *relaycommon.RelayInfo, request dto.OpenAIResponsesRequest) (any, error) {
	if info != nil && info.ReasoningEffort == "" && request.Reasoning != nil && request.Reasoning.Effort != "" {
		info.SetReasoningEffort(request.Reasoning.Effort)
	}
	return request, nil
}

func (a *Adaptor) ConvertEmbeddingRequest(c *gin.Context, info *relaycommon.RelayInfo, request dto.EmbeddingRequest) (any, error) {
	return request, nil
}

func (a *Adaptor) ConvertClaudeRequest(c *gin.Context, info *relaycommon.RelayInfo, request *dto.ClaudeRequest) (any, error) {
	if request == nil {
		return nil, errors.New("request is nil")
	}
	return a.claudeAdaptor.ConvertClaudeRequest(c, info, request)
}

func (a *Adaptor) ConvertGeminiRequest(c *gin.Context, info *relaycommon.RelayInfo, request *dto.GeminiChatRequest) (any, error) {
	if request == nil {
		return nil, errors.New("request is nil")
	}
	return a.geminiAdaptor.ConvertGeminiRequest(c, info, request)
}

func (a *Adaptor) ConvertImageRequest(c *gin.Context, info *relaycommon.RelayInfo, request dto.ImageRequest) (any, error) {
	return a.openaiAdaptor.ConvertImageRequest(c, info, request)
}

func (a *Adaptor) ConvertRerankRequest(c *gin.Context, relayMode int, request dto.RerankRequest) (any, error) {
	return a.openaiAdaptor.ConvertRerankRequest(c, relayMode, request)
}

func (a *Adaptor) ConvertAudioRequest(c *gin.Context, info *relaycommon.RelayInfo, request dto.AudioRequest) (io.Reader, error) {
	return a.openaiAdaptor.ConvertAudioRequest(c, info, request)
}

func (a *Adaptor) DoRequest(c *gin.Context, info *relaycommon.RelayInfo, requestBody io.Reader) (any, error) {
	if info != nil && (info.RelayMode == relayconstant.RelayModeAudioTranscription ||
		info.RelayMode == relayconstant.RelayModeAudioTranslation ||
		(info.RelayMode == relayconstant.RelayModeImagesEdits && (c == nil || c.Request == nil || !strings.HasPrefix(strings.ToLower(c.Request.Header.Get("Content-Type")), "application/json")))) {
		return channel.DoFormRequest(a, c, info, requestBody)
	}
	return channel.DoApiRequest(a, c, info, requestBody)
}

func (a *Adaptor) DoResponse(c *gin.Context, resp *http.Response, info *relaycommon.RelayInfo) (usage any, err *types.NewAPIError) {
	switch info.RelayFormat {
	case types.RelayFormatClaude:
		return a.claudeAdaptor.DoResponse(c, resp, info)
	case types.RelayFormatGemini:
		return a.geminiAdaptor.DoResponse(c, resp, info)
	default:
		return a.openaiAdaptor.DoResponse(c, resp, info)
	}
}

func (a *Adaptor) GetModelList() []string {
	return ModelList
}

func (a *Adaptor) GetChannelName() string {
	return ChannelName
}
