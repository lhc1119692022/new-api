package model

import (
	"context"
	"errors"

	"github.com/QuantumNous/new-api/constant"
	"gorm.io/gorm"
)

var ErrSpeechTaskConflict = errors.New("speech task ID already used")

// RecordSpeechSettlement publishes the final charge together with its receipt.
// A late settlement may not reopen a task or replace its ownership metadata.
func (t *Task) RecordSpeechSettlement() error {
	return DB.Model(t).Where("user_id = ? AND platform = ? AND task_id = ? AND status = ?",
		t.UserId, constant.TaskPlatformOpenAISpeech, t.TaskID, TaskStatusSuccess).
		Select("quota", "data").Updates(t).Error
}

// ClaimSpeechTask reserves a client-generated ID before any pre-consumption.
// Task IDs are not globally unique. Serialize claims on the existing owner
// row so concurrent requests on different gateway nodes cannot both submit.
func ClaimSpeechTask(ctx context.Context, task *Task) error {
	return DB.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if err := lockForUpdate(tx).Select("id").First(&User{}, task.UserId).Error; err != nil {
			return err
		}
		var existing Task
		err := tx.Select("id").Where("user_id = ? AND platform = ? AND task_id = ?",
			task.UserId, constant.TaskPlatformOpenAISpeech, task.TaskID).Take(&existing).Error
		if err == nil {
			return ErrSpeechTaskConflict
		}
		if !errors.Is(err, gorm.ErrRecordNotFound) {
			return err
		}
		return task.insertRow(tx, nil)
	})
}
