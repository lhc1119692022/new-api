import type { ImageModelProfile } from './image-model-params'

export type ImageRouteIntent =
  | 'text-to-image'
  | 'reference-generation'
  | 'image-edit'
  | 'layer-decomposition'

export type ImageRouteEndpoint = '/v1/images/generations' | '/v1/images/edits'

export interface ImageRouteResolution {
  intent: ImageRouteIntent
  endpoint: ImageRouteEndpoint
  task: 'generate' | 'edit'
  matchedKeywords: string[]
  isFallback: boolean
}

export const IMAGE_EDIT_KEYWORDS = [
  '局部重绘',
  '高清修复',
  '背景换成',
  '背景改为',
  '去除背景',
  '移除背景',
  '换背景',
  '去背景',
  '换衣服',
  '改颜色',
  '去水印',
  '清晰化',
  '编辑',
  '修改',
  '改动',
  '更改',
  '调整',
  '改成',
  '改为',
  '变成',
  '换成',
  '替换',
  '更换',
  '去掉',
  '去除',
  '移除',
  '删除',
  '消除',
  '擦除',
  '抹掉',
  '抠图',
  '抠出',
  '换装',
  '戴上',
  '加上',
  '补全',
  '扩图',
  '重绘',
  '修复',
  '修图',
  '精修',
  '调色',
  '变色',
  '上色',
  'p图',
  'remove background',
  'change background',
  'replace background',
  'change color',
  'put on',
  'take off',
  'inpaint',
  'outpaint',
  'retouch',
  'recolor',
  'repaint',
  'upscale',
  'restore',
  'replace',
  'remove',
  'modify',
  'delete',
  'erase',
  'adjust',
  'alter',
  'swap',
  'edit',
  'fix',
] as const

export const IMAGE_REFERENCE_GENERATION_KEYWORDS = [
  '风格参考',
  '同款风格',
  '类似风格',
  '相同风格',
  '保持风格',
  '风格迁移',
  '构图参考',
  '姿势参考',
  '姿态参考',
  '动作参考',
  '角色一致',
  '人物一致',
  '保持一致',
  '同一角色',
  '同一个人',
  '根据参考',
  '基于参考',
  '参考这张',
  '参考原图',
  '参考生成',
  '融合生成',
  '多图融合',
  '换场景生成',
  '参考图',
  '一致性',
  '三视图',
  '多角度',
  '同系列',
  '新场景',
  '照这张',
  '参考',
  '画风',
  '转绘',
  '延续',
  '衍生',
  '模仿',
  'character consistency',
  'composition reference',
  'in the style of',
  'character sheet',
  'same character',
  'consistent with',
  'like this image',
  'pose reference',
  'style transfer',
  'keep identity',
  'generate from',
  'inspired by',
  'similar to',
  'turnaround',
  'style of',
  'based on',
  'reference',
  'variation',
  'combine',
  'blend',
] as const

const ASCII_KEYWORD_PATTERN = /^[a-z0-9\s-]+$/

function escapeRegex(value: string): string {
  return value.replaceAll(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function collectKeywordMatches(
  normalizedPrompt: string,
  keywords: readonly string[]
): string[] {
  const matches: string[] = []
  for (const keyword of keywords) {
    const normalizedKeyword = keyword.toLowerCase()
    const isMatched = ASCII_KEYWORD_PATTERN.test(normalizedKeyword)
      ? new RegExp(
          `\\b${escapeRegex(normalizedKeyword).replaceAll(/\s+/g, '\\s+')}\\b`,
          'i'
        ).test(normalizedPrompt)
      : normalizedPrompt.includes(normalizedKeyword)

    if (!isMatched) continue
    const alreadyCovered = matches.some((existing) =>
      existing.includes(normalizedKeyword)
    )
    if (!alreadyCovered) {
      matches.push(normalizedKeyword)
    }
  }
  return matches
}

export function resolveImageRoute(options: {
  prompt: string
  referenceCount: number
  layerDecomposition?: boolean
  alwaysUseEditsWithReferences?: boolean
  alwaysUseGenerationsWithReferences?: boolean
}): ImageRouteResolution {
  if (options.layerDecomposition) {
    return {
      intent: 'layer-decomposition',
      endpoint: '/v1/images/generations',
      task: 'generate',
      matchedKeywords: [],
      isFallback: false,
    }
  }

  if (options.referenceCount <= 0) {
    return {
      intent: 'text-to-image',
      endpoint: '/v1/images/generations',
      task: 'generate',
      matchedKeywords: [],
      isFallback: false,
    }
  }

  if (options.alwaysUseGenerationsWithReferences) {
    return {
      intent: 'reference-generation',
      endpoint: '/v1/images/generations',
      task: 'generate',
      matchedKeywords: [],
      isFallback: false,
    }
  }

  if (options.alwaysUseEditsWithReferences) {
    return {
      intent: 'image-edit',
      endpoint: '/v1/images/edits',
      task: 'edit',
      matchedKeywords: [],
      isFallback: false,
    }
  }

  const normalizedPrompt = options.prompt.trim().toLowerCase()
  const editMatches = normalizedPrompt
    ? collectKeywordMatches(normalizedPrompt, IMAGE_EDIT_KEYWORDS)
    : []
  const referenceMatches = normalizedPrompt
    ? collectKeywordMatches(
        normalizedPrompt,
        IMAGE_REFERENCE_GENERATION_KEYWORDS
      )
    : []

  if (
    referenceMatches.length > 0 &&
    referenceMatches.length > editMatches.length
  ) {
    return {
      intent: 'reference-generation',
      endpoint: '/v1/images/generations',
      task: 'generate',
      matchedKeywords: referenceMatches,
      isFallback: false,
    }
  }

  if (editMatches.length > 0) {
    return {
      intent: 'image-edit',
      endpoint: '/v1/images/edits',
      task: 'edit',
      matchedKeywords: editMatches,
      isFallback: false,
    }
  }

  return {
    intent: 'image-edit',
    endpoint: '/v1/images/edits',
    task: 'edit',
    matchedKeywords: [],
    isFallback: true,
  }
}

/** 网关合并 image 和 images 计数；保留原始项供契约校验，不能先过滤无效值。 */
export function imageReferenceValues(
  payload: Record<string, unknown>
): unknown[] | undefined {
  const values = [payload.image, payload.images, payload.input_images].filter(
    (value) => value !== undefined
  )
  return values.length ? values.flat() : undefined
}

export type ImageReferenceLimits = Pick<
  ImageModelProfile,
  'maxReferences' | 'referenceInput' | 'maxReferenceBytes'
>

export const INLINE_IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp']

/** 长度上限按完整 Data URL（含前缀）计算，不能使用解码后的文件大小。 */
export function imageReferenceError(
  limits: ImageReferenceLimits,
  values: readonly unknown[]
): string | undefined {
  if (values.length > limits.maxReferences) return 'max_images'
  let bytes = 0
  for (const value of values) {
    if (limits.referenceInput === 'inline-image') {
      if (
        typeof value !== 'string' ||
        !/^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(
          value
        )
      ) {
        return 'reference_input'
      }
      bytes += value.length
    } else if (limits.maxReferenceBytes) {
      const raw = typeof value === 'string' ? value : JSON.stringify(value)
      bytes += new TextEncoder().encode(raw).length
    }
    if (limits.maxReferenceBytes && bytes > limits.maxReferenceBytes) {
      return 'max_reference_bytes'
    }
  }
  return undefined
}

export function extractImageReferenceCountFromPayload(
  payload: Record<string, unknown>
): number {
  const refs = imageReferenceValues(payload)
  if (refs) {
    return refs.filter((item) => {
      if (typeof item === 'string') {
        return item.trim().length > 0
      }
      if (item && typeof item === 'object' && !Array.isArray(item)) {
        const entry = item as Record<string, unknown>
        return (
          (typeof entry.image_url === 'string' &&
            entry.image_url.trim().length > 0) ||
          (typeof entry.file_id === 'string' &&
            entry.file_id.trim().length > 0) ||
          (typeof entry.url === 'string' && entry.url.trim().length > 0)
        )
      }
      return false
    }).length
  }
  const contentsField = payload.contents
  if (Array.isArray(contentsField)) {
    let count = 0
    for (const content of contentsField) {
      if (!content || typeof content !== 'object' || Array.isArray(content)) {
        continue
      }
      const parts = (content as Record<string, unknown>).parts
      if (!Array.isArray(parts)) continue
      for (const part of parts) {
        if (!part || typeof part !== 'object' || Array.isArray(part)) continue
        const entry = part as Record<string, unknown>
        const inlineData = (entry.inlineData ?? entry.inline_data) as
          | Record<string, unknown>
          | undefined
        if (
          inlineData &&
          typeof inlineData === 'object' &&
          typeof inlineData.data === 'string' &&
          inlineData.data.trim().length > 0
        ) {
          count += 1
          continue
        }
        const fileData = (entry.fileData ?? entry.file_data) as
          | Record<string, unknown>
          | undefined
        if (
          fileData &&
          typeof fileData === 'object' &&
          typeof (fileData.fileUri ?? fileData.file_uri) === 'string' &&
          String(fileData.fileUri ?? fileData.file_uri).trim().length > 0
        ) {
          count += 1
        }
      }
    }
    return count
  }
  return 0
}
