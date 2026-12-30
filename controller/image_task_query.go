package controller

import (
	"net/http"
	"net/url"
	"strconv"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/logger"
	"github.com/QuantumNous/new-api/model"
	"github.com/gin-gonic/gin"
)

// A charge belongs to the original task, not to each of its returned files.
func setMediaReceiptHeaders(c *gin.Context, task *model.Task, idHeader string) {
	setBillingGroupHeader(c, task.Group)
	c.Header(idHeader, task.TaskID)
	c.Header("X-MagiRouter-Model", url.PathEscape(task.Properties.OriginModelName))
	if task.Quota >= 0 {
		c.Header("X-MagiRouter-Quota", strconv.Itoa(task.Quota))
	}
}

// auditImageTaskQuery runs only after the task, user, key and model agree.
// A failed generation returned as HTTP 200 is a successful query. Record a
// delivery failure separately from the original generation and its billing.
func auditImageTaskQuery(c *gin.Context, task *model.Task, taskStatus string) {
	status := c.Writer.Status()
	if status < http.StatusBadRequest && task.Status != model.TaskStatusSuccess && task.Status != model.TaskStatusFailure {
		return
	}
	submitID := ""
	if execution := task.PrivateData.Execution; execution != nil {
		submitID = execution.RequestID
	}
	message := common.LogText("image task query: task=%q submit_request_id=%q task_status=%s task_channel_id=%d task_quota=%d status=%d",
		task.TaskID, submitID, taskStatus, task.ChannelId, task.Quota, status)
	if status < http.StatusBadRequest {
		logger.LogInfo(c, message)
		return
	}
	logger.LogWarn(c, message)
	if !constant.ErrorLogEnabled || model.LOG_DB == nil {
		return
	}
	other := model.NewLogOther()
	other.SetPublic("request_path", c.FullPath())
	other.SetPublic("content_parts", []*common.Message{common.NewMessage("Image task query failed")})
	other.SetPublic("error_type", "image_task_query")
	other.SetPublic("error_code", "image_task_query_failed")
	other.SetPublic("status_code", status)
	other.SetPublic("task_id", task.TaskID)
	other.SetPublic("task_status", taskStatus)
	if submitID != "" {
		other.SetPublic("submit_request_id", submitID)
	}
	// The GET did not consume anything or select a channel. These are the
	// task's recorded values, not a second charge or proof of settlement.
	other.SetAdmin("task_channel_id", task.ChannelId)
	other.SetAdmin("task_quota", task.Quota)
	model.RecordErrorLog(c, task.UserId, 0, task.Properties.OriginModelName, c.GetString("token_name"),
		"Image task query failed", task.PrivateData.TokenId, 0, false, task.Group, other)
}
