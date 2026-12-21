package controller

import (
	"net/http"
	"os"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestChannelListSetupRemarkDatabaseMatrix(t *testing.T) {
	for _, dialect := range []struct{ kind, env string }{{"sqlite", ""}, {"mysql", "TEST_MYSQL_DSN"}, {"postgres", "TEST_POSTGRES_DSN"}} {
		t.Run(dialect.kind, func(t *testing.T) {
			if dialect.env != "" && os.Getenv(dialect.env) == "" {
				t.Skip("set " + dialect.env + " to run this database")
			}
			db := modelManagementDB(t, dialect.kind, os.Getenv(dialect.env))
			model.LOG_DB = nil
			pending := "待填入对应分组 API Key 后启用"
			note := pending + "，请联系值班人员核对分组"
			tag := "video"
			channels := []model.Channel{
				{Name: "configured", Key: "fixture", Remark: &pending},
				{Name: "empty", Remark: &pending},
				{Name: "blank", Key: " \t\r\n", Remark: &pending},
				{Name: "disabled", Key: "fixture", Status: common.ChannelStatusManuallyDisabled, Remark: &pending},
				{Name: "custom", Key: "fixture", Remark: &note},
				{Name: "partial", Key: "first\nsecond", Remark: &pending, ChannelInfo: model.ChannelInfo{
					IsMultiKey: true, MultiKeySize: 2, MultiKeyStatusList: map[int]int{0: common.ChannelStatusAutoDisabled},
				}},
				{Name: "exhausted", Key: "first", Remark: &pending, ChannelInfo: model.ChannelInfo{
					IsMultiKey: true, MultiKeySize: 1, MultiKeyStatusList: map[int]int{0: common.ChannelStatusManuallyDisabled},
				}},
			}
			for i := range channels {
				channels[i].Tag = &tag
				require.NoError(t, db.Create(&channels[i]).Error)
			}
			for _, endpoint := range []struct {
				path    string
				handler gin.HandlerFunc
			}{
				{"/api/channel/", GetAllChannels},
				{"/api/channel/?tag_mode=true", GetAllChannels},
				{"/api/channel/search?sort_by=group", SearchChannels},
			} {
				var response struct {
					Success bool `json:"success"`
					Data    struct {
						Items []model.Channel `json:"items"`
					} `json:"data"`
				}
				modelManagementRequest(t, endpoint.handler, http.MethodGet, endpoint.path, nil, &response)
				require.True(t, response.Success, endpoint.path)
				remarks := make(map[string]string)
				for _, item := range response.Data.Items {
					assert.Empty(t, item.Key)
					require.NotNil(t, item.Remark)
					remarks[item.Name] = *item.Remark
				}
				assert.Equal(t, map[string]string{
					"configured": "", "partial": "", "empty": pending, "blank": pending,
					"disabled": pending, "exhausted": pending, "custom": note,
				}, remarks, endpoint.path)
			}
			stored, err := model.GetChannelById(channels[0].Id, false)
			require.NoError(t, err)
			assert.Equal(t, &pending, stored.Remark)
		})
	}
}
