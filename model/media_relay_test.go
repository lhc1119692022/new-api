package model

import (
	"testing"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func withMediaRelayTestConfig(t *testing.T, cfg operation_setting.MediaRelaySetting) {
	t.Helper()
	target := operation_setting.GetMediaRelaySetting()
	old := *target

	common.OptionMapRWMutex.Lock()
	*target = cfg
	common.OptionMapRWMutex.Unlock()

	t.Cleanup(func() {
		common.OptionMapRWMutex.Lock()
		*target = old
		common.OptionMapRWMutex.Unlock()
	})
}

func TestMigrateMediaLimits(t *testing.T) {
	const storage = "media_relay_setting.storage_limit_mb"
	const download = "media_relay_setting.daily_download_limit_mb"
	for _, tc := range []struct {
		name, oldStorage, oldDownload, wantStorage, wantDownload string
	}{
		{"previous defaults", "500", "1024", "2048", "2048"},
		{"custom storage and legacy download", "1024", "500", "1024", "2048"},
		{"legacy storage and custom download", "500", "4096", "2048", "4096"},
		{"custom limits", "750", "410", "750", "410"},
		{"new installation", "", "", "", ""},
	} {
		t.Run(tc.name, func(t *testing.T) {
			db := useFrontendOptionMigrationDB(t)
			require.NoError(t, db.AutoMigrate(&SystemTask{}))
			unchanged := []Option{
				{Key: "media_relay_setting.asset_storage_limit_mb", Value: "300"},
				{Key: "media_relay_setting.default_daily_traffic_mb", Value: "500"},
				{Key: "media_relay_setting.retention_days", Value: "3"},
				{Key: "media_relay_setting.storage_price_usd_per_gib_month", Value: "0.026"},
				{Key: "media_relay_setting.download_price_usd_per_gib", Value: "0.087"},
				{Key: "media_relay_setting.download_bonuses_enabled", Value: "true"},
				{Key: "media_relay_setting.group_daily_bonus_mb", Value: `{"vip":500}`},
				{Key: "media_relay_setting.temp_global_bonus_mb", Value: "1024"},
			}
			require.NoError(t, db.Create(&unchanged).Error)
			if tc.oldStorage != "" {
				require.NoError(t, db.Create(&[]Option{{Key: storage, Value: tc.oldStorage}, {Key: download, Value: tc.oldDownload}}).Error)
			}

			require.NoError(t, MigrateMediaLimits())
			for _, option := range unchanged {
				assert.Equal(t, option.Value, requireOptionValue(t, db, option.Key), option.Key)
			}
			if tc.wantStorage == "" {
				requireOptionMissing(t, db, storage)
				requireOptionMissing(t, db, download)
			} else {
				assert.Equal(t, tc.wantStorage, requireOptionValue(t, db, storage))
				assert.Equal(t, tc.wantDownload, requireOptionValue(t, db, download))
			}
			revision := optionsRevision(t)
			assert.Equal(t, tc.oldStorage != tc.wantStorage || tc.oldDownload != tc.wantDownload, revision != 0)

			// 管理员在升级后明确设回旧值，不应随下一次启动再次变更。
			require.NoError(t, db.Save(&Option{Key: storage, Value: "500"}).Error)
			require.NoError(t, db.Save(&Option{Key: download, Value: "1024"}).Error)
			require.NoError(t, MigrateMediaLimits())
			assert.Equal(t, "500", requireOptionValue(t, db, storage))
			assert.Equal(t, "1024", requireOptionValue(t, db, download))
			assert.Equal(t, revision, optionsRevision(t))
		})
	}

	t.Run("sync failure rolls back limits and marker", func(t *testing.T) {
		db := useFrontendOptionMigrationDB(t)
		require.NoError(t, db.Create(&Option{Key: download, Value: "500"}).Error)
		require.Error(t, MigrateMediaLimits()) // 尚未创建同步任务表。
		assert.Equal(t, "500", requireOptionValue(t, db, download))
		require.NoError(t, db.AutoMigrate(&SystemTask{}))
		require.NoError(t, MigrateMediaLimits())
		assert.Equal(t, "2048", requireOptionValue(t, db, download))
		requireOptionMissing(t, db, storage)
	})
}

func TestMediaRelayDailyTrafficReserveAbortAndOverrides(t *testing.T) {
	truncateTables(t)
	require.NoError(t, DB.AutoMigrate(&MediaDailyTraffic{}, &MediaTrafficOverride{}, &MediaRelayObject{}))
	t.Cleanup(func() {
		DB.Exec("DELETE FROM media_relay_objects")
		DB.Exec("DELETE FROM media_traffic_overrides")
		DB.Exec("DELETE FROM media_daily_traffic")
	})

	now := time.Date(2026, 11, 25, 14, 0, 0, 0, time.UTC)
	withMediaRelayTestConfig(t, operation_setting.MediaRelaySetting{
		Enabled:               true,
		Provider:              operation_setting.MediaRelayProviderAliyunOSS,
		Endpoint:              operation_setting.DefaultMediaRelayEndpoint,
		Region:                operation_setting.DefaultMediaRelayRegion,
		Bucket:                "magirouter-media-hk",
		AccessKeyId:           "ak",
		AccessKeySecret:       "sk",
		RetentionDays:         3,
		MaxFileSizeMB:         2048,
		DefaultDailyTrafficMB: 200,
		TempGlobalBonusMB:     100,
		TempGlobalExpiresAt:   now.Add(24 * time.Hour).Unix(),
		TempGlobalNote:        "global boost",
	})

	user := User{Username: "media_user", AffCode: "media001", Group: "default", Status: common.UserStatusEnabled}
	require.NoError(t, DB.Create(&user).Error)

	quota, err := GetUserMediaTrafficQuota(user.Id, now)
	require.NoError(t, err)
	assert.False(t, quota.Unlimited)
	const storageLimit = 2048 * operation_setting.BytesPerMiB
	assert.Equal(t, storageLimit, quota.StorageLimitBytes)
	assert.Equal(t, 300*operation_setting.BytesPerMiB, quota.AssetStorageLimitBytes)
	assert.Equal(t, int64(2<<30), quota.EffectiveDailyBytes)

	// Reserve 180 MiB
	obj1 := &MediaRelayObject{
		ObjectKey:   "magicanva/media/u1/obj1.mp4",
		SHA256:      "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
		ContentType: "video/mp4",
		FileName:    "obj1.mp4",
		PublicURL:   "https://media-hk.magirouter.com/magicanva/media/u1/obj1.mp4",
		ExpiresAt:   now.Add(72 * time.Hour).Unix(),
	}
	q1, err := ReserveUserMediaDailyTraffic(user.Id, 180*operation_setting.BytesPerMiB, now, obj1)
	require.NoError(t, err)
	assert.Equal(t, quota.EffectiveDailyBytes, q1.RemainingBytes)
	assert.Equal(t, int64(180)*operation_setting.BytesPerMiB, q1.UsedBytes)

	obj2 := &MediaRelayObject{ObjectKey: "magicanva/media/u1/obj2.mp4", PublicURL: "https://media-hk.magirouter.com/obj2.mp4"}
	q2, err := ReserveUserMediaDailyTraffic(user.Id, 150*operation_setting.BytesPerMiB, now, obj2)
	require.NoError(t, err)
	assert.Equal(t, int64(330)*operation_setting.BytesPerMiB, q2.UsedBytes)
	assert.Equal(t, 330*operation_setting.BytesPerMiB, q2.StorageUsedBytes)
	assert.Zero(t, q2.AssetStorageUsedBytes)
	assert.Equal(t, quota.EffectiveDailyBytes, q2.RemainingBytes)
	_, err = ReserveUserMediaDailyTraffic(user.Id, storageLimit-q2.StorageUsedBytes+1, now, &MediaRelayObject{ObjectKey: "one-byte-too-many"})
	require.ErrorIs(t, err, ErrMediaStorageExceeded)

	// Aborting pending obj2 refunds 150 MiB
	q3, err := AbortUserMediaRelayObject(user.Id, obj2.Id, now)
	require.NoError(t, err)
	assert.Equal(t, int64(180)*operation_setting.BytesPerMiB, q3.UsedBytes)
	assert.Equal(t, 180*operation_setting.BytesPerMiB, q3.StorageUsedBytes)
	require.NoError(t, ReserveMediaDownload(user.Id, quota.EffectiveDailyBytes, now))
	require.ErrorIs(t, ReserveMediaDownload(user.Id, 1, now), ErrMediaDailyTrafficExceeded)

	// Completing obj1 makes it reusable by SHA-256
	_, _, err = CompleteUserMediaRelayObject(user.Id, obj1.Id, now)
	require.NoError(t, err)
	reused, err := FindReusableMediaRelayObject(user.Id, obj1.SHA256, 180*operation_setting.BytesPerMiB, now)
	require.NoError(t, err)
	require.NotNil(t, reused)
	assert.Equal(t, obj1.PublicURL, reused.PublicURL)
	q4, err := ReserveUserMediaDailyTraffic(user.Id, storageLimit-q3.StorageUsedBytes, now.Add(24*time.Hour), &MediaRelayObject{ObjectKey: "exact-limit"})
	require.NoError(t, err)
	assert.Equal(t, storageLimit, q4.StorageUsedBytes)
	assert.Equal(t, quota.EffectiveDailyBytes, q4.RemainingBytes)
	_, err = ReserveUserMediaDailyTraffic(user.Id, 1, now.Add(24*time.Hour), &MediaRelayObject{ObjectKey: "over-limit"})
	require.ErrorIs(t, err, ErrMediaStorageExceeded)
	_, err = ReserveUserMediaDailyTraffic(user.Id, 1, now.Add(72*time.Hour), &MediaRelayObject{ObjectKey: "after-expiry"})
	require.NoError(t, err)
}
