package operation_setting

import (
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestMediaRelaySettingDefaultsAndValidation(t *testing.T) {
	defaultCfg := GetMediaRelaySettingSnapshot()
	assert.Equal(t, 2048, defaultCfg.StorageLimitMB)
	assert.Equal(t, 300, defaultCfg.AssetStorageLimitMB)
	assert.Equal(t, 2048, defaultCfg.DailyDownloadLimitMB)
	assert.Equal(t, 500, defaultCfg.DefaultDailyTrafficMB)

	saved := MediaRelaySetting{StorageLimitMB: 500, DailyDownloadLimitMB: 500}.Normalized()
	assert.Equal(t, 500, saved.StorageLimitMB)
	assert.Equal(t, 500, saved.DailyDownloadLimitMB)
	assert.Equal(t, 300, saved.AssetStorageLimitMB)
	assert.Equal(t, 1, DefaultMediaRelayRetentionDays)
	assert.Equal(t, DefaultMediaRelayRetentionDays, defaultCfg.RetentionDays)

	cfg := MediaRelaySetting{DefaultDailyTrafficMB: -1}.Normalized()
	assert.Equal(t, MediaRelayProviderAliyunOSS, cfg.Provider)
	assert.Equal(t, DefaultMediaRelayEndpoint, cfg.Endpoint)
	assert.Equal(t, DefaultMediaRelayRegion, cfg.Region)
	assert.Equal(t, DefaultMediaRelayRetentionDays, cfg.RetentionDays)
	assert.Equal(t, DefaultMediaRelayDailyTrafficMB, cfg.DefaultDailyTrafficMB)
	assert.Equal(t, 0, MediaRelaySetting{}.Normalized().DefaultDailyTrafficMB)
	assert.False(t, cfg.IsReady())
	require.NoError(t, cfg.Validate())

	cfg.Enabled = true
	assert.Error(t, cfg.Validate())

	cfg.Bucket = "magirouter-media-hk"
	cfg.AccessKeyId = "LTAI5tTestKey"
	cfg.AccessKeySecret = "secret-value"
	cfg.PublicBaseURL = "https://media-hk.magirouter.com/"
	require.NoError(t, cfg.Validate())
	assert.True(t, cfg.IsReady())
	for _, bucket := range []string{"", cfg.Bucket, "wrong/path", ".."} {
		t.Setenv("MEDIA_ASSET_BUCKET", bucket)
		_, ok := cfg.AssetStorage()
		assert.False(t, ok)
	}
	t.Setenv("MEDIA_ASSET_BUCKET", "private-creative-assets")
	assets, ok := cfg.AssetStorage()
	require.True(t, ok)
	assert.NotEqual(t, cfg.Bucket, assets.Bucket)
	assert.NotEqual(t, cfg.KeyPrefix, assets.KeyPrefix)
	assert.Empty(t, assets.PublicBaseURL)
	assert.Equal(t, "https://media-hk.magirouter.com", cfg.Normalized().PublicBaseURL)
}

func TestMediaRelayTempGlobalBonusAndGroupBonus(t *testing.T) {
	now := time.Date(2026, 11, 25, 12, 0, 0, 0, time.UTC)
	cfg := MediaRelaySetting{
		DefaultDailyTrafficMB: 200,
		GroupDailyBonusMB: map[string]int{
			"vip":  800,
			"svip": 1800,
		},
		TempGlobalBonusMB:   300,
		TempGlobalExpiresAt: now.Add(2 * time.Hour).Unix(),
		TempGlobalNote:      "event boost",
	}.Normalized()

	assert.Equal(t, int64(800)*BytesPerMiB, cfg.GroupBonusBytes("vip"))
	assert.Equal(t, int64(0), cfg.GroupBonusBytes("default"))

	activeBytes, expiresAt, note := cfg.ActiveGlobalTempBonusBytes(now)
	assert.Equal(t, int64(300)*BytesPerMiB, activeBytes)
	assert.Equal(t, now.Add(2*time.Hour).Unix(), expiresAt)
	assert.Equal(t, "event boost", note)

	expiredBytes, _, _ := cfg.ActiveGlobalTempBonusBytes(now.Add(3 * time.Hour))
	assert.Equal(t, int64(0), expiredBytes)
}
