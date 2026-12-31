package channelrouting

import "slices"

// Channel is the routing projection of a model-pool channel. It deliberately
// contains no credentials or provider details; selection only needs the
// configured order and a health snapshot supplied by the caller.
type Channel struct {
	ID        int
	Priority  int64
	Weight    int
	Healthy   bool
	Available bool
}

// ModelRequest carries the request-local routing position. Retry advances to
// the next configured priority tier; it never randomizes a healthy tier.
type ModelRequest struct {
	Model string
	Group string
	Retry int
}

// selectChannelByPriority selects the first available healthy channel in the
// requested priority tier. Ties are deterministic: higher weight first, then
// the stable channel ID. When every tier is degraded, recovery time takes
// precedence; ties retain the configured order.
func selectChannelByPriority(channels []Channel, request ModelRequest) Channel {
	if len(channels) == 0 {
		return Channel{}
	}
	ordered := slices.Clone(channels)
	slices.SortFunc(ordered, func(left, right Channel) int {
		if left.Priority != right.Priority {
			if left.Priority > right.Priority {
				return -1
			}
			return 1
		}
		if left.Weight != right.Weight {
			if left.Weight > right.Weight {
				return -1
			}
			return 1
		}
		if left.ID < right.ID {
			return -1
		}
		if left.ID > right.ID {
			return 1
		}
		return 0
	})

	tiers := make([]int64, 0, len(ordered))
	for _, channel := range ordered {
		if len(tiers) == 0 || tiers[len(tiers)-1] != channel.Priority {
			tiers = append(tiers, channel.Priority)
		}
	}
	start := request.Retry
	if start < 0 {
		start = 0
	}
	if start >= len(tiers) {
		start = len(tiers) - 1
	}
	var fallback, probe Channel
	var earliest int64
	for _, channel := range ordered {
		if channel.Priority > tiers[start] || !channel.Available {
			continue
		}
		if channel.Healthy {
			return channel
		}
		if fallback.ID == 0 {
			fallback = channel
		}
		until, ok := recoveryTime(channel.ID, request.Model)
		if ok && (probe.ID == 0 || until < earliest) {
			probe, earliest = channel, until
		}
	}
	if probe.ID != 0 {
		return probe
	}
	return fallback
}

// SelectChannelByPriority is the package boundary used by model selection.
func SelectChannelByPriority(channels []Channel, request ModelRequest) Channel {
	return selectChannelByPriority(channels, request)
}
