import { MAX_INDEPENDENT_IMAGES } from '../constants'
import {
  buildImageRequestPayload,
  getGeminiImageEndpointPath,
  imageBatchTier,
  resolveImageEditParams,
  type ImageModelProfile,
  type ImageStudioParams,
} from './image-model-params'
import { resolveImageRoute } from './image-routing'

export function isFixedImageGrid(profile: ImageModelProfile): boolean {
  return (
    profile.family === 'midjourney-v8.2' || profile.family === 'midjourney-v9'
  )
}

/** 分隔符前仅放公共信息；空段不能静默丢弃，否则序号和预计费用都会错位。 */
export function splitImagePrompts(prompt: string): string[] | undefined {
  const [shared, ...parts] = prompt.split(
    /^[ \t]*---[ \t]*$/m,
    MAX_INDEPENDENT_IMAGES + 2
  )
  if (!parts.length) return
  const prefix = shared.trim()
  return parts.map((part) => {
    const text = part.trim()
    return prefix && text ? `${prefix}\n${text}` : text
  })
}

/** 只在创作表单解释张数。原生多图必须能编码目标数量，且不能覆盖已锁定的尺寸。 */
export function planImageRequests(input: {
  model: string
  prompt: string
  allowMultipleRequests: boolean
  prompts?: string[]
  profile: ImageModelProfile
  params: ImageStudioParams
  references: string[]
  sourceSize?: string
  useGeminiNative: boolean
}) {
  const { profile, params, useGeminiNative, sourceSize, references } = input
  const canSplit =
    !(profile.supportsLayerDecomposition && params.layerDecomposition) &&
    !(
      profile.supportsSequentialGeneration &&
      params.sequentialGeneration === 'auto'
    ) &&
    !(useGeminiNative && params.geminiImageTask !== 'generate') &&
    !isFixedImageGrid(profile)
  // 旧预设与 JSON 里的 n 仅描述一笔请求，分隔线不能扩大用户选定的张数。
  const count = canSplit ? Math.max(1, params.imageCount) : 1
  const prompts =
    count > 1 && input.allowMultipleRequests ? input.prompts : undefined
  const overLimit = count > MAX_INDEPENDENT_IMAGES
  const invalidPrompts =
    !!prompts && (prompts.length !== count || prompts.some((text) => !text))
  const single = params.imageCount === 1 ? params : { ...params, imageCount: 1 }
  const locked = sourceSize
    ? resolveImageEditParams(profile, single, sourceSize)
    : single
  const batch = { ...locked, imageCount: count }
  const tier = imageBatchTier(profile.sizeSpec, batch)
  const tryNative =
    !prompts &&
    !profile.independentImageRequests &&
    count > 1 &&
    count <= profile.maxImageCount &&
    tier !== '' &&
    !(tier && sourceSize)
  const build = (prompt: string, options: ImageStudioParams) => {
    const route = resolveImageRoute({
      prompt,
      referenceCount: references.length,
      layerDecomposition:
        profile.supportsLayerDecomposition && options.layerDecomposition,
      alwaysUseEditsWithReferences:
        profile.referenceRoutingMode === 'always-edits',
      alwaysUseGenerationsWithReferences:
        profile.referenceRoutingMode === 'always-generations',
    })
    return {
      route,
      endpoint: useGeminiNative
        ? getGeminiImageEndpointPath(input.model)
        : route.endpoint,
      payload: buildImageRequestPayload({
        model: input.model,
        prompt,
        references,
        profile,
        params: options,
        useGeminiNative,
      }),
    }
  }
  const native = tryNative ? build(input.prompt, batch) : undefined
  const useNative = native && native.payload.n === count
  const needsSelection = !useNative && count > 1 && !input.allowMultipleRequests
  const first = useNative ? native : build(prompts?.[0] ?? input.prompt, locked)
  // 同词任务共享只读快照；不要为每一张重新转换大体积的内联参考图。
  const requests = [first]
  if (!useNative && !overLimit && !invalidPrompts && !needsSelection) {
    for (let i = 1; i < count; i++) {
      requests.push(prompts ? build(prompts[i], locked) : first)
    }
  }
  return {
    canSplit,
    count,
    invalidPrompts,
    needsSelection,
    overLimit: !useNative && overLimit,
    params: useNative ? batch : locked,
    requests,
  }
}

export interface ImageDeliveryShortfall {
  requested: number
  delivered: number
}

/** 只核对单笔请求。已完成任务优先使用网关去重后的回执，不能读轮询期间改动的表单。 */
export function imageDeliveryShortfall(
  response: unknown,
  delivered: number,
  submitted?: unknown
): ImageDeliveryShortfall | undefined {
  if (!Number.isSafeInteger(delivered) || delivered < 1) return
  const receipt =
    response && typeof response === 'object' && 'image_delivery' in response
      ? response.image_delivery
      : undefined
  if (
    receipt &&
    typeof receipt === 'object' &&
    'status' in receipt &&
    receipt.status === 'partial' &&
    'requested' in receipt &&
    typeof receipt.requested === 'number' &&
    Number.isSafeInteger(receipt.requested) &&
    (submitted === undefined || submitted === receipt.requested) &&
    'delivered' in receipt &&
    typeof receipt.delivered === 'number' &&
    Number.isSafeInteger(receipt.delivered) &&
    receipt.delivered > 0 &&
    receipt.delivered <= delivered &&
    receipt.delivered < receipt.requested
  ) {
    return { requested: receipt.requested, delivered: receipt.delivered }
  }
  if (
    typeof submitted === 'number' &&
    Number.isSafeInteger(submitted) &&
    submitted > delivered
  ) {
    return { requested: submitted, delivered }
  }
}

/** 按官网确认的并发安排独立请求；没有本地固定上限，最终准入由网关决定。 */
export async function runImageRequests<T>(
  requests: readonly T[],
  signal: AbortSignal,
  send: (request: T, index: number) => Promise<void>,
  onError: (error: unknown, index: number) => void,
  concurrency?: number | null
): Promise<void> {
  const queue = requests.entries()
  const worker = async () => {
    for (const [index, request] of queue) {
      if (signal.aborted) break
      try {
        await send(request, index)
      } catch (error) {
        if (!signal.aborted) onError(error, index)
      }
    }
  }
  await Promise.all(
    Array.from(
      { length: Math.min(requests.length, concurrency ?? requests.length) },
      worker
    )
  )
}
