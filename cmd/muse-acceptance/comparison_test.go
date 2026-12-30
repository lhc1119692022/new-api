package main

import (
	"bytes"
	"errors"
	"fmt"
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

func TestComparisonOnlyWithTwoPreflightsAndOriginalSlots(t *testing.T) {
	const name = "MagiRouter-Muse-synthetic"
	const prompt = "Offline boat only"
	const first = "sk-synthetic-direct"
	const second = "sk-synthetic-control"
	ctx := t.Context()
	previous, client, interval := model.DB, service.GetHttpClient(), service.UpstreamImagePollInterval
	transport := client.Transport
	t.Cleanup(func() {
		model.DB, client.Transport, service.UpstreamImagePollInterval = previous, transport, interval
	})
	service.UpstreamImagePollInterval = time.Millisecond
	keys := map[videoRoute]string{directRoute: first, mxbRoute: second}
	requests := map[videoRoute]string{}
	for _, route := range []videoRoute{directRoute, mxbRoute} {
		draft, err := openDraft(name, route.draft(name))
		require.NoError(t, err)
		view, err := model.PreviewDisabledVideoContract(draft, jsplugin.DefaultRegistry.Generation())
		require.NoError(t, err)
		db, err := model.DB.DB()
		require.NoError(t, err)
		require.NoError(t, db.Close())
		requests[route] = fmt.Sprintf(`{"model":%q,"prompt":%q,"magi_contract_version":%q,"magi_video_mode":"text","seconds":4,"aspect_ratio":"16:9","resolution":"720p"}`, route.public, prompt, view.Version)
	}
	var scopes, posts, recovered, probes, downloads int
	var activeID, remote string
	badScope, failPost, repeatID, partial := false, false, false, false
	content := make([]byte, 4096)
	copy(content, "\x00\x00\x00\x18ftypisom")
	response := func(mime string, data []byte) *http.Response {
		return &http.Response{StatusCode: 200, Header: http.Header{"Content-Type": {mime}}, Body: io.NopCloser(bytes.NewReader(data)), ContentLength: int64(len(data))}
	}
	json := func(s string) *http.Response { return response("application/json", []byte(s)) }
	client.Transport = mockRoundTrip(func(r *http.Request) (*http.Response, error) {
		route := directRoute
		if r.URL.Scheme+"://"+r.URL.Host == mxbRoute.origin {
			route = mxbRoute
		}
		require.Equal(t, route.origin, r.URL.Scheme+"://"+r.URL.Host)
		require.Empty(t, r.URL.RawQuery)
		require.Equal(t, "Bearer "+keys[route], r.Header.Get("Authorization"))
		require.Empty(t, r.Header.Get("New-Api-User"))
		path := r.URL.Path
		switch {
		case r.Method == "GET" && path == "/v1/models":
			scopes++
			if badScope {
				return json(fmt.Sprintf(`{"data":[{"id":%q},{"id":"unrelated"}]}`, route.upstream)), nil
			}
			if route == mxbRoute {
				return json(fmt.Sprintf(`{"data":[{"id":"muse-video-2.0-hd-v"},{"id":%q}]}`, route.upstream)), nil
			}
			return json(fmt.Sprintf(`{"data":[{"id":%q}]}`, route.upstream)), nil
		case r.Method == "POST":
			posts++
			wire, err := io.ReadAll(r.Body)
			require.NoError(t, err)
			activeID = r.Header.Get("Idempotency-Key")
			if route == mxbRoute {
				activeID = strings.TrimPrefix(path, "/v1/videos/requests/")
			}
			require.Regexp(t, `^task_[A-Za-z0-9]{32}$`, activeID)
			require.True(t, route.matchesWire(activeID, r.URL.String(), map[string]any{"prompt": prompt}, wire))
			require.Nil(t, r.GetBody)
			if failPost {
				return nil, errors.New("uncertain submission")
			}
			if !repeatID {
				remote = fmt.Sprintf("task_private_%d", posts)
			}
			if route == directRoute {
				return json(fmt.Sprintf(`{"id":%q,"status":"queued"}`, remote)), nil
			}
			return json(fmt.Sprintf(`{"request_id":%q,"state":"dispatching"}`, activeID)), nil
		case r.Method == "GET" && path == "/v1/videos/requests/"+activeID && route == mxbRoute:
			recovered++
			return json(fmt.Sprintf(`{"request_id":%q,"state":"accepted","remote_id":%q}`, activeID, remote)), nil
		case r.Method == "GET" && path == "/v1/videos/"+remote:
			return json(fmt.Sprintf(`{"id":%q,"status":"completed","model":%q}`, remote, route.upstream)), nil
		case r.Method == "GET" && path == "/v1/videos/"+remote+"/content":
			if r.Header.Get("Range") != "" {
				probes++
				return response("video/mp4", content), nil
			}
			downloads++
			res := response("video/mp4", content)
			if partial {
				res.Header.Set("Content-Range", "bytes 0-4095/8192")
			}
			return res, nil
		}
		return nil, errors.New("unexpected operation")
	})
	makeRound := func() string {
		dir := filepath.Join(t.TempDir(), "muse-comparison", name)
		require.NoError(t, os.MkdirAll(dir, 0700))
		dir, err := filepath.EvalSymlinks(dir)
		require.NoError(t, err)
		raw, err := common.Marshal(roundClaim{name, 15, 48, time.Now().UnixMilli()})
		require.NoError(t, err)
		require.NoError(t, reserve(filepath.Join(dir, "claim.json"), raw))
		return dir
	}
	dir := makeRound()
	execute := func(route videoRoute, slot int, key, request string) error {
		mode := comparisonMode{role: route.role, preflight: slot == 0, slot: slot}
		return mode.execute(ctx, name, dir, false, strings.NewReader(request), key)
	}
	call := func(route videoRoute, slot int) error {
		return execute(route, slot, keys[route], requests[route])
	}
	for route, request := range requests {
		mode := comparisonMode{role: route.role}
		require.NoError(t, mode.execute(ctx, name, "", true, strings.NewReader(request), ""))
		require.Error(t, mode.execute(ctx, name, "", true, strings.NewReader(request), first))
		require.Error(t, execute(route, 0, keys[route], strings.Replace(request, `"seconds":4`, `"seconds":5`, 1)))
		require.Error(t, execute(route, 0, keys[route], strings.Replace(request, `"seconds":4`, `"seconds":4,"generate_audio":true`, 1)))
	}
	require.Zero(t, scopes)
	require.Error(t, call(directRoute, 1))
	require.NoError(t, call(directRoute, 0))
	badScope = true
	require.Error(t, call(mxbRoute, 0))
	require.Error(t, call(directRoute, 1))
	require.Zero(t, posts)
	badScope = false
	dir = makeRound()
	require.NoError(t, call(directRoute, 0))
	require.NoError(t, execute(mxbRoute, 0, second, strings.Replace(requests[mxbRoute], prompt, "Different boat", 1)))
	require.Error(t, call(directRoute, 1))
	dir = makeRound()
	require.NoError(t, call(directRoute, 0))
	keys[mxbRoute] = first
	require.NoError(t, call(mxbRoute, 0))
	require.Error(t, call(directRoute, 1))
	keys[mxbRoute] = second
	dir = makeRound()
	require.NoError(t, call(directRoute, 0))
	require.NoError(t, call(mxbRoute, 0))
	require.NoError(t, os.Mkdir(slotDir(dir, 4), 0700))
	require.Error(t, call(directRoute, 1))
	dir = makeRound()
	require.NoError(t, call(directRoute, 0))
	require.NoError(t, call(mxbRoute, 0))
	require.Error(t, execute(directRoute, 1, "sk-replacement", requests[directRoute]))
	require.Error(t, call(mxbRoute, 1))
	require.Error(t, call(mxbRoute, 2))
	require.Zero(t, posts)
	verify := func(slot int) {
		require.NoError(t, reserve(filepath.Join(slotDir(dir, slot), "verified.json"), []byte(`{"outcome":"verified","elapsedMs":4000,"interrupted":false}`)))
	}
	for i, route := range slotRoutes {
		require.NoError(t, call(route, i+1))
		require.Error(t, call(route, i+1))
		if i+1 < len(slotRoutes) {
			require.Error(t, call(slotRoutes[i+1], i+2))
		}
		path := slotDir(dir, i+1)
		var receipt receipt
		require.True(t, readState(filepath.Join(path, "receipt.json"), &receipt))
		require.Equal(t, activeID, receipt.Public)
		for _, file := range []string{route.role + ".json", fmt.Sprintf("slot-%d/receipt.json", i+1), fmt.Sprintf("slot-%d/public.json", i+1)} {
			raw, err := os.ReadFile(filepath.Join(dir, file))
			require.NoError(t, err)
			for _, secret := range []string{first, second, prompt} {
				require.NotContains(t, string(raw), secret)
			}
			if strings.HasSuffix(file, "public.json") {
				require.NotContains(t, string(raw), remote)
			}
		}
		verify(i + 1)
	}
	require.Equal(t, []int{10, 4, 2, 4, 4}, []int{scopes, posts, recovered, probes, downloads})
	t.Run("accepted control lookup never creates a second order", func(t *testing.T) {
		dir = makeRound()
		require.NoError(t, call(directRoute, 0))
		require.NoError(t, call(mxbRoute, 0))
		require.NoError(t, call(directRoute, 1))
		verify(1)
		// The original control was accepted and its receipt persisted before polling stopped.
		partial = true
		require.Error(t, call(mxbRoute, 2))
		partial = false
		before := posts
		resume := func(route videoRoute, slot int) error {
			mode := comparisonMode{role: route.role, preflight: slot == 0, remaining: true, slot: slot}
			return mode.execute(ctx, name, dir, false, strings.NewReader(requests[route]), keys[route])
		}
		require.Error(t, resume(mxbRoute, 2))
		data, err := common.Marshal(roundClaim{name, 15, 48, time.Now().UnixMilli()})
		require.NoError(t, err)
		require.NoError(t, reserve(filepath.Join(dir, "continuation.json"), data))
		require.NoError(t, resume(directRoute, 0))
		require.NoError(t, resume(mxbRoute, 0))
		require.Error(t, resume(directRoute, 1))
		require.Error(t, resume(mxbRoute, 3))
		// A consumed remote identity remains unusable even if the file download failed.
		require.Error(t, resume(mxbRoute, 2))
		require.Equal(t, before, posts)
	})
	t.Run("query after interrupted polling can unlock only fresh slots", func(t *testing.T) {
		dir = makeRound()
		require.NoError(t, call(directRoute, 0))
		require.NoError(t, call(mxbRoute, 0))
		require.NoError(t, call(directRoute, 1))
		verify(1)
		working := client.Transport
		client.Transport = mockRoundTrip(func(r *http.Request) (*http.Response, error) {
			if r.Method == http.MethodGet {
				return nil, errors.New("interrupted after acceptance")
			}
			return working.RoundTrip(r)
		})
		require.Error(t, call(mxbRoute, 2))
		client.Transport = working
		before := posts
		data, err := common.Marshal(roundClaim{name, 15, 48, time.Now().UnixMilli()})
		require.NoError(t, err)
		require.NoError(t, reserve(filepath.Join(dir, "continuation.json"), data))
		resume := func(route videoRoute, slot int) error {
			mode := comparisonMode{role: route.role, remaining: true, slot: slot}
			return mode.execute(ctx, name, dir, false, strings.NewReader(requests[route]), keys[route])
		}
		require.NoError(t, resume(mxbRoute, 2))
		require.Error(t, resume(mxbRoute, 2))
		require.Equal(t, before, posts)
		require.NoError(t, reserve(filepath.Join(slotDir(dir, 2), "verified.json"), []byte(`{"outcome":"verified","elapsedMs":1100000,"interrupted":true}`)))
		require.Error(t, call(mxbRoute, 3))
		require.NoError(t, resume(mxbRoute, 3))
		require.Error(t, resume(mxbRoute, 3))
		verify(3)
		require.NoError(t, resume(directRoute, 4))
		require.Error(t, resume(directRoute, 4))
		require.Equal(t, before+2, posts)
	})
	t.Run("separate browser evidence never replays the exhausted control", func(t *testing.T) {
		dir = makeRound()
		require.NoError(t, call(directRoute, 0))
		require.NoError(t, call(mxbRoute, 0))
		require.NoError(t, call(directRoute, 1))
		verify(1)
		data, err := common.Marshal(roundClaim{name, 15, 48, time.Now().UnixMilli()})
		require.NoError(t, err)
		require.NoError(t, reserve(filepath.Join(dir, "continuation.json"), data))
		require.NoError(t, call(mxbRoute, 2))
		require.NoError(t, reserve(filepath.Join(slotDir(dir, 2), "verified.json"), []byte(`{"outcome":"verified","elapsedMs":1000000,"interrupted":true}`)))
		working := client.Transport
		client.Transport = mockRoundTrip(func(r *http.Request) (*http.Response, error) {
			if r.Method == http.MethodGet {
				return nil, errors.New("query failed")
			}
			return working.RoundTrip(r)
		})
		final := func(role videoRoute, slot int, last bool) error {
			mode := comparisonMode{role: role.role, remaining: true, finalOnly: last, slot: slot, preflight: slot == 0}
			return mode.execute(ctx, name, dir, false, strings.NewReader(requests[role]), keys[role])
		}
		require.Error(t, final(mxbRoute, 3, false))
		client.Transport = working
		start := posts
		require.Error(t, final(directRoute, 4, true))
		var control receipt
		require.True(t, readState(filepath.Join(slotDir(dir, 3), "receipt.json"), &control))
		check := fmt.Sprintf(`{"source":"provider-console-playback","status":"success","submittedAt":%d,"chargedFen":4,"seconds":4,"width":1280,"height":720,"frames":96,"audioDecoded":true,"ended":true,"interrupted":true}`, control.Started)
		require.NoError(t, reserve(filepath.Join(slotDir(dir, 3), "browser-check.json"), []byte(check)))
		require.Error(t, final(mxbRoute, 3, true))
		require.Error(t, final(mxbRoute, 0, true))
		require.NoError(t, final(directRoute, 0, true))
		require.NoError(t, final(directRoute, 4, true))
		require.Error(t, final(directRoute, 4, true))
		require.Equal(t, start+1, posts)
	})
	for _, failure := range []string{"uncertain", "repeated", "partial"} {
		dir = makeRound()
		require.NoError(t, call(directRoute, 0))
		require.NoError(t, call(mxbRoute, 0))
		failPost, repeatID, partial = failure == "uncertain", failure == "repeated", failure == "partial"
		if repeatID {
			require.NoError(t, reserve(filepath.Join(dir, "seen-"+digest(remote)), []byte("seen")))
		}
		before := posts
		require.Error(t, call(directRoute, 1))
		require.Error(t, call(directRoute, 1))
		require.Error(t, call(mxbRoute, 2))
		require.Equal(t, before+1, posts)
		require.NoFileExists(t, filepath.Join(slotDir(dir, 1), "delivery.mp4"))
	}
}
