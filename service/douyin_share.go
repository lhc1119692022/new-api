package service

import (
	"context"
	"errors"
	"io"
	"net/http"
	"net/url"
	"os"
	"regexp"
	"strings"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/common/limiter"
)

var (
	ErrInvalidMediaShare = errors.New("invalid media share")
	ErrShareUnavailable  = errors.New("media resolver unavailable")
	ErrShareBusy         = errors.New("media resolver busy")
	errShareResponse     = errors.New("invalid media resolver response")

	bilibiliVideoPath = regexp.MustCompile(`^/video/(BV[A-Za-z0-9]{10}|av[1-9][0-9]{0,18})/?$`)
	bilibiliShortPath = regexp.MustCompile(`^/[A-Za-z0-9_-]{5,32}/?$`)
	bilibiliPage      = regexp.MustCompile(`^[1-9][0-9]{0,3}$`)

	douyinShortPath = regexp.MustCompile(`^/[A-Za-z0-9_-]{5,64}/?$`)
	douyinPostPath  = regexp.MustCompile(`^/(?:share/)?(video|note)/([0-9]{10,22})/?$`)
	douyinPostID    = regexp.MustCompile(`^[0-9]{10,22}$`)
	shareLimit      common.InMemoryRateLimiter
	sharePending    = make(chan struct{}, 24)
	shareClient     = &http.Client{
		Timeout: 15 * time.Second,
		// Never forward the provider credential to a redirect target.
		CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
	}
)

// ShareMediaResult returns either Douyin originals or a canonical Bilibili page, never a player supplied by a redirect.
type ShareMediaResult struct {
	Type string   `json:"type,omitempty"`
	URLs []string `json:"urls,omitempty"`
	URL  string   `json:"url,omitempty"`
}

// Only send a canonical work identifier upstream, not share tracking or clipboard text.
func canonicalDouyinShare(raw string) string {
	if len(raw) > 2048 {
		return ""
	}
	u, err := url.Parse(raw)
	if err != nil || u.Scheme != "https" || u.User != nil || u.RawPath != "" {
		return ""
	}
	switch strings.ToLower(u.Host) {
	case "v.douyin.com":
		if douyinShortPath.MatchString(u.Path) {
			return "https://v.douyin.com" + strings.TrimSuffix(u.Path, "/") + "/"
		}
	case "douyin.com", "www.douyin.com", "m.douyin.com", "www.iesdouyin.com":
		if post := douyinPostPath.FindStringSubmatch(u.Path); post != nil {
			return "https://www.douyin.com/" + post[1] + "/" + post[2]
		}
		if id := u.Query().Get("modal_id"); douyinPostID.MatchString(id) {
			return "https://www.douyin.com/video/" + id
		}
	}
	return ""
}

// Only a single b23 code is eligible for a network request; never follow the redirect.
func canonicalBilibiliShare(raw string) (canonical, videoID, part string) {
	if len(raw) > 2048 {
		return "", "", ""
	}
	u, err := url.Parse(raw)
	if err != nil || u.Scheme != "https" || u.User != nil || u.RawPath != "" {
		return "", "", ""
	}
	switch strings.ToLower(u.Host) {
	case "b23.tv":
		if !bilibiliShortPath.MatchString(u.Path) {
			return "", "", ""
		}
		canonical = "https://b23.tv" + strings.TrimSuffix(u.Path, "/")
	case "bilibili.com", "www.bilibili.com", "m.bilibili.com":
		match := bilibiliVideoPath.FindStringSubmatch(u.Path)
		if match == nil {
			return "", "", ""
		}
		videoID = match[1]
		canonical = "https://www.bilibili.com/video/" + videoID
	default:
		return "", "", ""
	}
	params, err := url.ParseQuery(u.RawQuery)
	if err != nil {
		return "", "", ""
	}
	if pages, ok := params["p"]; ok {
		if len(pages) != 1 || !bilibiliPage.MatchString(pages[0]) {
			return "", "", ""
		}
		part = pages[0]
	}
	return canonical, videoID, part
}

func validShareOriginal(raw string) bool {
	u, err := url.Parse(raw)
	if err != nil || u.Scheme != "https" || u.User != nil || u.Port() != "" || u.Path == "" || strings.ContainsAny(raw, "\\\r\n\t ") {
		return false
	}
	host := strings.ToLower(u.Host)
	for _, domain := range []string{"douyinpic.com", "douyinvod.com", "ixigua.com", "byteimg.com", "bytedance.com"} {
		if host == domain || strings.HasSuffix(host, "."+domain) {
			return true
		}
	}
	return false
}

func waitShareSlot(ctx context.Context) error {
	const key = "media:douyin:dyjx"
	const qps = 3
	if !common.RedisEnabled {
		shareLimit.Init(0)
		return shareLimit.WaitRequest(ctx, key, qps, 1)
	}
	// A local reservation would consume a slot even if another gateway wins it.
	// Only the shared window decides admission when Redis is configured.
	for ctx.Err() == nil {
		delay, err := limiter.New(ctx, common.RDB).RequestPerSecond(ctx, key, qps)
		if ctx.Err() != nil {
			return ctx.Err()
		}
		if err != nil {
			return ErrShareUnavailable
		}
		if delay == 0 {
			return nil
		}
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-time.After(delay):
		}
	}
	return ctx.Err()
}

// ResolveDouyinShare resolves one public work. The browser downloads media directly;
// signed URLs, the API key and provider error bodies must not reach logs or storage.
func ResolveDouyinShare(ctx context.Context, shareURL string) (*ShareMediaResult, error) {
	shareURL = canonicalDouyinShare(shareURL)
	if shareURL == "" {
		return nil, ErrInvalidMediaShare
	}
	key := strings.TrimSpace(os.Getenv("BUGPK_API_KEY"))
	if key == "" {
		return nil, ErrShareUnavailable
	}
	select {
	case sharePending <- struct{}{}:
		defer func() { <-sharePending }()
	default:
		return nil, ErrShareBusy
	}
	queueCtx, cancel := context.WithTimeout(ctx, 8*time.Second)
	err := waitShareSlot(queueCtx)
	cancel()
	if err != nil {
		if errors.Is(err, context.DeadlineExceeded) {
			return nil, ErrShareBusy
		}
		return nil, err
	}

	req, err := http.NewRequestWithContext(ctx, http.MethodGet, "https://api.bugpk.cn/api/dyjx?url="+url.QueryEscape(shareURL), nil)
	if err != nil {
		return nil, ErrShareUnavailable
	}
	req.Header.Set("X-API-Key", key)
	resp, err := shareClient.Do(req)
	if err != nil {
		return nil, ErrShareUnavailable
	}
	defer resp.Body.Close()
	if resp.StatusCode == http.StatusTooManyRequests {
		return nil, ErrShareBusy
	}
	if resp.StatusCode != http.StatusOK {
		return nil, errShareResponse
	}
	const maxBody = 1 << 20
	body, err := io.ReadAll(io.LimitReader(resp.Body, maxBody+1))
	if err != nil || len(body) > maxBody {
		return nil, errShareResponse
	}
	var reply struct {
		Code int `json:"code"`
		Data struct {
			Type   string   `json:"type"`
			Images []string `json:"images"`
			URL    string   `json:"url"`
		} `json:"data"`
	}
	if common.Unmarshal(body, &reply) != nil || reply.Code != http.StatusOK {
		return nil, errShareResponse
	}
	result := &ShareMediaResult{Type: reply.Data.Type}
	switch result.Type {
	case "image":
		result.URLs = reply.Data.Images
	case "video":
		result.URLs = []string{reply.Data.URL}
	default:
		return nil, errShareResponse
	}
	if len(result.URLs) == 0 || len(result.URLs) > 100 {
		return nil, errShareResponse
	}
	for _, raw := range result.URLs {
		if !validShareOriginal(raw) {
			return nil, errShareResponse
		}
	}
	return result, nil
}

// ResolveBilibiliShare expands one official short URL without a provider key, page body or media request.
func ResolveBilibiliShare(ctx context.Context, raw string) (*ShareMediaResult, error) {
	short, id, part := canonicalBilibiliShare(raw)
	if short == "" || id != "" {
		return nil, ErrInvalidMediaShare
	}
	ctx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodHead, short, nil)
	if err != nil {
		return nil, ErrInvalidMediaShare
	}
	resp, err := shareClient.Do(req)
	if err != nil {
		return nil, ErrShareUnavailable
	}
	defer resp.Body.Close()
	switch resp.StatusCode {
	case http.StatusMovedPermanently, http.StatusFound, http.StatusSeeOther, http.StatusTemporaryRedirect, http.StatusPermanentRedirect:
	default:
		return nil, errShareResponse
	}
	work, videoID, selected := canonicalBilibiliShare(resp.Header.Get("Location"))
	if videoID == "" {
		return nil, errShareResponse
	}
	if part == "" {
		part = selected
	}
	if part != "" {
		work += "?p=" + part
	}
	return &ShareMediaResult{URL: work}, nil
}
