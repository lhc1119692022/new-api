package dto

type ChannelPinSource string

const (
	PinSourceToken      ChannelPinSource = "token"       // Rank 0, highest
	PinSourceOriginTask ChannelPinSource = "origin_task" // Rank 10
)

const (
	PinRankToken      = 0
	PinRankOriginTask = 10
)

type PinRetryMode int

const (
	PinRetrySameChannel PinRetryMode = iota
	PinRetrySingleAttempt
)

func (m PinRetryMode) Stricter(other PinRetryMode) PinRetryMode {
	if m == PinRetrySingleAttempt || other == PinRetrySingleAttempt {
		return PinRetrySingleAttempt
	}
	return PinRetrySameChannel
}

type ChannelPin struct {
	ChannelId int
	Source    ChannelPinSource
	Rank      int
	RetryMode PinRetryMode
}

type ChannelFilterKind string

const (
	FilterModelContract      ChannelFilterKind = "model_contract"
	FilterRequestPath        ChannelFilterKind = "request_path"
	FilterRelayFile          ChannelFilterKind = "relay_file"
	FilterTaskPluginEndpoint ChannelFilterKind = "task_plugin_endpoint"
	FilterTaskPluginIdentity ChannelFilterKind = "task_plugin_identity"
	FilterResponsesWebSocket ChannelFilterKind = "responses_websocket"
	FilterExcludeChannelIDs  ChannelFilterKind = "exclude_channel_ids"
)

type ChannelFilter struct {
	// Keys are server-resolved execution groups and channel IDs, never supplied by the client.
	ContractChannels       map[string]map[int]bool
	ContractGroup          string
	Kind                   ChannelFilterKind
	RequestPath            string
	FileChannelID          int
	RequireAstraVideoRead  bool
	TaskPluginKey          string
	TaskPluginKeys         []string
	TaskPluginChannelTypes []int
	// TaskPluginRelayOnly excludes endpoint candidates after an ordinary relay
	// channel wins selection, so retries keep using the same protocol handler.
	TaskPluginRelayOnly bool
	// ExcludeChannelIDs lists channel IDs already attempted during the current
	// request so retries prefer untried peers at the same priority before
	// falling back.
	ExcludeChannelIDs []int
}

// FiltersForGroup binds Auto candidates to their own group's capability and
// price without mutating the immutable filters reused by the next attempt.
func FiltersForGroup(filters []ChannelFilter, group string) []ChannelFilter {
	for i := range filters {
		if filters[i].Kind == FilterModelContract {
			out := append([]ChannelFilter(nil), filters...)
			out[i].ContractGroup = group
			return out
		}
	}
	return filters
}

type ChannelConstraints struct {
	Pins    []ChannelPin
	Filters []ChannelFilter
	// SingleAttempt limits an administrative route check without bypassing affinity or filters.
	SingleAttempt bool
}

func (cc *ChannelConstraints) AddPin(p ChannelPin) {
	if cc == nil {
		return
	}
	cc.Pins = append(cc.Pins, p)
}

func (cc *ChannelConstraints) AddFilter(f ChannelFilter) {
	if cc == nil {
		return
	}
	cc.Filters = append(cc.Filters, f)
}

// ResolvedPin returns the winning pin after priority resolution.
// Lowest Rank wins. Pins that name the same channel are merged (stricter RetryMode).
// overridden lists pins that lost to a different channel (for warn logging).
func (cc *ChannelConstraints) ResolvedPin() (ChannelPin, bool, []ChannelPin) {
	if cc == nil || len(cc.Pins) == 0 {
		return ChannelPin{}, false, nil
	}

	merged := make(map[int]ChannelPin, len(cc.Pins))
	order := make([]int, 0, len(cc.Pins))
	for _, pin := range cc.Pins {
		existing, seen := merged[pin.ChannelId]
		if !seen {
			merged[pin.ChannelId] = pin
			order = append(order, pin.ChannelId)
			continue
		}
		existing.RetryMode = existing.RetryMode.Stricter(pin.RetryMode)
		if pin.Rank < existing.Rank {
			existing.Rank = pin.Rank
			existing.Source = pin.Source
		}
		merged[pin.ChannelId] = existing
	}

	winner := merged[order[0]]
	for _, channelID := range order[1:] {
		candidate := merged[channelID]
		if candidate.Rank < winner.Rank {
			winner = candidate
		}
	}

	var overridden []ChannelPin
	for _, channelID := range order {
		candidate := merged[channelID]
		if candidate.ChannelId != winner.ChannelId {
			overridden = append(overridden, candidate)
		}
	}
	return winner, true, overridden
}

func (cc *ChannelConstraints) SuppressesRetry() bool {
	if cc != nil && cc.SingleAttempt {
		return true
	}
	pin, found, _ := cc.ResolvedPin()
	return found && pin.RetryMode == PinRetrySingleAttempt
}
