package service

import (
	"cmp"
	"context"
	"maps"
	"math"
	"slices"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/pkg/billingexpr"
	perfmetrics "github.com/QuantumNous/new-api/pkg/perf_metrics"
	relayconstant "github.com/QuantumNous/new-api/relay/constant"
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
	TextInference bool     `json:"text_inference"`
	HasNonText    bool     `json:"has_non_text,omitempty"`
	OfficialQuota *float64 `json:"official_quota,omitempty"`
	TokenUsed     int      `json:"token_used"`
	Input         *int     `json:"input_tokens,omitempty"`
	Output        *int     `json:"output_tokens,omitempty"`
	CacheRead     int64    `json:"cache_read_tokens"`
	CacheCreation int64    `json:"cache_creation_tokens"`
}

// Reprice each request before grouping: a context threshold applies to one
// request, and input/output/cache prices need not scale together.
func referenceUSD(row *PersonalUsageRow, ref *console_setting.OfficialModelPrice, usage *dto.Usage, input int) (float64, bool) {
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
	params := BuildTieredTokenParams(usage, usage.UsageSemantic == "anthropic", vars)
	raw, trace, err := billingexpr.RunExprWithRequest(expr, params, billingexpr.RequestInput{})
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

type personalUsageDetail struct {
	model.LogUsageDetail
	RequestPath  string  `json:"request_path"`
	ImageCount   int     `json:"image_count"`
	VideoSeconds float64 `json:"video_seconds"`
	Audio        bool    `json:"audio"`
	Realtime     bool    `json:"ws"`
	AudioOutput  int     `json:"audio_output"`
}

// A model may also serve independent tools and media on other routes. Input
// attachments (including the historical image_output field) are not outputs.
func (detail personalUsageDetail) textRequest() bool {
	if detail.TaskID != "" || detail.ImageCount > 0 || detail.VideoSeconds > 0 || detail.Audio || detail.Realtime || detail.AudioOutput > 0 {
		return false
	}
	if len(detail.Surcharges) > 0 {
		var tools []ToolSurchargeItem
		if common.Unmarshal(detail.Surcharges, &tools) == nil {
			for _, tool := range tools {
				if tool.Name == dto.BuildInToolImageGeneration && tool.Count > 0 {
					return false
				}
			}
		}
	}
	path, _, _ := strings.Cut(detail.RequestPath, "?")
	if path == "" || path == "/v1/messages" {
		return true
	}
	switch relayconstant.Path2RelayMode(path) {
	case relayconstant.RelayModeChatCompletions, relayconstant.RelayModeCompletions, relayconstant.RelayModeResponses, relayconstant.RelayModeResponsesCompact, relayconstant.RelayModeGemini:
		return true
	}
	return false
}

// textInferenceModels batches Model Plaza metadata lookups for the entire report.
func textInferenceModels(names map[string]struct{}) map[string]struct{} {
	hints := model.GetModelCapabilityHintsByNames(slices.Collect(maps.Keys(names)))
	for name := range names {
		hint := hints[name]
		if name == constant.DeepSeekSearchModel || name == constant.DeepSeekFetchModel ||
			common.IsImageGenerationModel(name) || common.IsGeminiNativeImageModel(name) ||
			!perfmetrics.IsTextCapabilityModel(name, hint.Tags, hint.Endpoints) {
			delete(names, name)
			continue
		}
		// A shared Responses model can advertise search alongside inference.
		// A standalone tool endpoint, on the other hand, never prices text.
		if len(hint.Endpoints) > 0 && !slices.ContainsFunc(hint.Endpoints, func(endpoint string) bool {
			switch constant.EndpointType(endpoint) {
			case constant.EndpointTypeOpenAIAlphaSearch, constant.EndpointTypeDeepSeekToolsSearch, constant.EndpointTypeDeepSeekToolsFetch:
				return false
			}
			return true
		}) {
			delete(names, name)
			continue
		}
		if expr := billing_setting.GetReferenceExpr(name, 0); expr != "" {
			vars := billingexpr.UsedVars(expr)
			if vars["video_seconds"] || vars["image_count"] {
				delete(names, name)
			}
		}
	}
	return names
}

// FilterStandardPrices applies the same model scope to the admin hourly report.
func FilterStandardPrices(rows []*model.QuotaData) {
	names := make(map[string]struct{})
	for _, row := range rows {
		names[stripModelModifiers(row.ModelName)] = struct{}{}
	}
	textModels := textInferenceModels(names)
	for _, row := range rows {
		if _, ok := textModels[stripModelModifiers(row.ModelName)]; !ok {
			row.OfficialQuota = 0
		}
	}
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
	names := make(map[string]struct{})
	query := model.LOG_DB.WithContext(ctx).Model(&model.Log{}).
		Select("username", "model_name", "created_at", "type", "quota", "prompt_tokens", "completion_tokens", "other").
		Where("user_id = ? AND created_at >= ? AND created_at <= ? AND type IN ?", userID, start, end, []int{model.LogTypeConsume, model.LogTypeRefund}).
		Where("NOT (COALESCE(token_id, 0) = 0 AND COALESCE(token_name, '') = ?)", model.ChannelTestTokenName)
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
		var detail personalUsageDetail
		valid := log.Other == "" || common.UnmarshalJsonStr(log.Other, &detail) == nil
		key := usageKey{log.ModelName, log.CreatedAt - log.CreatedAt%3600}
		row := rows[key]
		if row == nil {
			row = &PersonalUsageRow{
				UserID: userID, Username: log.Username, ModelName: key.name,
				CreatedAt: max(start, key.hour),
				Input:     new(int), Output: new(int),
			}
			rows[key] = row
		}
		if log.Type == model.LogTypeRefund {
			row.Quota -= log.Quota
			continue
		}
		row.Quota += log.Quota
		// Task settlement deltas adjust the existing charge only.
		if detail.Actual != nil {
			continue
		}
		row.Count++
		usage, input := detail.Tokens(&log)
		*row.Input += input
		*row.Output += usage.CompletionTokens
		row.TokenUsed += input + usage.CompletionTokens
		row.CacheRead += int64(usage.PromptTokensDetails.CachedTokens)
		row.CacheCreation += int64(usage.PromptTokensDetails.CacheCreationTokensTotal())
		if !detail.textRequest() {
			row.HasNonText = true
			continue
		}
		if !row.TextInference {
			row.TextInference = true
			row.OfficialQuota = new(float64)
			names[stripModelModifiers(key.name)] = struct{}{}
		}
		if !valid || len(detail.Surcharges) > 0 || detail.AudioInput > 0 {
			row.OfficialQuota = nil
			continue
		}
		if row.OfficialQuota == nil {
			continue
		}
		usd, known := referenceUSD(row, prices[key.name], usage, input)
		row.addReference(usd, known)
	}
	if err := cursor.Err(); err != nil {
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
		names[stripModelModifiers(key.name)] = struct{}{}
		rows[key] = &PersonalUsageRow{
			TextInference: true,
			UserID:        userID, Username: old.Username, ModelName: key.name, CreatedAt: key.hour,
			Count: old.Count, Quota: old.Quota, TokenUsed: old.TokenUsed,
			CacheRead: old.CacheReadTokens, CacheCreation: old.CacheCreationTokens,
		}
	}
	textModels := textInferenceModels(names)
	result := make([]*PersonalUsageRow, 0, len(rows))
	for _, row := range rows {
		if _, ok := textModels[stripModelModifiers(row.ModelName)]; row.TextInference && !ok {
			row.HasNonText = true
			row.TextInference = false
			row.OfficialQuota = nil
		}
		result = append(result, row)
	}
	slices.SortFunc(result, func(a, b *PersonalUsageRow) int {
		return cmp.Or(cmp.Compare(a.CreatedAt, b.CreatedAt), strings.Compare(a.ModelName, b.ModelName))
	})
	return result, nil
}
