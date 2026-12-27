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
	ErrInvalidDouyinShare = errors.New("invalid Douyin share")
	ErrDouyinUnavailable  = errors.New("Douyin resolver unavailable")
	ErrDouyinBusy         = errors.New("Douyin resolver busy")
	errDouyinResponse     = errors.New("invalid Douyin resolver response")

	douyinShortPath = regexp.MustCompile(`^/[A-Za-z0-9_-]{5,64}/?$`)
	douyinPostPath  = regexp.MustCompile(`^/(?:share/)?(video|note)/([0-9]{10,22})/?$`)
	douyinPostID    = regexp.MustCompile(`^[0-9]{10,22}$`)
	douyinLimit     common.InMemoryRateLimiter
	douyinPending   = make(chan struct{}, 24)
	douyinClient    = &http.Client{
		Timeout: 15 * time.Second,
		// Never forward the provider credential to a redirect target.
		CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
	}
)

// DouyinMediaResult contains only the ordered originals, never the provider envelope or a cover.
type DouyinMediaResult struct {
	Type string   `json:"type"`
	URLs []string `json:"urls"`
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

func validDouyinOriginal(raw string) bool {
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

func waitDouyinSlot(ctx context.Context) error {
	const key = "media:douyin:dyjx"
	const qps = 3
	if !common.RedisEnabled {
		douyinLimit.Init(0)
		return douyinLimit.WaitRequest(ctx, key, qps, 1)
	}
	// A local reservation would consume a slot even if another gateway wins it.
	// Only the shared window decides admission when Redis is configured.
	for ctx.Err() == nil {
		delay, err := limiter.New(ctx, common.RDB).RequestPerSecond(ctx, key, qps)
		if ctx.Err() != nil {
			return ctx.Err()
		}
		if err != nil {
			return ErrDouyinUnavailable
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
func ResolveDouyinShare(ctx context.Context, shareURL string) (*DouyinMediaResult, error) {
	shareURL = canonicalDouyinShare(shareURL)
	if shareURL == "" {
		return nil, ErrInvalidDouyinShare
	}
	key := strings.TrimSpace(os.Getenv("BUGPK_API_KEY"))
	if key == "" {
		return nil, ErrDouyinUnavailable
	}
	select {
	case douyinPending <- struct{}{}:
		defer func() { <-douyinPending }()
	default:
		return nil, ErrDouyinBusy
	}
	queueCtx, cancel := context.WithTimeout(ctx, 8*time.Second)
	err := waitDouyinSlot(queueCtx)
	cancel()
	if err != nil {
		if errors.Is(err, context.DeadlineExceeded) {
			return nil, ErrDouyinBusy
		}
		return nil, err
	}

	req, err := http.NewRequestWithContext(ctx, http.MethodGet, "https://api.bugpk.cn/api/dyjx?url="+url.QueryEscape(shareURL), nil)
	if err != nil {
		return nil, ErrDouyinUnavailable
	}
	req.Header.Set("X-API-Key", key)
	resp, err := douyinClient.Do(req)
	if err != nil {
		return nil, ErrDouyinUnavailable
	}
	defer resp.Body.Close()
	if resp.StatusCode == http.StatusTooManyRequests {
		return nil, ErrDouyinBusy
	}
	if resp.StatusCode != http.StatusOK {
		return nil, errDouyinResponse
	}
	const maxBody = 1 << 20
	body, err := io.ReadAll(io.LimitReader(resp.Body, maxBody+1))
	if err != nil || len(body) > maxBody {
		return nil, errDouyinResponse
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
		return nil, errDouyinResponse
	}
	result := &DouyinMediaResult{Type: reply.Data.Type}
	switch result.Type {
	case "image":
		result.URLs = reply.Data.Images
	case "video":
		result.URLs = []string{reply.Data.URL}
	default:
		return nil, errDouyinResponse
	}
	if len(result.URLs) == 0 || len(result.URLs) > 100 {
		return nil, errDouyinResponse
	}
	for _, raw := range result.URLs {
		if !validDouyinOriginal(raw) {
			return nil, errDouyinResponse
		}
	}
	return result, nil
}
