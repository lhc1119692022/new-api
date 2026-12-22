package service

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestShouldCopyUpstreamHeaderWhitelist(t *testing.T) {
	gin.SetMode(gin.TestMode)

	allowed := []string{
		"Content-Type",
		"content-type",
		"Content-Encoding",
		"Content-Disposition",
		"Content-Language",
		"Content-Range",
		"Accept-Ranges",
		"Cache-Control",
		"ETag",
		"Last-Modified",
		"Vary",
		"Retry-After",
		"X-Reasoning-Included",
		"X-Codex-Turn-State",
	}
	for _, header := range allowed {
		recorder := httptest.NewRecorder()
		ctx, _ := gin.CreateTestContext(recorder)
		assert.True(t, ShouldCopyUpstreamHeader(ctx, header, []string{"value"}), "expected %s to be allowed", header)
	}

	blocked := []string{
		"Content-Length",
		"Server",
		"Via",
		"CF-Ray",
		"X-Powered-By",
		"X-Request-Id",
		"Request-Id",
		"Openai-Organization",
		"Openai-Processing-Ms",
		"Anthropic-Organization-Id",
		"X-Amzn-Requestid",
		"X-New-Api-Version",
		"X-Upstream-Relay",
		"Set-Cookie",
		"Location",
		"Access-Control-Allow-Origin",
	}
	for _, header := range blocked {
		recorder := httptest.NewRecorder()
		ctx, _ := gin.CreateTestContext(recorder)
		assert.False(t, ShouldCopyUpstreamHeader(ctx, header, []string{"value"}), "expected %s to be blocked", header)
	}

	recorder := httptest.NewRecorder()
	ctx, _ := gin.CreateTestContext(recorder)
	assert.False(t, ShouldCopyUpstreamHeader(ctx, common.RequestIdKey, []string{"upstream-req-123"}))
	assert.Equal(t, "upstream-req-123", ctx.GetString(common.UpstreamRequestIdKey))
}

func TestIOCopyBytesGracefullyFiltersUpstreamHeaders(t *testing.T) {
	gin.SetMode(gin.TestMode)
	recorder := httptest.NewRecorder()
	ctx, _ := gin.CreateTestContext(recorder)

	upstreamResp := &http.Response{
		StatusCode: http.StatusOK,
		Header: http.Header{
			"Content-Type":        {"application/json; charset=utf-8"},
			"Cache-Control":       {"no-cache"},
			"Server":              {"cloudflare"},
			"Via":                 {"1.1 upstream-relay"},
			"Cf-Ray":              {"abc123-SJC"},
			"X-Request-Id":        {"req_upstream_secret"},
			common.RequestIdKey:   {"oneapi-upstream-456"},
			"Openai-Organization": {"org-upstream"},
			"X-New-Api-Version":   {"v0.9.0"},
			"X-Codex-Turn-State":  {"turn-state-1"},
		},
	}

	IOCopyBytesGracefully(ctx, upstreamResp, []byte(`{"ok":true}`))

	assert.Equal(t, http.StatusOK, recorder.Code)
	assert.Equal(t, `{"ok":true}`, recorder.Body.String())
	assert.Equal(t, "application/json; charset=utf-8", recorder.Header().Get("Content-Type"))
	assert.Equal(t, "no-cache", recorder.Header().Get("Cache-Control"))
	assert.Equal(t, "turn-state-1", recorder.Header().Get("X-Codex-Turn-State"))
	assert.Equal(t, "11", recorder.Header().Get("Content-Length"))
	assert.Equal(t, "oneapi-upstream-456", ctx.GetString(common.UpstreamRequestIdKey))

	for _, forbidden := range []string{
		"Server",
		"Via",
		"Cf-Ray",
		"X-Request-Id",
		common.RequestIdKey,
		"Openai-Organization",
		"X-New-Api-Version",
	} {
		assert.Empty(t, recorder.Header().Get(forbidden), "header %s must not be copied", forbidden)
	}
}

type flushErrorResponseWriter struct {
	gin.ResponseWriter
	writeErr error
	flushErr error
}

func (w *flushErrorResponseWriter) Write(data []byte) (int, error) {
	if w.writeErr != nil {
		return 0, w.writeErr
	}
	return w.ResponseWriter.Write(data)
}

func (w *flushErrorResponseWriter) FlushError() error {
	return w.flushErr
}

func TestIOCopyBytesGracefullyMarksPreCanceledClientWithoutDroppingUpstreamID(t *testing.T) {
	gin.SetMode(gin.TestMode)
	recorder := httptest.NewRecorder()
	ctx, _ := gin.CreateTestContext(recorder)
	reqCtx, cancel := context.WithCancel(context.Background())
	cancel()
	ctx.Request = httptest.NewRequest(http.MethodPost, "/v1/images/edits", nil).WithContext(reqCtx)

	RequestPolicy(ctx).BeginAttempt(&model.Channel{Id: 83}, "image-line")
	ctx.Set("channel_id", 83)

	upstreamResp := &http.Response{
		StatusCode: http.StatusOK,
		Header: http.Header{
			"Content-Type":      {"application/json"},
			common.RequestIdKey: {"upstream-id-499"},
		},
	}

	IOCopyBytesGracefully(ctx, upstreamResp, []byte(`{"data":[{"url":"https://img.example/1.png"}]}`))

	assert.Equal(t, "upstream-id-499", ctx.GetString(common.UpstreamRequestIdKey))
	assert.Empty(t, recorder.Body.String())

	reason, disconnected := GetClientDisconnectInfo(ctx)
	require.True(t, disconnected)
	assert.Equal(t, context.Canceled.Error(), reason)

	res := ClassifyChannelAttemptWithStream(ctx, nil, nil)
	assert.True(t, res.Ignore)
	assert.False(t, res.Success)
	assert.Equal(t, 0, int(res.FailureKind))

	relayInfo := &relaycommon.RelayInfo{IsStream: false, ChannelMeta: &relaycommon.ChannelMeta{}}
	other := GenerateTextOtherInfo(ctx, relayInfo, 0, 1, 0, 0, 0, 0, -1)
	snapshot := other.Snapshot()
	assert.Equal(t, true, snapshot["client_disconnected"])
	assert.Equal(t, context.Canceled.Error(), snapshot["client_disconnect_error"])

	adminInfo, ok := snapshot["admin_info"].(map[string]any)
	require.True(t, ok)
	events, ok := adminInfo["request_policy"].([]PolicyEvent)
	require.True(t, ok)
	require.Len(t, events, 2)
	assert.Equal(t, PolicyDecision{Action: "stop", Reason: "client_disconnected", Source: "client"}, events[1].Decision)
}

func TestIOCopyBytesGracefullyMarksWriteAndFlushErrors(t *testing.T) {
	gin.SetMode(gin.TestMode)

	t.Run("write error", func(t *testing.T) {
		recorder := httptest.NewRecorder()
		ctx, _ := gin.CreateTestContext(recorder)
		ctx.Request = httptest.NewRequest(http.MethodPost, "/v1/images/edits", nil)
		ctx.Writer = &flushErrorResponseWriter{
			ResponseWriter: ctx.Writer,
			writeErr:       errors.New("write tcp 127.0.0.1:3000->127.0.0.1:54321: write: broken pipe"),
		}

		IOCopyBytesGracefully(ctx, &http.Response{StatusCode: http.StatusOK, Header: http.Header{}}, []byte(`{"ok":true}`))

		reason, disconnected := GetClientDisconnectInfo(ctx)
		require.True(t, disconnected)
		assert.Equal(t, "response write failed", reason)
	})

	t.Run("flush error", func(t *testing.T) {
		recorder := httptest.NewRecorder()
		ctx, _ := gin.CreateTestContext(recorder)
		ctx.Request = httptest.NewRequest(http.MethodPost, "/v1/images/edits", nil)
		ctx.Writer = &flushErrorResponseWriter{
			ResponseWriter: ctx.Writer,
			flushErr:       errors.New("write tcp 127.0.0.1:3000->127.0.0.1:54321: connection reset by peer"),
		}

		IOCopyBytesGracefully(ctx, &http.Response{StatusCode: http.StatusOK, Header: http.Header{}}, []byte(`{"ok":true}`))

		reason, disconnected := GetClientDisconnectInfo(ctx)
		require.True(t, disconnected)
		assert.Equal(t, "response write failed", reason)
	})
}
