import type { TFunction } from 'i18next'

import {
  buildImageRequestPayload,
  createDefaultImageParams,
  DISCOUNT_IMAGE_GROUP,
  resolveImageModelProfile,
} from '@/features/playground/lib/image-model-params'
import { supportsImageTask, type ModelVariant } from '@/lib/model-contract'

/** Describe the API quantity contract without changing the Playground defaults. */
export function buildImageQuantityGuide(
  model: string,
  t: TFunction,
  edit = false,
  groups: readonly string[] = [],
  variant?: ModelVariant
) {
  const discountGrid =
    model === 'midjourney-v8.2' &&
    (variant
      ? variant.group === DISCOUNT_IMAGE_GROUP
      : groups.includes(DISCOUNT_IMAGE_GROUP))
  const profile = resolveImageModelProfile(
    model,
    discountGrid ? DISCOUNT_IMAGE_GROUP : undefined,
    variant
  )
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
      if (discountGrid) {
        rows.push(
          [
            DISCOUNT_IMAGE_GROUP,
            'n = 1',
            t('Four candidates are billed as one task. No U/V follow-ups.'),
          ],
          [
            'prompt',
            `1–${profile.maxPromptLength} ${t('characters')}`,
            t('Standard sync'),
          ],
          [
            'size',
            profile.sizeSpec.aspectRatios.join(' / '),
            `${t('Prompt')}: --ar 4:3`,
          ],
          ['image', '≤ 1', 'HTTPS / data:image']
        )
        if (!variant && groups.length > 1) {
          rows.push([
            '「生图」专线',
            'n = 1',
            t(
              'Four candidates are billed as one task. Upscaling is a separate task.'
            ),
          ])
        }
        break
      }
      if (profile.family === 'midjourney-niji-8') {
        rows.push(
          [
            'prompt',
            `1–${profile.maxPromptLength} ${t('characters')}`,
            t('Standard sync'),
          ],
          ['input_images', `≤ ${profile.maxReferences}`, 'HTTPS / data:image'],
          ['sref', `≤ ${profile.maxStyleReferences}`, 'HTTPS URL[]'],
          ['style', 'string', t('Optional')],
          ['cref / oref / --cref / --oref / U/V', t('Not supported'), '—']
        )
      }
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
      // The public OpenAI image route meters this exact alias by final output.
      // Do not advertise sequences for all providers sharing the Pro profile.
      if (
        profile.supportsSequentialGeneration ||
        model === 'seedream-5.0-pro'
      ) {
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
      if (!variant && profile.maxImageCount !== 1) return null
      if (profile.maxImageCount === 1) {
        rows.push(['n', '1', t('One image per request')])
      }
  }
  const native = variant?.protocol === 'google-images'
  const needsImage =
    edit || (variant && !supportsImageTask(variant, 'generate'))
  const count = needsImage
    ? Math.max(variant?.capabilities.min_images ?? 0, 1)
    : 0
  const payload = buildImageRequestPayload({
    model,
    prompt: `${t('Lake View')}, ${t('Sunset Glow')}`,
    references: Array.from(
      { length: count },
      (_, index) => `https://example.com/input${index || ''}.png`
    ),
    profile,
    params: createDefaultImageParams(profile, undefined, 'sync', {
      useGeminiNative: native,
    }),
    useGeminiNative: native,
  })
  if (!variant && discountGrid && groups.length > 1) {
    // Only the common text-to-image fields work on both V8.2 groups.
    delete payload.size
    delete payload.image
  }
  return { payload, rows }
}

/** The catalog and API docs use the same public fields as Playground. */
export function buildFlux3Guide(
  model: string,
  t: TFunction,
  variant?: ModelVariant
) {
  const profile = resolveImageModelProfile(model, variant?.group, variant)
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
