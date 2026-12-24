package controller

import (
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/service"
	"github.com/QuantumNous/new-api/setting/console_setting"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestUpdateOptionPublishesManualAnnouncementWhenListIsFull(t *testing.T) {
	database := modelManagementDB(t, "sqlite", "")
	require.NoError(t, database.AutoMigrate(&model.Log{}))
	previous := console_setting.GetConsoleSetting().Announcements
	t.Cleanup(func() { console_setting.GetConsoleSetting().Announcements = previous })

	save := func(list []map[string]any) string {
		t.Helper()
		value, err := common.Marshal(list)
		require.NoError(t, err)
		body, err := common.Marshal(OptionUpdateRequest{Key: console_setting.AnnouncementsOption, Value: string(value)})
		require.NoError(t, err)
		recorder := httptest.NewRecorder()
		context, _ := gin.CreateTestContext(recorder)
		context.Request = httptest.NewRequest(http.MethodPut, "/api/option/", strings.NewReader(string(body)))
		UpdateOption(context)
		require.Equal(t, http.StatusOK, recorder.Code)
		return recorder.Body.String()
	}
	titles := func() []string {
		var stored model.Option
		require.NoError(t, database.Where(&model.Option{Key: console_setting.AnnouncementsOption}).First(&stored).Error)
		assert.Equal(t, stored.Value, console_setting.GetConsoleSetting().Announcements)
		var list []map[string]any
		require.NoError(t, common.UnmarshalJsonStr(stored.Value, &list))
		result := make([]string, 0, len(list))
		for _, item := range list {
			result = append(result, item["title"].(string))
		}
		return result
	}
	entry := func(id int, title, source string) map[string]any {
		item := map[string]any{
			"id":          id,
			"title":       title,
			"content":     "Body",
			"publishDate": fmt.Sprintf("2026-11-01T%02d:%02d:00Z", id/60, id%60),
			"type":        "default",
		}
		if source != "" {
			item["source"] = source
		}
		return item
	}

	full := make([]map[string]any, 0, 101)
	for id := 100; id >= 1; id-- {
		full = append(full, entry(id, fmt.Sprintf("Auto #%d", id), service.AutoModelNoticeSource))
	}
	require.Contains(t, save(full), `"success":true`)

	assert.Contains(t, save(append(full, entry(101, "Maintenance tonight", ""))), `"success":true`)
	saved := titles()
	require.Len(t, saved, 100)
	assert.Equal(t, "Maintenance tonight", saved[99])
	assert.Contains(t, saved, "Auto #2")
	assert.NotContains(t, saved, "Auto #1")

	manual := make([]map[string]any, 0, 101)
	for id := 1; id <= 101; id++ {
		manual = append(manual, entry(id, fmt.Sprintf("Manual #%d", id), ""))
	}
	assert.Contains(t, save(manual), `"success":false`)
	assert.Equal(t, saved, titles(), "a rejected save must leave the published list alone")
}
