package model

import (
	"strings"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/setting/config"
	"github.com/QuantumNous/new-api/setting/request_plugin_setting"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

const (
	adaTestInstance = `{"id":"ada-text-128k","plugin":"ada-text-limit","name":"GPT Ada · 文本上限","enabled":true,"global":false,"groups":["GPT Ada"],"models":[],"exclude_groups":[],"exclude_models":[],"config":{}}`
	adaTestFirst    = `{"id":"first","plugin":"request-filter", "extra":"keep", "config":{"integer":9007199254740993}}`
	adaTestLast     = `{"id":"last","plugin":"param-override","groups":["GPT Ada"],"config":{"v":"<x>"}}`
	adaTestList     = `[` + adaTestFirst + `,` + adaTestInstance + `,` + adaTestLast + `]`
)

func setupAdaRemoval(t *testing.T) *gorm.DB {
	t.Helper()
	db := useFrontendOptionMigrationDB(t)
	require.NoError(t, db.AutoMigrate(&Channel{}, &Ability{}, &Model{}, &SystemTask{}))
	oldMap := common.OptionMap
	oldInstances, err := common.Marshal(request_plugin_setting.GetInstances())
	require.NoError(t, err)
	t.Cleanup(func() {
		common.OptionMap = oldMap
		require.NoError(t, config.GlobalConfig.LoadFromDB(map[string]string{request_plugin_setting.InstancesOption: string(oldInstances)}))
	})
	common.OptionMap = nil
	require.NoError(t, db.Create(&Option{Key: request_plugin_setting.InstancesOption, Value: adaTestList}).Error)
	require.NoError(t, db.Create(&Channel{
		Id: 259, Type: constant.ChannelTypeOpenAI, Group: "GPT Ada", Models: "gpt-ada", Key: "synthetic",
		BaseURL: common.GetPointer("https://ai666.live"), ModelMapping: common.GetPointer(`{"gpt-ada": "GPT-Ada"}`),
	}).Error)
	require.NoError(t, db.Create(&Ability{ChannelId: 259, Group: "GPT Ada", Model: "gpt-ada", Enabled: true}).Error)
	require.NoError(t, db.Create(&Model{ModelName: "gpt-ada", Description: adaOldDescription, CreatedTime: 123, UpdatedTime: 123}).Error)
	return db
}

func TestRemoveAdaInputLimit(t *testing.T) {
	db := setupAdaRemoval(t)
	const key = request_plugin_setting.InstancesOption
	require.NoError(t, db.Create(&Option{Key: "GroupRatio", Value: `{"GPT Ada":4}`}).Error)
	require.NoError(t, db.Create(&Model{ModelName: "unrelated", Description: "keep"}).Error)
	require.NoError(t, RemoveAdaInputLimit())
	want := `[` + adaTestFirst + `,` + adaTestLast + `]`
	require.Equal(t, want, requireOptionValue(t, db, key))
	require.Equal(t, want, common.OptionMap[key])
	instances := request_plugin_setting.GetInstances()
	require.Len(t, instances, 2)
	require.Equal(t, "first", instances[0].ID)
	require.Equal(t, "last", instances[1].ID)
	require.Equal(t, `{"GPT Ada":4}`, requireOptionValue(t, db, "GroupRatio"))
	var channel Channel
	require.NoError(t, db.Take(&channel, 259).Error)
	require.Equal(t, "synthetic", channel.Key)
	require.Equal(t, "GPT Ada", channel.Group)
	var models []Model
	require.NoError(t, db.Order("id").Find(&models).Error)
	require.Len(t, models, 2)
	require.Equal(t, "GPT-Ada · Chat Completions / Responses", models[0].Description)
	require.Equal(t, models[0].CreatedTime, models[0].UpdatedTime)
	require.Equal(t, "keep", models[1].Description)
	require.ErrorContains(t, RemoveAdaInputLimit(), "binding not found")
	var tasks []string
	require.NoError(t, db.Model(&SystemTask{}).Order("id").Pluck("type", &tasks).Error)
	require.Equal(t, []string{"sync_options", "sync_models"}, tasks)
}

func TestRemoveAdaInputLimitRejectsDriftAndRollsBack(t *testing.T) {
	for _, tc := range []struct{ name, sql, message string }{
		{"wrong supplier", `UPDATE channels SET base_url='https://example.test'`, "channel 259"},
		{"additional mapping", `UPDATE channels SET model_mapping='{"gpt-ada":"GPT-Ada","other":"x"}'`, "channel 259"},
		{"wrong group", `UPDATE channels SET "group"='GPT Ada,other'`, "channel 259"},
		{"shared group", `INSERT INTO abilities(channel_id,"group",model) VALUES (10,'GPT Ada','other')`, "missing or shared"},
		{"shared model", `INSERT INTO abilities(channel_id,"group",model) VALUES (10,'other','GPT-Ada')`, "missing or shared"},
		{"edited metadata", `UPDATE models SET name_rule=1`, "original GPT-Ada"},
		{"option failure", `CREATE TRIGGER reject_update BEFORE UPDATE ON options BEGIN SELECT RAISE(ABORT,'option rejected'); END`, "option rejected"},
		{"second sync failure", `CREATE TRIGGER reject_sync BEFORE INSERT ON system_tasks WHEN NEW.type='sync_models' BEGIN SELECT RAISE(ABORT,'sync rejected'); END`, "sync rejected"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			db := setupAdaRemoval(t)
			require.NoError(t, db.Exec(tc.sql).Error)
			require.ErrorContains(t, RemoveAdaInputLimit(), tc.message)
			require.Nil(t, common.OptionMap)
			require.Equal(t, adaTestList, requireOptionValue(t, db, request_plugin_setting.InstancesOption))
			var record Model
			require.NoError(t, db.Take(&record).Error)
			require.Equal(t, adaOldDescription, record.Description)
			var count int64
			require.NoError(t, db.Model(&SystemTask{}).Count(&count).Error)
			require.Zero(t, count)
		})
	}
}

func TestRemoveAdaInstanceRequiresUniqueDedicatedBinding(t *testing.T) {
	got, err := removeAdaInstance(`[` + adaTestInstance + `]`)
	require.NoError(t, err)
	require.Equal(t, "[]", got)
	for _, value := range []string{
		`[]`, `{`, `null`, `[` + adaTestInstance + `,` + adaTestInstance + `]`,
		strings.Replace(adaTestList, `"GPT Ada"`, `"other"`, 1),
		strings.Replace(adaTestList, `"global":false`, `"global":true`, 1),
		strings.Replace(adaTestList, `"first"`, `"ada-text-128k"`, 1),
		strings.Replace(adaTestList, `"param-override"`, `"ada-text-limit"`, 1),
	} {
		_, err := removeAdaInstance(value)
		require.Error(t, err)
	}
}
