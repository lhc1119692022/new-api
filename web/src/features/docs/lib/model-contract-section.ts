import i18next from 'i18next'

import {
  variantEndpoints,
  type ModelCapabilities,
  type ModelVariant,
} from '@/lib/model-contract'

import type { DocsSection } from '../data/docs-data'

function durationRanges(durations: number[]): string {
  const sorted = [...durations].sort((a, b) => a - b)
  const ranges: string[] = []
  for (let index = 0; index < sorted.length; index++) {
    const first = sorted[index]
    while (sorted[index + 1] === sorted[index] + 1) index++
    const last = sorted[index]
    ranges.push(first === last ? `${first}s` : `${first}–${last}s`)
  }
  return ranges.join(' / ')
}

/** 只读取公开契约字段；分组下的每条能力声明都是一组独立约束。 */
export function modelContractSection(
  variants: ModelVariant[],
  base?: ModelCapabilities
): DocsSection | undefined {
  if (!variants.length && !base) return undefined
  const t = i18next.getFixedT(i18next.resolvedLanguage || i18next.language)
  const describe = (
    caps: ModelCapabilities,
    variant?: ModelVariant
  ): string => {
    const fields: string[] = []
    if (variant?.duration_source) {
      fields.push(`duration_source: ${variant.duration_source}`)
    }
    if (variant?.ratio_locked) fields.push('ratio_locked: true')
    for (const key of [
      'efforts',
      'default_effort',
      'modes',
      'aspect_ratios',
      'resolutions',
      'custom_pixels',
      'durations',
      'min_images',
      'min_audios',
      'max_images',
      'max_videos',
      'max_audios',
      'max_references',
      'max_video_audio_references',
      'native_audio',
      'audio_required',
      'camera_fixed',
      'watermark',
      'prompt_extend',
      'smart_duration',
    ] as const) {
      if (key === 'durations' && variant?.duration_source) continue
      if (key === 'aspect_ratios' && variant?.ratio_locked) continue
      const value = caps[key]
      if (value === undefined) continue
      let text = Array.isArray(value) ? value.join(' / ') : String(value)
      if (key === 'durations' && caps.durations) {
        text = durationRanges(caps.durations)
      }
      fields.push(`${key}: ${text || '[]'}`)
    }
    return fields.join(' · ')
  }
  const counts = new Map<string, number>()
  for (const item of variants) {
    const key = JSON.stringify([item.group, item.protocol])
    counts.set(key, (counts.get(key) ?? 0) + 1)
  }
  const rows = variants.map((item, index) => {
    const shared =
      (counts.get(JSON.stringify([item.group, item.protocol])) ?? 0) > 1
    const detail = [
      shared && `${t('Route')} ${index + 1} (${t('Partially available')})`,
      item.summary,
      describe(item.capabilities, item),
    ]
      .filter(Boolean)
      .join(' · ')
    return [
      item.group,
      [item.protocol, ...variantEndpoints(item), item.video_profile]
        .filter(Boolean)
        .join(' · '),
      detail || t('Not configured'),
    ]
  })
  if (!rows.length && base) rows.push([t('Base'), '—', describe(base)])
  return {
    id: 'model-contract',
    title: `${t('API routes')} · ${t('Capabilities')}`,
    paragraphs: [],
    table: {
      headers: [t('Group'), t('API Protocol'), t('Capabilities')],
      rows: rows.map((row) =>
        row.map((cell) => cell.replaceAll(/[\r\n|]/g, ' '))
      ),
    },
  }
}
