import { getSuccessRateLevel } from '@/features/performance-metrics/lib/format'
import {
  MODEL_CAPABILITY_CATEGORIES,
  type ModelCapabilityCategory,
} from '@/lib/model-task-capabilities'

import type {
  GroupChannelHealthStatus,
  GroupChannelStatusItem,
  GroupChannelStatusModel,
  GroupChannelStatusPoint,
  GroupChannelStatusSummary,
} from '../types'

type Metric = GroupChannelStatusItem | GroupChannelStatusModel

function modelCapabilities(
  model: GroupChannelStatusModel
): ModelCapabilityCategory[] {
  if (model.capabilities?.length) return model.capabilities
  if (model.model_kind) return [model.model_kind]
  return model.metric_focus === 'cache_rate' ? ['text'] : []
}

export function resolveGroupCapabilities(item: GroupChannelStatusItem) {
  if (item.capabilities?.length) return item.capabilities
  const supported = new Set<ModelCapabilityCategory>()
  for (const model of item.top_models) {
    for (const capability of modelCapabilities(model)) supported.add(capability)
  }
  if (!supported.size) supported.add(item.media_only ? 'other' : 'text')
  return MODEL_CAPABILITY_CATEGORIES.filter((cap) => supported.has(cap))
}

function aggregate(rows: Metric[]) {
  let requests = 0
  let successes = 0
  let latency = 0
  let ttft = 0
  let ttftWeight = 0
  let throughput = 0
  let throughputWeight = 0
  for (const row of rows) {
    const n = row.request_count
    if (!n) continue
    requests += n
    successes += row.success_count
    latency += row.avg_latency_ms * n
    if (row.avg_ttft_ms > 0) {
      ttft += row.avg_ttft_ms * n
      ttftWeight += n
    }
    if (row.avg_tps > 0) {
      throughput += row.avg_tps * n
      throughputWeight += n
    }
  }
  return {
    request_count: requests,
    success_count: successes,
    success_rate: requests ? (successes / requests) * 100 : 0,
    avg_latency_ms: requests ? Math.round(latency / requests) : 0,
    avg_ttft_ms: ttftWeight ? Math.round(ttft / ttftWeight) : 0,
    avg_tps: throughputWeight ? throughput / throughputWeight : 0,
  }
}

// Older responses provide a rate but no explicit model health verdict.
export function channelHealth(item: Metric): GroupChannelHealthStatus {
  if (item.status) return item.status
  if (!item.request_count) return 'idle'
  const level = getSuccessRateLevel(item.success_rate)
  if (level === 'excellent') return 'operational'
  return level === 'critical' ? 'outage' : 'degraded'
}

// Model health is based on recent, unmerged samples. A mixed result means
// partial availability, not an outage determined from the window average.
function selectedHealth(
  models: GroupChannelStatusModel[]
): GroupChannelHealthStatus {
  const measured = models.filter((model) => model.request_count > 0)
  if (!measured.length) return 'idle'
  const first = channelHealth(measured[0])
  return measured.every((model) => channelHealth(model) === first)
    ? first
    : 'degraded'
}

// A catalog tag is not evidence that a specific request used that task.
// Keep legacy, untyped samples in overall totals only for multi-task models.
function scopeModel(
  model: GroupChannelStatusModel,
  selected: ModelCapabilityCategory[]
): GroupChannelStatusModel[] {
  const caps = modelCapabilities(model)
  const matching = caps.filter((cap) => selected.includes(cap))
  if (!matching.length) return []
  if (caps.length === 1) return [model]
  const parts = (model.task_metrics ?? []).filter(
    (task) => task.model_kind && matching.includes(task.model_kind)
  )
  const text = parts.find((task) => task.model_kind === 'text')
  const kind = matching[0]
  return [
    {
      model_name: model.model_name,
      model_kind: kind,
      capabilities: matching,
      metric_focus: kind === 'text' ? 'cache_rate' : 'duration',
      ...aggregate(parts),
      status: selectedHealth(parts),
      series: parts
        .flatMap((task) => task.series ?? [])
        .sort((a, b) => a.ts - b.ts),
      cache_hit_rate: text?.cache_hit_rate,
      tps_insufficient: text?.tps_insufficient,
      task_metrics: parts,
    },
  ]
}

export function filterChannelCapabilities(
  groups: GroupChannelStatusItem[],
  selected: ModelCapabilityCategory[]
): GroupChannelStatusItem[] {
  if (!selected.length) return groups
  return groups.flatMap((group) => {
    const capabilities = resolveGroupCapabilities(group)
    const matching = capabilities.filter((cap) => selected.includes(cap))
    if (!matching.length) return []
    // A single-capability group can safely include untyped historical rows.
    if (capabilities.length === 1) return [group]
    const models = group.top_models.flatMap((model) =>
      scopeModel(model, matching)
    )
    const media = !matching.includes('text')
    const latest = models.reduce<GroupChannelStatusModel | undefined>(
      (last, model) =>
        (model.last_sample_at ?? 0) > (last?.last_sample_at ?? 0)
          ? model
          : last,
      undefined
    )
    const probe = group.recent_probe
    return [
      {
        ...group,
        ...aggregate(models),
        capabilities: matching,
        top_models: models,
        enabled_models: models.length,
        media_only: media,
        metric_focus: media ? 'duration' : 'cache_rate',
        status: selectedHealth(models),
        series: models
          .flatMap((model) => model.series ?? [])
          .sort((a, b) => a.ts - b.ts),
        last_sample_at: latest?.last_sample_at,
        last_latency_ms: latest?.last_latency_ms,
        cache_hit_rate: media ? undefined : group.cache_hit_rate,
        recent_probe:
          !media &&
          probe &&
          models.some((model) => model.model_name === probe.tested_model)
            ? probe
            : undefined,
      } satisfies GroupChannelStatusItem,
    ]
  })
}

// The availability denominator covers every selected request. Timing in the
// all-tasks view is inference-only, including within mixed routing groups.
export function buildScopedSummary(
  groups: GroupChannelStatusItem[],
  mediaOnly: boolean
): GroupChannelStatusSummary & {
  total_success: number
  timingSeries: GroupChannelStatusPoint[]
} {
  const counts = { operational: 0, degraded: 0, outage: 0, idle: 0 }
  const timings: Metric[] = []
  for (const group of groups) {
    counts[group.status]++
    if (mediaOnly) {
      timings.push(group)
      continue
    }
    const caps = resolveGroupCapabilities(group)
    if (!caps.includes('text')) continue
    if (caps.length === 1) {
      timings.push(group)
    } else {
      timings.push(
        ...group.top_models.flatMap((model) => scopeModel(model, ['text']))
      )
    }
  }
  const traffic = aggregate(groups)
  const timing = mediaOnly ? traffic : aggregate(timings)
  return {
    total_groups: groups.length,
    operational_groups: counts.operational,
    degraded_groups: counts.degraded,
    outage_groups: counts.outage,
    idle_groups: counts.idle,
    total_requests: traffic.request_count,
    total_success: traffic.success_count,
    success_rate: traffic.success_rate,
    avg_latency_ms: timing.avg_latency_ms,
    avg_ttft_ms: mediaOnly ? 0 : timing.avg_ttft_ms,
    avg_tps: mediaOnly ? 0 : timing.avg_tps,
    timingSeries: timings.flatMap((row) => row.series ?? []),
  }
}
