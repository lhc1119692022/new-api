package model

import (
	"fmt"
	"math"
	"strings"
	"sync"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/setting/billing_setting"
	"github.com/QuantumNous/new-api/setting/console_setting"
	"github.com/QuantumNous/new-api/setting/ratio_setting"
	"gorm.io/gorm"
)

// QuotaData 柱状图数据
type QuotaData struct {
	Id                  int    `json:"id"`
	UserID              int    `json:"user_id" gorm:"index"`
	Username            string `json:"username" gorm:"index:idx_qdt_model_user_name,priority:2;size:64;default:''"`
	ModelName           string `json:"model_name" gorm:"index:idx_qdt_model_user_name,priority:1;size:64;default:''"`
	CreatedAt           int64  `json:"created_at" gorm:"bigint;index:idx_qdt_created_at,priority:2"`
	UseGroup            string `json:"use_group" gorm:"index;size:64;default:''"`
	TokenID             int    `json:"token_id" gorm:"index;default:0"`
	ChannelID           int    `json:"channel_id" gorm:"index;default:0"`
	NodeName            string `json:"node_name" gorm:"index;size:64;default:''"`
	TokenUsed           int    `json:"token_used" gorm:"default:0"`
	Count               int    `json:"count" gorm:"default:0"`
	Quota               int    `json:"quota" gorm:"default:0"`
	OfficialQuota       int    `json:"official_quota,omitempty" gorm:"-"`
	CacheReadTokens     int64  `json:"cache_read_tokens" gorm:"default:0"`
	CacheCreationTokens int64  `json:"cache_creation_tokens" gorm:"default:0"`
}

type QuotaDataLogParams struct {
	UserID              int
	Username            string
	ModelName           string
	Quota               int
	CreatedAt           int64
	TokenUsed           int
	CacheReadTokens     int64
	CacheCreationTokens int64
	UseGroup            string
	TokenID             int
	ChannelID           int
	NodeName            string
}

func UpdateQuotaData() {
	for {
		if common.DataExportEnabled {
			common.SysLog(common.LogText("updating dashboard data..."))
			SaveQuotaDataCache()
		}
		time.Sleep(time.Duration(common.DataExportInterval) * time.Minute)
	}
}

var CacheQuotaData = make(map[string]*QuotaData)
var CacheQuotaDataLock = sync.Mutex{}

func logQuotaDataCache(quotaData *QuotaData) {
	key := fmt.Sprintf("%d\x00%s\x00%s\x00%d\x00%s\x00%d\x00%d\x00%s",
		quotaData.UserID,
		quotaData.Username,
		quotaData.ModelName,
		quotaData.CreatedAt,
		quotaData.UseGroup,
		quotaData.TokenID,
		quotaData.ChannelID,
		quotaData.NodeName,
	)
	count := quotaData.Count
	quota := quotaData.Quota
	tokenUsed := quotaData.TokenUsed
	cachedQuotaData, ok := CacheQuotaData[key]
	if ok {
		cachedQuotaData.Count += count
		cachedQuotaData.Quota += quota
		cachedQuotaData.TokenUsed += tokenUsed
		cachedQuotaData.CacheReadTokens += quotaData.CacheReadTokens
		cachedQuotaData.CacheCreationTokens += quotaData.CacheCreationTokens
		quotaData = cachedQuotaData
	}
	CacheQuotaData[key] = quotaData
}

func LogQuotaData(params QuotaDataLogParams) {
	// 只精确到小时
	createdAt := params.CreatedAt - (params.CreatedAt % 3600)
	quotaData := &QuotaData{
		UserID:              params.UserID,
		Username:            params.Username,
		ModelName:           params.ModelName,
		CreatedAt:           createdAt,
		UseGroup:            params.UseGroup,
		TokenID:             params.TokenID,
		ChannelID:           params.ChannelID,
		NodeName:            params.NodeName,
		Count:               1,
		Quota:               params.Quota,
		TokenUsed:           params.TokenUsed,
		CacheReadTokens:     max(0, params.CacheReadTokens),
		CacheCreationTokens: max(0, params.CacheCreationTokens),
	}

	CacheQuotaDataLock.Lock()
	defer CacheQuotaDataLock.Unlock()
	logQuotaDataCache(quotaData)
}

func SaveQuotaDataCache() {
	CacheQuotaDataLock.Lock()
	defer CacheQuotaDataLock.Unlock()
	size := len(CacheQuotaData)
	// 如果缓存中有数据，就保存到数据库中
	// 1. 先查询数据库中是否有数据
	// 2. 如果有数据，就更新数据
	// 3. 如果没有数据，就插入数据
	for _, quotaData := range CacheQuotaData {
		quotaDataDB := &QuotaData{}
		DB.Table("quota_data").
			Where("user_id = ? and username = ? and model_name = ? and created_at = ? and use_group = ? and token_id = ? and channel_id = ? and node_name = ?",
				quotaData.UserID, quotaData.Username, quotaData.ModelName, quotaData.CreatedAt, quotaData.UseGroup, quotaData.TokenID, quotaData.ChannelID, quotaData.NodeName).
			First(quotaDataDB)
		if quotaDataDB.Id > 0 {
			//quotaDataDB.Count += quotaData.Count
			//quotaDataDB.Quota += quotaData.Quota
			//DB.Table("quota_data").Save(quotaDataDB)
			increaseQuotaData(quotaData)
		} else {
			DB.Table("quota_data").Create(quotaData)
		}
	}
	CacheQuotaData = make(map[string]*QuotaData)
	common.SysLog(common.LogText("saved dashboard data, %d records", size))
}

func increaseQuotaData(quotaData *QuotaData) {
	err := DB.Table("quota_data").
		Where("user_id = ? and username = ? and model_name = ? and created_at = ? and use_group = ? and token_id = ? and channel_id = ? and node_name = ?",
			quotaData.UserID, quotaData.Username, quotaData.ModelName, quotaData.CreatedAt, quotaData.UseGroup, quotaData.TokenID, quotaData.ChannelID, quotaData.NodeName).
		Updates(map[string]any{
			"count":                 gorm.Expr("count + ?", quotaData.Count),
			"quota":                 gorm.Expr("quota + ?", quotaData.Quota),
			"token_used":            gorm.Expr("token_used + ?", quotaData.TokenUsed),
			"cache_read_tokens":     gorm.Expr("cache_read_tokens + ?", quotaData.CacheReadTokens),
			"cache_creation_tokens": gorm.Expr("cache_creation_tokens + ?", quotaData.CacheCreationTokens),
		}).Error
	if err != nil {
		common.SysLog(common.LogText("increaseQuotaData error: %s", err))
	}
}

type quotaDataAggregateKey struct {
	UserID    int
	Username  string
	ModelName string
	CreatedAt int64
}

func resolveOfficialGroupRatio(
	userGroup string,
	useGroup string,
	tokenID int,
	channelGroupCSV string,
	groupRatios map[string]float64,
	defaultGroupRatio float64,
) float64 {
	trimmedGroup := strings.TrimSpace(useGroup)
	if tokenID == 0 && trimmedGroup == "" {
		return 1
	}
	targetGroup := trimmedGroup
	if targetGroup == "" {
		targetGroup = ratio_setting.DefaultGroupName
	}
	if userGroup != "" {
		if ratio, ok := ratio_setting.GetGroupGroupRatio(userGroup, targetGroup); ok && ratio > 0 {
			return ratio
		}
	}
	if trimmedGroup != "" && trimmedGroup != "auto" {
		if ratio, ok := groupRatios[trimmedGroup]; ok && ratio > 0 {
			return ratio
		}
	}
	// Real user API key calls (token_id > 0) with missing/auto/renamed use_group
	// fall back to the channel's configured billing group ratio.
	// Channel-test probes (token_id == 0, use_group == "") settle at 1x without
	// group ratio, so they intentionally stay at 1x.
	if tokenID > 0 && channelGroupCSV != "" {
		fallback := 0.0
		for rawGroup := range strings.SplitSeq(channelGroupCSV, ",") {
			groupName := strings.TrimSpace(rawGroup)
			if groupName == "" || groupName == "auto" {
				continue
			}
			if userGroup != "" {
				if ratio, ok := ratio_setting.GetGroupGroupRatio(userGroup, groupName); ok && ratio > 0 {
					return ratio
				}
			}
			ratio, ok := groupRatios[groupName]
			if !ok || ratio <= 0 {
				continue
			}
			if !ratio_setting.IsUserManagementGroup(groupName) {
				return ratio
			}
			if fallback <= 0 {
				fallback = ratio
			}
		}
		if fallback > 0 {
			return fallback
		}
	}
	if trimmedGroup != "" {
		return 1
	}
	if defaultGroupRatio > 0 {
		return defaultGroupRatio
	}
	return 1
}

func resolveOfficialPublisherScale(
	modelName string,
	officialPrices map[string]*console_setting.OfficialModelPrice,
	modelRatios map[string]float64,
) float64 {
	if len(officialPrices) == 0 || modelName == "" {
		return 1
	}
	if billing_setting.GetBillingMode(modelName) == billing_setting.BillingModeTieredExpr {
		return 1
	}
	ref := officialPrices[modelName]
	if ref == nil {
		return 1
	}
	if ref.USDPerRequest != nil && *ref.USDPerRequest > 0 {
		modelPrice, usePrice := ratio_setting.GetModelPrice(modelName, false)
		if usePrice && modelPrice > 0 {
			scale := *ref.USDPerRequest / modelPrice
			if !math.IsNaN(scale) && !math.IsInf(scale, 0) && scale > 0 {
				return scale
			}
		}
		return 1
	}
	if ref.InputUSDPerMillion != nil && *ref.InputUSDPerMillion > 0 {
		matchedName := ratio_setting.FormatMatchingModelName(modelName)
		modelRatio, ok := modelRatios[matchedName]
		baseInputUSD := modelRatio * 2
		if !ok || baseInputUSD <= 0 {
			return 1
		}
		inScale := *ref.InputUSDPerMillion / baseInputUSD
		if math.IsNaN(inScale) || math.IsInf(inScale, 0) || inScale <= 0 {
			return 1
		}
		if ref.OutputUSDPerMillion != nil && *ref.OutputUSDPerMillion > 0 {
			baseOutputUSD := baseInputUSD * ratio_setting.GetCompletionRatio(modelName)
			if baseOutputUSD > 0 {
				outScale := *ref.OutputUSDPerMillion / baseOutputUSD
				if !math.IsNaN(outScale) && !math.IsInf(outScale, 0) && outScale > 0 {
					return math.Sqrt(inScale * outScale)
				}
			}
		}
		return inScale
	}
	return 1
}

func loadChannelGroupCSVMap(rows []*QuotaData, groupRatios map[string]float64) map[int]string {
	channelIDSet := make(map[int]struct{})
	channelIDs := make([]int, 0)
	for _, row := range rows {
		if row.TokenID <= 0 || row.ChannelID <= 0 {
			continue
		}
		trimmed := strings.TrimSpace(row.UseGroup)
		if trimmed != "" && trimmed != "auto" {
			if ratio, ok := groupRatios[trimmed]; ok && ratio > 0 {
				continue
			}
		}
		if _, exists := channelIDSet[row.ChannelID]; exists {
			continue
		}
		channelIDSet[row.ChannelID] = struct{}{}
		channelIDs = append(channelIDs, row.ChannelID)
	}
	if len(channelIDs) == 0 || DB == nil {
		return nil
	}
	var channels []struct {
		Id    int    `gorm:"column:id"`
		Group string `gorm:"column:group"`
	}
	if err := DB.Model(&Channel{}).Select("id", "group").Where("id IN ?", channelIDs).Find(&channels).Error; err != nil {
		return nil
	}
	result := make(map[int]string, len(channels))
	for _, ch := range channels {
		result[ch.Id] = ch.Group
	}
	return result
}

func aggregateQuotaDataWithOfficial(rows []*QuotaData, userGroup string, includeUser bool) []*QuotaData {
	if len(rows) == 0 {
		return rows
	}
	groupRatios := ratio_setting.GetGroupRatioCopy()
	defaultGroupRatio := groupRatios[ratio_setting.DefaultGroupName]
	if defaultGroupRatio <= 0 {
		defaultGroupRatio = 1
	}
	channelGroups := loadChannelGroupCSVMap(rows, groupRatios)
	officialPrices := console_setting.GetOfficialModelPrices()
	var modelRatios map[string]float64
	if len(officialPrices) > 0 {
		modelRatios = ratio_setting.GetModelRatioCopy()
	}
	publisherScaleCache := make(map[string]float64)

	merged := make([]*QuotaData, 0, len(rows))
	indexByKey := make(map[quotaDataAggregateKey]int, len(rows))
	for _, row := range rows {
		ratio := resolveOfficialGroupRatio(
			userGroup,
			row.UseGroup,
			row.TokenID,
			channelGroups[row.ChannelID],
			groupRatios,
			defaultGroupRatio,
		)
		publisherScale, cached := publisherScaleCache[row.ModelName]
		if !cached {
			publisherScale = resolveOfficialPublisherScale(row.ModelName, officialPrices, modelRatios)
			publisherScaleCache[row.ModelName] = publisherScale
		}
		officialQuota := row.Quota
		if row.Quota > 0 && ratio > 0 {
			officialQuota = int(math.Round(float64(row.Quota) / ratio * publisherScale))
		}

		key := quotaDataAggregateKey{
			ModelName: row.ModelName,
			CreatedAt: row.CreatedAt,
		}
		if includeUser {
			key.UserID = row.UserID
			key.Username = row.Username
		}
		if existingIdx, ok := indexByKey[key]; ok {
			target := merged[existingIdx]
			target.Count += row.Count
			target.Quota += row.Quota
			target.OfficialQuota += officialQuota
			target.TokenUsed += row.TokenUsed
			target.CacheReadTokens += row.CacheReadTokens
			target.CacheCreationTokens += row.CacheCreationTokens
			continue
		}
		indexByKey[key] = len(merged)
		merged = append(merged, &QuotaData{
			UserID:              key.UserID,
			Username:            key.Username,
			ModelName:           row.ModelName,
			CreatedAt:           row.CreatedAt,
			Count:               row.Count,
			Quota:               row.Quota,
			OfficialQuota:       officialQuota,
			TokenUsed:           row.TokenUsed,
			CacheReadTokens:     row.CacheReadTokens,
			CacheCreationTokens: row.CacheCreationTokens,
		})
	}
	return merged
}

func GetQuotaDataByUsername(username string, startTime int64, endTime int64) (quotaData []*QuotaData, err error) {
	var quotaDatas []*QuotaData
	// 从quota_data表中查询数据
	err = DB.Table("quota_data").
		Select("user_id, username, model_name, created_at, use_group, channel_id, CASE WHEN token_id > 0 THEN 1 ELSE 0 END as token_id, sum(count) as count, sum(quota) as quota, sum(token_used) as token_used, sum(cache_read_tokens) as cache_read_tokens, sum(cache_creation_tokens) as cache_creation_tokens").
		Where("username = ? and created_at >= ? and created_at <= ?", username, startTime, endTime).
		Group("user_id, username, model_name, created_at, use_group, channel_id, CASE WHEN token_id > 0 THEN 1 ELSE 0 END").
		Find(&quotaDatas).Error
	if err != nil {
		return nil, err
	}
	return aggregateQuotaDataWithOfficial(quotaDatas, "", true), nil
}

func GetQuotaDataByUserId(userId int, startTime int64, endTime int64) (quotaData []*QuotaData, err error) {
	return GetQuotaDataByUserIdWithGroup(userId, "", startTime, endTime)
}

func GetQuotaDataByUserIdWithGroup(userId int, userGroup string, startTime int64, endTime int64) (quotaData []*QuotaData, err error) {
	var quotaDatas []*QuotaData
	// 从quota_data表中查询数据
	err = DB.Table("quota_data").
		Select("user_id, username, model_name, created_at, use_group, channel_id, CASE WHEN token_id > 0 THEN 1 ELSE 0 END as token_id, sum(count) as count, sum(quota) as quota, sum(token_used) as token_used, sum(cache_read_tokens) as cache_read_tokens, sum(cache_creation_tokens) as cache_creation_tokens").
		Where("user_id = ? and created_at >= ? and created_at <= ?", userId, startTime, endTime).
		Group("user_id, username, model_name, created_at, use_group, channel_id, CASE WHEN token_id > 0 THEN 1 ELSE 0 END").
		Find(&quotaDatas).Error
	if err != nil {
		return nil, err
	}
	return aggregateQuotaDataWithOfficial(quotaDatas, userGroup, true), nil
}

func GetQuotaDataGroupByUser(startTime int64, endTime int64) (quotaData []*QuotaData, err error) {
	var quotaDatas []*QuotaData
	err = DB.Table("quota_data").
		Select("username, created_at, sum(count) as count, sum(quota) as quota, sum(token_used) as token_used, sum(cache_read_tokens) as cache_read_tokens, sum(cache_creation_tokens) as cache_creation_tokens").
		Where("created_at >= ? and created_at <= ?", startTime, endTime).
		Group("username, created_at").
		Find(&quotaDatas).Error
	if err != nil {
		return nil, err
	}
	probes, err := loadProbeReport(startTime, endTime, "")
	if err != nil {
		return nil, err
	}
	return probes.withoutExports(quotaDatas, func(row *QuotaData) quotaDataAggregateKey {
		return quotaDataAggregateKey{Username: row.Username, CreatedAt: row.CreatedAt}
	}), nil
}

func GetAllQuotaDates(startTime int64, endTime int64, username string) (quotaData []*QuotaData, err error) {
	if username != "" {
		return GetQuotaDataByUsername(username, startTime, endTime)
	}
	var quotaDatas []*QuotaData
	// 从quota_data表中查询数据
	// only select model_name, sum(count) as count, sum(quota) as quota, model_name, created_at from quota_data group by model_name, created_at;
	//err = DB.Table("quota_data").Where("created_at >= ? and created_at <= ?", startTime, endTime).Find(&quotaDatas).Error
	err = DB.Table("quota_data").
		Select("model_name, use_group, channel_id, CASE WHEN token_id > 0 THEN 1 ELSE 0 END as token_id, sum(count) as count, sum(quota) as quota, sum(token_used) as token_used, sum(cache_read_tokens) as cache_read_tokens, sum(cache_creation_tokens) as cache_creation_tokens, created_at").
		Where("created_at >= ? and created_at <= ?", startTime, endTime).
		Group("model_name, created_at, use_group, channel_id, CASE WHEN token_id > 0 THEN 1 ELSE 0 END").
		Find(&quotaDatas).Error
	if err != nil {
		return nil, err
	}
	return aggregateQuotaDataWithOfficial(quotaDatas, "", false), nil
}
