package main

import (
	"bytes"
	"errors"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/pkg/jsplugin"
	"github.com/QuantumNous/new-api/service"
	"github.com/stretchr/testify/require"
)

type mockRoundTrip func(*http.Request) (*http.Response, error)

func (f mockRoundTrip) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

func TestMuseCommandIssueBindAndResume(t *testing.T) {
	const name = "MagiRouter-Muse-test"
	const secret = "sk-synthetic-only"
	const remote = "task_original_123"
	const path = "/v1/videos/" + remote
	previous := model.DB
	previousClient := service.GetHttpClient().Transport
	t.Cleanup(func() {
		model.DB = previous
		service.GetHttpClient().Transport = previousClient
	})
	ctx := t.Context()
	state := filepath.Join(t.TempDir(), "run")
	draft, err := isolatedDraft(name)
	require.NoError(t, err)
	contract, err := model.PreviewDisabledVideoContract(draft, jsplugin.DefaultRegistry.Generation())
	require.NoError(t, err)
	initial, err := model.DB.DB()
	require.NoError(t, err)
	require.NoError(t, initial.Close())
	var issuance, submissions, polls, probes, downloads int
	var issued map[string]any
	response := func(mime string, data []byte) *http.Response {
		return &http.Response{StatusCode: 200, Body: io.NopCloser(bytes.NewReader(data)), ContentLength: int64(len(data)), Header: http.Header{"Content-Type": {mime}}}
	}
	json := func(s string) *http.Response { return response("application/json", []byte(s)) }
	management := &http.Client{Transport: mockRoundTrip(func(r *http.Request) (*http.Response, error) {
		require.Equal(t, service.DirectAPIConsole, r.URL.Scheme+"://"+r.URL.Host)
		switch r.Method + " " + r.URL.Path {
		case "GET /api/token/search":
			if issuance == 0 {
				return json(`{"success":true,"data":{"total":0,"items":[]}}`), nil
			}
			data, err := common.Marshal(issued)
			require.NoError(t, err)
			return json(`{"success":true,"data":{"total":1,"items":[` + string(data) + `]}}`), nil
		case "POST /api/token/":
			issuance++
			require.NoError(t, common.DecodeJson(r.Body, &issued))
			require.Equal(t, "muse-video-2.0", issued["model_limits"])
			require.Equal(t, true, issued["model_limits_enabled"])
			require.Equal(t, false, issued["unlimited_quota"])
			issued["id"], issued["status"] = 19, 1
			return json(`{"success":true}`), nil
		case "POST /api/token/19/key":
			return json(`{"success":true,"data":{"key":"` + secret + `"}}`), nil
		}
		return nil, errors.New("unexpected management route")
	})}
	service.GetHttpClient().Transport = mockRoundTrip(func(r *http.Request) (*http.Response, error) {
		if r.URL.Scheme+"://"+r.URL.Host != service.DirectAPIGateway || r.Header.Get("Authorization") != "Bearer "+secret {
			return nil, errors.New("wrong destination or scope")
		}
		switch r.Method + " " + r.URL.Path {
		case "GET /v1/models":
			return json(`{"data":[{"id":"muse-video-2.0"}]}`), nil
		case "POST /v1/videos":
			submissions++
			var body map[string]any
			require.NoError(t, common.DecodeJson(r.Body, &body))
			require.NotContains(t, body, "magi_contract_version")
			require.Equal(t, "muse-video-2.0", body["model"])
			require.NotEmpty(t, r.Header.Get("Idempotency-Key"))
			return json(`{"id":"` + remote + `","status":"queued"}`), nil
		case "GET " + path:
			polls++
			if polls == 1 {
				return nil, errors.New("interrupted")
			}
			return json(`{"id":"` + remote + `","status":"completed","model":"muse-video-2.0"}`), nil
		case "GET " + path + "/content":
			if r.Header.Get("Range") != "" {
				probes++
			} else {
				downloads++
			}
			b := make([]byte, 4096)
			copy(b, "\x00\x00\x00\x18ftypisom")
			return response("video/mp4", b), nil
		}
		return nil, errors.New("unexpected inference route")
	})
	body := `{"model":"muse-video-2.0-快速","prompt":"boat","magi_contract_version":"` + contract.Version + `","magi_video_mode":"text","seconds":4,"aspect_ratio":"16:9","resolution":"720p","generate_audio":true}`
	require.Error(t, run(ctx, name, state, false, strings.NewReader(strings.Replace(body, `"seconds":4`, `"seconds":30`, 1)), management, ""))
	require.Error(t, run(ctx, name, state, false, strings.NewReader(strings.Replace(body, modelName, service.DirectAPIMuse, 1)), management, ""))
	require.NoError(t, run(ctx, name, "", false, strings.NewReader(body), management, ""))
	require.Error(t, run(ctx, name, "", false, strings.NewReader(body+strings.Repeat(" ", 8192)), management, ""))
	require.Error(t, run(ctx, name, "", false, strings.NewReader(body+body), management, ""))
	require.Zero(t, issuance)
	require.Zero(t, submissions)
	err = run(ctx, name, state, false, strings.NewReader(body), management, "")
	require.ErrorContains(t, err, "original order not delivered")
	raw, err := os.ReadFile(filepath.Join(state, "receipt.json"))
	require.NoError(t, err)
	require.NotContains(t, string(raw), secret)
	require.NotContains(t, string(raw), "boat")
	var order receipt
	require.NoError(t, common.Unmarshal(raw, &order))
	require.Equal(t, remote, order.Remote)
	require.NotEmpty(t, order.State)
	require.LessOrEqual(t, order.Started, time.Now().UnixMilli())
	public, err := os.ReadFile(filepath.Join(state, "public.json"))
	require.NoError(t, err)
	var fields map[string]any
	require.NoError(t, common.Unmarshal(public, &fields))
	require.Equal(t, map[string]any{"publicId": order.Public, "submittedAt": float64(order.Started)}, fields)
	require.Error(t, run(ctx, name, state, false, strings.NewReader(body), management, ""))
	require.Error(t, run(ctx, name, state, true, nil, management, ""))
	require.ErrorContains(t, run(ctx, name, state, true, nil, nil, "sk-replacement"), "original scoped credential")
	require.NoError(t, run(ctx, name, state, true, nil, nil, secret))
	require.Equal(t, []int{1, 1, 2, 1, 1}, []int{issuance, submissions, polls, probes, downloads})

	var saved map[string]any
	require.NoError(t, common.Unmarshal(order.State, &saved))
	require.Equal(t, modelName, saved["model"])
	for _, original := range []string{"muse-video-2.0-v", service.DirectAPIMuse} {
		oldDir := t.TempDir()
		saved["model"] = original
		order.State, err = common.Marshal(saved)
		require.NoError(t, err)
		data, err := common.Marshal(order)
		require.NoError(t, err)
		require.NoError(t, reserve(filepath.Join(oldDir, "receipt.json"), data))
		err = run(ctx, name, oldDir, true, nil, nil, secret)
		if original != service.DirectAPIMuse {
			require.ErrorContains(t, err, "unexpected original Muse model")
			require.Equal(t, 2, polls)
			continue
		}
		require.NoError(t, err)
	}
	require.Equal(t, []int{1, 1, 3, 2, 2}, []int{issuance, submissions, polls, probes, downloads})
}
