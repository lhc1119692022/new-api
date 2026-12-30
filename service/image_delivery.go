package service

import (
	"bytes"
	"context"
	"encoding/base64"
	"errors"
	"net/http"
	"strings"
	"time"

	"github.com/MoeForge/moego/ojson"
	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/QuantumNous/new-api/relaykit/types"
	"github.com/gin-gonic/gin"
)

// ImageDeliveryReceipt describes a completed generation with missing outputs.
// It is not a request error: existing images are payable and must not be retried.
type ImageDeliveryReceipt struct {
	Status    string `json:"status"`
	Requested int    `json:"requested"`
	Delivered int    `json:"delivered"`
}

// PartialImageDelivery uses the same distinct output count as settlement.
// Layer and sequence maxima are ceilings, not promises of independent images.
func PartialImageDelivery(info *relaycommon.RelayInfo) *ImageDeliveryReceipt {
	if info == nil || info.ImageLayerTask || info.DeliveredImageCount <= 0 {
		return nil
	}
	// A legacy price ratio can be a multiplier, not an authorized batch.
	// Use the validated quantity frozen before this attempt was submitted.
	requested := info.ImageRequestCount
	if info.DeliveredImageCount >= requested {
		return nil
	}
	if req, ok := info.Request.(*dto.ImageRequest); ok && req != nil && ojson.ParseBytes(req.Extra["sequential_image_generation"]).Str == "auto" {
		return nil
	}
	return &ImageDeliveryReceipt{Status: "partial", Requested: requested, Delivered: info.DeliveredImageCount}
}

// ImageDelivery reports gateway observations, not a receipt from the end user.
// Never include provider URLs, prompts, image bytes or raw network errors.
type ImageDelivery struct {
	*ImageDeliveryReceipt
	Source        string `json:"source"`
	Response      string `json:"response"`
	Fetch         string `json:"fetch"`
	FetchStatus   int    `json:"fetch_status,omitempty"`
	FetchBytes    int    `json:"fetch_bytes,omitempty"`
	FetchMillis   int64  `json:"fetch_ms,omitempty"`
	ResponseBytes int    `json:"response_bytes"`
	Write         string `json:"write"`
	Retention     string `json:"retention"`
	ExpiresAt     int64  `json:"expires_at,omitempty"`
}

// OpenAIImagePayloadFields recognizes the same representations for counting,
// delivery and probes. Neither metadata nor a blank URL is an image.
func OpenAIImagePayloadFields(item ojson.Result, validate bool) (bool, string) {
	url, b64 := item.Get("url"), item.Get("b64_json")
	hasURL := url.Type == ojson.String && strings.TrimSpace(url.Str) != ""
	if b64.Type == ojson.String && b64.Str != "" && (!validate || ValidImageBase64(b64.Str)) {
		return hasURL, b64.Str
	}
	return hasURL, ""
}

// OpenAIImageIndex is the provider's output identity, shared by billing and delivery.
func OpenAIImageIndex(item ojson.Result) (int, bool) {
	index := item.Get("image_index")
	return int(index.Int()), index.Type == ojson.Number && index.Float() >= 0 && index.Float() < dto.MaxImageN && index.Float() == float64(index.Int())
}

// DeliverOpenAIImage runs after the provider output has been counted. A CDN
// failure must never turn a completed order into a second paid generation.
func DeliverOpenAIImage(c *gin.Context, info *relaycommon.RelayInfo, resp *http.Response, body []byte) *types.NewAPIError {
	task := currentImageRequestTask(c)
	req, _ := info.Request.(*dto.ImageRequest)
	format := ""
	if req != nil {
		format = strings.ToLower(strings.TrimSpace(req.ResponseFormat))
	}
	strict := format == "b64_json" || format == "base64"
	zhipu := info.ChannelMeta != nil && info.ChannelType == constant.ChannelTypeZhipu_v4
	// Async workers can lose outputs while saving artifacts. They attach the
	// final receipt after storage and settlement, not to the temporary body.
	async := common.GetContextKeyString(c, constant.ContextKeyAsyncImageTaskId) != ""
	receipt := PartialImageDelivery(info)
	if !info.IsStream && !async && receipt != nil {
		doc := ojson.NewDoc(body)
		if relaycommon.SetJSONMember(doc, "", "image_delivery", receipt) == nil {
			body = doc.Bytes()
			resp.Header.Del("ETag")
			resp.Header.Del("Content-Encoding")
			resp.Header.Del("Content-Range")
		}
	}
	if req == nil || info.IsStream || async || task == nil && !strict && !zhipu {
		IOCopyBytesGracefully(c, resp, body)
		if _, disconnected := GetClientDisconnectInfo(c); disconnected {
			SaveRecoveredImageTask(c, info, body)
		}
		return nil
	}

	data := ojson.GetBytesNoCopy(body, "data")
	items := data.Array()
	var hasURL, hasBytes bool
	// Keep the existing extended retention for incomplete sequences even
	// though their output ceiling is not a user-facing shortfall.
	partial := !info.ImageLayerTask && info.DeliveredImageCount > 0 && info.DeliveredImageCount < info.RequestedImageCount()
	for _, item := range items {
		if itemErr := item.Get("error"); itemErr.Exists() && itemErr.Type != ojson.Null {
			partial = true
		}
		url, encoded := OpenAIImagePayloadFields(item, true)
		hasURL = hasURL || url
		hasBytes = hasBytes || encoded != ""
	}
	d := &ImageDelivery{ImageDeliveryReceipt: receipt, Fetch: "not_needed", Write: "not_attempted", Retention: "disabled"}
	if task != nil {
		task.delivery = d
	}
	switch {
	case hasURL && hasBytes:
		d.Source = "mixed"
	case hasURL:
		d.Source = "url"
	case hasBytes:
		d.Source = "b64_json"
	default:
		d.Source = "none"
	}
	d.Response = d.Source
	inline := strict || format == "" && (zhipu || strings.HasPrefix(strings.ToLower(info.OriginModelName), "gpt-image-"))
	retain := task != nil && retainSyncImage(c, req, info)
	output, snapshot := body, body
	if hasURL && (inline || retain) {
		// A partial fallback may retain valid images, never replace the outgoing body.
		items = imageDeliveryEntries(items, info)
		started := time.Now()
		snapshot = d.inlineURLs(c.Request.Context(), data, items, body, info, retain && !strict)
		d.FetchMillis = time.Since(started).Milliseconds()
		if snapshot == nil && strict && c.Request.Context().Err() == nil {
			// Fail before writing or settling, like a failed Replicate download.
			// Only callers accepting the provider default may fall back to URLs.
			d.Response, d.Retention = "error", "unavailable"
			RequestPolicy(c).imageRetryBlocked = true
			return types.NewErrorWithStatusCode(errors.New("failed to retrieve completed image for Base64 delivery"), types.ErrorCodeBadResponse, http.StatusBadGateway, types.ErrOptionWithSkipRetry())
		}
		if snapshot != nil && inline {
			output, d.Response = snapshot, "b64_json"
			resp.Header.Del("ETag")
			resp.Header.Del("Content-Encoding")
			resp.Header.Del("Content-Range")
		}
	}
	d.ResponseBytes, d.Write = len(output), "gateway_written"
	IOCopyBytesGracefully(c, resp, output)
	if _, disconnected := GetClientDisconnectInfo(c); disconnected {
		d.Write, d.Retention = "disconnected", "failed"
		if snapshot == nil {
			snapshot = body
		}
		if !imageStorageAllowed(c, req) {
			d.Retention = "disabled"
		} else if SaveRecoveredImageTask(c, info, snapshot) != "" {
			d.Retention = "recovered"
		}
	} else if retain {
		created := ojson.GetBytesNoCopy(body, "created").Int()
		d.ExpiresAt, d.Retention = task.retainDeliveredImage(created, items, partial || snapshot == nil)
	}
	return nil
}

// Prefer inline bytes for the same indexed output. For unindexed split
// representations, only remove redundant URL entries when the image counter
// has already identified fewer distinct outputs than there are entries.
func imageDeliveryEntries(items []ojson.Result, info *relaycommon.RelayInfo) []ojson.Result {
	selected := make([]ojson.Result, 0, len(items))
	positions := make(map[int]int)
	outputs, unindexedBytes := 0, 0
	for _, item := range items {
		hasURL, encoded := OpenAIImagePayloadFields(item, true)
		if hasURL || encoded != "" {
			if index, indexed := OpenAIImageIndex(item); indexed {
				if pos, exists := positions[index]; exists {
					if encoded != "" {
						selected[pos] = item
					}
					continue
				}
				positions[index] = len(selected)
			} else if encoded != "" && !hasURL {
				unindexedBytes++
			}
			outputs++
		}
		selected = append(selected, item)
	}
	if !info.ImageLayerTask && info.DeliveredImageCount > 0 && outputs > info.DeliveredImageCount && unindexedBytes > 0 {
		redundant := min(unindexedBytes, outputs-info.DeliveredImageCount)
		kept := selected[:0]
		for _, item := range selected {
			if _, indexed := OpenAIImageIndex(item); !indexed && redundant > 0 {
				if url, encoded := OpenAIImagePayloadFields(item, true); url && encoded == "" {
					redundant--
					continue
				}
			}
			kept = append(kept, item)
		}
		selected = kept
	}
	return selected
}

// One deadline and one byte budget cover the entire batch. Fall back to the
// intact provider response rather than returning a partially converted batch.
func (d *ImageDelivery) inlineURLs(ctx context.Context, data ojson.Result, items []ojson.Result, body []byte, info *relaycommon.RelayInfo, retainPartial bool) []byte {
	ctx, cancel := context.WithTimeout(ctx, imageDownloadTimeout)
	defer cancel()
	limit := maxLocalImageArtifactBytes
	if mb := constant.MaxFileDownloadMB; mb > 0 && mb < limit>>20 {
		limit = mb << 20
	}
	var converted bytes.Buffer
	if data.IsArray() {
		converted.WriteByte('[')
	}
	var sizes []string
	attempts := 0
	failed := false
	for i, item := range items {
		if i > 0 {
			converted.WriteByte(',')
		}
		hasURL, encoded := OpenAIImagePayloadFields(item, true)
		if !hasURL {
			converted.WriteString(item.Raw)
			continue
		}
		entry := ojson.NewDoc([]byte(item.Raw))
		if relaycommon.DeleteJSONMember(entry, "url") != nil {
			d.Fetch = "format_failed"
			return nil
		}
		if encoded == "" {
			if attempts >= maxImageArtifactFiles || ctx.Err() != nil || d.FetchBytes >= limit {
				if !failed {
					d.Fetch = "budget_exhausted"
				}
				return nil
			}
			attempts++
			location := strings.TrimSpace(item.Get("url").Str)
			raw, status, reason := downloadOpenAIImage(ctx, location, limit-d.FetchBytes, &d.FetchBytes)
			if !failed {
				d.FetchStatus = status
			}
			var size string
			if reason == "" {
				size, reason = VerifyImageRaster(raw, 16<<20)
			}
			if reason != "" {
				if !failed {
					d.Fetch = reason
				}
				if !retainPartial {
					return nil
				}
				// Preserve the first error and try later, independent URLs once
				// within the same deadline, byte and attempt limits.
				failed = true
				continue
			}
			if relaycommon.SetJSONMember(entry, "", "b64_json", base64.StdEncoding.EncodeToString(raw)) != nil {
				d.Fetch = "format_failed"
				return nil
			}
			sizes = append(sizes, size)
		}
		items[i] = ojson.GetBytesNoCopy(entry.Bytes(), "@this")
		converted.Write(entry.Bytes())
	}
	if failed {
		return nil
	}
	if data.IsArray() {
		converted.WriteByte(']')
	}
	doc := ojson.NewDoc(body)
	if err := doc.SetRawBytes("data", converted.Bytes()); err != nil {
		d.Fetch = "format_failed"
		return nil
	}
	// Replace unknown URL dimensions only for a fully verified batch. Indexed
	// repeats can have fewer counted outputs than URLs; do not inflate them.
	if len(sizes) == info.ImageSizes.Unknown {
		info.ImageSizes.Actual = append(info.ImageSizes.Actual, sizes...)
		info.ImageSizes.Unknown = 0
	}
	if len(sizes) > 0 {
		d.Fetch = "verified"
	}
	return doc.Bytes()
}
