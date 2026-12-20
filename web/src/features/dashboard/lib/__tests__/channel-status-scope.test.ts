import { describe, expect, it } from 'vitest'

import type {
  GroupChannelStatusItem,
  GroupChannelStatusModel,
} from '../../types'
import {
  buildScopedSummary,
  filterChannelCapabilities,
} from '../channel-status-scope'

function sample(
  kind: NonNullable<GroupChannelStatusModel['model_kind']>,
  count: number,
  success: number,
  ms: number
): GroupChannelStatusModel {
  const metrics = {
    request_count: count,
    success_count: success,
    success_rate: (success * 100) / count,
    avg_latency_ms: ms,
    avg_ttft_ms: kind === 'text' ? 120 : 0,
    avg_tps: kind === 'text' ? 43 : 0,
  }
  return {
    ...metrics,
    model_kind: kind,
    model_name: 'omni',
    status: success === count ? 'operational' : 'degraded',
    series: [{ ...metrics, ts: 3600 }],
  }
}

const kinds = ['text', 'image', 'video', 'audio'] as const
const combined = sample('text', 20, 16, 11000)
const group: GroupChannelStatusItem = {
  ...combined,
  group: 'mixed',
  status: 'degraded',
  series: combined.series ?? [],
  description: '',
  ratio: 1,
  enabled_models: 1,
  has_active_channels: true,
  capabilities: [...kinds],
  top_models: [
    {
      ...combined,
      capabilities: [...kinds],
      task_metrics: [
        sample('text', 10, 10, 1000),
        sample('image', 2, 1, 15000),
        sample('video', 3, 1, 57000),
        sample('audio', 4, 3, 2000),
      ],
    },
  ],
}

describe('model task breakdown', () => {
  it('uses only measured inference timing but counts all requests in overall health', () => {
    const summary = buildScopedSummary([group], false)
    expect(summary.total_requests).toBe(20)
    expect(summary.success_rate).toBe(80)
    expect(summary.avg_latency_ms).toBe(1000)
    expect(summary.timingSeries.map((s) => s.avg_latency_ms)).toEqual([1000])
  })

  it('never reuses video requests for audio or duplicates the model in a union', () => {
    const [audio] = filterChannelCapabilities([group], ['audio'])
    expect(audio).toMatchObject({
      request_count: 4,
      success_rate: 75,
      avg_latency_ms: 2000,
      media_only: true,
    })
    expect(audio.top_models[0]).toMatchObject({
      model_kind: 'audio',
      request_count: 4,
      success_count: 3,
    })
    expect(audio.series.map((s) => s.request_count)).toEqual([4])
    const [both] = filterChannelCapabilities([group], ['audio', 'video'])
    expect(both.top_models).toHaveLength(1)
    expect(both).toMatchObject({ request_count: 7, success_count: 4 })
    const [withText] = filterChannelCapabilities([group], ['text', 'video'])
    expect(buildScopedSummary([withText], false).avg_latency_ms).toBe(1000)
    expect(withText.request_count).toBe(13)
  })

  it('keeps unsplit historical traffic out of individual capabilities', () => {
    const old = {
      ...group,
      top_models: [{ ...group.top_models[0], task_metrics: undefined }],
    }
    expect(buildScopedSummary([old], false)).toMatchObject({
      total_requests: 20,
      avg_latency_ms: 0,
      timingSeries: [],
    })
    expect(filterChannelCapabilities([old], ['image'])[0]).toMatchObject({
      status: 'idle',
      request_count: 0,
      avg_latency_ms: 0,
      series: [],
    })
    expect(
      filterChannelCapabilities([old], ['audio', 'video'])[0].request_count
    ).toBe(0)
  })
})
