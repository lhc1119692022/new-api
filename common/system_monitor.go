package common

import (
	"fmt"
	"runtime"
	"strings"
	"sync/atomic"
	"time"

	"github.com/shirou/gopsutil/cpu"
	"github.com/shirou/gopsutil/disk"
	"github.com/shirou/gopsutil/mem"
)

// DiskSpaceInfo 磁盘空间信息
type DiskSpaceInfo struct {
	// 总空间（字节）
	Total uint64 `json:"total"`
	// 可用空间（字节）
	Free uint64 `json:"free"`
	// 已用空间（字节）
	Used uint64 `json:"used"`
	// 使用百分比
	UsedPercent float64 `json:"used_percent"`
}

// HostResourceSample 是概览使用的整机读数。CPU 为 nil 或内存总量为零表示该项采集失败。
type HostResourceSample struct {
	CPUUsage             *float64 `json:"cpu_usage"`
	MemoryUsage          float64  `json:"memory_usage"`
	MemoryTotalBytes     uint64   `json:"memory_total_bytes"`
	MemoryUsedBytes      uint64   `json:"memory_used_bytes"`
	MemoryAvailableBytes *uint64  `json:"memory_available_bytes,omitempty"`
}

// SystemStatus 的顶层使用率供网关过载保护使用，优先按容器配额计算。
type SystemStatus struct {
	Host        HostResourceSample
	CPUUsage    float64
	MemoryUsage float64
	DiskUsage   float64
	SampledAt   time.Time
	// 过载判定带连续性要求：单一采样尖峰不再直接熔断，需连续多次超阈值。
	CPUOverloaded    bool
	MemoryOverloaded bool
	DiskOverloaded   bool
}

// SystemOverload 是哨兵据以拒绝请求的过载项，Error 文本带当前值与生效阈值。
type SystemOverload struct {
	Code      string
	Resource  string
	Usage     float64
	Threshold int
}

func (o *SystemOverload) Error() string {
	return fmt.Sprintf("system %s overloaded (current: %.1f%%, threshold: %d%%)", o.Resource, o.Usage, o.Threshold)
}

var latestSystemStatus atomic.Value

const (
	systemMonitorInterval = 5 * time.Second
	// 连续 3 次采样（约 15 秒）仍高于阈值才判定过载，
	// 任一采样回落到阈值以下即恢复，避免瞬时尖峰打满重试。
	overloadConsecutiveSamples = 3
	// 采样超过该时长未刷新（监控未运行或被阻塞）时，哨兵不据此熔断。
	systemStatusMaxAge = 30 * time.Second
)

func init() {
	latestSystemStatus.Store(SystemStatus{})
}

// StartSystemMonitor 启动系统监控
func StartSystemMonitor() {
	go func() {
		usage := newContainerUsage()
		var detector overloadDetector
		for {
			config := GetPerformanceMonitorConfig()
			if !config.Enabled {
				detector = overloadDetector{}
				latestSystemStatus.Store(SystemStatus{})
				time.Sleep(systemMonitorInterval)
				continue
			}

			status := collectSystemStatus(usage)
			detector.mark(&status, config)
			latestSystemStatus.Store(status)

			time.Sleep(systemMonitorInterval)
		}
	}()
}

// overloadDetector 为每项资源累计连续超阈值的采样次数：连续 overloadConsecutiveSamples 次
// 才标记过载，任一次回落立即清零并重新累计。
type overloadDetector struct {
	cpuSamples    int
	memorySamples int
	diskSamples   int
}

func (d *overloadDetector) mark(status *SystemStatus, config PerformanceMonitorConfig) {
	status.CPUOverloaded = countOverloadSample(&d.cpuSamples, exceedsThreshold(status.CPUUsage, config.CPUThreshold))
	status.MemoryOverloaded = countOverloadSample(&d.memorySamples, exceedsThreshold(status.MemoryUsage, config.MemoryThreshold))
	status.DiskOverloaded = countOverloadSample(&d.diskSamples, exceedsThreshold(status.DiskUsage, config.DiskThreshold))
}

func countOverloadSample(samples *int, over bool) bool {
	if !over {
		*samples = 0
		return false
	}
	*samples = min(*samples+1, overloadConsecutiveSamples)
	return *samples == overloadConsecutiveSamples
}

// exceedsThreshold 判断采样值是否超过阈值；阈值 <= 0 表示不检查该项。
func exceedsThreshold(usage float64, threshold int) bool {
	return threshold > 0 && int(usage) > threshold
}

func collectSystemStatus(usage *containerUsage) SystemStatus {
	now := time.Now()
	// cpu.Percent(0, false) 按上一次调用计算区间，整机和容器回退必须共用这次读取。
	percents, err := cpu.Percent(0, false)
	if err != nil {
		percents = nil
	}
	virtual, err := mem.VirtualMemory()
	if err != nil {
		virtual = nil
	}
	status := sampleSystemUsage(usage, now, percents, virtual)
	status.DiskUsage = GetDiskSpaceInfo().UsedPercent
	return status
}

func sampleSystemUsage(usage *containerUsage, now time.Time, percents []float64, virtual *mem.VirtualMemoryStat) SystemStatus {
	status := SystemStatus{SampledAt: now}
	if len(percents) > 0 {
		status.Host.CPUUsage = &percents[0]
		status.CPUUsage = percents[0]
	}
	if virtual != nil && virtual.Total > 0 {
		status.MemoryUsage = virtual.UsedPercent
		used := virtual.Used
		if runtime.GOOS == "linux" {
			// 保留同一次采样的可用内存，供概览按 free 的口径对照。
			if available := virtual.Available; available <= virtual.Total {
				status.Host.MemoryAvailableBytes = &available
			}
			// Komari 的 htop 口径计入共享内存。gopsutil v3 的 Cached 已含 SReclaimable。
			used = virtual.Total - min(virtual.Free, virtual.Total)
			if cache := virtual.Buffers + virtual.Cached; cache <= used {
				used -= cache
			}
			used += min(virtual.Shared, virtual.Total-used)
		}
		status.Host.MemoryTotalBytes = virtual.Total
		status.Host.MemoryUsedBytes = used
		status.Host.MemoryUsage = float64(used) / float64(virtual.Total) * 100
	}

	if saturation, ok := usage.cpuSaturation(now); ok {
		status.CPUUsage = saturation
	}
	if containerMemory, ok := usage.memoryUsage(); ok {
		status.MemoryUsage = containerMemory
	}
	return status
}

// GetHostDiskSpaceInfo 仅在查看概览时汇总可见的本地分区，过载保护仍监控缓存盘。
func GetHostDiskSpaceInfo() DiskSpaceInfo {
	if runtime.GOOS != "linux" {
		return GetDiskSpaceInfo()
	}
	parts, err := disk.Partitions(true)
	if err != nil {
		return DiskSpaceInfo{}
	}
	return hostDiskSpace(parts, disk.Usage)
}

func hostDiskSpace(parts []disk.PartitionStat, read func(string) (*disk.UsageStat, error)) DiskSpaceInfo {
	// Docker 的根目录是 overlay，/etc/hosts 的绑定挂载通常能标识它所在的实际设备。
	// 同盘的 /data、日志目录及其他绑定挂载只能计一次。
	rootDevice := "/"
	for _, part := range parts {
		if part.Mountpoint == "/" && part.Fstype != "overlay" {
			rootDevice = part.Device
			break
		}
		if part.Mountpoint == "/etc/hosts" && strings.HasPrefix(part.Device, "/dev/") {
			rootDevice = part.Device
		}
	}
	var info DiskSpaceInfo
	seen := make(map[string]bool)
	for _, part := range parts {
		device := part.Device
		if part.Mountpoint == "/" {
			device = rootDevice
		} else if !strings.HasPrefix(device, "/dev/") || strings.HasPrefix(device, "/dev/loop") {
			continue
		}
		if seen[device] {
			continue
		}
		usage, err := read(part.Mountpoint)
		if err != nil || usage.Total == 0 {
			continue
		}
		seen[device] = true
		info.Total += usage.Total
		info.Used += usage.Used
		info.Free += usage.Free
	}
	if info.Total > 0 {
		info.UsedPercent = float64(info.Used) / float64(info.Total) * 100
	}
	return info
}

// GetSystemStatus 获取当前系统状态
func GetSystemStatus() SystemStatus {
	return latestSystemStatus.Load().(SystemStatus)
}

// Fresh 判断采样是否仍能用于概览展示和网关过载判定。
func (s SystemStatus) Fresh(now time.Time) bool {
	return !s.SampledAt.IsZero() && now.Sub(s.SampledAt) <= systemStatusMaxAge
}

// CheckSystemOverload 返回哨兵应据以熔断的过载项。监控关闭、采样缺失或已超过
// systemStatusMaxAge 时返回 nil。过载标记来自连续采样，阈值按当前配置复核，
// 运行时关闭或调高阈值后立即放行，不必等待下一次采样。
func CheckSystemOverload(status SystemStatus, config PerformanceMonitorConfig, now time.Time) *SystemOverload {
	if !config.Enabled || !status.Fresh(now) {
		return nil
	}
	if status.CPUOverloaded && exceedsThreshold(status.CPUUsage, config.CPUThreshold) {
		return &SystemOverload{Code: "system_cpu_overloaded", Resource: "cpu", Usage: status.CPUUsage, Threshold: config.CPUThreshold}
	}
	if status.MemoryOverloaded && exceedsThreshold(status.MemoryUsage, config.MemoryThreshold) {
		return &SystemOverload{Code: "system_memory_overloaded", Resource: "memory", Usage: status.MemoryUsage, Threshold: config.MemoryThreshold}
	}
	if status.DiskOverloaded && exceedsThreshold(status.DiskUsage, config.DiskThreshold) {
		return &SystemOverload{Code: "system_disk_overloaded", Resource: "disk", Usage: status.DiskUsage, Threshold: config.DiskThreshold}
	}
	return nil
}
