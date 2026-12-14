package controller

import (
	"context"
	"io"
	"net/http"
	"slices"
	"sync"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/gin-gonic/gin"
)

type channelPriceSyncResult struct {
	ChannelID   int      `json:"channel_id"`
	ChannelName string   `json:"channel_name"`
	Synced      int      `json:"synced"`
	Missing     []string `json:"missing"`
	Status      string   `json:"status"`
}

type profitPriceSyncReport struct {
	Channels       []channelPriceSyncResult `json:"channels"`
	TotalChannels  int                      `json:"total_channels"`
	SyncedChannels int                      `json:"synced_channels"`
	SyncedModels   int                      `json:"synced_models"`
	MissingModels  int                      `json:"missing_models"`
	FailedChannels int                      `json:"failed_channels"`
}

// Fetch each public catalogue once per sync, even when multiple channels use
// different upstream groups, model lists or aliases on the same service.
func lookupChannelPriceLists(ctx context.Context, channels []*model.Channel, results []channelPriceSyncResult) []*model.ChannelPriceList {
	requests := make([]fetchChannelUpstreamRatiosRequest, len(channels))
	lists := make([]*model.ChannelPriceList, len(channels))
	sources := make(map[upstreamPricingSource][]int)
	for i, ch := range channels {
		results[i] = channelPriceSyncResult{ChannelID: ch.Id, ChannelName: ch.Name, Status: "unsupported"}
		requests[i].IncludeModelPrices = true
		source, err := requests[i].resolveSource(ch)
		if err != nil {
			results[i].Status = "failed"
			continue
		}
		if source.endpoint != "" && len(requests[i].Models) > 0 {
			sources[source] = append(sources[source], i)
		}
	}

	var workers sync.WaitGroup
	slots := make(chan struct{}, maxConcurrentFetches)
	for source, indices := range sources {
		slots <- struct{}{}
		workers.Go(func() {
			defer func() { <-slots }()
			catalog, err := source.fetch(ctx, true)
			for _, i := range indices {
				if err != nil || ctx.Err() != nil {
					results[i].Status = "failed"
					continue
				}
				list := catalog.discoverChannelPrices(requests[i])
				if len(list.UpstreamPrices) > 0 || len(list.UnsupportedModels) > 0 {
					lists[i] = &list
				}
			}
		})
	}
	workers.Wait()
	return lists
}

func SyncProfitPrices(c *gin.Context) {
	// Only an omitted filter selects all channels. A malformed selection
	// must never widen a targeted sync to the entire site.
	body := make(map[string]common.RawMessage)
	if err := common.DecodeJsonBody(c.Request.Body, &body); body == nil || (err != nil && err != io.EOF) {
		common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage("Invalid parameters"))
		return
	}
	ctx, cancel := context.WithTimeout(c.Request.Context(), 25*time.Second)
	defer cancel()
	query := model.DB.WithContext(ctx).
		Select("id", "name", "type", "base_url", "setting", "models", "model_mapping", "group").
		Where("status = ?", common.ChannelStatusEnabled).Order("id ASC")
	if len(body) > 0 {
		var ids []int
		if len(body) != 1 || common.Unmarshal(body["channel_ids"], &ids) != nil || len(ids) == 0 || slices.Min(ids) < 1 {
			common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage("Invalid parameters"))
			return
		}
		query = query.Where("id IN ?", ids)
	}
	var channels []*model.Channel
	if err := query.Find(&channels).Error; err != nil {
		common.ApiErrorT(c, "Failed to query channels")
		return
	}
	report := profitPriceSyncReport{
		Channels:      make([]channelPriceSyncResult, len(channels)),
		TotalChannels: len(channels),
	}
	lists := lookupChannelPriceLists(ctx, channels, report.Channels)
	for i, ch := range channels {
		result := &report.Channels[i]
		list := lists[i]
		if list != nil {
			// SaveDiscoveredPrices merges older quotes for absent models.
			// Count only prices retrieved during this sync.
			count := len(list.UpstreamPrices)
			if err := model.SaveDiscoveredPrices(ch, *list); err != nil {
				result.Status = "failed"
			} else {
				result.Synced = count
			}
		}
	}
	pending, err := model.PendingChannelPriceModels(channels)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	for i, ch := range channels {
		result := &report.Channels[i]
		result.Missing = pending[ch.Id]
		report.MissingModels += len(result.Missing)
		if result.Status == "failed" {
			report.FailedChannels++
		} else if result.Synced > 0 {
			report.SyncedChannels++
			report.SyncedModels += result.Synced
			result.Status = "synced"
			if len(result.Missing) > 0 {
				result.Status = "partial"
			}
		}
	}
	recordManageAudit(c, "option.profit_price_sync", map[string]any{
		"total_channels":  report.TotalChannels,
		"synced_channels": report.SyncedChannels,
		"synced_models":   report.SyncedModels,
		"missing_models":  report.MissingModels,
		"failed_channels": report.FailedChannels,
	})
	common.ApiSuccess(c, report)
}
