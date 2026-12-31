package model

import (
	"errors"
	"fmt"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/dto"
	"github.com/QuantumNous/new-api/logger"
	channelrouting "github.com/QuantumNous/new-api/pkg/channel_routing"
	kitdto "github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/QuantumNous/new-api/setting/ratio_setting"
)

var group2model2channels map[string]map[string][]int // enabled channel
var channelsIDM map[int]*Channel                     // all channels include disabled
var channelUsedGroups map[string]struct{}            // all groups referenced by any channel
// channel2advancedCustomConfig caches parsed Advanced Custom (type 58) configs so
// path-aware selection avoids re-parsing JSON per request. Refreshed on full sync.
var channel2advancedCustomConfig map[int]*kitdto.AdvancedCustomConfig
var channelSyncLock sync.RWMutex

// channelCacheReloadLock runs one channel cache reload at a time, so a reload
// that read the database earlier never publishes over a later one.
var channelCacheReloadLock sync.Mutex

func InitChannelCache() {
	channelCacheReloadLock.Lock()
	defer channelCacheReloadLock.Unlock()
	if !common.MemoryCacheEnabled {
		InvalidatePricingCache()
		rebuildTaskAliasView()
		return
	}
	newChannelId2channel := make(map[int]*Channel)
	newChannel2advancedCustomConfig := make(map[int]*kitdto.AdvancedCustomConfig)
	newChannelUsedGroups := make(map[string]struct{})
	var channels []*Channel
	if err := DB.Find(&channels).Error; err != nil {
		common.SysError(common.LogText("failed to reload channels: %v", err))
		return
	}
	for _, channel := range channels {
		newChannelId2channel[channel.Id] = channel
		for _, group := range channel.GetGroups() {
			if group != "" {
				newChannelUsedGroups[group] = struct{}{}
			}
		}
		if channel.Type == constant.ChannelTypeAdvancedCustom {
			if config := channel.GetOtherSettings().AdvancedCustom; config != nil {
				newChannel2advancedCustomConfig[channel.Id] = config
			}
		}
	}
	var abilities []*Ability
	if err := DB.Find(&abilities).Error; err != nil {
		common.SysError(common.LogText("failed to reload channel abilities: %v", err))
		return
	}
	// Require an enabled (group, model, channel) row as well as the channel
	// declaration. A Cartesian product alone would revive removed routes.
	enabled := make(map[int]map[[2]string]bool)
	for _, ability := range abilities {
		if ability.Enabled {
			if enabled[ability.ChannelId] == nil {
				enabled[ability.ChannelId] = make(map[[2]string]bool)
			}
			enabled[ability.ChannelId][[2]string{ability.Group, ability.Model}] = true
		}
	}
	newGroup2model2channels := make(map[string]map[string][]int)
	for _, channel := range channels {
		if channel.Status != common.ChannelStatusEnabled {
			continue
		}
		models := channel.GetModels()
		for _, group := range channel.GetGroups() {
			for _, model := range models {
				if !enabled[channel.Id][[2]string{group, model}] {
					continue
				}
				if newGroup2model2channels[group] == nil {
					newGroup2model2channels[group] = make(map[string][]int)
				}
				newGroup2model2channels[group][model] = append(newGroup2model2channels[group][model], channel.Id)
			}
		}
	}

	// sort by priority
	for group, model2channels := range newGroup2model2channels {
		for model, channels := range model2channels {
			sort.Slice(channels, func(i, j int) bool {
				return newChannelId2channel[channels[i]].GetPriority() > newChannelId2channel[channels[j]].GetPriority()
			})
			newGroup2model2channels[group][model] = channels
		}
	}

	channelSyncLock.Lock()
	group2model2channels = newGroup2model2channels
	//channelsIDM = newChannelId2channel
	for i, channel := range newChannelId2channel {
		if channel.ChannelInfo.IsMultiKey {
			channel.Keys = channel.GetKeys()
			if channel.ChannelInfo.MultiKeyMode == constant.MultiKeyModePolling {
				if oldChannel, ok := channelsIDM[i]; ok {
					// 存在旧的渠道，如果是多key且轮询，保留轮询索引信息
					if oldChannel.ChannelInfo.IsMultiKey && oldChannel.ChannelInfo.MultiKeyMode == constant.MultiKeyModePolling {
						channel.ChannelInfo.MultiKeyPollingIndex = oldChannel.ChannelInfo.MultiKeyPollingIndex
					}
				}
			}
		}
	}
	channelsIDM = newChannelId2channel
	channelUsedGroups = newChannelUsedGroups
	channel2advancedCustomConfig = newChannel2advancedCustomConfig
	channelSyncLock.Unlock()
	// Lock ordering: InvalidatePricingCache acquires updatePricingLock, and
	// GetPricing (holding updatePricingLock) nests channelSyncLock.RLock via
	// loadPricingAdvancedCustomConfigs. channelSyncLock MUST be released before
	// invalidating the pricing cache, otherwise the reversed order deadlocks.
	InvalidatePricingCache()
	rebuildTaskAliasView()
	common.SysLog(common.LogText("channels synced from database"))
}

func SyncChannelCache(frequency int) {
	for {
		time.Sleep(time.Duration(frequency) * time.Second)
		common.SysLog(common.LogText("syncing channels from database"))
		InitChannelCache()
	}
}

func GetChannelPeerIDs(group string, modelName string) []int {
	if !common.MemoryCacheEnabled || group == "" || modelName == "" {
		return nil
	}
	channelSyncLock.RLock()
	defer channelSyncLock.RUnlock()

	ids := group2model2channels[group][modelName]
	if len(ids) == 0 {
		normalized := ratio_setting.RoutingMatchModelName(modelName)
		ids = group2model2channels[group][normalized]
	}
	if len(ids) == 0 {
		return nil
	}
	out := make([]int, len(ids))
	copy(out, ids)
	return out
}

func GetRandomSatisfiedChannel(
	group string,
	model string,
	retry int,
	filters []dto.ChannelFilter,
) (*Channel, error) {
	return (*ChannelSelectionTrace)(nil).GetRandomSatisfiedChannel(group, model, retry, filters)
}

// GetRandomSatisfiedChannel uses the same selector with request-local diagnostics.
func (trace *ChannelSelectionTrace) GetRandomSatisfiedChannel(group, model string, retry int, filters []dto.ChannelFilter) (*Channel, error) {
	if !common.MemoryCacheEnabled {
		return trace.getChannel(group, model, retry, filters)
	}

	channelSyncLock.RLock()
	lockHeld := true
	defer func() {
		if lockHeld {
			channelSyncLock.RUnlock()
		}
	}()

	// Bind permission and delivery constraints to this exact execution group.
	channels, _ := trace.filterCandidateIDs(group2model2channels[group][model], model, filters, group)

	// If no channels found, try to find channels with the normalized model name.
	if len(channels) == 0 {
		normalizedModel := ratio_setting.RoutingMatchModelName(model)
		channels, _ = trace.filterCandidateIDs(group2model2channels[group][normalizedModel], model, filters, group)
	}

	if len(channels) == 0 {
		return nil, nil
	}

	if len(channels) == 1 {
		if channel, ok := channelsIDM[channels[0]]; ok {
			return channel, nil
		}
		return nil, fmt.Errorf("database consistency error: channel #%d does not exist, please contact the administrator", channels[0])
	}

	pool := channels
	useUntriedHighestTier := false
	if excluded := extractExcludedChannelIDs(filters); len(excluded) > 0 {
		untried := make([]int, 0, len(channels))
		for _, channelId := range channels {
			if _, tried := excluded[channelId]; !tried {
				untried = append(untried, channelId)
			}
		}
		if len(untried) > 0 {
			pool = untried
			useUntriedHighestTier = true
		}
	}

	poolChannels := make([]*Channel, len(pool))
	routingChannels := make([]channelrouting.Channel, len(pool))
	for i, channelId := range pool {
		channel, ok := channelsIDM[channelId]
		if !ok {
			return nil, fmt.Errorf("database consistency error: channel #%d does not exist, please contact the administrator", channelId)
		}
		poolChannels[i] = channel
		routingChannels[i] = channelrouting.Channel{
			ID: channel.Id, Priority: channel.GetPriority(), Weight: channel.GetWeight(),
			Healthy: !channelrouting.IsDegraded(channel.Id, model), Available: true,
		}
	}
	lockHeld = false
	channelSyncLock.RUnlock()

	startTierIdx := 0
	if !useUntriedHighestTier {
		startTierIdx = retry
	}
	selected := channelrouting.SelectChannelByPriority(routingChannels, channelrouting.ModelRequest{
		Model: model, Group: group, Retry: startTierIdx,
	})
	for i, channel := range routingChannels {
		if channel.ID == selected.ID {
			return poolChannels[i], nil
		}
	}
	return nil, errors.New("channel not found")
}

func CacheGetChannel(id int) (*Channel, error) {
	if !common.MemoryCacheEnabled {
		return GetChannelById(id, true)
	}
	channelSyncLock.RLock()
	defer channelSyncLock.RUnlock()

	c, ok := channelsIDM[id]
	if !ok {
		return nil, fmt.Errorf("channel #%d no longer exists", id)
	}
	return c, nil
}

func CacheGetChannelInfo(id int) (*ChannelInfo, error) {
	if !common.MemoryCacheEnabled {
		channel, err := GetChannelById(id, true)
		if err != nil {
			return nil, err
		}
		return &channel.ChannelInfo, nil
	}
	channelSyncLock.RLock()
	defer channelSyncLock.RUnlock()

	c, ok := channelsIDM[id]
	if !ok {
		return nil, fmt.Errorf("channel #%d no longer exists", id)
	}
	return &c.ChannelInfo, nil
}

func CacheUpdateChannelStatus(id int, status int) {
	if !common.MemoryCacheEnabled {
		return
	}
	channelSyncLock.Lock()
	defer channelSyncLock.Unlock()
	if channel, ok := channelsIDM[id]; ok {
		channel.Status = status
	}
	if status != common.ChannelStatusEnabled {
		// delete the channel from group2model2channels
		for group, model2channels := range group2model2channels {
			for model, channels := range model2channels {
				for i, channelId := range channels {
					if channelId == id {
						// remove the channel from the slice
						group2model2channels[group][model] = append(channels[:i], channels[i+1:]...)
						break
					}
				}
			}
		}
	}
}

func CacheUpdateChannel(channel *Channel) {
	if !common.MemoryCacheEnabled {
		return
	}
	channelSyncLock.Lock()
	if channel == nil {
		channelSyncLock.Unlock()
		return
	}

	if channelsIDM == nil {
		channelsIDM = make(map[int]*Channel)
	}
	if oldChannel, ok := channelsIDM[channel.Id]; ok {
		logger.LogDebug(nil, "CacheUpdateChannel before: id=%d, name=%s, status=%d, polling_index=%d", channel.Id, channel.Name, channel.Status, oldChannel.ChannelInfo.MultiKeyPollingIndex)
	}
	channelsIDM[channel.Id] = channel
	if channelUsedGroups != nil {
		rebuilt := make(map[string]struct{}, len(channelUsedGroups))
		for _, cached := range channelsIDM {
			if cached == nil {
				continue
			}
			for _, group := range cached.GetGroups() {
				if group != "" {
					rebuilt[group] = struct{}{}
				}
			}
		}
		channelUsedGroups = rebuilt
	}
	if channel2advancedCustomConfig == nil {
		channel2advancedCustomConfig = make(map[int]*kitdto.AdvancedCustomConfig)
	}
	delete(channel2advancedCustomConfig, channel.Id)
	if channel.Type == constant.ChannelTypeAdvancedCustom {
		if config := channel.GetOtherSettings().AdvancedCustom; config != nil {
			channel2advancedCustomConfig[channel.Id] = config
		}
	}
	logger.LogDebug(nil, "CacheUpdateChannel after: id=%d, name=%s, status=%d, polling_index=%d", channel.Id, channel.Name, channel.Status, channel.ChannelInfo.MultiKeyPollingIndex)
	// Lock ordering: do NOT hold channelSyncLock while calling
	// InvalidatePricingCache. GetPricing acquires updatePricingLock first and then
	// channelSyncLock.RLock (via loadPricingAdvancedCustomConfigs); acquiring
	// updatePricingLock while holding channelSyncLock would be an AB-BA deadlock.
	channelSyncLock.Unlock()
	InvalidatePricingCache()
}

// CacheAddChannelUsedGroups records newly inserted channels' groups in the
// in-memory channel-used-group cache so requests immediately see them before
// the next full channel cache sync.
func CacheAddChannelUsedGroups(channels []Channel) {
	if !common.MemoryCacheEnabled || len(channels) == 0 {
		return
	}
	channelSyncLock.Lock()
	defer channelSyncLock.Unlock()
	if channelUsedGroups == nil {
		return
	}
	for i := range channels {
		for _, group := range channels[i].GetGroups() {
			if group != "" {
				channelUsedGroups[group] = struct{}{}
			}
		}
	}
}

// GetChannelUsedGroupSetFromDB returns the set of group names referenced by at
// least one channel row in the database. available is false when the channels
// table is unavailable (for example, in minimal unit tests).
func GetChannelUsedGroupSetFromDB() (map[string]struct{}, bool, error) {
	if DB == nil || !DB.Migrator().HasTable(&Channel{}) {
		return nil, false, nil
	}
	groupCol := perfMetricGroupCol()
	var rawGroups []string
	if err := DB.Model(&Channel{}).Distinct(groupCol).Pluck(groupCol, &rawGroups).Error; err != nil {
		return nil, true, err
	}
	used := make(map[string]struct{}, len(rawGroups))
	for _, raw := range rawGroups {
		for group := range strings.SplitSeq(raw, ",") {
			trimmed := strings.TrimSpace(group)
			if trimmed != "" {
				used[trimmed] = struct{}{}
			}
		}
	}
	return used, true, nil
}

// HasChannelUsingGroup reports whether at least one channel is assigned to group.
// Uses the in-memory channel cache when enabled and initialized, falling back to
// the database otherwise.
func HasChannelUsingGroup(group string) (used bool, available bool, err error) {
	trimmed := strings.TrimSpace(group)
	if trimmed == "" {
		return false, true, nil
	}
	if common.MemoryCacheEnabled {
		channelSyncLock.RLock()
		cached := channelUsedGroups
		if cached != nil {
			_, ok := cached[trimmed]
			channelSyncLock.RUnlock()
			return ok, true, nil
		}
		channelSyncLock.RUnlock()
	}
	usedSet, available, err := GetChannelUsedGroupSetFromDB()
	if err != nil || !available {
		return false, available, err
	}
	_, ok := usedSet[trimmed]
	return ok, true, nil
}
