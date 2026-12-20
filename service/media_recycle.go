package service

import (
	"context"
	"errors"
	"strings"
	"time"

	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/setting/operation_setting"
)

// 中转桶的媒体前缀可能对外部模型开放。回收站只使用另一个独立授权和过期的私有前缀。
func recycleStorage(relay operation_setting.MediaRelaySetting) (operation_setting.MediaRelaySetting, bool) {
	const prefix = "magicanva/recycle"
	if strings.HasPrefix(prefix+"/", relay.KeyPrefix+"/") || strings.HasPrefix(relay.KeyPrefix+"/", prefix+"/") {
		return operation_setting.MediaRelaySetting{}, false
	}
	relay.KeyPrefix = prefix
	relay.PublicBaseURL = ""
	return relay, true
}

// MoveMediaAsset 先预占并在服务端验证新副本，再切换账本；失败绝不先删原件。
func MoveMediaAsset(ctx context.Context, userID, id int, restore bool) (*model.MediaRelayObject, error) {
	relay := operation_setting.GetMediaRelaySettingSnapshot()
	assets, enabled := relay.AssetStorage()
	trash, separate := recycleStorage(relay)
	if !enabled || !separate {
		return nil, ErrTaskArtifactStoreDisabled
	}
	now := time.Now()
	var src *model.MediaRelayObject
	var err error
	from, to := assets, trash
	if restore {
		from, to = to, from
		src, err = model.GetTrashedMediaAsset(userID, relay.Bucket, id, now)
	} else {
		src, err = model.GetMediaAsset(userID, assets.Bucket, id)
	}
	if err != nil {
		return nil, err
	}
	if !IsUserMediaRelayObjectKey(from.KeyPrefix, userID, src.ObjectKey) {
		return nil, model.ErrMediaRelayObjectNotFound
	}
	day, _ := operation_setting.MediaTrafficDayWindow(now)
	key := BuildMediaRelayObjectKey(to.KeyPrefix, userID, day, src.SHA256, "", src.ContentType)
	dst, reused, err := model.ReserveAssetMove(src, key, relay, assets, now)
	if err != nil || reused {
		return dst, err
	}
	if err := CopyMediaObject(ctx, from, to, src.ObjectKey, dst.ObjectKey, src.ContentType, src.SizeBytes); err != nil {
		if errors.Is(err, ErrMediaCopyRejected) {
			return nil, errors.Join(err, model.ReleaseAssetMove(dst))
		}
		// 超时不能推断是否复制成功。后台按原始目标键核对，避免叠加预占或误删。
		return nil, err
	}
	if err := model.FinishAssetMove(dst, time.Now()); err != nil {
		return nil, err
	}
	dst.Status = model.MediaRelayObjectStatusReady
	cleanupMoveSource(ctx, from, src, dst)
	return dst, nil
}

func cleanupMoveSource(ctx context.Context, cfg operation_setting.MediaRelaySetting, src, dst *model.MediaRelayObject) {
	if !IsUserMediaRelayObjectKey(cfg.KeyPrefix, src.UserId, src.ObjectKey) {
		return
	}
	if err := DeleteMediaRelayObject(ctx, cfg, src.ObjectKey); err == nil {
		_ = model.ClearAssetMoveSource(dst)
	}
}

// reconcileAssetMoves 在原有上传核对任务中处理复制后失联或清理旧副本失败的操作。
func reconcileAssetMoves(ctx context.Context, afterID, limit int, now time.Time) int {
	relay := operation_setting.GetMediaRelaySettingSnapshot()
	assets, enabled := relay.AssetStorage()
	trash, separate := recycleStorage(relay)
	if !enabled || !separate {
		return 0
	}
	rows, err := model.InterruptedAssetMoves(afterID, limit, now)
	if err != nil {
		return afterID
	}
	for i := range rows {
		if ctx.Err() != nil {
			return afterID
		}
		dst := &rows[i]
		afterID = dst.Id
		src, err := model.AssetMoveSource(dst)
		if err != nil {
			continue
		}
		from, to := assets, trash
		if dst.AssetBucket != "" {
			from, to = to, from
		}
		if !((src.AssetBucket == assets.Bucket && dst.TrashBucket == relay.Bucket) ||
			(src.TrashBucket == relay.Bucket && dst.AssetBucket == assets.Bucket)) ||
			!IsUserMediaRelayObjectKey(to.KeyPrefix, dst.UserId, dst.ObjectKey) {
			continue
		}
		if dst.Status == model.MediaRelayObjectStatusPending {
			exists, size, _, err := HeadMediaRelayObject(ctx, to, dst.ObjectKey)
			if err != nil {
				continue
			}
			if !exists || (dst.ExpiresAt > 0 && dst.ExpiresAt <= now.Unix()) {
				_ = model.ReleaseAssetMove(dst)
				continue
			}
			if size != dst.SizeBytes || model.FinishAssetMove(dst, now) != nil {
				continue
			}
		}
		cleanupMoveSource(ctx, from, src, dst)
	}
	if len(rows) < limit {
		return 0
	}
	return afterID
}
