package service

import (
	"cmp"
	"context"
	"maps"
	"math"
	"slices"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/pkg/billingexpr"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/QuantumNous/new-api/setting/billing_setting"
	"github.com/QuantumNous/new-api/setting/console_setting"
)

type PersonalUsageRow struct {
	UserID        int      `json:"user_id"`
	Username      string   `json:"username"`
	ModelName     string   `json:"model_name"`
	CreatedAt     int64    `json:"created_at"`
	Count         int      `json:"count"`
	Quota         int      `json:"quota"`
	OfficialQuota *float64 `json:"official_quota,omitempty"`
	TokenUsed     int      `json:"token_used"`
	Input         *int     `json:"input_tokens,omitempty"`
	Output        *int     `json:"output_tokens,omitempty"`
	CacheRead     int64    `json:"cache_read_tokens"`
	CacheCreation int64    `json:"cache_creation_tokens"`
}

type usageDetail struct {
	Claude        bool              `json:"claude"`
	Semantic      string            `json:"usage_semantic"`
	TotalInput    int               `json:"input_tokens_total"`
	Read          int               `json:"cache_tokens"`
	Write         int               `json:"cache_write_tokens"`
	Creation      int               `json:"cache_creation_tokens"`
	ShortCreation int               `json:"cache_creation_tokens_5m"`
	HourCreation  int               `json:"cache_creation_tokens_1h"`
	LongCreation  int               `json:"cache_creation_tokens_12h"`
	ImageInput    int               `json:"image_output"` // historical name for prompt image tokens
	CachedImage   *int              `json:"image_cache_tokens"`
	TaskID        string            `json:"task_id"`
	Actual        *int              `json:"actual_quota"`
	Surcharges    common.RawMessage `json:"tool_surcharges"`
	AudioInput    int               `json:"audio_input_token_count"`
}

func (d usageDetail) tokens(log *model.Log) (*dto.Usage, int) {
	read := max(0, d.Read)
	writes := max(0, d.Write, d.Creation, d.ShortCreation+d.HourCreation+d.LongCreation)
	usage := &dto.Usage{
		PromptTokens:     max(0, log.PromptTokens),
		CompletionTokens: max(0, log.CompletionTokens),
		PromptTokensDetails: dto.InputTokenDetails{
			CachedTokens:     read,
			CacheWriteTokens: writes,
			ImageTokens:      max(0, d.ImageInput),
		},
	}
	if d.CachedImage != nil {
		usage.PromptTokensDetails.CachedTokensDetails = &dto.CachedTokenDetails{ImageTokens: d.CachedImage}
	}
	input := max(usage.PromptTokens, read)
	if d.Claude || d.Semantic == "anthropic" {
		usage.UsageSemantic = "anthropic"
		usage.ClaudeCacheCreation5mTokens = max(0, d.ShortCreation)
		usage.ClaudeCacheCreation1hTokens = max(0, d.HourCreation)
		input = usage.PromptTokens + read + writes
	} else if d.LongCreation > 0 {
		usage.PromptTokensDetails.CacheWriteTokensDetails = &dto.CacheWriteTokenDetails{TTL12hTokens: d.LongCreation}
	}
	if d.TotalInput > 0 {
		input = d.TotalInput
	}
	if usage.UsageSemantic != "anthropic" {
		usage.PromptTokens = input
	}
	return usage, input
}

// Reprice each request before grouping: a context threshold applies to one
// request, and input/output/cache prices need not scale together.
func referenceUSD(row *PersonalUsageRow, ref *console_setting.OfficialModelPrice, usage *dto.Usage, input int, request billingexpr.RequestInput) (float64, bool) {
	if ref != nil {
		if ref.USDPerRequest != nil {
			return *ref.USDPerRequest, true
		}
		if input > 0 && ref.InputUSDPerMillion == nil || usage.CompletionTokens > 0 && ref.OutputUSDPerMillion == nil {
			return 0, false
		}
		var cost float64
		if ref.InputUSDPerMillion != nil {
			cost += float64(input) * *ref.InputUSDPerMillion
		}
		if ref.OutputUSDPerMillion != nil {
			cost += float64(usage.CompletionTokens) * *ref.OutputUSDPerMillion
		}
		return cost / 1e6, input+usage.CompletionTokens > 0
	}
	expr := billing_setting.GetReferenceExpr(row.ModelName, row.CreatedAt)
	if expr == "" {
		return 0, false
	}
	vars := billingexpr.UsedVars(expr)
	if vars["video_seconds"] && request.VideoSeconds == nil {
		return 0, false
	}
	if vars["img"] {
		// Fixed-price image relays sometimes return only a placeholder
		// prompt token. Image count cannot recover billable output tokens.
		details := usage.PromptTokensDetails
		if usage.CompletionTokens == 0 || details.CachedTokens > 0 && details.ImageTokens > 0 && details.CachedTokensDetails == nil {
			return 0, false
		}
	}
	params := BuildTieredTokenParams(usage, usage.UsageSemantic == "anthropic", vars)
	raw, trace, err := billingexpr.RunExprWithRequest(expr, params, request)
	if err != nil || trace.BillingUnit == billingexpr.BillingUnitToken && input+usage.CompletionTokens == 0 {
		return 0, false
	}
	return raw / 1e6, true
}

func (row *PersonalUsageRow) addReference(usd float64, known bool) {
	if row.OfficialQuota == nil {
		return
	}
	total := *row.OfficialQuota + usd*common.QuotaPerUnit
	if !known || usd < 0 || math.IsNaN(total) || math.IsInf(total, 0) {
		row.OfficialQuota = nil
		return
	}
	*row.OfficialQuota = total
}

type usageKey struct {
	name string
	hour int64
}

// PersonalUsage reads the same settlement records as the usage log. Keep old
// hourly aggregates when their source logs have aged out, without inventing
// an input/output split or inferring a list price from a discounted charge.
func PersonalUsage(ctx context.Context, userID int, start, end int64) ([]*PersonalUsageRow, error) {
	if end == 0 {
		end = common.GetTimestamp()
	}
	prices := console_setting.GetOfficialModelPrices()
	rows := make(map[usageKey]*PersonalUsageRow)
	tasks := make(map[string]*PersonalUsageRow)
	query := model.LOG_DB.WithContext(ctx).Model(&model.Log{}).
		Select("username", "model_name", "created_at", "type", "quota", "prompt_tokens", "completion_tokens", "other").
		Where("user_id = ? AND created_at >= ? AND created_at <= ? AND type IN ?", userID, start, end, []int{model.LogTypeConsume, model.LogTypeRefund}).
		Where("NOT (COALESCE(token_id, 0) = 0 AND COALESCE(token_name, '') = ?)", "Model test")
	cursor, err := query.Rows()
	if err != nil {
		return nil, err
	}
	defer cursor.Close()
	for cursor.Next() {
		var log model.Log
		if err := model.LOG_DB.ScanRows(cursor, &log); err != nil {
			return nil, err
		}
		key := usageKey{log.ModelName, log.CreatedAt - log.CreatedAt%3600}
		row := rows[key]
		if row == nil {
			row = &PersonalUsageRow{
				UserID: userID, Username: log.Username, ModelName: key.name,
				CreatedAt: max(start, key.hour),
				Input:     new(int), Output: new(int), OfficialQuota: new(float64),
			}
			rows[key] = row
		}
		if log.Type == model.LogTypeRefund {
			row.Quota -= log.Quota
			continue
		}
		var detail usageDetail
		valid := log.Other == "" || common.UnmarshalJsonStr(log.Other, &detail) == nil
		row.Quota += log.Quota
		// Task settlement deltas adjust the existing charge only.
		if detail.Actual != nil {
			continue
		}
		row.Count++
		usage, input := detail.tokens(&log)
		*row.Input += input
		*row.Output += usage.CompletionTokens
		row.TokenUsed += input + usage.CompletionTokens
		row.CacheRead += int64(usage.PromptTokensDetails.CachedTokens)
		row.CacheCreation += int64(usage.PromptTokensDetails.CacheCreationTokensTotal())
		if !valid || len(detail.Surcharges) > 0 || detail.AudioInput > 0 {
			row.OfficialQuota = nil
			continue
		}
		if row.OfficialQuota == nil {
			continue
		}
		if detail.TaskID != "" && prices[key.name] == nil && billingexpr.UsedVars(billing_setting.GetReferenceExpr(key.name, key.hour))["video_seconds"] {
			tasks[detail.TaskID] = row
			continue
		}
		usd, known := referenceUSD(row, prices[key.name], usage, input, billingexpr.RequestInput{})
		row.addReference(usd, known)
	}
	if err := cursor.Err(); err != nil {
		return nil, err
	}
	if err := addVideoReferences(ctx, userID, tasks); err != nil {
		return nil, err
	}
	var history []model.QuotaData
	err = model.DB.WithContext(ctx).Model(&model.QuotaData{}).
		Select("max(username) as username, model_name, created_at, sum(count) as count, sum(quota) as quota, sum(token_used) as token_used, sum(cache_read_tokens) as cache_read_tokens, sum(cache_creation_tokens) as cache_creation_tokens").
		Where("user_id = ? AND created_at >= ? AND created_at <= ? AND token_id > 0", userID, start, end).
		Group("model_name, created_at").Find(&history).Error
	if err != nil {
		return nil, err
	}
	for _, old := range history {
		key := usageKey{old.ModelName, old.CreatedAt}
		if rows[key] != nil {
			continue
		}
		rows[key] = &PersonalUsageRow{
			UserID: userID, Username: old.Username, ModelName: key.name, CreatedAt: key.hour,
			Count: old.Count, Quota: old.Quota, TokenUsed: old.TokenUsed,
			CacheRead: old.CacheReadTokens, CacheCreation: old.CacheCreationTokens,
		}
	}
	result := make([]*PersonalUsageRow, 0, len(rows))
	for _, row := range rows {
		result = append(result, row)
	}
	slices.SortFunc(result, func(a, b *PersonalUsageRow) int {
		return cmp.Or(cmp.Compare(a.CreatedAt, b.CreatedAt), strings.Compare(a.ModelName, b.ModelName))
	})
	return result, nil
}

func addVideoReferences(ctx context.Context, userID int, pending map[string]*PersonalUsageRow) error {
	ids := slices.Collect(maps.Keys(pending))
	for batch := range slices.Chunk(ids, 300) {
		var tasks []model.Task
		err := model.DB.WithContext(ctx).Select("task_id", "status", "private_data").Where("user_id = ? AND task_id IN ?", userID, batch).Find(&tasks).Error
		if err != nil {
			return err
		}
		for _, task := range tasks {
			row := pending[task.TaskID]
			if row == nil {
				continue
			}
			delete(pending, task.TaskID)
			if task.Status == model.TaskStatusFailure {
				continue
			}
			bc := task.PrivateData.BillingContext
			if task.Status != model.TaskStatusSuccess || bc == nil || bc.TieredSnapshot == nil {
				row.OfficialQuota = nil
				continue
			}
			snap := bc.TieredSnapshot
			resolution, ok := videoReferenceResolution(snap.TaskRequestBody)
			if !ok {
				row.OfficialQuota = nil
				continue
			}
			normalized, err := common.Marshal(map[string]string{"resolution": resolution})
			if err != nil {
				row.OfficialQuota = nil
				continue
			}
			usd, ok := referenceUSD(row, nil, &dto.Usage{}, 0, billingexpr.RequestInput{
				VideoSeconds: snap.EstimatedVideoSeconds, Body: normalized,
			})
			row.addReference(usd, ok)
		}
	}
	for _, row := range pending {
		row.OfficialQuota = nil
	}
	return nil
}

func videoReferenceResolution(raw common.RawMessage) (string, bool) {
	// Wan bills both input and output duration. The task snapshot only
	// establishes output seconds, so a video input requires more usage data.
	type videoParams struct {
		Resolution string              `json:"resolution"`
		Video      string              `json:"video"`
		VideoURL   string              `json:"video_url"`
		Videos     []common.RawMessage `json:"videos"`
		References []common.RawMessage `json:"reference_videos"`
	}
	var body struct {
		videoParams
		Metadata videoParams `json:"metadata"`
	}
	if common.Unmarshal(raw, &body) != nil {
		return "", false
	}
	for _, params := range []videoParams{body.videoParams, body.Metadata} {
		if params.Video != "" || params.VideoURL != "" || len(params.Videos) > 0 || len(params.References) > 0 {
			return "", false
		}
	}
	resolution := strings.ToLower(cmp.Or(body.Resolution, body.Metadata.Resolution))
	return resolution, resolution == "480p" || resolution == "720p" || resolution == "1080p"
}
