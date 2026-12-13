package service

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"strings"
	"time"

	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"github.com/QuantumNous/new-api/setting/system_setting"
	"github.com/QuantumNous/new-api/types"
	"github.com/gin-gonic/gin"
)

const (
	defaultTaskArtifactMaxBytes = 200 << 20
	hardCapTaskArtifactMaxBytes = 512 << 20
)

// StoredArtifactRef describes a persisted artifact object in object storage.
type StoredArtifactRef struct {
	Backend   string
	Bucket    string
	ObjectKey string
	PublicURL string
	MimeType  string
	Size      int64
	ExpiresAt int64
}

// TaskArtifactStore is the persistence boundary for generated artifact bytes.
// types.TaskArtifact is re-exported by relay/channel as channel.TaskArtifact.
type TaskArtifactStore interface {
	Enabled() bool
	Resolve(task *model.Task, artifactKey string) (*StoredArtifactRef, error)
	Persist(ctx context.Context, task *model.Task, artifact types.TaskArtifact, content io.Reader) (*StoredArtifactRef, error)
	Serve(c *gin.Context, task *model.Task, ref *StoredArtifactRef) error
}

var (
	ErrTaskArtifactStoreDisabled = errors.New("task artifact store is disabled")
	// PersistTaskArtifactsFunc is registered by the controller package to
	// asynchronously persist completed task artifacts into object storage.
	PersistTaskArtifactsFunc func(task *model.Task)
)

type disabledArtifactStore struct{}

func (disabledArtifactStore) Enabled() bool {
	return false
}

func (disabledArtifactStore) Resolve(*model.Task, string) (*StoredArtifactRef, error) {
	return nil, nil
}

func (disabledArtifactStore) Persist(context.Context, *model.Task, types.TaskArtifact, io.Reader) (*StoredArtifactRef, error) {
	return nil, ErrTaskArtifactStoreDisabled
}

func (disabledArtifactStore) Serve(*gin.Context, *model.Task, *StoredArtifactRef) error {
	return ErrTaskArtifactStoreDisabled
}

type mediaRelayTaskArtifactStore struct{}

func (s *mediaRelayTaskArtifactStore) Enabled() bool {
	return operation_setting.GetMediaRelaySettingSnapshot().IsReady()
}

func (s *mediaRelayTaskArtifactStore) Resolve(task *model.Task, artifactKey string) (*StoredArtifactRef, error) {
	if !s.Enabled() || task == nil || len(task.PrivateData.StoredArtifacts) == 0 {
		return nil, nil
	}
	stored := task.PrivateData.StoredArtifacts[strings.TrimSpace(artifactKey)]
	if stored == nil || strings.TrimSpace(stored.ObjectKey) == "" {
		return nil, nil
	}
	if stored.ExpiresAt > 0 && time.Now().Unix() >= stored.ExpiresAt {
		return nil, nil
	}
	publicURL := MediaDownloadURL(stored.ObjectKey)
	if stored.PublicURL != publicURL {
		publicURL = ""
	}
	return &StoredArtifactRef{
		Backend:   stored.Backend,
		Bucket:    stored.Bucket,
		ObjectKey: stored.ObjectKey,
		PublicURL: publicURL,
		MimeType:  stored.MimeType,
		Size:      stored.Size,
		ExpiresAt: stored.ExpiresAt,
	}, nil
}

func (s *mediaRelayTaskArtifactStore) Persist(
	ctx context.Context,
	task *model.Task,
	artifact types.TaskArtifact,
	content io.Reader,
) (*StoredArtifactRef, error) {
	cfg := operation_setting.GetMediaRelaySettingSnapshot()
	if !cfg.IsReady() {
		return nil, ErrTaskArtifactStoreDisabled
	}
	if task == nil || task.UserId <= 0 || strings.TrimSpace(task.TaskID) == "" || content == nil {
		return nil, errors.New("invalid task artifact persistence input")
	}

	maxBytes := int64(cfg.MaxFileSizeMB) * operation_setting.BytesPerMiB
	if maxBytes < defaultTaskArtifactMaxBytes {
		maxBytes = defaultTaskArtifactMaxBytes
	}
	if maxBytes > hardCapTaskArtifactMaxBytes {
		maxBytes = hardCapTaskArtifactMaxBytes
	}

	tmpFile, err := os.CreateTemp("", "magirouter-task-artifact-*")
	if err != nil {
		return nil, err
	}
	tmpPath := tmpFile.Name()
	defer func() {
		_ = tmpFile.Close()
		_ = os.Remove(tmpPath)
	}()

	hasher := sha256.New()
	written, err := io.Copy(io.MultiWriter(tmpFile, hasher), io.LimitReader(content, maxBytes+1))
	if err != nil {
		return nil, err
	}
	if written == 0 {
		return nil, errors.New("task artifact content is empty")
	}
	if written > maxBytes {
		return nil, fmt.Errorf("task artifact exceeds maximum size limit (%d bytes)", maxBytes)
	}

	mimeType := strings.TrimSpace(artifact.MimeType)
	if mimeType == "" || mimeType == "application/octet-stream" {
		if _, seekErr := tmpFile.Seek(0, io.SeekStart); seekErr == nil {
			var sniff [512]byte
			n, _ := io.ReadFull(tmpFile, sniff[:])
			if n > 0 {
				detected := http.DetectContentType(sniff[:n])
				if detected != "" && detected != "application/octet-stream" {
					mimeType = detected
				}
			}
		}
	}
	if mimeType == "" {
		mimeType = fallbackTaskArtifactMimeType(artifact.Type)
	}
	mimeType = sanitizeServedArtifactContentType(mimeType)

	now := time.Now()
	dateKey, _ := operation_setting.MediaTrafficDayWindow(now)
	objectKey := BuildTaskArtifactObjectKey(cfg.KeyPrefix, dateKey, task.TaskID, artifact.Key, mimeType)
	object := &model.MediaRelayObject{
		ObjectKey:   objectKey,
		ContentType: mimeType,
		FileName:    artifact.Key,
		PublicURL:   MediaDownloadURL(objectKey),
		ExpiresAt:   now.Add(time.Duration(cfg.RetentionDays) * 24 * time.Hour).Unix(),
	}
	if _, err := model.ReserveUserMediaDailyTraffic(task.UserId, written, now, object); err != nil {
		return nil, err
	}
	sha256Hex := hex.EncodeToString(hasher.Sum(nil))
	if _, err := UploadMediaRelayObject(ctx, cfg, objectKey, mimeType, tmpFile, written, sha256Hex); err != nil {
		_, abortErr := model.AbortUserMediaRelayObject(task.UserId, object.Id, time.Now())
		return nil, errors.Join(err, abortErr)
	}
	if _, _, err := model.CompleteUserMediaRelayObject(task.UserId, object.Id, time.Now()); err != nil {
		current, lookupErr := model.GetUserMediaRelayObject(task.UserId, object.Id)
		if lookupErr != nil {
			return nil, errors.Join(err, lookupErr)
		}
		if current.Status != model.MediaRelayObjectStatusReady {
			deleteErr := DeleteMediaRelayObject(ctx, cfg, objectKey)
			_, abortErr := model.AbortUserMediaRelayObject(task.UserId, object.Id, time.Now())
			return nil, errors.Join(err, deleteErr, abortErr)
		}
	}

	return &StoredArtifactRef{
		Backend:   cfg.Provider,
		Bucket:    cfg.Bucket,
		ObjectKey: objectKey,
		PublicURL: object.PublicURL,
		MimeType:  mimeType,
		Size:      written,
		ExpiresAt: object.ExpiresAt,
	}, nil
}

func (s *mediaRelayTaskArtifactStore) Serve(c *gin.Context, task *model.Task, ref *StoredArtifactRef) error {
	if !s.Enabled() {
		return ErrTaskArtifactStoreDisabled
	}
	if c == nil || task == nil || task.UserId <= 0 || ref == nil || strings.TrimSpace(ref.ObjectKey) == "" {
		return errors.New("invalid stored artifact reference")
	}
	return ServeMediaDownload(c, task.UserId, ref.ObjectKey, ref.MimeType, ref.Size)
}

func sanitizeServedArtifactContentType(raw string) string {
	mediaType, _, _ := strings.Cut(strings.ToLower(strings.TrimSpace(raw)), ";")
	switch mediaType {
	case "", "text/html", "application/xhtml+xml", "image/svg+xml",
		"text/xml", "application/xml", "text/javascript", "application/javascript",
		"application/ecmascript", "text/ecmascript":
		return "application/octet-stream"
	default:
		return mediaType
	}
}

// ReadStoredTaskArtifactBytes downloads raw bytes of a persisted task artifact from object storage.
func ReadStoredTaskArtifactBytes(ctx context.Context, ref *StoredArtifactRef, maxBytes int64) ([]byte, string, error) {
	cfg := operation_setting.GetMediaRelaySettingSnapshot()
	if !cfg.IsReady() {
		return nil, "", ErrTaskArtifactStoreDisabled
	}
	if ref == nil || strings.TrimSpace(ref.ObjectKey) == "" {
		return nil, "", errors.New("invalid stored artifact reference")
	}
	if maxBytes <= 0 {
		maxBytes = defaultTaskArtifactMaxBytes
	}
	req, err := BuildSignedMediaRelayObjectRequest(ctx, cfg, http.MethodGet, ref.ObjectKey, nil)
	if err != nil {
		return nil, "", err
	}
	client := &http.Client{Timeout: 60 * time.Second}
	resp, err := client.Do(req)
	if err != nil {
		return nil, "", err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, "", fmt.Errorf("object storage GET returned HTTP %d", resp.StatusCode)
	}
	data, err := io.ReadAll(io.LimitReader(resp.Body, maxBytes+1))
	if err != nil {
		return nil, "", err
	}
	if int64(len(data)) > maxBytes {
		return nil, "", fmt.Errorf("stored artifact exceeds %d bytes", maxBytes)
	}
	contentType := strings.TrimSpace(resp.Header.Get("Content-Type"))
	if contentType == "" {
		contentType = ref.MimeType
	}
	return data, contentType, nil
}

// ScheduleTaskArtifactPersistence triggers background artifact upload to object
// storage when the task succeeded and media relay object storage is configured.
func ScheduleTaskArtifactPersistence(task *model.Task) {
	if task == nil || task.Status != model.TaskStatusSuccess || !task.ResultRetrievable() {
		return
	}
	if !GetTaskArtifactStore().Enabled() || PersistTaskArtifactsFunc == nil {
		return
	}
	PersistTaskArtifactsFunc(task)
}

func fallbackTaskArtifactMimeType(artifactType string) string {
	switch strings.ToLower(strings.TrimSpace(artifactType)) {
	case "video":
		return "video/mp4"
	case "image":
		return "image/png"
	case "audio":
		return "audio/mpeg"
	default:
		return "application/octet-stream"
	}
}

var taskArtifactStore TaskArtifactStore = &mediaRelayTaskArtifactStore{}

func init() {
	_ = system_setting.LoadTaskArtifactStoreConfig()
}

// GetTaskArtifactStore returns the process-wide artifact storage backend backed
// by the configured media relay object storage bucket (e.g. Aliyun HK OSS).
func GetTaskArtifactStore() TaskArtifactStore {
	return taskArtifactStore
}
