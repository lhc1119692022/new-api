package service

import (
	"errors"
	"fmt"
	"net/http"
	"strconv"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/dto"
	"github.com/QuantumNous/new-api/i18n"
	"github.com/QuantumNous/new-api/logger"
	"github.com/QuantumNous/new-api/model"
	channelrouting "github.com/QuantumNous/new-api/pkg/channel_routing"
	"github.com/QuantumNous/new-api/pkg/jsplugin"
	"github.com/QuantumNous/new-api/relaykit/types"
	"github.com/gin-gonic/gin"
)

func GetChannelConstraints(c *gin.Context) *dto.ChannelConstraints {
	if c == nil {
		return &dto.ChannelConstraints{}
	}
	if existing, ok := common.GetContextKeyType[*dto.ChannelConstraints](c, constant.ContextKeyChannelConstraints); ok && existing != nil {
		return existing
	}
	constraints := &dto.ChannelConstraints{}
	common.SetContextKey(c, constant.ContextKeyChannelConstraints, constraints)
	return constraints
}

func AppendTaskPluginIdentityFilter(c *gin.Context, pluginKey string) {
	if c == nil {
		return
	}
	channelTypes, pluginKeys := pinnedTaskPluginIdentities(c, pluginKey)
	filter := dto.ChannelFilter{
		Kind:                   dto.FilterTaskPluginIdentity,
		TaskPluginKey:          pluginKey,
		TaskPluginChannelTypes: channelTypes,
		TaskPluginKeys:         pluginKeys,
	}
	if c.Request != nil && c.Request.URL != nil {
		// An ordinary request may run on a plugin channel whose relay routes serve its path.
		filter.RequestPath = c.Request.URL.Path
	}
	GetChannelConstraints(c).AddFilter(filter)
}

type RetryParam struct {
	Ctx          *gin.Context
	TokenGroup   string
	ModelName    string
	RequestPath  string
	Retry        *int
	resetNextTry bool
}

func (p *RetryParam) GetRetry() int {
	if p.Retry == nil {
		return 0
	}
	return *p.Retry
}

func (p *RetryParam) SetRetry(retry int) {
	p.Retry = &retry
}

func (p *RetryParam) IncreaseRetry() {
	if p.resetNextTry {
		p.resetNextTry = false
		return
	}
	if p.Retry == nil {
		p.Retry = new(int)
	}
	*p.Retry++
}

func (p *RetryParam) ResetRetryNextTry() {
	p.resetNextTry = true
}

// CacheGetRandomSatisfiedChannel tries to get a random channel that satisfies the requirements.
// 尝试获取一个满足要求的随机渠道。
//
// For "auto" tokenGroup with cross-group Retry enabled:
// 对于启用了跨分组重试的 "auto" tokenGroup：
//
//   - Each group will exhaust all its priorities before moving to the next group.
//     每个分组会用完所有优先级后才会切换到下一个分组。
//
//   - Uses ContextKeyAutoGroupIndex to track current group index.
//     使用 ContextKeyAutoGroupIndex 跟踪当前分组索引。
//
//   - Uses ContextKeyAutoGroupRetryIndex to track the global Retry count when current group started.
//     使用 ContextKeyAutoGroupRetryIndex 跟踪当前分组开始时的全局重试次数。
//
//   - priorityRetry = Retry - startRetryIndex, represents the priority level within current group.
//     priorityRetry = Retry - startRetryIndex，表示当前分组内的优先级级别。
//
//   - When GetRandomSatisfiedChannel returns nil (priorities exhausted), moves to next group.
//     当 GetRandomSatisfiedChannel 返回 nil（优先级用完）时，切换到下一个分组。
//
// Example flow (2 groups, each with 2 priorities, RetryTimes=3):
// 示例流程（2个分组，每个有2个优先级，RetryTimes=3）：
//
//	Retry=0: GroupA, priority0 (startRetryIndex=0, priorityRetry=0)
//	         分组A, 优先级0
//
//	Retry=1: GroupA, priority1 (startRetryIndex=0, priorityRetry=1)
//	         分组A, 优先级1
//
//	Retry=2: GroupA exhausted → GroupB, priority0 (startRetryIndex=2, priorityRetry=0)
//	         分组A用完 → 分组B, 优先级0
//
//	Retry=3: GroupB, priority1 (startRetryIndex=2, priorityRetry=1)
//	         分组B, 优先级1
func CacheGetRandomSatisfiedChannel(param *RetryParam) (*model.Channel, string, error) {
	filters := GetChannelConstraints(param.Ctx).Filters
	var excludedSet map[int]struct{}
	if param.Ctx != nil {
		if usedRaw := param.Ctx.GetStringSlice("use_channel"); len(usedRaw) > 0 {
			excludedIDs := make([]int, 0, len(usedRaw))
			excludedSet = make(map[int]struct{}, len(usedRaw))
			for _, rawID := range usedRaw {
				if id, parseErr := strconv.Atoi(rawID); parseErr == nil && id > 0 {
					excludedIDs = append(excludedIDs, id)
					excludedSet[id] = struct{}{}
				}
			}
			if len(excludedIDs) > 0 {
				copied := make([]dto.ChannelFilter, len(filters), len(filters)+1)
				copy(copied, filters)
				copied = append(copied, dto.ChannelFilter{
					Kind:              dto.FilterExcludeChannelIDs,
					ExcludeChannelIDs: excludedIDs,
				})
				filters = copied
			}
		}
	}
	selectCandidate := func(group string, retry int) (*model.Channel, error) {
		var trace model.ChannelSelectionTrace
		channel, err := trace.GetRandomSatisfiedChannel(group, param.ModelName, retry, filters)
		if channel == nil && err == nil && len(trace.BudgetSkipped) > 0 {
			recordBudgetSkips(param.Ctx, group, param.ModelName, trace.BudgetSkipped)
		}
		return channel, err
	}
	affinityRetryOffset := param.Ctx.GetInt(ginKeyChannelAffinityRetryOffset)

	if param.TokenGroup == "auto" {
		userGroup := common.GetContextKeyString(param.Ctx, constant.ContextKeyUserGroup)
		routePolicy := GetRequestRoutePolicy(param.Ctx)
		if routePolicy != "" && !IsReasoningModelForSmartPolicy(param.ModelName, param.RequestPath) {
			return nil, param.TokenGroup, errors.New("smart routing policy only supports reasoning models")
		}
		autoGroups := GetRequestAutoGroupsForModel(param.Ctx, userGroup, param.ModelName)
		if len(autoGroups) == 0 {
			if routePolicy != "" && len(GetSmartRoutingConfiguredGroups(userGroup)) > 0 {
				return nil, param.TokenGroup, nil
			}
			return nil, param.TokenGroup, errors.New("auto groups is not enabled")
		}
		if routePolicy != "" && common.GetContextKeyString(param.Ctx, constant.ContextKeyRoutePrimaryGroup) == "" {
			common.SetContextKey(param.Ctx, constant.ContextKeyRoutePrimaryGroup, autoGroups[0])
		}

		// startGroupIndex: the group index to start searching from
		// startGroupIndex: 开始搜索的分组索引
		startGroupIndex := 0
		crossGroupRetry := common.GetContextKeyBool(param.Ctx, constant.ContextKeyTokenCrossGroupRetry)

		if lastGroupIndex, exists := common.GetContextKey(param.Ctx, constant.ContextKeyAutoGroupIndex); exists {
			if idx, ok := lastGroupIndex.(int); ok {
				startGroupIndex = idx
			}
		}

		// A later group can still serve the model after an earlier lookup fails.
		var lookupErr error
		var selectedCandidate *model.Channel
		var selectedGroup string
		selectedIndex := -1
		selectedGroupRetry := 0

		var degradedCandidate *model.Channel
		var degradedGroup string
		degradedIndex := -1
		degradedGroupRetry := 0
		degradedRank := 5
		firstDegradedGroup := ""

		for i := startGroupIndex; i < len(autoGroups); i++ {
			autoGroup := autoGroups[i]
			// Calculate priorityRetry for current group
			// 计算当前分组的 priorityRetry
			groupRetry := param.GetRetry()
			// A new group starts from its highest priority without the affinity offset.
			if i > startGroupIndex {
				groupRetry = 0
			}
			priorityRetry := max(groupRetry-affinityRetryOffset, 0)
			logger.LogDebug(param.Ctx, "Auto selecting group: %s, priorityRetry: %d", autoGroup, priorityRetry)

			candidate, groupErr := selectCandidate(autoGroup, priorityRetry)
			if groupErr != nil {
				lookupErr = groupErr
			}
			if groupErr != nil || candidate == nil {
				// Current group has no available channel for this model, try next group
				// 当前分组没有该模型的可用渠道，尝试下一个分组
				logger.LogDebug(param.Ctx, "No available channel in group %s for model %s at priorityRetry %d, trying next group", autoGroup, param.ModelName, priorityRetry)
				if degradedCandidate == nil {
					// 重置状态以尝试下一个分组
					common.SetContextKey(param.Ctx, constant.ContextKeyAutoGroupIndex, i+1)
					common.SetContextKey(param.Ctx, constant.ContextKeyAutoGroupRetryIndex, 0)
					// Reset retry counter so outer loop can continue for next group
					// 重置重试计数器，以便外层循环可以为下一个分组继续
					param.SetRetry(0)
					affinityRetryOffset = 0
					param.Ctx.Set(ginKeyChannelAffinityRetryOffset, 0)
				}
				continue
			}
			_, candidateTried := excludedSet[candidate.Id]
			alreadyTried := crossGroupRetry && candidateTried
			pendingDisable := IsChannelPendingDisable(candidate.Id) || channelrouting.IsPendingDisable(candidate.Id)
			degraded := pendingDisable || channelrouting.IsDegraded(candidate.Id, param.ModelName)
			if alreadyTried || degraded {
				if !alreadyTried && degraded && firstDegradedGroup == "" {
					firstDegradedGroup = autoGroup
				}
				rank := 4
				switch {
				case !alreadyTried && !pendingDisable:
					rank = 1
				case alreadyTried && !pendingDisable && !degraded:
					rank = 2
				case alreadyTried && !pendingDisable && degraded:
					rank = 3
				}
				if degradedCandidate == nil || rank < degradedRank {
					degradedCandidate = candidate
					degradedGroup = autoGroup
					degradedIndex = i
					degradedGroupRetry = groupRetry
					degradedRank = rank
				}
				logger.LogDebug(param.Ctx, "Channel #%d in group %s is degraded or already tried, trying next group", candidate.Id, autoGroup)
				continue
			}
			selectedCandidate = candidate
			selectedGroup = autoGroup
			selectedIndex = i
			selectedGroupRetry = groupRetry
			break
		}
		if selectedCandidate == nil && degradedCandidate != nil {
			selectedCandidate = degradedCandidate
			selectedGroup = degradedGroup
			selectedIndex = degradedIndex
			selectedGroupRetry = degradedGroupRetry
		}
		if selectedCandidate == nil {
			return nil, param.TokenGroup, lookupErr
		}

		if selectedIndex > startGroupIndex {
			param.SetRetry(0)
			param.Ctx.Set(ginKeyChannelAffinityRetryOffset, 0)
		}
		common.SetContextKey(param.Ctx, constant.ContextKeyAutoGroup, selectedGroup)
		primaryGroup := common.GetContextKeyString(param.Ctx, constant.ContextKeyRoutePrimaryGroup)
		if primaryGroup == "" {
			if firstDegradedGroup != "" {
				primaryGroup = firstDegradedGroup
			} else {
				primaryGroup = selectedGroup
			}
			common.SetContextKey(param.Ctx, constant.ContextKeyRoutePrimaryGroup, primaryGroup)
		}
		if primaryGroup != selectedGroup {
			common.SetContextKey(param.Ctx, constant.ContextKeyRouteFallbackFrom, primaryGroup)
		}
		logger.LogDebug(param.Ctx, "Auto selected group: %s", selectedGroup)

		// Prepare state for next retry
		// 为下一次重试准备状态
		if crossGroupRetry && selectedGroupRetry >= common.RetryTimes && selectedIndex+1 < len(autoGroups) {
			// Current group has exhausted all retries, prepare to switch to next group
			// This request still uses current group, but next retry will use next group
			// 当前分组已用完所有重试次数，准备切换到下一个分组
			// 本次请求仍使用当前分组，但下次重试将使用下一个分组
			logger.LogDebug(param.Ctx, "Current group %s retries exhausted (groupRetry=%d >= RetryTimes=%d), preparing switch to next group for next retry", selectedGroup, selectedGroupRetry, common.RetryTimes)
			common.SetContextKey(param.Ctx, constant.ContextKeyAutoGroupIndex, selectedIndex+1)
			// Reset retry counter so outer loop can continue for next group
			// 重置重试计数器，以便外层循环可以为下一个分组继续
			param.SetRetry(0)
			param.ResetRetryNextTry()
			param.Ctx.Set(ginKeyChannelAffinityRetryOffset, 0)
		} else {
			// Stay in current group, save current state
			// 保持在当前分组，保存当前状态
			common.SetContextKey(param.Ctx, constant.ContextKeyAutoGroupIndex, selectedIndex)
		}
		return selectedCandidate, selectedGroup, nil
	}

	channel, err := selectCandidate(param.TokenGroup, max(param.GetRetry()-affinityRetryOffset, 0))
	if err != nil {
		return nil, param.TokenGroup, err
	}
	return channel, param.TokenGroup, nil
}

func pinnedTaskPluginIdentities(c *gin.Context, expected string) ([]int, []string) {
	if c == nil || expected == "" {
		return nil, nil
	}
	// A shared host endpoint and a native route several plugins declare both
	// admit a channel of any candidate.
	var generation *jsplugin.RoutingGeneration
	var candidates []*jsplugin.LoadedPlugin
	if value, exists := c.Get(jsplugin.ContextKeyPinnedEndpoint); exists {
		if pinned, ok := value.(jsplugin.PinnedEndpoint); ok && len(pinned.Candidates) > 1 {
			generation = pinned.Generation
			for _, candidate := range pinned.Candidates {
				candidates = append(candidates, candidate.Plugin)
			}
		}
	} else if value, exists := c.Get(jsplugin.ContextKeyPinnedRoute); exists {
		if pinned, ok := value.(jsplugin.PinnedRoute); ok && len(pinned.Candidates) > 1 {
			generation = pinned.Generation
			for _, candidate := range pinned.Candidates {
				candidates = append(candidates, candidate.Plugin)
			}
		}
	}
	if generation != nil {
		expectedFound := false
		channelTypes := make([]int, 0, len(candidates))
		pluginKeys := make([]string, 0, len(candidates))
		seen := make(map[int]struct{}, len(candidates))
		for _, candidate := range candidates {
			if candidate == nil {
				continue
			}
			if candidate.Meta.Key == expected {
				expectedFound = true
			}
			pluginKeys = append(pluginKeys, candidate.Meta.Key)
			for _, channelType := range candidate.Meta.ChannelTypes {
				if _, duplicate := seen[channelType]; duplicate {
					continue
				}
				seen[channelType] = struct{}{}
				channelTypes = append(channelTypes, channelType)
			}
		}
		if expectedFound {
			return channelTypes, pluginKeys
		}
	}
	value, exists := c.Get(jsplugin.ContextKeyPinnedPlugin)
	pinned, ok := value.(jsplugin.PinnedPlugin)
	if !exists || !ok || pinned.Generation == nil || pinned.Plugin == nil || pinned.Plugin.Meta.Key != expected {
		return nil, nil
	}
	channelTypes := make([]int, 0, len(pinned.Plugin.Meta.ChannelTypes))
	for _, channelType := range pinned.Plugin.Meta.ChannelTypes {
		if channelType == 0 || channelType == constant.ChannelTypeTaskPlugin {
			continue
		}
		channelTypes = append(channelTypes, channelType)
	}
	return channelTypes, []string{expected}
}

func recordBudgetSkips(c *gin.Context, group, modelName string, ids []int) {
	for _, id := range ids {
		RequestPolicy(c).AddEvent(PolicyEvent{
			ChannelID: id, Group: group,
			Decision: PolicyDecision{Action: "skip", Reason: "upstream_budget_exhausted", Source: "routing"},
		})
	}
	logger.LogWarn(c, common.LogText("routing paused by upstream budget: group=%q model=%q skipped_channels=%v", group, modelName, ids))
}

// ChannelSelectError explains why SelectChannelForRequest found no channel.
// Callers render it for their transport: the HTTP distributor localizes
// MessageID with its own helpers and the Responses WebSocket relay wraps it in
// a NewAPIError. Message is set instead of MessageID when the text is a fixed
// error code that clients match on.
type ChannelSelectError struct {
	StatusCode int
	Code       types.ErrorCode
	MessageID  string
	Params     map[string]any
	Message    string
	// FilterKind and Channel identify a candidate rejected by request filters.
	FilterKind dto.ChannelFilterKind
	Channel    *model.Channel
	// NoAvailableChannel lets the distributor log any plugins claiming the model.
	NoAvailableChannel bool
}

// SelectChannelForRequest resolves the channel for one attempt with the rules
// shared by the HTTP distributor and the Responses WebSocket relay: a pinned
// channel wins, then session affinity (first attempt only), then a random
// eligible channel; every candidate must satisfy the request's channel
// filters. The group the channel was chosen from is returned for auto-group
// callers. The caller still applies SetupContextForSelectedChannel.
func SelectChannelForRequest(c *gin.Context, modelName string, retry *RetryParam) (*model.Channel, string, *ChannelSelectError) {
	constraints := GetChannelConstraints(c)
	if pin, found, overridden := constraints.ResolvedPin(); found {
		for _, lost := range overridden {
			logger.LogWarn(c, common.LogText(
				"channel pin overridden: winning_source=%s winning_channel_id=%d overridden_source=%s overridden_channel_id=%d",
				pin.Source, pin.ChannelId, lost.Source, lost.ChannelId,
			))
		}
		channel, err := model.CacheGetChannel(pin.ChannelId)
		if err != nil {
			return nil, "", pinnedChannelUnavailable(pin, http.StatusBadRequest, i18n.MsgDistributorInvalidChannelId)
		}
		if channel.Status != common.ChannelStatusEnabled {
			return nil, "", pinnedChannelUnavailable(pin, http.StatusForbidden, i18n.MsgDistributorChannelDisabled)
		}
		if ok, kind := model.ChannelSatisfiesFilters(channel, modelName, constraints.Filters); !ok {
			return nil, "", &ChannelSelectError{
				StatusCode: http.StatusBadRequest, Code: types.ErrorCode(kind), MessageID: i18n.MsgDistributorNoAvailableChannel,
				Params:     map[string]any{"Group": common.GetContextKeyString(c, constant.ContextKeyUsingGroup), "Model": modelName},
				FilterKind: kind, Channel: channel,
			}
		}
		return channel, "", nil
	}

	usingGroup := retry.TokenGroup
	if usingGroup == "auto" {
		if routePolicy := GetRequestRoutePolicy(c); routePolicy != "" && !IsReasoningModelForSmartPolicy(modelName, retry.RequestPath) {
			return nil, usingGroup, &ChannelSelectError{
				StatusCode: http.StatusForbidden,
				Code:       types.ErrorCodeInvalidRequest,
				MessageID:  i18n.MsgDistributorSmartRouteReasoningOnly,
				Params:     map[string]any{"Model": modelName},
			}
		}
	}
	var channel *model.Channel
	var selectGroup string
	if retry.GetRetry() == 0 && len(c.GetStringSlice("use_channel")) == 0 {
		if preferredChannelID, found := GetPreferredChannelByAffinity(c, modelName, usingGroup); found {
			affinityUsable := false
			affinityEvictedForHealth := false
			preferred, err := model.CacheGetChannel(preferredChannelID)
			affinitySatisfied := false
			if err == nil && preferred != nil && preferred.Status == common.ChannelStatusEnabled {
				affinitySatisfied, _ = model.ChannelSatisfiesFilters(preferred, modelName, constraints.Filters)
			}
			if affinitySatisfied {
				targetGroup := ""
				var autoGroups []string
				if usingGroup == "auto" {
					userGroup := common.GetContextKeyString(c, constant.ContextKeyUserGroup)
					autoGroups = GetRequestAutoGroupsForModel(c, userGroup, modelName)
					primaryGroup := ""
					if GetRequestRoutePolicy(c) != "" {
						if len(autoGroups) > 0 {
							primaryGroup = autoGroups[0]
						}
					} else {
						for _, g := range autoGroups {
							if cand, _ := model.GetRandomSatisfiedChannel(g, modelName, 0, constraints.Filters); cand != nil {
								primaryGroup = g
								break
							}
						}
					}
					if primaryGroup != "" && model.IsChannelEnabledForGroupModel(primaryGroup, modelName, preferred.Id) {
						targetGroup = primaryGroup
					}
				} else if model.IsChannelEnabledForGroupModel(usingGroup, modelName, preferred.Id) {
					targetGroup = usingGroup
				}
				if targetGroup != "" {
					if ok, _ := model.ChannelSatisfiesFilters(preferred, modelName, dto.FiltersForGroup(constraints.Filters, targetGroup)); !ok {
						targetGroup = ""
					}
				}
				if targetGroup != "" {
					if RequestPolicy(c).SessionMode != "strict" && isStickyChannelUnhealthy(preferred.Id, modelName) {
						excludeFilters := make([]dto.ChannelFilter, len(constraints.Filters), len(constraints.Filters)+1)
						copy(excludeFilters, constraints.Filters)
						excludeFilters = append(excludeFilters, dto.ChannelFilter{
							Kind:              dto.FilterExcludeChannelIDs,
							ExcludeChannelIDs: []int{preferred.Id},
						})
						alt, altErr := model.GetRandomSatisfiedChannel(targetGroup, modelName, 0, excludeFilters)
						hasSameGroupAlt := altErr == nil && alt != nil && alt.Id != preferred.Id
						if hasSameGroupAlt && (usingGroup != "auto" || !isStickyChannelUnhealthy(alt.Id, modelName)) {
							ClearCurrentChannelAffinityCache(c)
							affinityEvictedForHealth = true
							channel = alt
							selectGroup = targetGroup
							if usingGroup == "auto" {
								common.SetContextKey(c, constant.ContextKeyAutoGroup, targetGroup)
								common.SetContextKey(c, constant.ContextKeyRoutePrimaryGroup, targetGroup)
							}
						} else if usingGroup == "auto" {
							for _, candidateGroup := range autoGroups {
								if candidateGroup == targetGroup {
									continue
								}
								if fallbackCand, fallbackErr := model.GetRandomSatisfiedChannel(candidateGroup, modelName, 0, excludeFilters); fallbackErr == nil && fallbackCand != nil && fallbackCand.Id != preferred.Id && !isStickyChannelUnhealthy(fallbackCand.Id, modelName) {
									ClearCurrentChannelAffinityCache(c)
									affinityEvictedForHealth = true
									break
								}
							}
							if !affinityEvictedForHealth && hasSameGroupAlt {
								ClearCurrentChannelAffinityCache(c)
								affinityEvictedForHealth = true
								channel = alt
								selectGroup = targetGroup
								common.SetContextKey(c, constant.ContextKeyAutoGroup, targetGroup)
								common.SetContextKey(c, constant.ContextKeyRoutePrimaryGroup, targetGroup)
							}
						}
					}
					if !affinityEvictedForHealth {
						channel = preferred
						selectGroup = targetGroup
						if usingGroup == "auto" {
							common.SetContextKey(c, constant.ContextKeyAutoGroup, targetGroup)
							common.SetContextKey(c, constant.ContextKeyRoutePrimaryGroup, targetGroup)
						}
						affinityUsable = true
						MarkChannelAffinityUsed(c, targetGroup, preferred.Id)
					}
				}
			}
			if !affinityUsable && !affinityEvictedForHealth && !ShouldKeepChannelAffinityOnChannelDisabled() {
				ClearCurrentChannelAffinityCache(c)
			}
			if !affinityUsable && RequestPolicy(c).SessionMode == "strict" {
				return nil, "", &ChannelSelectError{StatusCode: http.StatusServiceUnavailable, Message: "strict_session_binding_unavailable"}
			}
		}
	}

	if channel == nil {
		var err error
		var configured bool
		channel, selectGroup, err = CacheGetRandomSatisfiedChannel(retry)
		if channel == nil && err == nil {
			groups := []string{usingGroup}
			if usingGroup == "auto" {
				userGroup := common.GetContextKeyString(c, constant.ContextKeyUserGroup)
				if GetRequestRoutePolicy(c) != "" {
					groups = GetSmartRoutingConfiguredGroups(userGroup)
				} else {
					groups = GetRequestAutoGroups(c, userGroup)
				}
			}
			var disabled map[string][]int
			configured, disabled, err = model.ModelRoutingAvailability(groups, modelName)
			for _, group := range groups {
				if ids := disabled[group]; len(ids) > 0 {
					recordBudgetSkips(c, group, modelName, ids)
				}
			}
		}
		if err != nil {
			showGroup := usingGroup
			if usingGroup == "auto" {
				showGroup = fmt.Sprintf("auto(%s)", selectGroup)
			}
			return nil, selectGroup, &ChannelSelectError{
				StatusCode: http.StatusServiceUnavailable, Code: types.ErrorCodeModelNotFound, MessageID: i18n.MsgDistributorGetChannelFailed,
				Params: map[string]any{"Group": showGroup, "Model": modelName, "Error": err.Error()},
			}
		}
		if channel == nil {
			status, messageID := http.StatusNotFound, i18n.MsgDistributorModelNotFound
			if configured {
				status, messageID = http.StatusServiceUnavailable, i18n.MsgDistributorNoAvailableChannel
			}
			return nil, selectGroup, &ChannelSelectError{
				StatusCode: status, Code: types.ErrorCodeModelNotFound, MessageID: messageID,
				Params: map[string]any{"Group": usingGroup, "Model": modelName}, NoAvailableChannel: true,
			}
		}
	}
	if ok, kind := model.ChannelSatisfiesFilters(channel, modelName, dto.FiltersForGroup(constraints.Filters, selectGroup)); !ok {
		return nil, selectGroup, &ChannelSelectError{
			StatusCode: http.StatusServiceUnavailable, Code: types.ErrorCodeModelNotFound, MessageID: i18n.MsgDistributorNoAvailableChannel,
			Params:     map[string]any{"Group": common.GetContextKeyString(c, constant.ContextKeyUsingGroup), "Model": modelName},
			FilterKind: kind, Channel: channel, NoAvailableChannel: true,
		}
	}
	return channel, selectGroup, nil
}

// Origin-task pins report a fixed code so task polling can tell a retired
// channel from a malformed request.
func pinnedChannelUnavailable(pin dto.ChannelPin, statusCode int, messageID string) *ChannelSelectError {
	if pin.Source == dto.PinSourceOriginTask {
		return &ChannelSelectError{StatusCode: http.StatusBadRequest, Code: "origin_task_channel_disabled", Message: "origin_task_channel_disabled"}
	}
	return &ChannelSelectError{StatusCode: statusCode, MessageID: messageID}
}

// AppendUsedChannel records an attempted channel in the request's channel
// trail, which the retry log and the consume log's admin_info both read.
func AppendUsedChannel(c *gin.Context, channelID int) {
	c.Set("use_channel", append(c.GetStringSlice("use_channel"), fmt.Sprintf("%d", channelID)))
	if common.GetContextKeyBool(c, constant.ContextKeyUpstreamAsync) {
		common.SetContextKey(c, constant.ContextKeyUpstreamAsync, false)
		common.SetContextKey(c, constant.ContextKeyUpstreamImageTaskId, "")
	}
	if task := currentImageRequestTask(c); task != nil {
		task.update(false, func(row *model.Task) {
			row.ChannelId = channelID
			row.Progress = "10%"
			row.Properties.UpstreamModelName = ""
			if group := imageTaskGroupFromContext(c, row.Group); group != "" {
				row.Group = group
			}
			row.PrivateData.UpstreamTaskID = ""
		})
	}
}

func isStickyChannelUnhealthy(channelID int, modelName string) bool {
	if channelID <= 0 {
		return false
	}
	if IsChannelPendingDisable(channelID) || HasChannelFailureCount(channelID) {
		return true
	}
	if channelrouting.IsDegraded(channelID, modelName) {
		return true
	}
	return false
}
