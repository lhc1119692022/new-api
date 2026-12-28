import { withGroupPricing } from '@/features/pricing/lib/group-pricing'
import type { PricingModel } from '@/features/pricing/types'
import type { ModelVariant } from '@/lib/model-contract'

import {
  matchesImagePixelRatio,
  resolveGeminiImageTier,
  resolveTierRatioFromPixelSize,
  validateImagePixelSize,
  type ImageModelProfile,
  type ImageStudioParams,
} from './image-model-params'
import { extractImageReferenceCountFromPayload } from './image-routing'
import { isPublicMediaLink } from './public-media-url'
import {
  extractVideoMediaFromPayload,
  omniEditParameterError,
  syncVideoParamsFromJson,
  videoMediaLimitError,
  type VideoMediaItem,
  type VideoModelProfile,
  type VideoStudioParams,
} from './video-model-params'

const kolorsFields = new Set([
  'model',
  'prompt',
  'n',
  'size',
  'aspect_ratio',
  'resolution',
  'image',
  'images',
  'output_format',
  'response_format',
  'stream',
  'async',
  'user',
])

/** 只解析当前参数组合的请求格式。不能将 A 线路的时长与 B 线路的素材额度相加。 */
export function mediaVariantModel(
  model: PricingModel | undefined,
  variant: ModelVariant | undefined
): PricingModel | undefined {
  if (!model?.model_contract || !variant) return model
  const variants = model.billing_plugin_variants?.filter(
    (item) =>
      !variant.video_profile || item.video_profile === variant.video_profile
  )
  return withGroupPricing(
    {
      ...model,
      model_contract: { ...model.model_contract, variants: [variant] },
      billing_plugin_variants: variants,
    },
    variant.group
  )
}

export function mediaContractError(input: {
  model?: PricingModel
  variant?: ModelVariant
  image: ImageStudioParams
  imageProfile: ImageModelProfile
  imageReferences: number
  video: VideoStudioParams
  videoProfile: VideoModelProfile
  videoMedia: VideoMediaItem[]
  edited?: Record<string, unknown>
}): string | undefined {
  const { variant, edited, video, image } = input
  if (input.imageProfile.publicHttpsReferencesOnly && edited) {
    if (Object.keys(edited).some((key) => !kolorsFields.has(key))) {
      return 'image'
    }
    if ('image' in edited && 'images' in edited) return 'image'
    if ('image' in edited || 'images' in edited) {
      const urls =
        typeof edited.image === 'string'
          ? [edited.image]
          : (edited.image ?? edited.images)
      if (
        !Array.isArray(urls) ||
        !urls.length ||
        !urls.every((url) => isPublicMediaLink(url, 'kolors'))
      ) {
        return 'image: HTTPS URL'
      }
      if (urls.length > input.imageProfile.maxReferences) return 'max_images'
    }
  }
  if (edited && input.videoProfile.family === 'gemini-omni-edit') {
    const error = omniEditParameterError(edited, input.videoProfile)
    if (error) return error
  }
  if (
    !variant &&
    input.videoProfile.protocol !== 'gemini-omni' &&
    input.videoProfile.family !== 'gemini-omni-edit' &&
    !input.videoProfile.requiresAudioWithImage &&
    !input.videoProfile.audioRequired
  ) {
    return undefined
  }
  if (edited?.model !== undefined && edited.model !== input.model?.model_name) {
    return 'model'
  }
  if (variant?.category === 'audio') return undefined
  const caps = variant?.capabilities ?? {}
  const isImage = variant?.category === 'image'
  const metadata = edited?.metadata as Record<string, unknown> | undefined
  const config = (edited?.generationConfig ?? edited?.generation_config) as
    | Record<string, unknown>
    | undefined
  const settings = (config?.imageConfig ?? config?.image_config) as
    | Record<string, unknown>
    | undefined
  const thinking = (config?.thinkingConfig ?? config?.thinking_config) as
    | Record<string, unknown>
    | undefined
  const effort =
    edited?.reasoning_effort ??
    edited?.thinking_level ??
    thinking?.thinkingLevel ??
    thinking?.thinking_level
  if (
    effort &&
    (isImage || caps.efforts) &&
    !caps.efforts?.includes(String(effort).toLowerCase())
  ) {
    return 'efforts'
  }
  const media =
    edited && !isImage
      ? extractVideoMediaFromPayload(
          edited,
          input.videoProfile,
          video.videoTask
        )
      : input.videoMedia
  const videos = isImage
    ? 0
    : media.filter((item) => item.role === 'reference_video').length
  const audios = isImage
    ? 0
    : media.filter((item) => item.role === 'reference_audio').length
  let images = media.length - videos - audios
  if (isImage) {
    images = edited
      ? extractImageReferenceCountFromPayload(edited)
      : input.imageReferences
    if (caps.min_images !== undefined && images < caps.min_images) {
      return 'min_images'
    }
  }
  if (caps.max_images !== undefined && images > caps.max_images) {
    return 'max_images'
  }
  if (caps.max_videos !== undefined && videos > caps.max_videos) {
    return 'max_videos'
  }
  if (caps.max_audios !== undefined && audios > caps.max_audios) {
    return 'max_audios'
  }
  if (
    caps.max_references !== undefined &&
    images + videos + audios > caps.max_references
  ) {
    return 'max_references'
  }

  let mode = 'text'
  if (isImage) {
    if (images) mode = caps.modes?.includes('image') ? 'image' : 'reference'
  } else {
    // 省略开关由线路选择合法默认；显式关闭不能被表单的自动校正掩盖。
    const audio = edited
      ? [
          edited.generate_audio,
          edited.generateAudio,
          edited.enable_audio,
          edited.audio,
          metadata?.generate_audio,
          metadata?.generateAudio,
          metadata?.audio,
        ]
      : [video.nativeAudio]
    const sound =
      typeof metadata?.sound === 'string'
        ? metadata.sound.trim().toLowerCase()
        : undefined
    if (
      (caps.audio_required ?? input.videoProfile.audioRequired) &&
      (audio.includes(false) || sound === 'off')
    ) {
      return 'audio_required'
    }
    if (
      caps.native_audio === false &&
      (audio.includes(true) || sound === 'on')
    ) {
      return 'native_audio'
    }
    const frame = media.some((item) => item.role === 'first_frame')
    const end = media.some((item) => item.role === 'last_frame')
    if (
      edited &&
      input.videoProfile.protocol === 'gemini-omni' &&
      end &&
      Number(edited.seconds ?? edited.duration) > 10
    ) {
      return 'duration'
    }
    const limitError = videoMediaLimitError(
      input.videoProfile,
      edited
        ? syncVideoParamsFromJson(edited, input.videoProfile, video)
        : video,
      media
    )
    if (limitError || !variant) return limitError
    if (end && !frame) return 'first_frame'
    if (end) mode = 'frames'
    else if (frame) mode = 'image'
    else if (
      media.length ||
      edited?.source_task_id ||
      (!edited && video.videoTask === 'ref2v')
    ) {
      mode = 'reference'
    }
    if (!edited && video.videoTask === 'i2v' && !frame) return undefined
    if (edited && !media.length && !edited.source_task_id) {
      const task =
        edited.task ??
        (metadata?.action === 'text_to_video' ? 't2v' : video.videoTask)
      if (task === 'i2v') return 'first_frame'
      if (task === 'ref2v') return 'reference'
    }
    if (edited?.task === 'i2v' && !frame) return 'first_frame'
    if (edited?.task === 't2v' && media.length) return 'mode'
    const seconds = edited
      ? (edited.duration ?? edited.seconds ?? edited.duration_seconds)
      : video.duration
    const smart = edited ? Number(seconds) === -1 : video.smartDuration
    if (smart && !input.videoProfile.supportsSmartDuration) {
      return 'smart_duration'
    }
    if (
      !smart &&
      seconds !== undefined &&
      caps.durations &&
      !caps.durations.includes(Number(seconds))
    ) {
      return 'duration'
    }
    const extend = edited
      ? (edited.prompt_extend ??
        edited.prompt_enhance ??
        metadata?.prompt_optimizer)
      : video.promptExtend
    if (extend === true && caps.prompt_extend === false) return 'prompt_extend'
    const fixed = edited
      ? (edited.camera_fixed ?? metadata?.camera_fixed)
      : video.cameraFixed
    if (fixed === true && caps.camera_fixed === false) return 'camera_fixed'
  }
  if (caps.modes && !caps.modes.includes(mode)) return 'mode'
  const formWatermark = isImage ? image.watermark : video.watermark
  const watermark = edited
    ? (edited.watermark ?? metadata?.watermark)
    : formWatermark
  if (watermark === true && caps.watermark === false) return 'watermark'

  let resolution: unknown = isImage ? image.sizeTier : video.resolution
  let ratio: unknown = isImage ? image.aspectRatio : video.aspectRatio
  if (edited) {
    const nativeSize = settings?.imageSize ?? settings?.image_size
    resolution =
      edited.resolution ??
      metadata?.resolution ??
      (variant?.protocol === 'google-images'
        ? (resolveGeminiImageTier(input.imageProfile, nativeSize) ?? nativeSize)
        : nativeSize)
    ratio =
      edited.aspect_ratio ??
      edited.ratio ??
      metadata?.ratio ??
      metadata?.aspect_ratio ??
      metadata?.aspectRatio ??
      settings?.aspectRatio ??
      settings?.aspect_ratio
  }
  if (isImage) {
    const spec = input.imageProfile.sizeSpec
    const formSize = image.sizeMode === 'pixels' ? image.pixelSize : undefined
    const raw = edited ? edited.size : formSize
    if (
      !edited &&
      image.sizeMode === 'tier' &&
      spec.strategy === 'lookup_table' &&
      variant.protocol === 'openai-images' &&
      !image.layerDecomposition &&
      image.sizeTier !== 'auto' &&
      image.aspectRatio !== 'auto' &&
      !spec.pixelTable?.[image.sizeTier]?.[image.aspectRatio]
    ) {
      return 'size'
    }
    if (typeof raw === 'string') {
      if (
        edited &&
        spec.strategy === 'lookup_table' &&
        variant.protocol === 'openai-images' &&
        typeof ratio === 'string' &&
        ratio !== 'auto' &&
        /[xX×]/.test(raw) &&
        !matchesImagePixelRatio(raw, ratio, spec)
      ) {
        return 'aspect_ratio'
      }
      const size = resolveTierRatioFromPixelSize(raw, spec)
      const tier = spec.resolutionTiers.find(
        (value) => value.toLowerCase() === raw.trim().toLowerCase()
      )
      if (size) {
        resolution = edited?.resolution ?? size.sizeTier
        ratio = edited?.aspect_ratio ?? size.aspectRatio
      } else if (tier && spec.strategy !== 'discrete_presets') {
        resolution ??= tier
      } else if (raw.includes(':') && spec.strategy === 'tier_and_ratio') {
        ratio ??= raw
      } else if (
        !spec.supportsCustomPixels ||
        !validateImagePixelSize(raw, input.imageProfile).valid
      ) {
        return 'size'
      }
    }
  }
  if (!isImage && variant?.ratio_locked && edited && ratio !== undefined) {
    return 'aspect_ratio'
  }
  if (!isImage && input.videoProfile.protocol === 'kling') {
    resolution = edited ? edited.mode : video.qualityMode
  }
  if (
    resolution &&
    caps.resolutions &&
    !caps.resolutions.some(
      (value) => value.toLowerCase() === String(resolution).toLowerCase()
    )
  ) {
    return 'resolution'
  }
  if (
    ratio &&
    caps.aspect_ratios &&
    !caps.aspect_ratios.includes(String(ratio))
  ) {
    return 'aspect_ratio'
  }
  return undefined
}
