package controller

import (
	"net/http"
	"net/url"
	"slices"
	"strings"

	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/dto"
	"github.com/QuantumNous/new-api/middleware"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/pkg/jsplugin"
	"github.com/QuantumNous/new-api/relay"
	"github.com/gin-gonic/gin"
)

// RequireVideoTask authorizes the persisted task before selecting a presenter.
// Do not distinguish missing rows from another key's tasks or revoked scopes.
func RequireVideoTask(c *gin.Context) {
	userID, tokenID, taskID := c.GetInt("id"), c.GetInt("token_id"), c.Param("task_id")
	task, exists, err := model.GetByTaskId(userID, taskID)
	if err != nil {
		c.Abort()
		videoProxyError(c, http.StatusInternalServerError, "server_error", "Failed to query task")
		return
	}
	if !exists || task == nil || task.TaskID != taskID || userID <= 0 || task.UserId != userID || tokenID <= 0 ||
		!task.ResultRetrievable() || !isVideoQueryTask(task) || !middleware.VideoTaskKeyAllows(c, task) {
		c.Abort()
		videoProxyError(c, http.StatusNotFound, "invalid_request_error", "Task not found")
		return
	}
	c.Set(middleware.VideoQueryTaskKey, task)
}

func isVideoQueryTask(task *model.Task) bool {
	switch task.Platform {
	case "", constant.TaskPlatformOpenAIImage, constant.TaskPlatformOpenAISpeech, constant.TaskPlatformSuno, "sunoapi", constant.TaskPlatformMidjourney:
		return false
	}
	var path string
	execution := task.PrivateData.Execution
	if execution != nil {
		path = execution.RequestPath
		if strings.HasPrefix(path, "/v1/images/") || strings.HasPrefix(path, "/v1/audio/") {
			return false
		}
	}
	switch constant.NormalizeTaskAction(task.Action) {
	case constant.TaskActionImageGeneration, constant.TaskActionImageEdit, "text_to_image", "image_to_image", "speech":
		return false
	case constant.TaskActionTextToVideo, constant.TaskActionImageToVideo, constant.TaskActionReferenceToVideo, constant.TaskActionFirstTailToVideo, constant.TaskActionRemix:
		return true
	}
	// Custom actions are valid on the video endpoints. For old rows without
	// an action or path, only a video plugin can establish the media type.
	if path == "/v1/videos" || path == "/v1/video/generations" || strings.Contains(path, "/v1/videos/") {
		return true
	}
	generic := strings.HasPrefix(path, "/v1/tasks/")
	if !generic && (task.Action != "" || path != "") {
		return false
	}
	generation := jsplugin.DefaultRegistry.Generation()
	plugin, ok := relay.ResolveTaskPluginForPlatform(generation, task.Platform)
	if !ok {
		return false
	}
	// A generic submission can carry plugin-specific actions (video_edit,
	// video_tool). Its saved plugin and model must both claim this protocol.
	if generic {
		if execution.TaskPlugin == nil || execution.TaskPlugin.Key != plugin.Meta.Key || path != "/v1/tasks/"+plugin.Meta.Key {
			return false
		}
		name := task.Properties.UpstreamModelName
		if !slices.Contains(plugin.Meta.Models, name) {
			name = task.Properties.OriginModelName
		}
		for _, candidate := range generation.LookupEndpointCandidates(http.MethodPost, "/v1/videos", name) {
			if candidate.Plugin == plugin {
				return true
			}
		}
		return false
	}
	for _, protocol := range plugin.Meta.Protocols {
		if protocol.Name == "openai_video" {
			// A plugin may also implement image generation, with disjoint models.
			return len(protocol.Models) == 0 || slices.Contains(protocol.Models, task.Properties.OriginModelName) ||
				slices.Contains(protocol.Models, task.Properties.UpstreamModelName)
		}
	}
	return false
}

// GetVideoGeneration preserves the legacy envelope without returning the raw
// provider payload, prompt, internal routing fields or signed upstream URL.
func GetVideoGeneration(c *gin.Context) {
	task := middleware.AuthorizedVideoTask(c)
	data := gin.H{
		"task_id": task.TaskID, "status": task.Status, "progress": task.Progress,
		"action": constant.NormalizeTaskAction(task.Action), "properties": gin.H{"origin_model_name": task.Properties.OriginModelName},
		"created_at": task.CreatedAt, "updated_at": task.UpdatedAt, "submit_time": task.SubmitTime,
		"start_time": task.StartTime, "finish_time": task.FinishTime,
	}
	if task.Status == model.TaskStatusSuccess {
		data["result_url"] = "/v1/videos/" + url.PathEscape(task.TaskID) + "/content"
	} else if task.Status == model.TaskStatusFailure {
		data["fail_reason"] = "Video generation failed"
	}
	c.JSON(http.StatusOK, dto.TaskResponse[any]{Code: dto.TaskSuccessCode, Data: data})
}
