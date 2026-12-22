package model

import (
	"errors"
	"time"

	"github.com/QuantumNous/new-api/common"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

const (
	MediaFavoriteTargetCloud  = "cloud"
	MediaFavoriteTargetPublic = "public"
	MaxUserMediaFavorites     = 2000
)

var ErrMediaFavoriteLimitExceeded = errors.New("media favorite limit exceeded")

// MediaAssetFavorite stores cross-device favorites for personal cloud assets
// (keyed by lowercase SHA-256 so recycle/restore preserves the favorite) and
// published public assets (keyed by public catalog ID).
type MediaAssetFavorite struct {
	Id         int    `json:"id" gorm:"primaryKey;autoIncrement"`
	UserId     int    `json:"user_id" gorm:"not null;uniqueIndex:idx_media_fav_user_target;index:idx_media_fav_user_created"`
	TargetType string `json:"target_type" gorm:"type:varchar(16);not null;uniqueIndex:idx_media_fav_user_target"`
	TargetKey  string `json:"target_key" gorm:"type:varchar(128);not null;uniqueIndex:idx_media_fav_user_target"`
	CreatedAt  int64  `json:"created_at" gorm:"type:bigint;not null;default:0;index:idx_media_fav_user_created"`
}

func (MediaAssetFavorite) TableName() string {
	return "media_asset_favorites"
}

func ListMediaFavorites(userID int) ([]MediaAssetFavorite, error) {
	var rows []MediaAssetFavorite
	err := DB.Where("user_id = ?", userID).
		Order("created_at DESC, id DESC").
		Find(&rows).Error
	return rows, err
}

func HasReadyMediaAssetBySHA256(userID int, bucket, sha256Hex string) (bool, error) {
	var count int64
	err := readyMediaAssets(userID, bucket).
		Where("sha256 = ?", sha256Hex).
		Count(&count).Error
	return count > 0, err
}

func PutMediaFavorite(userID int, targetType, targetKey string, now time.Time) (*MediaAssetFavorite, error) {
	if userID <= 0 || targetType == "" || targetKey == "" {
		return nil, ErrMediaRelayObjectNotFound
	}
	var item MediaAssetFavorite
	err := DB.Transaction(func(tx *gorm.DB) error {
		if !common.UsingMainDatabase(common.DatabaseTypeSQLite) {
			if err := lockForUpdate(tx).Select("id").First(&User{}, userID).Error; err != nil {
				return err
			}
		}
		err := tx.Where("user_id = ? AND target_type = ? AND target_key = ?", userID, targetType, targetKey).
			First(&item).Error
		if err == nil {
			return nil
		}
		if !errors.Is(err, gorm.ErrRecordNotFound) {
			return err
		}
		var count int64
		if err := tx.Model(&MediaAssetFavorite{}).Where("user_id = ?", userID).Count(&count).Error; err != nil {
			return err
		}
		if count >= MaxUserMediaFavorites {
			return ErrMediaFavoriteLimitExceeded
		}
		candidate := MediaAssetFavorite{
			UserId:     userID,
			TargetType: targetType,
			TargetKey:  targetKey,
			CreatedAt:  now.Unix(),
		}
		result := tx.Clauses(clause.OnConflict{
			Columns: []clause.Column{
				{Name: "user_id"},
				{Name: "target_type"},
				{Name: "target_key"},
			},
			DoNothing: true,
		}).Create(&candidate)
		if result.Error != nil {
			return result.Error
		}
		if result.RowsAffected == 0 {
			return tx.Where("user_id = ? AND target_type = ? AND target_key = ?", userID, targetType, targetKey).
				First(&item).Error
		}
		item = candidate
		return nil
	})
	if err != nil {
		return nil, err
	}
	return &item, nil
}

func DeleteMediaFavorite(userID int, targetType, targetKey string) error {
	return DB.Where("user_id = ? AND target_type = ? AND target_key = ?", userID, targetType, targetKey).
		Delete(&MediaAssetFavorite{}).Error
}
