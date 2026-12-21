package service

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"os"
	"strings"
	"time"

	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"github.com/gabriel-vasile/mimetype"
)

var (
	ErrEmptyMediaOriginal = errors.New("task artifact content is empty")
	ErrMediaOriginalLarge = errors.New("task artifact exceeds maximum size limit")
	ErrMediaAssetType     = errors.New("invalid asset type")
)

type stagedMediaOriginal struct {
	file   *os.File
	size   int64
	digest string
}

func (s *stagedMediaOriginal) cleanup() {
	_ = s.file.Close()
	_ = os.Remove(s.file.Name())
}

// stageMediaOriginal 只读取一次原件，按实际长度预占容量。不信任客户端上报的长度或摘要。
func stageMediaOriginal(content io.Reader, maxBytes int64) (*stagedMediaOriginal, error) {
	file, err := os.CreateTemp("", "magirouter-task-artifact-*")
	if err != nil {
		return nil, err
	}
	staged := &stagedMediaOriginal{file: file}
	hasher := sha256.New()
	staged.size, err = io.Copy(io.MultiWriter(file, hasher), io.LimitReader(content, maxBytes+1))
	if err == nil && staged.size == 0 {
		err = ErrEmptyMediaOriginal
	}
	if err == nil && staged.size > maxBytes {
		err = fmt.Errorf("%w (%d bytes)", ErrMediaOriginalLarge, maxBytes)
	}
	if err != nil {
		staged.cleanup()
		return nil, err
	}
	staged.digest = hex.EncodeToString(hasher.Sum(nil))
	return staged, nil
}

func assetContentType(file *os.File, declared string) (string, error) {
	if _, err := file.Seek(0, io.SeekStart); err != nil {
		return "", err
	}
	detected, err := mimetype.DetectReader(file)
	if err != nil {
		return "", err
	}
	// 文本和提示词一律作为纯文本取用，不能按 HTML 或脚本执行。
	if declared == "text/plain" {
		for candidate := detected; candidate != nil; candidate = candidate.Parent() {
			if candidate.Is("text/plain") {
				return declared, nil
			}
		}
		return "", ErrMediaAssetType
	}
	kind, _, _ := strings.Cut(detected.String(), ";")
	mediaType, err := ValidateMediaRelayContentType(kind)
	if err != nil || !(strings.HasPrefix(mediaType, "image/") || strings.HasPrefix(mediaType, "video/") || strings.HasPrefix(mediaType, "audio/")) {
		return "", ErrMediaAssetType
	}
	if declared != "" && declared != "application/octet-stream" {
		prefix, _, _ := strings.Cut(declared, "/")
		if !strings.HasPrefix(mediaType, prefix+"/") {
			return "", ErrMediaAssetType
		}
	}
	return mediaType, nil
}

// SaveMediaAsset 仅接受主动提交的原件，不把临时 URL、模型授权或浏览器上传凭证当作永久引用。
func SaveMediaAsset(ctx context.Context, userID int, title, declared string, content io.Reader, library model.MediaAssetLibrary) (*model.MediaRelayObject, bool, error) {
	cfg, enabled := operation_setting.GetMediaRelaySettingSnapshot().AssetStorage()
	if !enabled {
		return nil, false, ErrTaskArtifactStoreDisabled
	}
	staged, err := stageMediaOriginal(content, int64(cfg.MaxFileSizeMB)*operation_setting.BytesPerMiB)
	if err != nil {
		return nil, false, err
	}
	defer staged.cleanup()
	kind, err := assetContentType(staged.file, declared)
	if err != nil {
		return nil, false, err
	}
	if library.Kind != "" && kind != "text/plain" && (library.Kind == "prompt" || !strings.HasPrefix(kind, "image/")) {
		return nil, false, ErrMediaAssetType
	}
	if err := ctx.Err(); err != nil {
		return nil, false, err
	}
	now := time.Now()
	day, _ := operation_setting.MediaTrafficDayWindow(now)
	key := BuildMediaRelayObjectKey(cfg.KeyPrefix, userID, day, staged.digest, "", kind)
	asset, reused, err := model.ReserveMediaAsset(userID, title, kind, key, staged.digest, staged.size, now, library)
	if err != nil || reused {
		return asset, reused, err
	}
	// PUT 的响应可能在原件写入后丢失；只有确认对象不存在才能释放预占。
	// 未知状态由同一套中断上传核对流程收尾，不向调用方报告成功。
	if _, err := UploadMediaRelayObject(ctx, cfg, key, kind, staged.file, staged.size, staged.digest); err != nil {
		if exists, _, _, headErr := HeadMediaRelayObject(ctx, cfg, key); headErr == nil && !exists {
			_ = model.ReleaseMissingMediaUpload(userID, asset.Id, time.Now())
		}
		return nil, false, err
	}
	ready, _, err := model.CompleteVerifiedMediaUpload(userID, asset.Id, staged.size, time.Now())
	return ready, false, err
}
