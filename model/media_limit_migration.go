package model

import (
	"strconv"

	"github.com/QuantumNous/new-api/setting/operation_setting"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

// MigrateMediaLimits 仅在首次升级时更新旧默认值，之后管理员仍可设回原额度。
func MigrateMediaLimits() error {
	return DB.Transaction(func(tx *gorm.DB) error {
		// MySQL 可将冲突时未改动的行也计入 RowsAffected，故以状态变更认领本次升级。
		marker := Option{Key: "MediaLimits2GiBMigrated", Value: "pending"}
		if err := tx.Clauses(clause.OnConflict{DoNothing: true}).Create(&marker).Error; err != nil {
			return err
		}
		claimed := tx.Model(&marker).Where("value = ?", "pending").Update("value", "true")
		if claimed.Error != nil || claimed.RowsAffected == 0 {
			return claimed.Error
		}

		storage := tx.Model(&Option{}).
			Where(&Option{Key: "media_relay_setting.storage_limit_mb", Value: "500"}).
			Update("value", strconv.Itoa(operation_setting.DefaultMediaStorageLimitMB))
		if storage.Error != nil {
			return storage.Error
		}
		download := tx.Model(&Option{}).
			Where(&Option{Key: "media_relay_setting.daily_download_limit_mb"}).
			Where("value IN ?", []string{"500", "1024"}).
			Update("value", strconv.Itoa(operation_setting.DefaultMediaDownloadLimitMB))
		if download.Error != nil {
			return download.Error
		}
		if storage.RowsAffected > 0 || download.RowsAffected > 0 {
			return bumpSyncTopic(tx, SyncTopicOptions)
		}
		return nil
	})
}
