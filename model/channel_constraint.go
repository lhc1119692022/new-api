package model

import (
	"slices"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/dto"
	"github.com/QuantumNous/new-api/pkg/jsplugin"
	kitdto "github.com/QuantumNous/new-api/relaykit/dto"
)

var filterEvalOrder = []dto.ChannelFilterKind{
	dto.FilterModelContract,
	dto.FilterRequestPath,
	dto.FilterRelayFile,
	dto.FilterTaskPluginEndpoint,
	dto.FilterTaskPluginIdentity,
	dto.FilterResponsesWebSocket,
}

// ChannelSelectionTrace records exclusions at the actual decision, without a
// second lookup. A skipped channel is not an upstream attempt or a charge.
type ChannelSelectionTrace struct {
	BudgetSkipped []int
}

func (trace *ChannelSelectionTrace) budgetBlocked(ch *Channel) bool {
	if !manualBudgetBlocked(ch) {
		return false
	}
	// Exact and normalized names can reach the same channel. Bound the sample
	// so a large exhausted group cannot fill the request's decision history.
	if trace != nil && len(trace.BudgetSkipped) < 8 && !slices.Contains(trace.BudgetSkipped, ch.Id) {
		trace.BudgetSkipped = append(trace.BudgetSkipped, ch.Id)
	}
	return true
}

// ChannelCostSelection accumulates one quote across eligible channels for the
// same model, group and measured usage. Ties retain the higher routing priority.
type ChannelCostSelection struct {
	Event    UpstreamCostEvent
	Best     *Channel
	CostCNY  float64
	Unpriced bool
}

// ChannelSatisfiesFilters reports the first violated filter for attribution.
// A supply review can additionally rank passing channels by procurement cost;
// normal relay requests do not read the pricing ledger here.
func ChannelSatisfiesFilters(ch *Channel, modelName string, filters []dto.ChannelFilter, selection ...*ChannelCostSelection) (bool, dto.ChannelFilterKind) {
	if len(selection) == 0 {
		return (*ChannelSelectionTrace)(nil).satisfiesFilters(ch, modelName, filters)
	}
	if len(selection) != 1 || selection[0] == nil || ch == nil || ch.Status != common.ChannelStatusEnabled {
		return false, ""
	}
	s := selection[0]
	event := s.Event
	if event.ModelName != modelName || event.UseGroup == "" || event.IsRefund ||
		!slices.Contains(ch.GetModels(), modelName) || !slices.Contains(ch.GetGroups(), event.UseGroup) {
		return false, ""
	}
	if _, tried := extractExcludedChannelIDs(filters)[ch.Id]; tried {
		return false, dto.FilterExcludeChannelIDs
	}
	if ok, reason := (*ChannelSelectionTrace)(nil).satisfiesFilters(ch, modelName, dto.FiltersForGroup(filters, event.UseGroup)); !ok {
		return false, reason
	}
	event.ChannelID = ch.Id
	cost, known := CalculateChannelUpstreamCostCNY(ch, event)
	if !known {
		s.Unpriced = true
	} else if s.Best == nil || cost < s.CostCNY || (cost == s.CostCNY && ch.GetPriority() > s.Best.GetPriority()) {
		s.Best, s.CostCNY = ch, cost
	}
	return true, ""
}

func (trace *ChannelSelectionTrace) satisfiesFilters(ch *Channel, modelName string, filters []dto.ChannelFilter) (bool, dto.ChannelFilterKind) {
	if ch == nil || trace.budgetBlocked(ch) {
		return false, ""
	}
	for _, kind := range filterEvalOrder {
		for _, filter := range filters {
			if filter.Kind != kind {
				continue
			}
			if !channelMatchesFilter(ch, modelName, filter) {
				return false, kind
			}
		}
	}
	return true, ""
}

// filterCandidateIDs applies filters to a cached candidate id list.
// Caller must hold channelSyncLock (read lock). The input slice is never mutated.
// A missing id in channelsIDM is kept for request_path (downstream consistency
// error) and dropped for the other filters.
func (trace *ChannelSelectionTrace) filterCandidateIDs(ids []int, modelName string, filters []dto.ChannelFilter, group ...string) (kept []int, emptiedBy dto.ChannelFilterKind) {
	if len(group) > 0 {
		filters = dto.FiltersForGroup(filters, group[0])
	}
	if len(ids) == 0 {
		return ids, ""
	}
	kept = ids
	for i, id := range ids {
		if ch := channelsIDM[id]; ch != nil && trace.budgetBlocked(ch) {
			kept = slices.Clone(ids[:i])
			for _, candidate := range ids[i+1:] {
				if other := channelsIDM[candidate]; other == nil || !trace.budgetBlocked(other) {
					kept = append(kept, candidate)
				}
			}
			break
		}
	}
	for _, kind := range filterEvalOrder {
		kindFilters := filtersByKind(filters, kind)
		if len(kindFilters) == 0 {
			continue
		}
		next := make([]int, 0, len(kept))
		for _, id := range kept {
			channel, exists := channelsIDM[id]
			if kind == dto.FilterModelContract && (channel == nil || channel.Status != common.ChannelStatusEnabled) {
				continue
			}
			if candidatePassesKindFilters(channel, exists, modelName, kind, kindFilters) {
				next = append(next, id)
			}
		}
		if len(kept) > 0 && len(next) == 0 {
			return next, kind
		}
		kept = next
	}
	return kept, ""
}

func filtersByKind(filters []dto.ChannelFilter, kind dto.ChannelFilterKind) []dto.ChannelFilter {
	var matched []dto.ChannelFilter
	for _, filter := range filters {
		if filter.Kind == kind {
			matched = append(matched, filter)
		}
	}
	return matched
}

func candidatePassesKindFilters(ch *Channel, exists bool, modelName string, kind dto.ChannelFilterKind, filters []dto.ChannelFilter) bool {
	if kind == dto.FilterRequestPath && !exists {
		return true
	}
	if !exists || ch == nil {
		return false
	}
	for _, filter := range filters {
		if !channelMatchesFilter(ch, modelName, filter) {
			return false
		}
	}
	return true
}

func extractExcludedChannelIDs(filters []dto.ChannelFilter) map[int]struct{} {
	var excluded map[int]struct{}
	for _, filter := range filters {
		if filter.Kind != dto.FilterExcludeChannelIDs || len(filter.ExcludeChannelIDs) == 0 {
			continue
		}
		if excluded == nil {
			excluded = make(map[int]struct{}, len(filter.ExcludeChannelIDs))
		}
		for _, id := range filter.ExcludeChannelIDs {
			if id > 0 {
				excluded[id] = struct{}{}
			}
		}
	}
	return excluded
}

func channelMatchesFilter(ch *Channel, modelName string, filter dto.ChannelFilter) bool {
	switch filter.Kind {
	case dto.FilterModelContract:
		if filter.ContractGroup != "" && filter.ContractGroup != "auto" {
			return filter.ContractChannels[filter.ContractGroup][ch.Id]
		}
		// Before Auto picks a group, affinity can only nominate a potential peer.
		for _, allowed := range filter.ContractChannels {
			if allowed[ch.Id] {
				return true
			}
		}
		return false
	case dto.FilterRelayFile:
		if ch.Type != constant.ChannelTypeOpenAI && ch.Type != constant.ChannelTypeNewAPI {
			return false
		}
		if filter.FileChannelID != 0 && ch.Id != filter.FileChannelID {
			return false
		}
		if !filter.RequireAstraVideoRead {
			return true
		}
		// GetSetting clears invalid settings in storage; cached selection must be read-only.
		var settings kitdto.ChannelSettings
		return ch.Setting != nil && common.UnmarshalJsonStr(*ch.Setting, &settings) == nil && settings.AstraVideoReadEnabled
	case dto.FilterRequestPath:
		if filter.RequestPath == "" {
			return true
		}
		if !constant.IsAdvancedCustomChannel(ch.Type) {
			return true
		}
		config := ch.GetOtherSettings().AdvancedCustom
		if config == nil {
			return false
		}
		if config.SupportsPathForModel(filter.RequestPath, modelName) {
			return true
		}
		switch {
		case filter.RequestPath == "/v1/messages/count_tokens":
			return config.SupportsPathForModel("/v1/messages", modelName)
		case filter.RequestPath == "/v1/responses/input_tokens":
			return config.SupportsPathForModel("/v1/responses", modelName)
		case strings.HasSuffix(filter.RequestPath, ":countTokens"):
			fallbackPath := strings.TrimSuffix(filter.RequestPath, ":countTokens") + ":generateContent"
			return config.SupportsPathForModel(fallbackPath, modelName)
		default:
			return false
		}
	case dto.FilterTaskPluginIdentity:
		if filter.TaskPluginKey == "" {
			return ch.Type != constant.ChannelTypeTaskPlugin || providerChannelServes(ch, filter.RequestPath, modelName)
		}
		if ch.Type == constant.ChannelTypeTaskPlugin || ch.Type == constant.ChannelTypeNewAPI {
			// A New API channel serves every plugin it is extended with; the
			// pinned plugin or any shared-model candidate may execute there.
			setting := ch.GetSetting()
			return setting.BindsTaskPlugin(filter.TaskPluginKey) || slices.ContainsFunc(filter.TaskPluginKeys, setting.BindsTaskPlugin)
		}
		return slices.Contains(filter.TaskPluginChannelTypes, ch.Type)
	case dto.FilterTaskPluginEndpoint:
		pluginChannel := slices.Contains(filter.TaskPluginChannelTypes, ch.Type)
		if ch.Type == constant.ChannelTypeTaskPlugin || ch.Type == constant.ChannelTypeNewAPI {
			pluginChannel = slices.ContainsFunc(filter.TaskPluginKeys, ch.GetSetting().BindsTaskPlugin)
		}
		relayChannel := ch.Type != constant.ChannelTypeTaskPlugin || providerChannelServes(ch, filter.RequestPath, modelName)
		if filter.TaskPluginRelayOnly {
			return relayChannel && !pluginChannel
		}
		// Ordinary channels and matching plugin channels compete using the same
		// group, priority, weight, affinity, and pin rules. Unrelated type-61
		// plugins cannot execute this endpoint unless their relay routes do.
		return relayChannel || pluginChannel
	case dto.FilterResponsesWebSocket:
		if !ch.GetSetting().ResponsesWebSocketEnabled {
			return false
		}
		switch ch.Type {
		case constant.ChannelTypeOpenAI, constant.ChannelTypeAzure, constant.ChannelTypeCodex, constant.ChannelTypeSub2API, constant.ChannelTypeNewAPI:
			return true
		case constant.ChannelTypeAdvancedCustom:
			// The session forwards native Responses events without protocol
			// conversion, so only a converter-free /v1/responses route qualifies.
			route, ok := ch.GetOtherSettings().AdvancedCustom.MatchPathForModel("/v1/responses", modelName)
			return ok && route.IsNative()
		case constant.ChannelTypeTaskPlugin:
			// The same rule on the relay routes of the channel's plugin.
			plugin, ok := jsplugin.DefaultRegistry.Get(ch.GetSetting().TaskPluginKey)
			return ok && plugin.Meta.ChannelServesResponsesWebSocket(ch.GetOtherSettings().PluginRoutes, modelName)
		default:
			return false
		}
	default:
		return true
	}
}

// providerChannelServes reports a task plugin channel whose plugin relays
// requestPath for modelName through its relay routes, as an Advanced Custom
// channel with those routes would.
func providerChannelServes(ch *Channel, requestPath, modelName string) bool {
	if ch.Type != constant.ChannelTypeTaskPlugin || requestPath == "" {
		return false
	}
	plugin, ok := jsplugin.DefaultRegistry.Get(ch.GetSetting().TaskPluginKey)
	if !ok || !plugin.Meta.HasProviderPart() {
		return false
	}
	_, ok = plugin.Meta.ChannelRelayRoute(ch.GetOtherSettings().PluginRoutes, requestPath, modelName)
	return ok
}
