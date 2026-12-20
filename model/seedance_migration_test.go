package model

import (
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/setting/billing_setting"
	"github.com/QuantumNous/new-api/setting/console_setting"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestSeedanceModelIDMigration(t *testing.T) {
	for _, dialect := range []string{"sqlite", "mysql", "postgres"} {
		t.Run(dialect, func(t *testing.T) {
			db := useSystemTaskMatrixDB(t, dialect)
			previous := common.MainDatabaseType()
			common.SetMainDatabaseType(common.DatabaseType(dialect))
			initCol()
			tables := []any{&Channel{}, &Ability{}, &Model{}, &Option{}, &TaskPlugin{}}
			t.Cleanup(func() {
				common.SetMainDatabaseType(previous)
				initCol()
				require.NoError(t, db.Migrator().DropTable(tables...))
			})
			require.NoError(t, db.AutoMigrate(tables...))
			for range 2 {
				require.NoError(t, MigrateSeedanceModelIDs())
			}
			const old = "seedance-2-5-face-按条-视参免费-受限"
			const name = "seedance-2-5-按条-视参免费-受限"
			const other = "seedance-2-5-按条-受限"
			record := Model{ModelName: old, Tags: "过人脸,按条,@mr:catalog:v1=video"}
			require.NoError(t, db.Create(&record).Error)
			mapping := `{"` + old + `":"vendor-face-route","` + other + `":"other"}`
			channel := Channel{Models: old + "," + other, ModelMapping: &mapping, TestModel: common.GetPointer(old)}
			require.NoError(t, db.Create(&channel).Error)
			require.NoError(t, db.Create(&Ability{ChannelId: channel.Id, Group: "video", Model: old, Weight: 8, Enabled: true}).Error)
			options := []Option{
				{Key: "billing_setting.billing_mode", Value: `{"` + old + `":"tiered_expr"}`},
				{Key: "billing_setting.billing_expr", Value: `{"` + old + `":"tier(\"720p\", u(\"calls\") * 5.2)"}`},
				{Key: billing_setting.PluginBillingExprOption, Value: `{"relay-kazang::` + old + `":"u(\"calls\") * 4"}`},
				{Key: billing_setting.GroupBillingExprOption, Value: `{"video::` + old + `":"u(\"calls\") * 3"}`},
				{Key: console_setting.OfficialModelPricesOption, Value: `{"` + old + `":{"usd_per_request":5}}`},
				{Key: "model_square_setting.sort_models", Value: `["` + old + `","` + other + `"]`},
			}
			require.NoError(t, db.Create(&options).Error)

			// A hidden price conflict must roll back the channel update too.
			conflict := Option{Key: "ModelPrice", Value: `{"` + name + `":99}`}
			require.NoError(t, db.Create(&conflict).Error)
			require.ErrorContains(t, MigrateSeedanceModelIDs(), "pricing already exists")
			var current Channel
			require.NoError(t, db.First(&current, channel.Id).Error)
			assert.Equal(t, channel.Models, current.Models)
			assert.JSONEq(t, mapping, current.GetModelMapping())
			require.NoError(t, db.Delete(&conflict).Error)

			for range 2 {
				require.NoError(t, MigrateSeedanceModelIDs())
			}
			var got Model
			require.NoError(t, db.First(&got, record.Id).Error)
			assert.Equal(t, name, got.ModelName)
			assert.Equal(t, record.Tags, got.Tags)
			require.NoError(t, db.First(&current, channel.Id).Error)
			assert.Equal(t, name+","+other, current.Models)
			assert.Equal(t, name, *current.TestModel)
			assert.JSONEq(t, `{"`+name+`":"vendor-face-route","`+other+`":"other"}`, current.GetModelMapping())
			var ability Ability
			require.NoError(t, db.Where("model = ?", name).First(&ability).Error)
			assert.True(t, ability.Enabled)
			assert.EqualValues(t, 8, ability.Weight)
			assert.Equal(t, "video", ability.Group)
			values, _, _, err := readModelPricingMaps(db)
			require.NoError(t, err)
			assert.Empty(t, modelPricingValues(values, old))
			draft := modelPricingValues(values, name)
			assert.Equal(t, "tiered_expr", draft["billing_setting.billing_mode"])
			assert.Equal(t, `tier("720p", u("calls") * 5.2)`, draft["billing_setting.billing_expr"])
			assert.Equal(t, map[string]any{"relay-kazang": `u("calls") * 4`}, draft[billing_setting.PluginBillingExprOption])
			assert.Equal(t, map[string]any{"video": `u("calls") * 3`}, draft[billing_setting.GroupBillingExprOption])
			var prices, order Option
			require.NoError(t, db.Where(&Option{Key: console_setting.OfficialModelPricesOption}).First(&prices).Error)
			require.NoError(t, db.Where(&Option{Key: "model_square_setting.sort_models"}).First(&order).Error)
			assert.JSONEq(t, `{"`+name+`":{"usd_per_request":5}}`, prices.Value)
			assert.JSONEq(t, `["`+name+`","`+other+`"]`, order.Value)
			var tasks int64
			require.NoError(t, db.Model(&SystemTask{}).Count(&tasks).Error)
			assert.EqualValues(t, 3, tasks, "only the first migration publishes changes")
		})
	}
}
