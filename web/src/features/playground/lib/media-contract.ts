import { withGroupPricing } from '@/features/pricing/lib/group-pricing'
import type { PricingModel } from '@/features/pricing/types'
import { supportsImageTask, type ModelVariant } from '@/lib/model-contract'

import {
  extractPromptFromImagePayload,
  getActiveImageSize,
  isImageReference,
  matchesImagePixelRatio,
  parseGeminiResponseFormatMimeType,
  resolveGeminiImageTier,
  resolveTierRatioFromPixelSize,
  validateImagePixelSize,
  type ImageModelProfile,
  type ImageStudioParams,
} from './image-model-params'
import {
  extractImageReferenceCountFromPayload,
  imageReferenceError,
  imageReferenceValues,
} from './image-routing'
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

function isSeedreamReference(value: unknown): boolean {
  if (typeof value === 'string' && value.startsWith('data:image/')) {
    return isImageReference(value, true)
  }
  return isPublicMediaLink(value, 'seedream')
}

/** 分层只有一张输入，按返回的图层计价；n 只控制普通独立成图。 */
function seedreamRequestError(
  profile: ImageModelProfile,
  image: ImageStudioParams,
  references: number,
  edited?: Record<string, unknown>
): string | undefined {
  const layer = edited ? edited.layer_decomposition : image.layerDecomposition
  const options = edited?.layer_decomposition_options
  if (edited) {
    if (edited.stream != null && edited.stream !== false) return 'stream'
    if ('provider_options' in edited) return 'provider_options'
    if ('text_recognition' in edited) return 'text_recognition'
    if ('resolution' in edited) return 'resolution'
    if (
      'aspect_ratio' in edited ||
      'aspectRatio' in edited ||
      'ratio' in edited
    ) {
      return 'aspect_ratio'
    }
    if ('size' in edited) {
      const size = edited.size
      if (
        typeof size !== 'string' ||
        (!profile.resolutionTiers.some(
          (tier) => tier.toLowerCase() === size.toLowerCase()
        ) &&
          !/^\d+x\d+$/.test(size))
      ) {
        return 'size'
      }
    }
    if (
      ['image_url', 'input_images', 'reference_images', 'contents'].some(
        (key) => key in edited
      )
    ) {
      return 'image'
    }
    if (
      'image' in edited &&
      ('images' in edited || !isSeedreamReference(edited.image))
    ) {
      return 'image'
    }
    if (
      'images' in edited &&
      (!Array.isArray(edited.images) ||
        !edited.images.length ||
        !edited.images.every(isSeedreamReference))
    ) {
      return 'images'
    }
    if (layer !== undefined && typeof layer !== 'boolean') {
      return 'layer_decomposition'
    }
    if (
      options !== undefined &&
      (!layer ||
        !options ||
        typeof options !== 'object' ||
        Array.isArray(options) ||
        Object.keys(options).some((key) => key !== 'max_images'))
    ) {
      return 'layer_decomposition_options'
    }
  }
  if (!layer) return undefined
  if (!profile.supportsLayerDecomposition || references !== 1) {
    return 'layer_decomposition'
  }
  const n = edited ? edited.n : image.imageCount
  if (n !== undefined && n !== 1) return 'n'
  if (edited && options === undefined) return undefined
  const limit = edited
    ? (options as { max_images?: unknown }).max_images
    : image.layerMaxImages
  if (
    typeof limit !== 'number' ||
    !Number.isInteger(limit) ||
    limit < 2 ||
    limit > profile.maxLayers
  ) {
    return 'layer_decomposition_options.max_images'
  }
  return undefined
}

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

/** 旧目录没有语音参数时保留兼容选项；不能用模型名称覆盖当前变体。 */
export function speechOptions(variant?: ModelVariant) {
  const caps = variant?.capabilities ?? {}
  const voices = caps.voices ?? [
    'marin',
    'cedar',
    'alloy',
    'ash',
    'coral',
    'nova',
    'sage',
  ]
  const formats = caps.output_formats ?? ['mp3', 'wav', 'opus', 'aac', 'flac']
  return {
    voices,
    formats,
    defaultVoice: caps.default_voice ?? voices[0],
    defaultFormat: caps.default_output_format ?? formats[0],
    minSpeed: caps.min_speed ?? 0.5,
    maxSpeed: caps.max_speed ?? 2,
    defaultSpeed: caps.default_speed ?? 1,
    allowInstructions: caps.voice_instructions !== false,
  }
}

/** 校验显式值，省略的字段由同一个变体提供默认值。 */
export function speechContractError(
  variant: ModelVariant,
  body: Record<string, unknown>
): string | undefined {
  const speech = speechOptions(variant)
  const limit = variant.capabilities.max_prompt_length
  if (typeof body.input !== 'string' || !body.input.trim()) return 'input'
  if (limit !== undefined && [...body.input].length > limit) {
    return `input ≤ ${limit}`
  }
  const voice = body.voice === undefined ? speech.defaultVoice : body.voice
  if (typeof voice !== 'string' || !speech.voices.includes(voice)) {
    return 'voice'
  }
  const format =
    body.response_format === undefined
      ? speech.defaultFormat
      : body.response_format
  if (typeof format !== 'string' || !speech.formats.includes(format)) {
    return 'response_format'
  }
  const speed = body.speed === undefined ? speech.defaultSpeed : body.speed
  if (
    typeof speed !== 'number' ||
    !Number.isFinite(speed) ||
    speed < speech.minSpeed ||
    speed > speech.maxSpeed
  ) {
    return 'speed'
  }
  if (
    body.instructions !== undefined &&
    (typeof body.instructions !== 'string' ||
      (!speech.allowInstructions && body.instructions.trim()))
  ) {
    return 'instructions'
  }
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
  if (variant?.category === 'audio') {
    return edited && speechContractError(variant, edited)
  }
  const caps = variant?.capabilities ?? {}
  const isImage = variant?.category === 'image'
  const contractedImage =
    isImage &&
    (caps.image_profile || input.model?.model_contract?.spec_version === 2)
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
  if (edited && caps.max_prompt_length !== undefined) {
    const prompt = isImage
      ? extractPromptFromImagePayload(edited)
      : edited.prompt
    if (
      typeof prompt === 'string' &&
      [...prompt].length > caps.max_prompt_length
    ) {
      return `prompt ≤ ${caps.max_prompt_length}`
    }
  }
  if (contractedImage) {
    const profile = input.imageProfile
    const count = edited ? edited.n : image.imageCount
    if (
      count !== undefined &&
      (typeof count !== 'number' ||
        !Number.isInteger(count) ||
        count < 1 ||
        count > profile.maxImageCount)
    ) {
      return 'n'
    }
    const limits = caps.image_output_limits
    if (limits && typeof count === 'number' && count > 1) {
      const size = edited
        ? (edited.size ?? edited.resolution)
        : getActiveImageSize(profile, image)
      if (typeof size === 'string') {
        const key = /^\d+x\d+$/i.test(size) ? 'pixels' : size
        if (!Object.hasOwn(limits, key) || limits[key] < count) return 'size'
      }
      if (edited?.aspect_ratio && (limits.pixels ?? 0) < count) {
        return 'aspect_ratio'
      }
    }
    const fields = [
      ['quality', profile.qualityOptions, image.quality],
      ['output_format', profile.outputFormats, image.outputFormat],
      ['complexity', profile.complexityOptions, image.complexity],
      ['background', profile.backgroundOptions, image.background],
    ] as const
    for (const [key, choices, value] of fields) {
      const requested = edited ? edited[key] : value
      if (
        (edited || choices.length) &&
        requested !== undefined &&
        !choices.some((choice) => choice === requested)
      ) {
        return key
      }
    }
    const responseFormat = config?.responseFormat ?? config?.response_format
    if (responseFormat !== undefined) {
      const format = parseGeminiResponseFormatMimeType(responseFormat)
      if (!format || !profile.outputFormats.includes(format)) {
        return 'output_format'
      }
    }
    if (
      settings?.background !== undefined &&
      !profile.backgroundOptions.some(
        (choice) => choice === String(settings.background).toLowerCase()
      )
    ) {
      return 'background'
    }
  }
  const effort =
    edited?.reasoning_effort ??
    edited?.thinking_level ??
    thinking?.thinkingLevel ??
    thinking?.thinking_level
  if (
    effort &&
    (isImage ||
      caps.efforts ||
      input.model?.model_contract?.spec_version === 2) &&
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
    const profile = input.imageProfile
    if (
      edited &&
      'mask' in edited &&
      (caps.mask !== undefined || !profile.maxReferences) &&
      !supportsImageTask(variant, 'mask')
    ) {
      return 'mask'
    }
    if (
      edited &&
      !profile.supportsSequentialGeneration &&
      (caps.sequential_generation !== undefined ||
        contractedImage ||
        !profile.maxReferences) &&
      ((edited.sequential_image_generation !== undefined &&
        edited.sequential_image_generation !== 'disabled') ||
        edited.sequential_image_generation_options !== undefined)
    ) {
      return 'sequential_image_generation'
    }
    if (
      edited &&
      ((!profile.supportsLayerDecomposition &&
        (edited.layer_decomposition === true ||
          edited.layer_decomposition_options != null)) ||
        (!profile.maxReferences &&
          profile.maxImageCount === 1 &&
          String(settings?.task).toUpperCase() === 'SVG_LAYERING'))
    ) {
      return 'layer_decomposition'
    }
    if (edited && (profile.referenceInput || profile.maxReferenceBytes)) {
      if (
        profile.referenceInput === 'inline-image' &&
        [
          'input_images',
          'image_url',
          'reference_images',
          'contents',
          'mask',
        ].some((key) => key in edited)
      ) {
        return 'reference_input'
      }
      const error = imageReferenceError(
        profile,
        imageReferenceValues(edited) ?? []
      )
      if (error) return error
    }
    images = edited
      ? extractImageReferenceCountFromPayload(edited)
      : input.imageReferences
    if (contractedImage && images > input.imageProfile.maxReferences) {
      return 'max_images'
    }
    if (profile.seedreamTransfer) {
      const error = seedreamRequestError(profile, image, images, edited)
      if (error) return error
    }
    if (caps.min_images !== undefined && images < caps.min_images) {
      return 'min_images'
    }
    if (
      images > 0 &&
      input.imageProfile.supportsSvgOutput &&
      (edited ? edited.output_format : image.outputFormat) === 'svg'
    ) {
      return 'output_format'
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
      (audio.includes(true) ||
        sound === 'on' ||
        (edited &&
          input.model?.model_contract?.spec_version === 2 &&
          (audio.some((value) => value !== undefined) || sound !== undefined)))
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
    if (contractedImage && edited) {
      if (ratio !== undefined && !spec.aspectRatios.length) {
        return 'aspect_ratio'
      }
      if (resolution !== undefined && !spec.resolutionTiers.length) {
        return 'resolution'
      }
    }
    // 隐藏的画幅与离散尺寸控件只保留表单占位值，不会进入请求体。
    if (!edited && !spec.aspectRatios.length) ratio = undefined
    const formSize =
      image.sizeMode === 'pixels' &&
      (spec.strategy !== 'discrete_presets' || spec.sizePresets.length)
        ? image.pixelSize
        : undefined
    let raw = edited ? edited.size : formSize
    if (spec.tierAsSize && !edited) {
      raw = getActiveImageSize(input.imageProfile, image)
      if (!raw && spec.resolutionTiers.length) return 'size'
      if (image.layerDecomposition || image.sizeMode === 'pixels') {
        resolution = undefined
        ratio = undefined
      }
    }
    if (
      !edited &&
      (!spec.tierAsSize || spec.aspectRatios.length > 0) &&
      image.sizeMode === 'tier' &&
      spec.strategy === 'lookup_table' &&
      variant.protocol === 'openai-images' &&
      !image.layerDecomposition &&
      spec.resolutionTiers.length > 0 &&
      image.sizeTier !== 'auto' &&
      image.aspectRatio !== 'auto' &&
      !spec.pixelTable?.[image.sizeTier]?.[image.aspectRatio]
    ) {
      return 'size'
    }
    // 查表命中的像素同样受当前变体限制，不能绕过边长、倍数或面积校验。
    const pixels = edited ? raw : getActiveImageSize(input.imageProfile, image)
    if (
      (contractedImage || spec.tierAsSize) &&
      (edited || variant.protocol !== 'google-images') &&
      typeof pixels === 'string' &&
      /^\s*\d+\s*[xX×]/.test(pixels) &&
      !validateImagePixelSize(pixels, input.imageProfile).valid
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
        if (contractedImage && !spec.aspectRatios.length) {
          return 'aspect_ratio'
        }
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
