package model

import (
	"cmp"
	"slices"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"gorm.io/gorm"
)

// ProbeUsage is a recorded channel test, not an upstream invoice or user charge.
// Only the admin report exposes this projection, never the log or its owner.
type ProbeUsage struct {
	ModelName string `json:"model_name"`
	CreatedAt int64  `json:"created_at"`
	Quota     int64  `json:"quota"`
	Count     int64  `json:"count"`
	TokenUsed int64  `json:"token_used"`
}

type probeReport struct {
	usage  []ProbeUsage
	legacy map[ProfitUsageKey]profitUsageRow
}

// Both scheduled and manual checks write one successful consume log. Group
// health samples can be duplicated across groups and contain no monetary data.
func probeLogs(start, end int64, username string) *gorm.DB {
	query := LOG_DB.Model(&Log{}).
		Where("type = ? AND token_name = ? AND COALESCE(token_id, 0) = 0", LogTypeConsume, ChannelTestTokenName).
		Where("created_at >= ? AND created_at <= ?", start, end)
	if username != "" {
		query = query.Where("username = ?", username)
	}
	return query
}

// GetProbeTotals avoids loading the admin ledger for the personal dashboard.
func GetProbeTotals(start, end int64, username string) (ProbeTotals, error) {
	var total ProbeTotals
	err := probeLogs(start, end, username).
		Select("COUNT(*) AS count, COALESCE(SUM(quota), 0) AS quota").Scan(&total).Error
	return total, err
}

type ProbeTotals struct {
	Quota int64 `json:"quota"`
	Count int64 `json:"count"`
}

func loadProbeReport(start, end int64, username string) (probeReport, error) {
	var report probeReport
	if LOG_DB == nil || (!common.UsingLogDatabase(common.DatabaseTypeClickHouse) && !LOG_DB.Migrator().HasTable(&Log{})) {
		return report, nil
	}
	cursor, err := probeLogs(start, end, username).
		Select("user_id", "model_name", "created_at", "channel_id", "group", "quota", "prompt_tokens", "completion_tokens", "other").Rows()
	if err != nil {
		return report, err
	}
	defer cursor.Close()
	type bucket struct {
		name string
		hour int64
	}
	byModel := make(map[bucket]ProbeUsage)
	legacy := make(map[ProfitUsageKey]profitUsageRow)
	for cursor.Next() {
		var log Log
		if err := LOG_DB.ScanRows(cursor, &log); err != nil {
			return report, err
		}
		hour := log.CreatedAt - log.CreatedAt%3600
		key := bucket{log.ModelName, hour}
		item := byModel[key]
		item.ModelName, item.CreatedAt = key.name, max(start, hour)
		item.Count++
		item.Quota += int64(log.Quota)
		item.TokenUsed += int64(log.PromptTokens) + int64(log.CompletionTokens)
		byModel[key] = item

		// Before probe_log_only the hourly export lost the token name and
		// could combine probes with real, tokenless Playground requests.
		var detail struct {
			LogUsageDetail
			Admin struct {
				LogOnly bool `json:"probe_log_only"`
			} `json:"admin_info"`
		}
		if (log.Other != "" && common.UnmarshalJsonStr(log.Other, &detail) != nil) || detail.Admin.LogOnly || hour < start {
			continue
		}
		route := ProfitUsageKey{UserID: log.UserId, ChannelID: log.ChannelId, CreatedAt: hour, ModelName: log.ModelName, UseGroup: log.Group}
		row := legacy[route]
		row.ProfitUsageKey = route
		row.Count++
		row.Quota += int64(log.Quota)
		row.TokenUsed += int64(log.PromptTokens) + int64(log.CompletionTokens)
		row.CacheReadTokens += int64(detail.Read)
		row.CacheCreationTokens += int64(detail.Write)
		legacy[route] = row
	}
	if err := cursor.Err(); err != nil {
		return report, err
	}
	report.usage = make([]ProbeUsage, 0, len(byModel))
	for _, item := range byModel {
		report.usage = append(report.usage, item)
	}
	slices.SortFunc(report.usage, func(a, b ProbeUsage) int {
		return cmp.Or(cmp.Compare(a.CreatedAt, b.CreatedAt), strings.Compare(a.ModelName, b.ModelName))
	})
	if len(legacy) == 0 {
		return report, nil
	}
	// Exports can be disabled or not yet flushed. Never subtract from an
	// API key or an unrelated hour just because a test log exists.
	exports := DB.Model(&QuotaData{}).Where("token_id = 0")
	if username != "" {
		exports = exports.Where("username = ?", username)
	}
	rows, err := loadProfitUsage(exports, start, end)
	if err != nil {
		return report, err
	}
	report.legacy = make(map[ProfitUsageKey]profitUsageRow)
	for _, row := range rows {
		test, ok := legacy[row.ProfitUsageKey]
		if !ok || row.Count < test.Count || row.Quota < test.Quota || row.TokenUsed < test.TokenUsed {
			continue
		}
		if row.Count == test.Count && (row.Quota != test.Quota || row.TokenUsed != test.TokenUsed) {
			continue
		}
		test.Username = row.Username
		report.legacy[row.ProfitUsageKey] = test
	}
	return report, nil
}

func (report probeReport) billedRows(query *gorm.DB, start, end int64) ([]profitUsageRow, error) {
	rows, err := loadProfitUsage(query, start, end)
	if err != nil || len(report.legacy) == 0 {
		return rows, err
	}
	billed := rows[:0]
	for _, row := range rows {
		if test, ok := report.legacy[row.ProfitUsageKey]; ok {
			row.Count -= test.Count
			row.Quota -= test.Quota
			row.TokenUsed -= test.TokenUsed
			row.CacheReadTokens = max(0, row.CacheReadTokens-test.CacheReadTokens)
			row.CacheCreationTokens = max(0, row.CacheCreationTokens-test.CacheCreationTokens)
			if row.Count == 0 {
				continue
			}
		}
		billed = append(billed, row)
	}
	return billed, nil
}

// The dashboard can group by user or model. Match its grouping before
// removing historical probe exports and never remove a real zero-cost call.
func (report probeReport) withoutExports(rows []*QuotaData, key func(*QuotaData) quotaDataAggregateKey) []*QuotaData {
	if len(report.legacy) == 0 {
		return rows
	}
	exports := make([]*QuotaData, 0, len(report.legacy))
	for _, row := range report.legacy {
		exports = append(exports, &QuotaData{
			UserID: row.UserID, Username: row.Username, ModelName: row.ModelName,
			CreatedAt: row.CreatedAt, UseGroup: row.UseGroup, ChannelID: row.ChannelID,
			Count: int(row.Count), Quota: int(row.Quota), TokenUsed: int(row.TokenUsed),
			CacheReadTokens: row.CacheReadTokens, CacheCreationTokens: row.CacheCreationTokens,
		})
	}
	byKey := make(map[quotaDataAggregateKey]*QuotaData, len(rows))
	for _, row := range rows {
		byKey[key(row)] = row
	}
	for _, probe := range aggregateQuotaDataWithOfficial(exports, "", true) {
		row := byKey[key(probe)]
		if row == nil {
			continue
		}
		row.Count -= probe.Count
		row.Quota -= probe.Quota
		row.OfficialQuota = max(0, row.OfficialQuota-probe.OfficialQuota)
		row.TokenUsed -= probe.TokenUsed
		row.CacheReadTokens = max(0, row.CacheReadTokens-probe.CacheReadTokens)
		row.CacheCreationTokens = max(0, row.CacheCreationTokens-probe.CacheCreationTokens)
	}
	return slices.DeleteFunc(rows, func(row *QuotaData) bool { return row.Count == 0 && row.Quota == 0 && row.TokenUsed == 0 })
}

// GetAdminUsage returns separate hourly series under the same time and username filters.
func GetAdminUsage(start, end int64, username string) ([]*QuotaData, []ProbeUsage, error) {
	report, err := loadProbeReport(start, end, username)
	if err != nil {
		return nil, nil, err
	}
	rows, err := GetAllQuotaDates(start, end, username)
	if err != nil {
		return nil, nil, err
	}
	rows = report.withoutExports(rows, func(row *QuotaData) quotaDataAggregateKey {
		key := quotaDataAggregateKey{ModelName: row.ModelName, CreatedAt: row.CreatedAt}
		if username != "" {
			key.UserID = row.UserID
		}
		return key
	})
	return rows, report.usage, nil
}
