package model

import (
	"errors"
	"slices"
	"strings"
	"time"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

// PerfMetric stores aggregated relay performance metrics for the model square.
type PerfMetric struct {
	Id             int                         `json:"id" gorm:"primaryKey"`
	ModelName      string                      `json:"model_name" gorm:"size:128;uniqueIndex:idx_perf_model_group_bucket,priority:1"`
	Group          string                      `json:"group" gorm:"column:group;size:64;uniqueIndex:idx_perf_model_group_bucket,priority:2"`
	BucketTs       int64                       `json:"bucket_ts" gorm:"uniqueIndex:idx_perf_model_group_bucket,priority:3;index:idx_perf_bucket_ts"`
	RequestCount   int64                       `json:"-" gorm:"default:0"`
	SuccessCount   int64                       `json:"-" gorm:"default:0"`
	TotalLatencyMs int64                       `json:"-" gorm:"default:0"`
	TtftSumMs      int64                       `json:"-" gorm:"default:0"`
	TtftCount      int64                       `json:"-" gorm:"default:0"`
	OutputTokens   int64                       `json:"-" gorm:"default:0"`
	GenerationMs   int64                       `json:"-" gorm:"default:0"`
	TpsCount       int64                       `json:"-" gorm:"default:0"`
	PromptTokens   int64                       `json:"-" gorm:"default:0"`
	CachedTokens   int64                       `json:"-" gorm:"default:0"`
	TaskMetrics    map[string]PerfTaskCounters `json:"-" gorm:"type:text;serializer:json"`
}

// PerfTaskCounters keeps only counters, never request bodies or URLs. A nil
// breakdown on a historical row means the task cannot be recovered.
type PerfTaskCounters struct {
	Requests     int64 `json:"n"`
	Successes    int64 `json:"ok"`
	LatencyMs    int64 `json:"ms"`
	TtftSumMs    int64 `json:"ttft,omitempty"`
	TtftCount    int64 `json:"ttft_n,omitempty"`
	OutputTokens int64 `json:"out,omitempty"`
	GenerationMs int64 `json:"gen,omitempty"`
	TpsCount     int64 `json:"tps_n,omitempty"`
	PromptTokens int64 `json:"in,omitempty"`
	CachedTokens int64 `json:"cached,omitempty"`
}

func (PerfMetric) TableName() string {
	return "perf_metrics"
}

func UpsertPerfMetric(metric *PerfMetric) error {
	if metric == nil || metric.RequestCount == 0 {
		return nil
	}
	if len(metric.TaskMetrics) == 0 {
		return upsertPerfMetric(DB, metric)
	}
	// The upsert takes the bucket's write lock before reading its breakdown.
	// This also serializes concurrent flushes from different gateway nodes.
	return DB.Transaction(func(tx *gorm.DB) error {
		if err := upsertPerfMetric(tx, metric); err != nil {
			return err
		}
		var row PerfMetric
		if err := tx.Select("id", "task_metrics").Where("model_name = ? AND "+perfMetricGroupCol()+" = ? AND bucket_ts = ?", metric.ModelName, metric.Group, metric.BucketTs).Take(&row).Error; err != nil {
			return err
		}
		if row.TaskMetrics == nil {
			row.TaskMetrics = make(map[string]PerfTaskCounters)
		}
		for kind, delta := range metric.TaskMetrics {
			total := row.TaskMetrics[kind]
			total.Requests += delta.Requests
			total.Successes += delta.Successes
			total.LatencyMs += delta.LatencyMs
			total.TtftSumMs += delta.TtftSumMs
			total.TtftCount += delta.TtftCount
			total.OutputTokens += delta.OutputTokens
			total.GenerationMs += delta.GenerationMs
			total.TpsCount += delta.TpsCount
			total.PromptTokens += delta.PromptTokens
			total.CachedTokens += delta.CachedTokens
			row.TaskMetrics[kind] = total
		}
		return tx.Model(&row).Select("TaskMetrics").Updates(&row).Error
	})
}

func upsertPerfMetric(tx *gorm.DB, metric *PerfMetric) error {
	return tx.Omit("TaskMetrics").Clauses(clause.OnConflict{
		Columns: []clause.Column{
			{Name: "model_name"},
			{Name: "group"},
			{Name: "bucket_ts"},
		},
		DoUpdates: clause.Assignments(map[string]any{
			"request_count":    gorm.Expr("perf_metrics.request_count + ?", metric.RequestCount),
			"success_count":    gorm.Expr("perf_metrics.success_count + ?", metric.SuccessCount),
			"total_latency_ms": gorm.Expr("perf_metrics.total_latency_ms + ?", metric.TotalLatencyMs),
			"ttft_sum_ms":      gorm.Expr("perf_metrics.ttft_sum_ms + ?", metric.TtftSumMs),
			"ttft_count":       gorm.Expr("perf_metrics.ttft_count + ?", metric.TtftCount),
			"output_tokens":    gorm.Expr("perf_metrics.output_tokens + ?", metric.OutputTokens),
			"generation_ms":    gorm.Expr("perf_metrics.generation_ms + ?", metric.GenerationMs),
			"tps_count":        gorm.Expr("perf_metrics.tps_count + ?", metric.TpsCount),
			"prompt_tokens":    gorm.Expr("perf_metrics.prompt_tokens + ?", metric.PromptTokens),
			"cached_tokens":    gorm.Expr("perf_metrics.cached_tokens + ?", metric.CachedTokens),
		}),
	}).Create(metric).Error
}

func GetPerfMetrics(modelName string, group string, startTs int64, endTs int64) ([]PerfMetric, error) {
	var metrics []PerfMetric
	query := DB.Model(&PerfMetric{}).
		Where("model_name = ? AND bucket_ts >= ? AND bucket_ts <= ?", modelName, startTs, endTs)
	if group != "" {
		query = query.Where(commonGroupCol+" = ?", group)
	}
	err := query.Order("bucket_ts ASC").Find(&metrics).Error
	return metrics, err
}

type PerfMetricSummary struct {
	ModelName      string `json:"model_name"`
	RequestCount   int64  `json:"request_count"`
	SuccessCount   int64  `json:"success_count"`
	TotalLatencyMs int64  `json:"total_latency_ms"`
	OutputTokens   int64  `json:"output_tokens"`
	GenerationMs   int64  `json:"generation_ms"`
	TpsCount       int64  `json:"tps_count"`
	PromptTokens   int64  `json:"prompt_tokens"`
	CachedTokens   int64  `json:"cached_tokens"`
}

type PerfMetricSummaryBucket struct {
	ModelName      string `json:"model_name"`
	BucketTs       int64  `json:"bucket_ts"`
	RequestCount   int64  `json:"request_count"`
	SuccessCount   int64  `json:"success_count"`
	TotalLatencyMs int64  `json:"total_latency_ms"`
	OutputTokens   int64  `json:"output_tokens"`
	GenerationMs   int64  `json:"generation_ms"`
	TpsCount       int64  `json:"tps_count"`
	PromptTokens   int64  `json:"prompt_tokens"`
	CachedTokens   int64  `json:"cached_tokens"`
}

type PerfMetricSummaryGroupBucket struct {
	ModelName      string `gorm:"column:model_name" json:"model_name"`
	Group          string `gorm:"column:group_name" json:"group"`
	BucketTs       int64  `gorm:"column:bucket_ts" json:"bucket_ts"`
	RequestCount   int64  `gorm:"column:request_count" json:"request_count"`
	SuccessCount   int64  `gorm:"column:success_count" json:"success_count"`
	TotalLatencyMs int64  `gorm:"column:total_latency_ms" json:"total_latency_ms"`
	OutputTokens   int64  `gorm:"column:output_tokens" json:"output_tokens"`
	GenerationMs   int64  `gorm:"column:generation_ms" json:"generation_ms"`
	TpsCount       int64  `gorm:"column:tps_count" json:"tps_count"`
	PromptTokens   int64  `json:"prompt_tokens"`
	CachedTokens   int64  `json:"cached_tokens"`
}

type PerfMetricModelGroupCount struct {
	ModelName    string `gorm:"column:model_name" json:"model_name"`
	Group        string `gorm:"column:group_name" json:"group"`
	RequestCount int64  `gorm:"column:request_count" json:"request_count"`
}

func GetPerfMetricsModelGroupCounts(startTs int64, endTs int64, groups []string) ([]PerfMetricModelGroupCount, error) {
	var counts []PerfMetricModelGroupCount
	if DB == nil {
		return counts, nil
	}
	query := DB.Model(&PerfMetric{}).
		Select("model_name, "+commonGroupCol+" AS group_name, SUM(request_count) AS request_count").
		Where("bucket_ts >= ? AND bucket_ts <= ?", startTs, endTs)
	if groups != nil {
		if len(groups) == 0 {
			return counts, nil
		}
		query = query.Where(commonGroupCol+" IN ?", groups)
	}
	err := query.
		Group("model_name, " + commonGroupCol).
		Having("SUM(request_count) > 0").
		Find(&counts).Error
	return counts, err
}

type PerfMetricGroupBucket struct {
	Group          string `gorm:"column:group_name" json:"group"`
	BucketTs       int64  `gorm:"column:bucket_ts" json:"bucket_ts"`
	RequestCount   int64  `gorm:"column:request_count" json:"request_count"`
	SuccessCount   int64  `gorm:"column:success_count" json:"success_count"`
	TotalLatencyMs int64  `gorm:"column:total_latency_ms" json:"total_latency_ms"`
	TtftSumMs      int64  `gorm:"column:ttft_sum_ms" json:"ttft_sum_ms"`
	TtftCount      int64  `gorm:"column:ttft_count" json:"ttft_count"`
	OutputTokens   int64  `gorm:"column:output_tokens" json:"output_tokens"`
	GenerationMs   int64  `gorm:"column:generation_ms" json:"generation_ms"`
	TpsCount       int64  `gorm:"column:tps_count" json:"tps_count"`
	PromptTokens   int64  `gorm:"column:prompt_tokens" json:"prompt_tokens"`
	CachedTokens   int64  `gorm:"column:cached_tokens" json:"cached_tokens"`
}

func perfMetricGroupCol() string {
	if commonGroupCol != "" {
		return commonGroupCol
	}
	if DB != nil && DB.Dialector != nil && DB.Dialector.Name() == "postgres" {
		return `"group"`
	}
	return "`group`"
}

func GetPerfMetricsGroupBuckets(startTs int64, endTs int64, groups []string) ([]PerfMetricGroupBucket, error) {
	var rows []PerfMetricGroupBucket
	if DB == nil {
		return rows, nil
	}
	groupCol := perfMetricGroupCol()
	query := DB.Model(&PerfMetric{}).
		Select(groupCol+" AS group_name, bucket_ts, SUM(request_count) AS request_count, SUM(success_count) AS success_count, SUM(total_latency_ms) AS total_latency_ms, SUM(ttft_sum_ms) AS ttft_sum_ms, SUM(ttft_count) AS ttft_count, SUM(output_tokens) AS output_tokens, SUM(generation_ms) AS generation_ms, SUM(tps_count) AS tps_count, SUM(prompt_tokens) AS prompt_tokens, SUM(cached_tokens) AS cached_tokens").
		Where("bucket_ts >= ? AND bucket_ts <= ?", startTs, endTs)
	if groups != nil {
		if len(groups) == 0 {
			return rows, nil
		}
		query = query.Where(groupCol+" IN ?", groups)
	}
	err := query.
		Group(groupCol + ", bucket_ts").
		Having("SUM(request_count) > 0").
		Order("bucket_ts ASC").
		Find(&rows).Error
	return rows, err
}

func GetPerfMetricsGroupModelBuckets(startTs int64, endTs int64, groups []string) ([]PerfMetric, error) {
	var rows []PerfMetric
	if DB == nil {
		return rows, nil
	}
	groupCol := perfMetricGroupCol()
	query := DB.Model(&PerfMetric{}).
		Where("bucket_ts >= ? AND bucket_ts <= ? AND request_count > 0", startTs, endTs)
	if groups != nil {
		if len(groups) == 0 {
			return rows, nil
		}
		query = query.Where(groupCol+" IN ?", groups)
	}
	err := query.Order("bucket_ts ASC").Find(&rows).Error
	return rows, err
}

type PerfMetricGroupModelSummary struct {
	Group          string `gorm:"column:group_name" json:"group"`
	ModelName      string `gorm:"column:model_name" json:"model_name"`
	RequestCount   int64  `gorm:"column:request_count" json:"request_count"`
	SuccessCount   int64  `gorm:"column:success_count" json:"success_count"`
	TotalLatencyMs int64  `gorm:"column:total_latency_ms" json:"total_latency_ms"`
	TtftSumMs      int64  `gorm:"column:ttft_sum_ms" json:"ttft_sum_ms"`
	TtftCount      int64  `gorm:"column:ttft_count" json:"ttft_count"`
	OutputTokens   int64  `gorm:"column:output_tokens" json:"output_tokens"`
	GenerationMs   int64  `gorm:"column:generation_ms" json:"generation_ms"`
	TpsCount       int64  `gorm:"column:tps_count" json:"tps_count"`
	PromptTokens   int64  `gorm:"column:prompt_tokens" json:"prompt_tokens"`
	CachedTokens   int64  `gorm:"column:cached_tokens" json:"cached_tokens"`
}

func GetPerfMetricsGroupModelSummaries(startTs int64, endTs int64, groups []string) ([]PerfMetricGroupModelSummary, error) {
	var rows []PerfMetricGroupModelSummary
	if DB == nil {
		return rows, nil
	}
	groupCol := perfMetricGroupCol()
	query := DB.Model(&PerfMetric{}).
		Select(groupCol+" AS group_name, model_name, SUM(request_count) AS request_count, SUM(success_count) AS success_count, SUM(total_latency_ms) AS total_latency_ms, SUM(ttft_sum_ms) AS ttft_sum_ms, SUM(ttft_count) AS ttft_count, SUM(output_tokens) AS output_tokens, SUM(generation_ms) AS generation_ms, SUM(tps_count) AS tps_count, SUM(prompt_tokens) AS prompt_tokens, SUM(cached_tokens) AS cached_tokens").
		Where("bucket_ts >= ? AND bucket_ts <= ?", startTs, endTs)
	if groups != nil {
		if len(groups) == 0 {
			return rows, nil
		}
		query = query.Where(groupCol+" IN ?", groups)
	}
	err := query.
		Group(groupCol + ", model_name").
		Having("SUM(request_count) > 0").
		Find(&rows).Error
	return rows, err
}

type groupEnabledModelCountRow struct {
	Group      string `gorm:"column:group_name"`
	ModelCount int    `gorm:"column:model_count"`
}

func GetEnabledModelCountsByGroup(groups []string) (map[string]int, error) {
	result := make(map[string]int)
	if DB == nil {
		return result, nil
	}
	groupCol := perfMetricGroupCol()
	query := DB.Model(&Ability{}).
		Select(groupCol+" AS group_name, COUNT(DISTINCT model) AS model_count").
		Where("enabled = ?", true)
	if groups != nil {
		if len(groups) == 0 {
			return result, nil
		}
		query = query.Where(groupCol+" IN ?", groups)
	}
	var rows []groupEnabledModelCountRow
	if err := query.Group(groupCol).Find(&rows).Error; err != nil {
		return result, err
	}
	for _, row := range rows {
		result[row.Group] = row.ModelCount
	}
	return result, nil
}

type groupEnabledModelRow struct {
	Group string `gorm:"column:group_name"`
	Model string `gorm:"column:model"`
}

func GetEnabledModelsByGroup(groups []string) (map[string][]string, error) {
	result := make(map[string][]string)
	if DB == nil {
		return result, nil
	}
	groupCol := perfMetricGroupCol()
	query := DB.Model(&Ability{}).
		Select(groupCol+" AS group_name, model").
		Where("enabled = ?", true)
	if groups != nil {
		if len(groups) == 0 {
			return result, nil
		}
		query = query.Where(groupCol+" IN ?", groups)
	}
	var rows []groupEnabledModelRow
	if err := query.Group(groupCol + ", model").Find(&rows).Error; err != nil {
		return result, err
	}
	for _, row := range rows {
		result[row.Group] = append(result[row.Group], row.Model)
	}
	return result, nil
}

type ModelCapabilityHint struct {
	Description string
	Icon        string
	Tags        string
	Endpoints   []string
	VendorName  string
	VendorIcon  string
}

// CapabilityHint uses the same resolved vendor and display metadata as the public catalog.
func (p Pricing) CapabilityHint() ModelCapabilityHint {
	hint := ModelCapabilityHint{Description: p.Description, Icon: p.Icon, Tags: p.Tags, VendorName: p.VendorName, VendorIcon: p.VendorIcon}
	for _, endpoint := range p.SupportedEndpointTypes {
		hint.Endpoints = append(hint.Endpoints, string(endpoint))
	}
	return hint
}

// GetModelCapabilityHintsByNames resolves optional Model metadata tags and
// declared endpoints plus vendor metadata for the requested model names,
// matching Model Plaza rules.
func GetModelCapabilityHintsByNames(names []string) map[string]ModelCapabilityHint {
	hints := make(map[string]ModelCapabilityHint)
	if len(names) == 0 {
		return hints
	}

	// Live models share the published snapshot. Only historical names or
	// pre-warm callers need the legacy metadata lookup below.
	updatePricingLock.Lock()
	pending := make([]string, 0, len(names))
	for _, name := range names {
		index, ok := contractIndex[name]
		if !ok || index >= len(pricingMap) || pricingMap[index].ModelName != name {
			pending = append(pending, name)
			continue
		}
		hints[name] = pricingMap[index].CapabilityHint()
	}
	updatePricingLock.Unlock()
	if len(pending) == 0 {
		return hints
	}
	names = pending
	var resolved map[string]*Model
	vendorByID := make(map[int]*Vendor)
	vendorByLowerName := make(map[string]*Vendor)
	if DB != nil {
		if DB.Migrator().HasTable(&Model{}) {
			var allMeta []Model
			if err := DB.Select("id", "model_name", "description", "icon", "tags", "endpoints", "vendor_id", "name_rule", "status").Find(&allMeta).Error; err == nil && len(allMeta) > 0 {
				resolved = resolveModelMetadata(allMeta, names)
			}
		}
		if DB.Migrator().HasTable(&Vendor{}) {
			var vendors []Vendor
			if err := DB.Select("id", "name", "icon", "status").Find(&vendors).Error; err == nil {
				for i := range vendors {
					vendor := &vendors[i]
					vendorByID[vendor.Id] = vendor
					lowerName := strings.ToLower(strings.TrimSpace(vendor.Name))
					if lowerName != "" {
						if _, exists := vendorByLowerName[lowerName]; !exists {
							vendorByLowerName[lowerName] = vendor
						}
					}
				}
			}
		}
	}

	for _, modelName := range names {
		if modelName == "" {
			continue
		}
		if _, exists := hints[modelName]; exists {
			continue
		}
		hint := ModelCapabilityHint{}
		if meta := resolved[modelName]; meta != nil {
			endpoints, _ := declaredEndpointNames(meta.Endpoints)
			hint.Tags = meta.Tags
			hint.Description, hint.Icon = meta.Description, meta.Icon
			hint.Endpoints = endpoints
			if meta.VendorID != 0 {
				if vendor := vendorByID[meta.VendorID]; vendor != nil {
					hint.VendorName = strings.TrimSpace(vendor.Name)
					hint.VendorIcon = strings.TrimSpace(vendor.Icon)
				}
			}
		}
		if hint.VendorName == "" {
			if defaultName := matchDefaultVendorName(modelName); defaultName != "" {
				if vendor := vendorByLowerName[strings.ToLower(defaultName)]; vendor != nil && strings.TrimSpace(vendor.Name) != "" {
					hint.VendorName = strings.TrimSpace(vendor.Name)
					hint.VendorIcon = strings.TrimSpace(vendor.Icon)
				} else {
					hint.VendorName = defaultName
					hint.VendorIcon = getDefaultVendorIcon(defaultName)
				}
			}
		}
		if hint.Tags != "" || len(hint.Endpoints) > 0 || hint.VendorName != "" {
			hints[modelName] = hint
		}
	}
	return hints
}

func GetPerfMetricsSummaryAll(startTs int64, endTs int64, groups []string) ([]PerfMetricSummary, error) {
	var summaries []PerfMetricSummary
	query := DB.Model(&PerfMetric{}).
		Select("model_name, SUM(request_count) as request_count, SUM(success_count) as success_count, SUM(total_latency_ms) as total_latency_ms, SUM(output_tokens) as output_tokens, SUM(generation_ms) as generation_ms, SUM(tps_count) as tps_count, SUM(prompt_tokens) as prompt_tokens, SUM(cached_tokens) as cached_tokens").
		Where("bucket_ts >= ? AND bucket_ts <= ?", startTs, endTs)
	if groups != nil {
		if len(groups) == 0 {
			return summaries, nil
		}
		query = query.Where(commonGroupCol+" IN ?", groups)
	}
	err := query.
		Group("model_name").
		Having("SUM(request_count) > 0").
		Find(&summaries).Error
	return summaries, err
}

func GetPerfMetricsSummaryBucketsAll(startTs int64, endTs int64, groups []string) ([]PerfMetricSummaryBucket, error) {
	var summaries []PerfMetricSummaryBucket
	query := DB.Model(&PerfMetric{}).
		Select("model_name, bucket_ts, SUM(request_count) as request_count, SUM(success_count) as success_count, SUM(total_latency_ms) as total_latency_ms, SUM(output_tokens) as output_tokens, SUM(generation_ms) as generation_ms, SUM(tps_count) as tps_count, SUM(prompt_tokens) as prompt_tokens, SUM(cached_tokens) as cached_tokens").
		Where("bucket_ts >= ? AND bucket_ts <= ?", startTs, endTs)
	if groups != nil {
		if len(groups) == 0 {
			return summaries, nil
		}
		query = query.Where(commonGroupCol+" IN ?", groups)
	}
	err := query.
		Group("model_name, bucket_ts").
		Having("SUM(request_count) > 0").
		Order("bucket_ts ASC").
		Find(&summaries).Error
	return summaries, err
}

func GetPerfMetricsSummaryGroupBucketsAll(startTs int64, endTs int64, groups []string) ([]PerfMetricSummaryGroupBucket, error) {
	var summaries []PerfMetricSummaryGroupBucket
	if DB == nil {
		return summaries, nil
	}
	groupCol := perfMetricGroupCol()
	query := DB.Model(&PerfMetric{}).
		Select("model_name, "+groupCol+" AS group_name, bucket_ts, SUM(request_count) as request_count, SUM(success_count) as success_count, SUM(total_latency_ms) as total_latency_ms, SUM(output_tokens) as output_tokens, SUM(generation_ms) as generation_ms, SUM(tps_count) as tps_count, SUM(prompt_tokens) as prompt_tokens, SUM(cached_tokens) as cached_tokens").
		Where("bucket_ts >= ? AND bucket_ts <= ?", startTs, endTs)
	if groups != nil {
		if len(groups) == 0 {
			return summaries, nil
		}
		query = query.Where(groupCol+" IN ?", groups)
	}
	err := query.
		Group("model_name, " + groupCol + ", bucket_ts").
		Having("SUM(request_count) > 0").
		Order("bucket_ts ASC").
		Find(&summaries).Error
	return summaries, err
}

func GetRecentPerfMetricSuccessGroupBuckets(modelName string, startTs int64, endTs int64, groups []string) ([]PerfMetricSummaryGroupBucket, error) {
	if DB == nil || modelName == "" || (groups != nil && len(groups) == 0) {
		return nil, nil
	}
	groupCol := perfMetricGroupCol()
	const hourBucket = "bucket_ts - (bucket_ts % 3600)"
	query := DB.Model(&PerfMetric{}).
		Select("model_name, "+groupCol+" AS group_name, "+hourBucket+" AS bucket_ts, SUM(request_count) AS request_count, SUM(success_count) AS success_count").
		Where("model_name = ? AND bucket_ts >= ? AND bucket_ts <= ? AND request_count > 0", modelName, startTs, endTs)
	if groups != nil {
		query = query.Where(groupCol+" IN ?", groups)
	}
	var buckets []PerfMetricSummaryGroupBucket
	err := query.Group("model_name, " + groupCol + ", " + hourBucket).
		Order("bucket_ts DESC").
		Find(&buckets).Error
	return buckets, err
}

// DirectGenerationEvidence is one real order, not a submission receipt or a
// model-wide metric. Set DeliveryVerified only after checking the actual media.
type DirectGenerationEvidence struct {
	ChannelID        int
	Supplier         string
	ModelName        string
	Group            string
	TaskID           string
	CompletedAt      int64
	Succeeded        bool
	DeliveryVerified bool
}

// GenerationScope pins a check to the intended channel and supplier. Evidence
// records the independently observed source; nil means no direct test was run.
type GenerationScope struct {
	ChannelID int
	Supplier  string
	Evidence  *DirectGenerationEvidence
}

type GenerationDecision string

const (
	GenerationUnverified GenerationDecision = "unverified"
	GenerationVerified   GenerationDecision = "verified"
	GenerationExempt     GenerationDecision = "exempt"
)

// EvaluateGenerationAcceptance never records a waiver as a test. The caller
// must explicitly name the exempt supplier; an empty string waives nothing.
func EvaluateGenerationAcceptance(modelName string, startTs, endTs int64, scope GenerationScope, exemptSupplier string) (GenerationDecision, error) {
	buckets, err := GetRecentPerfMetricSuccessBuckets(modelName, startTs, endTs, nil, 1, scope)
	if err != nil {
		return GenerationUnverified, err
	}
	if len(buckets) == 1 && buckets[0].SuccessCount == 1 {
		return GenerationVerified, nil
	}
	if scope.Evidence == nil && exemptSupplier != "" && exemptSupplier == scope.Supplier {
		return GenerationExempt, nil
	}
	return GenerationUnverified, nil
}

// GetRecentPerfMetricSuccessBuckets reads the latest nonempty hours within
// the supplied history window, independently of the summary's reporting window.
// In scoped mode perf_metrics cannot establish provenance: its key is only
// model/group/time. Project the one direct observation without reading or
// writing the database, and never fall back to shared history on a miss.
func GetRecentPerfMetricSuccessBuckets(modelName string, startTs int64, endTs int64, groups []string, limit int, scopes ...GenerationScope) ([]PerfMetricSummaryBucket, error) {
	if len(scopes) > 0 {
		scope := scopes[0]
		if len(scopes) != 1 || scope.ChannelID <= 0 || strings.TrimSpace(scope.Supplier) == "" ||
			strings.TrimSpace(modelName) == "" || startTs < 0 || endTs <= 0 || endTs < startTs {
			return nil, errors.New("invalid generation scope or time window")
		}
		e := scope.Evidence
		if limit <= 0 || e == nil || e.ChannelID != scope.ChannelID || e.Supplier != scope.Supplier || e.ModelName != modelName ||
			strings.TrimSpace(e.TaskID) == "" || e.CompletedAt <= 0 || e.CompletedAt < startTs || e.CompletedAt > endTs ||
			groups != nil && !slices.Contains(groups, e.Group) {
			return nil, nil
		}
		bucket := PerfMetricSummaryBucket{ModelName: modelName, BucketTs: e.CompletedAt - e.CompletedAt%3600, RequestCount: 1}
		if e.Succeeded && e.DeliveryVerified {
			bucket.SuccessCount = 1
		}
		return []PerfMetricSummaryBucket{bucket}, nil
	}
	if DB == nil || modelName == "" || limit <= 0 || (groups != nil && len(groups) == 0) {
		return nil, nil
	}
	const hourBucket = "bucket_ts - (bucket_ts % 3600)"
	query := DB.Model(&PerfMetric{}).
		Select("model_name, "+hourBucket+" AS bucket_ts, SUM(request_count) AS request_count, SUM(success_count) AS success_count").
		Where("model_name = ? AND bucket_ts >= ? AND bucket_ts <= ? AND request_count > 0", modelName, startTs, endTs)
	if groups != nil {
		query = query.Where(perfMetricGroupCol()+" IN ?", groups)
	}
	var buckets []PerfMetricSummaryBucket
	err := query.Group("model_name, " + hourBucket).
		Order("bucket_ts DESC").Limit(limit).Find(&buckets).Error
	return buckets, err
}

func DeletePerfMetricsBefore(cutoffTs int64) error {
	if cutoffTs <= 0 {
		return nil
	}
	return DB.Where("bucket_ts < ?", cutoffTs).Delete(&PerfMetric{}).Error
}

func PerfMetricStartTime(hours int) int64 {
	if hours <= 0 {
		hours = 24
	}
	return time.Now().Add(-time.Duration(hours) * time.Hour).Unix()
}
