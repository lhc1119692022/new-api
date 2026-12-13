package model

import (
	"context"
	"errors"
	"slices"
	"time"

	"gorm.io/gorm"
)

// RelayFile is an ownership receipt, not a copy of the file. An upstream
// account can serve many unrelated gateway users and API tokens.
type RelayFile struct {
	ID          int64  `gorm:"primaryKey"`
	UserID      int    `gorm:"index:idx_relay_file_owner,priority:1"`
	TokenID     int    `gorm:"index:idx_relay_file_owner,priority:2"`
	FileID      string `gorm:"size:191;uniqueIndex"`
	ChannelID   int
	KeyIndex    int
	AccountHash string `gorm:"size:64"`
	Model       string `gorm:"size:255"`
	Purpose     string `gorm:"size:64"`
	Metadata    string `gorm:"type:text"`
	CreatedAt   int64  `gorm:"autoCreateTime:false"`
	ExpiresAt   int64
}

func ownedRelayFiles(ctx context.Context, userID, tokenID int) *gorm.DB {
	return DB.WithContext(ctx).Model(&RelayFile{}).
		Where("user_id = ? AND token_id = ?", userID, tokenID).
		Where("expires_at = 0 OR expires_at > ?", time.Now().Unix())
}

func FindRelayFile(ctx context.Context, userID, tokenID int, id string) (*RelayFile, error) {
	var file RelayFile
	err := ownedRelayFiles(ctx, userID, tokenID).Where("file_id = ?", id).Take(&file).Error
	if err != nil {
		return nil, err
	}
	if file.FileID != id {
		return nil, gorm.ErrRecordNotFound
	}
	return &file, nil
}

// ResolveRelayFiles checks every distinct input, including the exact casing
// of opaque file IDs on databases with case-insensitive collations.
func ResolveRelayFiles(ctx context.Context, userID, tokenID int, ids []string) (*RelayFile, error) {
	var account *RelayFile
	for batch := range slices.Chunk(ids, 300) {
		var files []RelayFile
		err := ownedRelayFiles(ctx, userID, tokenID).
			Select("file_id", "channel_id", "key_index", "account_hash").
			Where("file_id IN ?", batch).Find(&files).Error
		if err != nil {
			return nil, err
		}
		found := make(map[string]bool, len(files))
		for i := range files {
			file := &files[i]
			if account == nil {
				account = file
			}
			if account.ChannelID != file.ChannelID || account.AccountHash != file.AccountHash {
				return nil, errors.New("files must share an upstream account")
			}
			found[file.FileID] = true
		}
		for _, id := range batch {
			if !found[id] {
				return nil, gorm.ErrRecordNotFound
			}
		}
	}
	return account, nil
}

func ListRelayFiles(ctx context.Context, userID, tokenID int, purpose, after string, asc bool, limit int) ([]RelayFile, error) {
	query := ownedRelayFiles(ctx, userID, tokenID)
	if purpose != "" {
		query = query.Where("purpose = ?", purpose)
	}
	if after != "" {
		cursor, err := FindRelayFile(ctx, userID, tokenID, after)
		if err != nil {
			return nil, err
		}
		if purpose != "" && cursor.Purpose != purpose {
			return nil, gorm.ErrRecordNotFound
		}
		if asc {
			query = query.Where("(created_at > ? OR (created_at = ? AND id > ?))", cursor.CreatedAt, cursor.CreatedAt, cursor.ID)
		} else {
			query = query.Where("(created_at < ? OR (created_at = ? AND id < ?))", cursor.CreatedAt, cursor.CreatedAt, cursor.ID)
		}
	}
	if asc {
		query = query.Order("created_at ASC, id ASC")
	} else {
		query = query.Order("created_at DESC, id DESC")
	}
	var files []RelayFile
	err := query.Limit(limit).Find(&files).Error
	return files, err
}

func (file *RelayFile) Forget() error {
	if file.ID == 0 {
		return errors.New("missing file receipt")
	}
	return DB.Where("user_id = ? AND token_id = ?", file.UserID, file.TokenID).Delete(file).Error
}
