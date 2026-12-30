package router

import (
	"bytes"
	"context"
	"encoding/hex"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/middleware"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/service"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"github.com/QuantumNous/new-api/setting/ratio_setting"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"github.com/tidwall/gjson"
)

const (
	speechPath   = "/v1/audio/speech"
	speechID     = "tts_0123456789abcdef0123456789abcdef"
	speechHeader = "X-MagiRouter-Speech-Id"
	speechBody   = `{"model":"` + relayTestModel + `","input":"A long enough sentence to test the charge after a disconnected request.","voice":"alloy"}`
)

var speechAudio = bytes.Repeat([]byte{0xff, 0xfb, 0x90, 0x64, 0x00, 0x0f, 0xf0, 0x00}, 512)

func speechGateway(t *testing.T, channelType int) (*relayHarness, *gin.Engine) {
	t.Helper()
	t.Setenv("IMAGE_ARTIFACT_DIR", t.TempDir())
	h := newRelayHarness(t)
	require.NoError(t, model.DB.AutoMigrate(&model.MediaDailyTraffic{}, &model.MediaRelayObject{}, &model.MediaTrafficOverride{}))
	quota := operation_setting.GetQuotaSetting()
	trust, retry, logErrors := quota.TrustQuotaUSD, common.RetryTimes, constant.ErrorLogEnabled
	countTokens, multiplier := constant.CountToken, quota.PreConsumeMultiplier
	quota.TrustQuotaUSD, common.RetryTimes, constant.ErrorLogEnabled, constant.CountToken = 0, 2, true, true
	// The short fixture rounds to a zero reservation at the normal price.
	// Force a nonzero hold, then verify both settlement and full reversal.
	quota.PreConsumeMultiplier = 50
	t.Cleanup(func() {
		quota.PreConsumeMultiplier = multiplier
		quota.TrustQuotaUSD, common.RetryTimes, constant.ErrorLogEnabled, constant.CountToken = trust, retry, logErrors, countTokens
	})
	h.install(t, h.newChannel(channelType, "local-speech-test"))
	engine := gin.New()
	engine.Use(middleware.RequestId())
	SetRelayRouter(engine)
	return h, engine
}

func speechRequest(ctx context.Context, engine *gin.Engine, key, path, id, body string) *httptest.ResponseRecorder {
	method := http.MethodGet
	if body != "" {
		method = http.MethodPost
	}
	req := httptest.NewRequestWithContext(ctx, method, path, strings.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	if key != "" {
		req.Header.Set("Authorization", "Bearer "+key)
	}
	if id != "" {
		req.Header.Set(speechHeader, id)
	}
	rec := httptest.NewRecorder()
	engine.ServeHTTP(rec, req)
	return rec
}

func miniMaxSpeechReply(w http.ResponseWriter) {
	w.Header().Set("Content-Type", "application/json")
	_, _ = io.WriteString(w, `{"base_resp":{"status_code":0},"extra_info":{"usage_characters":67},"data":{"audio":"`+hex.EncodeToString(speechAudio)+`"}}`)
}

func TestSpeechKazangMiniMaxDisconnect(t *testing.T) {
	const name = "minimax-speech-2.8-hd"
	const payload = `{"model":"` + name + `","input":"离线验证语音断线后能否取回原文件。","voice":"voice-01","response_format":"mp3"}`
	previous := ratio_setting.ModelRatio2JSONString()
	t.Cleanup(func() { require.NoError(t, ratio_setting.UpdateModelRatioByJSONString(previous)) })
	h, engine := speechGateway(t, constant.ChannelTypeOpenAI)
	require.NoError(t, ratio_setting.UpdateModelRatioByJSONString(`{"`+name+`":1}`))
	ch := h.pluginChannel("relay-kazang-audio", "local-speech-test")
	ch.Models = name
	h.install(t, ch)
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	h.upstream.respond = func(w http.ResponseWriter, _ int, request capturedRequest) {
		assert.Equal(t, speechPath, request.URL)
		assert.JSONEq(t, payload, request.Body)
		assert.Empty(t, request.Header.Get(speechHeader))
		cancel()
		w.Header().Set("Content-Type", "audio/mpeg")
		_, _ = w.Write(speechAudio)
	}
	speechRequest(ctx, engine, relayTestToken, speechPath, speechID, payload)
	h.waitIdle(t)
	require.Len(t, h.upstream.captured(), 1)
	var consume []model.Log
	require.NoError(t, model.LOG_DB.Where("type = ?", model.LogTypeConsume).Find(&consume).Error)
	require.Len(t, consume, 1)
	require.Positive(t, consume[0].Quota)
	assert.Equal(t, speechID, gjson.Get(consume[0].Other, "recovered_task_id").String())
	assert.Equal(t, "recoverable", gjson.Get(consume[0].Other, "speech_delivery").String())
	replay := speechRequest(t.Context(), engine, relayTestToken, speechPath+"/tasks/"+speechID+"/content", "", "")
	require.Equal(t, http.StatusOK, replay.Code, replay.Body.String())
	assert.Equal(t, speechAudio, replay.Body.Bytes())
	assert.Len(t, h.upstream.captured(), 1)
}

func TestSpeechRecoveredPerCallPrice(t *testing.T) {
	previous := ratio_setting.ModelPrice2JSONString()
	t.Cleanup(func() { require.NoError(t, ratio_setting.UpdateModelPriceByJSONString(previous)) })
	h, engine := speechGateway(t, constant.ChannelTypeOpenAI)
	require.NoError(t, ratio_setting.UpdateModelPriceByJSONString(`{"`+relayTestModel+`":0.01}`))
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	h.upstream.respond = func(w http.ResponseWriter, _ int, _ capturedRequest) {
		cancel()
		w.Header().Set("Content-Type", "audio/pcm")
		_, _ = w.Write(bytes.Repeat([]byte{0, 1}, 24000))
	}
	payload := strings.TrimSuffix(speechBody, "}") + `,"response_format":"pcm"}`
	speechRequest(ctx, engine, relayTestToken, speechPath, speechID, payload)
	h.waitIdle(t)
	require.Len(t, h.upstream.captured(), 1)
	var consume []model.Log
	require.NoError(t, model.LOG_DB.Where("type = ?", model.LogTypeConsume).Find(&consume).Error)
	require.Len(t, consume, 1)
	assert.Equal(t, common.QuotaRound(0.01*common.QuotaPerUnit), consume[0].Quota)
	assert.Equal(t, speechID, gjson.Get(consume[0].Other, "recovered_task_id").String())
}

func TestSpeechRecoveryAfterDisconnect(t *testing.T) {
	for _, tc := range []struct {
		name       string
		id         string
		disconnect bool
	}{
		{"legacy disconnected", "", true},
		{"client id disconnected", speechID, true},
		{"client id delivered", speechID, false},
		{"legacy delivered", "", false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			h, engine := speechGateway(t, constant.ChannelTypeMiniMax)
			ctx, cancel := context.WithCancel(t.Context())
			defer cancel()
			h.upstream.respond = func(w http.ResponseWriter, _ int, _ capturedRequest) {
				if tc.disconnect {
					cancel()
				}
				miniMaxSpeechReply(w)
			}
			rec := speechRequest(ctx, engine, relayTestToken, speechPath, tc.id, speechBody)
			h.waitIdle(t)
			var logs []model.Log
			require.NoError(t, model.LOG_DB.Where("type = ?", model.LogTypeConsume).Find(&logs).Error)
			require.Len(t, logs, 1)
			assert.Positive(t, logs[0].Quota)
			assert.Equal(t, tc.disconnect, gjson.Get(logs[0].Other, "client_disconnected").Bool())
			if !tc.disconnect {
				require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
				assert.Equal(t, speechAudio, rec.Body.Bytes())
				if tc.id == "" {
					assert.Empty(t, gjson.Get(logs[0].Other, "recovered_task_id").String())
					return
				}
			}
			id := gjson.Get(logs[0].Other, "speech_task_id").String()
			require.Regexp(t, `^tts_[a-f0-9]{32}$`, id)
			if tc.disconnect {
				assert.Equal(t, id, gjson.Get(logs[0].Other, "recovered_task_id").String())
			}
			if tc.id != "" {
				assert.Equal(t, tc.id, id)
				assert.Equal(t, id, rec.Header().Get(speechHeader))
				duplicate := speechRequest(t.Context(), engine, relayTestToken, speechPath, id, speechBody)
				assert.Equal(t, http.StatusConflict, duplicate.Code)
			}
			path := speechPath + "/tasks/" + id
			status := speechRequest(t.Context(), engine, relayTestToken, path, "", "")
			require.Equal(t, http.StatusOK, status.Code, status.Body.String())
			assert.Equal(t, "completed", gjson.Get(status.Body.String(), "status").String())
			assert.Equal(t, "completed", gjson.Get(status.Body.String(), "upstream_status").String())
			assert.True(t, gjson.Get(status.Body.String(), "recoverable").Bool())
			assert.Equal(t, id, status.Header().Get(speechHeader))
			assert.Equal(t, relayTestModel, status.Header().Get("X-MagiRouter-Model"))
			assert.Equal(t, strconv.Itoa(logs[0].Quota), status.Header().Get("X-MagiRouter-Quota"))
			assert.Equal(t, path+"/content", gjson.Get(status.Body.String(), "content_url").String())
			assert.Greater(t, gjson.Get(status.Body.String(), "expires_at").Int(), time.Now().Add(23*time.Hour).Unix())
			assert.NotContains(t, status.Body.String(), "local-speech-test")
			assert.NotContains(t, status.Body.String(), "sentence")
			assert.NotContains(t, status.Body.String(), "sync.")
			for range 2 {
				download := speechRequest(t.Context(), engine, relayTestToken, path+"/content", "", "")
				require.Equal(t, http.StatusOK, download.Code, download.Body.String())
				assert.Equal(t, "private, no-store", download.Header().Get("Cache-Control"))
				assert.Equal(t, "audio/mpeg", download.Header().Get("Content-Type"))
				assert.Equal(t, speechAudio, download.Body.Bytes())
			}
			h.waitIdle(t)
			require.Len(t, h.upstream.captured(), 1)
			assert.Empty(t, h.upstream.captured()[0].Header.Get(speechHeader))
			var token model.Token
			require.NoError(t, model.DB.First(&token, h.tokenID).Error)
			assert.Equal(t, logs[0].Quota, token.UsedQuota)
			var user model.User
			require.NoError(t, model.DB.First(&user, h.userID).Error)
			assert.Equal(t, 100_000_000-logs[0].Quota, user.Quota)
			var task model.Task
			require.NoError(t, model.DB.Where("task_id = ?", id).First(&task).Error)
			assert.Equal(t, logs[0].Quota, task.Quota)
			var traffic model.MediaDailyTraffic
			require.NoError(t, model.DB.Where("user_id = ?", h.userID).First(&traffic).Error)
			assert.EqualValues(t, len(speechAudio)*2, traffic.DownloadBytes)
		})
	}
}

func TestSpeechUndeliveredRefundAndNoRetry(t *testing.T) {
	for _, mode := range []string{"storage failure after disconnect", "empty reply", "truncated reply", "JSON error", "invalid audio", "bare signature", "ambiguous gateway timeout"} {
		t.Run(mode, func(t *testing.T) {
			h, engine := speechGateway(t, constant.ChannelTypeOpenAI)
			ctx, cancel := context.WithCancel(t.Context())
			defer cancel()
			if mode == "storage failure after disconnect" {
				badDir := filepath.Join(t.TempDir(), "not-a-directory")
				require.NoError(t, os.WriteFile(badDir, []byte("fixture"), 0o600))
				t.Setenv("IMAGE_ARTIFACT_DIR", badDir)
			}
			h.upstream.respond = func(w http.ResponseWriter, _ int, _ capturedRequest) {
				var pending model.Task
				assert.NoError(t, model.DB.Where("task_id = ?", speechID).First(&pending).Error)
				assert.Positive(t, pending.Quota)
				w.Header().Set("Content-Type", "audio/mpeg")
				switch mode {
				case "ambiguous gateway timeout":
					w.WriteHeader(524)
				case "storage failure after disconnect":
					cancel()
					_, _ = w.Write(speechAudio)
				case "truncated reply":
					w.Header().Set("Content-Length", "10000")
					_, _ = w.Write(speechAudio)
				case "JSON error":
					w.Header().Set("Content-Type", "application/json")
					_, _ = io.WriteString(w, `{"error":"no audio"}`)
				case "invalid audio":
					_, _ = io.WriteString(w, `<html>upstream unavailable</html>`)
				case "bare signature":
					_, _ = io.WriteString(w, "ID3")
				}
			}
			rec := speechRequest(ctx, engine, relayTestToken, speechPath, speechID, speechBody)
			require.NoError(t, service.WaitPendingBillingRefunds(t.Context()))
			h.waitIdle(t)
			assert.GreaterOrEqual(t, rec.Code, 400)
			assert.False(t, bytes.Contains(rec.Body.Bytes(), speechAudio))
			require.Len(t, h.upstream.captured(), 1)
			var user model.User
			require.NoError(t, model.DB.First(&user, h.userID).Error)
			assert.Equal(t, 100_000_000, user.Quota)
			var token model.Token
			require.NoError(t, model.DB.First(&token, h.tokenID).Error)
			assert.Equal(t, 100_000_000, token.RemainQuota)
			assert.Zero(t, token.UsedQuota)
			var count int64
			require.NoError(t, model.LOG_DB.Model(&model.Log{}).Where("type = ?", model.LogTypeConsume).Count(&count).Error)
			assert.Zero(t, count)
			status := speechRequest(t.Context(), engine, relayTestToken, speechPath+"/tasks/"+speechID, "", "")
			require.Equal(t, http.StatusOK, status.Code, status.Body.String())
			assert.Equal(t, "failed", gjson.Get(status.Body.String(), "status").String())
			assert.False(t, gjson.Get(status.Body.String(), "recoverable").Bool())
			assert.Empty(t, status.Header().Get("X-MagiRouter-Quota"))
			assert.Empty(t, gjson.Get(status.Body.String(), "content_url").String())
			if mode == "storage failure after disconnect" {
				assert.Equal(t, "completed", gjson.Get(status.Body.String(), "upstream_status").String())
			}
			if mode == "ambiguous gateway timeout" {
				assert.Equal(t, "unknown", gjson.Get(status.Body.String(), "upstream_status").String())
			}
			assert.Equal(t, http.StatusConflict, speechRequest(t.Context(), engine, relayTestToken, speechPath, speechID, speechBody).Code)
			assert.Len(t, h.upstream.captured(), 1)
		})
	}
}

func TestSpeechUnusableProviderURL(t *testing.T) {
	h, engine := speechGateway(t, constant.ChannelTypeMiniMax)
	h.upstream.respond = func(w http.ResponseWriter, _ int, _ capturedRequest) {
		w.Header().Set("Content-Type", "application/json")
		_, _ = io.WriteString(w, `{"base_resp":{"status_code":0},"data":{"audio":"http://example.invalid/audio?access=private-marker"}}`)
	}
	rec := speechRequest(t.Context(), engine, relayTestToken, speechPath, speechID, speechBody)
	h.waitIdle(t)
	require.Equal(t, http.StatusBadGateway, rec.Code)
	assert.Empty(t, rec.Header().Get("Location"))
	assert.NotContains(t, rec.Body.String(), "private-marker")
	require.Len(t, h.upstream.captured(), 1)
	status := speechRequest(t.Context(), engine, relayTestToken, speechPath+"/tasks/"+speechID, "", "")
	assert.Equal(t, "completed", gjson.Get(status.Body.String(), "upstream_status").String())
	assert.Equal(t, "failed", gjson.Get(status.Body.String(), "status").String())
	assert.NotContains(t, status.Body.String(), "private-marker")
	var token model.Token
	require.NoError(t, model.DB.First(&token, h.tokenID).Error)
	assert.Equal(t, 100_000_000, token.RemainQuota)
}

func TestSpeechStorageOptOutAndSubmissionFailure(t *testing.T) {
	h, engine := speechGateway(t, constant.ChannelTypeMiniMax)
	h.upstream.respond = func(w http.ResponseWriter, _ int, _ capturedRequest) { miniMaxSpeechReply(w) }
	noStore := strings.TrimSuffix(speechBody, "}") + `,"store":false}`
	rec := speechRequest(t.Context(), engine, relayTestToken, speechPath, "", noStore)
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	require.Equal(t, speechAudio, rec.Body.Bytes())
	var count int64
	require.NoError(t, model.DB.Model(&model.Task{}).Count(&count).Error)
	assert.Zero(t, count)
	var before model.User
	require.NoError(t, model.DB.First(&before, h.userID).Error)
	assert.Less(t, before.Quota, 100_000_000)
	require.NoError(t, model.DB.Model(&model.Token{}).Where("id = ?", h.tokenID).Update("remain_quota", 1).Error)
	failed := speechRequest(t.Context(), engine, relayTestToken, speechPath, speechID, speechBody)
	assert.Equal(t, http.StatusForbidden, failed.Code)
	require.Len(t, h.upstream.captured(), 1)
	status := speechRequest(t.Context(), engine, relayTestToken, speechPath+"/tasks/"+speechID, "", "")
	require.Equal(t, http.StatusOK, status.Code)
	assert.Equal(t, "failed", gjson.Get(status.Body.String(), "status").String())
	assert.Equal(t, "not_sent", gjson.Get(status.Body.String(), "upstream_status").String())
	var after model.User
	require.NoError(t, model.DB.First(&after, h.userID).Error)
	assert.Equal(t, before.Quota, after.Quota)
}

func TestSpeechLateSuccessAfterTimeoutRefund(t *testing.T) {
	h, engine := speechGateway(t, constant.ChannelTypeMiniMax)
	prevTimeout, prevAdaptor := constant.TaskTimeoutMinutes, service.GetTaskAdaptorFunc
	constant.TaskTimeoutMinutes = 0
	service.GetTaskAdaptorFunc = func(platform constant.TaskPlatform) service.TaskPollingAdaptor {
		t.Errorf("unexpected provider poll for %s", platform)
		return nil
	}
	t.Cleanup(func() { constant.TaskTimeoutMinutes, service.GetTaskAdaptorFunc = prevTimeout, prevAdaptor })
	h.upstream.respond = func(w http.ResponseWriter, _ int, _ capturedRequest) {
		var pending model.Task
		assert.NoError(t, model.DB.Where("task_id = ?", speechID).First(&pending).Error)
		assert.Positive(t, pending.Quota)
		assert.NoError(t, model.DB.Model(&pending).Update("submit_time", time.Now().Add(-time.Hour).Unix()).Error)
		for range 2 {
			service.RunTaskPollingOnce(t.Context(), nil)
		}
		miniMaxSpeechReply(w)
	}
	rec := speechRequest(t.Context(), engine, relayTestToken, speechPath, speechID, speechBody)
	h.waitIdle(t)
	assert.Equal(t, http.StatusServiceUnavailable, rec.Code)
	assert.Len(t, h.upstream.captured(), 1)
	var user model.User
	require.NoError(t, model.DB.First(&user, h.userID).Error)
	assert.Equal(t, 100_000_000, user.Quota)
	assert.Zero(t, user.UsedQuota)
	var token model.Token
	require.NoError(t, model.DB.First(&token, h.tokenID).Error)
	assert.Equal(t, 100_000_000, token.RemainQuota)
	assert.Zero(t, token.UsedQuota)
	var logs []model.Log
	require.NoError(t, model.LOG_DB.Where("type IN ?", []int{model.LogTypeRefund, model.LogTypeConsume}).Find(&logs).Error)
	require.Len(t, logs, 1)
	assert.Equal(t, model.LogTypeRefund, logs[0].Type)
	files, err := os.ReadDir(service.ResolveImageArtifactDir())
	require.NoError(t, err)
	assert.Empty(t, files)
	assert.Equal(t, http.StatusConflict, speechRequest(t.Context(), engine, relayTestToken, speechPath+"/tasks/"+speechID+"/content", "", "").Code)
}

type speechShortWrite struct{ *httptest.ResponseRecorder }

func (w speechShortWrite) Write(body []byte) (int, error) {
	_, _ = w.ResponseRecorder.Write(body[:len(body)/2])
	return len(body) / 2, io.ErrShortWrite
}

func TestSpeechShortWriteRecovery(t *testing.T) {
	h, engine := speechGateway(t, constant.ChannelTypeOpenAI)
	h.upstream.respond = func(w http.ResponseWriter, _ int, _ capturedRequest) {
		w.Header().Set("Content-Type", "audio/mpeg")
		_, _ = w.Write(speechAudio)
	}
	req := httptest.NewRequest(http.MethodPost, speechPath, strings.NewReader(speechBody))
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Authorization", "Bearer "+relayTestToken)
	failedWrite := speechShortWrite{httptest.NewRecorder()}
	engine.ServeHTTP(failedWrite, req)
	h.waitIdle(t)
	require.Equal(t, len(speechAudio)/2, failedWrite.Body.Len())
	var log model.Log
	require.NoError(t, model.LOG_DB.Where("type = ?", model.LogTypeConsume).First(&log).Error)
	assert.Positive(t, log.Quota)
	id := gjson.Get(log.Other, "recovered_task_id").String()
	require.NotEmpty(t, id)
	replay := speechRequest(t.Context(), engine, relayTestToken, speechPath+"/tasks/"+id+"/content", "", "")
	assert.Equal(t, speechAudio, replay.Body.Bytes())
	assert.Len(t, h.upstream.captured(), 1)
}

func TestSpeechRecoveryAccessAndPending(t *testing.T) {
	h, engine := speechGateway(t, constant.ChannelTypeMiniMax)
	path := speechPath + "/tasks/" + speechID
	for _, id := range []string{"not-an-id", strings.ToUpper(speechID), strings.Repeat("a", 200)} {
		assert.Equal(t, http.StatusBadRequest, speechRequest(t.Context(), engine, relayTestToken, speechPath, id, speechBody).Code)
	}
	for _, field := range []string{`"store":false`, `"stream":true`, `"stream_format":"sse"`} {
		assert.Equal(t, http.StatusBadRequest, speechRequest(t.Context(), engine, relayTestToken, speechPath, speechID, strings.TrimSuffix(speechBody, "}")+","+field+"}").Code)
	}
	require.Empty(t, h.upstream.captured())
	h.upstream.respond = func(w http.ResponseWriter, attempt int, _ capturedRequest) {
		if attempt == 1 {
			pending := speechRequest(t.Context(), engine, relayTestToken, path, "", "")
			assert.Equal(t, http.StatusOK, pending.Code)
			assert.Equal(t, "in_progress", gjson.Get(pending.Body.String(), "status").String())
			assert.Empty(t, pending.Header().Get("X-MagiRouter-Quota"))
			assert.Equal(t, http.StatusConflict, speechRequest(t.Context(), engine, relayTestToken, path+"/content", "", "").Code)
			assert.Empty(t, model.GetAllUnFinishSyncTasks(10))
			assert.Equal(t, http.StatusConflict, speechRequest(t.Context(), engine, relayTestToken, speechPath, speechID, speechBody).Code)
		}
		miniMaxSpeechReply(w)
	}
	rec := speechRequest(t.Context(), engine, relayTestToken, speechPath, speechID, speechBody)
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	h.waitIdle(t)
	require.Len(t, h.upstream.captured(), 1)
	peer := model.Token{UserId: h.userID, Key: "secondtestkey", RemainQuota: 100, Status: common.TokenStatusEnabled, ExpiredTime: -1}
	require.NoError(t, peer.Insert())
	foreign := model.User{Username: "speech-foreign", AffCode: "foreign", Status: common.UserStatusEnabled, Group: "default"}
	require.NoError(t, model.DB.Create(&foreign).Error)
	foreignToken := model.Token{UserId: foreign.Id, Key: "foreigntestkey", RemainQuota: 100, Status: common.TokenStatusEnabled, ExpiredTime: -1}
	require.NoError(t, foreignToken.Insert())
	for _, suffix := range []string{"", "/content"} {
		assert.Equal(t, http.StatusUnauthorized, speechRequest(t.Context(), engine, "", path+suffix, "", "").Code)
		assert.Equal(t, http.StatusNotFound, speechRequest(t.Context(), engine, peer.Key, path+suffix, "", "").Code)
		assert.Equal(t, http.StatusNotFound, speechRequest(t.Context(), engine, foreignToken.Key, path+suffix, "", "").Code)
		assert.Equal(t, http.StatusNotFound, speechRequest(t.Context(), engine, relayTestToken, speechPath+"/tasks/"+strings.ToUpper(speechID)+suffix, "", "").Code)
	}
	for _, tc := range []struct {
		fields map[string]any
		status int
	}{
		{map[string]any{"model_limits_enabled": true, "model_limits": "revoked"}, http.StatusNotFound},
		{map[string]any{"model_limits_enabled": false, "status": common.TokenStatusDisabled}, http.StatusUnauthorized},
		{map[string]any{"status": common.TokenStatusExhausted, "expired_time": 1}, http.StatusUnauthorized},
		{map[string]any{"status": common.TokenStatusExhausted, "expired_time": -1, "remain_quota": 0}, http.StatusOK},
	} {
		require.NoError(t, model.DB.Model(&model.Token{}).Where("id = ?", h.tokenID).Updates(tc.fields).Error)
		assert.Equal(t, tc.status, speechRequest(t.Context(), engine, relayTestToken, path+"/content", "", "").Code)
	}
	var task model.Task
	require.NoError(t, model.DB.Where("task_id = ?", speechID).First(&task).Error)
	var metadata map[string]any
	require.NoError(t, common.Unmarshal(task.Data, &metadata))
	// A retained file can be queried between its publication and settlement.
	// The hold is not a charge, even on a successful task.
	delete(metadata, "billing_settled")
	task.SetData(metadata)
	require.NoError(t, task.Update())
	unsettled := speechRequest(t.Context(), engine, relayTestToken, path, "", "")
	require.Equal(t, http.StatusOK, unsettled.Code)
	assert.Empty(t, unsettled.Header().Get("X-MagiRouter-Quota"))
	assert.True(t, gjson.Get(unsettled.Body.String(), "recoverable").Bool())
	metadata["expires_at"] = time.Now().Add(-time.Hour).Unix()
	task.SetData(metadata)
	require.NoError(t, task.Update())
	assert.Equal(t, http.StatusGone, speechRequest(t.Context(), engine, relayTestToken, path+"/content", "", "").Code)
}
