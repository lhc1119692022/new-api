package newapi

import (
	"io"
	"net/http"
	"net/http/httptest"
	"testing"

	relaycommon "github.com/QuantumNous/new-api/relay/common"
	relayconstant "github.com/QuantumNous/new-api/relay/constant"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/QuantumNous/new-api/relaykit/types"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestSetupRequestHeaderForwardsAnthropicBeta(t *testing.T) {
	gin.SetMode(gin.TestMode)
	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	c.Request = httptest.NewRequest(http.MethodPost, "/v1/messages", nil)
	c.Request.Header.Add("anthropic-beta", "context-management-2025-06-27")
	c.Request.Header.Add("anthropic-beta", "prompt-caching-2024-07-31")
	c.Request.Header.Set("anthropic-version", "2023-06-01")

	info := &relaycommon.RelayInfo{
		RelayFormat:     types.RelayFormatClaude,
		OriginModelName: "claude-opus-5-5",
		ChannelMeta:     &relaycommon.ChannelMeta{ApiKey: "sk-upstream"},
	}

	header := make(http.Header)
	require.NoError(t, (&Adaptor{}).SetupRequestHeader(c, &header, info))
	assert.Equal(t, "context-management-2025-06-27,prompt-caching-2024-07-31", header.Get("anthropic-beta"))
	assert.Equal(t, "2023-06-01", header.Get("anthropic-version"))
	assert.Equal(t, "sk-upstream", header.Get("x-api-key"))
}

func TestGetRequestURLNormalizesGeminiAndStripsClientKey(t *testing.T) {
	info := &relaycommon.RelayInfo{
		RelayFormat:    types.RelayFormatGemini,
		RelayMode:      relayconstant.RelayModeGemini,
		RequestURLPath: "/v1beta/models/gemini-3.1-flash-image:streamGenerateContent?key=sk-client-secret&foo=bar",
		IsStream:       true,
		ChannelMeta: &relaycommon.ChannelMeta{
			ChannelBaseUrl:    "https://upstream.example.com",
			UpstreamModelName: "gemini-nano-banana-2.1",
		},
	}

	got, err := (&Adaptor{}).GetRequestURL(info)
	require.NoError(t, err)
	assert.Equal(t, "https://upstream.example.com/v1beta/models/gemini-nano-banana-2.1:streamGenerateContent?alt=sse&foo=bar", got)
	assert.True(t, info.DisablePing)
}

func TestGetRequestURLAppendsClaudeBetaQueryWhenConfigured(t *testing.T) {
	info := &relaycommon.RelayInfo{
		RelayFormat:    types.RelayFormatClaude,
		RequestURLPath: "/v1/messages",
		ChannelMeta: &relaycommon.ChannelMeta{
			ChannelBaseUrl: "https://upstream.example.com",
			ChannelOtherSettings: dto.ChannelOtherSettings{
				ClaudeBetaQuery: true,
			},
		},
	}

	got, err := (&Adaptor{}).GetRequestURL(info)
	require.NoError(t, err)
	assert.Equal(t, "https://upstream.example.com/v1/messages?beta=true", got)
}

func TestConvertAudioAndRerankDelegatedToOpenAIAdaptor(t *testing.T) {
	gin.SetMode(gin.TestMode)
	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	a := &Adaptor{}

	rerankRes, err := a.ConvertRerankRequest(c, relayconstant.RelayModeRerank, dto.RerankRequest{
		Model:     "bge-reranker",
		Query:     "hello",
		Documents: []any{"world"},
	})
	require.NoError(t, err)
	assert.NotNil(t, rerankRes)

	audioInfo := &relaycommon.RelayInfo{
		RelayMode: relayconstant.RelayModeAudioSpeech,
	}
	audioBody, err := a.ConvertAudioRequest(c, audioInfo, dto.AudioRequest{
		Model: "tts-1",
		Input: "hello",
		Voice: "alloy",
	})
	require.NoError(t, err)
	raw, err := io.ReadAll(audioBody)
	require.NoError(t, err)
	assert.Contains(t, string(raw), `"model":"tts-1"`)
}
