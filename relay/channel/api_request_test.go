package channel

import (
	"context"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/common"
	appconstant "github.com/QuantumNous/new-api/constant"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	relayconstant "github.com/QuantumNous/new-api/relay/constant"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/QuantumNous/new-api/relaykit/types"
	"github.com/QuantumNous/new-api/service"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestNewTaskAPIRequestInheritsClientCancellation(t *testing.T) {
	recorder := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(recorder)
	requestContext, cancel := context.WithCancel(context.Background())
	c.Request = httptest.NewRequest(http.MethodPost, "/v1/responses", nil).WithContext(requestContext)

	upstream, err := newTaskAPIRequest(c, "https://provider.example/tasks", nil)
	require.NoError(t, err)
	cancel()

	require.ErrorIs(t, upstream.Context().Err(), context.Canceled)
}

func TestProcessHeaderOverride_ChannelTestSkipsPassthroughRules(t *testing.T) {
	t.Parallel()

	gin.SetMode(gin.TestMode)
	recorder := httptest.NewRecorder()
	ctx, _ := gin.CreateTestContext(recorder)
	ctx.Request = httptest.NewRequest(http.MethodPost, "/v1/chat/completions", nil)
	ctx.Request.Header.Set("X-Trace-Id", "trace-123")

	info := &relaycommon.RelayInfo{
		IsChannelTest: true,
		ChannelMeta: &relaycommon.ChannelMeta{
			HeadersOverride: map[string]any{
				"*": "",
			},
		},
	}

	headers, err := processHeaderOverride(info, ctx)
	require.NoError(t, err)
	require.Empty(t, headers)
}

func TestProcessHeaderOverride_ChannelTestSkipsClientHeaderPlaceholder(t *testing.T) {
	t.Parallel()

	gin.SetMode(gin.TestMode)
	recorder := httptest.NewRecorder()
	ctx, _ := gin.CreateTestContext(recorder)
	ctx.Request = httptest.NewRequest(http.MethodPost, "/v1/chat/completions", nil)
	ctx.Request.Header.Set("X-Trace-Id", "trace-123")

	info := &relaycommon.RelayInfo{
		IsChannelTest: true,
		ChannelMeta: &relaycommon.ChannelMeta{
			HeadersOverride: map[string]any{
				"X-Upstream-Trace": "{client_header:X-Trace-Id}",
			},
		},
	}

	headers, err := processHeaderOverride(info, ctx)
	require.NoError(t, err)
	_, ok := headers["x-upstream-trace"]
	require.False(t, ok)
}

func TestProcessHeaderOverride_NonTestKeepsClientHeaderPlaceholder(t *testing.T) {
	t.Parallel()

	gin.SetMode(gin.TestMode)
	recorder := httptest.NewRecorder()
	ctx, _ := gin.CreateTestContext(recorder)
	ctx.Request = httptest.NewRequest(http.MethodPost, "/v1/chat/completions", nil)
	ctx.Request.Header.Set("X-Trace-Id", "trace-123")

	info := &relaycommon.RelayInfo{
		IsChannelTest: false,
		ChannelMeta: &relaycommon.ChannelMeta{
			HeadersOverride: map[string]any{
				"X-Upstream-Trace": "{client_header:X-Trace-Id}",
			},
		},
	}

	headers, err := processHeaderOverride(info, ctx)
	require.NoError(t, err)
	require.Equal(t, "trace-123", headers["x-upstream-trace"])
}

func TestProcessHeaderOverride_RuntimeOverrideIsFinalHeaderMap(t *testing.T) {
	t.Parallel()

	gin.SetMode(gin.TestMode)
	recorder := httptest.NewRecorder()
	ctx, _ := gin.CreateTestContext(recorder)
	ctx.Request = httptest.NewRequest(http.MethodPost, "/v1/chat/completions", nil)

	info := &relaycommon.RelayInfo{
		IsChannelTest:             false,
		UseRuntimeHeadersOverride: true,
		RuntimeHeadersOverride: map[string]any{
			"x-static":  "runtime-value",
			"x-runtime": "runtime-only",
		},
		ChannelMeta: &relaycommon.ChannelMeta{
			HeadersOverride: map[string]any{
				"X-Static": "legacy-value",
				"X-Legacy": "legacy-only",
			},
		},
	}

	headers, err := processHeaderOverride(info, ctx)
	require.NoError(t, err)
	require.Equal(t, "runtime-value", headers["x-static"])
	require.Equal(t, "runtime-only", headers["x-runtime"])
	_, exists := headers["x-legacy"]
	require.False(t, exists)
}

func TestProcessHeaderOverride_PassthroughSkipsAcceptEncoding(t *testing.T) {
	t.Parallel()

	gin.SetMode(gin.TestMode)
	recorder := httptest.NewRecorder()
	ctx, _ := gin.CreateTestContext(recorder)
	ctx.Request = httptest.NewRequest(http.MethodPost, "/v1/chat/completions", nil)
	ctx.Request.Header.Set("X-Trace-Id", "trace-123")
	ctx.Request.Header.Set("Accept-Encoding", "gzip")

	info := &relaycommon.RelayInfo{
		IsChannelTest: false,
		ChannelMeta: &relaycommon.ChannelMeta{
			HeadersOverride: map[string]any{
				"*": "",
			},
		},
	}

	headers, err := processHeaderOverride(info, ctx)
	require.NoError(t, err)
	require.Equal(t, "trace-123", headers["x-trace-id"])

	_, hasAcceptEncoding := headers["accept-encoding"]
	require.False(t, hasAcceptEncoding)
}

func TestProcessHeaderOverride_PassHeadersTemplateSetsRuntimeHeaders(t *testing.T) {
	t.Parallel()

	gin.SetMode(gin.TestMode)
	recorder := httptest.NewRecorder()
	ctx, _ := gin.CreateTestContext(recorder)
	ctx.Request = httptest.NewRequest(http.MethodPost, "/v1/responses", nil)
	ctx.Request.Header.Set("Originator", "Codex CLI")
	ctx.Request.Header.Set("Session_id", "sess-123")

	info := &relaycommon.RelayInfo{
		IsChannelTest: false,
		RequestHeaders: map[string]string{
			"Originator": "Codex CLI",
			"Session_id": "sess-123",
		},
		ChannelMeta: &relaycommon.ChannelMeta{
			ParamOverride: map[string]any{
				"operations": []any{
					map[string]any{
						"mode":  "pass_headers",
						"value": []any{"Originator", "Session_id", "X-Codex-Beta-Features"},
					},
				},
			},
			HeadersOverride: map[string]any{
				"X-Static": "legacy-value",
			},
		},
	}

	_, err := relaycommon.ApplyParamOverrideWithRelayInfo([]byte(`{"model":"gpt-4.1"}`), info)
	require.NoError(t, err)
	require.True(t, info.UseRuntimeHeadersOverride)
	require.Equal(t, "Codex CLI", info.RuntimeHeadersOverride["originator"])
	require.Equal(t, "sess-123", info.RuntimeHeadersOverride["session_id"])
	_, exists := info.RuntimeHeadersOverride["x-codex-beta-features"]
	require.False(t, exists)
	require.Equal(t, "legacy-value", info.RuntimeHeadersOverride["x-static"])

	headers, err := processHeaderOverride(info, ctx)
	require.NoError(t, err)
	require.Equal(t, "Codex CLI", headers["originator"])
	require.Equal(t, "sess-123", headers["session_id"])
	_, exists = headers["x-codex-beta-features"]
	require.False(t, exists)

	upstreamReq := httptest.NewRequest(http.MethodPost, "https://example.com/v1/responses", nil)
	applyHeaderOverrideToRequest(info, upstreamReq, headers)
	require.Equal(t, "Codex CLI", upstreamReq.Header.Get("Originator"))
	require.Equal(t, "sess-123", upstreamReq.Header.Get("Session_id"))
	require.Empty(t, upstreamReq.Header.Get("X-Codex-Beta-Features"))
}

func TestToWebSocketURL(t *testing.T) {
	for input, want := range map[string]string{
		"https://api.openai.com/v1/responses":             "wss://api.openai.com/v1/responses",
		"http://127.0.0.1:3000/v1/responses":              "ws://127.0.0.1:3000/v1/responses",
		"wss://chatgpt.com/backend-api/codex/responses":   "wss://chatgpt.com/backend-api/codex/responses",
		"ws://127.0.0.1:3000/backend-api/codex/responses": "ws://127.0.0.1:3000/backend-api/codex/responses",
	} {
		assert.Equal(t, want, toWebSocketURL(input), input)
	}
}

type stubDoRequestAdaptor struct {
	Adaptor
	url string
}

func (s stubDoRequestAdaptor) GetRequestURL(_ *relaycommon.RelayInfo) (string, error) {
	return s.url, nil
}

func (s stubDoRequestAdaptor) SetupRequestHeader(_ *gin.Context, _ *http.Header, _ *relaycommon.RelayInfo) error {
	return nil
}

func TestDoFormRequestCancelsStreamingRequestOnClientDisconnect(t *testing.T) {
	service.InitHttpClient()
	gin.SetMode(gin.TestMode)

	upstreamStarted := make(chan struct{})
	upstreamCanceled := make(chan struct{})
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = io.Copy(io.Discard, r.Body)
		close(upstreamStarted)
		<-r.Context().Done()
		close(upstreamCanceled)
	}))
	defer server.Close()

	reqCtx, cancel := context.WithCancel(context.Background())
	defer cancel()
	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	c.Request = httptest.NewRequest(http.MethodPost, "/v1/images/edits", nil).WithContext(reqCtx)
	c.Request.Header.Set("Content-Type", "multipart/form-data; boundary=test")

	info := &relaycommon.RelayInfo{
		IsStream:    true,
		DisablePing: true,
		ChannelMeta: &relaycommon.ChannelMeta{},
	}

	done := make(chan error, 1)
	go func() {
		_, err := DoFormRequest(stubDoRequestAdaptor{url: server.URL}, c, info, strings.NewReader("--test--\r\n"))
		done <- err
	}()

	select {
	case <-upstreamStarted:
	case <-time.After(3 * time.Second):
		t.Fatal("upstream never received streaming request")
	}
	cancel()

	select {
	case <-upstreamCanceled:
	case <-time.After(3 * time.Second):
		t.Fatal("upstream streaming request was not canceled when client disconnected")
	}

	var requestErr error
	select {
	case requestErr = <-done:
	case <-time.After(3 * time.Second):
		t.Fatal("DoFormRequest did not return after client disconnect")
	}
	require.Error(t, requestErr)
	require.ErrorIs(t, requestErr, context.Canceled)
	var apiErr *types.NewAPIError
	require.ErrorAs(t, requestErr, &apiErr)
	assert.Equal(t, 499, apiErr.StatusCode)
	assert.Equal(t, types.ErrorCodeClientDisconnected, apiErr.GetErrorCode())
	assert.True(t, types.IsSkipRetryError(apiErr))
}

func TestDoApiRequestKeepsNonStreamingDetachedAndRespectsAsyncDeadline(t *testing.T) {
	service.InitHttpClient()
	gin.SetMode(gin.TestMode)

	t.Run("non-streaming stays detached for disconnect recovery", func(t *testing.T) {
		upstreamStarted := make(chan struct{})
		releaseUpstream := make(chan struct{})
		server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			close(upstreamStarted)
			<-releaseUpstream
			w.WriteHeader(http.StatusOK)
			_, _ = io.WriteString(w, `{"ok":true}`)
		}))
		defer server.Close()

		reqCtx, cancel := context.WithCancel(context.Background())
		c, _ := gin.CreateTestContext(httptest.NewRecorder())
		c.Request = httptest.NewRequest(http.MethodPost, "/v1/images/generations", nil).WithContext(reqCtx)
		info := &relaycommon.RelayInfo{IsStream: false, ChannelMeta: &relaycommon.ChannelMeta{}}

		type result struct {
			resp *http.Response
			err  error
		}
		done := make(chan result, 1)
		go func() {
			resp, err := DoApiRequest(stubDoRequestAdaptor{url: server.URL}, c, info, strings.NewReader(`{}`))
			done <- result{resp: resp, err: err}
		}()

		<-upstreamStarted
		cancel()
		close(releaseUpstream)

		res := <-done
		require.NoError(t, res.err)
		require.NotNil(t, res.resp)
		_ = res.resp.Body.Close()
		assert.Equal(t, http.StatusOK, res.resp.StatusCode)
		assert.True(t, common.GetContextKeyBool(c, appconstant.ContextKeyUpstreamDetached))
	})

	t.Run("a refused request is described for administrators", func(t *testing.T) {
		status := http.StatusBadRequest
		server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { w.WriteHeader(status) }))
		defer server.Close()
		c, _ := gin.CreateTestContext(httptest.NewRecorder())
		c.Request = httptest.NewRequest(http.MethodPost, "/v1/images/generations", nil)
		c.Request.Header.Set("Content-Type", "application/json")
		info := &relaycommon.RelayInfo{ChannelMeta: &relaycommon.ChannelMeta{}}
		for _, want := range []string{`{"size":"4096x4096"}`, ""} {
			resp, err := DoApiRequest(stubDoRequestAdaptor{url: server.URL}, c, info, strings.NewReader(`{"size":"4096x4096"}`))
			require.NoError(t, err)
			_ = resp.Body.Close()
			assert.Equal(t, want, common.GetContextKeyString(c, appconstant.ContextKeyRejectedRequest))
			status = http.StatusBadGateway
		}
	})

	t.Run("async image worker enforces deadline context", func(t *testing.T) {
		server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			_, _ = io.Copy(io.Discard, r.Body)
			<-r.Context().Done()
		}))
		defer server.Close()

		reqCtx, cancel := context.WithTimeout(context.Background(), 50*time.Millisecond)
		defer cancel()
		c, _ := gin.CreateTestContext(httptest.NewRecorder())
		c.Request = httptest.NewRequest(http.MethodPost, "/v1/images/generations", nil).WithContext(reqCtx)
		common.SetContextKey(c, appconstant.ContextKeyAsyncImageTaskId, "img_async_deadline_test")
		info := &relaycommon.RelayInfo{IsStream: false, ChannelMeta: &relaycommon.ChannelMeta{}}

		_, err := DoApiRequest(stubDoRequestAdaptor{url: server.URL}, c, info, strings.NewReader(`{}`))
		require.Error(t, err)
		assert.True(t, errors.Is(err, context.DeadlineExceeded))
		assert.False(t, common.GetContextKeyBool(c, appconstant.ContextKeyUpstreamDetached))
	})
}

func TestSetupApiRequestHeaderDisableImageStream(t *testing.T) {
	gin.SetMode(gin.TestMode)

	cases := []struct {
		name               string
		relayMode          int
		isStream           bool
		disableImageStream bool
		clientAccept       string
		wantAccept         string
	}{
		{
			name:               "image generation omits event-stream when client accept is empty",
			relayMode:          relayconstant.RelayModeImagesGenerations,
			isStream:           true,
			disableImageStream: true,
			clientAccept:       "",
			wantAccept:         "",
		},
		{
			name:               "image generation rewrites event-stream accept to application/json",
			relayMode:          relayconstant.RelayModeImagesGenerations,
			isStream:           true,
			disableImageStream: true,
			clientAccept:       "text/event-stream",
			wantAccept:         "application/json",
		},
		{
			name:               "image edits rewrites mixed event-stream accept to application/json",
			relayMode:          relayconstant.RelayModeImagesEdits,
			isStream:           true,
			disableImageStream: true,
			clientAccept:       "text/event-stream, application/json",
			wantAccept:         "application/json",
		},
		{
			name:               "image generation preserves non-sse accept",
			relayMode:          relayconstant.RelayModeImagesGenerations,
			isStream:           true,
			disableImageStream: true,
			clientAccept:       "application/json",
			wantAccept:         "application/json",
		},
		{
			name:               "non-image stream still sets text/event-stream",
			relayMode:          relayconstant.RelayModeChatCompletions,
			isStream:           true,
			disableImageStream: true,
			clientAccept:       "",
			wantAccept:         "text/event-stream",
		},
		{
			name:               "image stream without disable flag keeps text/event-stream",
			relayMode:          relayconstant.RelayModeImagesGenerations,
			isStream:           true,
			disableImageStream: false,
			clientAccept:       "",
			wantAccept:         "text/event-stream",
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			c, _ := gin.CreateTestContext(httptest.NewRecorder())
			c.Request = httptest.NewRequest(http.MethodPost, "/v1/images/generations", nil)
			c.Request.Header.Set("Content-Type", "application/json")
			if tc.clientAccept != "" {
				c.Request.Header.Set("Accept", tc.clientAccept)
			}
			info := &relaycommon.RelayInfo{
				RelayMode: tc.relayMode,
				IsStream:  tc.isStream,
				ChannelMeta: &relaycommon.ChannelMeta{
					ChannelSetting: dto.ChannelSettings{
						DisableImageStream: tc.disableImageStream,
					},
				},
			}
			header := make(http.Header)
			SetupApiRequestHeader(info, c, &header)
			assert.Equal(t, tc.wantAccept, header.Get("Accept"))
		})
	}
}

func TestSetupApiRequestHeader_PropagatesChannelTestClientHeaders(t *testing.T) {
	gin.SetMode(gin.TestMode)

	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	c.Request = httptest.NewRequest(http.MethodPost, "/v1beta/models/gemini-4-neon:generateContent", nil)
	c.Request.Header.Set("Content-Type", "application/json")
	c.Request.Header.Set("User-Agent", "google-genai-sdk/1.12.0")
	c.Request.Header.Set("X-Goog-Api-Client", "google-genai-sdk/1.12.0")

	info := &relaycommon.RelayInfo{
		RelayMode:     relayconstant.RelayModeGemini,
		IsChannelTest: true,
	}
	header := make(http.Header)
	SetupApiRequestHeader(info, c, &header)
	assert.Equal(t, "google-genai-sdk/1.12.0", header.Get("User-Agent"))
	assert.Equal(t, "google-genai-sdk/1.12.0", header.Get("X-Goog-Api-Client"))

	// Non-test requests rely on explicit header passthrough rules rather than SetupApiRequestHeader.
	nonTestInfo := &relaycommon.RelayInfo{
		RelayMode:     relayconstant.RelayModeGemini,
		IsChannelTest: false,
	}
	nonTestHeader := make(http.Header)
	SetupApiRequestHeader(nonTestInfo, c, &nonTestHeader)
	assert.Empty(t, nonTestHeader.Get("User-Agent"))
	assert.Empty(t, nonTestHeader.Get("X-Goog-Api-Client"))
}
