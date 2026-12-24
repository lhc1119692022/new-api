package controller

import (
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/model"
	"github.com/stretchr/testify/require"
)

func TestChannelBodyPassThroughAPI(t *testing.T) {
	setupTaskPluginBindChannelTest(t)
	add := postAddChannel(t, 1, common.RoleRootUser, `{"mode":"single","channel":{"type":1,"name":"test","key":"test","models":"alias","group":"default","setting":"{\"pass_through_body_enabled\":true}","model_mapping":"{\"alias\":\"target\"}"}}`)
	require.Contains(t, add.Body.String(), "model_mapping")
	var count int64
	require.NoError(t, model.DB.Model(&model.Channel{}).Count(&count).Error)
	require.Zero(t, count)
	stored := model.Channel{Id: 31, Type: constant.ChannelTypeOpenAI, Key: "original", Name: "test", Models: "alias", Group: "default", ModelMapping: common.GetPointer(`{"alias":"target"}`)}
	require.NoError(t, model.DB.Create(&stored).Error)
	edit := putUpdateChannel(t, 1, common.RoleRootUser, `{"id":31,"key":"replacement","setting":"{\"pass_through_body_enabled\":true}"}`)
	require.Contains(t, edit.Body.String(), "model_mapping")
	after, err := model.GetChannelById(31, true)
	require.NoError(t, err)
	require.Equal(t, stored.Key, after.Key)
	require.Nil(t, after.Setting)
}
