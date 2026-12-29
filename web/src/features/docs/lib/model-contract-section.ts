import i18next from 'i18next'

import {
  variantEndpoints,
  variantSpecKey,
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
  base?: ModelCapabilities,
  specVersion?: number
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
      'max_prompt_length',
      'max_outputs',
      'max_layers',
      'mask',
      'sequential_generation',
      'min_pixels',
      'max_pixels',
      'reference_image_price',
      'free_reference_images',
      'qualities',
      'output_formats',
      'backgrounds',
      'complexities',
      'default_resolution',
      'default_aspect_ratio',
      'default_duration',
      'default_audio',
      'default_quality',
      'default_output_format',
      'default_background',
      'default_complexity',
      'reference_route',
      'reference_input',
      'max_reference_bytes',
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
      'voice_instructions',
      'audio_required',
      'camera_fixed',
      'watermark',
      'prompt_extend',
      'smart_duration',
    ] as const) {
      if (
        (key === 'durations' || key === 'default_duration') &&
        variant?.duration_source
      ) {
        continue
      }
      if (
        (key === 'aspect_ratios' || key === 'default_aspect_ratio') &&
        variant?.ratio_locked
      ) {
        continue
      }
      const value = caps[key]
      if (value === undefined) continue
      let text = Array.isArray(value) ? value.join(' / ') : String(value)
      if (key === 'reference_input' && value === 'inline-image') {
        text += ' (PNG / JPEG / WebP · Data URL)'
      }
      if (key === 'max_reference_bytes') text += ' (Σ Data URL)'
      if (key === 'durations' && caps.durations) {
        text = durationRanges(caps.durations)
      }
      fields.push(`${key}: ${text || '[]'}`)
    }
    return fields.join(' · ')
  }
  const offers = new Map<string, { item: ModelVariant; groups: Set<string> }>()
  for (const item of variants) {
    const key = variantSpecKey(item)
    const offer = offers.get(key) ?? { item, groups: new Set<string>() }
    offer.groups.add(item.group)
    offers.set(key, offer)
  }
  const rows = [...offers.values()].map(({ item, groups }, index) => {
    // 旧版同协议的不同推理档位可能只在部分线路可用；新版多行表示合法条件组合。
    const shared =
      specVersion !== 2 &&
      item.category === 'text' &&
      variants.some(
        (other) =>
          other.group === item.group &&
          other.protocol === item.protocol &&
          variantSpecKey(other) !== variantSpecKey(item)
      )
    const detail = [
      shared && `${t('Route')} ${index + 1} (${t('Partially available')})`,
      item.summary,
      describe(item.capabilities, item),
    ]
      .filter(Boolean)
      .join(' · ')
    return [
      [...groups].join(' / '),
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
