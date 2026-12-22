package service

import (
	"fmt"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/model"
	channelrouting "github.com/QuantumNous/new-api/pkg/channel_routing"
	"github.com/QuantumNous/new-api/setting"
	"github.com/QuantumNous/new-api/setting/ratio_setting"
	"github.com/gin-gonic/gin"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func setupChannelSelectAutoGroupsTest(t *testing.T) *gorm.DB {
	t.Helper()

	originalDB := model.DB
	originalMemoryCacheEnabled := common.MemoryCacheEnabled
	originalRetryTimes := common.RetryTimes
	originalAutoGroups := setting.AutoGroups2JsonString()
	originalUsableGroups := setting.UserUsableGroups2JSONString()
	originalGroupRatios := ratio_setting.GroupRatio2JSONString()
	originalMaxTokenAutoGroups := setting.GetMaxTokenAutoGroups()

	dsn := fmt.Sprintf("file:%s?mode=memory&cache=shared", strings.ReplaceAll(t.Name(), "/", "_"))
	db, err := gorm.Open(sqlite.Open(dsn), &gorm.Config{})
	require.NoError(t, err)
	require.NoError(t, db.AutoMigrate(&model.Channel{}, &model.Ability{}))
	model.DB = db
	common.MemoryCacheEnabled = true
	common.RetryTimes = 0

	require.NoError(t, setting.UpdateAutoGroupsByJsonString(`[]`))
	require.NoError(t, setting.UpdateUserUsableGroupsByJSONString(`{"default":"Default","vip":"VIP"}`))
	require.NoError(t, ratio_setting.UpdateGroupRatioByJSONString(`{"default":1,"vip":2}`))
	require.NoError(t, setting.UpdateMaxTokenAutoGroups("2"))

	t.Cleanup(func() {
		model.DB = originalDB
		common.MemoryCacheEnabled = originalMemoryCacheEnabled
		common.RetryTimes = originalRetryTimes
		require.NoError(t, setting.UpdateAutoGroupsByJsonString(originalAutoGroups))
		require.NoError(t, setting.UpdateUserUsableGroupsByJSONString(originalUsableGroups))
		require.NoError(t, ratio_setting.UpdateGroupRatioByJSONString(originalGroupRatios))
		require.NoError(t, setting.UpdateMaxTokenAutoGroups(fmt.Sprintf("%d", originalMaxTokenAutoGroups)))

		if originalMemoryCacheEnabled && originalDB != nil &&
			originalDB.Migrator().HasTable(&model.Channel{}) && originalDB.Migrator().HasTable(&model.Ability{}) {
			model.InitChannelCache()
		}
		sqlDB, err := db.DB()
		if err == nil {
			require.NoError(t, sqlDB.Close())
		}
	})

	return db
}

func createChannelSelectAutoGroupsChannel(t *testing.T, db *gorm.DB, id int, group, modelName string) {
	t.Helper()
	priority := int64(0)
	weight := uint(100)
	require.NoError(t, db.Create(&model.Channel{
		Id:       id,
		Type:     constant.ChannelTypeOpenAI,
		Key:      fmt.Sprintf("key-%d", id),
		Status:   common.ChannelStatusEnabled,
		Name:     fmt.Sprintf("channel-%d", id),
		Weight:   &weight,
		Models:   modelName,
		Group:    group,
		Priority: &priority,
	}).Error)
	require.NoError(t, db.Create(&model.Ability{
		Group:     group,
		Model:     modelName,
		ChannelId: id,
		Enabled:   true,
		Priority:  &priority,
		Weight:    weight,
	}).Error)
}

func TestCacheGetRandomSatisfiedChannelUsesTokenAutoGroupsWhenGlobalAutoIsEmpty(t *testing.T) {
	db := setupChannelSelectAutoGroupsTest(t)
	const modelName = "auto-groups-runtime-model"
	createChannelSelectAutoGroupsChannel(t, db, 2101, "vip", modelName)
	createChannelSelectAutoGroupsChannel(t, db, 2102, "default", modelName)
	model.InitChannelCache()

	gin.SetMode(gin.TestMode)
	ctx, _ := gin.CreateTestContext(httptest.NewRecorder())
	common.SetContextKey(ctx, constant.ContextKeyUserGroup, "default")
	common.SetContextKey(ctx, constant.ContextKeyTokenAutoGroups, []string{"vip", "default"})
	common.SetContextKey(ctx, constant.ContextKeyTokenCrossGroupRetry, true)

	retry := 0
	param := &RetryParam{
		Ctx:         ctx,
		TokenGroup:  "auto",
		ModelName:   modelName,
		RequestPath: "/v1/chat/completions",
		Retry:       &retry,
	}

	first, selectedGroup, err := CacheGetRandomSatisfiedChannel(param)
	require.NoError(t, err)
	require.NotNil(t, first)
	assert.Equal(t, 2101, first.Id)
	assert.Equal(t, "vip", selectedGroup)
	assert.Equal(t, "vip", common.GetContextKeyString(ctx, constant.ContextKeyAutoGroup))
	assert.Empty(t, setting.GetAutoGroups(), "the selection must not depend on the global Auto list")

	param.IncreaseRetry()
	second, selectedGroup, err := CacheGetRandomSatisfiedChannel(param)
	require.NoError(t, err)
	require.NotNil(t, second)
	assert.Equal(t, 2102, second.Id)
	assert.Equal(t, "default", selectedGroup)
	assert.Equal(t, "default", common.GetContextKeyString(ctx, constant.ContextKeyAutoGroup))
}

func TestCacheGetRandomSatisfiedChannelDoesNotResetRetryOnLastAutoGroup(t *testing.T) {
	db := setupChannelSelectAutoGroupsTest(t)
	common.RetryTimes = 1
	const modelName = "auto-last-group-stop-model"
	createChannelSelectAutoGroupsChannel(t, db, 2301, "vip", modelName)
	createChannelSelectAutoGroupsChannel(t, db, 2302, "default", modelName)
	model.InitChannelCache()

	gin.SetMode(gin.TestMode)
	ctx, _ := gin.CreateTestContext(httptest.NewRecorder())
	common.SetContextKey(ctx, constant.ContextKeyUserGroup, "default")
	common.SetContextKey(ctx, constant.ContextKeyTokenAutoGroups, []string{"vip", "default"})
	common.SetContextKey(ctx, constant.ContextKeyTokenCrossGroupRetry, true)

	retry := 0
	param := &RetryParam{
		Ctx:         ctx,
		TokenGroup:  "auto",
		ModelName:   modelName,
		RequestPath: "/v1/chat/completions",
		Retry:       &retry,
	}

	// Attempt 0 (vip, retry=0) -> stays in vip
	ch, group, err := CacheGetRandomSatisfiedChannel(param)
	require.NoError(t, err)
	assert.Equal(t, 2301, ch.Id)
	assert.Equal(t, "vip", group)
	assert.Equal(t, 0, param.GetRetry())

	// Attempt 1 (vip, retry=1 == RetryTimes, next group exists) -> prepares switch to default (resets Retry=0)
	param.IncreaseRetry()
	ch, group, err = CacheGetRandomSatisfiedChannel(param)
	require.NoError(t, err)
	assert.Equal(t, 2301, ch.Id)
	assert.Equal(t, "vip", group)
	assert.Equal(t, 0, param.GetRetry(), "should reset retry counter to enter next auto group")

	// Attempt 2 (default, retry=0) -> stays in default
	param.IncreaseRetry()
	ch, group, err = CacheGetRandomSatisfiedChannel(param)
	require.NoError(t, err)
	assert.Equal(t, 2302, ch.Id)
	assert.Equal(t, "default", group)
	assert.Equal(t, 0, param.GetRetry())

	// Attempt 3 (default, retry=1 == RetryTimes, LAST group) -> must NOT reset Retry to 0
	param.IncreaseRetry()
	ch, group, err = CacheGetRandomSatisfiedChannel(param)
	require.NoError(t, err)
	assert.Equal(t, 2302, ch.Id)
	assert.Equal(t, "default", group)
	assert.Equal(t, 1, param.GetRetry(), "last auto group must not reset retry budget into a nonexistent group")
}

func TestCacheGetRandomSatisfiedChannelFailsOverAutoGroupWhenPrimaryGroupDegraded(t *testing.T) {
	db := setupChannelSelectAutoGroupsTest(t)
	channelrouting.ResetForTest()
	t.Cleanup(channelrouting.ResetForTest)

	const modelName = "seedream-auto-fallback-model"
	createChannelSelectAutoGroupsChannel(t, db, 2201, "vip", modelName)
	createChannelSelectAutoGroupsChannel(t, db, 2202, "default", modelName)
	model.InitChannelCache()

	newParam := func() (*gin.Context, *RetryParam) {
		gin.SetMode(gin.TestMode)
		ctx, _ := gin.CreateTestContext(httptest.NewRecorder())
		common.SetContextKey(ctx, constant.ContextKeyUserGroup, "default")
		common.SetContextKey(ctx, constant.ContextKeyTokenAutoGroups, []string{"vip", "default"})
		retry := 0
		return ctx, &RetryParam{
			Ctx:         ctx,
			TokenGroup:  "auto",
			ModelName:   modelName,
			RequestPath: "/v1/images/generations",
			Retry:       &retry,
		}
	}

	// Primary group is picked when healthy.
	ctx1, param1 := newParam()
	ch, group, err := CacheGetRandomSatisfiedChannel(param1)
	require.NoError(t, err)
	require.NotNil(t, ch)
	assert.Equal(t, 2201, ch.Id)
	assert.Equal(t, "vip", group)
	assert.Empty(t, common.GetContextKeyString(ctx1, constant.ContextKeyRouteFallbackFrom))

	// After a 504 timeout on vip's sole channel, auto routing fails over to default.
	channelrouting.RecordAttempt(2201, channelrouting.AttemptSample{
		Model:               modelName,
		LatencyMs:           60000,
		Success:             false,
		IsTimeout:           true,
		SkipLatencyDemotion: true,
	})
	ctx2, param2 := newParam()
	ch, group, err = CacheGetRandomSatisfiedChannel(param2)
	require.NoError(t, err)
	require.NotNil(t, ch)
	assert.Equal(t, 2202, ch.Id)
	assert.Equal(t, "default", group)
	assert.Equal(t, "vip", common.GetContextKeyString(ctx2, constant.ContextKeyRoutePrimaryGroup))
	assert.Equal(t, "vip", common.GetContextKeyString(ctx2, constant.ContextKeyRouteFallbackFrom))

	// If every group is degraded, fallback still returns the primary group instead of nil.
	channelrouting.RecordAttempt(2202, channelrouting.AttemptSample{
		Model:               modelName,
		LatencyMs:           60000,
		Success:             false,
		IsTimeout:           true,
		SkipLatencyDemotion: true,
	})
	_, param3 := newParam()
	ch, group, err = CacheGetRandomSatisfiedChannel(param3)
	require.NoError(t, err)
	require.NotNil(t, ch)
	assert.Equal(t, 2201, ch.Id)
	assert.Equal(t, "vip", group)
}

func TestCacheGetRandomSatisfiedChannelSkipsAlreadyTriedPrimaryGroupWhenCrossGroupEnabled(t *testing.T) {
	db := setupChannelSelectAutoGroupsTest(t)
	channelrouting.ResetForTest()
	t.Cleanup(channelrouting.ResetForTest)

	const modelName = "auto-tried-failover-model"
	createChannelSelectAutoGroupsChannel(t, db, 2401, "vip", modelName)
	createChannelSelectAutoGroupsChannel(t, db, 2402, "default", modelName)
	model.InitChannelCache()

	common.RetryTimes = 2
	newCtx := func(crossGroup bool) *gin.Context {
		gin.SetMode(gin.TestMode)
		ctx, _ := gin.CreateTestContext(httptest.NewRecorder())
		common.SetContextKey(ctx, constant.ContextKeyUserGroup, "default")
		common.SetContextKey(ctx, constant.ContextKeyTokenAutoGroups, []string{"vip", "default"})
		common.SetContextKey(ctx, constant.ContextKeyTokenCrossGroupRetry, crossGroup)
		AppendUsedChannel(ctx, 2401)
		return ctx
	}

	// Cross-group retry enabled: move immediately to untried default instead of repeating vip's sole channel.
	retry1 := 1
	ch, group, err := CacheGetRandomSatisfiedChannel(&RetryParam{
		Ctx:         newCtx(true),
		TokenGroup:  "auto",
		ModelName:   modelName,
		RequestPath: "/v1/images/generations",
		Retry:       &retry1,
	})
	require.NoError(t, err)
	require.NotNil(t, ch)
	assert.Equal(t, 2402, ch.Id)
	assert.Equal(t, "default", group)

	// Cross-group retry disabled: stay in vip.
	retry2 := 1
	ch, group, err = CacheGetRandomSatisfiedChannel(&RetryParam{
		Ctx:         newCtx(false),
		TokenGroup:  "auto",
		ModelName:   modelName,
		RequestPath: "/v1/images/generations",
		Retry:       &retry2,
	})
	require.NoError(t, err)
	require.NotNil(t, ch)
	assert.Equal(t, 2401, ch.Id)
	assert.Equal(t, "vip", group)
}
