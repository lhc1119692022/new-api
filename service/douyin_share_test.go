package service

import (
	"context"
	"io"
	"net/http"
	"strings"
	"testing"
	"testing/synctest"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/stretchr/testify/require"
)

func TestResolveDouyinShare(t *testing.T) {
	const short = "https://v.douyin.com/oCVQcjP3VS0/"
	const post = "https://www.douyin.com/video/1234567890123456789"
	const pic = "https://p3.douyinpic.com/photo"
	const movie = "https://v3.ixigua.com/original.mp4"
	ctx := context.Background()
	t.Setenv("BUGPK_API_KEY", "")
	_, err := ResolveDouyinShare(ctx, short)
	require.ErrorIs(t, err, ErrDouyinUnavailable)
	for _, raw := range []string{"https://v.douyin.com.example.org/abcdef/", "https://v.douyin.com@localhost/abcdef/", "https://www.douyin.com/user/123456789012", "http://v.douyin.com/abcdef/", "caption " + short} {
		_, err := ResolveDouyinShare(ctx, raw)
		require.ErrorIs(t, err, ErrInvalidDouyinShare)
	}
	require.Equal(t, post, canonicalDouyinShare("https://www.douyin.com/?modal_id=1234567890123456789&tracking=discard"))
	require.Equal(t, "https://www.douyin.com/note/123456789012", canonicalDouyinShare("https://www.iesdouyin.com/share/note/123456789012/"))

	t.Setenv("BUGPK_API_KEY", "synthetic")
	previousRedis, previousTransport := common.RedisEnabled, douyinClient.Transport
	t.Cleanup(func() { common.RedisEnabled, douyinClient.Transport = previousRedis, previousTransport })
	common.RedisEnabled = false
	var status, calls int
	var body, expected string
	douyinClient.Transport = roundTripFunc(func(r *http.Request) (*http.Response, error) {
		calls++
		require.Equal(t, "https://api.bugpk.cn/api/dyjx", r.URL.Scheme+"://"+r.URL.Host+r.URL.Path)
		require.Len(t, r.URL.Query(), 1)
		require.Equal(t, expected, r.URL.Query().Get("url"))
		require.True(t, r.Header.Get("X-API-Key") == "synthetic")
		return &http.Response{StatusCode: status, Header: http.Header{"Location": {"https://example.org/"}}, Body: io.NopCloser(strings.NewReader(body))}, nil
	})
	cancelled, cancel := context.WithCancel(ctx)
	cancel()
	_, err = ResolveDouyinShare(cancelled, short)
	require.ErrorIs(t, err, context.Canceled)
	require.Zero(t, calls)

	synctest.Test(t, func(t *testing.T) {
		status, expected = 200, short
		body = `{"code":200,"data":{"type":"image","cover":"` + pic + `","images":["` + pic + `-4","` + pic + `-2","` + pic + `-3","` + pic + `-1"]}}`
		images, err := ResolveDouyinShare(ctx, short+"?tracking=discard")
		require.NoError(t, err)
		require.Equal(t, &DouyinMediaResult{Type: "image", URLs: []string{pic + "-4", pic + "-2", pic + "-3", pic + "-1"}}, images)
		expected = post
		body = `{"code":200,"data":{"type":"video","cover":"` + pic + `","url":"` + movie + `"}}`
		video, err := ResolveDouyinShare(ctx, post)
		require.NoError(t, err)
		require.Equal(t, &DouyinMediaResult{Type: "video", URLs: []string{movie}}, video)
		body = `{"code":200,"data":{"type":"image","images":["` + pic + `"]}}`
		single, err := ResolveDouyinShare(ctx, post)
		require.NoError(t, err)
		require.Equal(t, []string{pic}, single.URLs)
		for _, invalid := range []string{`{"code":404,"data":[],"msg":"private"}`, `{"code":404,"data":{"type":"image","images":["` + pic + `"]}}`, `{"code":200,"data":{"type":"video","url":"https://example.org/x"}}`, `{"code":200,"data":{"type":"image","images":[]}}`, strings.Repeat(" ", 1<<20) + body} {
			body = invalid
			_, err = ResolveDouyinShare(ctx, post)
			require.ErrorIs(t, err, errDouyinResponse)
		}
		status = 302
		_, err = ResolveDouyinShare(ctx, post)
		require.ErrorIs(t, err, errDouyinResponse)
		require.Equal(t, 9, calls)
	})
}

func TestDouyinRequestQueue(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		var limit common.InMemoryRateLimiter
		limit.Init(0)
		ctx := context.Background()
		// Start near a wall-clock boundary: the next second is not a fresh window.
		time.Sleep(900 * time.Millisecond)
		for range 3 {
			require.NoError(t, limit.WaitRequest(ctx, "share", 3, 1))
		}
		waiting, cancel := context.WithCancel(ctx)
		result := make(chan error, 2)
		go func() { result <- limit.WaitRequest(waiting, "share", 3, 1) }()
		go func() { result <- limit.WaitRequest(ctx, "share", 3, 1) }()
		synctest.Wait()
		require.Empty(t, result)
		cancel()
		require.ErrorIs(t, <-result, context.Canceled)
		require.True(t, limit.Request("other", 1, 1))
		time.Sleep(999 * time.Millisecond)
		synctest.Wait()
		require.Empty(t, result)
		require.False(t, limit.Request("share", 3, 1))
		time.Sleep(time.Millisecond)
		require.NoError(t, <-result)
	})
}
