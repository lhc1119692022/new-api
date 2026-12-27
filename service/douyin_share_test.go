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
	require.ErrorIs(t, err, ErrShareUnavailable)
	for _, raw := range []string{"https://v.douyin.com.example.org/abcdef/", "https://v.douyin.com@localhost/abcdef/", "https://www.douyin.com/user/123456789012", "http://v.douyin.com/abcdef/", "caption " + short} {
		_, err := ResolveDouyinShare(ctx, raw)
		require.ErrorIs(t, err, ErrInvalidMediaShare)
	}
	require.Equal(t, post, canonicalDouyinShare("https://www.douyin.com/?modal_id=1234567890123456789&tracking=discard"))
	require.Equal(t, "https://www.douyin.com/note/123456789012", canonicalDouyinShare("https://www.iesdouyin.com/share/note/123456789012/"))

	t.Setenv("BUGPK_API_KEY", "synthetic")
	previousRedis, previousTransport := common.RedisEnabled, shareClient.Transport
	t.Cleanup(func() { common.RedisEnabled, shareClient.Transport = previousRedis, previousTransport })
	common.RedisEnabled = false
	var status, calls int
	var body, expected string
	shareClient.Transport = roundTripFunc(func(r *http.Request) (*http.Response, error) {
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
		require.Equal(t, &ShareMediaResult{Type: "image", URLs: []string{pic + "-4", pic + "-2", pic + "-3", pic + "-1"}}, images)
		expected = post
		body = `{"code":200,"data":{"type":"video","cover":"` + pic + `","url":"` + movie + `"}}`
		video, err := ResolveDouyinShare(ctx, post)
		require.NoError(t, err)
		require.Equal(t, &ShareMediaResult{Type: "video", URLs: []string{movie}}, video)
		body = `{"code":200,"data":{"type":"image","images":["` + pic + `"]}}`
		single, err := ResolveDouyinShare(ctx, post)
		require.NoError(t, err)
		require.Equal(t, []string{pic}, single.URLs)
		for _, invalid := range []string{`{"code":404,"data":[],"msg":"private"}`, `{"code":404,"data":{"type":"image","images":["` + pic + `"]}}`, `{"code":200,"data":{"type":"video","url":"https://example.org/x"}}`, `{"code":200,"data":{"type":"image","images":[]}}`, strings.Repeat(" ", 1<<20) + body} {
			body = invalid
			_, err = ResolveDouyinShare(ctx, post)
			require.ErrorIs(t, err, errShareResponse)
		}
		status = 302
		_, err = ResolveDouyinShare(ctx, post)
		require.ErrorIs(t, err, errShareResponse)
		require.Equal(t, 9, calls)
	})
}

func TestResolveBilibiliShare(t *testing.T) {
	const short = "https://b23.tv/Abc1234"
	const work = "https://www.bilibili.com/video/BV1Xv411k7Tp"
	t.Setenv("BUGPK_API_KEY", "")
	previous := shareClient.Transport
	t.Cleanup(func() { shareClient.Transport = previous })
	calls, status := 0, http.StatusFound
	target := "https://m.bilibili.com/video/BV1Xv411k7Tp/?p=2&tracking=discard#time"
	shareClient.Transport = roundTripFunc(func(r *http.Request) (*http.Response, error) {
		calls++
		require.Equal(t, http.MethodHead, r.Method)
		require.Equal(t, short, r.URL.String())
		for _, field := range []string{"Authorization", "Cookie", "X-API-Key"} {
			require.Empty(t, r.Header.Get(field))
		}
		return &http.Response{StatusCode: status, Header: http.Header{"Location": {target}}, Body: http.NoBody}, nil
	})
	ctx := context.Background()
	for _, raw := range []string{work, short + "?p=0", short + "?p=1&p=2", short + "/other", "https://b23.tv@localhost/abcdef", "https://b23.tv.example.org/abcde", "http://b23.tv/abcdef"} {
		_, err := ResolveBilibiliShare(ctx, raw)
		require.ErrorIs(t, err, ErrInvalidMediaShare)
	}
	require.Zero(t, calls)
	page, err := ResolveBilibiliShare(ctx, short+"/?from=discard")
	require.NoError(t, err)
	require.Equal(t, &ShareMediaResult{URL: work + "?p=2"}, page)
	page, err = ResolveBilibiliShare(ctx, short+"?p=3")
	require.NoError(t, err)
	require.Equal(t, work+"?p=3", page.URL)
	target = "https://www.bilibili.com/video/av42/"
	page, err = ResolveBilibiliShare(ctx, short)
	require.NoError(t, err)
	require.Equal(t, "https://www.bilibili.com/video/av42", page.URL)
	for _, invalid := range []string{short, "https://www.bilibili.com.example.org/video/av42", "https://www.bilibili.com/space/42", work + "?p=0", "https://cdn.bilivideo.com/movie.mp4"} {
		target = invalid
		_, err = ResolveBilibiliShare(ctx, short)
		require.ErrorIs(t, err, errShareResponse)
	}
	target, status = work, http.StatusOK
	_, err = ResolveBilibiliShare(ctx, short)
	require.ErrorIs(t, err, errShareResponse)
	require.Equal(t, 9, calls)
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
