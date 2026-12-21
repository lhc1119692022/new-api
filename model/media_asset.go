package model

import (
	"errors"
	"time"

	"github.com/QuantumNous/new-api/setting/operation_setting"
	"gorm.io/gorm"
)

var ErrMediaAssetPending = errors.New("asset upload in progress")

// MediaAssetLibrary 仅描述用户主动收藏的资料类型，不包含原件内容或访问地址。
type MediaAssetLibrary struct {
	Kind     string
	Category string
}

// ReserveMediaAsset 在同一账号内复用已保存的原件，而不是即将过期的中转文件。
// 摘要和长度由服务端读取上传内容后计算。预占、查重和写入必须持有同一用户锁。
func ReserveMediaAsset(userID int, fileName, contentType, objectKey, digest string, size int64, now time.Time, library MediaAssetLibrary) (*MediaRelayObject, bool, error) {
	cfg, enabled := operation_setting.GetMediaRelaySettingSnapshot().AssetStorage()
	if !enabled || userID <= 0 || size <= 0 || len(digest) != 64 || objectKey == "" || fileName == "" {
		return nil, false, ErrMediaRelayObjectNotFound
	}
	var asset MediaRelayObject
	reused := false
	err := DB.Transaction(func(tx *gorm.DB) error {
		usage, err := lockMediaStorageTx(tx, userID, now)
		if err != nil {
			return err
		}
		match, err := checkAssetSpaceTx(tx, cfg, userID, digest, size, usage)
		if err != nil {
			return err
		}
		if match != nil {
			asset, reused = *match, true
			return nil
		}
		// 私有桶不生成公开链接。SignedUntil 仅用于进程中断后的预占核对，不是原件有效期。
		asset = MediaRelayObject{
			AssetBucket: cfg.Bucket, ObjectKey: objectKey, SHA256: digest,
			FileName: fileName, ContentType: contentType, SignedUntil: now.Add(10 * time.Minute).Unix(),
			LibraryKind: library.Kind, LibraryCategory: library.Category,
		}
		return createPendingMediaTx(tx, userID, size, now, &asset)
	})
	if err != nil {
		return nil, false, err
	}
	return &asset, reused, nil
}

// 上传和从回收站恢复必须在同一用户锁内查重；未完成的复制也占用目标容量。
func checkAssetSpaceTx(tx *gorm.DB, cfg operation_setting.MediaRelaySetting, userID int, digest string, size int64, usage mediaStorageUsage) (*MediaRelayObject, error) {
	var asset MediaRelayObject
	err := tx.Where("user_id = ? AND asset_bucket = ? AND sha256 = ? AND size_bytes = ? AND status IN ?",
		userID, cfg.Bucket, digest, size, []string{MediaRelayObjectStatusPending, MediaRelayObjectStatusReady}).
		Where("expires_at = 0").First(&asset).Error
	if err == nil {
		if asset.Status != MediaRelayObjectStatusReady {
			return nil, ErrMediaAssetPending
		}
		var moving int64
		if err := tx.Model(&MediaRelayObject{}).Where("move_source_id = ? AND status = ?", asset.Id, MediaRelayObjectStatusPending).Count(&moving).Error; err != nil {
			return nil, err
		}
		if moving != 0 {
			return nil, ErrMediaAssetPending
		}
		return &asset, nil
	}
	if !errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, err
	}
	if size > int64(cfg.AssetStorageLimitMB)*operation_setting.BytesPerMiB-usage.AssetBytes {
		return nil, ErrMediaStorageExceeded
	}
	return nil, nil
}

func readyMediaAssets(userID int, bucket string) *gorm.DB {
	return DB.Model(&MediaRelayObject{}).
		Where("user_id = ? AND asset_bucket = ? AND asset_bucket <> '' AND status = ? AND expires_at = 0",
			userID, bucket, MediaRelayObjectStatusReady)
}

// ListMediaAssets 使用递减的对象编号翻页，新增收藏不会导致漏读已有条目。
func ListMediaAssets(userID int, bucket string, beforeID, limit int) ([]MediaRelayObject, error) {
	return listMediaPage(readyMediaAssets(userID, bucket), beforeID, limit)
}

func listMediaPage(query *gorm.DB, beforeID, limit int) ([]MediaRelayObject, error) {
	if beforeID > 0 {
		query = query.Where("id < ?", beforeID)
	}
	var items []MediaRelayObject
	err := query.Order("id DESC").Limit(limit).Find(&items).Error
	return items, err
}

// GetMediaAsset 按登录账号读取永久资产，不接受客户端指定的对象键或存储桶。
func GetMediaAsset(userID int, bucket string, id int) (*MediaRelayObject, error) {
	var item MediaRelayObject
	err := readyMediaAssets(userID, bucket).Where("id = ?", id).First(&item).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, ErrMediaRelayObjectNotFound
	}
	return &item, err
}

func readyMediaTrash(userID int, bucket string, now time.Time) *gorm.DB {
	return DB.Model(&MediaRelayObject{}).
		Where("user_id = ? AND trash_bucket = ? AND trash_bucket <> '' AND status = ? AND expires_at > ?",
			userID, bucket, MediaRelayObjectStatusReady, now.Unix())
}

// ListMediaTrash 的可恢复期限按转存时间计算，不复用最初生成链接的过期时间。
func ListMediaTrash(userID int, bucket string, beforeID, limit int, now time.Time) ([]MediaRelayObject, error) {
	return listMediaPage(readyMediaTrash(userID, bucket, now), beforeID, limit)
}

func GetTrashedMediaAsset(userID int, bucket string, id int, now time.Time) (*MediaRelayObject, error) {
	var item MediaRelayObject
	err := readyMediaTrash(userID, bucket, now).Where("id = ?", id).First(&item).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, ErrMediaRelayObjectNotFound
	}
	return &item, err
}
