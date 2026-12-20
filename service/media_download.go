package service

import (
	"errors"
	"fmt"
	"net/http"
	"strings"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"github.com/QuantumNous/new-api/setting/system_setting"
	"github.com/gin-gonic/gin"
)

func MediaDownloadURL(objectKey string) string {
	return strings.TrimRight(system_setting.ServerAddress, "/") + "/api/media/content/" + encodeObjectPath(objectKey)
}

func ServeMediaDownload(ctx *gin.Context, userID int, objectKey string, mimeType string, size int64) error {
	return serveMediaDownload(ctx, operation_setting.GetMediaRelaySettingSnapshot(), userID, objectKey, mimeType, size)
}

// ServeMediaAsset uses the same metered transfer path, but never the public relay bucket.
func ServeMediaAsset(ctx *gin.Context, cfg operation_setting.MediaRelaySetting, asset *model.MediaRelayObject) error {
	if asset.AssetBucket == "" || asset.AssetBucket != cfg.Bucket || asset.UserId != ctx.GetInt("id") || !IsUserMediaRelayObjectKey(cfg.KeyPrefix, asset.UserId, asset.ObjectKey) {
		return model.ErrMediaRelayObjectNotFound
	}
	return serveMediaDownload(ctx, cfg, asset.UserId, asset.ObjectKey, asset.ContentType, asset.SizeBytes)
}

func serveMediaDownload(ctx *gin.Context, cfg operation_setting.MediaRelaySetting, userID int, objectKey, mimeType string, size int64) error {
	clientHeaders := make(map[string]string)
	for _, name := range []string{"Range", "If-Range", "If-None-Match", "If-Modified-Since"} {
		clientHeaders[name] = ctx.GetHeader(name)
	}
	req, err := BuildSignedMediaRelayObjectRequest(ctx.Request.Context(), cfg, ctx.Request.Method, objectKey, clientHeaders)
	if err != nil {
		return err
	}
	req.Header.Set("Accept-Encoding", "identity")
	client := &http.Client{Timeout: 15 * time.Minute, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	resp, err := client.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	switch resp.StatusCode {
	case http.StatusOK, http.StatusPartialContent, http.StatusNotModified, http.StatusRequestedRangeNotSatisfiable:
	default:
		return fmt.Errorf("object storage returned HTTP %d", resp.StatusCode)
	}
	length := resp.ContentLength
	if req.Method != http.MethodHead && (resp.StatusCode == http.StatusOK || resp.StatusCode == http.StatusPartialContent) {
		if length < 0 {
			length = size
		}
		if length <= 0 || (size > 0 && length > size) {
			ctx.AbortWithStatus(http.StatusBadGateway)
			return errors.New("invalid media response size")
		}
	}
	headers := make(http.Header)
	for _, name := range []string{"Content-Length", "Content-Range", "Accept-Ranges", "ETag", "Last-Modified"} {
		if value := resp.Header.Get(name); value != "" {
			headers.Set(name, value)
		}
	}
	if value := resp.Header.Get("Content-Type"); value != "" {
		mimeType = value
	}
	safeType := sanitizeServedArtifactContentType(mimeType)
	headers.Set("Content-Type", safeType)
	if safeType == "application/octet-stream" {
		headers.Set("Content-Disposition", "attachment")
	}
	headers.Set("Content-Security-Policy", "sandbox; default-src 'none'")
	headers.Set("Referrer-Policy", "no-referrer")
	headers.Set("X-Content-Type-Options", "nosniff")
	headers.Set("Cache-Control", "private, no-store")
	err = WriteMeteredMedia(ctx, userID, resp.StatusCode, headers, resp.Body, length)
	if err != nil && !ctx.Writer.Written() {
		if errors.Is(err, model.ErrMediaDailyTrafficExceeded) {
			common.ApiErrorStatus(ctx, http.StatusTooManyRequests, common.NewMessage("Daily media download limit exceeded"), gin.H{"code": "MEDIA_DAILY_DOWNLOAD_EXCEEDED"})
		} else {
			ctx.AbortWithStatus(http.StatusServiceUnavailable)
		}
	}
	return err
}
