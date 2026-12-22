package controller

import (
	"bytes"
	"context"
	"encoding/base64"
	"fmt"
	"image"
	"image/color"
	"image/png"
	"io"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/model"
	channelrouting "github.com/QuantumNous/new-api/pkg/channel_routing"
	"github.com/QuantumNous/new-api/relaykit/types"
	"github.com/QuantumNous/new-api/service"
	"github.com/QuantumNous/new-api/setting/ratio_setting"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

type imageFailoverRequest struct {
	id, model   string
	primary     int
	async       bool
	firstStatus int
	job         string
	wantPolls   int32
	wantBackup  bool
	wantQuota   int

	userID, tokenID int
	image           string
	response        *httptest.ResponseRecorder
	submits         atomic.Int32
	polls           atomic.Int32
	backups         atomic.Int32
}

func TestConcurrentImageFailoverAcrossProviders(t *testing.T) {
	const (
		gpt      = "gpt-image-2.5-sunburst"
		grok     = "grok-imagine-image-2.0"
		seedream = "seedream-5.0-pro"
		balance  = 1_000_000_000
	)
	requests := []*imageFailoverRequest{
		{id: "gpt-sync", model: gpt, primary: 102, firstStatus: 429, wantBackup: true, wantQuota: 20_000},
		{id: "gpt-balance", model: gpt, primary: 102, firstStatus: 402, wantBackup: true, wantQuota: 20_000},
		{id: "seedream-quota", model: seedream, primary: 106, async: true, firstStatus: 429, wantBackup: true, wantQuota: 10_000},
		{id: "gpt-async", model: gpt, primary: 102, async: true, firstStatus: 202, job: "failed", wantPolls: 2, wantBackup: true, wantQuota: 20_000},
		{id: "grok-sync", model: grok, primary: 104, firstStatus: 403, wantBackup: true, wantQuota: 30_000},
		{id: "grok-async", model: grok, primary: 104, async: true, firstStatus: 202, job: "hold", wantPolls: 1},
		{id: "seedream-sync", model: seedream, primary: 106, firstStatus: 202, job: "recover", wantPolls: 2, wantQuota: 10_000},
		{id: "seedream-async", model: seedream, primary: 106, async: true, firstStatus: 502, wantBackup: true, wantQuota: 10_000},
	}
	byID := make(map[string]*imageFailoverRequest)
	var remaining, replacements atomic.Int32
	for i, req := range requests {
		req.userID, req.tokenID = 20+i, 40+i
		pixel := image.NewNRGBA(image.Rect(0, 0, 1, 1))
		pixel.SetNRGBA(0, 0, color.NRGBA{R: uint8(i + 1), A: 255})
		var buf bytes.Buffer
		require.NoError(t, png.Encode(&buf, pixel))
		req.image = base64.StdEncoding.EncodeToString(buf.Bytes())
		byID[req.id] = req
		remaining.Add(1)
		if req.wantBackup {
			replacements.Add(1)
		}
	}

	// Hold each wave until every distinct order has reached its channel. The
	// deadline only breaks a missing-arrival deadlock, never schedules traffic.
	deadline, cancel := context.WithTimeout(t.Context(), 15*time.Second)
	defer cancel()
	primaries, backups := make(chan struct{}), make(chan struct{})
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		if r.Method == http.MethodGet {
			req := byID[strings.TrimPrefix(r.URL.Path, "/jobs/")]
			if !assert.NotNil(t, req, "unexpected poll %s", r.URL.Path) {
				w.WriteHeader(http.StatusNotFound)
				return
			}
			req.poll(t, w)
			return
		}
		var order struct{ Model, Prompt string }
		if !assert.NoError(t, common.DecodeJson(r.Body, &order)) {
			w.WriteHeader(http.StatusBadRequest)
			return
		}
		req := byID[order.Prompt]
		if !assert.NotNil(t, req, "unexpected submission %s", order.Prompt) {
			w.WriteHeader(http.StatusBadRequest)
			return
		}
		assert.Equal(t, http.MethodPost, r.Method)
		assert.Equal(t, req.model, order.Model)
		assert.Empty(t, r.Header.Get("X-Async"))
		channel, path, _ := strings.Cut(strings.TrimPrefix(r.URL.Path, "/"), "/")
		assert.Equal(t, "v1/images/generations", path)
		w.Header().Set(common.RequestIdKey, "up-"+channel+"-"+req.id)
		gate, pending, hits := primaries, &remaining, &req.submits
		if channel != strconv.Itoa(req.primary) {
			assert.Equal(t, strconv.Itoa(req.primary+1), channel)
			if !assert.True(t, req.wantBackup, "unexpected resubmission: %s", req.id) {
				w.WriteHeader(http.StatusBadRequest)
				return
			}
			gate, pending, hits = backups, &replacements, &req.backups
		}
		if !assert.EqualValues(t, 1, hits.Add(1), "duplicate POST: %s on %s", req.id, channel) {
			w.WriteHeader(http.StatusBadRequest)
			return
		}
		if pending.Add(-1) == 0 {
			close(gate)
		}
		select {
		case <-gate:
		case <-deadline.Done():
			t.Errorf("incomplete channel wave: %s on %s", req.id, channel)
			w.WriteHeader(http.StatusBadRequest)
			return
		}
		if gate == backups {
			var count int64
			assert.NoError(t, model.LOG_DB.Model(&model.Log{}).Where("request_id = ?", req.id).Count(&count).Error)
			assert.Zero(t, count, "a failed attempt is not a final log")
			if req.async {
				var task model.Task
				assert.NoError(t, model.DB.Where("user_id = ?", req.userID).First(&task).Error)
				assert.EqualValues(t, model.TaskStatusInProgress, task.Status)
				assert.Equal(t, req.primary+1, task.ChannelId)
				assert.Empty(t, task.PrivateData.UpstreamTaskID)
			}
			_, _ = fmt.Fprintf(w, `{"data":[{"b64_json":%q}]}`, req.image)
			return
		}
		w.WriteHeader(req.firstStatus)
		if req.id == "gpt-balance" || req.id == "seedream-quota" {
			_, _ = fmt.Fprint(w, `{"error":{"type":"insufficient_quota","message":"Billing quota exhausted"}}`)
			return
		}
		if req.firstStatus == http.StatusAccepted {
			_, _ = fmt.Fprintf(w, `{"status":"queued","task_id":"job-%s","poll_url":"/jobs/%s?signature=private-marker","safe_to_retry":%t}`, req.id, req.id, req.job != "hold")
			return
		}
		_, _ = fmt.Fprintf(w, `{"error":{"type":"upstream_error","message":"worker unavailable %s"}}`, req.id)
	}))
	defer server.Close()

	db, initial := setupRelayLoopErrorLogTestEnv(t, server.URL+"/102")
	require.NoError(t, db.AutoMigrate(&model.Task{}, &model.MediaRelayObject{}, &model.MediaDailyTraffic{}, &model.MediaTrafficOverride{}, &model.QuotaData{}, &model.Option{}))
	t.Setenv("IMAGE_ARTIFACT_DIR", t.TempDir())
	channelrouting.ResetForTest()
	t.Cleanup(channelrouting.ResetForTest)
	oldInterval, oldWait := service.UpstreamImagePollInterval, waitForRateLimitBackoff
	oldPrices, oldLog := ratio_setting.ModelPrice2JSONString(), common.LogConsumeEnabled
	oldBatch, oldExport := common.BatchUpdateEnabled, common.DataExportEnabled
	t.Cleanup(func() {
		service.UpstreamImagePollInterval, waitForRateLimitBackoff = oldInterval, oldWait
		common.LogConsumeEnabled, common.BatchUpdateEnabled, common.DataExportEnabled = oldLog, oldBatch, oldExport
		require.NoError(t, ratio_setting.UpdateModelPriceByJSONString(oldPrices))
	})
	common.LogConsumeEnabled, common.BatchUpdateEnabled, common.DataExportEnabled = true, false, false
	common.RetryTimes, common.RelayRetryMaxElapsed = 2, 180
	service.UpstreamImagePollInterval = 0
	waitForRateLimitBackoff = func(context.Context, time.Duration) error {
		t.Error("switching to a fresh channel must not wait on the previous channel's backoff")
		return nil
	}
	require.NoError(t, ratio_setting.UpdateModelPriceByJSONString(`{"gpt-image-2.5-sunburst":0.04,"grok-imagine-image-2.0":0.06,"seedream-5.0-pro":0.02}`))
	channels := map[int]*model.Channel{initial.Id: initial}
	for _, req := range requests {
		for _, id := range []int{req.primary, req.primary + 1} {
			if channels[id] != nil {
				continue
			}
			ch := *initial
			ch.Id, ch.Name, ch.Models = id, fmt.Sprintf("%s-%d", req.model, id), req.model
			ch.BaseURL = common.GetPointer(server.URL + "/" + strconv.Itoa(id))
			if req.model == grok {
				ch.Type = constant.ChannelTypeXai
			}
			if id != req.primary {
				ch.Priority = common.GetPointer(int64(10))
			}
			require.NoError(t, db.Create(&ch).Error)
			require.NoError(t, ch.AddAbilities(db))
			channels[id] = &ch
		}
		require.NoError(t, db.Create(&model.User{Id: req.userID, Username: req.id, AffCode: req.id, Group: "default", Quota: balance, Status: common.UserStatusEnabled}).Error)
		require.NoError(t, db.Create(&model.Token{Id: req.tokenID, UserId: req.userID, Key: req.id, Name: req.id, Group: "测试", Status: common.TokenStatusEnabled, RemainQuota: balance}).Error)
	}
	model.InitChannelCache()
	var submit []func()
	for _, req := range requests {
		c, rec := newRelayImageEditContext(t, deadline, channels[req.primary])
		req.response = rec
		c.Set(common.RequestIdKey, req.id)
		c.Set("id", req.userID)
		c.Set("username", req.id)
		c.Set("token_id", req.tokenID)
		c.Set("token_key", req.id)
		c.Set("token_name", req.id)
		c.Set("token_unlimited_quota", false)
		c.Set("original_model", req.model)
		body := fmt.Sprintf(`{"model":%q,"prompt":%q,"n":1,"response_format":"b64_json"}`, req.model, req.id)
		c.Request.Body, c.Request.ContentLength = io.NopCloser(strings.NewReader(body)), int64(len(body))
		submit = append(submit, func() {
			defer common.CleanupBodyStorage(c)
			if req.async {
				c.Request.Header.Set("X-Async", "true")
				RelayAsyncImage(c)
				return
			}
			Relay(c, types.RelayFormatOpenAIImage)
		})
	}
	var wg sync.WaitGroup
	for _, run := range submit {
		wg.Go(run)
	}
	wg.Wait()
	require.NoError(t, ShutdownAsyncImageTasks(deadline))
	require.NoError(t, service.WaitPendingBillingRefunds(deadline))
	assert.Zero(t, remaining.Load())
	assert.Zero(t, replacements.Load())
	for _, req := range requests {
		t.Run(req.id, func(t *testing.T) {
			req.checkResult(t)
			var user model.User
			var token model.Token
			require.NoError(t, db.First(&user, req.userID).Error)
			require.NoError(t, db.First(&token, req.tokenID).Error)
			assert.Equal(t, req.wantQuota, balance-user.Quota)
			assert.Equal(t, req.wantQuota, user.UsedQuota)
			assert.Equal(t, req.wantQuota, balance-token.RemainQuota)
			assert.Equal(t, req.wantQuota, token.UsedQuota)
			if req.wantQuota == 0 {
				assert.Zero(t, user.RequestCount)
			} else {
				assert.Equal(t, 1, user.RequestCount)
			}
		})
	}
}

func (req *imageFailoverRequest) poll(t *testing.T, w http.ResponseWriter) {
	n := req.polls.Add(1)
	if !assert.LessOrEqual(t, n, req.wantPolls, req.id) {
		w.WriteHeader(http.StatusNotFound)
		return
	}
	var task model.Task
	assert.NoError(t, model.DB.Where("user_id = ?", req.userID).First(&task).Error)
	assert.EqualValues(t, model.TaskStatusInProgress, task.Status)
	assert.Equal(t, req.primary, task.ChannelId)
	assert.Equal(t, "job-"+req.id, task.PrivateData.UpstreamTaskID)
	switch req.job {
	case "hold":
		w.WriteHeader(http.StatusForbidden)
		_, _ = io.WriteString(w, `{"error":{"message":"worker status unavailable"}}`)
	case "failed":
		if n == 1 {
			_, _ = io.WriteString(w, `{"status":"running","progress":55}`)
			return
		}
		assert.Equal(t, "55%", task.Progress)
		_, _ = fmt.Fprintf(w, `{"task_id":"job-%s","status":"failed","error":{"message":"worker unavailable %s","code":"capacity_exhausted"}}`, req.id, req.id)
	case "recover":
		if n == 1 {
			w.WriteHeader(http.StatusTooManyRequests)
			_, _ = io.WriteString(w, `{"error":{"message":"worker query throttled"}}`)
			return
		}
		_, _ = fmt.Fprintf(w, `{"task_id":"job-%s","status":"completed","response":{"data":[{"b64_json":%q}]}}`, req.id, req.image)
	}
}

func (req *imageFailoverRequest) checkResult(t *testing.T) {
	t.Helper()
	assert.EqualValues(t, 1, req.submits.Load())
	assert.Equal(t, req.wantPolls, req.polls.Load())
	channel := req.primary
	route := []string{strconv.Itoa(channel)}
	if req.wantBackup {
		channel++
		route = append(route, strconv.Itoa(channel))
		assert.EqualValues(t, 1, req.backups.Load())
	} else {
		assert.Zero(t, req.backups.Load())
	}
	rec := req.response
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	var taskID string
	if req.async {
		var ack struct {
			TaskID  string `json:"task_id"`
			PollURL string `json:"poll_url"`
			Status  string
			Model   string
		}
		require.NoError(t, common.Unmarshal(rec.Body.Bytes(), &ack))
		require.NotEmpty(t, ack.TaskID)
		taskID = ack.TaskID
		assert.Equal(t, "queued", ack.Status)
		assert.Equal(t, req.model, ack.Model)
		assert.Equal(t, "/v1/images/tasks/"+taskID, ack.PollURL)
		rec = httptest.NewRecorder()
		c, _ := gin.CreateTestContext(rec)
		c.Request = httptest.NewRequest(http.MethodGet, ack.PollURL+"?response_format=b64_json", nil)
		c.Params = gin.Params{{Key: "task_id", Value: taskID}}
		c.Set("id", req.userID)
		c.Set("token_id", req.tokenID)
		GetOpenAIImageTask(c)
		require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	} else if req.job != "" {
		taskID = "img_" + req.id
	}
	var result struct {
		TaskID string `json:"task_id"`
		Status string
		Data   []struct {
			Image string `json:"b64_json"`
		}
	}
	require.NoError(t, common.Unmarshal(rec.Body.Bytes(), &result))
	wantStatus, wantLog := model.TaskStatus(model.TaskStatusSuccess), model.LogTypeConsume
	if req.async {
		assert.Equal(t, taskID, result.TaskID)
	}
	if req.job == "hold" {
		wantStatus, wantLog = model.TaskStatusFailure, model.LogTypeError
		assert.Equal(t, "failed", result.Status)
		assert.Empty(t, result.Data)
	} else {
		if req.async {
			assert.Equal(t, "completed", result.Status)
		}
		require.Len(t, result.Data, 1)
		assert.Equal(t, req.image, result.Data[0].Image)
	}
	var tasks []model.Task
	require.NoError(t, model.DB.Where("user_id = ?", req.userID).Find(&tasks).Error)
	if taskID != "" {
		require.Len(t, tasks, 1)
		task := tasks[0]
		assert.Equal(t, taskID, task.TaskID)
		assert.Equal(t, req.model, task.Properties.OriginModelName)
		assert.Equal(t, req.tokenID, task.PrivateData.TokenId)
		require.NotNil(t, task.PrivateData.Execution)
		assert.Equal(t, req.id, task.PrivateData.Execution.RequestID)
		assert.Equal(t, channel, task.ChannelId)
		assert.Equal(t, wantStatus, task.Status)
		assert.Equal(t, req.wantQuota, task.Quota)
		if req.wantBackup {
			assert.Empty(t, task.PrivateData.UpstreamTaskID)
		}
	} else {
		assert.Empty(t, tasks)
	}
	var logs []model.Log
	require.NoError(t, model.LOG_DB.Where("request_id = ?", req.id).Find(&logs).Error)
	require.Len(t, logs, 1)
	entry := logs[0]
	assert.Equal(t, wantLog, entry.Type)
	assert.Equal(t, req.model, entry.ModelName)
	assert.Equal(t, req.userID, entry.UserId)
	assert.Equal(t, req.tokenID, entry.TokenId)
	assert.Equal(t, channel, entry.ChannelId)
	assert.Equal(t, fmt.Sprintf("up-%d-%s", channel, req.id), entry.UpstreamRequestId)
	assert.Equal(t, req.wantQuota, entry.Quota)
	assert.NotContains(t, entry.Other, "private-marker")
	var details struct {
		Admin struct {
			Channels []string              `json:"use_channel"`
			Policy   []service.PolicyEvent `json:"request_policy"`
		} `json:"admin_info"`
	}
	require.NoError(t, common.UnmarshalJsonStr(entry.Other, &details))
	assert.Equal(t, route, details.Admin.Channels)
	if req.id == "gpt-balance" || req.id == "seedream-quota" {
		assert.Contains(t, entry.Other, "upstream_budget_exhausted")
	}
	var decisions []string
	for _, event := range details.Admin.Policy {
		if event.UpstreamTaskID != "" {
			assert.Equal(t, "job-"+req.id, event.UpstreamTaskID)
		}
		switch event.Decision.Action {
		case "failure":
			assert.Equal(t, req.primary, event.ChannelID)
			status := req.firstStatus
			if status == http.StatusAccepted {
				status = http.StatusBadGateway
			}
			assert.Equal(t, status, event.Status)
		case "success":
			assert.Equal(t, channel, event.ChannelID)
		case "image_task", "poll_retry":
			assert.Equal(t, req.primary, event.ChannelID)
			assert.Equal(t, "job-"+req.id, event.UpstreamTaskID)
			decisions = append(decisions, event.Decision.Reason)
			continue
		}
		decisions = append(decisions, event.Decision.Action)
	}
	switch req.job {
	case "hold":
		assert.Equal(t, []string{"attempt", "accepted", "failed", "failure", "stop"}, decisions)
		assert.Contains(t, entry.Other, "image_retry_blocked")
	case "failed":
		assert.Equal(t, []string{"attempt", "accepted", "progress", "failed", "failure", "retry", "attempt", "success"}, decisions)
		assert.Contains(t, entry.Other, "capacity_exhausted")
	case "recover":
		assert.Equal(t, []string{"attempt", "accepted", "query_unavailable", "query_recovered", "completed", "success"}, decisions)
	default:
		assert.Equal(t, []string{"attempt", "failure", "retry", "attempt", "success"}, decisions)
	}
	public, total, err := model.GetUserLogs(req.userID, model.LogFilter{}, 0, 10)
	require.NoError(t, err)
	require.EqualValues(t, 1, total)
	require.Len(t, public, 1)
	assert.Equal(t, req.id, public[0].RequestId)
	assert.Zero(t, public[0].ChannelId)
	assert.Empty(t, public[0].UpstreamRequestId)
	if taskID != "" {
		assert.Contains(t, public[0].Other, taskID)
	}
	visible := req.response.Body.String() + rec.Body.String() + public[0].Other + public[0].Content
	for _, internal := range []string{"admin_info", "request_policy", "worker", "private-marker", "job-", "capacity_exhausted", "upstream_task_id", "insufficient_quota", "upstream_budget_exhausted", "Billing quota exhausted"} {
		assert.NotContains(t, visible, internal)
	}
}
