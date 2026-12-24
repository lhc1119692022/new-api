package service

import (
	"bytes"
	"context"
	"crypto/tls"
	"errors"
	"fmt"
	"image"
	"io"
	"net/http"
	"time"
)

const imageDownloadTimeout = 30 * time.Second

// DownloadOpenAIImage fetches an untrusted result without forwarding request
// headers. Return fixed failure codes only: transport errors can include signed URLs.
func DownloadOpenAIImage(ctx context.Context, location string, limit int) (raw []byte, status int, reason string) {
	return downloadOpenAIImage(ctx, location, limit, nil)
}

// Failed reads and oversized chunked bodies still consume a batch's byte budget.
func downloadOpenAIImage(ctx context.Context, location string, limit int, fetched *int) (raw []byte, status int, reason string) {
	if limit <= 0 || len(location) > 64<<10 {
		return nil, 0, "size_limit"
	}
	ctx, cancel := context.WithTimeout(ctx, imageDownloadTimeout)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, location, nil)
	if err != nil || !validImageDownloadTarget(req) || ValidateSSRFProtectedFetchURL(location) != nil {
		return nil, 0, "fetch_rejected"
	}
	client := *GetSSRFProtectedHTTPClient()
	client.CheckRedirect = func(next *http.Request, via []*http.Request) error {
		if !validImageDownloadTarget(next) || via[0].URL.Scheme == "https" && next.URL.Scheme != "https" {
			return http.ErrUseLastResponse
		}
		next.Header.Del("Referer")
		return checkProtectedFetchRedirect(next, via)
	}
	resp, err := client.Do(req)
	if err != nil {
		var certErr *tls.CertificateVerificationError
		switch {
		case errors.Is(err, context.DeadlineExceeded):
			return nil, 0, "timeout"
		case errors.Is(err, context.Canceled):
			return nil, 0, "canceled"
		case errors.As(err, &certErr):
			return nil, 0, "tls_verification"
		default:
			return nil, 0, "fetch_failed"
		}
	}
	defer resp.Body.Close()
	status = resp.StatusCode
	if status != http.StatusOK {
		return nil, status, "fetch_status"
	}
	limit = min(limit, maxLocalImageArtifactBytes)
	if resp.ContentLength > int64(limit) {
		return nil, status, "size_limit"
	}
	raw, err = io.ReadAll(io.LimitReader(resp.Body, int64(limit)+1))
	if fetched != nil {
		*fetched += len(raw)
	}
	if err != nil {
		return nil, status, "read_failed"
	}
	if len(raw) > limit {
		return nil, status, "size_limit"
	}
	return raw, status, ""
}

func validImageDownloadTarget(req *http.Request) bool {
	u := req.URL
	return (u.Scheme == "https" || u.Scheme == "http") && u.Hostname() != "" && u.User == nil && u.Fragment == ""
}

// VerifyImageRaster bounds the decoded pixel buffer before validating the full
// file. A 200 response may be an HTML error page or a truncated image.
func VerifyImageRaster(raw []byte, maxPixels int) (size, reason string) {
	cfg, kind, err := image.DecodeConfig(bytes.NewReader(raw))
	if err != nil || cfg.Width <= 0 || cfg.Height <= 0 || !ImageFrameMatchesConfig(raw, kind, cfg) {
		return "", "invalid_header"
	}
	if cfg.Width > 8192 || cfg.Height > 8192 || cfg.Width*cfg.Height > maxPixels {
		return "", "pixel_limit"
	}
	if _, _, err := image.Decode(bytes.NewReader(raw)); err != nil {
		return "", "decode_failed"
	}
	return fmt.Sprintf("%dx%d", cfg.Width, cfg.Height), ""
}
