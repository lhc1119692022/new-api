package controller

import (
	"net/http"
	"runtime"
	"strconv"
	"strings"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	perfmetrics "github.com/QuantumNous/new-api/pkg/perf_metrics"
	"github.com/gin-gonic/gin"
)

type SiteOverviewHost struct {
	common.HostResourceSample
	NodeName  string               `json:"node_name"`
	SampledAt int64                `json:"sampled_at"`
	Disk      common.DiskSpaceInfo `json:"disk"`
}

type SiteOverviewResources struct {
	Host             SiteOverviewHost `json:"host"`
	CPUUsage         float64          `json:"cpu_usage"`
	MemoryUsage      float64          `json:"memory_usage"`
	DiskUsage        float64          `json:"disk_usage"`
	DiskTotalBytes   uint64           `json:"disk_total_bytes"`
	DiskUsedBytes    uint64           `json:"disk_used_bytes"`
	DiskFreeBytes    uint64           `json:"disk_free_bytes"`
	MonitorEnabled   bool             `json:"monitor_enabled"`
	MonitorSampled   bool             `json:"monitor_sampled"`
	CPUThreshold     int              `json:"cpu_threshold"`
	MemoryThreshold  int              `json:"memory_threshold"`
	DiskThreshold    int              `json:"disk_threshold"`
	CPUOverloaded    bool             `json:"cpu_overloaded"`
	MemoryOverloaded bool             `json:"memory_overloaded"`
	DiskOverloaded   bool             `json:"disk_overloaded"`
}

type SiteOverviewRuntimeSnapshot struct {
	SiteOverviewResources
	AllocBytes         uint64 `json:"alloc_bytes"`
	SysBytes           uint64 `json:"sys_bytes"`
	NumGC              uint32 `json:"num_gc"`
	NumGoroutine       int    `json:"num_goroutine"`
	DiskCacheEnabled   bool   `json:"disk_cache_enabled"`
	DiskCacheSizeBytes int64  `json:"disk_cache_size_bytes"`
	DiskCacheFiles     int64  `json:"disk_cache_files"`
	LogFilesEnabled    bool   `json:"log_files_enabled"`
	LogFileCount       int    `json:"log_file_count"`
	LogFilesTotalBytes int64  `json:"log_files_total_bytes"`
	DBLogStatsReady    bool   `json:"db_log_stats_ready"`
	DBLogTotalCount    int64  `json:"db_log_total_count"`
	DBLogOlder30dCount int64  `json:"db_log_older_30d_count"`
}

type SiteOverviewResponse struct {
	Meta        model.SiteOverviewMeta              `json:"meta"`
	Usage       model.SiteOverviewUsageSummary      `json:"usage"`
	Finance     model.SiteOverviewFinanceSummary    `json:"finance"`
	Performance perfmetrics.SiteOverviewPerfSummary `json:"performance"`
	Users       model.SiteOverviewUsersSummary      `json:"users"`
	Channels    model.SiteOverviewChannelsSummary   `json:"channels"`
	Trend       []model.SiteOverviewTrendPoint      `json:"trend"`
	TopModels   []model.SiteOverviewModelItem       `json:"top_models"`
	PerfAlerts  []perfmetrics.SiteOverviewPerfModel `json:"perf_alerts"`
	Groups      []model.SiteOverviewGroupItem       `json:"groups"`
	TopUsers    []model.SiteOverviewUserItem        `json:"top_users"`
	Runtime     *SiteOverviewRuntimeSnapshot        `json:"runtime,omitempty"`
}

func parseSiteOverviewExcludeAdmins(c *gin.Context) (*bool, bool) {
	raw := strings.TrimSpace(c.Query("exclude_admins"))
	if raw == "" {
		return nil, true
	}
	parsed, err := strconv.ParseBool(raw)
	if err != nil {
		common.ApiErrorStatus(c, http.StatusBadRequest, common.NewMessage("Invalid parameters"))
		return nil, false
	}
	return &parsed, true
}

func siteOverviewResources() SiteOverviewResources {
	status := common.GetSystemStatus()
	config := common.GetPerformanceMonitorConfig()
	disk := common.GetDiskSpaceInfo()
	resources := SiteOverviewResources{
		Host: SiteOverviewHost{
			NodeName: common.GetNodeIdentity().Name,
			Disk:     common.GetHostDiskSpaceInfo(),
		},
		DiskUsage:       disk.UsedPercent,
		DiskTotalBytes:  disk.Total,
		DiskUsedBytes:   disk.Used,
		DiskFreeBytes:   disk.Free,
		MonitorEnabled:  config.Enabled,
		CPUThreshold:    config.CPUThreshold,
		MemoryThreshold: config.MemoryThreshold,
		DiskThreshold:   config.DiskThreshold,
	}
	if !config.Enabled || !status.Fresh(time.Now()) {
		return resources
	}
	resources.Host.HostResourceSample = status.Host
	resources.Host.SampledAt = status.SampledAt.Unix()
	resources.MonitorSampled = true
	resources.CPUUsage = status.CPUUsage
	resources.MemoryUsage = status.MemoryUsage
	resources.CPUOverloaded = status.CPUOverloaded
	resources.MemoryOverloaded = status.MemoryOverloaded
	resources.DiskOverloaded = status.DiskOverloaded
	return resources
}

func buildSiteOverviewRuntimeSnapshot(base *model.SiteOverviewBaseReport) *SiteOverviewRuntimeSnapshot {
	var memStats runtime.MemStats
	runtime.ReadMemStats(&memStats)

	diskConfig := common.GetDiskCacheConfig()
	cacheStats := common.GetDiskCacheStats()

	var logFilesEnabled bool
	var logFileCount int
	var logFilesTotalBytes int64
	if common.LogDir != nil && strings.TrimSpace(*common.LogDir) != "" {
		logFilesEnabled = true
		if files, err := getLogFiles(); err == nil {
			logFileCount = len(files)
			for _, file := range files {
				logFilesTotalBytes += file.Size
			}
		}
	}

	var dbLogStatsReady bool
	var dbLogTotalCount int64
	var dbLogOlder30dCount int64
	if base != nil {
		dbLogStatsReady = base.DBLogStatsReady
		dbLogTotalCount = base.DBLogTotalCount
		dbLogOlder30dCount = base.DBLogOlder30dCount
	}

	return &SiteOverviewRuntimeSnapshot{
		SiteOverviewResources: siteOverviewResources(),
		AllocBytes:            memStats.Alloc,
		SysBytes:              memStats.Sys,
		NumGC:                 memStats.NumGC,
		NumGoroutine:          runtime.NumGoroutine(),
		DiskCacheEnabled:      diskConfig.Enabled,
		DiskCacheSizeBytes:    cacheStats.CurrentDiskUsageBytes,
		DiskCacheFiles:        cacheStats.ActiveDiskFiles,
		LogFilesEnabled:       logFilesEnabled,
		LogFileCount:          logFileCount,
		LogFilesTotalBytes:    logFilesTotalBytes,
		DBLogStatsReady:       dbLogStatsReady,
		DBLogTotalCount:       dbLogTotalCount,
		DBLogOlder30dCount:    dbLogOlder30dCount,
	}
}

func GetSiteOverview(c *gin.Context) {
	canViewRuntime := c.GetInt("role") >= common.RoleRootUser
	// 资源轮询只读取本机状态，避免重复聚合整份报表和遍历日志目录。
	if c.Query("section") == "resources" {
		if !canViewRuntime {
			common.ApiErrorStatus(c, http.StatusForbidden, common.NewMessage("Access Forbidden"))
			return
		}
		common.ApiSuccess(c, siteOverviewResources())
		return
	}

	excludeAdmins, ok := parseSiteOverviewExcludeAdmins(c)
	if !ok {
		return
	}

	base, err := model.GetSiteOverviewBase(model.SiteOverviewOptions{
		Range:             c.Query("range"),
		ExcludeAdminUsers: excludeAdmins,
	})
	if err != nil {
		common.ApiError(c, err)
		return
	}

	var allowedPerfModels map[string]struct{}
	if base.Meta.ExcludeAdminUsers && base.Meta.ExcludedAdminCount > 0 {
		allowedPerfModels = base.AllowedPerfModels
	}

	perfResult, err := perfmetrics.QuerySiteOverviewMetrics(
		base.Meta.StartTime,
		base.Meta.EndTime,
		base.Meta.PrevStartTime,
		base.Meta.PrevEndTime,
		base.Meta.BucketUnit,
		base.Location,
		allowedPerfModels,
	)
	if err != nil {
		common.ApiError(c, err)
		return
	}

	for idx := range base.Trend {
		if bucket, exists := perfResult.Buckets[base.Trend[idx].Label]; exists {
			base.Trend[idx].PerfRequests = bucket.RequestCount
			base.Trend[idx].SuccessRate = bucket.SuccessRate
			base.Trend[idx].AvgLatencyMs = bucket.AvgLatencyMs
			base.Trend[idx].AvgTtftMs = bucket.AvgTtftMs
			base.Trend[idx].AvgTps = bucket.AvgTps
		}
	}

	for idx := range base.TopModels {
		if metric, exists := perfResult.Models[base.TopModels[idx].ModelName]; exists {
			rate := metric.SuccessRate
			latency := metric.AvgLatencyMs
			ttft := metric.AvgTtftMs
			tps := metric.AvgTps
			base.TopModels[idx].SuccessRate = &rate
			base.TopModels[idx].AvgLatencyMs = &latency
			if ttft > 0 {
				base.TopModels[idx].AvgTtftMs = &ttft
			}
			if !metric.TpsInsufficient {
				base.TopModels[idx].AvgTps = &tps
			}
			base.TopModels[idx].TpsInsufficient = metric.TpsInsufficient
		}
	}

	for idx := range base.Groups {
		if metric, exists := perfResult.Groups[base.Groups[idx].Group]; exists {
			rate := metric.SuccessRate
			latency := metric.AvgLatencyMs
			ttft := metric.AvgTtftMs
			tps := metric.AvgTps
			base.Groups[idx].SuccessRate = &rate
			base.Groups[idx].AvgLatencyMs = &latency
			if ttft > 0 {
				base.Groups[idx].AvgTtftMs = &ttft
			}
			if !metric.TpsInsufficient {
				base.Groups[idx].AvgTps = &tps
			}
			base.Groups[idx].TpsInsufficient = metric.TpsInsufficient
		}
	}

	resp := SiteOverviewResponse{
		Meta:        base.Meta,
		Usage:       base.Usage,
		Finance:     base.Finance,
		Performance: perfResult.Summary,
		Users:       base.Users,
		Channels:    base.Channels,
		Trend:       base.Trend,
		TopModels:   base.TopModels,
		PerfAlerts:  perfResult.PerfAlerts,
		Groups:      base.Groups,
		TopUsers:    base.TopUsers,
	}
	if canViewRuntime {
		resp.Runtime = buildSiteOverviewRuntimeSnapshot(base)
	}

	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"message": "",
		"data":    resp,
	})
}
