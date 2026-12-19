package pluginkit

import (
	"context"
	"encoding/json"
	"errors"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// The members a host fills only when it has them reach hooks only then.
func TestTransformContextHostSpecificMembers(t *testing.T) {
	plugin, err := CompilePlugin(`export const meta = {apiVersion: 1, key: "rp-host-members", name: "Host members", version: "1.0.0", author: {name: "Test"}};
export function ingress(ctx) {
	const seen = ["group", "user", "client", "session", "taskType"].filter((name) => name in ctx).map((name) => name + "=" + JSON.stringify(ctx[name]));
	return {action: "reject", code: "seen", message: seen.join(" ")};
}`, Options{})
	require.NoError(t, err)
	call := func(tctx TransformContext) string {
		tctx.Stage, tctx.Config = "ingress", json.RawMessage(`{}`)
		result, err := plugin.CallTransform(context.Background(), tctx, TransformRequest{Body: json.RawMessage(`{}`)})
		require.NoError(t, err)
		return result.Message
	}
	assert.Equal(t, "", call(TransformContext{Client: "unknown", Session: &TransformSession{Turn: 2}}))
	assert.Equal(t,
		`group="default" user={"id":7,"username":"alice"} client="claude_code" session={"id":"s1","turn":3} taskType="image"`,
		call(TransformContext{Group: "default", User: TransformUser{ID: 7, Username: "alice"}, Client: "claude_code", Session: &TransformSession{ID: "s1", Turn: 3}, TaskType: "image"}))
}

func TestTransformRejectStatusAndFetchTimeoutMs(t *testing.T) {
	plugin, err := CompilePlugin(`export const meta = {apiVersion: 1, key: "rp-status-timeout", name: "Status and timeout", version: "1.0.0", author: {name: "Test"}};
export function ingress(ctx, req) {
	if (req.body.mode === "fetch") {
		utils.fetch({url: "https://example.com/check", method: "POST", body: "{}", timeoutMs: req.body.timeoutMs});
		return {action: "continue"};
	}
	const result = {action: "reject", code: "blocked"};
	if (req.body.status !== undefined) result.status = req.body.status;
	return result;
}`, Options{})
	require.NoError(t, err)

	// Allowed reject statuses pass through; 0 preserves host default.
	for _, tc := range []struct {
		body       string
		wantStatus int
		wantErr    string
	}{
		{`{}`, 0, ""},
		{`{"status":451}`, 451, ""},
		{`{"status":403}`, 403, ""},
		{`{"status":500}`, 0, "status must be one of 400, 403, 422, 429, 451"},
		{`{"status":451.5}`, 0, "status must be one of 400, 403, 422, 429, 451"},
	} {
		result, err := plugin.CallTransform(context.Background(), TransformContext{Stage: "ingress", Config: json.RawMessage(`{}`)}, TransformRequest{Body: json.RawMessage(tc.body)})
		if tc.wantErr != "" {
			require.Error(t, err)
			assert.Contains(t, err.Error(), tc.wantErr)
			continue
		}
		require.NoError(t, err)
		assert.Equal(t, tc.wantStatus, result.Status)
	}

	// timeoutMs narrows the context deadline passed to the fetcher and rejects out-of-range values.
	var remaining time.Duration
	fetcher := func(ctx context.Context, req FetchRequest) (FetchResponse, error) {
		assert.Equal(t, 250, req.TimeoutMs)
		deadline, ok := ctx.Deadline()
		require.True(t, ok)
		remaining = time.Until(deadline)
		return FetchResponse{Status: 200, Body: []byte(`{}`)}, nil
	}
	_, err = plugin.CallTransform(WithFetcher(context.Background(), fetcher), TransformContext{Stage: "ingress", Config: json.RawMessage(`{}`)}, TransformRequest{Body: json.RawMessage(`{"mode":"fetch","timeoutMs":250}`)})
	require.NoError(t, err)
	assert.LessOrEqual(t, remaining, 300*time.Millisecond)
	assert.Greater(t, remaining, 0*time.Millisecond)

	for _, bad := range []string{`50`, `20000`, `150.5`, `"fast"`} {
		_, err = plugin.CallTransform(WithFetcher(context.Background(), fetcher), TransformContext{Stage: "ingress", Config: json.RawMessage(`{}`)}, TransformRequest{Body: json.RawMessage(`{"mode":"fetch","timeoutMs":` + bad + `}`)})
		require.Error(t, err)
		var transformErr *TransformError
		require.True(t, errors.As(err, &transformErr))
		assert.Contains(t, transformErr.Thrown, "timeoutMs must be an integer between 100 and 15000")
	}
}
