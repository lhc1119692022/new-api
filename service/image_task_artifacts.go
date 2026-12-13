package service

import (
	"bytes"
	"encoding/base64"
	"errors"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync/atomic"
	"time"

	"github.com/MoeForge/moego/ojson"
	"github.com/MoeForge/moego/regexp"
	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/logger"
	"github.com/QuantumNous/new-api/model"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	relayconstant "github.com/QuantumNous/new-api/relay/constant"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"github.com/bytedance/gopkg/util/gopool"
	"github.com/gin-gonic/gin"
)

const (
	maxImageArtifactFiles      = 64
	maxLocalImageArtifactBytes = 32 << 20
)

var (
	imageArtifactSafeNamePattern = regexp.MustCompile("^[A-Za-z0-9][A-Za-z0-9._-]{0,199}$")
	lastImageArtifactCleanupUnix atomic.Int64
)

type OpenAIImageArtifact struct {
	Key           string `json:"key"`
	MimeType      string `json:"mime_type,omitempty"`
	URL           string `json:"url,omitempty"`
	LocalFile     string `json:"local_file,omitempty"`
	RevisedPrompt string `json:"revised_prompt,omitempty"`
}

type OpenAIImageTaskResult struct {
	Created int64                 `json:"created"`
	Images  []OpenAIImageArtifact `json:"images"`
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

func maybeCleanupExpiredImageArtifacts(dir string) {
	nowUnix := time.Now().Unix()
	previous := lastImageArtifactCleanupUnix.Load()
	if nowUnix-previous < 3600 {
		return
	}
	if !lastImageArtifactCleanupUnix.CompareAndSwap(previous, nowUnix) {
		return
	}
	ttl := imageArtifactTTL()
	gopool.Go(func() {
		entries, err := os.ReadDir(dir)
		if err != nil {
			return
		}
		cutoff := time.Now().Add(-ttl)
		for _, entry := range entries {
			if entry.IsDir() {
				continue
			}
			info, statErr := entry.Info()
			if statErr != nil || info.ModTime().After(cutoff) {
				continue
			}
			_ = os.Remove(filepath.Join(dir, entry.Name()))
		}
	})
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

func writeLocalImageArtifact(taskID, key string, raw []byte, hintMime string) (string, string, error) {
	dir := ResolveImageArtifactDir()
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return "", "", err
	}
	ext, mimeType := imageExtAndMime(raw, hintMime)
	fileName := fmt.Sprintf("%s_%s%s", sanitizeImageArtifactFileStem(taskID), sanitizeImageArtifactFileStem(key), ext)
	if !validateImageArtifactFilename(fileName) {
		return "", "", errors.New("invalid local image artifact filename")
	}
	fullPath := filepath.Join(dir, fileName)
	tmpPath := fullPath + ".tmp"
	if err := os.WriteFile(tmpPath, raw, 0o600); err != nil {
		return "", "", err
	}
	if err := os.Rename(tmpPath, fullPath); err != nil {
		_ = os.Remove(tmpPath)
		return "", "", err
	}
	maybeCleanupExpiredImageArtifacts(dir)
	return fileName, mimeType, nil
}

// ExtractOpenAIImageArtifacts extracts image payloads from an OpenAI-format
// image response body (object or array data) and persists base64 payloads to
// the local artifact directory so database rows stay compact.
func ExtractOpenAIImageArtifacts(taskID string, responseBody []byte) (*OpenAIImageTaskResult, error) {
	if len(responseBody) == 0 {
		return nil, nil
	}
	created := ojson.GetBytesNoCopy(responseBody, "created").Int()
	if created == 0 {
		created = time.Now().Unix()
	}
	data := ojson.GetBytesNoCopy(responseBody, "data")
	var entries []ojson.Result
	if data.IsObject() {
		entries = []ojson.Result{data}
	} else if data.IsArray() {
		entries = data.Array()
	} else {
		return nil, nil
	}

	images := make([]OpenAIImageArtifact, 0, min(len(entries), maxImageArtifactFiles))
	for _, item := range entries {
		if len(images) >= maxImageArtifactFiles {
			break
		}
		rawURL := strings.TrimSpace(item.Get("url").String())
		rawB64 := strings.TrimSpace(item.Get("b64_json").String())
		if rawURL == "" && rawB64 == "" {
			continue
		}
		key := fmt.Sprintf("image-%d", len(images)+1)
		artifact := OpenAIImageArtifact{
			Key:           key,
			RevisedPrompt: strings.TrimSpace(item.Get("revised_prompt").String()),
		}
		if rawB64 != "" {
			decoded, hintMime, err := decodeBase64ImagePayload(rawB64)
			if err != nil {
				if rawURL == "" {
					continue
				}
				artifact.URL = rawURL
				artifact.MimeType = inferImageMimeFromURL(rawURL)
			} else {
				fileName, mimeType, writeErr := writeLocalImageArtifact(taskID, key, decoded, hintMime)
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
	return &OpenAIImageTaskResult{
		Created: created,
		Images:  images,
	}, nil
}

func RegisterLocalImageArtifacts(userID int, result *OpenAIImageTaskResult) error {
	now := time.Now()
	expiresAt := now.Add(imageArtifactTTL()).Unix()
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
		objects = append(objects, model.MediaRelayObject{FileName: image.LocalFile, ContentType: image.MimeType, SizeBytes: info.Size(), ExpiresAt: expiresAt})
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
	return os.ReadFile(filepath.Join(ResolveImageArtifactDir(), fileName))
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

	taskID := model.GenerateTaskID()
	if reqID := strings.TrimSpace(c.GetString(common.RequestIdKey)); reqID != "" {
		candidate := "img_" + sanitizeImageArtifactFileStem(reqID)
		if len(candidate) <= 191 {
			taskID = candidate
		}
	}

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

	action := constant.TaskActionImageGeneration
	if info.RelayMode == relayconstant.RelayModeImagesEdits {
		action = constant.TaskActionImageEdit
	}
	nowUnix := time.Now().Unix()
	startUnix := nowUnix
	if !info.StartTime.IsZero() {
		startUnix = info.StartTime.Unix()
	}

	task := &model.Task{
		TaskID:     taskID,
		Platform:   constant.TaskPlatformOpenAIImage,
		UserId:     info.UserId,
		Group:      info.UsingGroup,
		ChannelId:  info.ChannelId,
		Action:     action,
		Status:     model.TaskStatusSuccess,
		Progress:   "100%",
		SubmitTime: startUnix,
		StartTime:  startUnix,
		FinishTime: nowUnix,
		Properties: model.Properties{
			OriginModelName:   info.OriginModelName,
			UpstreamModelName: info.UpstreamModelName,
		},
		PrivateData: model.TaskPrivateData{
			Execution: TaskExecutionSnapshotFromContext(c),
			TokenId:   info.TokenId,
			NodeName:  common.NodeName,
		},
	}
	task.SetData(result)
	if insertErr := task.Insert(); insertErr != nil {
		logger.LogWarn(c, common.LogText("failed to persist recovered image task %s: %s", taskID, insertErr.Error()))
		return ""
	}

	common.SetContextKey(c, constant.ContextKeyRecoveredTaskId, taskID)
	logger.LogInfo(c, common.LogText("saved recovered image task %s after client disconnect (%d image(s))", taskID, len(result.Images)))
	ScheduleTaskArtifactPersistence(task)
	return taskID
}
