import type { TFunction } from 'i18next'

import {
  buildImageRequestPayload,
  createDefaultImageParams,
  resolveImageModelProfile,
} from '@/features/playground/lib/image-model-params'
import { formatQuotedAmount } from '@/lib/currency'
import {
  supportsImageTask,
  type ModelContract,
  type ModelVariant,
} from '@/lib/model-contract'

import { compileBillingExpression } from './billing-expression/parser'
import { evaluateBillingExpression } from './billing-expression/runtime'
import { TIME_FUNCTIONS } from './billing-expression/types'

/** 文档和定价示例必须使用该端点可接收的素材；内联示例为完整的 1×1 PNG。 */
export function imageExampleReferences(
  variant?: ModelVariant,
  edit = false
): string[] {
  const caps = variant?.capabilities
  const inline = caps?.reference_input === 'inline-image'
  const needsImage =
    edit ||
    (variant && !supportsImageTask(variant, 'generate')) ||
    (inline &&
      variant &&
      caps.reference_route !== 'always-edits' &&
      supportsImageTask(variant, 'edit'))
  if (!needsImage) return []
  const count = Math.max(caps?.min_images ?? 0, 1)
  return Array.from({ length: count }, (_, index) =>
    inline
      ? 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
      : `https://example.com/input${index || ''}.png`
  )
}

/** Describe the API quantity contract without changing the Playground defaults. */
export function buildImageQuantityGuide(
  model: string,
  t: TFunction,
  edit = false,
  groups: readonly string[] = [],
  variant?: ModelVariant,
  specVersion?: ModelContract['spec_version'],
  billingExpression?: string
) {
  const profile = resolveImageModelProfile(
    model,
    groups.length === 1 ? groups[0] : undefined,
    variant,
    specVersion
  )
  if (profile.family === 'flux-3-image') {
    return buildFlux3Guide(model, t, variant, profile)
  }
  const rows: [string, string, string][] = []
  switch (profile.protocol) {
    case 'gpt-image':
    case 'xai-image':
      rows.push([
        'n',
        `1–${profile.maxImageCount}`,
        profile.maxImageCount >= 4
          ? t(
              'n=4 submits one request. Fixed prices apply to each final image; token prices do not multiply by n.'
            )
          : t('Image count'),
      ])
      if (profile.outputFormats.includes('svg')) {
        rows.push(['SVG', 'n=1', t('One image per request')])
      }
      break
    case 'midjourney': {
      if (profile.midjourneySyncGrid) {
        rows.push(
          [
            model,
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
            `${t('Default')}: ${profile.defaultAspectRatio}`,
          ],
          ['image', `≤ ${profile.maxReferences}`, 'HTTPS / data:image']
        )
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
        rows.push(
          [
            'prompt',
            `1–${profile.maxPromptLength} ${t('characters')}`,
            t('Required'),
          ],
          [
            'aspect_ratio',
            profile.sizeSpec.aspectRatios.join(' / '),
            `${t('Default')}: ${profile.defaultAspectRatio}`,
          ],
          ['images', `≤ ${profile.maxReferences}`, t('Reference images')]
        )
        quantity = t(
          'Four candidates are billed as one task. Upscaling is a separate task.'
        )
      }
      rows.push(['n', '1', quantity])
      break
    }
    case 'seedream':
      if (variant && profile.seedreamTransfer) {
        const caps = variant.capabilities
        rows.push([
          'n',
          `1–${profile.maxImageCount}`,
          t(
            'Independent images, not a sequence. Only delivered images are billed.'
          ),
        ])
        rows.push([
          'size',
          [
            ...profile.resolutionTiers,
            ...(profile.sizeSpec.supportsCustomPixels ? ['WIDTHxHEIGHT'] : []),
          ].join(' / '),
          `${t('Default')}: ${profile.defaultSizeTier} · ${t('Omit resolution and aspect_ratio.')}`,
        ])
        if (profile.maxReferences > 0) {
          rows.push([
            'image / images',
            `≤ ${profile.maxReferences}`,
            'HTTPS / data:image · string / string[]',
          ])
        }
        if (profile.supportsLayerDecomposition) {
          rows.push(
            [
              'layer_decomposition',
              'true · n=1',
              `image × 1 · prompt: ${t('Optional')}`,
            ],
            [
              'layer_decomposition_options.max_images',
              `2–${profile.maxLayers}`,
              t(
                'Layers are estimated at the selected limit and billed by the number delivered.'
              ),
            ]
          )
        }
        const unsupported = ['stream', 'text_recognition']
        if (caps.mask === false) unsupported.push('mask')
        if (caps.sequential_generation === false) {
          unsupported.push('sequential_image_generation')
        }
        rows.push([unsupported.join(' / '), t('Not supported'), '—'])
        const compiled =
          billingExpression && compileBillingExpression(billingExpression)
        if (
          compiled &&
          compiled.status === 'ready' &&
          !compiled.functions.has('header') &&
          !TIME_FUNCTIONS.some((name) => compiled.functions.has(name))
        ) {
          // 文档展示倍率前的单价，使用选中组的实际表达式，不能另建价格表。
          for (const size of profile.resolutionTiers) {
            const quote = evaluateBillingExpression(compiled, {
              imageCount: 1,
              request: { body: { size, n: 1 } },
            })
            if (
              quote.status === 'success' &&
              quote.fixedQuantity === 'image_count'
            ) {
              rows.push([
                size,
                `${formatQuotedAmount(quote.cost / 1_000_000, 'USD', { digitsSmall: 8 })} / ${t('image')}`,
                t('Unit prices are shown before the group multiplier.'),
              ])
            }
          }
        }
        if (caps.reference_image_price !== undefined) {
          rows.push([
            'reference_image_price',
            `${formatQuotedAmount(caps.reference_image_price, 'USD', { digitsSmall: 8 })} / ${t('image')}`,
            t(
              'Included references per request: {{included}}. Extra references are charged once, not per output.',
              { included: caps.free_reference_images ?? 0 }
            ),
          ])
        }
        break
      }
      if (!profile.maxReferences && profile.maxImageCount === 1) {
        rows.push(['n', '1', t('One image per request')])
        break
      }
      rows.push(['n', '1', t('Layers of one composition are billed together.')])
      // The public OpenAI image route meters this exact alias by final output.
      // Do not advertise sequences for all providers sharing the Pro profile.
      if (
        profile.supportsSequentialGeneration ||
        (specVersion !== 2 &&
          !variant?.capabilities.image_profile &&
          model === 'seedream-5.0-pro')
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
      } else {
        rows.push(['n', `1–${profile.maxImageCount}`, t('Image count')])
      }
  }
  const native = variant?.protocol === 'google-images'
  if (profile.referenceInput === 'inline-image') {
    rows.push([
      'reference_input',
      'PNG / JPEG / WebP · Data URL',
      `${t('Reference images')} ≤ ${profile.maxReferences}`,
    ])
  }
  if (profile.maxReferenceBytes) {
    rows.push([
      'max_reference_bytes',
      String(profile.maxReferenceBytes),
      'Σ Data URL',
    ])
  }
  const payload = buildImageRequestPayload({
    model,
    prompt: `${t('Lake View')}, ${t('Sunset Glow')}`,
    references: imageExampleReferences(variant, edit),
    profile,
    params: createDefaultImageParams(profile, undefined, 'sync', {
      useGeminiNative: native,
    }),
    useGeminiNative: native,
  })
  return { payload, rows, flux3: false }
}

/** The catalog and API docs use the same public fields as Playground. */
export function buildFlux3Guide(
  model: string,
  t: TFunction,
  variant?: ModelVariant,
  profile = resolveImageModelProfile(model, variant?.group, variant)
) {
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
  return { payload, rows, flux3: true }
}
