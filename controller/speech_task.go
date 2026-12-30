package controller

import (
	"errors"
	"net/http"
	"strconv"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/middleware"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/service"
	"github.com/gin-gonic/gin"
)

// GetSpeechTask never uses the submitting channel or replays the request.
func GetSpeechTask(c *gin.Context) {
	speechTaskResponse(c, false)
}

// GetSpeechContent streams only the saved audio under the original key.
func GetSpeechContent(c *gin.Context) {
	speechTaskResponse(c, true)
}

func speechTaskResponse(c *gin.Context, content bool) {
	task, result, err := service.SpeechTaskResult(c.Request.Context(), c.GetInt("id"), c.GetInt("token_id"), c.Param("task_id"))
	if err != nil {
		videoProxyError(c, http.StatusServiceUnavailable, "server_error", "Failed to query speech task")
		return
	}
	allowed := task != nil && task.Properties.OriginModelName != ""
	if allowed && common.GetContextKeyBool(c, constant.ContextKeyTokenModelLimitEnabled) {
		limits, ok := common.GetContextKeyType[map[string]bool](c, constant.ContextKeyTokenModelLimit)
		allowed = ok && middleware.TokenModelLimitAllows(limits, task.Properties.OriginModelName)
	}
	if !allowed {
		videoProxyError(c, http.StatusNotFound, "invalid_request_error", "Speech task not found")
		return
	}
	if task.Status == model.TaskStatusSuccess && time.Now().Unix() >= result.ExpiresAt {
		videoProxyError(c, http.StatusGone, "artifact_expired", "Speech result expired")
		return
	}
	// Retention precedes billing. Never report a provisional hold as the final charge.
	if task.Status == model.TaskStatusSuccess && result.BillingSettled {
		setMediaReceiptHeaders(c, task, service.SpeechTaskHeader)
	}
	if content {
		if task.Status != model.TaskStatusSuccess {
			videoProxyError(c, http.StatusConflict, "speech_not_ready", "Speech result is not available")
			return
		}
		audio, readErr := service.OpenSpeechResult(task, result)
		if readErr != nil {
			videoProxyError(c, http.StatusServiceUnavailable, "speech_unavailable", "Speech result temporarily unavailable")
			return
		}
		defer audio.Close()
		headers := make(http.Header)
		headers.Set("Content-Type", result.ContentType)
		headers.Set("Content-Length", strconv.Itoa(result.Size))
		headers.Set("X-Content-Type-Options", "nosniff")
		headers.Set("Content-Security-Policy", "sandbox; default-src 'none'")
		headers.Set("Referrer-Policy", "no-referrer")
		err = service.WriteMeteredMedia(c, task.UserId, http.StatusOK, headers, audio, int64(result.Size))
		if err != nil && !c.Writer.Written() {
			if errors.Is(err, model.ErrMediaDailyTrafficExceeded) {
				videoProxyError(c, http.StatusTooManyRequests, "media_daily_traffic_exceeded", "Daily media download limit exceeded")
			} else {
				videoProxyError(c, http.StatusServiceUnavailable, "server_error", "Failed to reserve media download quota")
			}
		}
		return
	}
	status := task.Status.ToVideoStatus()
	if result.UpstreamStatus == "" {
		result.UpstreamStatus = "unknown"
	}
	response := gin.H{
		"id": task.TaskID, "task_id": task.TaskID, "status": status,
		"model": task.Properties.OriginModelName, "created_at": task.SubmitTime,
		"upstream_status": result.UpstreamStatus, "recoverable": task.Status == model.TaskStatusSuccess,
	}
	if task.FinishTime > 0 {
		response["finished_at"] = task.FinishTime
	}
	switch task.Status {
	case model.TaskStatusSuccess:
		file, openErr := service.OpenSpeechResult(task, result)
		if openErr != nil {
			videoProxyError(c, http.StatusServiceUnavailable, "speech_unavailable", "Speech result temporarily unavailable")
			return
		}
		file.Close()
		response["expires_at"] = result.ExpiresAt
		response["content_url"] = "/v1/audio/speech/tasks/" + task.TaskID + "/content"
		response["content_type"] = result.ContentType
		response["bytes"] = result.Size
	case model.TaskStatusFailure:
		response["error"] = gin.H{"message": "Speech generation or delivery failed"}
	default:
		response["poll_interval_ms"] = 2000
	}
	c.JSON(http.StatusOK, response)
}
