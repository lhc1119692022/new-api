package service

import (
	"bytes"
	"encoding/base64"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"github.com/MoeForge/moego/ojson"
	"github.com/MoeForge/moego/regexp"
	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/logger"
	"github.com/QuantumNous/new-api/model"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"github.com/gin-gonic/gin"
)

const (
	maxImageArtifactFiles      = 64
	maxLocalImageArtifactBytes = 32 << 20
)

var imageArtifactSafeNamePattern = regexp.MustCompile("^[A-Za-z0-9][A-Za-z0-9._-]{0,199}$")

type OpenAIImageArtifact struct {
	Key           string `json:"key"`
	MimeType      string `json:"mime_type,omitempty"`
	URL           string `json:"url,omitempty"`
	LocalFile     string `json:"local_file,omitempty"`
	RevisedPrompt string `json:"revised_prompt,omitempty"`
}

type OpenAIImageTaskResult struct {
	Created  int64                 `json:"created"`
	Images   []OpenAIImageArtifact `json:"images"`
	Delivery *ImageDeliveryReceipt `json:"image_delivery,omitempty"`
}

// ResolveImageArtifactDir picks the persistent directory for decoded base64
// image artifacts. Production containers persist /data; tests and local runs
// can override with IMAGE_ARTIFACT_DIR or fall back to os.TempDir().
func ResolveImageArtifactDir() string {
	if configured := strings.TrimSpace(os.Getenv("IMAGE_ARTIFACT_DIR")); configured != "" {
		return configured
	}
	if stat, err := os.Stat("/data"); err == nil && stat.IsDir() {
		return filepath.Join("/data", "image-artifacts")
	}
	return filepath.Join(os.TempDir(), "new-api-image-artifacts")
}

func imageArtifactTTL() time.Duration {
	return time.Duration(operation_setting.ImageArtifactRetentionHours()) * time.Hour
}

// Local reads, capacity accounting and the disk sweep must agree even when
// the sync policy changes or a file's modification time is refreshed.
func imageArtifactExpiry(info os.FileInfo, legacyTTL time.Duration) time.Time {
	if suffix, ok := strings.CutPrefix(info.Name(), "sync."); ok {
		if stamp, _, found := strings.Cut(suffix, "."); found {
			if deadline, err := strconv.ParseInt(stamp, 10, 64); err == nil && deadline > 0 {
				return time.Unix(deadline, 0)
			}
		}
	}
	return info.ModTime().Add(legacyTTL)
}

func cleanupExpiredImageArtifacts(dir string, now time.Time) {
	files, err := os.Open(dir)
	if err != nil {
		if !errors.Is(err, os.ErrNotExist) {
			common.SysError(common.LogText("failed to open local image artifact directory: %v", err))
		}
		return
	}
	defer files.Close()
	ttl := imageArtifactTTL()
	for {
		entries, err := files.ReadDir(256)
		for _, entry := range entries {
			if !entry.Type().IsRegular() || !validateImageArtifactFilename(entry.Name()) {
				continue
			}
			info, statErr := entry.Info()
			if statErr != nil || now.Before(imageArtifactExpiry(info, ttl)) {
				continue
			}
			if err := os.Remove(filepath.Join(dir, entry.Name())); err != nil && !errors.Is(err, os.ErrNotExist) {
				common.SysError(common.LogText("failed to remove expired local image artifact: %v", err))
			}
		}
		if err != nil {
			if !errors.Is(err, io.EOF) {
				common.SysError(common.LogText("failed to scan local image artifacts: %v", err))
			}
			return
		}
	}
}

func sanitizeImageArtifactFileStem(value string) string {
	var builder strings.Builder
	for _, char := range value {
		if (char >= 'a' && char <= 'z') ||
			(char >= 'A' && char <= 'Z') ||
			(char >= '0' && char <= '9') ||
			char == '-' || char == '_' {
			builder.WriteRune(char)
		}
	}
	stem := builder.String()
	if len(stem) > 96 {
		stem = stem[:96]
	}
	if stem == "" {
		return "img"
	}
	return stem
}

func validateImageArtifactFilename(name string) bool {
	return name != "" &&
		filepath.Base(name) == name &&
		!strings.Contains(name, "..") &&
		imageArtifactSafeNamePattern.MatchString(name)
}

func normalizeSafeRasterImageMime(raw string) (string, bool) {
	mediaType, _, _ := strings.Cut(strings.ToLower(strings.TrimSpace(raw)), ";")
	switch mediaType {
	case "image/png":
		return "image/png", true
	case "image/jpeg", "image/jpg":
		return "image/jpeg", true
	case "image/webp":
		return "image/webp", true
	case "image/gif":
		return "image/gif", true
	default:
		return "", false
	}
}

func imageExtAndMime(raw []byte, hintMime string) (string, string) {
	mimeType, ok := normalizeSafeRasterImageMime(hintMime)
	if !ok && len(raw) > 0 {
		if detected, safe := normalizeSafeRasterImageMime(http.DetectContentType(raw)); safe {
			mimeType = detected
			ok = true
		}
	}
	if !ok {
		mimeType = "image/png"
	}
	switch mimeType {
	case "image/jpeg":
		return ".jpg", "image/jpeg"
	case "image/webp":
		return ".webp", "image/webp"
	case "image/gif":
		return ".gif", "image/gif"
	default:
		return ".png", "image/png"
	}
}

func decodeBase64ImagePayload(encoded string) ([]byte, string, error) {
	trimmed := strings.TrimSpace(encoded)
	if trimmed == "" {
		return nil, "", errors.New("empty base64 image payload")
	}
	hintMime := ""
	if afterData, ok := strings.CutPrefix(trimmed, "data:"); ok {
		meta, body, hasComma := strings.Cut(afterData, ",")
		if !hasComma {
			return nil, "", errors.New("malformed data url")
		}
		if mediaType, safe := normalizeSafeRasterImageMime(meta); safe {
			hintMime = mediaType
		}
		trimmed = body
	}
	decoded, err := base64.StdEncoding.DecodeString(trimmed)
	if err != nil {
		decoded, err = base64.RawStdEncoding.DecodeString(trimmed)
		if err != nil {
			return nil, "", err
		}
	}
	if len(decoded) == 0 || len(decoded) > maxLocalImageArtifactBytes {
		return nil, "", errors.New("image payload size out of bounds")
	}
	return decoded, hintMime, nil
}

func inferImageMimeFromURL(rawURL string) string {
	lower := strings.ToLower(rawURL)
	pathOnly, _, _ := strings.Cut(lower, "?")
	switch {
	case strings.HasSuffix(pathOnly, ".jpg"), strings.HasSuffix(pathOnly, ".jpeg"):
		return "image/jpeg"
	case strings.HasSuffix(pathOnly, ".webp"):
		return "image/webp"
	case strings.HasSuffix(pathOnly, ".gif"):
		return "image/gif"
	default:
		return "image/png"
	}
}

func writeLocalImageArtifact(taskID, key string, raw []byte, hintMime string, expiresAt int64) (string, string, error) {
	dir := ResolveImageArtifactDir()
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return "", "", err
	}
	ext, mimeType := imageExtAndMime(raw, hintMime)
	fileName := fmt.Sprintf("%s_%s%s", sanitizeImageArtifactFileStem(taskID), sanitizeImageArtifactFileStem(key), ext)
	if expiresAt > 0 {
		// Persist the original deadline across restarts and policy changes.
		// Legacy task stems cannot contain dots. Backup excludes this prefix.
		fileName = fmt.Sprintf("sync.%d.%s", expiresAt, fileName)
	}
	if !validateImageArtifactFilename(fileName) {
		return "", "", errors.New("invalid local image artifact filename")
	}
	fullPath := filepath.Join(dir, fileName)
	tmpPath := fullPath + ".tmp"
	if err := os.WriteFile(tmpPath, raw, 0o600); err != nil {
		_ = os.Remove(tmpPath)
		return "", "", err
	}
	if err := os.Rename(tmpPath, fullPath); err != nil {
		_ = os.Remove(tmpPath)
		return "", "", err
	}
	return fileName, mimeType, nil
}

// ExtractOpenAIImageArtifacts extracts image payloads from an OpenAI-format
// image response body (object or array data) and persists base64 payloads to
// the local artifact directory so database rows stay compact.
func ExtractOpenAIImageArtifacts(taskID string, responseBody []byte) (*OpenAIImageTaskResult, error) {
	data := ojson.GetBytesNoCopy(responseBody, "data")
	if !data.IsObject() && !data.IsArray() {
		return nil, nil
	}
	return extractImageArtifacts(taskID, ojson.GetBytesNoCopy(responseBody, "created").Int(), data.Array(), 0, false)
}

func extractImageArtifacts(taskID string, created int64, entries []ojson.Result, expiresAt int64, partial bool) (*OpenAIImageTaskResult, error) {
	localOnly := expiresAt > 0
	if created == 0 {
		created = time.Now().Unix()
	}

	images := make([]OpenAIImageArtifact, 0, min(len(entries), maxImageArtifactFiles))
	complete := false
	remaining := maxLocalImageArtifactBytes
	defer func() {
		if !complete {
			for _, img := range images {
				RemoveLocalImageArtifact(img.LocalFile)
			}
		}
	}()
	for _, item := range entries {
		if len(images) >= maxImageArtifactFiles {
			if localOnly {
				return nil, nil
			}
			break
		}
		rawURL := strings.TrimSpace(item.Get("url").String())
		rawB64 := strings.TrimSpace(item.Get("b64_json").String())
		if localOnly {
			// A successful request only needs a private copy of the raster,
			// never a signed source URL or the provider's revised prompt.
			rawURL = ""
		}
		if rawURL == "" && rawB64 == "" {
			continue
		}
		key := fmt.Sprintf("image-%d", len(images)+1)
		artifact := OpenAIImageArtifact{Key: key}
		if !localOnly {
			artifact.RevisedPrompt = strings.TrimSpace(item.Get("revised_prompt").String())
		}
		if rawB64 != "" {
			if localOnly && len(rawB64) > base64.StdEncoding.EncodedLen(remaining)+1024 {
				if partial {
					continue
				}
				return nil, nil
			}
			decoded, hintMime, err := decodeBase64ImagePayload(rawB64)
			if err != nil {
				if localOnly && !partial {
					return nil, nil
				}
				if rawURL == "" {
					continue
				}
				artifact.URL = rawURL
				artifact.MimeType = inferImageMimeFromURL(rawURL)
			} else {
				if localOnly {
					var safe bool
					hintMime, safe = normalizeSafeRasterImageMime(http.DetectContentType(decoded))
					if !safe || len(decoded) > remaining {
						if partial {
							continue
						}
						return nil, nil
					}
					if partial {
						if _, reason := VerifyImageRaster(decoded, 16<<20); reason != "" {
							continue
						}
					}
					remaining -= len(decoded)
				}
				fileName, mimeType, writeErr := writeLocalImageArtifact(taskID, key, decoded, hintMime, expiresAt)
				if writeErr != nil {
					if rawURL == "" {
						return nil, writeErr
					}
					artifact.URL = rawURL
					artifact.MimeType = inferImageMimeFromURL(rawURL)
				} else {
					artifact.LocalFile = fileName
					artifact.MimeType = mimeType
				}
			}
		} else {
			artifact.URL = rawURL
			artifact.MimeType = inferImageMimeFromURL(rawURL)
		}
		images = append(images, artifact)
	}
	if len(images) == 0 {
		return nil, nil
	}
	complete = true
	return &OpenAIImageTaskResult{
		Created: created,
		Images:  images,
	}, nil
}

func RegisterLocalImageArtifacts(userID int, result *OpenAIImageTaskResult) error {
	now := time.Now()
	ttl := imageArtifactTTL()
	var objects []model.MediaRelayObject
	for _, image := range result.Images {
		if image.LocalFile == "" {
			continue
		}
		if !validateImageArtifactFilename(image.LocalFile) {
			return os.ErrNotExist
		}
		info, err := os.Stat(filepath.Join(ResolveImageArtifactDir(), image.LocalFile))
		if err != nil {
			return err
		}
		objects = append(objects, model.MediaRelayObject{FileName: image.LocalFile, ContentType: image.MimeType, SizeBytes: info.Size(), ExpiresAt: imageArtifactExpiry(info, ttl).Unix()})
	}
	if err := model.RegisterLocalMediaStorage(userID, objects, now); err != nil {
		kept := result.Images[:0]
		for _, image := range result.Images {
			if image.LocalFile == "" {
				kept = append(kept, image)
			} else {
				RemoveLocalImageArtifact(image.LocalFile)
			}
		}
		result.Images = kept
		if len(kept) == 0 {
			return err
		}
	}
	return nil
}

// ParseOpenAIImageTaskResult decodes a stored OpenAIImageTaskResult from a Task row.
func ParseOpenAIImageTaskResult(task *model.Task) (*OpenAIImageTaskResult, error) {
	if task == nil || len(task.Data) == 0 {
		return nil, nil
	}
	var result OpenAIImageTaskResult
	if err := common.Unmarshal(task.Data, &result); err != nil {
		return nil, err
	}
	return &result, nil
}

// ReadLocalImageArtifact loads a persisted local image artifact by safe filename.
func ReadLocalImageArtifact(fileName string) ([]byte, error) {
	if !validateImageArtifactFilename(fileName) {
		return nil, os.ErrNotExist
	}
	file, err := os.Open(filepath.Join(ResolveImageArtifactDir(), fileName))
	if err != nil {
		return nil, err
	}
	defer file.Close()
	stat, err := file.Stat()
	if err != nil {
		return nil, err
	}
	if !time.Now().Before(imageArtifactExpiry(stat, imageArtifactTTL())) {
		return nil, os.ErrNotExist
	}
	return io.ReadAll(file)
}

// RemoveLocalImageArtifact removes a persisted local image artifact by safe filename.
func RemoveLocalImageArtifact(fileName string) {
	if !validateImageArtifactFilename(fileName) {
		return
	}
	_ = os.Remove(filepath.Join(ResolveImageArtifactDir(), fileName))
}

// ServeLocalImageArtifact writes a persisted local image artifact to the HTTP response.
func ServeLocalImageArtifact(c *gin.Context, userID int, fileName, mimeType string) error {
	raw, err := ReadLocalImageArtifact(fileName)
	if err != nil {
		return err
	}
	safeMime, ok := normalizeSafeRasterImageMime(mimeType)
	if !ok {
		_, safeMime = imageExtAndMime(raw, "")
	}
	headers := make(http.Header)
	headers.Set("Cache-Control", "private, no-store")
	headers.Set("Content-Security-Policy", "sandbox; default-src 'none'")
	headers.Set("Referrer-Policy", "no-referrer")
	headers.Set("X-Content-Type-Options", "nosniff")
	headers.Set("Content-Type", safeMime)
	headers.Set("Content-Length", strconv.Itoa(len(raw)))
	return WriteMeteredMedia(c, userID, http.StatusOK, headers, bytes.NewReader(raw), int64(len(raw)))
}

func retainSyncImage(c *gin.Context, req *dto.ImageRequest, info *relaycommon.RelayInfo) bool {
	return info.UserId > 0 && info.TokenId > 0 && model.DB != nil &&
		common.GetEnvOrDefaultBool("SYNC_IMAGE_RETENTION_ENABLED", false) && imageStorageAllowed(c, req)
}

// A caller declining storage opts out of both routine and disconnect copies.
func imageStorageAllowed(c *gin.Context, req *dto.ImageRequest) bool {
	if raw, present := req.Extra["store"]; present && !bytes.Equal(bytes.TrimSpace(raw), []byte("true")) {
		return false
	}
	if c.Request != nil && c.Request.MultipartForm != nil {
		for _, value := range c.Request.MultipartForm.Value["store"] {
			if !strings.EqualFold(strings.TrimSpace(value), "true") {
				return false
			}
		}
	}
	return true
}

// retainDeliveredImage uses the existing task and storage allowance. Never
// publish these short-lived copies to the object store or create another order.
func (task *imageRequestTask) retainDeliveredImage(created int64, entries []ojson.Result, abnormal bool) (int64, string) {
	// Provider creation timestamps can predate delivery by the whole queue time.
	expires := time.Now().Add(operation_setting.SyncImageRetention(abnormal)).Unix()
	result, err := extractImageArtifacts(task.row.TaskID, created, entries, expires, abnormal)
	if err != nil {
		return 0, "file_failed"
	}
	if result == nil {
		return 0, "unavailable"
	}
	userID := task.row.UserId
	if err := RegisterLocalImageArtifacts(userID, result); err != nil {
		for _, img := range result.Images {
			RemoveLocalImageArtifact(img.LocalFile)
		}
		return 0, "storage_failed"
	}
	result.Delivery = task.delivery.ImageDeliveryReceipt
	if !task.update(true, func(row *model.Task) {
		row.SetData(result)
		row.PrivateData.ImageResultExpiresAt = expires
	}) {
		task.releaseImageFiles(result)
		return 0, "task_failed"
	}
	return expires, "local"
}

func (task *imageRequestTask) releaseImageFiles(result *OpenAIImageTaskResult) {
	for _, img := range result.Images {
		if img.LocalFile == "" {
			continue
		}
		RemoveLocalImageArtifact(img.LocalFile)
		if err := model.ReleaseLocalMediaStorage(task.row.UserId, img.LocalFile, time.Now()); err != nil {
			common.SysError(common.LogText("failed to release image storage for task %s", task.row.TaskID))
		}
	}
}

// SaveRecoveredImageTask persists a completed synchronous image response when
// the client disconnected before receiving it, allowing later retrieval from
// usage logs or /v1/images/tasks/:task_id without refunding completed upstream work.
func SaveRecoveredImageTask(c *gin.Context, info *relaycommon.RelayInfo, responseBody []byte) string {
	if c == nil || info == nil || len(responseBody) == 0 || model.DB == nil {
		return ""
	}
	if existing := common.GetContextKeyString(c, constant.ContextKeyRecoveredTaskId); existing != "" {
		return existing
	}
	if asyncID := common.GetContextKeyString(c, constant.ContextKeyAsyncImageTaskId); asyncID != "" {
		return asyncID
	}

	if req, ok := info.Request.(*dto.ImageRequest); ok && req != nil && !imageStorageAllowed(c, req) {
		return ""
	}
	task := currentImageRequestTask(c)
	tracked := task != nil
	if !tracked {
		task = newImageRequestTask(c, info)
	}
	taskID := task.row.TaskID

	result, err := ExtractOpenAIImageArtifacts(taskID, responseBody)
	if err != nil {
		logger.LogWarn(c, common.LogText("failed to extract recovered image artifacts: %s", err.Error()))
		return ""
	}
	if result == nil || len(result.Images) == 0 {
		return ""
	}
	if err := RegisterLocalImageArtifacts(info.UserId, result); err != nil {
		logger.LogWarn(c, common.LogText("failed to extract recovered image artifacts: %s", err.Error()))
		return ""
	}

	result.Delivery = PartialImageDelivery(info)
	if !task.update(true, func(row *model.Task) {
		row.SetData(result)
		if !tracked {
			row.Status = model.TaskStatusSuccess
			row.Progress = "100%"
			row.FinishTime = time.Now().Unix()
		}
	}) {
		task.releaseImageFiles(result)
		return ""
	}

	common.SetContextKey(c, constant.ContextKeyRecoveredTaskId, taskID)
	logger.LogInfo(c, common.LogText("saved recovered image task %s after client disconnect (%d image(s))", taskID, len(result.Images)))
	if !tracked {
		ScheduleTaskArtifactPersistence(task.row)
	}
	return taskID
}
