package controller

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/MoeForge/moego/base64"
	"github.com/MoeForge/moego/ojson"
	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/logger"
	"github.com/QuantumNous/new-api/model"
	relaychannel "github.com/QuantumNous/new-api/relay/channel"
	relaydto "github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/QuantumNous/new-api/service"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"github.com/QuantumNous/new-api/types"
	"github.com/bytedance/gopkg/util/gopool"
)

const (
	maxConcurrentTaskArtifactPersists = 4
	taskArtifactPersistTimeout        = 5 * time.Minute
	openAIImageArtifactPersistTimeout = 90 * time.Second
)

var (
	taskArtifactPersistSem      = make(chan struct{}, maxConcurrentTaskArtifactPersists)
	taskArtifactPersistInFlight sync.Map
)

func init() {
	service.PersistTaskArtifactsFunc = scheduleTaskArtifactPersistence
}

func scheduleTaskArtifactPersistence(task *model.Task) {
	if task == nil || strings.TrimSpace(task.TaskID) == "" || task.Status != model.TaskStatusSuccess || !task.ResultRetrievable() {
		return
	}
	if !service.GetTaskArtifactStore().Enabled() {
		return
	}
	if _, loaded := taskArtifactPersistInFlight.LoadOrStore(task.TaskID, struct{}{}); loaded {
		return
	}
	taskSnapshot := *task
	if len(task.Data) > 0 {
		taskSnapshot.Data = append([]byte(nil), task.Data...)
	}
	gopool.Go(func() {
		defer taskArtifactPersistInFlight.Delete(taskSnapshot.TaskID)
		taskArtifactPersistSem <- struct{}{}
		defer func() { <-taskArtifactPersistSem }()

		ctx, cancel := context.WithTimeout(context.Background(), taskArtifactPersistTimeout)
		defer cancel()
		persistTaskArtifactsNow(ctx, &taskSnapshot)
	})
}

func persistTaskArtifactsNow(ctx context.Context, task *model.Task) {
	store := service.GetTaskArtifactStore()
	if task == nil || !store.Enabled() || task.Status != model.TaskStatusSuccess || !task.ResultRetrievable() {
		return
	}
	if task.Platform == constant.TaskPlatformOpenAIImage {
		result, err := service.ParseOpenAIImageTaskResult(task)
		if err != nil || result == nil || len(result.Images) == 0 {
			return
		}
		if persistOpenAIImageTaskArtifacts(ctx, task, result) {
			task.SetData(result)
			if err := model.SaveTaskStoredArtifacts(task.TaskID, task.PrivateData.StoredArtifacts, ""); err != nil {
				logger.LogWarn(ctx, common.LogText("Failed to save stored image artifacts for task %s: %v", task.TaskID, err))
			}
			_ = model.DB.Model(&model.Task{}).Where("task_id = ?", task.TaskID).Update("data", task.Data).Error
		}
		return
	}

	cfg := operation_setting.GetMediaRelaySettingSnapshot()
	storedMap := make(map[string]*model.StoredTaskArtifact)
	updatedResultURL := ""

	if taskHasPluginExecution(task) {
		artifacts, err := projectTaskArtifacts(task)
		if err != nil || len(artifacts) == 0 {
			return
		}
		adaptor, err := initTaskArtifactAdaptor(task)
		if err != nil {
			logger.LogWarn(ctx, common.LogText("Skip persisting plugin artifacts for task %s: %v", task.TaskID, err))
			return
		}
		provider, ok := adaptor.(relaychannel.TaskContentRequestProvider)
		if !ok {
			return
		}
		for _, artifact := range artifacts {
			if existing, _ := store.Resolve(task, artifact.Key); existing != nil {
				if updatedResultURL == "" && (artifact.Type == "video" || artifact.Key == "video") && existing.PublicURL != "" {
					updatedResultURL = existing.PublicURL
				}
				continue
			}
			descriptor, reqErr := provider.BuildContentRequest(ctx, task, artifact.Key, relaychannel.TaskArtifactClientRequest{
				Method: http.MethodGet,
			})
			if reqErr != nil || descriptor == nil {
				if reqErr != nil {
					logger.LogWarn(ctx, common.LogText("Skip persisting artifact %s for task %s: %v", artifact.Key, task.TaskID, reqErr))
				}
				continue
			}
			if isManagedMediaRelayURL(cfg, descriptor.URL) {
				continue
			}
			ref, persistErr := downloadAndPersistTaskArtifact(ctx, task, descriptor, types.TaskArtifact{
				Key:      artifact.Key,
				Type:     artifact.Type,
				MimeType: artifact.MimeType,
			})
			if persistErr != nil {
				logger.LogWarn(ctx, common.LogText("Failed to persist artifact %s for task %s: %v", artifact.Key, task.TaskID, persistErr))
				continue
			}
			storedMap[artifact.Key] = storedRefToModel(ref)
			if updatedResultURL == "" && (artifact.Type == "video" || artifact.Key == "video") && ref.PublicURL != "" {
				updatedResultURL = ref.PublicURL
			}
		}
	} else {
		resultURL := strings.TrimSpace(task.GetResultURL())
		if resultURL == "" || isTaskMediaFallbackLoop(resultURL, task.TaskID) || isManagedMediaRelayURL(cfg, resultURL) {
			return
		}
		if existing, _ := store.Resolve(task, "video"); existing != nil {
			return
		}
		descriptor := &relaychannel.TaskContentRequest{
			URL:            resultURL,
			Method:         http.MethodGet,
			Credentialless: true,
		}
		ref, persistErr := downloadAndPersistTaskArtifact(ctx, task, descriptor, types.TaskArtifact{
			Key:  "video",
			Type: "video",
		})
		if persistErr != nil {
			logger.LogWarn(ctx, common.LogText("Failed to persist legacy artifact for task %s: %v", task.TaskID, persistErr))
			return
		}
		storedMap["video"] = storedRefToModel(ref)
		if ref.PublicURL != "" {
			updatedResultURL = ref.PublicURL
		}
	}

	if len(storedMap) == 0 {
		return
	}
	if err := model.SaveTaskStoredArtifacts(task.TaskID, storedMap, updatedResultURL); err != nil {
		logger.LogWarn(ctx, common.LogText("Failed to record persisted task artifacts for task %s: %v", task.TaskID, err))
		return
	}
	logger.LogInfo(ctx, common.LogText("Persisted %d artifact(s) for task %s to object storage", len(storedMap), task.TaskID))
}

// persistOpenAIImageTaskArtifacts uploads async OpenAI image results (both decoded
// local files and upstream temporary URLs) into the configured object storage bucket.
// It returns true if at least one image was persisted.
func persistOpenAIImageTaskArtifacts(parentCtx context.Context, task *model.Task, result *service.OpenAIImageTaskResult) bool {
	store := service.GetTaskArtifactStore()
	if task == nil || result == nil || len(result.Images) == 0 || !store.Enabled() {
		return false
	}
	ctx, cancel := context.WithTimeout(parentCtx, openAIImageArtifactPersistTimeout)
	defer cancel()

	cfg := operation_setting.GetMediaRelaySettingSnapshot()
	changed := false
	if task.PrivateData.StoredArtifacts == nil {
		task.PrivateData.StoredArtifacts = make(map[string]*model.StoredTaskArtifact, len(result.Images))
	}

	for i := range result.Images {
		img := &result.Images[i]
		if existing, _ := store.Resolve(task, img.Key); existing != nil {
			if existing.PublicURL != "" {
				img.URL = existing.PublicURL
			}
			continue
		}
		var (
			ref *service.StoredArtifactRef
			err error
		)
		if img.LocalFile != "" {
			raw, readErr := service.ReadLocalImageArtifact(img.LocalFile)
			if readErr != nil {
				logger.LogWarn(ctx, common.LogText("Failed to read local image artifact %s for task %s: %v", img.Key, task.TaskID, readErr))
				continue
			}
			ref, err = store.Persist(ctx, task, types.TaskArtifact{
				Key:      img.Key,
				Type:     "image",
				MimeType: img.MimeType,
			}, bytes.NewReader(raw))
			if err == nil && ref != nil {
				oldLocalFile := img.LocalFile
				img.LocalFile = ""
				if ref.PublicURL != "" {
					img.URL = ref.PublicURL
				}
				if ref.MimeType != "" {
					img.MimeType = ref.MimeType
				}
				task.PrivateData.StoredArtifacts[img.Key] = storedRefToModel(ref)
				service.RemoveLocalImageArtifact(oldLocalFile)
				if err := model.ReleaseLocalMediaStorage(task.UserId, oldLocalFile, time.Now()); err != nil {
					logger.LogWarn(ctx, common.LogText("Failed to release local storage for task %s: %v", task.TaskID, err))
				}
				changed = true
				continue
			}
		} else if img.URL != "" && !isManagedMediaRelayURL(cfg, img.URL) {
			descriptor := &relaychannel.TaskContentRequest{
				URL:            img.URL,
				Method:         http.MethodGet,
				Credentialless: true,
			}
			ref, err = downloadAndPersistTaskArtifact(ctx, task, descriptor, types.TaskArtifact{
				Key:      img.Key,
				Type:     "image",
				MimeType: img.MimeType,
			})
			if err == nil && ref != nil {
				if ref.PublicURL != "" {
					img.URL = ref.PublicURL
				}
				if ref.MimeType != "" {
					img.MimeType = ref.MimeType
				}
				task.PrivateData.StoredArtifacts[img.Key] = storedRefToModel(ref)
				changed = true
				continue
			}
		}
		if err != nil {
			logger.LogWarn(ctx, common.LogText("Failed to persist image artifact %s for task %s: %v", img.Key, task.TaskID, err))
		}
	}
	return changed
}

func storedRefToModel(ref *service.StoredArtifactRef) *model.StoredTaskArtifact {
	if ref == nil {
		return nil
	}
	return &model.StoredTaskArtifact{
		Backend:   ref.Backend,
		Bucket:    ref.Bucket,
		ObjectKey: ref.ObjectKey,
		PublicURL: ref.PublicURL,
		MimeType:  ref.MimeType,
		Size:      ref.Size,
		StoredAt:  time.Now().Unix(),
		ExpiresAt: ref.ExpiresAt,
	}
}

func isManagedMediaRelayURL(cfg operation_setting.MediaRelaySetting, rawURL string) bool {
	trimmed := strings.TrimSpace(rawURL)
	if _, managed := service.ExtractMediaRelayObjectKeyFromPublicURL(cfg, trimmed); managed {
		return true
	}
	if trimmed == "" || !strings.HasPrefix(trimmed, "http") {
		return false
	}
	target, err := url.Parse(trimmed)
	if err != nil || target == nil || target.Host == "" {
		return false
	}
	if publicURL, err := service.BuildMediaPublicURL(cfg, "probe"); err == nil {
		if parsed, parseErr := url.Parse(publicURL); parseErr == nil && parsed != nil && strings.EqualFold(parsed.Host, target.Host) {
			return true
		}
	}
	return false
}

func downloadAndPersistTaskArtifact(
	ctx context.Context,
	task *model.Task,
	descriptor *relaychannel.TaskContentRequest,
	artifact types.TaskArtifact,
) (*service.StoredArtifactRef, error) {
	if descriptor == nil {
		return nil, errors.New("empty artifact content descriptor")
	}
	rawURL := strings.TrimSpace(descriptor.URL)
	if rawURL == "" {
		return nil, errors.New("artifact URL is empty")
	}
	store := service.GetTaskArtifactStore()

	if strings.HasPrefix(rawURL, "data:") {
		reader, mimeType, err := decodeDataURLReader(rawURL)
		if err != nil {
			return nil, err
		}
		if artifact.MimeType == "" && mimeType != "" {
			artifact.MimeType = mimeType
		}
		return store.Persist(ctx, task, artifact, reader)
	}

	parsedURL, err := url.Parse(rawURL)
	if err != nil || parsedURL == nil || (parsedURL.Scheme != "http" && parsedURL.Scheme != "https") ||
		parsedURL.Host == "" || parsedURL.User != nil || parsedURL.Fragment != "" {
		return nil, errTaskMediaRequestRejected
	}
	if isTaskMediaFallbackLoop(rawURL, task.TaskID) {
		return nil, errTaskMediaRequestRejected
	}

	method := strings.ToUpper(strings.TrimSpace(descriptor.Method))
	if method == "" {
		method = http.MethodGet
	}
	if method != http.MethodGet && method != http.MethodPost {
		return nil, errTaskMediaRequestRejected
	}
	if len(descriptor.Body) > 1<<20 {
		return nil, errTaskMediaRequestRejected
	}
	if descriptor.Credentialless && (method != http.MethodGet || descriptor.Body != nil || len(descriptor.Headers) != 0) {
		return nil, errTaskMediaRequestRejected
	}

	var proxy string
	var channelSetting relaydto.ChannelSettings
	var trustedOrigin *url.URL
	if task.ChannelId > 0 {
		if channel, chErr := model.CacheGetChannel(task.ChannelId); chErr == nil && channel != nil {
			channelSetting = channel.GetSetting()
			proxy = strings.TrimSpace(channelSetting.Proxy)
			if taskHasPluginExecution(task) && !descriptor.Credentialless {
				baseURL := channel.GetBaseURL()
				if baseURL == "" {
					baseURL = constant.GetChannelBaseURL(channel.Type)
				}
				channelURL, parseErr := url.Parse(baseURL)
				if parseErr == nil && channelURL.User == nil && channelURL.Fragment == "" && sameTaskMediaOrigin(channelURL, parsedURL) {
					trustedOrigin = channelURL
				}
			}
		}
	}
	if trustedOrigin == nil {
		if err := validateTaskMediaURL(rawURL, proxy); err != nil {
			return nil, err
		}
	}

	client := service.GetSSRFProtectedHTTPClient()
	if trustedOrigin != nil || proxy != "" {
		client, err = service.GetHttpClientWithProxySettings(proxy, channelSetting)
		if err != nil {
			return nil, err
		}
	}
	if client == nil {
		client = http.DefaultClient
	}

	req, err := http.NewRequestWithContext(ctx, method, parsedURL.String(), bytes.NewReader(descriptor.Body))
	if err != nil {
		return nil, err
	}
	if err := applyTaskMediaRequestHeaders(req.Header, descriptor.Headers); err != nil {
		return nil, err
	}

	client = taskMediaRedirectClient(client, proxy, nil, nil, descriptor.Credentialless, trustedOrigin)
	clientWithoutBodyTimeout := *client
	clientWithoutBodyTimeout.Timeout = 0
	resp, err := doTaskMediaRequest(&clientWithoutBodyTimeout, req, taskMediaResponseHeaderTimeout)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("upstream returned HTTP %d", resp.StatusCode)
	}

	if len(descriptor.ContentPath) > 0 {
		reader, mimeType, extractErr := extractContentPathReader(resp.Body, descriptor)
		if extractErr != nil {
			return nil, extractErr
		}
		if artifact.MimeType == "" && mimeType != "" {
			artifact.MimeType = mimeType
		}
		return store.Persist(ctx, task, artifact, reader)
	}

	if artifact.MimeType == "" {
		if ct := strings.TrimSpace(strings.Split(resp.Header.Get("Content-Type"), ";")[0]); ct != "" && ct != "application/octet-stream" {
			artifact.MimeType = ct
		}
	}
	return store.Persist(ctx, task, artifact, resp.Body)
}

func decodeDataURLReader(dataURL string) (io.Reader, string, error) {
	if len(dataURL) > taskMediaDataURLMaxEncodedBytes {
		return nil, "", errTaskMediaRequestRejected
	}
	parts := strings.SplitN(dataURL, ",", 2)
	if len(parts) != 2 {
		return nil, "", errors.New("invalid data url")
	}
	header := parts[0]
	payload := parts[1]
	if !strings.HasPrefix(header, "data:") || !strings.Contains(header, ";base64") {
		return nil, "", errors.New("unsupported data url")
	}
	mimeType := strings.TrimSuffix(strings.TrimPrefix(header, "data:"), ";base64")
	reader, err := decodeTaskBase64Reader(payload)
	if err != nil {
		return nil, "", err
	}
	return reader, mimeType, nil
}

func extractContentPathReader(body io.Reader, descriptor *relaychannel.TaskContentRequest) (io.Reader, string, error) {
	limitMB := constant.MaxFileDownloadMB
	if limitMB <= 0 {
		limitMB = 64
	}
	limit := int64(limitMB)<<20*4/3 + 1<<20
	raw, err := io.ReadAll(io.LimitReader(body, limit+1))
	if err != nil {
		return nil, "", err
	}
	if int64(len(raw)) > limit || !ojson.ValidBytes(raw) {
		return nil, "", errors.New("invalid content path response")
	}
	operation := ojson.GetBytesNoCopy(raw, "@this")
	if failure := operation.Get("error"); failure.Exists() && failure.Type != ojson.Null {
		return nil, "", errors.New("artifact upstream returned an error")
	}
	if operation.Get("done").Type != ojson.True && operation.Get("status").String() != "completed" {
		return nil, "", errors.New("task artifact is not ready")
	}
	content := operation
	for _, segment := range descriptor.ContentPath {
		if key, isKey := segment.(string); isKey && content.IsObject() {
			content = content.Get(ojson.Escape(key))
			continue
		}
		index := ""
		switch typed := segment.(type) {
		case int:
			index = strconv.Itoa(typed)
		case int64:
			index = strconv.FormatInt(typed, 10)
		case float64:
			index = strconv.FormatFloat(typed, 'f', -1, 64)
		}
		if index == "" || !content.IsArray() {
			content = ojson.Result{}
			break
		}
		content = content.Get(index)
	}
	if content.Type != ojson.String || content.Str == "" {
		return nil, "", errors.New("content path did not resolve to base64 string")
	}
	reader, err := decodeTaskBase64Reader(content.Str)
	if err != nil {
		return nil, "", err
	}
	return reader, strings.TrimSpace(descriptor.MimeType), nil
}

func decodeTaskBase64Reader(payload string) (io.Reader, error) {
	for _, candidate := range []*base64.Encoding{base64.StdEncoding, base64.RawStdEncoding, base64.URLEncoding, base64.RawURLEncoding} {
		if _, err := candidate.ValidateString(payload); err == nil {
			return base64.NewDecoder(candidate, strings.NewReader(payload)), nil
		}
	}
	return nil, errors.New("invalid base64 payload")
}
