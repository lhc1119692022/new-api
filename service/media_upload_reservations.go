package service

import (
	"context"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/setting/operation_setting"
)

// Check object storage outside database transactions. Unknown object state
// (including a timeout, 403 or 5xx) must leave the original reservation intact.
func reconcileMediaUploads(ctx context.Context, userID, afterID, limit int, now time.Time) int {
	cfg := operation_setting.GetMediaRelaySettingSnapshot()
	if !cfg.IsReady() {
		return 0
	}
	batch, err := model.ExpiredMediaReservations(userID, afterID, limit, now)
	if err != nil {
		return afterID
	}
	for _, object := range batch {
		if ctx.Err() != nil {
			return afterID
		}
		afterID = object.Id
		storage := cfg
		if object.AssetBucket != "" {
			assets, enabled := cfg.AssetStorage()
			if !enabled || assets.Bucket != object.AssetBucket {
				continue
			}
			storage = assets
		}
		if !IsUserMediaRelayObjectKey(storage.KeyPrefix, object.UserId, object.ObjectKey) {
			continue
		}
		exists, size, _, err := HeadMediaRelayObject(ctx, storage, object.ObjectKey)
		if err != nil {
			continue
		}
		if !exists {
			_ = model.ReleaseMissingMediaUpload(object.UserId, object.Id, now)
		} else if size > 0 && size <= object.SizeBytes {
			_, _, _ = model.CompleteVerifiedMediaUpload(object.UserId, object.Id, size, now)
		}
	}
	if len(batch) < limit {
		return 0
	}
	return afterID
}

func ReconcileUserMediaUploads(ctx context.Context, userID int, now time.Time) {
	if userID <= 0 {
		return
	}
	check, cancel := context.WithTimeout(ctx, 2*time.Second)
	defer cancel()
	reconcileMediaUploads(check, userID, 0, 16, now)
}

// Closed tabs cannot send abort. Advance through the backlog even when an
// individual object cannot be checked, then retry it on the next sweep.
func StartMediaUploadReconciliation() {
	go func() {
		// Each node owns its local copies. Only the master reconciles OSS.
		dir := ResolveImageArtifactDir()
		cleanupExpiredImageArtifacts(dir, time.Now())
		ticker := time.NewTicker(time.Minute)
		defer ticker.Stop()
		cursor, moveCursor := 0, 0
		for now := range ticker.C {
			cleanupExpiredImageArtifacts(dir, now)
			if !common.IsMasterNode {
				continue
			}
			ctx, cancel := context.WithTimeout(context.Background(), 45*time.Second)
			cursor = reconcileMediaUploads(ctx, 0, cursor, 100, now)
			cancel()
			moveCtx, stop := context.WithTimeout(context.Background(), 12*time.Second)
			moveCursor = reconcileAssetMoves(moveCtx, moveCursor, 50, now)
			stop()
		}
	}()
}
