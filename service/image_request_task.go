package service

import (
	"strings"
	"sync"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/model"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	relayconstant "github.com/QuantumNous/new-api/relay/constant"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/QuantumNous/new-api/relaykit/types"

	"github.com/gin-gonic/gin"
)

// slowImageDelay is how long an image request runs before the task log shows
// it. An upstream that queues images internally often just keeps the request
// open, which looks the same as a slow answer.
const slowImageDelay = 30 * time.Second

// imageRequestTask is the task log row of a synchronous image request. Quick
// images only write it for retained results or upstream jobs. The row carries
// no quota until settlement: interrupted tasks must not refund it twice.
type imageRequestTask struct {
	mutex    sync.Mutex
	row      *model.Task
	stored   bool
	closed   bool
	delivery *ImageDelivery
}

func newImageRequestTask(c *gin.Context, info *relaycommon.RelayInfo) *imageRequestTask {
	taskID := model.GenerateTaskID()
	if reqID := strings.TrimSpace(c.GetString(common.RequestIdKey)); reqID != "" {
		if candidate := "img_" + sanitizeImageArtifactFileStem(reqID); len(candidate) <= 191 {
			taskID = candidate
		}
	}
	action := constant.TaskActionImageGeneration
	if info.RelayMode == relayconstant.RelayModeImagesEdits {
		action = constant.TaskActionImageEdit
	}
	startUnix := time.Now().Unix()
	if !info.StartTime.IsZero() {
		startUnix = info.StartTime.Unix()
	}
	row := &model.Task{
		TaskID:     taskID,
		Platform:   constant.TaskPlatformOpenAIImage,
		UserId:     info.UserId,
		Group:      info.UsingGroup,
		Action:     action,
		Status:     model.TaskStatusInProgress,
		Progress:   "10%",
		SubmitTime: startUnix,
		StartTime:  startUnix,
		Properties: model.Properties{OriginModelName: info.OriginModelName},
		PrivateData: model.TaskPrivateData{
			Execution: TaskExecutionSnapshotFromContext(c),
			TokenId:   info.TokenId,
			NodeName:  common.NodeName,
		},
	}
	if info.ChannelMeta != nil {
		row.ChannelId = info.ChannelId
		row.Properties.UpstreamModelName = info.UpstreamModelName
	}
	return &imageRequestTask{row: row}
}

// update changes the row, and writes it when show is set or the log has it
// already. It reports whether the updated row is in the log.
func (task *imageRequestTask) update(show bool, change func(*model.Task)) bool {
	task.mutex.Lock()
	defer task.mutex.Unlock()
	if task.closed {
		return task.stored
	}
	data, expires := task.row.Data, task.row.PrivateData.ImageResultExpiresAt
	if change != nil {
		change(task.row)
	}
	if !task.stored && !show {
		return false
	}
	write := task.row.Update
	if !task.stored {
		write = task.row.Insert
	}
	if err := write(); err != nil {
		// The caller removes uncommitted files. A later settlement write must
		// not publish references to those files if the database recovers.
		task.row.Data, task.row.PrivateData.ImageResultExpiresAt = data, expires
		common.SysError(common.LogText("failed to write the task log of image request %s: %s", task.row.TaskID, err.Error()))
		return false
	}
	task.stored = true
	return true
}

func currentImageRequestTask(c *gin.Context) *imageRequestTask {
	if c == nil {
		return nil
	}
	task, _ := common.GetContextKeyType[*imageRequestTask](c, constant.ContextKeyImageRequestTask)
	return task
}

func imageTaskGroupFromContext(c *gin.Context, fallback string) string {
	if c != nil {
		if group := common.GetContextKeyString(c, constant.ContextKeyAutoGroup); group != "" {
			return group
		}
		if group := common.GetContextKeyString(c, constant.ContextKeyUsingGroup); group != "" {
			return group
		}
	}
	return fallback
}

// showImageRequestTask puts the image request into the task log and returns the
// ID of its row, or an empty string when the request has none.
func showImageRequestTask(c *gin.Context, change func(*model.Task)) string {
	if task := currentImageRequestTask(c); task != nil && task.update(true, func(row *model.Task) {
		if group := imageTaskGroupFromContext(c, row.Group); group != "" {
			row.Group = group
		}
		if chID := c.GetInt("channel_id"); chID > 0 {
			row.ChannelId = chID
		}
		if change != nil {
			change(row)
		}
	}) {
		return task.row.TaskID
	}
	return ""
}

// updateUpstreamImageTaskState records upstream async tracking details on
// either the tracked synchronous image task row or an explicit async image
// worker task row so users and admins can inspect progress immediately.
func updateUpstreamImageTaskState(c *gin.Context, info *relaycommon.RelayInfo, upstreamTaskID, progress string) string {
	if c == nil {
		return ""
	}
	if taskID := showImageRequestTask(c, func(row *model.Task) {
		if info != nil && info.ChannelMeta != nil {
			row.ChannelId = info.ChannelId
			row.Properties.UpstreamModelName = info.UpstreamModelName
		}
		if upstreamTaskID != "" {
			row.PrivateData.UpstreamTaskID = upstreamTaskID
		}
		if progress != "" {
			row.Progress = progress
		}
	}); taskID != "" {
		return taskID
	}
	asyncTaskID := common.GetContextKeyString(c, constant.ContextKeyAsyncImageTaskId)
	if asyncTaskID == "" || model.DB == nil {
		return ""
	}
	var existing model.Task
	if err := model.DB.Where("task_id = ?", asyncTaskID).First(&existing).Error; err != nil {
		common.SysError(common.LogText("failed to write the task log of image request %s: %s", asyncTaskID, err.Error()))
		return asyncTaskID
	}
	if existing.Status != model.TaskStatusInProgress {
		return asyncTaskID
	}
	var selectFields []string
	if upstreamTaskID != "" && existing.PrivateData.UpstreamTaskID != upstreamTaskID {
		existing.PrivateData.UpstreamTaskID = upstreamTaskID
		selectFields = append(selectFields, "PrivateData")
	}
	if progress != "" && existing.Progress != progress {
		existing.Progress = progress
		selectFields = append(selectFields, "Progress")
	}
	if info != nil && info.ChannelMeta != nil && info.ChannelId > 0 && existing.ChannelId != info.ChannelId {
		existing.ChannelId = info.ChannelId
		selectFields = append(selectFields, "ChannelId")
	}
	if group := imageTaskGroupFromContext(c, ""); group != "" && existing.Group != group {
		existing.Group = group
		selectFields = append(selectFields, "Group")
	}
	if len(selectFields) > 0 {
		if err := model.DB.Model(&existing).Where("status = ?", model.TaskStatusInProgress).Select(selectFields).Updates(&existing).Error; err != nil {
			common.SysError(common.LogText("failed to write the task log of image request %s: %s", asyncTaskID, err.Error()))
		}
	}
	return asyncTaskID
}

// TrackImageRequest shows an image request in the task log while it is still
// running, once it turns out to be slow. The returned function records the
// outcome after the request has settled.
func TrackImageRequest(c *gin.Context, info *relaycommon.RelayInfo) func(*types.NewAPIError) {
	task := newImageRequestTask(c, info)
	// Publish only the opaque ID before the first heartbeat. Group and charge
	// may still change during retries and are read from the settled task.
	if req, ok := info.Request.(*dto.ImageRequest); ok && req != nil && retainSyncImage(c, req, info) {
		c.Header("X-MagiRouter-Image-Id", task.row.TaskID)
	}
	common.SetContextKey(c, constant.ContextKeyImageRequestTask, task)
	timer := time.AfterFunc(slowImageDelay, func() { task.update(true, nil) })
	return func(apiErr *types.NewAPIError) {
		timer.Stop()
		if apiErr == nil {
			apiErr = SyntheticStreamFailureError(info.StreamStatus)
		}
		task.update(false, func(row *model.Task) {
			row.Progress = "100%"
			row.FinishTime = time.Now().Unix()
			row.Group = info.UsingGroup
			if info.ChannelMeta != nil {
				row.ChannelId = info.ChannelId
				row.Properties.UpstreamModelName = info.UpstreamModelName
			}
			if consumeLog, ok := common.GetContextKeyType[*model.RecordConsumeLogParams](c, constant.ContextKeyConsumeLog); ok && consumeLog != nil {
				row.Quota = consumeLog.Quota
			}
			if apiErr != nil {
				row.Status = model.TaskStatusFailure
				row.FailReason = SanitizeClientOpenAIError(apiErr, c.GetString(common.RequestIdKey), common.UpstreamAddresses(c)...).Message
				return
			}
			row.Status = model.TaskStatusSuccess
			// A successful write alone cannot prove the client received the file.
			row.PrivateData.ResultDiscarded = len(row.Data) == 0
		})
		task.mutex.Lock()
		task.closed = true
		stored := task.stored
		task.mutex.Unlock()
		if stored {
			ScheduleTaskArtifactPersistence(task.row)
		}
	}
}
