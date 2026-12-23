import type { TFunction } from 'i18next'

import {
  buildImageRequestPayload,
  createDefaultImageParams,
  resolveImageModelProfile,
} from '@/features/playground/lib/image-model-params'

/** Keep the displayed quantity limit in sync with what Playground sends. */
export function buildImageQuantityGuide(
  model: string,
  t: TFunction,
  edit = false
) {
  const profile = resolveImageModelProfile(model)
  const rows: [string, string, string][] = []
  switch (profile.protocol) {
    case 'gpt-image':
    case 'xai-image':
      rows.push([
        'n',
        `1–${profile.maxImageCount}`,
        t(
          'n=4 submits one request. Fixed prices apply to each final image; token prices do not multiply by n.'
        ),
      ])
      if (profile.outputFormats.includes('svg')) {
        rows.push(['SVG', 'n=1', t('One image per request')])
      }
      break
    case 'midjourney': {
      let quantity = t('One image per request')
      if (profile.family === 'midjourney-v9') {
        quantity = t(
          'Four candidates are billed as one task. Fast V9 does not support follow-ups.'
        )
      } else if (profile.family === 'midjourney-v8.2') {
        quantity = t(
          'Four candidates are billed as one task. Upscaling is a separate task.'
        )
      }
      rows.push(['n', '1', quantity])
      break
    }
    case 'seedream':
      rows.push(['n', '1', t('Layers of one composition are billed together.')])
      if (profile.supportsSequentialGeneration) {
        rows.push([
          'sequential_image_generation_options.max_images',
          '1–15',
          t(
            'Set sequential_image_generation to auto. References and outputs share 15 slots. Only final images are charged.'
          ),
        ])
      } else {
        rows.push([
          'sequential_image_generation',
          'disabled',
          t('One image per request'),
        ])
      }
      break
    case 'flux':
    case 'moss-image':
      rows.push(['n', '1', t('One image per request')])
      break
    default:
      return null
  }
  const payload = buildImageRequestPayload({
    model,
    prompt: `${t('Lake View')}, ${t('Sunset Glow')}`,
    references: edit ? ['https://example.com/input.png'] : [],
    profile,
    params: createDefaultImageParams(profile, undefined, 'sync'),
  })
  return { payload, rows }
}

/** The catalog and API docs use the same public fields as Playground. */
export function buildFlux3Guide(model: string, t: TFunction) {
  const profile = resolveImageModelProfile(model)
  const params = createDefaultImageParams(profile)
  const payload = buildImageRequestPayload({
    model,
    prompt: `${t('Lake View')}, ${t('Sunset Glow')}`,
    references: [],
    profile,
    params,
  })
  const rows: [string, string, string][] = [
    ['model', model, `${t('Required')} · ${t('Text to Image')}`],
    [
      'prompt',
      `1–${profile.maxPromptLength} ${t('characters')}`,
      t('Required'),
    ],
    [
      'resolution',
      profile.resolutionTiers.join(' / '),
      `${t('Default')}: ${params.sizeTier}`,
    ],
    [
      'aspect_ratio / aspectRatio / ratio',
      profile.sizeSpec.aspectRatios.join(' / '),
      `${t('Default')}: ${params.aspectRatio}`,
    ],
    ['n', '1', t('Optional')],
    ['size / quality / image / images', t('Not supported'), '—'],
  ]
  return { payload, rows }
}
