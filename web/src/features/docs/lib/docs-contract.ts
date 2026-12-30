import { z } from 'zod'

import { CHAT_REASONING_EFFORTS } from '@/features/playground/types'
import { MODEL_PROTOCOLS } from '@/lib/model-contract'

const singleLine = z
  .string()
  .trim()
  .min(1)
  .refine((value) => !/\p{Cc}/u.test(value))
const value = singleLine.refine((text) => [...text].length <= 40)
const selector = singleLine.refine((text) => [...text].length <= 64)
const count = z.int().min(0).max(150)
const unique = (items: unknown[]) => new Set(items).size === items.length
const capabilities = z
  .strictObject({
    efforts: z
      .array(z.enum(CHAT_REASONING_EFFORTS))
      .min(1)
      .refine(unique)
      .optional(),
    default_effort: z.enum(CHAT_REASONING_EFFORTS).optional(),
    aspect_ratios: z.array(value).min(1).max(100).refine(unique).optional(),
    resolutions: z.array(value).min(1).max(100).refine(unique).optional(),
    custom_pixels: z.boolean().optional(),
    durations: z
      .array(z.int().min(1).max(300))
      .min(1)
      .max(300)
      .refine(unique)
      .optional(),
    modes: z
      .array(z.enum(['text', 'image', 'frames', 'reference']))
      .min(1)
      .refine(unique)
      .optional(),
    min_images: count.optional(),
    min_audios: count.optional(),
    max_images: count.optional(),
    max_videos: count.optional(),
    max_audios: count.optional(),
    max_references: count.optional(),
    max_video_audio_references: count.optional(),
    native_audio: z.boolean().optional(),
    audio_required: z.boolean().optional(),
    camera_fixed: z.boolean().optional(),
    watermark: z.boolean().optional(),
    omit_default_watermark: z.boolean().optional(),
    prompt_extend: z.boolean().optional(),
    smart_duration: z.boolean().optional(),
  })
  .refine(
    (item) =>
      !item.default_effort || item.efforts?.includes(item.default_effort),
    { path: ['default_effort'] }
  )
  .refine(
    (item) =>
      item.max_images === undefined ||
      (item.min_images ?? 0) <= item.max_images,
    { path: ['min_images'] }
  )
  .refine(
    (item) =>
      item.max_audios === undefined ||
      (item.min_audios ?? 0) <= item.max_audios,
    { path: ['min_audios'] }
  )
  .refine(
    (item) =>
      item.max_references === undefined ||
      (item.min_images ?? 0) + (item.min_audios ?? 0) <= item.max_references,
    { path: ['max_references'] }
  )
  .refine(
    (item) =>
      (item.min_audios ?? 0) <= (item.max_video_audio_references ?? Infinity),
    { path: ['max_video_audio_references'] }
  )
  .refine((item) => !item.audio_required || item.native_audio !== false, {
    path: ['audio_required'],
  })

const variant = z.strictObject({
  group: selector.refine((group) => group !== 'auto').optional(),
  protocol: z.enum(MODEL_PROTOCOLS).optional(),
  channel_id: z.int().positive().optional(),
  video_profile: selector.optional(),
  summary: z
    .string()
    .trim()
    .refine((text) => [...text].length <= 600)
    .optional(),
  capabilities: capabilities.optional(),
})

export const docsContractSchema = z
  .strictObject({
    capabilities: capabilities.optional(),
    variants: z.array(variant).max(120).optional(),
  })
  .superRefine(({ variants }, ctx) => {
    const seen = new Set<string>()
    for (const [index, item] of (variants ?? []).entries()) {
      const selector = [
        item.group,
        item.protocol,
        item.channel_id,
        item.video_profile,
      ]
      const key = JSON.stringify(selector)
      if (!selector.some(Boolean) || seen.has(key)) {
        ctx.addIssue({
          code: 'custom',
          path: ['variants', index],
          message: seen.has(key) ? 'Duplicate' : 'Required',
        })
      }
      seen.add(key)
    }
  })

export type DocsContract = z.infer<typeof docsContractSchema>

// Check only on save: older raw declarations must stay editable. Apply all
// matching rules in gateway order before testing a cross-selector intersection.
function consistentOverrides({ capabilities: base, variants }: DocsContract) {
  if (!variants?.length) return true
  const selectors = [
    'group',
    'protocol',
    'video_profile',
    'channel_id',
  ] as const
  const weight = (rule: (typeof variants)[number]) =>
    selectors.reduce((sum, key, i) => sum + (rule[key] ? 1 << i : 0), 0)
  const ordered = [...variants].sort((a, b) => weight(a) - weight(b))
  function valid(rules: typeof ordered, depth: number): boolean {
    if (depth === selectors.length || rules.length < 2) {
      const limits = { ...base }
      for (const rule of rules) Object.assign(limits, rule.capabilities)
      const min = limits.min_audios ?? 0
      const images = limits.min_images ?? 0
      return (
        images <= (limits.max_images ?? Infinity) &&
        min <= (limits.max_audios ?? Infinity) &&
        min <= (limits.max_video_audio_references ?? Infinity) &&
        min + images <= (limits.max_references ?? Infinity) &&
        !(limits.audio_required && limits.native_audio === false)
      )
    }
    const key = selectors[depth]
    const value = (rule: (typeof ordered)[number]) =>
      key === 'protocol' && rule.video_profile ? 'video-api' : rule[key]
    const choices = new Set([undefined, ...rules.map(value)])
    for (const choice of choices) {
      if (
        !valid(
          rules.filter((rule) => !value(rule) || value(rule) === choice),
          depth + 1
        )
      ) {
        return false
      }
    }
    return true
  }
  return valid(ordered, 0)
}

export function parseDocsContractDraft(raw: string): {
  value?: DocsContract
  error?: string
  path?: string
} {
  if (!raw.trim()) return { value: {} }
  let input: unknown
  try {
    input = JSON.parse(raw)
  } catch {
    return { error: 'Invalid JSON' }
  }
  const result = docsContractSchema.safeParse(input)
  if (result.success) {
    if (!consistentOverrides(result.data)) {
      return { error: 'Invalid parameters', path: 'variants' }
    }
    return { value: result.data }
  }
  const issue = result.error.issues[0]
  return {
    error: ['Duplicate', 'Required'].includes(issue.message)
      ? issue.message
      : 'Invalid parameters',
    path: issue.path.join('.'),
  }
}
