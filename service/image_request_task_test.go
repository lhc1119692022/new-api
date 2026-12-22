package service

import (
	"net/http"
	"net/http/httptest"
	"testing"
	"testing/synctest"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/gin-gonic/gin"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func TestSlowImageRequestAppearsInTaskLogWhileRunning(t *testing.T) {
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	require.NoError(t, err)
	require.NoError(t, db.AutoMigrate(&model.Task{}))
	previousDB := model.DB
	model.DB = db
	t.Cleanup(func() { model.DB = previousDB })

	for _, tc := range []struct {
		requestID string
		duration  time.Duration
		wantRows  int
	}{
		{requestID: "quick", duration: slowImageDelay - time.Second},
		{requestID: "slow", duration: slowImageDelay + time.Second, wantRows: 1},
	} {
		synctest.Test(t, func(t *testing.T) {
			c, _ := gin.CreateTestContext(httptest.NewRecorder())
			c.Request = httptest.NewRequest(http.MethodPost, "/v1/images/generations", nil)
			c.Set(common.RequestIdKey, tc.requestID)
			finish := TrackImageRequest(c, &relaycommon.RelayInfo{UserId: 7, OriginModelName: "gpt-image-2.5-sunburst", StartTime: time.Now()})
			AppendUsedChannel(c, 91)
			AppendUsedChannel(c, 103)

			find := func() (rows []model.Task) {
				require.NoError(t, db.Where("task_id = ?", "img_"+tc.requestID).Find(&rows).Error)
				return rows
			}
			time.Sleep(tc.duration)
			synctest.Wait()
			rows := find()
			require.Len(t, rows, tc.wantRows)
			if tc.wantRows > 0 {
				assert.Equal(t, model.TaskStatus(model.TaskStatusInProgress), rows[0].Status)
				assert.Equal(t, 103, rows[0].ChannelId, "the channel that is working on it now")
			}

			finish(nil)
			time.Sleep(time.Hour)
			rows = find()
			require.Len(t, rows, tc.wantRows)
			if tc.wantRows > 0 {
				assert.Equal(t, model.TaskStatus(model.TaskStatusSuccess), rows[0].Status)
				assert.False(t, rows[0].ResultRetrievable(), "the client received the image")
				assert.Equal(t, int64(tc.duration.Seconds()), rows[0].FinishTime-rows[0].SubmitTime)
			}
		})
	}
}
