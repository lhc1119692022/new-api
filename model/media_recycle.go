package model

import (
	"errors"
	"time"

	"github.com/QuantumNous/new-api/setting/operation_setting"
	"gorm.io/gorm"
)

var ErrMediaTrashFull = errors.New("temporary storage is full")

// ReserveAssetMove 保留来源并预占目标。桶内复制不算用户上传或下载，不能扣上传笔数。
// MoveSourceID 绑定唯一在途操作；成功后保留到旧副本清理完成，进程重启仍能继续。
func ReserveAssetMove(source *MediaRelayObject, destinationKey string, relay, assets operation_setting.MediaRelaySetting, now time.Time) (*MediaRelayObject, bool, error) {
	if source == nil || source.UserId <= 0 || source.Id <= 0 || source.SizeBytes <= 0 || destinationKey == "" ||
		assets.Bucket == "" || relay.Bucket == "" || assets.Bucket == relay.Bucket {
		return nil, false, ErrMediaRelayObjectNotFound
	}
	var destination MediaRelayObject
	var reused bool
	err := DB.Transaction(func(tx *gorm.DB) error {
		usage, err := lockMediaStorageTx(tx, source.UserId, now)
		if err != nil {
			return err
		}
		var current MediaRelayObject
		err = tx.Where("id = ? AND user_id = ? AND status = ? AND object_key = ?", source.Id, source.UserId, MediaRelayObjectStatusReady, source.ObjectKey).
			First(&current).Error
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return ErrMediaRelayObjectNotFound
		}
		if err != nil {
			return err
		}
		var running int64
		if err := tx.Model(&MediaRelayObject{}).Where("move_source_id = ? AND status = ?", current.Id, MediaRelayObjectStatusPending).Count(&running).Error; err != nil {
			return err
		}
		if running != 0 {
			return ErrMediaAssetPending
		}
		day, _ := operation_setting.MediaTrafficDayWindow(now)
		destination = MediaRelayObject{
			UserId: current.UserId, ObjectKey: destinationKey, MoveSourceID: current.Id,
			SHA256: current.SHA256, SizeBytes: current.SizeBytes, ContentType: current.ContentType, FileName: current.FileName,
			LibraryKind: current.LibraryKind, LibraryCategory: current.LibraryCategory,
			Status: MediaRelayObjectStatusPending, TrafficDate: day, CreatedAt: now.Unix(), SignedUntil: now.Add(10 * time.Minute).Unix(),
		}
		switch {
		case current.AssetBucket == assets.Bucket && current.ExpiresAt == 0:
			if current.SizeBytes > int64(relay.StorageLimitMB)*operation_setting.BytesPerMiB-usage.RelayBytes {
				return ErrMediaTrashFull
			}
			destination.TrashBucket = relay.Bucket
			destination.ExpiresAt = now.Add(time.Duration(relay.RetentionDays) * 24 * time.Hour).Unix()
		case current.TrashBucket == relay.Bucket && current.ExpiresAt > now.Unix():
			match, err := checkAssetSpaceTx(tx, assets, current.UserId, current.SHA256, current.SizeBytes, usage)
			if err != nil {
				return err
			}
			if match != nil {
				// 用户已重新收藏同一原件，仅收起旧回收项，临时副本交给原有生命周期清理。
				reused, destination = true, *match
				return tx.Model(&current).Update("expires_at", now.Unix()).Error
			}
			destination.AssetBucket = assets.Bucket
		default:
			return ErrMediaRelayObjectNotFound
		}
		return tx.Create(&destination).Error
	})
	return &destination, reused, err
}

// FinishAssetMove 同一事务内切换两种占用。确认复制前，源记录始终可用。
func FinishAssetMove(destination *MediaRelayObject, now time.Time) error {
	if destination.MoveSourceID <= 0 || destination.Id <= 0 {
		return ErrMediaRelayObjectNotFound
	}
	return DB.Transaction(func(tx *gorm.DB) error {
		if _, err := lockMediaStorageTx(tx, destination.UserId, now); err != nil {
			return err
		}
		updated := tx.Model(&MediaRelayObject{}).
			Where("id = ? AND user_id = ? AND move_source_id = ? AND status = ? AND (expires_at = 0 OR expires_at > ?)",
				destination.Id, destination.UserId, destination.MoveSourceID, MediaRelayObjectStatusPending, now.Unix()).
			Updates(map[string]any{"status": MediaRelayObjectStatusReady, "signed_until": now.Add(time.Minute).Unix()})
		if updated.Error != nil {
			return updated.Error
		}
		if updated.RowsAffected != 1 {
			return ErrMediaRelayObjectNotFound
		}
		old := tx.Model(&MediaRelayObject{}).Where("id = ? AND user_id = ? AND status = ? AND (expires_at = 0 OR expires_at > ?)",
			destination.MoveSourceID, destination.UserId, MediaRelayObjectStatusReady, destination.CreatedAt).
			Update("expires_at", now.Unix())
		if old.Error != nil {
			return old.Error
		}
		if old.RowsAffected != 1 {
			return ErrMediaRelayObjectNotFound
		}
		return nil
	})
}

// ReleaseAssetMove 只释放确定未复制成功的目标，不冲减已有直传记录。
func ReleaseAssetMove(destination *MediaRelayObject) error {
	return DB.Model(&MediaRelayObject{}).
		Where("id = ? AND user_id = ? AND move_source_id > 0 AND status = ?", destination.Id, destination.UserId, MediaRelayObjectStatusPending).
		Updates(map[string]any{"status": MediaRelayObjectStatusAborted, "move_source_id": 0}).Error
}

func ClearAssetMoveSource(destination *MediaRelayObject) error {
	return DB.Model(&MediaRelayObject{}).
		Where("id = ? AND user_id = ? AND move_source_id = ? AND status = ?", destination.Id, destination.UserId, destination.MoveSourceID, MediaRelayObjectStatusReady).
		Updates(map[string]any{"move_source_id": 0, "signed_until": 0}).Error
}

// InterruptedAssetMoves 只返回已超出正常复制或清理时间的操作，按主键翻页，避免坏记录饿死后续任务。
func InterruptedAssetMoves(afterID, limit int, now time.Time) ([]MediaRelayObject, error) {
	var rows []MediaRelayObject
	err := DB.Where("move_source_id > 0 AND id > ? AND signed_until <= ? AND status IN ?", afterID, now.Unix(),
		[]string{MediaRelayObjectStatusPending, MediaRelayObjectStatusReady}).Order("id").Limit(limit).Find(&rows).Error
	return rows, err
}

func AssetMoveSource(destination *MediaRelayObject) (*MediaRelayObject, error) {
	var old MediaRelayObject
	err := DB.Where("id = ? AND user_id = ? AND status = ?", destination.MoveSourceID, destination.UserId, MediaRelayObjectStatusReady).First(&old).Error
	return &old, err
}
