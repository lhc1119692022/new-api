import { t } from 'i18next'

import type { BillingUsageSchema, PricingModel } from '@/features/pricing/types'
import {
  distinctModelVariants,
  type ModelCapabilities,
} from '@/lib/model-contract'
import { getConfiguredTaskCapabilities } from '@/lib/model-task-capabilities'
import {
  getConfiguredVideoConstraints,
  VIDEO_CONSTRAINT_RATIOS,
  type VideoConstraintMode,
  type VideoConstraintRatio,
  type VideoModelConstraints,
} from '@/lib/video-model-constraints'

import { isPublicMediaLink } from './public-media-url'

export type VideoModelFamily =
  | 'seedance-2.6'
  | 'seedance-2.6-flash'
  | 'seedance-2.0'
  | 'seedance-2.0-fast'
  | 'seedance-2.0-mini'
  | 'seedance-2.5'
  | 'seedance-2.5-flash'
  | 'seedance-1.5-pro'
  | 'seedance-1.0-lite-t2v'
  | 'seedance-1.0-lite-i2v'
  | 'seedance-1.0'
  | 'wan-3.0'
  | 'wan-3.0-prime'
  | 'happywan'
  | 'happywan-prime'
  | 'pixverse-v7'
  | 'wan-2.7-t2v'
  | 'wan-2.7-i2v'
  | 'wan-2.6-t2v'
  | 'wan-2.6-i2v'
  | 'wan-2.5-t2v'
  | 'wan-2.5-i2v'
  | 'wan-2.2-t2v'
  | 'wan-2.2-i2v'
  | 'wan-2.2-kf2v'
  | 'wan-2.2-s2v'
  | 'wanx-2.1-t2v'
  | 'wanx-2.1-i2v'
  | 'sora-2'
  | 'sora-2-pro'
  | 'veo-3.1'
  | 'veo-3.0'
  | 'veo-2.0'
  | 'gemini-omni'
  | 'gemini-omni-edit'
  | 'kling-4.5'
  | 'kling-4.5-draft'
  | 'kling-4.0'
  | 'kling-v3'
  | 'kling-v2.6'
  | 'kling-v2.5'
  | 'kling-legacy'
  | 'vidu-q4'
  | 'vidu-q3'
  | 'vidu-q2'
  | 'vidu-q1'
  | 'vidu-2.0'
  | 'minimax-h3'
  | 'minimax-h3-max'
  | 'minimax-h3-upscale'
  | 'minimax-h3-motion'
  | 'hailuo-2.3'
  | 'hailuo-2.3-fast'
  | 'hailuo-02'
  | 'hailuo-01'
  | 'grok-imagine-video-1.5'
  | 'grok-imagine-video'
  | 'jimeng-3.0'
  | 'jimeng-2.0'
  | 'magi-2'
  | 'muse'
  | 'taco-2.0'
  | 'erase-subtitles'
  | 'video-upscale'
  | 'video-edit'
  | 'video-extend'
  | 'relayvsr-upscale'
  | 'generic'

export type VideoModelProtocol =
  | 'relay-video'
  | 'video-tool'
  | 'doubao'
  | 'wan3'
  | 'wan'
  | 'sora'
  | 'veo'
  | 'gemini-omni'
  | 'kling'
  | 'kling4'
  | 'vidu'
  | 'hailuo-h3'
  | 'hailuo-v1'
  | 'xai'
  | 'jimeng'
  | 'magi2'
  | 'muse'
  | 'taco'
  | 'generic'

export type VideoTaskMode = VideoConstraintMode

export type VideoResolutionOption =
  | '360p'
  | '480p'
  | '512p'
  | '540p'
  | '720p'
  | '768p'
  | '1080p'
  | '2k'
  | '4k'
  | '480P'
  | '512P'
  | '720P'
  | '768P'
  | '1080P'
  | '2K'
  | '4K'

export type VideoAspectRatioOption = VideoConstraintRatio | '5:2' | '9:21'

export type VideoQualityMode = 'std' | 'pro' | '4k'

export type VideoImageUploadFormat = 'url' | 'data-url' | 'any'

export type VideoMediaRole =
  | 'first_frame'
  | 'last_frame'
  | 'reference_image'
  | 'reference_video'
  | 'reference_audio'

export interface VideoMediaItem {
  id: string
  role: VideoMediaRole
  url: string
  name?: string
  sizeBytes?: number
  durationSeconds?: number
}

export type WanShotType = 'single' | 'multi'

export type VideoUpscaleMode = 'standard' | 'fast' | 'cinema' | 'paz'
export type VideoUpscaleFps = 0 | 30 | 60
export type H3TemplateMode = 'standard' | 'wushu' | 'dialogue' | 'atmosphere'

export interface VideoStudioParams {
  videoTask: VideoTaskMode
  resolution: VideoResolutionOption
  aspectRatio: VideoAspectRatioOption
  qualityMode: VideoQualityMode
  duration: number
  smartDuration: boolean
  nativeAudio: boolean
  cameraFixed: boolean
  watermark: boolean
  seed: string
  promptExtend: boolean
  shotType: WanShotType
  negativePrompt: string
  toolEngine?: string
  upscaleMode?: VideoUpscaleMode
  upscaleFps?: VideoUpscaleFps
  returnLastFrame?: boolean
  omniReferenceTaskType?: 'auto' | 'reference' | 'edit' | 'extend'
  reasoningEffort?: 'low' | 'high'
  referenceVideoDurations?: number[]
  sourceTaskId?: string
  inputVideoSeconds?: number
  regions?: unknown[]
  h3Template?: H3TemplateMode
}

export interface VideoMediaCaps {
  firstFrame: number
  lastFrame: number
  refImages: number
  refVideos: number
  refAudios: number
}

export interface VideoModelProfile {
  family: VideoModelFamily
  displayName: string
  protocol: VideoModelProtocol
  modes: VideoTaskMode[]
  defaultMode: VideoTaskMode
  resolutions: VideoResolutionOption[]
  defaultResolution: VideoResolutionOption
  qualityModes?: VideoQualityMode[]
  defaultQualityMode?: VideoQualityMode
  ratios: VideoAspectRatioOption[]
  defaultRatio: VideoAspectRatioOption
  minDuration: number
  maxDuration: number
  defaultDuration: number
  allowedDurations?: number[]
  supportsSmartDuration: boolean
  supportsAudio: boolean
  defaultAudio: boolean
  supportsCameraFixed: boolean
  defaultCameraFixed: boolean
  supportsWatermark: boolean
  defaultWatermark: boolean
  supportsSeed: boolean
  seedMin?: number
  supportsPromptExtend: boolean
  defaultPromptExtend: boolean
  supportsShotType: boolean
  supportsNegativePrompt: boolean
  promptOptionalWithMedia: boolean
  requiresAudioWithImage?: boolean
  requiresLastFrame?: boolean
  minRefImages?: number
  minRefAudios?: number
  requiresSourceVideo?: boolean
  maxTotalImages?: number
  requiresMediaForHighRes?: VideoResolutionOption[]
  disallowFirstFrameWithRefs?: boolean
  maxTotalMedia?: number
  maxVideoAudioReferences?: number
  audioNeedsVisual?: boolean
  exclusiveFrames?: boolean
  withVideo?: Partial<VideoMediaCaps>
  h3Templates?: boolean
  firstFrameOnly?: boolean
  maxRefVideoTotalSec?: number
  maxRefAudioTotalSec?: number
  maxImageSizeMB?: number
  maxVideoSizeMB?: number
  referenceVideoBilling?: 'per_second' | 'free'
  promoModelId?: string
  orbisModelId?: string
  audioRequired?: boolean
  refCapMode?: 'output_duration' | 'min_15_output'
  requiresPublicVideoAudioUrls?: boolean
  meteredReferenceResolutions?: VideoResolutionOption[]
  maxPromptLength?: number
  supportsOmniReferenceTaskType?: boolean
  supportsReturnLastFrame?: boolean
  supportsReasoningEffort?: boolean
  reasoningEfforts?: ('low' | 'high')[]
  defaultReasoningEffort?: 'low' | 'high'
  hideDurationControl?: boolean
  toolEngines?: readonly string[]
  defaultToolEngine?: string
  upscaleModes?: readonly VideoUpscaleMode[]
  defaultUpscaleMode?: VideoUpscaleMode
  upscaleFpsOptions?: readonly VideoUpscaleFps[]
  defaultUpscaleFps?: VideoUpscaleFps
  imageUploadFormat?: VideoImageUploadFormat
  mediaCaps: VideoMediaCaps
  mediaNote?: string
  isRestricted: boolean
  restrictionBadges: string[]
}

export interface VideoPresetSeed {
  videoTask?: VideoTaskMode
  resolution?: VideoResolutionOption
  aspectRatio?: VideoAspectRatioOption
  qualityMode?: VideoQualityMode
  duration?: number
  nativeAudio?: boolean
  cameraFixed?: boolean
}

export interface VideoParamValidation {
  valid: boolean
  reason?: string
}

export type VideoAsyncTaskPhase = 'queued' | 'running' | 'completed' | 'failed'

export interface ParsedVideoTaskStatus {
  taskId: string
  rawStatus: string
  state: VideoAsyncTaskPhase
  progress?: number
  resultUrl?: string
  errorMessage?: string
}

export interface VideoAsyncTaskState {
  taskId: string
  rawStatus: string
  state: VideoAsyncTaskPhase
  progress?: number
  resultUrl?: string
  errorMessage?: string
  endpointPath: string
  pollCount: number
  lastUpdatedAt: number
}

export interface VideoDownloadResolution {
  url: string
  requiresAuth: boolean
}

export interface VideoPollingGuideSnippets {
  submitCurl: string
  pollCurl: string
  downloadCurl: string
  bashScript: string
  powershellScript: string
}

type BaseVideoProfile = Omit<
  VideoModelProfile,
  'isRestricted' | 'restrictionBadges'
>

const DOUBAO_RATIOS: VideoAspectRatioOption[] = [
  '16:9',
  '9:16',
  '1:1',
  '4:3',
  '3:4',
  '21:9',
  'adaptive',
]

const WAN3_PER_SECOND_MODEL = 'wan-3.0-按秒'

const WAN3_RATIOS: VideoAspectRatioOption[] = [
  '16:9',
  '9:16',
  '1:1',
  '4:3',
  '3:4',
  '21:9',
  'adaptive',
]

const FIVE_RATIOS: VideoAspectRatioOption[] = [
  '16:9',
  '9:16',
  '1:1',
  '4:3',
  '3:4',
]

const THREE_RATIOS: VideoAspectRatioOption[] = ['16:9', '9:16', '1:1']

const TWO_RATIOS: VideoAspectRatioOption[] = ['16:9', '9:16']

const XAI_RATIOS: VideoAspectRatioOption[] = [
  '16:9',
  '9:16',
  '1:1',
  '4:3',
  '3:4',
  '3:2',
  '2:3',
  '21:9',
]

const GENERIC_RATIOS: VideoAspectRatioOption[] = [
  '16:9',
  '9:16',
  '1:1',
  '4:3',
  '3:4',
  '21:9',
]

const SORA_SIZE_MAP: Record<
  string,
  { resolution: '720p' | '1080p'; ratio: '16:9' | '9:16' }
> = {
  '1280x720': { resolution: '720p', ratio: '16:9' },
  '720x1280': { resolution: '720p', ratio: '9:16' },
  '1792x1024': { resolution: '1080p', ratio: '16:9' },
  '1024x1792': { resolution: '1080p', ratio: '9:16' },
}

export function resolveSoraPixelSize(
  resolution: VideoResolutionOption,
  ratio: VideoAspectRatioOption
): string {
  const isHigh = resolution.toLowerCase() === '1080p'
  const isPortrait = ratio === '9:16'
  if (isHigh) {
    return isPortrait ? '1024x1792' : '1792x1024'
  }
  return isPortrait ? '720x1280' : '1280x720'
}

function resolvePixelSizeForRatio(
  resolution: VideoResolutionOption,
  ratio: VideoAspectRatioOption
): string {
  const lower = resolution.toLowerCase()
  const shortEdgeByTier: Record<string, number> = {
    '4k': 2160,
    '2k': 1440,
    '1080p': 1080,
    '480p': 480,
    '360p': 360,
  }
  const shortEdge = shortEdgeByTier[lower] ?? 720
  switch (ratio) {
    case '9:16':
      return `${shortEdge}x${Math.round((shortEdge * 16) / 9)}`
    case '1:1':
      return `${shortEdge}x${shortEdge}`
    case '4:3':
      return `${Math.round((shortEdge * 4) / 3)}x${shortEdge}`
    case '3:4':
      return `${shortEdge}x${Math.round((shortEdge * 4) / 3)}`
    case '3:2':
      return `${Math.round((shortEdge * 3) / 2)}x${shortEdge}`
    case '2:3':
      return `${shortEdge}x${Math.round((shortEdge * 3) / 2)}`
    case '21:9':
      return `${Math.round((shortEdge * 21) / 9)}x${shortEdge}`
    default:
      return `${Math.round((shortEdge * 16) / 9)}x${shortEdge}`
  }
}

function parseRatioFromPixelSize(
  rawSize: string,
  allowedRatios: VideoAspectRatioOption[]
): VideoAspectRatioOption | undefined {
  const match = /^(\d+)\s*[x*]\s*(\d+)$/i.exec(rawSize.trim())
  if (!match) return undefined
  const width = Number(match[1])
  const height = Number(match[2])
  if (
    !Number.isFinite(width) ||
    !Number.isFinite(height) ||
    width <= 0 ||
    height <= 0
  ) {
    return undefined
  }
  const target = Math.log(width / height)
  let best: VideoAspectRatioOption | undefined
  let bestDistance = Number.POSITIVE_INFINITY
  for (const ratio of allowedRatios) {
    const parts = ratio.split(':').map(Number)
    if (parts.length !== 2 || !parts[0] || !parts[1]) continue
    const distance = Math.abs(target - Math.log(parts[0] / parts[1]))
    if (distance < bestDistance) {
      bestDistance = distance
      best = ratio
    }
  }
  return best
}

function parseResolutionFromPixelSize(
  rawSize: string,
  allowedResolutions: VideoResolutionOption[]
): VideoResolutionOption | undefined {
  const lower = rawSize.trim().toLowerCase()
  const soraEntry = SORA_SIZE_MAP[lower]
  if (soraEntry) {
    return allowedResolutions.find(
      (item) => item.toLowerCase() === soraEntry.resolution
    )
  }
  const match = /^(\d+)\s*[x*]\s*(\d+)$/i.exec(lower)
  if (!match) return undefined
  const shorter = Math.min(Number(match[1]), Number(match[2]))
  let inferred = '360p'
  if (shorter >= 2000) inferred = '4k'
  else if (shorter >= 1400) inferred = '2k'
  else if (shorter >= 900) inferred = '1080p'
  else if (shorter >= 750) inferred = '768p'
  else if (shorter >= 600) inferred = '720p'
  else if (shorter >= 520) inferred = '540p'
  else if (shorter >= 500) inferred = '512p'
  else if (shorter >= 420) inferred = '480p'
  return allowedResolutions.find((item) => item.toLowerCase() === inferred)
}

function createSeedanceBase(
  family: VideoModelFamily,
  displayName: string,
  resolutions: VideoResolutionOption[],
  maxDuration: number,
  overrides?: Partial<BaseVideoProfile>
): BaseVideoProfile {
  return {
    family,
    displayName,
    protocol: 'doubao',
    modes: ['t2v', 'i2v', 'ref2v'],
    defaultMode: 't2v',
    resolutions,
    defaultResolution: '720p',
    ratios: [...DOUBAO_RATIOS],
    defaultRatio: '16:9',
    minDuration: 4,
    maxDuration,
    defaultDuration: 5,
    supportsSmartDuration: true,
    supportsAudio: true,
    defaultAudio: true,
    supportsCameraFixed: true,
    defaultCameraFixed: false,
    supportsWatermark: true,
    defaultWatermark: false,
    supportsSeed: true,
    seedMin: -1,
    supportsPromptExtend: false,
    defaultPromptExtend: false,
    supportsShotType: false,
    supportsNegativePrompt: false,
    promptOptionalWithMedia: false,
    imageUploadFormat: 'url',
    mediaCaps: {
      firstFrame: 1,
      lastFrame: 1,
      refImages: 9,
      refVideos: 3,
      refAudios: 3,
    },
    mediaNote:
      '首尾帧支持首帧与可选尾帧；参考生成支持最多 9 张参考图、3 个参考视频和 3 段参考音频。',
    ...overrides,
  }
}

function createWan3Base(
  family: 'wan-3.0' | 'wan-3.0-prime',
  displayName: string
): BaseVideoProfile {
  return {
    family,
    displayName,
    protocol: 'wan3',
    modes: ['t2v', 'i2v', 'ref2v'],
    defaultMode: 't2v',
    resolutions: ['480P', '720P', '1080P'],
    defaultResolution: '1080P',
    ratios: [...WAN3_RATIOS],
    defaultRatio: '16:9',
    minDuration: 2,
    maxDuration: 30,
    defaultDuration: 5,
    supportsSmartDuration: true,
    supportsAudio: true,
    defaultAudio: true,
    supportsCameraFixed: false,
    defaultCameraFixed: false,
    supportsWatermark: true,
    defaultWatermark: false,
    supportsSeed: true,
    seedMin: -1,
    supportsPromptExtend: true,
    defaultPromptExtend: true,
    supportsShotType: true,
    supportsNegativePrompt: true,
    promptOptionalWithMedia: true,
    imageUploadFormat: 'url',
    mediaCaps: {
      firstFrame: 1,
      lastFrame: 1,
      refImages: 10,
      refVideos: 5,
      refAudios: 5,
    },
    mediaNote:
      '首尾帧支持首帧（必填）与可选尾帧；参考生成支持最多 10 图 / 5 视频 / 5 音频，提供素材时提示词可留空。',
  }
}

function createWanLegacyBase(
  family: VideoModelFamily,
  displayName: string,
  config: {
    modes: VideoTaskMode[]
    resolutions: VideoResolutionOption[]
    defaultResolution: VideoResolutionOption
    ratios?: VideoAspectRatioOption[]
    minDuration?: number
    maxDuration?: number
    defaultDuration?: number
    allowedDurations?: number[]
    supportsAudio?: boolean
    supportsShotType?: boolean
    supportsPromptExtend?: boolean
    promptOptionalWithMedia?: boolean
    requiresAudioWithImage?: boolean
    mediaCaps?: VideoMediaCaps
    mediaNote?: string
  }
): BaseVideoProfile {
  const minDuration = config.minDuration ?? config.allowedDurations?.[0] ?? 5
  const maxDuration = config.maxDuration ?? config.allowedDurations?.at(-1) ?? 5
  return {
    family,
    displayName,
    protocol: 'wan',
    modes: config.modes,
    defaultMode: config.modes[0],
    resolutions: config.resolutions,
    defaultResolution: config.defaultResolution,
    ratios: config.ratios ?? [],
    defaultRatio: config.ratios?.[0] ?? '16:9',
    minDuration,
    maxDuration,
    defaultDuration: config.defaultDuration ?? 5,
    allowedDurations: config.allowedDurations,
    supportsSmartDuration: false,
    supportsAudio: config.supportsAudio ?? false,
    defaultAudio: config.supportsAudio ?? false,
    supportsCameraFixed: false,
    defaultCameraFixed: false,
    supportsWatermark: true,
    defaultWatermark: false,
    supportsSeed: true,
    seedMin: 0,
    supportsPromptExtend: config.supportsPromptExtend ?? true,
    defaultPromptExtend: config.supportsPromptExtend ?? true,
    supportsShotType: config.supportsShotType ?? false,
    supportsNegativePrompt: true,
    promptOptionalWithMedia: config.promptOptionalWithMedia ?? false,
    requiresAudioWithImage: config.requiresAudioWithImage,
    imageUploadFormat: 'url',
    mediaCaps: config.mediaCaps ?? {
      firstFrame: 0,
      lastFrame: 0,
      refImages: 0,
      refVideos: 0,
      refAudios: 0,
    },
    mediaNote: config.mediaNote,
  }
}

const WAN_SPEECH_BASE = createWanLegacyBase('wan-2.2-s2v', 'Wan 2.2 S2V', {
  modes: ['ref2v'],
  resolutions: ['480P', '720P'],
  defaultResolution: '480P',
  allowedDurations: [5],
  supportsPromptExtend: false,
  promptOptionalWithMedia: true,
  requiresAudioWithImage: true,
  mediaCaps: {
    firstFrame: 0,
    lastFrame: 0,
    refImages: 1,
    refVideos: 0,
    refAudios: 1,
  },
  mediaNote:
    '语音驱动视频需提供 1 张人物参考图与 1 段音频链接，输出时长跟随音频。',
})

function createSoraBase(
  family: 'sora-2' | 'sora-2-pro',
  displayName: string,
  resolutions: VideoResolutionOption[]
): BaseVideoProfile {
  return {
    family,
    displayName,
    protocol: 'sora',
    modes: ['t2v', 'i2v'],
    defaultMode: 't2v',
    resolutions,
    defaultResolution: '720p',
    ratios: [...TWO_RATIOS],
    defaultRatio: '16:9',
    minDuration: 4,
    maxDuration: 12,
    defaultDuration: 4,
    allowedDurations: [4, 8, 12],
    supportsSmartDuration: false,
    supportsAudio: false,
    defaultAudio: false,
    supportsCameraFixed: false,
    defaultCameraFixed: false,
    supportsWatermark: false,
    defaultWatermark: false,
    supportsSeed: false,
    supportsPromptExtend: false,
    defaultPromptExtend: false,
    supportsShotType: false,
    supportsNegativePrompt: false,
    promptOptionalWithMedia: false,
    imageUploadFormat: 'any',
    mediaCaps: {
      firstFrame: 1,
      lastFrame: 0,
      refImages: 0,
      refVideos: 0,
      refAudios: 0,
    },
    mediaNote:
      '首尾帧仅支持 1 张首帧图；尺寸按所选分辨率与横竖屏映射为标准像素规格。',
  }
}

function createVeoBase(
  family: 'veo-3.1' | 'veo-3.0' | 'veo-2.0',
  displayName: string,
  resolutions: VideoResolutionOption[]
): BaseVideoProfile {
  return {
    family,
    displayName,
    protocol: 'veo',
    modes: ['t2v', 'i2v'],
    defaultMode: 't2v',
    resolutions,
    defaultResolution: '720p',
    ratios: [...TWO_RATIOS],
    defaultRatio: '16:9',
    minDuration: 4,
    maxDuration: 8,
    defaultDuration: 8,
    allowedDurations: [4, 6, 8],
    supportsSmartDuration: false,
    supportsAudio: false,
    defaultAudio: false,
    supportsCameraFixed: false,
    defaultCameraFixed: false,
    supportsWatermark: false,
    defaultWatermark: false,
    supportsSeed: true,
    seedMin: 0,
    supportsPromptExtend: false,
    defaultPromptExtend: false,
    supportsShotType: false,
    supportsNegativePrompt: true,
    promptOptionalWithMedia: false,
    imageUploadFormat: 'data-url',
    mediaCaps: {
      firstFrame: 1,
      lastFrame: 0,
      refImages: 0,
      refVideos: 0,
      refAudios: 0,
    },
    mediaNote:
      '首尾帧仅支持 1 张本地 JPEG/PNG 首帧图（自动转为 base64 data URL 传输）。',
  }
}

function createGeminiOmniBase(maxDuration: number): BaseVideoProfile {
  return {
    family: 'gemini-omni',
    displayName: 'Gemini Omni Flash',
    protocol: 'gemini-omni',
    modes: ['t2v', 'i2v', 'ref2v'],
    defaultMode: 't2v',
    resolutions: ['360p', '720p', '1080p', '4k'],
    defaultResolution: '720p',
    ratios: [...TWO_RATIOS],
    defaultRatio: '16:9',
    minDuration: 3,
    maxDuration,
    defaultDuration: 8,
    supportsSmartDuration: false,
    supportsAudio: false,
    defaultAudio: false,
    supportsCameraFixed: false,
    defaultCameraFixed: false,
    supportsWatermark: false,
    defaultWatermark: false,
    supportsSeed: false,
    supportsPromptExtend: false,
    defaultPromptExtend: false,
    supportsShotType: false,
    supportsNegativePrompt: false,
    promptOptionalWithMedia: true,
    imageUploadFormat: 'data-url',
    minRefImages: 3,
    mediaCaps: {
      firstFrame: 1,
      lastFrame: 1,
      refImages: 4,
      refVideos: 0,
      refAudios: 0,
    },
    mediaNote:
      '支持上传 JPEG/PNG 本地图片：首尾帧支持首帧与可选尾帧（首尾帧插值最长 10s），参考生成最多 4 张主体图。',
  }
}

function createKlingBase(
  family: 'kling-v3' | 'kling-v2.6' | 'kling-v2.5' | 'kling-legacy',
  displayName: string,
  config: {
    qualityModes: VideoQualityMode[]
    minDuration: number
    maxDuration: number
    allowedDurations?: number[]
    supportsAudio: boolean
  }
): BaseVideoProfile {
  return {
    family,
    displayName,
    protocol: 'kling',
    modes: ['t2v', 'i2v'],
    defaultMode: 't2v',
    resolutions: [],
    defaultResolution: '720p',
    qualityModes: config.qualityModes,
    defaultQualityMode: config.qualityModes[0] ?? 'std',
    ratios: [...THREE_RATIOS],
    defaultRatio: '16:9',
    minDuration: config.minDuration,
    maxDuration: config.maxDuration,
    defaultDuration: 5,
    allowedDurations: config.allowedDurations,
    supportsSmartDuration: false,
    supportsAudio: config.supportsAudio,
    defaultAudio: false,
    supportsCameraFixed: false,
    defaultCameraFixed: false,
    supportsWatermark: false,
    defaultWatermark: false,
    supportsSeed: false,
    supportsPromptExtend: false,
    defaultPromptExtend: false,
    supportsShotType: false,
    supportsNegativePrompt: true,
    promptOptionalWithMedia: false,
    imageUploadFormat: 'any',
    mediaCaps: {
      firstFrame: 1,
      lastFrame: 1,
      refImages: 0,
      refVideos: 0,
      refAudios: 0,
    },
    mediaNote:
      family === 'kling-v2.6'
        ? '首尾帧支持首帧与可选尾帧；开启原生音频时自动使用高品质 (pro) 档位。'
        : '首尾帧支持首帧与可选尾帧；文生视频支持 16:9 / 9:16 / 1:1 画幅。',
  }
}

const KLING4_BASE: BaseVideoProfile = {
  family: 'kling-4.0',
  displayName: 'Kling 4.0',
  protocol: 'kling4',
  modes: ['t2v', 'i2v'],
  defaultMode: 't2v',
  resolutions: ['720p', '1080p'],
  defaultResolution: '720p',
  ratios: ['16:9', '9:16', '1:1', '21:9', '4:3', '3:4'],
  defaultRatio: '16:9',
  minDuration: 3,
  maxDuration: 30,
  defaultDuration: 5,
  supportsSmartDuration: false,
  supportsAudio: false,
  defaultAudio: false,
  supportsCameraFixed: false,
  defaultCameraFixed: false,
  supportsWatermark: false,
  defaultWatermark: false,
  supportsSeed: false,
  supportsPromptExtend: false,
  defaultPromptExtend: false,
  supportsShotType: false,
  supportsNegativePrompt: false,
  promptOptionalWithMedia: false,
  imageUploadFormat: 'any',
  mediaCaps: {
    firstFrame: 1,
    lastFrame: 1,
    refImages: 0,
    refVideos: 0,
    refAudios: 0,
  },
  mediaNote:
    '首尾帧支持首帧与可选尾帧；支持 720p / 1080p 分辨率与 3–30s 时长。',
}

function createViduBase(
  family: 'vidu-q4' | 'vidu-q3' | 'vidu-q2' | 'vidu-q1' | 'vidu-2.0',
  displayName: string,
  config: {
    modes: VideoTaskMode[]
    resolutions: VideoResolutionOption[]
    defaultResolution?: VideoResolutionOption
    minDuration: number
    maxDuration: number
    defaultDuration?: number
    allowedDurations?: number[]
    supportsAudio?: boolean
    mediaCaps: VideoMediaCaps
    mediaNote?: string
  }
): BaseVideoProfile {
  return {
    family,
    displayName,
    protocol: 'vidu',
    modes: config.modes,
    defaultMode: config.modes[0],
    resolutions: config.resolutions,
    defaultResolution:
      config.defaultResolution ??
      (config.resolutions.includes('720p') ? '720p' : config.resolutions[0]),
    ratios: [...THREE_RATIOS],
    defaultRatio: '16:9',
    minDuration: config.minDuration,
    maxDuration: config.maxDuration,
    defaultDuration: config.defaultDuration ?? 5,
    allowedDurations: config.allowedDurations,
    supportsSmartDuration: false,
    supportsAudio: config.supportsAudio ?? false,
    defaultAudio: config.supportsAudio ?? false,
    supportsCameraFixed: false,
    defaultCameraFixed: false,
    supportsWatermark: true,
    defaultWatermark: false,
    supportsSeed: true,
    seedMin: 0,
    supportsPromptExtend: false,
    defaultPromptExtend: false,
    supportsShotType: false,
    supportsNegativePrompt: false,
    promptOptionalWithMedia: false,
    imageUploadFormat: 'any',
    mediaCaps: config.mediaCaps,
    mediaNote: config.mediaNote,
  }
}

function createHailuoH3Base(
  family: 'minimax-h3' | 'minimax-h3-max',
  displayName: string,
  resolutions: VideoResolutionOption[],
  minDuration: number
): BaseVideoProfile {
  return {
    family,
    displayName,
    protocol: 'hailuo-h3',
    modes: ['t2v', 'i2v', 'ref2v'],
    defaultMode: 't2v',
    resolutions,
    defaultResolution: '768P',
    ratios: [...DOUBAO_RATIOS],
    defaultRatio: '16:9',
    minDuration,
    maxDuration: 15,
    defaultDuration: 5,
    supportsSmartDuration: false,
    supportsAudio: false,
    defaultAudio: false,
    supportsCameraFixed: false,
    defaultCameraFixed: false,
    supportsWatermark: true,
    defaultWatermark: false,
    supportsSeed: false,
    supportsPromptExtend: false,
    defaultPromptExtend: false,
    supportsShotType: false,
    supportsNegativePrompt: false,
    promptOptionalWithMedia: false,
    imageUploadFormat: 'any',
    mediaCaps: {
      firstFrame: 1,
      lastFrame: 1,
      refImages: 9,
      refVideos: 3,
      refAudios: 3,
    },
    mediaNote:
      '首尾帧支持首帧与可选尾帧；参考生成支持最多 9 图 / 3 视频 / 3 音频（首尾帧与参考素材不可混用）。',
  }
}

function createHailuoV1Base(
  family: 'hailuo-2.3' | 'hailuo-2.3-fast' | 'hailuo-02' | 'hailuo-01',
  displayName: string,
  config: {
    modes: VideoTaskMode[]
    resolutions: VideoResolutionOption[]
    defaultResolution: VideoResolutionOption
    allowedDurations: number[]
    mediaCaps: VideoMediaCaps
    mediaNote?: string
  }
): BaseVideoProfile {
  return {
    family,
    displayName,
    protocol: 'hailuo-v1',
    modes: config.modes,
    defaultMode: config.modes[0],
    resolutions: config.resolutions,
    defaultResolution: config.defaultResolution,
    ratios: [],
    defaultRatio: '16:9',
    minDuration: config.allowedDurations[0] ?? 6,
    maxDuration: config.allowedDurations.at(-1) ?? 6,
    defaultDuration: config.allowedDurations[0] ?? 6,
    allowedDurations: config.allowedDurations,
    supportsSmartDuration: false,
    supportsAudio: false,
    defaultAudio: false,
    supportsCameraFixed: false,
    defaultCameraFixed: false,
    supportsWatermark: true,
    defaultWatermark: false,
    supportsSeed: false,
    supportsPromptExtend: true,
    defaultPromptExtend: true,
    supportsShotType: false,
    supportsNegativePrompt: false,
    promptOptionalWithMedia: false,
    imageUploadFormat: 'any',
    mediaCaps: config.mediaCaps,
    mediaNote: config.mediaNote,
  }
}

function createXaiBase(
  family: 'grok-imagine-video-1.5' | 'grok-imagine-video',
  displayName: string,
  resolutions: VideoResolutionOption[],
  defaultResolution: VideoResolutionOption
): BaseVideoProfile {
  return {
    family,
    displayName,
    protocol: 'xai',
    modes: ['t2v', 'i2v', 'ref2v'],
    defaultMode: 't2v',
    resolutions,
    defaultResolution,
    ratios: [...XAI_RATIOS],
    defaultRatio: '16:9',
    minDuration: 1,
    maxDuration: 15,
    defaultDuration: 8,
    supportsSmartDuration: false,
    supportsAudio: true,
    defaultAudio: true,
    supportsCameraFixed: false,
    defaultCameraFixed: false,
    supportsWatermark: false,
    defaultWatermark: false,
    supportsSeed: false,
    supportsPromptExtend: false,
    defaultPromptExtend: false,
    supportsShotType: false,
    supportsNegativePrompt: false,
    promptOptionalWithMedia: false,
    imageUploadFormat: 'any',
    mediaCaps: {
      firstFrame: 1,
      lastFrame: 1,
      refImages: 7,
      refVideos: 0,
      refAudios: 3,
    },
    mediaNote:
      '首尾帧支持首帧与可选尾帧（可留空提示词）；参考生成支持最多 7 张参考图与 3 段参考音频，参考生成最高支持 720p。',
  }
}

function createJimengBase(
  family: 'jimeng-3.0' | 'jimeng-2.0',
  displayName: string,
  resolutions: VideoResolutionOption[]
): BaseVideoProfile {
  const isV3 = family === 'jimeng-3.0'
  return {
    family,
    displayName,
    protocol: 'jimeng',
    modes: ['t2v', 'i2v'],
    defaultMode: 't2v',
    resolutions,
    defaultResolution: resolutions[0] ?? '720p',
    ratios: [...GENERIC_RATIOS],
    defaultRatio: '16:9',
    minDuration: 5,
    maxDuration: isV3 ? 10 : 5,
    defaultDuration: 5,
    allowedDurations: isV3 ? [5, 10] : [5],
    supportsSmartDuration: false,
    supportsAudio: false,
    defaultAudio: false,
    supportsCameraFixed: false,
    defaultCameraFixed: false,
    supportsWatermark: false,
    defaultWatermark: false,
    supportsSeed: true,
    seedMin: 0,
    supportsPromptExtend: false,
    defaultPromptExtend: false,
    supportsShotType: false,
    supportsNegativePrompt: false,
    promptOptionalWithMedia: false,
    imageUploadFormat: 'any',
    mediaCaps: {
      firstFrame: 1,
      lastFrame: isV3 ? 1 : 0,
      refImages: 0,
      refVideos: 0,
      refAudios: 0,
    },
    mediaNote: isV3
      ? '首尾帧支持首帧（1 张）或首尾帧（2 张），支持 5s / 10s 时长。'
      : '首尾帧仅支持 1 张首帧图，输出固定 5 秒。',
  }
}

const MAGI2_BASE: BaseVideoProfile = {
  family: 'magi-2',
  displayName: 'MAGI-2',
  protocol: 'magi2',
  modes: ['t2v', 'i2v', 'ref2v'],
  defaultMode: 't2v',
  resolutions: ['480p', '720p', '1080p'],
  defaultResolution: '720p',
  ratios: [...FIVE_RATIOS],
  defaultRatio: '16:9',
  minDuration: 4,
  maxDuration: 15,
  defaultDuration: 5,
  supportsSmartDuration: false,
  supportsAudio: true,
  defaultAudio: true,
  supportsCameraFixed: false,
  defaultCameraFixed: false,
  supportsWatermark: false,
  defaultWatermark: false,
  supportsSeed: true,
  seedMin: -1,
  supportsPromptExtend: false,
  defaultPromptExtend: false,
  supportsShotType: false,
  supportsNegativePrompt: false,
  promptOptionalWithMedia: false,
  imageUploadFormat: 'any',
  mediaCaps: {
    firstFrame: 1,
    lastFrame: 0,
    refImages: 4,
    refVideos: 0,
    refAudios: 0,
  },
  mediaNote: '首尾帧仅支持 1 张首帧图；参考生成支持最多 4 张参考图。',
}

const MUSE_BASE: BaseVideoProfile = {
  family: 'muse',
  displayName: 'Muse Video',
  protocol: 'muse',
  modes: ['t2v', 'ref2v'],
  defaultMode: 't2v',
  resolutions: ['720p'],
  defaultResolution: '720p',
  ratios: [...FIVE_RATIOS],
  defaultRatio: '16:9',
  minDuration: 1,
  maxDuration: 60,
  defaultDuration: 1,
  supportsSmartDuration: false,
  supportsAudio: false,
  defaultAudio: false,
  supportsCameraFixed: false,
  defaultCameraFixed: false,
  supportsWatermark: false,
  defaultWatermark: false,
  supportsSeed: false,
  supportsPromptExtend: false,
  defaultPromptExtend: false,
  supportsShotType: false,
  supportsNegativePrompt: false,
  promptOptionalWithMedia: false,
  imageUploadFormat: 'url',
  mediaCaps: {
    firstFrame: 0,
    lastFrame: 0,
    refImages: 10,
    refVideos: 0,
    refAudios: 0,
  },
  mediaNote:
    '固定输出 720p；参考素材须为公网 HTTPS URL，最多 10 张参考图，不支持参考视频与音频。',
}

const TACO_2_BASE: BaseVideoProfile = {
  family: 'taco-2.0',
  displayName: 'Taco 2.0',
  protocol: 'taco',
  modes: ['t2v', 'i2v', 'ref2v'],
  defaultMode: 't2v',
  resolutions: ['480p', '720p', '1080p'],
  defaultResolution: '720p',
  ratios: [...GENERIC_RATIOS],
  defaultRatio: '16:9',
  minDuration: 1,
  maxDuration: 30,
  defaultDuration: 5,
  supportsSmartDuration: false,
  supportsAudio: true,
  defaultAudio: true,
  supportsCameraFixed: false,
  defaultCameraFixed: false,
  supportsWatermark: false,
  defaultWatermark: false,
  supportsSeed: true,
  seedMin: 0,
  supportsPromptExtend: false,
  defaultPromptExtend: false,
  supportsShotType: false,
  supportsNegativePrompt: false,
  promptOptionalWithMedia: false,
  imageUploadFormat: 'any',
  mediaCaps: {
    firstFrame: 1,
    lastFrame: 1,
    refImages: 10,
    refVideos: 10,
    refAudios: 10,
  },
  mediaNote:
    '首尾帧支持首帧与可选尾帧；参考生成最多支持 10 张图片、10 条视频与 10 条音频，生成时长最长 30 秒。参考视频与音频须为公网 http(s) 链接。',
}

const GENERIC_BASE: BaseVideoProfile = {
  family: 'generic',
  displayName: '通用视频模型',
  protocol: 'generic',
  modes: ['t2v', 'i2v', 'ref2v'],
  defaultMode: 't2v',
  resolutions: ['480p', '720p', '1080p'],
  defaultResolution: '720p',
  ratios: [...GENERIC_RATIOS],
  defaultRatio: '16:9',
  minDuration: 4,
  maxDuration: 15,
  defaultDuration: 5,
  supportsSmartDuration: false,
  supportsAudio: true,
  defaultAudio: true,
  supportsCameraFixed: true,
  defaultCameraFixed: false,
  supportsWatermark: false,
  defaultWatermark: false,
  supportsSeed: false,
  supportsPromptExtend: false,
  defaultPromptExtend: false,
  supportsShotType: false,
  supportsNegativePrompt: false,
  promptOptionalWithMedia: false,
  imageUploadFormat: 'any',
  mediaCaps: {
    firstFrame: 1,
    lastFrame: 1,
    refImages: 9,
    refVideos: 0,
    refAudios: 0,
  },
}

function normalizeModelIdentifier(rawName?: string): string {
  if (!rawName) return ''
  const trimmed = rawName.trim().toLowerCase()
  const slashIndex = trimmed.lastIndexOf('/')
  const bare = slashIndex >= 0 ? trimmed.slice(slashIndex + 1) : trimmed
  return bare.replaceAll(/[\s_]+/g, '-').replaceAll(/-+/g, '-')
}

function singleVideoVariant(model?: PricingModel) {
  const variants = model?.model_contract?.variants.filter(
    (item) => item.category === 'video'
  )
  if (!variants?.length) return undefined
  if (variants.length === 1) return variants[0]
  const offers = distinctModelVariants(variants)
  return offers.length === 1 ? offers[0] : undefined
}

function singleVideoProfile(model?: PricingModel): string | undefined {
  return singleVideoVariant(model)?.video_profile
}

function matchPluginFallbackProfile(
  pricingModel?: PricingModel
): BaseVideoProfile | undefined {
  // Anonymous catalog entries carry only the request shape. Older servers
  // supplied a provider key, which remains usable during a rolling upgrade.
  const profile = singleVideoProfile(pricingModel)
  const keys = profile
    ? [profile]
    : (pricingModel?.billing_plugin_variants ?? []).map(
        (variant) =>
          variant.video_profile ?? variant.plugin_key.trim().toLowerCase()
      )
  for (const key of keys) {
    if (profile?.startsWith('flat-media')) {
      return {
        ...cloneBaseProfile(GENERIC_BASE),
        protocol: 'relay-video',
        supportsCameraFixed: false,
      }
    }
    if (key === 'pixel-size' || key === 'sora') {
      return createSoraBase('sora-2-pro', 'Sora 2', ['720p', '1080p'])
    }
    if (
      ['inline-frame', 'inline-frame-audio', 'google', 'vertex-ai'].includes(
        key
      )
    ) {
      return createVeoBase('veo-3.1', 'Google Veo', ['720p', '1080p', '4k'])
    }
    if (key === 'quality-mode' || key === 'kling') {
      return createKlingBase('kling-v3', 'Kling', {
        qualityModes: ['std', 'pro', '4k'],
        minDuration: 3,
        maxDuration: 15,
        supportsAudio: true,
      })
    }
    if (key === 'action-images' || key === 'vidu') {
      return createViduBase('vidu-q3', 'Vidu', {
        modes: ['t2v', 'i2v', 'ref2v'],
        resolutions: ['360p', '540p', '720p', '1080p', '2K', '4K'],
        minDuration: 1,
        maxDuration: 16,
        supportsAudio: true,
        mediaCaps: {
          firstFrame: 1,
          lastFrame: 1,
          refImages: 7,
          refVideos: 0,
          refAudios: 0,
        },
      })
    }
    if (key === 'image-objects' || key === 'xai') {
      return createXaiBase(
        'grok-imagine-video-1.5',
        'Grok Imagine Video',
        ['480p', '720p', '1080p'],
        '720p'
      )
    }
    if (key === 'subject-reference' || key === 'hailuo') {
      return createHailuoV1Base('hailuo-2.3', 'MiniMax Hailuo', {
        modes: ['t2v', 'i2v'],
        resolutions: ['768P', '1080P'],
        defaultResolution: '768P',
        allowedDurations: [6, 10],
        mediaCaps: {
          firstFrame: 1,
          lastFrame: 0,
          refImages: 0,
          refVideos: 0,
          refAudios: 0,
        },
      })
    }
    if (key === 'image-sequence' || key === 'jimeng') {
      return createJimengBase('jimeng-3.0', '即梦视频', [])
    }
    if (key === 'structured-media' || key === 'doubao') {
      return createSeedanceBase(
        'seedance-2.5',
        'Doubao Seedance',
        ['480p', '720p', '1080p', '4k'],
        30
      )
    }
    if (key === 'multishot' || key === 'alibaba') {
      return createWan3Base('wan-3.0', 'Alibaba Wan')
    }
  }
  return undefined
}

const RELAY_PLUGIN_KEYS = new Set([
  'relay-video',
  'relay-808',
  'relay-kazang',
  'relay-chipan',
])
const RELAY_SCHEMA_KEYS = [
  'has_reference_video',
  'extra_reference_images',
  'duration_tier',
  'engine',
  'fps',
] as const

const VIDEO_TOOL_EDIT_ENGINE_RESOLUTIONS: Record<
  string,
  VideoResolutionOption[]
> = {
  'seedance-2.5-flash': ['480p', '720p'],
  happywan: ['480p', '720p', '1080p'],
  'happywan-prime': ['480p', '720p', '1080p'],
  'seedance-2.5': ['480p', '720p', '1080p', '4k'],
}

const VIDEO_TOOL_EXTEND_ENGINE_RESOLUTIONS: Record<
  string,
  VideoResolutionOption[]
> = {
  'seedance-2.5-flash': ['480p', '720p'],
  'seedance-2.5': ['480p', '720p', '1080p', '4k'],
}

function stripLegacyKivoPrefix(normalized: string): string {
  if (
    normalized === 'kivo-erase-subtitles' ||
    normalized === 'kivo-video-upscale' ||
    normalized === 'kivo-video-edit' ||
    normalized === 'kivo-video-extend'
  ) {
    return normalized.slice('kivo-'.length)
  }
  return normalized
}

function isPerCallVideoModel(normalized: string): boolean {
  return /(?:-|^)(?:call|按条)(?:$|-)/.test(normalized)
}

function isFreeVideoModel(normalized: string): boolean {
  return /(?:-|^)(?:freevideo|视参免费)(?:$|-)/.test(normalized)
}

function isUnifiedRelayVideoModel(
  normalized: string,
  pricingModel?: PricingModel
): boolean {
  const profile = singleVideoProfile(pricingModel)
  if (profile) return profile.startsWith('flat-media')
  const variants = pricingModel?.billing_plugin_variants ?? []
  if (
    variants.some(
      (item) =>
        item.video_profile?.startsWith('flat-media') ||
        RELAY_PLUGIN_KEYS.has(item.plugin_key.trim().toLowerCase())
    )
  ) {
    return true
  }
  // Shared model names can also use a native protocol. Public catalog variants
  // need not expose the provider key, so inspect their wire-specific schemas.
  const schemas = collectBillingUsageSchemas(pricingModel)
  if (
    schemas.some(
      (schema) =>
        RELAY_SCHEMA_KEYS.some((key) => Boolean(schema[key])) ||
        (schema.input_video_seconds && !schema.input_images)
    )
  ) {
    return true
  }
  if (
    normalized === 'minimax-h3' &&
    schemas.some((schema) => schema.input_images)
  ) {
    return false
  }
  if (
    normalized === 'minimax-h3' &&
    getConfiguredVideoConstraints(pricingModel?.tags)?.resolutions?.some(
      (res) => ['480p', '1080p', '4k'].includes(res)
    )
  ) {
    return true
  }
  return (
    /^(?:doubao-)?seedance-2-(?:0|5)$/.test(normalized) ||
    /seedance[-.]?2[-.]?6/.test(normalized) ||
    /(?:-|^)(?:freevideo|novideo|视参免费|受限|按条)(?:$|-)/.test(normalized) ||
    normalized.startsWith('happywan') ||
    /^pixverse[-.]?v?7/.test(normalized) ||
    /^kling[-.]?4[-.]?5/.test(normalized) ||
    /^(?:kivo-)?(?:erase-subtitles|video-upscale|video-edit|video-extend)$/.test(
      normalized
    ) ||
    normalized.startsWith('relayvsr') ||
    /^minimax[-.]?h3[-.](?:upscale|motion|call|按条|量化版|lite)/.test(
      normalized
    ) ||
    /^grok[-.]?imagine[-.]?video[-.]?1[-.]?5[-.]?lite/.test(normalized)
  )
}

function createRelayVideoBase(
  family: VideoModelFamily,
  displayName: string,
  options: {
    modes?: VideoTaskMode[]
    resolutions: VideoResolutionOption[]
    defaultResolution?: VideoResolutionOption
    ratios?: VideoAspectRatioOption[]
    defaultRatio?: VideoAspectRatioOption
    minDuration: number
    maxDuration: number
    defaultDuration?: number
    allowedDurations?: number[]
    promptOptionalWithMedia?: boolean
    supportsAudio?: boolean
    supportsSmartDuration?: boolean
    supportsWatermark?: boolean
    supportsPromptExtend?: boolean
    mediaCaps: VideoMediaCaps
    limits?: Pick<
      VideoModelProfile,
      | 'maxTotalImages'
      | 'maxTotalMedia'
      | 'maxPromptLength'
      | 'exclusiveFrames'
      | 'withVideo'
      | 'audioNeedsVisual'
      | 'h3Templates'
      | 'firstFrameOnly'
      | 'maxRefVideoTotalSec'
      | 'refCapMode'
      | 'requiresPublicVideoAudioUrls'
      | 'meteredReferenceResolutions'
      | 'requiresMediaForHighRes'
      | 'disallowFirstFrameWithRefs'
      | 'supportsOmniReferenceTaskType'
      | 'supportsReturnLastFrame'
      | 'supportsReasoningEffort'
    >
  }
): BaseVideoProfile {
  const modes = options.modes ?? ['t2v', 'i2v', 'ref2v']
  const defaultResolution =
    options.defaultResolution ??
    (options.resolutions.includes('720p') ? '720p' : options.resolutions[0])
  return {
    family,
    displayName,
    protocol: 'relay-video',
    modes,
    defaultMode: resolveDefaultVideoTaskMode(modes),
    resolutions: options.resolutions,
    defaultResolution,
    ratios: options.ratios ?? [...GENERIC_RATIOS],
    defaultRatio: options.defaultRatio ?? '16:9',
    minDuration: options.minDuration,
    maxDuration: options.maxDuration,
    defaultDuration:
      options.defaultDuration ??
      Math.min(options.maxDuration, Math.max(options.minDuration, 5)),
    allowedDurations: options.allowedDurations,
    supportsSmartDuration: options.supportsSmartDuration ?? false,
    supportsAudio: options.supportsAudio ?? true,
    defaultAudio: options.supportsAudio ?? true,
    supportsCameraFixed: false,
    defaultCameraFixed: false,
    supportsWatermark: options.supportsWatermark ?? false,
    defaultWatermark: false,
    supportsSeed: true,
    supportsPromptExtend: options.supportsPromptExtend ?? false,
    defaultPromptExtend: false,
    supportsShotType: false,
    supportsNegativePrompt: false,
    promptOptionalWithMedia: options.promptOptionalWithMedia ?? true,
    imageUploadFormat: 'any',
    mediaCaps: options.mediaCaps,
    ...options.limits,
  }
}

function createVideoToolBase(
  family: VideoModelFamily,
  displayName: string,
  options: {
    modes?: VideoTaskMode[]
    resolutions: VideoResolutionOption[]
    defaultResolution?: VideoResolutionOption
    minDuration?: number
    maxDuration?: number
    defaultDuration?: number
    maxTotalImages?: number
    maxPromptLength?: number
    hideDurationControl?: boolean
    promptOptionalWithMedia?: boolean
    requiresSourceVideo?: boolean
    toolEngines?: readonly string[]
    defaultToolEngine?: string
    upscaleModes?: readonly VideoUpscaleMode[]
    defaultUpscaleMode?: VideoUpscaleMode
    upscaleFpsOptions?: readonly VideoUpscaleFps[]
    defaultUpscaleFps?: VideoUpscaleFps
    mediaCaps: VideoMediaCaps
    mediaNote?: string
  }
): BaseVideoProfile {
  const modes = options.modes ?? ['ref2v']
  return {
    family,
    displayName,
    protocol: 'video-tool',
    modes,
    defaultMode: resolveDefaultVideoTaskMode(modes),
    resolutions: options.resolutions,
    defaultResolution: options.defaultResolution ?? options.resolutions[0],
    ratios: family === 'video-extend' ? [...GENERIC_RATIOS] : [],
    defaultRatio: '16:9',
    minDuration: options.minDuration ?? 1,
    maxDuration: options.maxDuration ?? 60,
    defaultDuration: options.defaultDuration ?? 5,
    supportsSmartDuration: false,
    supportsAudio: false,
    defaultAudio: false,
    supportsCameraFixed: false,
    defaultCameraFixed: false,
    supportsWatermark: false,
    defaultWatermark: false,
    supportsSeed: family === 'video-extend',
    supportsPromptExtend: false,
    defaultPromptExtend: false,
    supportsShotType: false,
    supportsNegativePrompt: false,
    maxTotalImages: options.maxTotalImages,
    maxPromptLength: options.maxPromptLength,
    promptOptionalWithMedia: options.promptOptionalWithMedia ?? false,
    requiresSourceVideo: options.requiresSourceVideo ?? true,
    hideDurationControl: options.hideDurationControl ?? false,
    toolEngines: options.toolEngines,
    defaultToolEngine: options.defaultToolEngine,
    upscaleModes: options.upscaleModes,
    defaultUpscaleMode: options.defaultUpscaleMode,
    upscaleFpsOptions: options.upscaleFpsOptions,
    defaultUpscaleFps: options.defaultUpscaleFps,
    imageUploadFormat: 'url',
    mediaCaps: options.mediaCaps,
    mediaNote: options.mediaNote,
  }
}

// Match public route IDs, not family prefixes: native MAGI-2 and the
// suffixed official relay routes have different media and wire contracts.
function orbisVideoProfile(
  model: string,
  pricing?: PricingModel
): BaseVideoProfile | undefined {
  const wan = model === 'wan-3.0-特惠'
  const happy = model === 'happywan-特惠' || model === 'happywan-prime-特惠'
  const magi = model === 'magi-2'
  const kling = model === 'kling-4.5'
  if (!wan && !happy && !magi && !kling) return
  const profile = singleVideoProfile(pricing)
  if (profile && profile !== 'flat-media-duration') return
  const variants = pricing?.billing_plugin_variants ?? []
  if (
    variants.some((v) => RELAY_PLUGIN_KEYS.has(v.plugin_key)) &&
    !variants.some((v) => v.plugin_key === 'orbis-video')
  ) {
    return
  }

  const common = {
    orbisModelId: model,
    supportsSeed: false,
    imageUploadFormat: 'url' as const,
  }
  if (kling) {
    return {
      ...createRelayVideoBase('kling-4.5', 'Kling 4.5', {
        modes: ['t2v', 'i2v'],
        resolutions: ['480p', '1080p'],
        defaultResolution: '1080p',
        minDuration: 3,
        maxDuration: 45,
        promptOptionalWithMedia: false,
        mediaCaps: {
          firstFrame: 1,
          lastFrame: 1,
          refImages: 0,
          refVideos: 0,
          refAudios: 0,
        },
      }),
      ...common,
    }
  }
  if (happy) {
    const prime = model === 'happywan-prime-特惠'
    return {
      ...createRelayVideoBase(
        prime ? 'happywan-prime' : 'happywan',
        prime ? 'HappyWan Prime' : 'HappyWan',
        {
          resolutions: ['480p', '720p', '1080p'],
          minDuration: 10,
          maxDuration: 45,
          ratios: [...WAN3_RATIOS],
          mediaCaps: {
            firstFrame: 1,
            lastFrame: 1,
            refImages: 50,
            refVideos: 10,
            refAudios: 10,
          },
        }
      ),
      ...common,
      audioRequired: true,
    }
  }
  return {
    ...createRelayVideoBase(
      wan ? 'wan-3.0' : 'magi-2',
      wan ? 'Wan 3.0' : 'MAGI-2',
      {
        modes: ['t2v', 'ref2v'],
        resolutions: wan ? ['480p', '720p', '1080p'] : ['1080p'],
        minDuration: wan ? 3 : 4,
        maxDuration: wan ? 15 : 30,
        ratios: wan ? [...WAN3_RATIOS] : [...GENERIC_RATIOS],
        mediaCaps: {
          firstFrame: 0,
          lastFrame: 0,
          refImages: 10,
          refVideos: 5,
          refAudios: 5,
        },
      }
    ),
    ...common,
    maxRefAudioTotalSec: wan ? 15 : undefined,
    maxRefVideoTotalSec: wan ? 15 : undefined,
  }
}

// These public routes share a family name, not the native or older relay limits.
function promotionalVideoProfile(model: string): BaseVideoProfile | undefined {
  const common = {
    promoModelId: model,
    imageUploadFormat: 'url' as const,
    supportsSeed: false,
    promptOptionalWithMedia: false,
  }
  switch (model) {
    case 'seedance-2-6-flash-特惠':
      return {
        ...createRelayVideoBase('seedance-2.6-flash', 'Seedance 2.6 Flash', {
          resolutions: ['480p', '720p', '1080p'],
          minDuration: 4,
          maxDuration: 30,
          supportsAudio: true,
          limits: {
            exclusiveFrames: true,
            maxPromptLength: 15000,
            maxRefVideoTotalSec: 30,
          },
          mediaCaps: {
            firstFrame: 1,
            lastFrame: 1,
            refImages: 10,
            refVideos: 5,
            refAudios: 5,
          },
        }),
        ...common,
        referenceVideoBilling: 'per_second',
        maxImageSizeMB: 30,
        maxVideoSizeMB: 200,
      }
    case 'seedance-2-6-轻享':
    case 'seedance-2-6-畅享':
    case 'seedance-2-6-720p-按条-特惠': {
      const perClip = model === 'seedance-2-6-720p-按条-特惠'
      const plus = model === 'seedance-2-6-畅享'
      return {
        ...createRelayVideoBase('seedance-2.6', 'Seedance 2.6', {
          modes: ['t2v', 'ref2v'],
          resolutions: perClip ? ['720p'] : ['720p', '1080p', '4k'],
          ratios: perClip ? [...THREE_RATIOS] : [...GENERIC_RATIOS],
          minDuration: 4,
          maxDuration: 30,
          supportsAudio: false,
          limits: { maxPromptLength: perClip ? undefined : 15000 },
          mediaCaps: {
            firstFrame: 0,
            lastFrame: 0,
            refImages: 30,
            refVideos: plus ? 10 : 0,
            refAudios: 10,
          },
        }),
        ...common,
        referenceVideoBilling: plus ? 'free' : undefined,
      }
    }
    case 'seedance-2-0-mini-特惠':
    case 'seedance-2-5-flash-特惠': {
      const mini = model === 'seedance-2-0-mini-特惠'
      return {
        ...createRelayVideoBase(
          mini ? 'seedance-2.0-mini' : 'seedance-2.5-flash',
          mini ? 'Seedance 2.0 Mini' : 'Seedance 2.5 Flash',
          {
            modes: ['t2v', 'ref2v'],
            resolutions: ['480p', '720p'],
            minDuration: 4,
            maxDuration: mini ? 15 : 30,
            supportsAudio: false,
            mediaCaps: {
              firstFrame: 0,
              lastFrame: 0,
              refImages: mini ? 9 : 10,
              refVideos: mini ? 3 : 5,
              refAudios: mini ? 3 : 5,
            },
          }
        ),
        ...common,
        referenceVideoBilling: 'free',
      }
    }
    case 'kling-4.5-多图':
    case 'kling-4.5-样片-多图': {
      const draft = model === 'kling-4.5-样片-多图'
      return {
        ...createRelayVideoBase(
          draft ? 'kling-4.5-draft' : 'kling-4.5',
          'Kling 4.5',
          {
            modes: ['ref2v'],
            resolutions: draft ? ['480p'] : ['1080p'],
            minDuration: 4,
            maxDuration: 45,
            supportsAudio: true,
            limits: { maxTotalImages: 9, maxPromptLength: 22000 },
            mediaCaps: {
              firstFrame: 0,
              lastFrame: 0,
              refImages: 9,
              refVideos: 0,
              refAudios: 0,
            },
          }
        ),
        ...common,
      }
    }
    case 'kling-4.5-轻享':
    case 'kling-4.5-优选':
      return {
        ...createRelayVideoBase('kling-4.5', 'Kling 4.5', {
          modes: ['t2v', 'ref2v'],
          resolutions: ['480p', '1080p'],
          defaultResolution: '1080p',
          minDuration: 10,
          maxDuration: 45,
          supportsAudio: false,
          mediaCaps: {
            firstFrame: 0,
            lastFrame: 0,
            refImages: 2,
            refVideos: 0,
            refAudios: 0,
          },
        }),
        ...common,
      }
    case 'kling-4.5-样片-16s-按条':
      return {
        ...createRelayVideoBase('kling-4.5-draft', 'Kling 4.5', {
          modes: ['t2v', 'i2v'],
          resolutions: ['480p'],
          minDuration: 16,
          maxDuration: 16,
          ratios: [...THREE_RATIOS],
          supportsAudio: false,
          limits: { firstFrameOnly: true, exclusiveFrames: true },
          mediaCaps: {
            firstFrame: 1,
            lastFrame: 0,
            refImages: 0,
            refVideos: 0,
            refAudios: 0,
          },
        }),
        ...common,
      }
    case 'kling-4.5-1080p-按条':
      return {
        ...createRelayVideoBase('kling-4.5', 'Kling 4.5', {
          modes: ['t2v', 'i2v'],
          resolutions: ['1080p'],
          minDuration: 10,
          maxDuration: 45,
          supportsAudio: false,
          limits: { exclusiveFrames: true, maxPromptLength: 20000 },
          mediaCaps: {
            firstFrame: 1,
            lastFrame: 1,
            refImages: 0,
            refVideos: 0,
            refAudios: 0,
          },
        }),
        ...common,
      }
  }
}

/** URL-only routes use exact public IDs and never forward duration hints. */
export function getUrlOnlyRelayModelId(
  profile: VideoModelProfile
): string | undefined {
  return profile.orbisModelId ?? profile.promoModelId
}

function matchBaseProfile(
  rawName?: string,
  pricingModel?: PricingModel
): BaseVideoProfile {
  const normalized = normalizeModelIdentifier(rawName)
  if (!normalized) {
    return (
      matchPluginFallbackProfile(pricingModel) ?? cloneBaseProfile(GENERIC_BASE)
    )
  }

  const publicId = rawName?.trim() ?? ''
  const promotional = promotionalVideoProfile(publicId)
  if (promotional) return promotional
  const orbis = orbisVideoProfile(publicId, pricingModel)
  if (orbis) return orbis
  const useRelayVideo = isUnifiedRelayVideoModel(normalized, pricingModel)

  // Video processing tools
  const toolModelName = stripLegacyKivoPrefix(normalized)
  if (toolModelName === 'gemini-omni-1.2-edit') {
    return {
      ...createVideoToolBase('gemini-omni-edit', 'Gemini Omni 1.2 Edit', {
        resolutions: ['720p', '1080p', '4k'],
        hideDurationControl: true,
        mediaCaps: {
          firstFrame: 0,
          lastFrame: 0,
          refImages: 5,
          refVideos: 1,
          refAudios: 0,
        },
      }),
      ratios: [...TWO_RATIOS],
    }
  }
  if (toolModelName === 'erase-subtitles') {
    return createVideoToolBase('erase-subtitles', '字幕擦除', {
      // The decoder only forwards the source URL and optional regions.
      resolutions: [],
      defaultResolution: '1080p',
      minDuration: 1,
      maxDuration: 3600,
      hideDurationControl: true,
      promptOptionalWithMedia: true,
      mediaCaps: {
        firstFrame: 0,
        lastFrame: 0,
        refImages: 0,
        refVideos: 1,
        refAudios: 0,
      },
      mediaNote: '传入 1 段源视频公网 URL，输出时长跟随源视频。',
    })
  }
  if (toolModelName === 'video-upscale') {
    return createVideoToolBase('video-upscale', '视频超分', {
      resolutions: ['720p', '1080p', '2k', '4k'],
      defaultResolution: '1080p',
      minDuration: 5,
      maxDuration: 3600,
      hideDurationControl: true,
      promptOptionalWithMedia: true,
      upscaleModes: ['standard', 'fast', 'cinema', 'paz'],
      defaultUpscaleMode: 'standard',
      upscaleFpsOptions: [0, 30, 60],
      defaultUpscaleFps: 0,
      mediaCaps: {
        firstFrame: 0,
        lastFrame: 0,
        refImages: 0,
        refVideos: 1,
        refAudios: 0,
      },
      mediaNote:
        'PAZ 仅支持 2k/4k 且帧率须为原帧率；Standard 4k 仅支持原帧率。',
    })
  }
  if (toolModelName === 'video-edit') {
    return createVideoToolBase('video-edit', '视频编辑', {
      resolutions: ['480p', '720p', '1080p', '4k'],
      defaultResolution: '720p',
      minDuration: 1,
      maxDuration: 60,
      maxPromptLength: 16000,
      hideDurationControl: true,
      toolEngines: [
        'seedance-2.5-flash',
        'happywan',
        'happywan-prime',
        'seedance-2.5',
      ],
      defaultToolEngine: 'seedance-2.5-flash',
      mediaCaps: {
        firstFrame: 0,
        lastFrame: 0,
        refImages: 0,
        refVideos: 1,
        refAudios: 0,
      },
      mediaNote: '传入 1 段源视频公网 URL 与编辑指令，按所选引擎与分辨率计费。',
    })
  }
  if (toolModelName === 'video-extend') {
    return createVideoToolBase('video-extend', '视频延长', {
      resolutions: ['480p', '720p', '1080p', '4k'],
      defaultResolution: '720p',
      minDuration: 4,
      maxDuration: 30,
      defaultDuration: 10,
      maxPromptLength: 15000,
      toolEngines: ['seedance-2.5-flash', 'seedance-2.5'],
      defaultToolEngine: 'seedance-2.5-flash',
      mediaCaps: {
        firstFrame: 0,
        lastFrame: 0,
        refImages: 30,
        refVideos: 10,
        refAudios: 10,
      },
      mediaNote: '至少提供 1 段源视频公网 URL，续写时长 4–30s。',
    })
  }
  if (normalized === 'relayvsr-upscale') {
    return createVideoToolBase('relayvsr-upscale', 'RelayVSR 视频超分', {
      resolutions: ['720p', '1080p', '2k', '4k'],
      defaultResolution: '1080p',
      minDuration: 1,
      maxDuration: 180,
      promptOptionalWithMedia: true,
      mediaCaps: {
        firstFrame: 0,
        lastFrame: 0,
        refImages: 0,
        refVideos: 1,
        refAudios: 0,
      },
      mediaNote:
        '传入 1 段不超过 1 GB 的源视频公网 URL，填写源视频时长。按秒向上取整，最低计 3 秒。',
    })
  }
  if (normalized === 'minimax-h3-upscale') {
    return createVideoToolBase('minimax-h3-upscale', 'MiniMax H3 视频超分', {
      resolutions: ['480p', '720p', '1080p'],
      defaultResolution: '720p',
      minDuration: 1,
      maxDuration: 180,
      hideDurationControl: true,
      promptOptionalWithMedia: true,
      mediaCaps: {
        firstFrame: 0,
        lastFrame: 0,
        refImages: 0,
        refVideos: 1,
        refAudios: 0,
      },
      mediaNote: '按条计费，传入 1 段源视频公网 URL。',
    })
  }
  if (normalized === 'minimax-h3-motion') {
    return createVideoToolBase('minimax-h3-motion', 'MiniMax H3 动作迁移', {
      resolutions: ['480p', '720p'],
      defaultResolution: '720p',
      minDuration: 2,
      maxDuration: 15,
      defaultDuration: 8,
      maxTotalImages: 1,
      promptOptionalWithMedia: true,
      mediaCaps: {
        firstFrame: 1,
        lastFrame: 0,
        refImages: 1,
        refVideos: 1,
        refAudios: 0,
      },
      mediaNote: '按条计费，需同时提供 1 张目标人物图与 1 段动作驱动视频 URL。',
    })
  }

  // A restricted suffix does not identify which input is restricted. Resolve
  // each variant before applying any narrower administrator declarations.
  const perCall = isPerCallVideoModel(normalized)
  const freeReference = isFreeVideoModel(normalized)
  if (/seedance[-.]?2[-.]?6/.test(normalized)) {
    const flash = normalized.includes('flash')
    const only720 = normalized.includes('720p') || perCall
    const maxRefVideos = flash ? 5 : 10
    const maxTotalMedia = flash ? 20 : 50
    let meteredReferenceResolutions: VideoResolutionOption[] | undefined
    if (publicId === 'seedance-2-6-flash') {
      meteredReferenceResolutions = ['480p', '720p']
    } else if (publicId === 'seedance-2-6') {
      meteredReferenceResolutions = ['720p']
    }
    let resolutions: VideoResolutionOption[] = ['720p', '1080p', '4k']
    if (only720) resolutions = ['720p']
    else if (flash) resolutions = ['480p', '720p', '1080p']
    return createRelayVideoBase(
      flash ? 'seedance-2.6-flash' : 'seedance-2.6',
      flash ? 'Seedance 2.6 Flash' : 'Seedance 2.6',
      {
        resolutions,
        minDuration: 4,
        maxDuration: 30,
        supportsWatermark: !only720,
        limits: {
          maxTotalMedia: only720 ? undefined : maxTotalMedia,
          maxPromptLength: only720 ? undefined : 15000,
          supportsOmniReferenceTaskType: !only720,
          supportsReturnLastFrame: !only720,
          requiresPublicVideoAudioUrls: only720,
          meteredReferenceResolutions,
          refCapMode: only720 && !perCall ? 'output_duration' : undefined,
          maxRefVideoTotalSec: only720 ? undefined : 30,
        },
        mediaCaps: {
          firstFrame: 1,
          lastFrame: 1,
          refImages: flash ? 10 : 30,
          refVideos: perCall ? 0 : maxRefVideos,
          refAudios: flash ? 5 : 10,
        },
      }
    )
  }
  if (normalized.startsWith('happywan')) {
    const prime = normalized.includes('prime')
    return createRelayVideoBase(
      prime ? 'happywan-prime' : 'happywan',
      prime ? 'HappyWan Prime' : 'HappyWan',
      {
        resolutions: ['480p', '720p', '1080p'],
        minDuration: prime ? 4 : 2,
        maxDuration: 45,
        ratios: freeReference ? [...WAN3_RATIOS] : [...GENERIC_RATIOS],
        limits: {
          maxRefVideoTotalSec: freeReference ? 45 : 30,
          maxTotalMedia: freeReference ? undefined : 50,
          audioNeedsVisual: !freeReference,
          exclusiveFrames: !freeReference,
        },
        mediaCaps: {
          firstFrame: 1,
          lastFrame: 1,
          refImages: 50,
          refVideos: 10,
          refAudios: 10,
        },
      }
    )
  }
  if (/^pixverse[-.]?v?7/.test(normalized)) {
    return createRelayVideoBase('pixverse-v7', 'PixVerse v7', {
      resolutions: ['480p', '720p', '1080p', '2k'],
      minDuration: 4,
      maxDuration: 60,
      ratios: [...XAI_RATIOS],
      limits: {
        maxRefVideoTotalSec: 30,
        maxTotalMedia: 40,
        audioNeedsVisual: true,
        exclusiveFrames: true,
      },
      mediaCaps: {
        firstFrame: 1,
        lastFrame: 0,
        refImages: 30,
        refVideos: 5,
        refAudios: 5,
      },
    })
  }
  if (/^kling[-.]?4[-.]?5/.test(normalized)) {
    const draft = normalized.includes('样片') || normalized.includes('draft')
    return createRelayVideoBase(
      draft ? 'kling-4.5-draft' : 'kling-4.5',
      draft ? 'Kling 4.5 样片' : 'Kling 4.5',
      {
        resolutions: draft ? ['480p'] : ['1080p'],
        minDuration: 4,
        maxDuration: 45,
        supportsWatermark: !draft,
        promptOptionalWithMedia: false,
        limits: {
          maxTotalImages: 2,
          maxPromptLength: 22000,
          exclusiveFrames: true,
        },
        mediaCaps: {
          firstFrame: 1,
          lastFrame: 1,
          refImages: 0,
          refVideos: 0,
          refAudios: 0,
        },
      }
    )
  }

  if (useRelayVideo) {
    if (/seedance[-.]?2[-.]?5[-.]?flash/.test(normalized)) {
      const only720 = normalized.includes('720p')
      return createRelayVideoBase('seedance-2.5-flash', 'Seedance 2.5 Flash', {
        resolutions: only720 ? ['720p'] : ['480p', '720p'],
        minDuration: 4,
        maxDuration: 30,
        supportsWatermark: !only720,
        promptOptionalWithMedia: only720,
        limits: {
          exclusiveFrames: !only720,
          supportsReturnLastFrame: !only720,
          withVideo: only720 ? undefined : { refImages: 10, refAudios: 5 },
          maxRefVideoTotalSec: only720 ? undefined : 30,
          requiresPublicVideoAudioUrls: only720,
        },
        mediaCaps: {
          firstFrame: 1,
          lastFrame: 1,
          refImages: only720 ? 10 : 30,
          refVideos: 5,
          refAudios: only720 ? 5 : 10,
        },
      })
    }
    if (/seedance[-.]?2[-.]?5/.test(normalized)) {
      const noFrames = freeReference
      const noVideo = perCall && !freeReference
      const maxPromptLength = perCall ? 15000 : 20000
      let resolutions: VideoResolutionOption[] = ['480p', '720p', '1080p', '4k']
      if (perCall && freeReference) resolutions = ['720p', '1080p']
      else if (noVideo) resolutions = ['720p']
      return createRelayVideoBase('seedance-2.5', 'Seedance 2.5', {
        modes: noFrames ? ['t2v', 'ref2v'] : undefined,
        resolutions,
        minDuration: freeReference && !perCall ? 5 : 4,
        maxDuration: 30,
        defaultDuration: perCall && freeReference ? 4 : 5,
        promptOptionalWithMedia: !freeReference,
        supportsWatermark: !noVideo,
        limits: {
          maxPromptLength: freeReference ? maxPromptLength : undefined,
          supportsOmniReferenceTaskType: !perCall && !freeReference,
          supportsReturnLastFrame: !perCall && !freeReference,
          maxRefVideoTotalSec: noVideo ? undefined : 30,
          requiresPublicVideoAudioUrls: noVideo,
        },
        mediaCaps: {
          firstFrame: noFrames ? 0 : 1,
          lastFrame: noFrames ? 0 : 1,
          refImages: noVideo ? 10 : 30,
          refVideos: noVideo ? 0 : 10,
          refAudios: noVideo ? 5 : 10,
        },
      })
    }
    if (/seedance[-.]?2[-.]?0/.test(normalized)) {
      const fast = normalized.includes('fast')
      const mini = normalized.includes('mini')
      const noFrames = perCall && !mini
      let family: VideoModelFamily = 'seedance-2.0'
      let displayName = 'Seedance 2.0'
      let resolutions: VideoResolutionOption[] = ['480p', '720p', '1080p', '4k']
      if (fast || mini) {
        family = fast ? 'seedance-2.0-fast' : 'seedance-2.0-mini'
        displayName = fast ? 'Seedance 2.0 Fast' : 'Seedance 2.0 Mini'
        resolutions = ['480p', '720p']
      }
      let ratios = GENERIC_RATIOS
      if (noFrames) {
        resolutions = ['720p']
        ratios = fast ? XAI_RATIOS : ['16:9', '9:16', '1:1', '4:3']
      }
      return createRelayVideoBase(family, displayName, {
        modes: noFrames ? ['t2v', 'ref2v'] : undefined,
        ratios,
        defaultDuration: noFrames ? 4 : 5,
        promptOptionalWithMedia: !noFrames,
        resolutions,
        minDuration: 4,
        maxDuration: 15,
        supportsWatermark: !(mini && perCall),
        limits: {
          maxPromptLength: noFrames ? 15000 : undefined,
          maxRefVideoTotalSec: perCall ? undefined : 15,
          requiresPublicVideoAudioUrls: mini && perCall,
        },
        mediaCaps: {
          firstFrame: noFrames ? 0 : 1,
          lastFrame: noFrames ? 0 : 1,
          refImages: 9,
          refVideos: perCall ? 0 : 3,
          refAudios: 3,
        },
      })
    }
    if (/wan[-.]?3(?:\.0|-0)/.test(normalized)) {
      const prime = normalized.includes('prime')
      // A shared anonymous route must accept both decoders. Only a known
      // single route (or Prime) guarantees the smart-duration sentinel.
      const shared =
        !prime &&
        !freeReference &&
        (!hasVideoVariant(pricingModel, 'flat-media-smart', 'relay-808') ||
          hasVideoVariant(pricingModel, 'flat-media-capped', 'relay-chipan'))
      return createRelayVideoBase(
        prime ? 'wan-3.0-prime' : 'wan-3.0',
        prime ? 'Wan 3.0 Prime' : 'Wan 3.0',
        {
          resolutions: ['480p', '720p', '1080p'],
          minDuration: 2,
          maxDuration: 30,
          ratios:
            freeReference && !prime
              ? [...WAN3_RATIOS]
              : [...FIVE_RATIOS, 'adaptive'],
          supportsSmartDuration: !freeReference && !shared,
          supportsWatermark: prime && freeReference,
          limits: {
            maxRefVideoTotalSec: freeReference ? 30 : 15,
            exclusiveFrames: !freeReference,
            refCapMode: shared ? 'min_15_output' : undefined,
            requiresPublicVideoAudioUrls: shared,
          },
          mediaCaps: {
            firstFrame: 1,
            lastFrame: 1,
            refImages: 10,
            refVideos: 5,
            refAudios: 5,
          },
        }
      )
    }
    if (/minimax[-.]?h3/.test(normalized)) {
      const quantized =
        normalized.includes('量化版') || normalized.includes('lite')
      let resolutions: VideoResolutionOption[] = [
        '480p',
        '768p',
        '1080p',
        '2k',
        '4k',
      ]
      if (quantized) resolutions = ['480p', '768p']
      else if (perCall) resolutions = ['768p']
      let ratios = GENERIC_RATIOS
      if (quantized) ratios = XAI_RATIOS
      else if (perCall) ratios = TWO_RATIOS
      const refSeconds = perCall ? 30 : 15
      return createRelayVideoBase(
        'minimax-h3',
        quantized ? 'MiniMax H3 量化版' : 'MiniMax H3',
        {
          modes: ['t2v', 'ref2v'],
          resolutions,
          ratios,
          defaultResolution: '768p',
          minDuration: perCall ? 2 : 4,
          maxDuration: perCall ? 30 : 15,
          allowedDurations: perCall
            ? [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 20, 30]
            : undefined,
          defaultDuration: perCall ? 15 : 4,
          supportsAudio: !perCall,
          supportsWatermark: true,
          supportsPromptExtend: !perCall,
          promptOptionalWithMedia: false,
          limits: {
            maxRefVideoTotalSec: quantized ? undefined : refSeconds,
            maxTotalMedia: quantized || perCall ? undefined : 12,
            requiresMediaForHighRes:
              quantized || perCall ? undefined : ['2k', '4k'],
            h3Templates: perCall,
          },
          mediaCaps: {
            firstFrame: 0,
            lastFrame: 0,
            refImages: 9,
            refVideos: quantized ? 0 : 3,
            refAudios: quantized ? 0 : 3,
          },
        }
      )
    }
    if (/gemini[-.]?omni/.test(normalized)) {
      const isV11 = /omni[-.]?1[-.]?1/.test(normalized)
      return createRelayVideoBase(
        'gemini-omni',
        isV11 ? 'Gemini Omni 1.1 Flash' : 'Gemini Omni 1.2 Flash',
        {
          resolutions: ['360p', '720p', '1080p', '4k'],
          ratios: [...TWO_RATIOS],
          minDuration: 3,
          maxDuration: isV11 ? 10 : 15,
          defaultDuration: 10,
          supportsWatermark: true,
          limits: { maxRefVideoTotalSec: 15, supportsReasoningEffort: !isV11 },
          mediaCaps: {
            firstFrame: 1,
            lastFrame: 0,
            refImages: 14,
            refVideos: 3,
            refAudios: 0,
          },
        }
      )
    }
    if (/grok[-.]?imagine[-.]?video[-.]?1[-.]?5/.test(normalized)) {
      const lite = normalized.includes('lite')
      return createRelayVideoBase(
        'grok-imagine-video-1.5',
        lite ? 'Grok Imagine Video 1.5 Lite' : 'Grok Imagine Video 1.5',
        {
          resolutions: ['480p', '720p', '1080p'],
          minDuration: 4,
          maxDuration: 15,
          supportsWatermark: true,
          defaultResolution: '480p',
          defaultDuration: lite ? 6 : 8,
          ratios: [...XAI_RATIOS, '5:2'],
          limits: { disallowFirstFrameWithRefs: !lite, firstFrameOnly: lite },
          mediaCaps: {
            firstFrame: 1,
            lastFrame: lite ? 0 : 1,
            refImages: lite ? 0 : 14,
            refVideos: 0,
            refAudios: 0,
          },
        }
      )
    }
    if (/magi[-.]?2/.test(normalized)) {
      const noVideo = /^magi[-.]?2-(?:按条-受限|call-novideo)$/.test(normalized)
      return createRelayVideoBase('magi-2', 'MAGI-2', {
        modes: freeReference ? ['t2v', 'ref2v'] : undefined,
        resolutions: ['1080p'],
        minDuration: 4,
        maxDuration: 30,
        supportsWatermark: true,
        limits: { maxRefVideoTotalSec: noVideo ? undefined : 30 },
        mediaCaps: {
          firstFrame: freeReference ? 0 : 1,
          lastFrame: 0,
          refImages: 10,
          refVideos: noVideo ? 0 : 5,
          refAudios: noVideo ? 0 : 5,
        },
      })
    }
    if (normalized.startsWith('muse')) {
      return createRelayVideoBase('muse', 'Muse Video 2', {
        modes: ['t2v', 'ref2v'],
        resolutions: ['720p'],
        minDuration: 4,
        maxDuration: 180,
        supportsWatermark: true,
        limits: { maxRefVideoTotalSec: 30 },
        mediaCaps: {
          firstFrame: 0,
          lastFrame: 0,
          refImages: 20,
          refVideos: 5,
          refAudios: 5,
        },
      })
    }
  }

  if (/seedance[-.]?2[-.]?5[-.]?flash/.test(normalized)) {
    return createSeedanceBase(
      'seedance-2.5-flash',
      'Seedance 2.5 Flash',
      ['480p', '720p', '1080p'],
      30
    )
  }
  if (/seedance[-.]?2[-.]?5(?:\b|-|[^0-9]|$)/.test(normalized)) {
    return createSeedanceBase(
      'seedance-2.5',
      'Seedance 2.5',
      ['480p', '720p', '1080p'],
      30
    )
  }
  if (/seedance[-.]?2[-.]?0[-.]?fast/.test(normalized)) {
    return createSeedanceBase(
      'seedance-2.0-fast',
      'Seedance 2.0 Fast',
      ['480p', '720p'],
      15
    )
  }
  if (/seedance[-.]?2[-.]?0[-.]?mini/.test(normalized)) {
    return createSeedanceBase(
      'seedance-2.0-mini',
      'Seedance 2.0 Mini',
      ['480p', '720p'],
      15
    )
  }
  if (/seedance[-.]?2[-.]?0(?:\b|-|[^0-9]|$)/.test(normalized)) {
    return createSeedanceBase(
      'seedance-2.0',
      'Seedance 2.0',
      ['480p', '720p', '1080p', '4k'],
      15
    )
  }
  if (/seedance[-.]?1[-.]?5/.test(normalized)) {
    return createSeedanceBase(
      'seedance-1.5-pro',
      'Seedance 1.5 Pro',
      ['480p', '720p', '1080p'],
      12,
      {
        modes: ['t2v', 'i2v'],
        mediaCaps: {
          firstFrame: 1,
          lastFrame: 1,
          refImages: 0,
          refVideos: 0,
          refAudios: 0,
        },
        mediaNote: '首尾帧支持首帧与可选尾帧，支持原生音频与智能时长。',
      }
    )
  }
  if (/seedance[-.]?1[-.]?0[-.]?lite[-.]?t2v/.test(normalized)) {
    return createSeedanceBase(
      'seedance-1.0-lite-t2v',
      'Seedance 1.0 Lite T2V',
      ['480p', '720p', '1080p'],
      12,
      {
        modes: ['t2v'],
        supportsSmartDuration: false,
        supportsAudio: false,
        defaultAudio: false,
        mediaCaps: {
          firstFrame: 0,
          lastFrame: 0,
          refImages: 0,
          refVideos: 0,
          refAudios: 0,
        },
        mediaNote: undefined,
      }
    )
  }
  if (/seedance[-.]?1[-.]?0[-.]?lite[-.]?i2v/.test(normalized)) {
    return createSeedanceBase(
      'seedance-1.0-lite-i2v',
      'Seedance 1.0 Lite I2V',
      ['480p', '720p', '1080p'],
      12,
      {
        modes: ['i2v'],
        defaultMode: 'i2v',
        supportsSmartDuration: false,
        supportsAudio: false,
        defaultAudio: false,
        mediaCaps: {
          firstFrame: 1,
          lastFrame: 1,
          refImages: 0,
          refVideos: 0,
          refAudios: 0,
        },
        mediaNote: '首尾帧支持首帧与可选尾帧（公网图片 URL）。',
      }
    )
  }
  if (/seedance[-.]?1[-.]?0(?:\b|-|[^0-9]|$)/.test(normalized)) {
    return createSeedanceBase(
      'seedance-1.0',
      'Seedance 1.0',
      ['480p', '720p', '1080p'],
      12,
      {
        modes: ['t2v', 'i2v'],
        supportsSmartDuration: false,
        supportsAudio: false,
        defaultAudio: false,
        mediaCaps: {
          firstFrame: 1,
          lastFrame: 1,
          refImages: 0,
          refVideos: 0,
          refAudios: 0,
        },
        mediaNote: '首尾帧支持首帧与可选尾帧（公网图片 URL）。',
      }
    )
  }
  if (/seedance/.test(normalized)) {
    return createSeedanceBase(
      'seedance-2.5',
      'Seedance',
      ['480p', '720p', '1080p'],
      30
    )
  }
  if (/wan[-.]?3(?:\.0|-0)?(?:[-.]?video)?[-.]?prime/.test(normalized)) {
    return createWan3Base('wan-3.0-prime', 'Wan 3.0 Prime')
  }
  if (/wan[-.]?3(?:\.0|-0)(?:[-.]?video)?(?:\b|-|[^0-9]|$)/.test(normalized)) {
    return createWan3Base('wan-3.0', 'Wan 3.0')
  }
  if (/wan[-.]?2[-.]?7[-.]?t2v/.test(normalized)) {
    return createWanLegacyBase('wan-2.7-t2v', 'Wan 2.7 T2V', {
      modes: ['t2v'],
      resolutions: ['720P', '1080P'],
      defaultResolution: '1080P',
      ratios: [...FIVE_RATIOS],
      minDuration: 2,
      maxDuration: 15,
      supportsShotType: true,
    })
  }
  if (/wan[-.]?2[-.]?7[-.]?i2v/.test(normalized)) {
    return createWanLegacyBase('wan-2.7-i2v', 'Wan 2.7 I2V', {
      modes: ['i2v'],
      resolutions: ['720P', '1080P'],
      defaultResolution: '1080P',
      minDuration: 2,
      maxDuration: 15,
      supportsShotType: true,
      mediaCaps: {
        firstFrame: 1,
        lastFrame: 1,
        refImages: 0,
        refVideos: 0,
        refAudios: 0,
      },
      mediaNote:
        '支持首帧（必填）与可选尾帧（公网图片 URL），画幅跟随首帧图片。',
    })
  }
  if (/wan[-.]?2[-.]?6[-.]?t2v[-.]?us/.test(normalized)) {
    return createWanLegacyBase('wan-2.6-t2v', 'Wan 2.6 T2V US', {
      modes: ['t2v'],
      resolutions: ['720P', '1080P'],
      defaultResolution: '1080P',
      ratios: [...FIVE_RATIOS],
      allowedDurations: [5, 10, 15],
      supportsShotType: true,
    })
  }
  if (/wan[-.]?2[-.]?6[-.]?t2v/.test(normalized)) {
    return createWanLegacyBase('wan-2.6-t2v', 'Wan 2.6 T2V', {
      modes: ['t2v'],
      resolutions: ['720P', '1080P'],
      defaultResolution: '1080P',
      ratios: [...FIVE_RATIOS],
      minDuration: 2,
      maxDuration: 15,
      supportsShotType: true,
    })
  }
  if (/wan[-.]?2[-.]?6[-.]?i2v[-.]?flash/.test(normalized)) {
    return createWanLegacyBase('wan-2.6-i2v', 'Wan 2.6 I2V Flash', {
      modes: ['i2v'],
      resolutions: ['720P', '1080P'],
      defaultResolution: '1080P',
      minDuration: 2,
      maxDuration: 15,
      supportsAudio: true,
      supportsShotType: true,
      mediaCaps: {
        firstFrame: 1,
        lastFrame: 0,
        refImages: 0,
        refVideos: 0,
        refAudios: 0,
      },
      mediaNote: '支持 1 张首帧图（公网 URL）与原生音频生成，画幅跟随首帧。',
    })
  }
  if (/wan[-.]?2[-.]?6[-.]?i2v[-.]?us/.test(normalized)) {
    return createWanLegacyBase('wan-2.6-i2v', 'Wan 2.6 I2V US', {
      modes: ['i2v'],
      resolutions: ['720P', '1080P'],
      defaultResolution: '1080P',
      allowedDurations: [5, 10, 15],
      supportsShotType: true,
      mediaCaps: {
        firstFrame: 1,
        lastFrame: 0,
        refImages: 0,
        refVideos: 0,
        refAudios: 0,
      },
      mediaNote: '支持 1 张首帧图（公网 URL），时长可选 5s / 10s / 15s。',
    })
  }
  if (/wan[-.]?2[-.]?6[-.]?i2v/.test(normalized)) {
    return createWanLegacyBase('wan-2.6-i2v', 'Wan 2.6 I2V', {
      modes: ['i2v'],
      resolutions: ['720P', '1080P'],
      defaultResolution: '1080P',
      minDuration: 2,
      maxDuration: 15,
      supportsShotType: true,
      mediaCaps: {
        firstFrame: 1,
        lastFrame: 0,
        refImages: 0,
        refVideos: 0,
        refAudios: 0,
      },
      mediaNote: '支持 1 张首帧图（公网 URL），画幅跟随首帧。',
    })
  }
  if (/wan[-.]?2[-.]?5[-.]?t2v/.test(normalized)) {
    return createWanLegacyBase('wan-2.5-t2v', 'Wan 2.5 T2V', {
      modes: ['t2v'],
      resolutions: ['480P', '720P', '1080P'],
      defaultResolution: '1080P',
      ratios: [...FIVE_RATIOS],
      allowedDurations: [5, 10],
    })
  }
  if (/wan[-.]?2[-.]?5[-.]?i2v/.test(normalized)) {
    return createWanLegacyBase('wan-2.5-i2v', 'Wan 2.5 I2V', {
      modes: ['i2v'],
      resolutions: ['480P', '720P', '1080P'],
      defaultResolution: '1080P',
      allowedDurations: [5, 10],
      mediaCaps: {
        firstFrame: 1,
        lastFrame: 0,
        refImages: 0,
        refVideos: 0,
        refAudios: 0,
      },
      mediaNote: '支持 1 张首帧图（公网 URL），时长可选 5s / 10s。',
    })
  }
  if (/wan[-.]?2[-.]?2[-.]?t2v/.test(normalized)) {
    return createWanLegacyBase('wan-2.2-t2v', 'Wan 2.2 T2V', {
      modes: ['t2v'],
      resolutions: ['480P', '1080P'],
      defaultResolution: '1080P',
      ratios: [...FIVE_RATIOS],
      allowedDurations: [5],
    })
  }
  if (/wan[-.]?2[-.]?2[-.]?kf2v/.test(normalized)) {
    return createWanLegacyBase('wan-2.2-kf2v', 'Wan 2.2 KF2V', {
      modes: ['i2v'],
      resolutions: ['480P', '720P', '1080P'],
      defaultResolution: '720P',
      allowedDurations: [5],
      mediaCaps: {
        firstFrame: 1,
        lastFrame: 1,
        refImages: 0,
        refVideos: 0,
        refAudios: 0,
      },
      mediaNote: '支持首帧图（必填）与可选尾帧图（公网 URL），固定 5 秒。',
    })
  }
  if (/wan[-.]?2[-.]?2[-.]?s2v/.test(normalized)) return WAN_SPEECH_BASE
  if (/wan[-.]?2[-.]?2[-.]?i2v[-.]?flash/.test(normalized)) {
    return createWanLegacyBase('wan-2.2-i2v', 'Wan 2.2 I2V Flash', {
      modes: ['i2v'],
      resolutions: ['480P', '720P', '1080P'],
      defaultResolution: '720P',
      allowedDurations: [5],
      mediaCaps: {
        firstFrame: 1,
        lastFrame: 0,
        refImages: 0,
        refVideos: 0,
        refAudios: 0,
      },
      mediaNote: '支持 1 张首帧图（公网 URL），固定 5 秒。',
    })
  }
  if (/wan[-.]?2[-.]?2[-.]?i2v/.test(normalized)) {
    return createWanLegacyBase('wan-2.2-i2v', 'Wan 2.2 I2V', {
      modes: ['i2v'],
      resolutions: ['480P', '1080P'],
      defaultResolution: '1080P',
      allowedDurations: [5],
      mediaCaps: {
        firstFrame: 1,
        lastFrame: 0,
        refImages: 0,
        refVideos: 0,
        refAudios: 0,
      },
      mediaNote: '支持 1 张首帧图（公网 URL），固定 5 秒。',
    })
  }
  if (/wanx?[-.]?2[-.]?1[-.]?t2v[-.]?turbo/.test(normalized)) {
    return createWanLegacyBase('wanx-2.1-t2v', 'Wanx 2.1 T2V Turbo', {
      modes: ['t2v'],
      resolutions: ['480P', '720P'],
      defaultResolution: '720P',
      ratios: [...FIVE_RATIOS],
      allowedDurations: [5],
    })
  }
  if (/wanx?[-.]?2[-.]?1[-.]?t2v/.test(normalized)) {
    return createWanLegacyBase('wanx-2.1-t2v', 'Wanx 2.1 T2V', {
      modes: ['t2v'],
      resolutions: ['720P'],
      defaultResolution: '720P',
      ratios: [...FIVE_RATIOS],
      allowedDurations: [5],
    })
  }
  if (/wanx?[-.]?2[-.]?1[-.]?i2v[-.]?turbo/.test(normalized)) {
    return createWanLegacyBase('wanx-2.1-i2v', 'Wanx 2.1 I2V Turbo', {
      modes: ['i2v'],
      resolutions: ['480P', '720P'],
      defaultResolution: '720P',
      allowedDurations: [3, 4, 5],
      defaultDuration: 5,
      mediaCaps: {
        firstFrame: 1,
        lastFrame: 0,
        refImages: 0,
        refVideos: 0,
        refAudios: 0,
      },
      mediaNote: '支持 1 张首帧图（公网 URL），时长可选 3s / 4s / 5s。',
    })
  }
  if (/wanx?[-.]?2[-.]?1[-.]?i2v/.test(normalized)) {
    return createWanLegacyBase('wanx-2.1-i2v', 'Wanx 2.1 I2V', {
      modes: ['i2v'],
      resolutions: ['720P'],
      defaultResolution: '720P',
      allowedDurations: [5],
      mediaCaps: {
        firstFrame: 1,
        lastFrame: 0,
        refImages: 0,
        refVideos: 0,
        refAudios: 0,
      },
      mediaNote: '支持 1 张首帧图（公网 URL），固定 5 秒。',
    })
  }
  if (/sora[-.]?2[-.]?pro/.test(normalized)) {
    return createSoraBase('sora-2-pro', 'Sora 2 Pro', ['720p', '1080p'])
  }
  if (/^sora(?:[-.]?2(?:\b|-|[^0-9]|$)|$|-)/.test(normalized)) {
    return createSoraBase('sora-2', 'Sora 2', ['720p'])
  }
  if (/gemini[-.]?omni[-.]?1[-.]?2/.test(normalized)) {
    return createGeminiOmniBase(15)
  }
  if (/gemini[-.]?omni/.test(normalized)) {
    return createGeminiOmniBase(10)
  }
  if (/veo[-.]?3[-.]?1/.test(normalized)) {
    return createVeoBase('veo-3.1', 'Veo 3.1', ['720p', '1080p', '4k'])
  }
  if (/veo[-.]?3(?:[-.]?0)?(?:\b|-|[^0-9]|$)/.test(normalized)) {
    return createVeoBase('veo-3.0', 'Veo 3.0', ['720p', '1080p'])
  }
  if (/veo[-.]?2/.test(normalized)) {
    return createVeoBase('veo-2.0', 'Veo 2.0', ['720p'])
  }
  if (/kling[-.]?4(?:[-.]?0)?(?:\b|-|[^0-9]|$)/.test(normalized)) {
    return cloneBaseProfile(KLING4_BASE)
  }
  if (/kling[-.]?v?3(?:\b|-|[^0-9]|$)/.test(normalized)) {
    return createKlingBase('kling-v3', 'Kling v3', {
      qualityModes: ['std', 'pro', '4k'],
      minDuration: 3,
      maxDuration: 15,
      supportsAudio: true,
    })
  }
  if (/kling[-.]?v?2[-.]?6/.test(normalized)) {
    return createKlingBase('kling-v2.6', 'Kling v2.6', {
      qualityModes: ['std', 'pro'],
      minDuration: 5,
      maxDuration: 10,
      allowedDurations: [5, 10],
      supportsAudio: true,
    })
  }
  if (/kling[-.]?v?2[-.]?5/.test(normalized)) {
    return createKlingBase('kling-v2.5', 'Kling v2.5 Turbo', {
      qualityModes: ['std', 'pro'],
      minDuration: 5,
      maxDuration: 10,
      allowedDurations: [5, 10],
      supportsAudio: false,
    })
  }
  if (/kling/.test(normalized)) {
    return createKlingBase('kling-legacy', 'Kling', {
      qualityModes: ['std', 'pro'],
      minDuration: 5,
      maxDuration: 10,
      allowedDurations: [5, 10],
      supportsAudio: false,
    })
  }
  if (/vidu[-.]?q4/.test(normalized)) {
    return createViduBase('vidu-q4', 'Vidu Q4', {
      modes: ['i2v', 'ref2v'],
      resolutions: ['540p', '720p', '1080p', '2K', '4K'],
      minDuration: 3,
      maxDuration: 16,
      supportsAudio: true,
      mediaCaps: {
        firstFrame: 1,
        lastFrame: 0,
        refImages: 7,
        refVideos: 0,
        refAudios: 0,
      },
      mediaNote: '首尾帧仅支持 1 张首帧图；参考生成支持最多 7 张参考图。',
    })
  }
  if (/vidu[-.]?q3[-.]?pro[-.]?fast/.test(normalized)) {
    return createViduBase('vidu-q3', 'Vidu Q3 Pro Fast', {
      modes: ['i2v'],
      resolutions: ['720p', '1080p'],
      minDuration: 1,
      maxDuration: 16,
      supportsAudio: true,
      mediaCaps: {
        firstFrame: 1,
        lastFrame: 1,
        refImages: 0,
        refVideos: 0,
        refAudios: 0,
      },
      mediaNote: '支持首帧（1 张）或首尾帧（2 张）生成。',
    })
  }
  if (/vidu[-.]?q3[-.]?pro/.test(normalized)) {
    return createViduBase('vidu-q3', 'Vidu Q3 Pro', {
      modes: ['t2v', 'i2v'],
      resolutions: ['540p', '720p', '1080p'],
      minDuration: 1,
      maxDuration: 16,
      supportsAudio: true,
      mediaCaps: {
        firstFrame: 1,
        lastFrame: 1,
        refImages: 0,
        refVideos: 0,
        refAudios: 0,
      },
      mediaNote: '首尾帧支持首帧与可选尾帧。',
    })
  }
  if (/vidu[-.]?q3[-.]?turbo/.test(normalized)) {
    return createViduBase('vidu-q3', 'Vidu Q3 Turbo', {
      modes: ['t2v', 'i2v', 'ref2v'],
      resolutions: ['540p', '720p', '1080p'],
      minDuration: 1,
      maxDuration: 16,
      supportsAudio: true,
      mediaCaps: {
        firstFrame: 1,
        lastFrame: 1,
        refImages: 7,
        refVideos: 0,
        refAudios: 0,
      },
      mediaNote:
        '首尾帧支持首帧与可选尾帧；参考生成支持最多 7 张参考图（3–16s）。',
    })
  }
  if (/vidu[-.]?q3[-.]?drama/.test(normalized)) {
    return createViduBase('vidu-q3', 'Vidu Q3 Drama', {
      modes: ['ref2v'],
      resolutions: ['720p', '1080p'],
      defaultResolution: '1080p',
      minDuration: 2,
      maxDuration: 16,
      defaultDuration: 8,
      supportsAudio: true,
      mediaCaps: {
        firstFrame: 0,
        lastFrame: 0,
        refImages: 7,
        refVideos: 0,
        refAudios: 0,
      },
      mediaNote: '参考生成支持最多 7 张参考图。',
    })
  }
  if (/vidu[-.]?q3[-.]?(?:mix|ad)/.test(normalized)) {
    return createViduBase('vidu-q3', 'Vidu Q3', {
      modes: ['ref2v'],
      resolutions: ['720p', '1080p'],
      minDuration: 3,
      maxDuration: 15,
      supportsAudio: true,
      mediaCaps: {
        firstFrame: 0,
        lastFrame: 0,
        refImages: 7,
        refVideos: 0,
        refAudios: 0,
      },
      mediaNote: '参考生成支持最多 7 张参考图。',
    })
  }
  if (/vidu[-.]?q3/.test(normalized)) {
    return createViduBase('vidu-q3', 'Vidu Q3', {
      modes: ['ref2v'],
      resolutions: ['540p', '720p', '1080p'],
      minDuration: 3,
      maxDuration: 16,
      supportsAudio: true,
      mediaCaps: {
        firstFrame: 0,
        lastFrame: 0,
        refImages: 7,
        refVideos: 0,
        refAudios: 0,
      },
      mediaNote: '参考生成支持最多 7 张参考图。',
    })
  }
  if (/vidu[-.]?q2[-.]?pro[-.]?fast/.test(normalized)) {
    return createViduBase('vidu-q2', 'Vidu Q2 Pro Fast', {
      modes: ['i2v'],
      resolutions: ['720p', '1080p'],
      minDuration: 1,
      maxDuration: 10,
      mediaCaps: {
        firstFrame: 1,
        lastFrame: 1,
        refImages: 0,
        refVideos: 0,
        refAudios: 0,
      },
      mediaNote: '首尾帧支持首帧与可选尾帧。',
    })
  }
  if (/vidu[-.]?q2[-.]?pro/.test(normalized)) {
    return createViduBase('vidu-q2', 'Vidu Q2 Pro', {
      modes: ['i2v', 'ref2v'],
      resolutions: ['360p', '540p', '720p', '1080p'],
      minDuration: 1,
      maxDuration: 10,
      mediaCaps: {
        firstFrame: 1,
        lastFrame: 1,
        refImages: 7,
        refVideos: 0,
        refAudios: 0,
      },
      mediaNote: '首尾帧支持首帧与可选尾帧；参考生成支持最多 7 张参考图。',
    })
  }
  if (/vidu[-.]?q2[-.]?turbo/.test(normalized)) {
    return createViduBase('vidu-q2', 'Vidu Q2 Turbo', {
      modes: ['i2v'],
      resolutions: ['360p', '540p', '720p', '1080p'],
      minDuration: 1,
      maxDuration: 10,
      mediaCaps: {
        firstFrame: 1,
        lastFrame: 1,
        refImages: 0,
        refVideos: 0,
        refAudios: 0,
      },
      mediaNote: '首尾帧支持首帧与可选尾帧。',
    })
  }
  if (/vidu[-.]?q2/.test(normalized)) {
    return createViduBase('vidu-q2', 'Vidu Q2', {
      modes: ['t2v', 'ref2v'],
      resolutions: ['540p', '720p', '1080p'],
      minDuration: 1,
      maxDuration: 10,
      mediaCaps: {
        firstFrame: 0,
        lastFrame: 0,
        refImages: 7,
        refVideos: 0,
        refAudios: 0,
      },
      mediaNote: '参考生成支持最多 7 张参考图。',
    })
  }
  if (/vidu[-.]?q1[-.]?classic/.test(normalized)) {
    return createViduBase('vidu-q1', 'Vidu Q1 Classic', {
      modes: ['i2v'],
      resolutions: ['1080p'],
      defaultResolution: '1080p',
      minDuration: 5,
      maxDuration: 5,
      allowedDurations: [5],
      mediaCaps: {
        firstFrame: 1,
        lastFrame: 1,
        refImages: 0,
        refVideos: 0,
        refAudios: 0,
      },
      mediaNote: '首尾帧支持首帧与可选尾帧，固定 1080p / 5s。',
    })
  }
  if (/vidu[-.]?q1/.test(normalized)) {
    return createViduBase('vidu-q1', 'Vidu Q1', {
      modes: ['t2v', 'i2v', 'ref2v'],
      resolutions: ['1080p'],
      defaultResolution: '1080p',
      minDuration: 5,
      maxDuration: 5,
      allowedDurations: [5],
      mediaCaps: {
        firstFrame: 1,
        lastFrame: 1,
        refImages: 7,
        refVideos: 0,
        refAudios: 0,
      },
      mediaNote:
        '固定 1080p / 5s；首尾帧支持首帧与可选尾帧，参考生成最多 7 张图。',
    })
  }
  if (/vidu[-.]?2(?:[-.]?0)?(?:\b|-|[^0-9]|$)/.test(normalized)) {
    return createViduBase('vidu-2.0', 'Vidu 2.0', {
      modes: ['i2v', 'ref2v'],
      resolutions: ['360p', '720p', '1080p'],
      minDuration: 4,
      maxDuration: 8,
      defaultDuration: 4,
      allowedDurations: [4, 8],
      mediaCaps: {
        firstFrame: 1,
        lastFrame: 1,
        refImages: 7,
        refVideos: 0,
        refAudios: 0,
      },
      mediaNote: '8 秒仅支持 720p；参考生成模式固定 4 秒（360p / 720p）。',
    })
  }
  if (/vidu/.test(normalized)) {
    return createViduBase('vidu-2.0', 'Vidu', {
      modes: ['t2v', 'i2v', 'ref2v'],
      resolutions: ['360p', '720p', '1080p'],
      minDuration: 4,
      maxDuration: 8,
      defaultDuration: 4,
      allowedDurations: [4, 8],
      mediaCaps: {
        firstFrame: 1,
        lastFrame: 1,
        refImages: 7,
        refVideos: 0,
        refAudios: 0,
      },
      mediaNote: '8 秒仅支持 720p。',
    })
  }
  if (/minimax[-.]?h3[-.]?max/.test(normalized)) {
    return createHailuoH3Base(
      'minimax-h3-max',
      'MiniMax H3 Max',
      ['480P', '768P'],
      5
    )
  }
  if (/minimax[-.]?h3(?:\b|-|[^0-9]|$)/.test(normalized)) {
    return createHailuoH3Base('minimax-h3', 'MiniMax H3', ['768P', '2K'], 4)
  }
  if (/hailuo[-.]?2[-.]?3[-.]?fast/.test(normalized)) {
    return createHailuoV1Base('hailuo-2.3-fast', 'MiniMax Hailuo 2.3 Fast', {
      modes: ['i2v'],
      resolutions: ['768P', '1080P'],
      defaultResolution: '768P',
      allowedDurations: [6, 10],
      mediaCaps: {
        firstFrame: 1,
        lastFrame: 0,
        refImages: 0,
        refVideos: 0,
        refAudios: 0,
      },
      mediaNote: '仅支持首尾帧模式（1 张首帧图）；10 秒仅支持 768P。',
    })
  }
  if (/hailuo[-.]?2[-.]?3/.test(normalized)) {
    return createHailuoV1Base('hailuo-2.3', 'MiniMax Hailuo 2.3', {
      modes: ['t2v', 'i2v'],
      resolutions: ['768P', '1080P'],
      defaultResolution: '768P',
      allowedDurations: [6, 10],
      mediaCaps: {
        firstFrame: 1,
        lastFrame: 0,
        refImages: 0,
        refVideos: 0,
        refAudios: 0,
      },
      mediaNote: '首尾帧仅支持 1 张首帧图；10 秒仅支持 768P。',
    })
  }
  if (/hailuo[-.]?0?2(?:\b|-|[^0-9]|$)/.test(normalized)) {
    return createHailuoV1Base('hailuo-02', 'MiniMax Hailuo 02', {
      modes: ['t2v', 'i2v'],
      resolutions: ['512P', '768P', '1080P'],
      defaultResolution: '768P',
      allowedDurations: [6, 10],
      mediaCaps: {
        firstFrame: 1,
        lastFrame: 1,
        refImages: 0,
        refVideos: 0,
        refAudios: 0,
      },
      mediaNote: '512P 仅限单首帧生成；10 秒不支持 1080P。',
    })
  }
  if (/^(?:minimax-)?t2v[-.]?01/.test(normalized)) {
    return createHailuoV1Base('hailuo-01', 'MiniMax T2V-01', {
      modes: ['t2v'],
      resolutions: ['720P'],
      defaultResolution: '720P',
      allowedDurations: [6],
      mediaCaps: {
        firstFrame: 0,
        lastFrame: 0,
        refImages: 0,
        refVideos: 0,
        refAudios: 0,
      },
    })
  }
  if (/^(?:minimax-)?i2v[-.]?01/.test(normalized)) {
    return createHailuoV1Base('hailuo-01', 'MiniMax I2V-01', {
      modes: ['i2v'],
      resolutions: ['720P'],
      defaultResolution: '720P',
      allowedDurations: [6],
      mediaCaps: {
        firstFrame: 1,
        lastFrame: 0,
        refImages: 0,
        refVideos: 0,
        refAudios: 0,
      },
      mediaNote: '支持 1 张首帧图，固定 720P / 6 秒。',
    })
  }
  if (/^(?:minimax-)?s2v[-.]?01/.test(normalized)) {
    return createHailuoV1Base('hailuo-01', 'MiniMax S2V-01', {
      modes: ['ref2v'],
      resolutions: ['720P'],
      defaultResolution: '720P',
      allowedDurations: [6],
      mediaCaps: {
        firstFrame: 0,
        lastFrame: 0,
        refImages: 1,
        refVideos: 0,
        refAudios: 0,
      },
      mediaNote: '主体参考生成支持 1 张人物参考图，固定 720P / 6 秒。',
    })
  }
  if (/hailuo/.test(normalized)) {
    return createHailuoV1Base('hailuo-2.3', 'MiniMax Hailuo', {
      modes: ['t2v', 'i2v'],
      resolutions: ['768P', '1080P'],
      defaultResolution: '768P',
      allowedDurations: [6, 10],
      mediaCaps: {
        firstFrame: 1,
        lastFrame: 0,
        refImages: 0,
        refVideos: 0,
        refAudios: 0,
      },
    })
  }
  if (/grok[-.]?imagine[-.]?video[-.]?1[-.]?5/.test(normalized)) {
    return createXaiBase(
      'grok-imagine-video-1.5',
      'Grok Imagine Video 1.5',
      ['480p', '720p', '1080p'],
      '720p'
    )
  }
  if (/grok[-.]?imagine[-.]?video/.test(normalized)) {
    return createXaiBase(
      'grok-imagine-video',
      'Grok Imagine Video',
      ['480p', '720p'],
      '480p'
    )
  }
  if (/jimeng.*(?:v30|3[-.]?0)/.test(normalized)) {
    let fixedRes: VideoResolutionOption[] = []
    if (normalized.includes('1080p')) fixedRes = ['1080p']
    else if (normalized.includes('720p')) fixedRes = ['720p']
    return createJimengBase('jimeng-3.0', '即梦视频 3.0', fixedRes)
  }
  if (/jimeng/.test(normalized)) {
    return createJimengBase('jimeng-2.0', '即梦视频', [])
  }
  if (/magi[-.]?2(?:\b|-|[^0-9]|$)/.test(normalized)) {
    return cloneBaseProfile(MAGI2_BASE)
  }
  if (/^muse(?:$|-video|-v\d|-\d)/.test(normalized)) {
    return cloneBaseProfile(MUSE_BASE)
  }
  if (/^taco[-.]?2(?:[-.]?0)?(?:\b|-|[^0-9]|$)/.test(normalized)) {
    return cloneBaseProfile(TACO_2_BASE)
  }

  return (
    matchPluginFallbackProfile(pricingModel) ?? cloneBaseProfile(GENERIC_BASE)
  )
}

const VIDEO_TASK_MODE_ORDER: readonly VideoTaskMode[] = ['ref2v', 't2v', 'i2v']

export function orderVideoTaskModes(
  modes: readonly VideoTaskMode[]
): VideoTaskMode[] {
  const unique = new Set(modes)
  return VIDEO_TASK_MODE_ORDER.filter((mode) => unique.has(mode))
}

function resolveDefaultVideoTaskMode(
  modes: readonly VideoTaskMode[]
): VideoTaskMode {
  if (modes.includes('ref2v')) return 'ref2v'
  if (modes.includes('t2v')) return 't2v'
  return modes[0] ?? 't2v'
}

function cloneBaseProfile(base: BaseVideoProfile): BaseVideoProfile {
  const modes = orderVideoTaskModes(base.modes)
  return {
    ...base,
    modes,
    defaultMode: resolveDefaultVideoTaskMode(modes),
    resolutions: [...base.resolutions],
    qualityModes: base.qualityModes ? [...base.qualityModes] : undefined,
    ratios: [...base.ratios],
    allowedDurations: base.allowedDurations
      ? [...base.allowedDurations]
      : undefined,
    toolEngines: base.toolEngines ? [...base.toolEngines] : undefined,
    upscaleModes: base.upscaleModes ? [...base.upscaleModes] : undefined,
    upscaleFpsOptions: base.upscaleFpsOptions
      ? [...base.upscaleFpsOptions]
      : undefined,
    mediaCaps: { ...base.mediaCaps },
  }
}

function formatResolutionForProtocol(
  resolution: string,
  protocol: VideoModelProtocol
): VideoResolutionOption | undefined {
  const lower = resolution.trim().toLowerCase()
  const upperP =
    protocol === 'wan3' ||
    protocol === 'wan' ||
    protocol === 'hailuo-h3' ||
    protocol === 'hailuo-v1'
  const upperK =
    protocol === 'vidu' || protocol === 'hailuo-h3' || protocol === 'taco'
  if (lower === '360p') return '360p'
  if (lower === '480p') return upperP ? '480P' : '480p'
  if (lower === '512p') return upperP ? '512P' : '512p'
  if (lower === '540p') return '540p'
  if (lower === '720p') return upperP ? '720P' : '720p'
  if (lower === '768p') return upperP ? '768P' : '768p'
  if (lower === '1080p') return upperP ? '1080P' : '1080p'
  if (lower === '2k') return upperK ? '2K' : '2k'
  if (lower === '4k') return upperK ? '4K' : '4k'
  return undefined
}

function intersectResolutions(
  current: VideoResolutionOption[],
  allowed: string[],
  protocol: VideoModelProtocol
): VideoResolutionOption[] {
  const allowedLower = new Set(allowed.map((item) => item.trim().toLowerCase()))
  const matched = current.filter((item) => allowedLower.has(item.toLowerCase()))
  if (matched.length > 0) return matched
  if (protocol === 'relay-video' || protocol === 'video-tool') return current
  const mapped: VideoResolutionOption[] = []
  for (const item of allowed) {
    const formatted = formatResolutionForProtocol(item, protocol)
    if (formatted && !mapped.includes(formatted)) mapped.push(formatted)
  }
  return mapped.length > 0 ? mapped : current
}

function getModeShortLabel(mode: VideoTaskMode): string {
  if (mode === 't2v') return '文生视频'
  if (mode === 'i2v') return '首尾帧'
  return '参考生成'
}

function buildRestrictionBadges(
  base: BaseVideoProfile,
  narrowed: BaseVideoProfile
): string[] {
  const badges: string[] = []

  const modesChanged =
    narrowed.modes.length < base.modes.length ||
    narrowed.modes.some((mode) => !base.modes.includes(mode))
  if (modesChanged) {
    badges.push(
      `仅${narrowed.modes.map((mode) => getModeShortLabel(mode)).join('/')}`
    )
  }

  const resChanged =
    narrowed.resolutions.length < base.resolutions.length ||
    narrowed.resolutions.some(
      (res) =>
        !base.resolutions.some(
          (baseRes) => baseRes.toLowerCase() === res.toLowerCase()
        )
    )
  if (resChanged) {
    badges.push(`仅支持 ${narrowed.resolutions.join('/')}`)
  }

  const ratiosChanged =
    narrowed.ratios.length !== base.ratios.length ||
    narrowed.ratios.some((ratio) => !base.ratios.includes(ratio))
  if (ratiosChanged) {
    badges.push(
      narrowed.ratios.length <= 3
        ? `画幅 ${narrowed.ratios.join('/')}`
        : `画幅限 ${narrowed.ratios.length} 档`
    )
  }

  if (
    narrowed.minDuration !== base.minDuration ||
    narrowed.maxDuration !== base.maxDuration
  ) {
    badges.push(
      narrowed.minDuration === narrowed.maxDuration
        ? `时长固定 ${narrowed.minDuration}s`
        : `时长 ${narrowed.minDuration}-${narrowed.maxDuration}s`
    )
  }

  if (base.supportsSmartDuration && !narrowed.supportsSmartDuration) {
    badges.push('不支持智能时长')
  }

  if (base.supportsAudio && !narrowed.supportsAudio) {
    badges.push('不支持音频生成')
  }

  if (base.supportsCameraFixed && !narrowed.supportsCameraFixed) {
    badges.push('不支持固定镜头')
  }

  if (narrowed.mediaCaps.refImages !== base.mediaCaps.refImages) {
    badges.push(
      narrowed.mediaCaps.refImages === 0
        ? '不支持参考图'
        : `参考图≤${narrowed.mediaCaps.refImages}`
    )
  }

  if (narrowed.mediaCaps.refVideos !== base.mediaCaps.refVideos) {
    badges.push(
      narrowed.mediaCaps.refVideos === 0
        ? '不支持参考视频'
        : `参考视频≤${narrowed.mediaCaps.refVideos}`
    )
  }

  if (narrowed.mediaCaps.refAudios !== base.mediaCaps.refAudios) {
    badges.push(
      narrowed.mediaCaps.refAudios === 0
        ? '不支持参考音频'
        : `参考音频≤${narrowed.mediaCaps.refAudios}`
    )
  }

  return badges
}

function hasAnyRefCapability(caps: VideoMediaCaps): boolean {
  return caps.refImages > 0 || caps.refVideos > 0 || caps.refAudios > 0
}

function applyConstraintsToProfile(
  profile: BaseVideoProfile,
  constraints: VideoModelConstraints
): void {
  const bounded =
    profile.protocol === 'relay-video' || profile.protocol === 'video-tool'
  if (constraints.modes?.length) {
    const modes = constraints.modes.filter(
      (mode) => !bounded || profile.modes.includes(mode)
    )
    // Older catalogs label reference-only image inputs as i2v. Translate
    // that slot only when a positive reference count was also declared.
    if (
      bounded &&
      constraints.modes.includes('i2v') &&
      !profile.modes.includes('i2v') &&
      profile.modes.includes('ref2v') &&
      !modes.includes('ref2v') &&
      (constraints.maxRefImages ?? 0) > 0
    ) {
      modes.push('ref2v')
    }
    if (modes.length) profile.modes = modes
    if (
      !bounded &&
      modes.includes('i2v') &&
      profile.mediaCaps.firstFrame === 0
    ) {
      profile.mediaCaps.firstFrame = 1
    }
  }
  if (constraints.resolutions?.length) {
    if (bounded) {
      profile.resolutions = intersectResolutions(
        profile.resolutions,
        constraints.resolutions,
        profile.protocol
      )
    } else {
      profile.resolutions = constraints.resolutions.flatMap((item) => {
        const formatted = formatResolutionForProtocol(item, profile.protocol)
        return formatted ? [formatted] : []
      })
    }
  }
  if (constraints.ratios?.length) {
    const ratios = constraints.ratios.filter(
      (ratio) => !bounded || profile.ratios.includes(ratio)
    )
    if (ratios.length) profile.ratios = ratios
  }
  if (bounded) {
    const min = Math.max(
      profile.minDuration,
      constraints.minDuration ?? profile.minDuration
    )
    const max = Math.min(
      profile.maxDuration,
      constraints.maxDuration ?? profile.maxDuration
    )
    if (min <= max) {
      profile.minDuration = min
      profile.maxDuration = max
    }
  } else {
    profile.minDuration = constraints.minDuration ?? profile.minDuration
    profile.maxDuration = constraints.maxDuration ?? profile.maxDuration
  }
  if (profile.minDuration > profile.maxDuration) {
    if (
      constraints.minDuration !== undefined &&
      constraints.maxDuration === undefined
    ) {
      profile.maxDuration = profile.minDuration
    } else {
      profile.minDuration = profile.maxDuration
    }
  }
  if (
    profile.allowedDurations &&
    (constraints.minDuration !== undefined ||
      constraints.maxDuration !== undefined)
  ) {
    const filtered = profile.allowedDurations.filter(
      (sec) => sec >= profile.minDuration && sec <= profile.maxDuration
    )
    if (filtered.length || !bounded) {
      profile.allowedDurations = filtered.length > 0 ? filtered : undefined
    }
  }
  for (const [role, max] of [
    ['refImages', constraints.maxRefImages],
    ['refVideos', constraints.maxRefVideos],
    ['refAudios', constraints.maxRefAudios],
  ] as const) {
    if (max !== undefined) {
      profile.mediaCaps[role] = bounded
        ? Math.min(profile.mediaCaps[role], max)
        : max
    }
  }
  if (constraints.disableAudio) {
    profile.supportsAudio = false
    profile.defaultAudio = false
  }
  if (constraints.disableCameraFixed) {
    profile.supportsCameraFixed = false
    profile.defaultCameraFixed = false
  }
  if (constraints.disableSmartDuration) {
    profile.supportsSmartDuration = false
  }
}

function collectBillingUsageSchemas(
  pricingModel?: PricingModel
): BillingUsageSchema[] {
  const schemas: BillingUsageSchema[] = []
  if (pricingModel?.billing_usage_schema) {
    schemas.push(pricingModel.billing_usage_schema)
  }
  for (const variant of pricingModel?.billing_plugin_variants ?? []) {
    if (variant.billing_usage_schema) {
      schemas.push(variant.billing_usage_schema)
    }
  }
  return schemas
}

function hasVideoVariant(
  pricingModel: PricingModel | undefined,
  profile: string,
  legacyKey: string
): boolean {
  const shape = singleVideoProfile(pricingModel)
  if (shape) return shape === profile
  return Boolean(
    pricingModel?.billing_plugin_variants?.some(
      (variant) =>
        variant.video_profile === profile ||
        variant.plugin_key.trim().toLowerCase() === legacyKey
    )
  )
}

function applyVideoContract(
  profile: BaseVideoProfile,
  caps: ModelCapabilities
): void {
  if (caps.modes) {
    const modes: VideoTaskMode[] = []
    if (caps.modes.includes('text')) modes.push('t2v')
    if (caps.modes.includes('image') || caps.modes.includes('frames')) {
      modes.push('i2v')
      profile.mediaCaps.firstFrame = 1
      profile.mediaCaps.lastFrame = caps.modes.includes('frames') ? 1 : 0
      profile.requiresLastFrame = !caps.modes.includes('image')
    } else {
      profile.mediaCaps.firstFrame = 0
      profile.mediaCaps.lastFrame = 0
    }
    if (caps.modes.includes('reference')) modes.push('ref2v')
    profile.modes = modes
  }
  // 同一变体已声明文生档位时，不再套用旧目录跨线路的高清素材限制。
  if (caps.modes?.includes('text') && caps.resolutions?.length) {
    profile.requiresMediaForHighRes = undefined
  }
  if (caps.resolutions?.length && profile.protocol === 'kling') {
    const modes: VideoQualityMode[] = ['std', 'pro', '4k']
    profile.qualityModes = modes.filter((mode) =>
      caps.resolutions?.includes(mode)
    )
    const preferredMode = caps.default_quality ?? caps.default_resolution
    profile.defaultQualityMode =
      profile.qualityModes.find((mode) => mode === preferredMode) ??
      profile.qualityModes[0]
  } else if (caps.resolutions?.length) {
    profile.resolutions = caps.resolutions.flatMap(
      (value) => formatResolutionForProtocol(value, profile.protocol) ?? []
    )
  }
  if (caps.aspect_ratios?.length) {
    const ratios: VideoAspectRatioOption[] = [
      ...VIDEO_CONSTRAINT_RATIOS,
      '5:2',
      '9:21',
    ]
    profile.ratios = ratios.filter((value) =>
      caps.aspect_ratios?.includes(value)
    )
  }
  if (caps.durations?.length) {
    profile.allowedDurations = [...caps.durations].sort((a, b) => a - b)
    profile.supportsSmartDuration = false
  }
  if (caps.default_resolution) {
    const preferred = formatResolutionForProtocol(
      caps.default_resolution,
      profile.protocol
    )
    if (preferred && profile.resolutions.includes(preferred)) {
      profile.defaultResolution = preferred
    }
  }
  if (caps.default_aspect_ratio) {
    profile.defaultRatio =
      profile.ratios.find((ratio) => ratio === caps.default_aspect_ratio) ??
      profile.defaultRatio
  }
  profile.defaultDuration = caps.default_duration ?? profile.defaultDuration
  profile.defaultAudio = caps.default_audio ?? profile.defaultAudio
  profile.maxPromptLength = caps.max_prompt_length ?? profile.maxPromptLength
  profile.maxVideoAudioReferences = caps.max_video_audio_references
  const total = caps.max_references ?? Infinity
  if (caps.max_references !== undefined) {
    profile.maxTotalMedia = Math.min(total, profile.maxTotalMedia ?? Infinity)
  }
  const images = Math.min(caps.max_images ?? Infinity, total)
  const media = profile.mediaCaps
  media.firstFrame = Math.min(media.firstFrame, images)
  media.lastFrame = Math.min(
    media.lastFrame,
    Math.max(images - media.firstFrame, 0)
  )
  profile.minRefImages =
    profile.protocol === 'gemini-omni'
      ? Math.max(3, caps.min_images ?? 0)
      : caps.min_images
  profile.minRefAudios = caps.min_audios
  media.refImages = Math.min(
    caps.max_images ?? Math.max(media.refImages, caps.min_images ?? 0),
    total
  )
  media.refVideos = Math.min(caps.max_videos ?? media.refVideos, total)
  media.refAudios = Math.min(
    caps.max_audios ?? Math.max(media.refAudios, caps.min_audios ?? 0),
    total
  )
  if (profile.protocol === 'gemini-omni') {
    media.refImages = Math.min(media.refImages, 4)
    media.refVideos = 0
    media.refAudios = 0
  }
  if (profile.protocol === 'taco') {
    media.refImages = Math.min(media.refImages, TACO_2_BASE.mediaCaps.refImages)
    media.refVideos = Math.min(media.refVideos, TACO_2_BASE.mediaCaps.refVideos)
    media.refAudios = Math.min(media.refAudios, TACO_2_BASE.mediaCaps.refAudios)
  }
  if (caps.modes && !profile.modes.includes('ref2v')) {
    media.refImages = 0
    media.refVideos = 0
    media.refAudios = 0
  }
  if (caps.efforts && profile.protocol === 'relay-video') {
    const efforts = (['low', 'high'] as const).filter((value) =>
      caps.efforts?.includes(value)
    )
    profile.reasoningEfforts = efforts
    profile.defaultReasoningEffort =
      efforts.find((value) => value === caps.default_effort) ?? efforts[0]
    profile.supportsReasoningEffort = efforts.length > 0
  }
  profile.supportsSmartDuration =
    caps.smart_duration ?? profile.supportsSmartDuration
  profile.supportsPromptExtend =
    caps.prompt_extend ?? profile.supportsPromptExtend
  if (!profile.supportsPromptExtend) profile.defaultPromptExtend = false
  profile.audioRequired = caps.audio_required ?? profile.audioRequired
  profile.supportsAudio =
    caps.native_audio ?? (profile.audioRequired || profile.supportsAudio)
  if (profile.audioRequired) profile.defaultAudio = true
  profile.supportsCameraFixed = caps.camera_fixed ?? profile.supportsCameraFixed
  profile.supportsWatermark = caps.watermark ?? profile.supportsWatermark
  if (!profile.supportsAudio) {
    profile.defaultAudio = false
    profile.audioRequired = false
  }
  if (!profile.supportsCameraFixed) profile.defaultCameraFixed = false
  if (!profile.supportsWatermark) profile.defaultWatermark = false
}

export function resolveVideoModelProfile(
  model?: PricingModel | string
): VideoModelProfile {
  const modelName = typeof model === 'string' ? model : model?.model_name
  const pricingModel = typeof model === 'string' ? undefined : model
  const variant = singleVideoVariant(pricingModel)
  let base = cloneBaseProfile(matchBaseProfile(modelName, pricingModel))
  const caps = variant?.capabilities
  // 别名可映射到语音驱动接口；该格式用两个独立 URL，不发送通用的 media 数组。
  if (
    variant?.video_profile === 'multishot' &&
    (variant.duration_source === 'audio' ||
      (caps?.min_images === 1 &&
        caps.max_images === 1 &&
        caps.min_audios === 1 &&
        caps.max_audios === 1 &&
        caps.max_videos === 0 &&
        caps.native_audio === false))
  ) {
    base = cloneBaseProfile(WAN_SPEECH_BASE)
  } else if (
    variant?.video_profile === 'inline-frame-audio' &&
    (caps?.modes?.includes('reference') || caps?.modes?.includes('frames'))
  ) {
    // Veo 只发首帧；共享协议族中的多图别名必须走 Omni 编码器。
    base = createGeminiOmniBase(
      Math.max(...(caps.durations ?? [base.maxDuration]))
    )
  } else if (variant?.video_profile) {
    // 公开格式只区分协议族，不能用通用别名模板替换族内的专用编码器。
    const wire = matchPluginFallbackProfile(pricingModel)
    const compatible =
      wire?.protocol === base.protocol ||
      base.protocol === 'video-tool' ||
      (wire?.protocol === 'kling' && base.protocol === 'kling4') ||
      (wire?.protocol === 'veo' && base.protocol === 'gemini-omni') ||
      (wire?.protocol === 'wan3' && base.protocol === 'wan') ||
      (wire?.protocol === 'hailuo-v1' &&
        base.protocol === 'hailuo-h3' &&
        !variant.ratio_locked)
    if (wire && !compatible) base = cloneBaseProfile(wire)
  }
  const narrowed = cloneBaseProfile(base)

  const configuredConstraints = getConfiguredVideoConstraints(
    pricingModel?.tags
  )
  if (configuredConstraints) {
    applyConstraintsToProfile(narrowed, configuredConstraints)
  }

  const schemas = collectBillingUsageSchemas(pricingModel)
  if (
    narrowed.protocol === 'veo' &&
    !configuredConstraints?.disableAudio &&
    (schemas.some((schema) => Boolean(schema.generate_audio)) ||
      hasVideoVariant(pricingModel, 'inline-frame-audio', 'vertex-ai'))
  ) {
    narrowed.supportsAudio = true
    narrowed.defaultAudio = true
  }

  if (schemas.length > 0) {
    const resolutionEnums = schemas
      .map((schema) => schema.resolution?.enum)
      .filter((list): list is string[] => Boolean(list?.length))
    if (resolutionEnums.length > 0 && narrowed.resolutions.length > 0) {
      const unionResolutions = [...new Set(resolutionEnums.flat())]
      narrowed.resolutions = intersectResolutions(
        narrowed.resolutions,
        unionResolutions,
        narrowed.protocol
      )
    }
    const sizeEnums = schemas
      .map((schema) => schema.size?.enum)
      .filter((list): list is string[] => Boolean(list?.length))
    if (sizeEnums.length > 0 && narrowed.protocol === 'sora') {
      const allowedSizes = new Set(
        sizeEnums.flat().map((item) => item.trim().toLowerCase())
      )
      const soraRes: string[] = []
      const soraRatios: VideoAspectRatioOption[] = []
      for (const sizeKey of allowedSizes) {
        const entry = SORA_SIZE_MAP[sizeKey]
        if (!entry) continue
        if (!soraRes.includes(entry.resolution)) soraRes.push(entry.resolution)
        if (!soraRatios.includes(entry.ratio)) soraRatios.push(entry.ratio)
      }
      if (soraRes.length > 0) {
        narrowed.resolutions = intersectResolutions(
          narrowed.resolutions,
          soraRes,
          narrowed.protocol
        )
      }
      if (soraRatios.length > 0) {
        const matchedRatios = narrowed.ratios.filter((ratio) =>
          soraRatios.includes(ratio)
        )
        if (matchedRatios.length > 0) {
          narrowed.ratios = matchedRatios
        }
      }
    }
    const audioEnums = schemas
      .map((schema) => schema.generate_audio?.enum ?? schema.audio?.enum)
      .filter((list): list is string[] => Boolean(list?.length))
    if (
      audioEnums.length > 0 &&
      audioEnums.every(
        (list) => list.length === 1 && list[0].toLowerCase() === 'false'
      )
    ) {
      narrowed.supportsAudio = false
      narrowed.defaultAudio = false
    }
    const videoInputEnums = schemas
      .map((schema) => schema.video_input?.enum)
      .filter((list): list is string[] => Boolean(list?.length))
    if (
      videoInputEnums.length > 0 &&
      videoInputEnums.every(
        (list) =>
          list.length === 1 &&
          (list[0].toLowerCase() === 'false' ||
            list[0].toLowerCase() === 'none')
      )
    ) {
      narrowed.mediaCaps.refVideos = 0
    }
  }

  if (narrowed.toolEngines) {
    const byEngine =
      narrowed.family === 'video-edit'
        ? VIDEO_TOOL_EDIT_ENGINE_RESOLUTIONS
        : VIDEO_TOOL_EXTEND_ENGINE_RESOLUTIONS
    narrowed.toolEngines = narrowed.toolEngines.filter((engine) =>
      narrowed.resolutions.some((res) => byEngine[engine]?.includes(res))
    )
    narrowed.defaultToolEngine = narrowed.toolEngines[0]
  }
  if (
    narrowed.upscaleModes &&
    !narrowed.resolutions.some((res) => res === '2k' || res === '4k')
  ) {
    narrowed.upscaleModes = narrowed.upscaleModes.filter(
      (mode) => mode !== 'paz'
    )
  }
  if (narrowed.requiresMediaForHighRes) {
    narrowed.requiresMediaForHighRes = narrowed.requiresMediaForHighRes.filter(
      (res) => narrowed.resolutions.includes(res)
    )
    if (
      narrowed.resolutions.every((res) =>
        narrowed.requiresMediaForHighRes?.includes(res)
      )
    ) {
      narrowed.modes = narrowed.modes.filter((mode) => mode !== 't2v')
    }
  }

  const inputModalities = pricingModel?.input_modalities
  if (inputModalities && inputModalities.length > 0) {
    const modalitySet = new Set(inputModalities)
    if (
      !modalitySet.has('video') &&
      configuredConstraints?.maxRefVideos === undefined
    ) {
      narrowed.mediaCaps.refVideos = 0
    }
    if (
      !modalitySet.has('audio') &&
      configuredConstraints?.maxRefAudios === undefined
    ) {
      narrowed.mediaCaps.refAudios = 0
    }
    if (
      !modalitySet.has('image') &&
      configuredConstraints?.maxRefImages === undefined &&
      !configuredConstraints?.modes?.includes('i2v')
    ) {
      narrowed.mediaCaps.firstFrame = 0
      narrowed.mediaCaps.lastFrame = 0
      narrowed.mediaCaps.refImages = 0
      narrowed.modes = narrowed.modes.filter((mode) => mode !== 'i2v')
    }
    if (
      !configuredConstraints?.modes?.length &&
      modalitySet.has('text') &&
      !modalitySet.has('image') &&
      !modalitySet.has('video') &&
      !modalitySet.has('audio')
    ) {
      narrowed.modes = ['t2v']
    }
  }

  const configuredTasks = getConfiguredTaskCapabilities(pricingModel?.tags)
  if (configuredTasks) {
    const hasT2v = configuredTasks.includes('text-to-video')
    const hasI2v = configuredTasks.includes('image-to-video')
    if (hasT2v && !hasI2v) {
      narrowed.modes = narrowed.modes.filter((mode) => mode === 't2v')
    } else if (!hasT2v && hasI2v) {
      narrowed.modes = narrowed.modes.filter((mode) => mode !== 't2v')
    }
  } else if (pricingModel?.supported_endpoint_types?.length) {
    const endpoints = new Set(
      pricingModel.supported_endpoint_types.map((item) =>
        item.trim().toLowerCase()
      )
    )
    const hasUnified =
      endpoints.has('openai-video') ||
      endpoints.has('/v1/videos') ||
      endpoints.has('/v1/video/generations')
    if (!hasUnified) {
      const hasT2vOnly =
        endpoints.has('text-to-video') && !endpoints.has('image-to-video')
      const hasI2vOnly =
        endpoints.has('image-to-video') && !endpoints.has('text-to-video')
      if (hasT2vOnly) {
        narrowed.modes = narrowed.modes.filter((mode) => mode === 't2v')
      } else if (hasI2vOnly) {
        narrowed.modes = narrowed.modes.filter((mode) => mode !== 't2v')
      }
    }
  }

  if (variant) {
    const caps = variant.capabilities
    if (
      pricingModel?.model_contract?.spec_version === 2 &&
      !variant.native_only &&
      !caps.efforts
    ) {
      narrowed.supportsReasoningEffort = false
      narrowed.reasoningEfforts = []
      narrowed.defaultReasoningEffort = undefined
    }
    if (
      pricingModel?.model_contract?.spec_version === 2 &&
      (variant.video_profile === 'flat-media-smart' ||
        variant.video_profile === 'flat-media-capped')
    ) {
      // 计费秒数封顶不等于禁止上传更长的参考视频。
      narrowed.maxRefVideoTotalSec = caps.max_reference_video_seconds
      narrowed.refCapMode = caps.reference_video_billing_cap
    }
    applyVideoContract(narrowed, caps)
  }
  if (variant?.ratio_locked) narrowed.ratios = []
  if (!hasAnyRefCapability(narrowed.mediaCaps)) {
    narrowed.modes = narrowed.modes.filter((mode) => mode !== 'ref2v')
  }
  if (narrowed.mediaCaps.firstFrame === 0) {
    narrowed.modes = narrowed.modes.filter((mode) => mode !== 'i2v')
  }
  narrowed.modes = orderVideoTaskModes(narrowed.modes)
  if (narrowed.modes.length === 0 && !variant?.capabilities.modes) {
    narrowed.modes = [base.defaultMode]
  }

  narrowed.defaultMode = resolveDefaultVideoTaskMode(narrowed.modes)
  if (
    narrowed.resolutions.length > 0 &&
    !narrowed.resolutions.includes(narrowed.defaultResolution)
  ) {
    narrowed.defaultResolution = narrowed.resolutions[0]
  }
  if (
    narrowed.ratios.length > 0 &&
    !narrowed.ratios.includes(narrowed.defaultRatio)
  ) {
    narrowed.defaultRatio = narrowed.ratios[0]
  }
  if (narrowed.allowedDurations?.length) {
    if (!narrowed.allowedDurations.includes(narrowed.defaultDuration)) {
      narrowed.defaultDuration = narrowed.allowedDurations[0]
    }
    narrowed.minDuration = narrowed.allowedDurations[0]
    narrowed.maxDuration =
      narrowed.allowedDurations.at(-1) ?? narrowed.minDuration
  } else {
    narrowed.defaultDuration = Math.min(
      narrowed.maxDuration,
      Math.max(narrowed.minDuration, narrowed.defaultDuration)
    )
  }
  if (
    narrowed.mediaCaps.firstFrame !== base.mediaCaps.firstFrame ||
    narrowed.mediaCaps.lastFrame !== base.mediaCaps.lastFrame ||
    narrowed.mediaCaps.refImages !== base.mediaCaps.refImages ||
    narrowed.mediaCaps.refVideos !== base.mediaCaps.refVideos ||
    narrowed.mediaCaps.refAudios !== base.mediaCaps.refAudios
  ) {
    narrowed.mediaNote = undefined
  }

  const restrictionBadges = buildRestrictionBadges(base, narrowed)
  return {
    ...narrowed,
    isRestricted: restrictionBadges.length > 0,
    restrictionBadges,
  }
}

export function getEffectiveVideoDurations(
  profile: VideoModelProfile,
  params: Pick<VideoStudioParams, 'videoTask' | 'h3Template'>,
  media: VideoMediaItem[] = []
): {
  minDuration: number
  maxDuration: number
  allowedDurations?: number[]
} {
  let minDuration = profile.minDuration
  let maxDuration = profile.maxDuration
  let allowedDurations = profile.allowedDurations
    ? [...profile.allowedDurations]
    : undefined

  if (
    profile.h3Templates &&
    params.h3Template &&
    params.h3Template !== 'standard'
  ) {
    maxDuration = Math.min(maxDuration, 15)
    allowedDurations = allowedDurations?.filter((sec) => sec <= maxDuration)
  }
  if (
    profile.family === 'vidu-2.0' &&
    params.videoTask === 'ref2v' &&
    profile.displayName === 'Vidu 2.0'
  ) {
    allowedDurations = [4]
    minDuration = 4
    maxDuration = 4
  }
  if (
    profile.family === 'vidu-q3' &&
    params.videoTask === 'ref2v' &&
    minDuration < 3
  ) {
    minDuration = 3
    if (allowedDurations) {
      allowedDurations = allowedDurations.filter((sec) => sec >= 3)
    }
  }
  if (profile.protocol === 'gemini-omni' && params.videoTask === 'i2v') {
    const hasLastFrame = media.some((item) => item.role === 'last_frame')
    if (hasLastFrame && maxDuration > 10) {
      maxDuration = 10
      allowedDurations = allowedDurations?.filter((sec) => sec <= maxDuration)
    }
  }

  return { minDuration, maxDuration, allowedDurations }
}

export function getEffectiveVideoResolutions(
  profile: VideoModelProfile,
  params: Pick<
    VideoStudioParams,
    | 'videoTask'
    | 'duration'
    | 'toolEngine'
    | 'upscaleMode'
    | 'referenceVideoDurations'
  >,
  media: VideoMediaItem[] = []
): VideoResolutionOption[] {
  if (profile.resolutions.length === 0) return []
  let list = [...profile.resolutions]

  if (
    profile.requiresMediaForHighRes &&
    !getActiveVideoMedia(media, params.videoTask).some((item) =>
      item.url.trim()
    )
  ) {
    list = list.filter((res) => !profile.requiresMediaForHighRes?.includes(res))
  }
  if (profile.family === 'minimax-h3-motion') {
    const tier = params.duration <= 12 ? '720p' : '480p'
    return list.filter((res) => res === tier)
  }
  if (
    profile.family === 'minimax-h3-upscale' &&
    (params.referenceVideoDurations?.[0] ?? 0) >= 12
  ) {
    list = list.filter((res) => res !== '1080p')
  }
  if (profile.toolEngines && params.toolEngine) {
    const byEngine =
      profile.family === 'video-edit'
        ? VIDEO_TOOL_EDIT_ENGINE_RESOLUTIONS
        : VIDEO_TOOL_EXTEND_ENGINE_RESOLUTIONS
    const available = byEngine[params.toolEngine]
    list = list.filter((res) => available?.includes(res))
  }
  if (profile.family === 'video-upscale' && params.upscaleMode === 'paz') {
    list = list.filter((res) => res === '2k' || res === '4k')
  }

  if (profile.protocol === 'xai' && params.videoTask === 'ref2v') {
    const filtered = list.filter((res) => res.toLowerCase() !== '1080p')
    if (filtered.length > 0) list = filtered
  }

  if (profile.protocol === 'hailuo-v1') {
    const hasLastFrame =
      params.videoTask === 'i2v' &&
      media.some((item) => item.role === 'last_frame')
    if (
      profile.family === 'hailuo-02' &&
      (params.videoTask !== 'i2v' || hasLastFrame)
    ) {
      const filtered = list.filter((res) => res.toLowerCase() !== '512p')
      if (filtered.length > 0) list = filtered
    }
    if (params.duration === 10) {
      const filtered = list.filter((res) => res.toLowerCase() !== '1080p')
      if (filtered.length > 0) list = filtered
    }
  }

  if (profile.family === 'vidu-2.0') {
    if (params.videoTask === 'ref2v' && profile.displayName === 'Vidu 2.0') {
      const filtered = list.filter((res) => res.toLowerCase() !== '1080p')
      if (filtered.length > 0) list = filtered
    } else if (params.duration === 8) {
      const filtered = list.filter((res) => res.toLowerCase() === '720p')
      if (filtered.length > 0) list = filtered
    }
  }

  return list
}

export function getEffectiveVideoRatios(
  profile: VideoModelProfile,
  params: Pick<VideoStudioParams, 'videoTask' | 'h3Template'>
): VideoAspectRatioOption[] {
  if (profile.ratios.length === 0) return []
  if (
    profile.h3Templates &&
    params.h3Template &&
    params.h3Template !== 'standard'
  ) {
    return profile.ratios.filter((ratio) => ratio === '16:9')
  }
  if (
    (profile.protocol === 'kling' ||
      profile.protocol === 'kling4' ||
      profile.protocol === 'vidu') &&
    params.videoTask === 'i2v'
  ) {
    return []
  }
  return [...profile.ratios]
}

export function isVideoPromptOptional(
  profile: VideoModelProfile,
  params: Pick<VideoStudioParams, 'videoTask' | 'sourceTaskId'>,
  activeMedia: VideoMediaItem[]
): boolean {
  if (
    activeMedia.length === 0 &&
    !(profile.family === 'video-upscale' && params.sourceTaskId?.trim())
  ) {
    return false
  }
  if (profile.promptOptionalWithMedia) return true
  if (profile.protocol === 'xai' && params.videoTask === 'i2v') return true
  return false
}

export function formatVideoStageSpec(
  profile: VideoModelProfile,
  params: VideoStudioParams,
  media: VideoMediaItem[] = []
): string {
  const parts: string[] = []
  if (profile.protocol === 'sora') {
    parts.push(resolveSoraPixelSize(params.resolution, params.aspectRatio))
  } else if (profile.qualityModes?.length) {
    parts.push(params.qualityMode)
  } else {
    const resolutions = getEffectiveVideoResolutions(profile, params, media)
    if (resolutions.length > 0 && !profile.h3Templates) {
      parts.push(params.resolution)
    }
  }

  if (profile.family !== 'wan-2.2-s2v' && !profile.hideDurationControl) {
    parts.push(
      params.smartDuration && profile.supportsSmartDuration
        ? '智能时长'
        : `${params.duration}s`
    )
  }
  if (profile.toolEngines?.length && params.toolEngine) {
    parts.push(params.toolEngine)
  }
  if (profile.upscaleModes?.length && params.upscaleMode) {
    parts.push(params.upscaleMode)
  }

  if (profile.protocol !== 'sora') {
    const ratios = getEffectiveVideoRatios(profile, params)
    if (ratios.length > 0) {
      parts.push(
        params.aspectRatio === 'adaptive' ? '自适应' : params.aspectRatio
      )
    }
  }

  return parts.join(' · ')
}

export function resolveVideoEndpointPath(
  model?: PricingModel | string
): string {
  const pricingModel = typeof model === 'string' ? undefined : model
  const endpoints = new Set(
    (pricingModel?.supported_endpoint_types ?? []).map((item) =>
      item.trim().toLowerCase()
    )
  )
  if (endpoints.has('openai-video') || endpoints.has('/v1/videos')) {
    return '/v1/videos'
  }
  if (endpoints.has('/v1/video/generations')) {
    return '/v1/video/generations'
  }
  return '/v1/videos'
}

export function createDefaultVideoParams(
  profile: VideoModelProfile,
  preset?: VideoPresetSeed
): VideoStudioParams {
  const matchedMode =
    preset?.videoTask && profile.modes.includes(preset.videoTask)
      ? preset.videoTask
      : profile.defaultMode

  const matchedResolution =
    preset?.resolution && profile.resolutions.length > 0
      ? (profile.resolutions.find(
          (res) => res.toLowerCase() === preset.resolution?.toLowerCase()
        ) ?? profile.defaultResolution)
      : profile.defaultResolution

  const matchedRatio =
    preset?.aspectRatio &&
    profile.ratios.length > 0 &&
    profile.ratios.includes(preset.aspectRatio)
      ? preset.aspectRatio
      : profile.defaultRatio

  const matchedQualityMode: VideoQualityMode =
    preset?.qualityMode && profile.qualityModes?.includes(preset.qualityMode)
      ? preset.qualityMode
      : (profile.defaultQualityMode ?? profile.qualityModes?.[0] ?? 'std')

  const wantsSmartDuration =
    preset?.duration === -1 && profile.supportsSmartDuration
  let clampedDuration = profile.defaultDuration
  if (typeof preset?.duration === 'number' && preset.duration > 0) {
    const rounded = Math.round(preset.duration)
    if (profile.allowedDurations?.length) {
      clampedDuration = profile.allowedDurations.includes(rounded)
        ? rounded
        : profile.defaultDuration
    } else {
      clampedDuration = Math.min(
        profile.maxDuration,
        Math.max(profile.minDuration, rounded)
      )
    }
  }

  return reconcileVideoParams(
    {
      videoTask: matchedMode,
      resolution: matchedResolution,
      aspectRatio: matchedRatio,
      qualityMode: matchedQualityMode,
      duration: clampedDuration,
      smartDuration: wantsSmartDuration,
      nativeAudio: profile.supportsAudio
        ? (preset?.nativeAudio ?? profile.defaultAudio)
        : false,
      cameraFixed: profile.supportsCameraFixed
        ? (preset?.cameraFixed ?? profile.defaultCameraFixed)
        : false,
      watermark: profile.supportsWatermark ? profile.defaultWatermark : false,
      seed: '',
      promptExtend: profile.supportsPromptExtend
        ? profile.defaultPromptExtend
        : false,
      shotType: 'single',
      negativePrompt: '',
      toolEngine: profile.defaultToolEngine ?? profile.toolEngines?.[0],
      upscaleMode: profile.defaultUpscaleMode ?? profile.upscaleModes?.[0],
      upscaleFps: profile.defaultUpscaleFps ?? profile.upscaleFpsOptions?.[0],
    },
    profile
  )
}

export function reconcileVideoParams(
  prev: VideoStudioParams,
  profile: VideoModelProfile,
  media: VideoMediaItem[] = []
): VideoStudioParams {
  const videoTask = profile.modes.includes(prev.videoTask)
    ? prev.videoTask
    : profile.defaultMode
  const effectiveDur = getEffectiveVideoDurations(
    profile,
    { videoTask, h3Template: prev.h3Template },
    media
  )
  let duration: number
  if (effectiveDur.allowedDurations?.length) {
    duration = effectiveDur.allowedDurations.includes(prev.duration)
      ? prev.duration
      : (effectiveDur.allowedDurations.find(
          (sec) => sec === profile.defaultDuration
        ) ?? effectiveDur.allowedDurations[0])
  } else {
    duration = Math.min(
      effectiveDur.maxDuration,
      Math.max(effectiveDur.minDuration, prev.duration)
    )
  }
  let toolEngine: string | undefined
  if (profile.toolEngines?.length) {
    toolEngine = profile.toolEngines.includes(prev.toolEngine ?? '')
      ? prev.toolEngine
      : (profile.defaultToolEngine ?? profile.toolEngines[0])
  }
  let upscaleMode: VideoUpscaleMode | undefined
  if (profile.upscaleModes?.length) {
    upscaleMode = profile.upscaleModes.includes(prev.upscaleMode ?? 'standard')
      ? prev.upscaleMode
      : (profile.defaultUpscaleMode ?? profile.upscaleModes[0])
  }
  const effectiveResolutions = getEffectiveVideoResolutions(
    profile,
    {
      videoTask,
      duration,
      toolEngine,
      upscaleMode,
      referenceVideoDurations: prev.referenceVideoDurations,
    },
    media
  )
  const resolution =
    effectiveResolutions.length > 0
      ? (effectiveResolutions.find(
          (res) => res.toLowerCase() === prev.resolution.toLowerCase()
        ) ??
        (effectiveResolutions.includes(profile.defaultResolution)
          ? profile.defaultResolution
          : effectiveResolutions[0]))
      : profile.defaultResolution
  let upscaleFps: VideoUpscaleFps | undefined
  if (profile.upscaleFpsOptions?.length) {
    upscaleFps = profile.upscaleFpsOptions.includes(prev.upscaleFps ?? 0)
      ? prev.upscaleFps
      : (profile.defaultUpscaleFps ?? profile.upscaleFpsOptions[0])
  }
  if (
    profile.family === 'video-upscale' &&
    (upscaleMode === 'paz' ||
      (upscaleMode === 'standard' && resolution.toLowerCase() === '4k'))
  ) {
    upscaleFps = 0
  }
  const ratios = getEffectiveVideoRatios(profile, {
    videoTask,
    h3Template: prev.h3Template,
  })
  const aspectRatio = ratios.includes(prev.aspectRatio)
    ? prev.aspectRatio
    : (ratios[0] ?? profile.defaultRatio)
  const nativeAudio =
    profile.audioRequired || (profile.supportsAudio && prev.nativeAudio)
  let qualityMode: VideoQualityMode = profile.qualityModes?.includes(
    prev.qualityMode
  )
    ? prev.qualityMode
    : (profile.defaultQualityMode ?? profile.qualityModes?.[0] ?? 'std')
  if (
    profile.family === 'kling-v2.6' &&
    nativeAudio &&
    profile.qualityModes?.includes('pro')
  ) {
    qualityMode = 'pro'
  }
  return {
    ...prev,
    videoTask,
    resolution,
    aspectRatio,
    qualityMode,
    ...(profile.reasoningEfforts && {
      reasoningEffort:
        profile.reasoningEfforts.find(
          (item) => item === prev.reasoningEffort
        ) ?? profile.defaultReasoningEffort,
    }),
    duration,
    smartDuration: profile.supportsSmartDuration ? prev.smartDuration : false,
    nativeAudio,
    cameraFixed: profile.supportsCameraFixed ? prev.cameraFixed : false,
    watermark: profile.supportsWatermark ? prev.watermark : false,
    seed: profile.supportsSeed ? prev.seed : '',
    promptExtend: profile.supportsPromptExtend ? prev.promptExtend : false,
    shotType: profile.supportsShotType ? prev.shotType : 'single',
    negativePrompt: profile.supportsNegativePrompt ? prev.negativePrompt : '',
    toolEngine,
    upscaleMode,
    upscaleFps,
  }
}

function parseOptionalSeed(raw: string): number | undefined {
  const cleaned = raw.trim()
  if (!cleaned) return undefined
  if (!/^-?\d+$/.test(cleaned)) return undefined
  const parsed = Number.parseInt(cleaned, 10)
  return Number.isSafeInteger(parsed) ? parsed : undefined
}

/** Limits applied on top of the selected model's catalog caps. Keep excess
 * items visible for removal when a template or engine changes. */
export function getEffectiveVideoMediaCaps(
  profile: VideoModelProfile,
  params: Pick<VideoStudioParams, 'toolEngine' | 'duration' | 'h3Template'>,
  hasReferenceVideo: boolean
): VideoMediaCaps {
  const caps = { ...profile.mediaCaps }
  if (
    profile.family === 'video-extend' &&
    params.toolEngine === 'seedance-2.5-flash'
  ) {
    // The source is the first video, not an additional free slot.
    caps.refImages = Math.min(caps.refImages, 10)
    caps.refVideos = Math.min(caps.refVideos, 5)
    caps.refAudios = Math.min(caps.refAudios, 5)
  }
  if (profile.withVideo && hasReferenceVideo) {
    caps.refImages = Math.min(
      caps.refImages,
      profile.withVideo.refImages ?? caps.refImages
    )
    caps.refAudios = Math.min(
      caps.refAudios,
      profile.withVideo.refAudios ?? caps.refAudios
    )
  }
  if (profile.h3Templates) {
    if (params.h3Template === 'dialogue') {
      caps.refImages = Math.min(caps.refImages, 3)
      caps.refVideos = 0
      caps.refAudios = Math.min(caps.refAudios, 2)
    } else if (
      params.h3Template === 'wushu' ||
      params.h3Template === 'atmosphere'
    ) {
      caps.refImages = Math.min(caps.refImages, 8)
    } else if (params.duration <= 15) {
      caps.refImages = Math.min(caps.refImages, 7)
    }
  }
  return caps
}

/** 只按模式选择槽位。切换变体后超额的素材必须仍可见、可删除，不能先截断再校验。 */
export function getActiveVideoMedia(
  media: VideoMediaItem[],
  mode: VideoTaskMode
): VideoMediaItem[] {
  if (mode === 't2v') return []
  const roles: VideoMediaRole[] =
    mode === 'i2v'
      ? ['first_frame', 'last_frame']
      : ['reference_image', 'reference_video', 'reference_audio']
  return roles.flatMap((role) => media.filter((item) => item.role === role))
}

/** 外链没有本地元数据，交给接收端检测；本地文件一旦测得就必须满足同一上限。 */
export function validOmniEditSourceMetadata(
  durationSeconds?: number,
  sizeBytes?: number
): boolean {
  return (
    (durationSeconds === undefined ||
      (Number.isFinite(durationSeconds) &&
        durationSeconds >= 3 &&
        durationSeconds <= 15)) &&
    (sizeBytes === undefined || sizeBytes <= 100 * 1024 * 1024)
  )
}

function isOmniEditSource(url: unknown): boolean {
  return (
    isPublicMediaLink(url, 'omni-edit') && /\.mp4$/i.test(url.split('?')[0])
  )
}

export function videoMediaLimitError(
  profile: VideoModelProfile,
  params: VideoStudioParams,
  media: VideoMediaItem[]
): string | undefined {
  if (profile.family === 'gemini-omni-edit') {
    const videos = media.filter((item) => item.role === 'reference_video')
    const source = videos[0]
    if (
      videos.length !== 1 ||
      !isOmniEditSource(source.url) ||
      media.some(
        (item) =>
          item.role !== 'reference_video' &&
          !isPublicMediaLink(item.url, 'omni-edit')
      ) ||
      !validOmniEditSourceMetadata(source.durationSeconds, source.sizeBytes)
    ) {
      return 'reference_videos: 1 HTTPS MP4 (3–15 s, ≤ 100 MiB)'
    }
  }
  if (profile.audioRequired && !params.nativeAudio) return 'audio_required'
  if (
    params.videoTask === 'i2v' &&
    profile.requiresLastFrame &&
    !media.some((item) => item.role === 'last_frame' && item.url.trim())
  ) {
    return 'last_frame'
  }
  // 原生 images 按数量解释：1 张是首帧，2 张是首尾帧，只有 3–4 张可表示主体参考。
  const inlineOmni = profile.protocol === 'gemini-omni'
  if (
    inlineOmni &&
    media.some((item) => item.role === 'last_frame') &&
    params.duration > 10
  ) {
    return 'duration'
  }
  const paired = profile.requiresAudioWithImage ? 1 : 0
  const minImages =
    inlineOmni &&
    params.videoTask !== 'ref2v' &&
    !media.some((item) => item.role === 'reference_image')
      ? 0
      : (profile.minRefImages ?? paired)
  for (const [role, min, key] of [
    ['reference_image', minImages, 'min_images'],
    ['reference_audio', profile.minRefAudios ?? paired, 'min_audios'],
  ] as const) {
    if (
      min > 0 &&
      (params.videoTask !== 'ref2v' ||
        media.filter((item) => item.role === role && item.url.trim()).length <
          min)
    ) {
      return key
    }
  }
  const caps = getEffectiveVideoMediaCaps(
    profile,
    params,
    media.some((item) => item.role === 'reference_video')
  )
  if (
    profile.maxVideoAudioReferences !== undefined &&
    media.filter(
      (item) =>
        item.role === 'reference_video' || item.role === 'reference_audio'
    ).length > profile.maxVideoAudioReferences
  ) {
    return 'max_video_audio_references'
  }
  if (
    profile.maxTotalMedia !== undefined &&
    media.length > profile.maxTotalMedia
  ) {
    return `media ≤ ${profile.maxTotalMedia}`
  }
  if (
    profile.maxTotalImages !== undefined &&
    media.filter(
      (item) =>
        item.role !== 'reference_video' && item.role !== 'reference_audio'
    ).length > profile.maxTotalImages
  ) {
    return `first_frame_url + last_frame_url + reference_images ≤ ${profile.maxTotalImages}`
  }
  for (const [role, max] of [
    ['first_frame', caps.firstFrame],
    ['last_frame', caps.lastFrame],
    ['reference_image', caps.refImages],
    ['reference_video', caps.refVideos],
    ['reference_audio', caps.refAudios],
  ] as const) {
    if (media.filter((item) => item.role === role).length > max) {
      return `${role} ≤ ${max}`
    }
  }
  return undefined
}

export function buildVideoRequestPayload(input: {
  model: string
  prompt: string
  profile: VideoModelProfile
  params: VideoStudioParams
  media: VideoMediaItem[]
}): Record<string, unknown> {
  const { model, prompt, profile, params, media } = input
  const cleanedPrompt = prompt.trim()
  const activeMedia = getActiveVideoMedia(media, params.videoTask)
  const effectiveDuration =
    profile.supportsSmartDuration && params.smartDuration ? -1 : params.duration
  const parsedSeed = profile.supportsSeed
    ? parseOptionalSeed(params.seed)
    : undefined

  if (profile.protocol === 'relay-video') {
    const firstFrame = activeMedia.find((item) => item.role === 'first_frame')
    const lastFrame = activeMedia.find((item) => item.role === 'last_frame')
    const refImages = activeMedia
      .filter((item) => item.role === 'reference_image')
      .map((item) => item.url)
    const refVideos = activeMedia
      .filter((item) => item.role === 'reference_video')
      .map((item) => item.url)
    const refAudios = activeMedia
      .filter((item) => item.role === 'reference_audio')
      .map((item) => item.url)
    const payload: Record<string, unknown> = {
      model,
      ...(cleanedPrompt ? { prompt: cleanedPrompt } : {}),
      duration: Math.round(effectiveDuration),
      ...(!profile.h3Templates && {
        resolution: params.resolution.toLowerCase(),
      }),
    }
    if (
      profile.ratios.length > 0 &&
      (params.aspectRatio !== 'adaptive' ||
        profile.orbisModelId ||
        model === 'happywan-按条')
    ) {
      payload.aspect_ratio = params.aspectRatio
    }
    if (profile.h3Templates && params.h3Template) {
      payload.mode = params.h3Template
    }
    if (profile.audioRequired) payload.generate_audio = true
    else if (profile.supportsAudio) payload.generate_audio = params.nativeAudio
    if (parsedSeed !== undefined) payload.seed = parsedSeed
    if (profile.supportsWatermark) payload.watermark = params.watermark
    if (profile.supportsCameraFixed) payload.camera_fixed = params.cameraFixed
    if (profile.supportsPromptExtend) {
      payload.prompt_enhance = params.promptExtend
    }
    if (
      profile.supportsReturnLastFrame &&
      params.returnLastFrame !== undefined
    ) {
      payload.return_last_frame = params.returnLastFrame
    }
    if (profile.supportsOmniReferenceTaskType && params.omniReferenceTaskType) {
      payload.omni_reference_task_type = params.omniReferenceTaskType
    }
    if (profile.supportsReasoningEffort && params.reasoningEffort) {
      payload.reasoning_effort = params.reasoningEffort
    }
    if (
      !getUrlOnlyRelayModelId(profile) &&
      refVideos.length &&
      params.referenceVideoDurations?.length
    ) {
      payload.reference_video_durations = params.referenceVideoDurations
    }
    if (firstFrame) payload.first_frame_url = firstFrame.url
    if (lastFrame) payload.last_frame_url = lastFrame.url
    if (refImages.length > 0) payload.reference_images = refImages
    if (refVideos.length > 0) payload.reference_videos = refVideos
    if (refAudios.length > 0) payload.reference_audios = refAudios
    return payload
  }

  if (profile.protocol === 'video-tool') {
    const firstFrame = activeMedia.find((item) => item.role === 'first_frame')
    const refImages = activeMedia
      .filter((item) => item.role === 'reference_image')
      .map((item) => item.url)
    const refVideos = activeMedia
      .filter((item) => item.role === 'reference_video')
      .map((item) => item.url)
    const refAudios = activeMedia
      .filter((item) => item.role === 'reference_audio')
      .map((item) => item.url)
    const sourceVideo = refVideos[0]
    if (profile.family === 'gemini-omni-edit') {
      return {
        model,
        prompt: cleanedPrompt,
        resolution: params.resolution.toLowerCase(),
        aspect_ratio: params.aspectRatio,
        reference_videos: refVideos,
        ...(refImages.length && { reference_images: refImages }),
      }
    }
    const sourceTask = params.sourceTaskId?.trim()
    const source: Record<string, unknown> = {}
    if (sourceTask) source.source_task_id = sourceTask
    else if (sourceVideo) source.video_url = sourceVideo
    if (params.inputVideoSeconds !== undefined) {
      source.input_video_seconds = params.inputVideoSeconds
    }
    if (profile.family === 'erase-subtitles') {
      return {
        model,
        ...source,
        ...(params.regions ? { regions: params.regions } : {}),
      }
    }
    if (profile.family === 'video-upscale') {
      return {
        model,
        ...source,
        resolution: params.resolution.toLowerCase(),
        ...(params.upscaleMode ? { mode: params.upscaleMode } : {}),
        ...(params.upscaleFps !== undefined ? { fps: params.upscaleFps } : {}),
      }
    }
    if (profile.family === 'video-edit') {
      return {
        model,
        prompt: cleanedPrompt,
        ...source,
        resolution: params.resolution.toLowerCase(),
        ...(params.toolEngine ? { engine: params.toolEngine } : {}),
      }
    }
    if (profile.family === 'video-extend') {
      return {
        model,
        prompt: cleanedPrompt,
        ...source,
        ...(params.seed.trim() ? { seed: params.seed.trim() } : {}),
        ...(params.aspectRatio !== 'adaptive'
          ? { ratio: params.aspectRatio }
          : {}),
        duration: Math.round(effectiveDuration),
        resolution: params.resolution.toLowerCase(),
        ...(params.toolEngine ? { engine: params.toolEngine } : {}),
        ...(refImages.length > 0 ? { reference_images: refImages } : {}),
        ...(refVideos.length > 1
          ? { reference_videos: refVideos.slice(1) }
          : {}),
        ...(refAudios.length > 0 ? { reference_audios: refAudios } : {}),
      }
    }
    if (profile.family === 'minimax-h3-motion') {
      const targetImages = firstFrame
        ? [firstFrame.url, ...refImages]
        : refImages
      return {
        model,
        resolution: params.resolution.toLowerCase(),
        duration: params.duration,
        ...(targetImages.length > 0 ? { reference_images: targetImages } : {}),
        ...(refVideos.length > 0 ? { reference_videos: refVideos } : {}),
      }
    }
    return {
      model,
      ...(sourceVideo ? { video_url: sourceVideo } : {}),
      ...(profile.family === 'relayvsr-upscale'
        ? { duration_seconds: params.duration }
        : {}),
      ...(profile.family === 'minimax-h3-upscale' &&
      params.referenceVideoDurations?.length
        ? { reference_video_durations: params.referenceVideoDurations }
        : {}),
      resolution: params.resolution.toLowerCase(),
    }
  }

  if (profile.protocol === 'muse') {
    const refImages = activeMedia
      .filter((item) => item.role === 'reference_image')
      .map((item) => item.url)
    return {
      model,
      prompt: cleanedPrompt,
      duration: params.duration,
      resolution: profile.resolutions[0] ?? '720p',
      size: params.aspectRatio,
      ...(refImages.length > 0 ? { reference_images: refImages } : {}),
    }
  }

  if (profile.protocol === 'doubao') {
    const contentItems = activeMedia.map((item) => {
      if (item.role === 'reference_video') {
        return {
          type: 'video_url',
          video_url: { url: item.url },
          role: 'reference_video',
        }
      }
      if (item.role === 'reference_audio') {
        return {
          type: 'audio_url',
          audio_url: { url: item.url },
          role: 'reference_audio',
        }
      }
      return {
        type: 'image_url',
        image_url: { url: item.url },
        role: item.role,
      }
    })
    const metadata: Record<string, unknown> = {
      resolution: params.resolution,
      ratio: params.aspectRatio,
    }
    if (profile.supportsAudio) {
      metadata.generate_audio = params.nativeAudio
    }
    if (profile.supportsCameraFixed) {
      metadata.camera_fixed = params.cameraFixed
    }
    if (profile.supportsWatermark) {
      metadata.watermark = params.watermark
    }
    if (parsedSeed !== undefined) {
      metadata.seed = parsedSeed
    }
    if (contentItems.length > 0) {
      metadata.content = contentItems
    }
    return {
      model,
      prompt: cleanedPrompt,
      seconds: effectiveDuration,
      metadata,
    }
  }

  if (profile.protocol === 'wan3') {
    const payload: Record<string, unknown> = {
      model,
      ...(cleanedPrompt ? { prompt: cleanedPrompt } : {}),
    }
    if (model === WAN3_PER_SECOND_MODEL) {
      // This relay expects flat URL fields instead of the Wan media array.
      payload.seconds = effectiveDuration
      payload.resolution = params.resolution.toLowerCase()
      if (profile.ratios.length > 0) {
        payload.aspect_ratio =
          params.aspectRatio === 'adaptive' ? 'auto' : params.aspectRatio
      }
      const references: Record<string, string[]> = {}
      for (const { role, url } of activeMedia) {
        if (role === 'first_frame' || role === 'last_frame') {
          payload[`${role}_url`] = url
        } else {
          const field = `${role}s`
          references[field] ??= []
          references[field].push(url)
        }
      }
      Object.assign(payload, references)
    } else {
      payload.resolution = params.resolution
      if (profile.ratios.length > 0) payload.ratio = params.aspectRatio
      payload.duration = effectiveDuration
      if (activeMedia.length > 0) {
        payload.media = activeMedia.map((item) => ({
          type: item.role,
          url: item.url,
        }))
      }
    }
    if (profile.supportsAudio) {
      payload.audio = params.nativeAudio
    }
    if (profile.supportsPromptExtend) {
      payload.prompt_extend = params.promptExtend
    }
    if (profile.supportsWatermark) {
      payload.watermark = params.watermark
    }
    if (profile.supportsShotType) {
      payload.shot_type = params.shotType
    }
    if (profile.supportsNegativePrompt && params.negativePrompt.trim()) {
      payload.negative_prompt = params.negativePrompt.trim()
    }
    if (parsedSeed !== undefined) {
      payload.seed = parsedSeed
    }
    return payload
  }

  if (profile.protocol === 'wan') {
    const firstFrame = activeMedia.find((item) => item.role === 'first_frame')
    const lastFrame = activeMedia.find((item) => item.role === 'last_frame')
    const refImage = activeMedia.find((item) => item.role === 'reference_image')
    const refAudio = activeMedia.find((item) => item.role === 'reference_audio')
    const payload: Record<string, unknown> = {
      model,
      ...(cleanedPrompt ? { prompt: cleanedPrompt } : {}),
      resolution: params.resolution,
    }
    if (profile.ratios.length > 0) {
      payload.ratio = params.aspectRatio
    }
    if (profile.family !== 'wan-2.2-s2v') {
      payload.duration = params.duration
    }
    if (profile.supportsAudio) {
      payload.audio = params.nativeAudio
    }
    if (profile.supportsPromptExtend) {
      payload.prompt_extend = params.promptExtend
    }
    if (profile.supportsWatermark) {
      payload.watermark = params.watermark
    }
    if (profile.supportsShotType) {
      payload.shot_type = params.shotType
    }
    if (profile.supportsNegativePrompt && params.negativePrompt.trim()) {
      payload.negative_prompt = params.negativePrompt.trim()
    }
    if (parsedSeed !== undefined) {
      payload.seed = parsedSeed
    }
    if (profile.family === 'wan-2.7-i2v') {
      if (activeMedia.length > 0) {
        payload.media = activeMedia.map((item) => ({
          type: item.role,
          url: item.url,
        }))
      }
    } else if (profile.family === 'wan-2.2-kf2v') {
      if (firstFrame) payload.first_frame_url = firstFrame.url
      if (lastFrame) payload.last_frame_url = lastFrame.url
    } else if (profile.family === 'wan-2.2-s2v') {
      if (refImage) payload.image_url = refImage.url
      if (refAudio) payload.audio_url = refAudio.url
    } else if (firstFrame) {
      payload.img_url = firstFrame.url
    }
    return payload
  }

  if (profile.protocol === 'sora') {
    const firstFrame = activeMedia.find((item) => item.role === 'first_frame')
    return {
      model,
      prompt: cleanedPrompt,
      seconds: params.duration,
      size: resolveSoraPixelSize(params.resolution, params.aspectRatio),
      ...(firstFrame ? { input_reference: firstFrame.url } : {}),
    }
  }

  if (profile.protocol === 'veo') {
    const firstFrame = activeMedia.find((item) => item.role === 'first_frame')
    const metadata: Record<string, unknown> = {
      resolution: params.resolution,
      aspectRatio: params.aspectRatio,
    }
    if (profile.supportsAudio) {
      metadata.generateAudio = params.nativeAudio
    }
    if (profile.supportsNegativePrompt && params.negativePrompt.trim()) {
      metadata.negativePrompt = params.negativePrompt.trim()
    }
    if (parsedSeed !== undefined) {
      metadata.seed = parsedSeed
    }
    return {
      model,
      prompt: cleanedPrompt,
      seconds: params.duration,
      resolution: params.resolution,
      ...(firstFrame ? { images: [firstFrame.url] } : {}),
      metadata,
    }
  }

  if (profile.protocol === 'gemini-omni') {
    const imageUrls = activeMedia.map((item) => item.url)
    return {
      model,
      ...(cleanedPrompt ? { prompt: cleanedPrompt } : {}),
      seconds: params.duration,
      resolution: params.resolution,
      size: resolvePixelSizeForRatio(params.resolution, params.aspectRatio),
      ...(imageUrls.length > 0 ? { images: imageUrls } : {}),
    }
  }

  if (profile.protocol === 'kling4') {
    const firstFrame = activeMedia.find((item) => item.role === 'first_frame')
    const lastFrame = activeMedia.find((item) => item.role === 'last_frame')
    const payload: Record<string, unknown> = {
      model,
      prompt: cleanedPrompt,
      seconds: params.duration,
      size: resolvePixelSizeForRatio(params.resolution, params.aspectRatio),
    }
    if (firstFrame) {
      payload.image = firstFrame.url
    }
    if (lastFrame) {
      payload.metadata = { image_tail: lastFrame.url }
    }
    return payload
  }

  if (profile.protocol === 'kling') {
    const firstFrame = activeMedia.find((item) => item.role === 'first_frame')
    const lastFrame = activeMedia.find((item) => item.role === 'last_frame')
    const metadata: Record<string, unknown> = {}
    if (lastFrame) {
      metadata.image_tail = lastFrame.url
    }
    if (profile.supportsAudio) {
      metadata.sound = params.nativeAudio ? 'on' : 'off'
    }
    if (profile.supportsNegativePrompt && params.negativePrompt.trim()) {
      metadata.negative_prompt = params.negativePrompt.trim()
    }
    const payload: Record<string, unknown> = {
      model,
      prompt: cleanedPrompt,
      seconds: params.duration,
      mode: params.qualityMode,
    }
    if (params.videoTask === 't2v' && profile.ratios.length > 0) {
      payload.size = resolvePixelSizeForRatio('720p', params.aspectRatio)
    }
    if (firstFrame) {
      payload.image = firstFrame.url
    }
    if (Object.keys(metadata).length > 0) {
      payload.metadata = metadata
    }
    return payload
  }

  if (profile.protocol === 'vidu') {
    const firstFrame = activeMedia.find((item) => item.role === 'first_frame')
    const lastFrame = activeMedia.find((item) => item.role === 'last_frame')
    const refImages = activeMedia
      .filter((item) => item.role === 'reference_image')
      .map((item) => item.url)
    let images: string[] = []
    if (params.videoTask === 'i2v') {
      images = [
        ...(firstFrame ? [firstFrame.url] : []),
        ...(lastFrame ? [lastFrame.url] : []),
      ]
    } else if (params.videoTask === 'ref2v') {
      images = refImages
    }
    let action = 'text_to_video'
    if (params.videoTask === 'ref2v') {
      action = 'reference_to_video'
    } else if (params.videoTask === 'i2v') {
      action = lastFrame ? 'first_tail_to_video' : 'image_to_video'
    }
    const metadata: Record<string, unknown> = { action }
    if (params.videoTask !== 'i2v' && profile.ratios.length > 0) {
      metadata.aspect_ratio = params.aspectRatio
    }
    if (profile.supportsAudio) {
      metadata.audio = params.nativeAudio
    }
    if (profile.supportsWatermark && params.watermark) {
      metadata.watermark = true
    }
    if (parsedSeed !== undefined) {
      metadata.seed = parsedSeed
    }
    return {
      model,
      prompt: cleanedPrompt,
      duration: params.duration,
      resolution: params.resolution,
      ...(images.length > 0 ? { images } : {}),
      metadata,
    }
  }

  if (profile.protocol === 'hailuo-h3') {
    const contentItems = activeMedia.map((item) => {
      if (item.role === 'reference_video') {
        return {
          type: 'video_url',
          video_url: { url: item.url },
          role: 'reference_video',
        }
      }
      if (item.role === 'reference_audio') {
        return {
          type: 'audio_url',
          audio_url: { url: item.url },
          role: 'reference_audio',
        }
      }
      return {
        type: 'image_url',
        image_url: { url: item.url },
        role: item.role,
      }
    })
    const metadata: Record<string, unknown> = {
      ratio: params.aspectRatio,
    }
    if (profile.supportsWatermark && params.watermark) {
      metadata.aigc_watermark = true
    }
    if (contentItems.length > 0) {
      metadata.content = [
        ...(cleanedPrompt ? [{ type: 'text', text: cleanedPrompt }] : []),
        ...contentItems,
      ]
    }
    return {
      model,
      prompt: cleanedPrompt,
      duration: params.duration,
      resolution: params.resolution,
      metadata,
    }
  }

  if (profile.protocol === 'hailuo-v1') {
    const firstFrame = activeMedia.find((item) => item.role === 'first_frame')
    const lastFrame = activeMedia.find((item) => item.role === 'last_frame')
    const subjectRef = activeMedia.find(
      (item) => item.role === 'reference_image'
    )
    const metadata: Record<string, unknown> = {}
    if (lastFrame) {
      metadata.last_frame_image = lastFrame.url
    }
    if (subjectRef) {
      metadata.subject_reference = [
        { type: 'character', image: [subjectRef.url] },
      ]
    }
    if (profile.supportsPromptExtend) {
      metadata.prompt_optimizer = params.promptExtend
    }
    if (profile.supportsWatermark && params.watermark) {
      metadata.aigc_watermark = true
    }
    return {
      model,
      prompt: cleanedPrompt,
      duration: params.duration,
      resolution: params.resolution,
      ...(firstFrame ? { image: firstFrame.url } : {}),
      ...(Object.keys(metadata).length > 0 ? { metadata } : {}),
    }
  }

  if (profile.protocol === 'xai') {
    const firstFrame = activeMedia.find((item) => item.role === 'first_frame')
    const lastFrame = activeMedia.find((item) => item.role === 'last_frame')
    const refImages = activeMedia
      .filter((item) => item.role === 'reference_image')
      .map((item) => ({ url: item.url }))
    const refAudios = activeMedia
      .filter((item) => item.role === 'reference_audio')
      .map((item) => ({ url: item.url }))
    return {
      model,
      ...(cleanedPrompt ? { prompt: cleanedPrompt } : {}),
      duration: params.duration,
      resolution: params.resolution,
      aspect_ratio: params.aspectRatio,
      ...(profile.supportsAudio ? { generate_audio: params.nativeAudio } : {}),
      ...(firstFrame ? { image: { url: firstFrame.url } } : {}),
      ...(lastFrame ? { last_frame: { url: lastFrame.url } } : {}),
      ...(refImages.length > 0 ? { reference_images: refImages } : {}),
      ...(refAudios.length > 0 ? { reference_audios: refAudios } : {}),
    }
  }

  if (profile.protocol === 'jimeng') {
    const firstFrame = activeMedia.find((item) => item.role === 'first_frame')
    const lastFrame = activeMedia.find((item) => item.role === 'last_frame')
    const images = [
      ...(firstFrame ? [firstFrame.url] : []),
      ...(lastFrame ? [lastFrame.url] : []),
    ]
    const metadata: Record<string, unknown> = {}
    if (parsedSeed !== undefined) {
      metadata.seed = parsedSeed
    }
    return {
      model,
      prompt: cleanedPrompt,
      seconds: params.duration,
      aspect_ratio: params.aspectRatio,
      ...(images.length > 0 ? { images } : {}),
      ...(Object.keys(metadata).length > 0 ? { metadata } : {}),
    }
  }

  if (profile.protocol === 'magi2') {
    const firstFrame = activeMedia.find((item) => item.role === 'first_frame')
    const refImages = activeMedia
      .filter((item) => item.role === 'reference_image')
      .map((item) => item.url)
    const refVideos = activeMedia
      .filter((item) => item.role === 'reference_video')
      .map((item) => item.url)
    const refAudios = activeMedia
      .filter((item) => item.role === 'reference_audio')
      .map((item) => item.url)
    return {
      model,
      prompt: cleanedPrompt,
      resolution: params.resolution,
      ratio: params.aspectRatio,
      duration: params.duration,
      ...(profile.supportsAudio ? { generate_audio: params.nativeAudio } : {}),
      ...(parsedSeed !== undefined ? { seed: parsedSeed } : {}),
      ...(firstFrame ? { image: firstFrame.url } : {}),
      ...(refImages.length > 0 ? { reference_images: refImages } : {}),
      ...(refVideos.length > 0 ? { reference_videos: refVideos } : {}),
      ...(refAudios.length > 0 ? { reference_audios: refAudios } : {}),
    }
  }

  if (profile.protocol === 'taco') {
    const firstFrame = activeMedia.find((item) => item.role === 'first_frame')
    const lastFrame = activeMedia.find((item) => item.role === 'last_frame')
    // Preserve the legacy wire cap without clipping a narrower variant's draft before validation.
    const refImages = activeMedia
      .filter((item) => item.role === 'reference_image')
      .slice(0, TACO_2_BASE.mediaCaps.refImages)
      .map((item) => item.url)
    const refVideos = activeMedia
      .filter((item) => item.role === 'reference_video')
      .slice(0, TACO_2_BASE.mediaCaps.refVideos)
      .map((item) => item.url)
    const refAudios = activeMedia
      .filter((item) => item.role === 'reference_audio')
      .slice(0, TACO_2_BASE.mediaCaps.refAudios)
      .map((item) => item.url)
    return {
      model,
      prompt: cleanedPrompt,
      resolution: params.resolution,
      aspect_ratio: params.aspectRatio,
      duration: params.duration,
      ...(profile.supportsAudio ? { generateAudio: params.nativeAudio } : {}),
      ...(parsedSeed !== undefined ? { seed: parsedSeed } : {}),
      ...(firstFrame ? { first_frame_url: firstFrame.url } : {}),
      ...(lastFrame ? { last_frame_url: lastFrame.url } : {}),
      ...(refImages.length > 0 ? { images: refImages } : {}),
      ...(refVideos.length > 0 ? { videos: refVideos } : {}),
      ...(refAudios.length > 0 ? { audios: refAudios } : {}),
    }
  }

  const firstFrame = activeMedia.find((item) => item.role === 'first_frame')
  const lastFrame = activeMedia.find((item) => item.role === 'last_frame')
  const refImages = activeMedia
    .filter((item) => item.role === 'reference_image')
    .map((item) => item.url)
  const refVideos = activeMedia
    .filter((item) => item.role === 'reference_video')
    .map((item) => item.url)
  const refAudios = activeMedia
    .filter((item) => item.role === 'reference_audio')
    .map((item) => item.url)
  return {
    model,
    task: params.videoTask,
    prompt: cleanedPrompt,
    resolution: params.resolution,
    ratio: params.aspectRatio,
    duration: params.duration,
    ...(profile.supportsAudio ? { generate_audio: params.nativeAudio } : {}),
    ...(profile.supportsCameraFixed
      ? { camera_fixed: params.cameraFixed }
      : {}),
    ...(profile.supportsWatermark ? { watermark: params.watermark } : {}),
    ...(firstFrame ? { image: firstFrame.url } : {}),
    ...(lastFrame ? { last_frame: lastFrame.url } : {}),
    ...(refImages.length > 0 ? { reference_images: refImages } : {}),
    ...(refVideos.length > 0 ? { reference_videos: refVideos } : {}),
    ...(refAudios.length > 0 ? { reference_audios: refAudios } : {}),
  }
}

export function extractVideoMediaFromPayload(
  record: Record<string, unknown>,
  profile: VideoModelProfile,
  currentTask?: VideoTaskMode
): VideoMediaItem[] {
  const items: VideoMediaItem[] = []
  const pushItem = (role: VideoMediaRole, url: unknown) => {
    let resolved: string | undefined
    if (typeof url === 'string') {
      resolved = url
    } else if (
      url &&
      typeof url === 'object' &&
      typeof (url as Record<string, unknown>).url === 'string'
    ) {
      resolved = (url as Record<string, unknown>).url as string
    }
    if (!resolved || !resolved.trim()) return
    items.push({
      id: `media-json-${items.length + 1}`,
      role,
      url: resolved.trim(),
    })
  }

  const metadata =
    record.metadata && typeof record.metadata === 'object'
      ? (record.metadata as Record<string, unknown>)
      : undefined

  if (profile.protocol === 'relay-video' || profile.protocol === 'video-tool') {
    // Flat video requests treat image/input_reference as ordinary references.
    // Motion has only one target slot: its first frame and image are aliases.
    const motion = profile.family === 'minimax-h3-motion'
    const sourceAlias =
      profile.protocol === 'video-tool' &&
      !motion &&
      profile.family !== 'gemini-omni-edit'
    if (!profile.firstFrameOnly) {
      pushItem(
        motion ? 'reference_image' : 'first_frame',
        record.first_frame_url
      )
    }
    pushItem('last_frame', record.last_frame_url)
    const groups: [VideoMediaRole, unknown[]][] = [
      [
        'first_frame',
        profile.firstFrameOnly
          ? [record.first_frame_url, record.image, record.input_reference]
          : [],
      ],
      [
        'reference_image',
        [
          record.reference_images,
          ...(profile.family === 'gemini-omni-edit'
            ? [record['input_reference[image_url]']]
            : []),
          record.referenceImages,
          record.images,
          record.image_urls,
          record.image_url,
          ...(profile.firstFrameOnly || sourceAlias
            ? []
            : [record.image, record.input_reference]),
        ],
      ],
      [
        'reference_video',
        [
          record.video_url,
          profile.family === 'gemini-omni-edit'
            ? record.input_video
            : undefined,
          record.reference_videos,
          record.referenceVideos,
          record.videos,
          record.video_urls,
          record.video,
          sourceAlias ? record.input_reference : undefined,
        ],
      ],
      [
        'reference_audio',
        [
          record.reference_audios,
          record.referenceAudios,
          record.audios,
          record.audio_urls,
          record.audio_url,
        ],
      ],
    ]
    for (const [role, values] of groups) {
      const seen = new Set<string>()
      for (const entry of values.flat()) {
        let url: unknown = entry
        if (entry && typeof entry === 'object') {
          const item = entry as Record<string, unknown>
          url = item.url ?? item.image_url ?? item.video_url
        }
        if (
          typeof url !== 'string' ||
          (!getUrlOnlyRelayModelId(profile) &&
            profile.family !== 'gemini-omni-edit' &&
            profile.maxVideoAudioReferences === undefined &&
            seen.has(url.trim()))
        ) {
          continue
        }
        seen.add(url.trim())
        pushItem(role, url)
      }
    }
    return items
  }

  if (profile.protocol === 'doubao' || profile.protocol === 'hailuo-h3') {
    const content = Array.isArray(metadata?.content) ? metadata.content : []
    for (const entry of content) {
      if (!entry || typeof entry !== 'object') continue
      const item = entry as Record<string, unknown>
      if (item.type === 'text') continue
      const role =
        typeof item.role === 'string'
          ? (item.role as VideoMediaRole)
          : 'reference_image'
      const urlObj =
        (item.image_url as Record<string, unknown> | undefined) ??
        (item.video_url as Record<string, unknown> | undefined) ??
        (item.audio_url as Record<string, unknown> | undefined)
      pushItem(role, urlObj?.url ?? urlObj)
    }
    return items
  }

  if (
    (profile.protocol === 'wan3' || profile.protocol === 'wan') &&
    Array.isArray(record.media)
  ) {
    for (const entry of record.media) {
      if (!entry || typeof entry !== 'object') continue
      const item = entry as Record<string, unknown>
      if (typeof item.type === 'string') {
        pushItem(item.type as VideoMediaRole, item.url)
      }
    }
    return items
  }

  if (record.input_reference) {
    pushItem('first_frame', record.input_reference)
  }
  if (record.image) {
    pushItem('first_frame', record.image)
  }
  if (typeof record.img_url === 'string') {
    pushItem('first_frame', record.img_url)
  }
  if (typeof record.first_frame_url === 'string') {
    pushItem('first_frame', record.first_frame_url)
  }
  if (typeof record.last_frame_url === 'string') {
    pushItem('last_frame', record.last_frame_url)
  }
  if (record.last_frame) {
    pushItem('last_frame', record.last_frame)
  }
  if (typeof metadata?.image_tail === 'string') {
    pushItem('last_frame', metadata.image_tail)
  }
  if (typeof metadata?.last_frame_image === 'string') {
    pushItem('last_frame', metadata.last_frame_image)
  }
  if (typeof record.image_url === 'string') {
    pushItem(
      profile.family === 'wan-2.2-s2v' ? 'reference_image' : 'first_frame',
      record.image_url
    )
  }
  if (typeof record.audio_url === 'string') {
    pushItem('reference_audio', record.audio_url)
  }
  if (Array.isArray(record.images)) {
    // Omni 复用 images；先按变体可用槽位区分，歧义时保留当前表单任务。
    const omniReferences =
      profile.protocol === 'gemini-omni' &&
      profile.modes.includes('ref2v') &&
      ((record.task ?? currentTask) === 'ref2v' ||
        record.images.length >
          profile.mediaCaps.firstFrame + profile.mediaCaps.lastFrame)
    const isRef =
      metadata?.action === 'reference_to_video' ||
      profile.protocol === 'taco' ||
      omniReferences ||
      (profile.protocol === 'vidu' &&
        record.images.length > 2 &&
        metadata?.action !== 'first_tail_to_video')
    record.images.forEach((url, index) => {
      if (isRef) {
        pushItem('reference_image', url)
      } else if (index === 0) {
        pushItem('first_frame', url)
      } else if (index === 1) {
        pushItem('last_frame', url)
      } else {
        pushItem('reference_image', url)
      }
    })
  }
  if (typeof record.video_url === 'string') {
    pushItem('reference_video', record.video_url)
  }
  if (typeof record.video === 'string' && !Array.isArray(record.videos)) {
    pushItem('reference_video', record.video)
  }
  if (Array.isArray(record.videos)) {
    for (const url of record.videos) {
      pushItem('reference_video', url)
    }
  }
  if (typeof record.audio === 'string' && !Array.isArray(record.audios)) {
    pushItem('reference_audio', record.audio)
  }
  if (Array.isArray(record.audios)) {
    for (const url of record.audios) {
      pushItem('reference_audio', url)
    }
  }
  if (Array.isArray(record.reference_images)) {
    for (const url of record.reference_images) {
      pushItem('reference_image', url)
    }
  }
  if (Array.isArray(record.reference_videos)) {
    for (const url of record.reference_videos) {
      pushItem('reference_video', url)
    }
  }
  if (Array.isArray(record.reference_audios)) {
    for (const url of record.reference_audios) {
      pushItem('reference_audio', url)
    }
  }
  if (Array.isArray(metadata?.subject_reference)) {
    for (const entry of metadata.subject_reference) {
      if (!entry || typeof entry !== 'object') continue
      const imgs = (entry as Record<string, unknown>).image
      if (Array.isArray(imgs)) {
        for (const url of imgs) pushItem('reference_image', url)
      }
    }
  }
  if (Array.isArray(record.references)) {
    const role: VideoMediaRole =
      record.task === 'i2v' ? 'first_frame' : 'reference_image'
    record.references.forEach((url, index) => {
      if (role === 'first_frame' && index === 1) {
        pushItem('last_frame', url)
      } else {
        pushItem(role, url)
      }
    })
  }
  return items
}

export function syncVideoParamsFromJson(
  record: Record<string, unknown>,
  profile: VideoModelProfile,
  prev: VideoStudioParams
): VideoStudioParams {
  const next = { ...prev }
  const perSecondWan = record.model === WAN3_PER_SECOND_MODEL
  const metadata =
    record.metadata && typeof record.metadata === 'object'
      ? (record.metadata as Record<string, unknown>)
      : undefined

  const rawResolution =
    (typeof metadata?.resolution === 'string' && metadata.resolution) ||
    (typeof record.resolution === 'string' && record.resolution) ||
    (profile.family === 'gemini-omni-edit' &&
      typeof record.video_resolution === 'string' &&
      record.video_resolution) ||
    undefined
  if (rawResolution) {
    const matchedRes = profile.resolutions.find(
      (res) => res.toLowerCase() === rawResolution.toLowerCase()
    )
    if (matchedRes) next.resolution = matchedRes
  } else if (
    typeof record.size === 'string' &&
    profile.resolutions.length > 0
  ) {
    const inferredRes = parseResolutionFromPixelSize(
      record.size,
      profile.resolutions
    )
    if (inferredRes) next.resolution = inferredRes
  }

  const rawRatio =
    (typeof metadata?.ratio === 'string' && metadata.ratio) ||
    (typeof metadata?.aspectRatio === 'string' && metadata.aspectRatio) ||
    (typeof metadata?.aspect_ratio === 'string' && metadata.aspect_ratio) ||
    (typeof record.ratio === 'string' && record.ratio) ||
    (typeof record.aspect_ratio === 'string' && record.aspect_ratio) ||
    (typeof record.size === 'string' && record.size) ||
    undefined
  if (rawRatio) {
    if (perSecondWan && rawRatio === 'auto') {
      next.aspectRatio = 'adaptive'
    } else if (profile.ratios.includes(rawRatio as VideoAspectRatioOption)) {
      next.aspectRatio = rawRatio as VideoAspectRatioOption
    } else {
      const inferredRatio = parseRatioFromPixelSize(rawRatio, profile.ratios)
      if (inferredRatio) next.aspectRatio = inferredRatio
    }
  }

  if (
    typeof record.mode === 'string' &&
    profile.qualityModes?.includes(
      record.mode.trim().toLowerCase() as VideoQualityMode
    )
  ) {
    next.qualityMode = record.mode.trim().toLowerCase() as VideoQualityMode
  }

  const durationField =
    profile.protocol === 'relay-video' ||
    profile.family === 'relayvsr-upscale' ||
    profile.family === 'minimax-h3-motion'
      ? (record.duration ?? record.seconds ?? record.duration_seconds)
      : (record.seconds ?? record.duration)
  let rawDuration: number | undefined
  if (typeof durationField === 'number') rawDuration = durationField
  else if (typeof durationField === 'string' && durationField.trim()) {
    rawDuration = Number(durationField)
  }
  if (rawDuration !== undefined && Number.isFinite(rawDuration)) {
    if (rawDuration === -1 && profile.supportsSmartDuration) {
      next.smartDuration = true
    } else {
      next.smartDuration = false
      next.duration = Math.min(
        profile.maxDuration,
        Math.max(profile.minDuration, Math.round(rawDuration))
      )
    }
  }

  let rawAudio: boolean | undefined
  if (typeof metadata?.generate_audio === 'boolean') {
    rawAudio = metadata.generate_audio
  } else if (typeof metadata?.generateAudio === 'boolean') {
    rawAudio = metadata.generateAudio
  } else if (typeof metadata?.audio === 'boolean') {
    rawAudio = metadata.audio
  } else if (typeof metadata?.sound === 'string') {
    const normalizedSound = metadata.sound.trim().toLowerCase()
    if (normalizedSound === 'on') rawAudio = true
    else if (normalizedSound === 'off') rawAudio = false
  } else if (typeof record.generate_audio === 'boolean') {
    rawAudio = record.generate_audio
  } else if (typeof record.generateAudio === 'boolean') {
    rawAudio = record.generateAudio
  } else if (typeof record.enable_audio === 'boolean') {
    rawAudio = record.enable_audio
  } else if (typeof record.audio === 'boolean') {
    rawAudio = record.audio
  }
  if (rawAudio !== undefined && profile.supportsAudio) {
    next.nativeAudio = rawAudio
  }

  let rawCameraFixed: boolean | undefined
  if (typeof metadata?.camera_fixed === 'boolean') {
    rawCameraFixed = metadata.camera_fixed
  } else if (typeof record.camera_fixed === 'boolean') {
    rawCameraFixed = record.camera_fixed
  }
  if (rawCameraFixed !== undefined && profile.supportsCameraFixed) {
    next.cameraFixed = rawCameraFixed
  }

  let rawWatermark: boolean | undefined
  if (typeof metadata?.watermark === 'boolean') {
    rawWatermark = metadata.watermark
  } else if (typeof metadata?.aigc_watermark === 'boolean') {
    rawWatermark = metadata.aigc_watermark
  } else if (typeof record.watermark === 'boolean') {
    rawWatermark = record.watermark
  }
  if (rawWatermark !== undefined && profile.supportsWatermark) {
    next.watermark = rawWatermark
  }

  let rawSeed: number | undefined
  if (typeof metadata?.seed === 'number') {
    rawSeed = metadata.seed
  } else if (typeof record.seed === 'number') {
    rawSeed = record.seed
  }
  if (profile.supportsSeed) {
    next.seed = rawSeed !== undefined ? String(rawSeed) : ''
    if (
      (profile.protocol === 'relay-video' ||
        profile.family === 'video-extend') &&
      typeof record.seed === 'string'
    ) {
      next.seed = record.seed.trim()
    }
  }

  if (
    profile.protocol === 'relay-video' ||
    profile.family === 'minimax-h3-upscale'
  ) {
    const durations =
      record.reference_video_durations ?? record.referenceVideoDurations
    next.referenceVideoDurations =
      durations == null ? undefined : [durations].flat().map(Number)
    if (
      profile.family === 'minimax-h3-upscale' &&
      !next.referenceVideoDurations?.length &&
      rawDuration !== undefined
    ) {
      next.referenceVideoDurations = [rawDuration]
    }
  }
  if (profile.protocol === 'relay-video') {
    const options = record.options as Record<string, unknown> | undefined
    const template = record.mode ?? options?.mode
    next.h3Template =
      profile.h3Templates &&
      (template === 'standard' ||
        template === 'dialogue' ||
        template === 'wushu' ||
        template === 'atmosphere')
        ? template
        : undefined
    const task = record.omni_reference_task_type
    next.omniReferenceTaskType =
      profile.supportsOmniReferenceTaskType &&
      (task === 'auto' ||
        task === 'reference' ||
        task === 'edit' ||
        task === 'extend')
        ? task
        : undefined
    next.returnLastFrame =
      profile.supportsReturnLastFrame &&
      typeof record.return_last_frame === 'boolean'
        ? record.return_last_frame
        : undefined
    const effort = record.reasoning_effort
    next.reasoningEffort =
      profile.supportsReasoningEffort && (effort === 'low' || effort === 'high')
        ? effort
        : undefined
  }
  if (
    profile.family === 'video-edit' ||
    profile.family === 'video-upscale' ||
    profile.family === 'video-extend'
  ) {
    next.sourceTaskId =
      typeof record.source_task_id === 'string'
        ? record.source_task_id.trim()
        : undefined
  }
  if (profile.family === 'erase-subtitles') {
    next.regions = Array.isArray(record.regions) ? record.regions : undefined
  }
  if (profile.protocol === 'video-tool') {
    const sourceDuration = record.input_video_seconds ?? record.source_duration
    next.inputVideoSeconds =
      typeof sourceDuration === 'number' ? sourceDuration : undefined
  }

  let rawPromptExtend: boolean | undefined
  if (
    profile.protocol === 'relay-video' &&
    typeof record.prompt_enhance === 'boolean'
  ) {
    rawPromptExtend = record.prompt_enhance
  } else if (typeof record.prompt_extend === 'boolean') {
    rawPromptExtend = record.prompt_extend
  } else if (typeof metadata?.prompt_optimizer === 'boolean') {
    rawPromptExtend = metadata.prompt_optimizer
  }
  if (rawPromptExtend !== undefined && profile.supportsPromptExtend) {
    next.promptExtend = rawPromptExtend
  }
  if (
    (record.shot_type === 'single' || record.shot_type === 'multi') &&
    profile.supportsShotType
  ) {
    next.shotType = record.shot_type
  }
  if (profile.supportsNegativePrompt) {
    const rawNeg =
      (typeof record.negative_prompt === 'string' && record.negative_prompt) ||
      (typeof metadata?.negative_prompt === 'string' &&
        metadata.negative_prompt) ||
      (typeof metadata?.negativePrompt === 'string' &&
        metadata.negativePrompt) ||
      ''
    next.negativePrompt = rawNeg
  }

  if (
    typeof record.engine === 'string' &&
    profile.toolEngines?.includes(record.engine.trim())
  ) {
    next.toolEngine = record.engine.trim()
  }
  if (
    typeof record.mode === 'string' &&
    profile.upscaleModes?.includes(
      record.mode.trim().toLowerCase() as VideoUpscaleMode
    )
  ) {
    next.upscaleMode = record.mode.trim().toLowerCase() as VideoUpscaleMode
  }
  if (typeof record.fps === 'number' && profile.upscaleFpsOptions) {
    const matchedFps = profile.upscaleFpsOptions.find((v) => v === record.fps)
    if (matchedFps !== undefined) next.upscaleFps = matchedFps
  }

  const extracted = extractVideoMediaFromPayload(
    record,
    profile,
    prev.videoTask
  )
  if (
    (record.task === 't2v' ||
      record.task === 'i2v' ||
      record.task === 'ref2v') &&
    profile.modes.includes(record.task)
  ) {
    next.videoTask = record.task
  } else if (
    metadata?.action === 'text_to_video' &&
    profile.modes.includes('t2v')
  ) {
    next.videoTask = 't2v'
  } else {
    if (extracted.some((item) => item.role === 'first_frame')) {
      if (profile.modes.includes('i2v')) next.videoTask = 'i2v'
    } else if (extracted.length > 0 && profile.modes.includes('ref2v')) {
      next.videoTask = 'ref2v'
    } else if (
      (perSecondWan || profile.protocol === 'relay-video') &&
      profile.modes.includes('t2v')
    ) {
      next.videoTask = 't2v'
    }
  }

  return reconcileVideoParams(next, profile, extracted)
}

// Reject non-public literals locally. DNS resolution and reachability belong
// to the gateway, not the browser editing a request.
export function isPublicHttpsMediaUrl(raw: string): boolean {
  if (!/^https:\/\//i.test(raw) || !URL.canParse(raw)) return false
  const url = new URL(raw)
  if (url.username || url.password) return false
  const host = url.hostname.replace(/\.$/, '')
  if (host.startsWith('[')) return /^\[[23][0-9a-f]{3}:/i.test(host)
  if (!host.includes('.') || /\.(localhost|local|internal)$/.test(host)) {
    return false
  }
  if (!/^\d+\.\d+\.\d+\.\d+$/.test(host)) return true
  const [a, b] = host.split('.').map(Number)
  return !(
    a === 0 ||
    a === 10 ||
    a === 127 ||
    a >= 224 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 198 && (b === 18 || b === 19))
  )
}

export function referenceDurationError(
  profile: VideoModelProfile,
  media: VideoMediaItem[]
): string | undefined {
  for (const [role, limit] of [
    ['reference_audio', profile.maxRefAudioTotalSec],
    ['reference_video', profile.maxRefVideoTotalSec],
  ] as const) {
    if (!limit) continue
    let total = 0
    for (const item of media) {
      if (item.role !== role || item.durationSeconds === undefined) continue
      if (!Number.isFinite(item.durationSeconds) || item.durationSeconds <= 0) {
        return role
      }
      total += item.durationSeconds
    }
    if (total > limit) return `${role} ≤ ${limit}s`
  }
}

// Only tiers billed by input duration require the gateway's HTTPS probe.
function meteredVideoUrlError(
  profile: VideoModelProfile,
  resolution: string,
  media: VideoMediaItem[]
): string | undefined {
  if (
    !profile.meteredReferenceResolutions?.some((tier) => tier === resolution)
  ) {
    return
  }
  for (const item of media) {
    if (item.role !== 'reference_video') continue
    const raw = item.url.trim()
    if (!isPublicHttpsMediaUrl(raw)) return 'reference_video: HTTPS URL'
    const url = new URL(raw)
    if (url.port || url.hash) return 'reference_video: HTTPS URL'
  }
}

const omniEditImageFields = [
  'images',
  'reference_images',
  'image',
  'input_reference',
  'input_reference[image_url]',
]
const omniEditFields = new Set([
  'model',
  'prompt',
  'mode',
  'input_video',
  'reference_videos',
  'size',
  'resolution',
  'video_resolution',
  'aspect_ratio',
  ...omniEditImageFields,
])

/** 校验原始字段再回填。通用素材提取会合并别名、扁平化数组，不能用它确定源片数。 */
export function omniEditParameterError(
  record: Record<string, unknown>,
  profile: VideoModelProfile
): string | undefined {
  const unsupported = Object.keys(record).find(
    (key) => !omniEditFields.has(key)
  )
  if (unsupported !== undefined) return unsupported || 'field'
  if ('model' in record && record.model !== 'gemini-omni-1.2-edit') {
    return 'model'
  }
  if ('mode' in record && record.mode !== 'edit') return 'mode'
  if (typeof record.prompt !== 'string' || !record.prompt.trim()) {
    return 'prompt'
  }
  if ('input_video' in record && 'reference_videos' in record) {
    return 'input_video + reference_videos'
  }
  const videos =
    'input_video' in record ? [record.input_video] : record.reference_videos
  if (
    !Array.isArray(videos) ||
    videos.length !== 1 ||
    !isOmniEditSource(videos[0])
  ) {
    return 'reference_videos'
  }

  const fields = omniEditImageFields.filter((key) => key in record)
  if (fields.length > 1) return 'images'
  if (fields.length) {
    const field = fields[0]
    const images =
      field === 'images' || field === 'reference_images'
        ? record[field]
        : [record[field]]
    if (
      !Array.isArray(images) ||
      images.length > Math.min(5, profile.mediaCaps.refImages)
    ) {
      return field
    }
    for (const image of images) {
      let url: unknown = image
      if (image && typeof image === 'object' && !Array.isArray(image)) {
        const keys = Object.keys(image)
        if (keys.length !== 1 || !['url', 'image_url'].includes(keys[0])) {
          return field
        }
        url = image[keys[0]]
      }
      if (!isPublicMediaLink(url, 'omni-edit')) return field
    }
  }

  if ('resolution' in record && 'video_resolution' in record) {
    return 'resolution'
  }
  const resolution =
    'resolution' in record ? record.resolution : record.video_resolution
  if (resolution !== undefined && typeof resolution !== 'string') {
    return 'resolution'
  }
  const tier = profile.resolutions.find(
    (value) => value.toLowerCase() === resolution?.toLowerCase()
  )
  if (resolution !== undefined && !tier) return 'resolution'
  const ratio = profile.ratios.find((value) => value === record.aspect_ratio)
  if ('aspect_ratio' in record && !ratio) return 'aspect_ratio'
  if (
    'size' in record &&
    !(tier ? [tier] : profile.resolutions).some((res) =>
      (ratio ? [ratio] : profile.ratios).some(
        (aspect) => resolvePixelSizeForRatio(res, aspect) === record.size
      )
    )
  ) {
    return 'size'
  }
}

// JSON input must be checked before the form reconciles invalid enums,
// rounds durations, or drops references that do not fit an active slot.
export function orbisVideoParameterError(
  record: Record<string, unknown>,
  profile: VideoModelProfile
): string | undefined {
  if (profile.family === 'gemini-omni-edit') {
    return omniEditParameterError(record, profile)
  }
  // JSON edits can switch between tiers without changing the form selection.
  // Keep the exact-ID constraint on URL-only routes.
  if (!getUrlOnlyRelayModelId(profile) && typeof record.model === 'string') {
    const requested = resolveVideoModelProfile(record.model)
    if (
      requested.meteredReferenceResolutions ||
      profile.meteredReferenceResolutions
    ) {
      profile = requested
    }
  }
  if (profile.meteredReferenceResolutions) {
    const resolution =
      typeof record.resolution === 'string'
        ? record.resolution.trim().toLowerCase()
        : ''
    return meteredVideoUrlError(
      profile,
      resolution || '720p',
      extractVideoMediaFromPayload(record, profile)
    )
  }
  const expectedModel = getUrlOnlyRelayModelId(profile)
  if (!expectedModel) return
  if (record.model !== expectedModel) return 'model'
  if (
    profile.promoModelId &&
    (typeof record.prompt !== 'string' || !record.prompt.trim())
  ) {
    return 'prompt'
  }
  for (const [key, value] of Object.entries(record)) {
    switch (key) {
      case 'model':
        break
      case 'prompt':
        if (typeof value !== 'string') return key
        break
      case 'duration':
        if (
          typeof value !== 'number' ||
          !Number.isInteger(value) ||
          value < profile.minDuration ||
          value > profile.maxDuration
        ) {
          return `duration: ${profile.minDuration}–${profile.maxDuration}s`
        }
        break
      case 'resolution':
        if (!profile.resolutions.some((item) => item === value)) return key
        break
      case 'aspect_ratio':
        if (!profile.ratios.some((item) => item === value)) return key
        break
      case 'generate_audio':
        if (
          typeof value !== 'boolean' ||
          (profile.audioRequired && !value) ||
          (!profile.supportsAudio &&
            (value || profile.promoModelId) &&
            !profile.audioRequired)
        ) {
          return key
        }
        break
      case 'first_frame_url':
      case 'last_frame_url':
        if (
          !profile.modes.includes('i2v') ||
          typeof value !== 'string' ||
          !value.trim()
        ) {
          return key
        }
        break
      case 'reference_images':
      case 'reference_videos':
      case 'reference_audios':
        if (
          !profile.modes.includes('ref2v') ||
          !Array.isArray(value) ||
          value.some((url) => typeof url !== 'string' || !url.trim())
        ) {
          return key
        }
        break
      default:
        return key
    }
  }
  const media = extractVideoMediaFromPayload(record, profile)
  if (profile.promoModelId && !media.length && !profile.modes.includes('t2v')) {
    return `task: ${profile.modes.join(' / ')}`
  }
  const params = syncVideoParamsFromJson(
    record,
    profile,
    createDefaultVideoParams(profile)
  )
  const prompt = typeof record.prompt === 'string' ? record.prompt.trim() : ''
  return validateRelayInput(profile, params, media, prompt)
}

// Explicit relay inputs also need cross-role and URL checks.
function validateRelayInput(
  profile: VideoModelProfile,
  params: VideoStudioParams,
  media: VideoMediaItem[],
  prompt: string
): string | undefined {
  if (!profile.modes.includes(params.videoTask)) {
    return `task: ${profile.modes.join(' / ')}`
  }
  if (!profile.hideDurationControl) {
    if (params.smartDuration && !profile.supportsSmartDuration) {
      return 'duration: -1'
    }
    if (
      profile.allowedDurations &&
      !profile.allowedDurations.includes(params.duration)
    ) {
      return `duration: ${profile.allowedDurations.join(' / ')}s`
    }
    if (
      !params.smartDuration &&
      (!Number.isInteger(params.duration) ||
        params.duration < profile.minDuration ||
        params.duration > profile.maxDuration)
    ) {
      return `duration: ${profile.minDuration}–${profile.maxDuration}s`
    }
  }
  if (profile.family === 'minimax-h3-motion' && prompt) return 'prompt'
  if (
    profile.family === 'erase-subtitles' &&
    (params.regions?.length ?? 0) > 20
  ) {
    return 'regions ≤ 20'
  }
  if (profile.protocol === 'video-tool' && params.inputVideoSeconds != null) {
    const seconds = params.inputVideoSeconds
    const maximum = profile.toolEngines ? 60 : 3600
    if (!Number.isFinite(seconds) || seconds <= 0 || seconds > maximum) {
      return `0 < input_video_seconds ≤ ${maximum}`
    }
  }
  if (profile.maxPromptLength) {
    const length =
      profile.protocol === 'video-tool' ? prompt.length : [...prompt].length
    if (length > profile.maxPromptLength) {
      return `prompt ≤ ${profile.maxPromptLength}`
    }
  }
  if (profile.h3Templates) {
    if (params.h3Template && params.h3Template !== 'standard') {
      if (params.duration > 15) return 'duration: 2–15s'
      if (params.aspectRatio !== '16:9') return 'aspect_ratio: 16:9'
    } else if (params.duration > 15 && prompt) {
      // An empty draft is handled by the required-prompt check. Show a
      // separator error only after the user starts entering the two shots.
      const sections = prompt
        .replaceAll(/\r\n?/g, '\n')
        .split(/\n[ \t]*-------[ \t]*\n/)
      if (
        sections.length !== 2 ||
        sections.some((section) => !section.trim())
      ) {
        return 'prompt: …\n-------\n…'
      }
    }
  }
  if (profile.supportsSeed && params.seed.trim()) {
    const invalid =
      profile.family === 'video-extend'
        ? !/^-?\d+$/.test(params.seed.trim())
        : parseOptionalSeed(params.seed) === undefined
    if (invalid) return 'seed'
  }
  if (
    params.toolEngine &&
    profile.toolEngines &&
    !profile.toolEngines.includes(params.toolEngine)
  ) {
    return 'engine'
  }
  if (
    params.upscaleMode &&
    profile.upscaleModes &&
    !profile.upscaleModes.includes(params.upscaleMode)
  ) {
    return 'mode'
  }
  if (params.upscaleFps !== undefined && profile.upscaleFpsOptions) {
    if (!profile.upscaleFpsOptions.includes(params.upscaleFps)) {
      return 'fps: 0 / 30 / 60'
    }
    if (
      params.upscaleFps &&
      (params.upscaleMode === 'paz' ||
        (params.upscaleMode === 'standard' && params.resolution === '4k'))
    ) {
      return 'fps: 0'
    }
  }
  if (profile.resolutions.length) {
    const resolutions = getEffectiveVideoResolutions(profile, params, media)
    if (!resolutions.includes(params.resolution)) {
      return `resolution: ${resolutions.join(' / ') || params.resolution}`
    }
  }
  if (profile.ratios.length && !profile.ratios.includes(params.aspectRatio)) {
    return `aspect_ratio: ${profile.ratios.join(' / ')}`
  }
  if (
    params.sourceTaskId?.trim() &&
    media.some((item) => item.role === 'reference_video')
  ) {
    return 'video_url + source_task_id'
  }
  if (
    profile.supportsOmniReferenceTaskType &&
    (params.omniReferenceTaskType === 'edit' ||
      params.omniReferenceTaskType === 'extend') &&
    (params.videoTask !== 'ref2v' ||
      !media.some((item) => item.role === 'reference_video' && item.url.trim()))
  ) {
    return (
      t('For video editing or extension, include a reference video.') ||
      'reference_videos'
    )
  }
  const urlOnly = getUrlOnlyRelayModelId(profile)
  if (params.videoTask === 't2v' && !urlOnly) {
    return videoMediaLimitError(profile, params, [])
  }
  const probeError = meteredVideoUrlError(profile, params.resolution, media)
  if (probeError) return probeError
  if (urlOnly) {
    const error = referenceDurationError(profile, media)
    if (error) return error
  }
  const counts = {
    first_frame: 0,
    last_frame: 0,
    reference_image: 0,
    reference_video: 0,
    reference_audio: 0,
  }
  for (const item of media) {
    if (!item.url.trim()) return item.role
    if (urlOnly && !isPublicHttpsMediaUrl(item.url.trim())) {
      return `${item.role}: HTTPS URL`
    }
    if (item.role !== 'reference_audio' && item.sizeBytes !== undefined) {
      const maxMB =
        item.role === 'reference_video'
          ? profile.maxVideoSizeMB
          : profile.maxImageSizeMB
      if (maxMB && item.sizeBytes > maxMB * 1024 * 1024) {
        return `${item.role} ≤ ${maxMB} MB`
      }
    }
    if (
      profile.requiresPublicVideoAudioUrls &&
      (item.role === 'reference_audio' || item.role === 'reference_video') &&
      !/^https?:\/\//i.test(item.url.trim())
    ) {
      return `${item.role}: http(s) URL`
    }
    counts[item.role]++
  }
  const references =
    counts.reference_image + counts.reference_video + counts.reference_audio
  if (
    (profile.exclusiveFrames || profile.orbisModelId) &&
    counts.last_frame &&
    !counts.first_frame
  ) {
    return 'last_frame_url: first_frame_url'
  }
  if (profile.exclusiveFrames && counts.first_frame && references) {
    return 'first_frame_url + reference_*'
  }
  if (
    profile.audioNeedsVisual &&
    counts.reference_audio &&
    !counts.reference_image &&
    !counts.reference_video
  ) {
    return 'reference_audios: reference_images / reference_videos'
  }
  if (
    profile.disallowFirstFrameWithRefs &&
    counts.first_frame &&
    counts.reference_image
  ) {
    return 'first_frame_url + reference_images'
  }
  const limitError = videoMediaLimitError(profile, params, media)
  if (limitError) return limitError
  const durations = params.referenceVideoDurations
  if (durations?.length) {
    if (
      durations.some(
        (duration) =>
          !Number.isFinite(duration) || duration <= 0 || duration > 3600
      )
    ) {
      return '0 < reference_video_durations ≤ 3600'
    }
    if (durations.length !== counts.reference_video) {
      return 'reference_video_durations: reference_videos'
    }
    if (
      profile.maxRefVideoTotalSec &&
      durations.reduce((sum, duration) => sum + duration, 0) >
        profile.maxRefVideoTotalSec
    ) {
      return `reference_video_durations ≤ ${profile.maxRefVideoTotalSec}s`
    }
  }
  return undefined
}

export function validateVideoParams(input: {
  profile: VideoModelProfile
  params: VideoStudioParams
  media: VideoMediaItem[]
  prompt: string
}): VideoParamValidation {
  const { profile, params, media, prompt } = input
  const activeMedia = getActiveVideoMedia(media, params.videoTask)
  if (
    profile.maxPromptLength &&
    [...prompt.trim()].length > profile.maxPromptLength
  ) {
    const error = `prompt ≤ ${profile.maxPromptLength}`
    return {
      valid: false,
      reason: t('Invalid request parameters: {{error}}', { error }) || error,
    }
  }

  const error =
    profile.protocol === 'relay-video' || profile.protocol === 'video-tool'
      ? validateRelayInput(profile, params, media, prompt.trim())
      : videoMediaLimitError(profile, params, activeMedia)
  if (error) {
    return {
      valid: false,
      reason: t('Invalid request parameters: {{error}}', { error }) || error,
    }
  }

  if (params.videoTask === 'i2v') {
    const hasFirstFrame = activeMedia.some(
      (item) => item.role === 'first_frame'
    )
    if (!hasFirstFrame) {
      return {
        valid: false,
        reason: profile.modes.includes('t2v')
          ? '首尾帧模式请先添加首帧图片链接，或切换为「文生视频」模式直接生成。'
          : '首尾帧模式请先添加首帧图片链接。',
      }
    }
  }

  if (profile.requiresSourceVideo) {
    const hasVideo = activeMedia.some((item) => item.role === 'reference_video')
    if (!hasVideo && !params.sourceTaskId?.trim()) {
      return {
        valid: false,
        reason: '请先添加源视频公网链接。',
      }
    }
    if (profile.family === 'minimax-h3-motion') {
      const hasImage = activeMedia.some(
        (item) => item.role === 'reference_image' || item.role === 'first_frame'
      )
      if (!hasImage) {
        return {
          valid: false,
          reason: '动作迁移需同时提供 1 张目标人物图与 1 段驱动视频。',
        }
      }
    }
  }

  if (
    params.videoTask === 'ref2v' &&
    activeMedia.length === 0 &&
    !params.sourceTaskId?.trim()
  ) {
    return {
      valid: false,
      reason: profile.modes.includes('t2v')
        ? '参考生成模式请至少添加 1 个参考素材，或切换为「文生视频」模式直接生成。'
        : '参考生成模式请至少添加 1 个参考素材。',
    }
  }

  if (profile.protocol === 'muse') {
    const nonHttps = activeMedia.find(
      (item) => !item.url.toLowerCase().startsWith('https://')
    )
    if (nonHttps) {
      return {
        valid: false,
        reason: 'Muse 参考图须使用公网 HTTPS 链接（以 https:// 开头）。',
      }
    }
  }

  if (profile.protocol === 'taco') {
    const nonHttpMedia = activeMedia.find(
      (item) =>
        (item.role === 'reference_video' || item.role === 'reference_audio') &&
        !/^https?:\/\//i.test(item.url.trim())
    )
    if (nonHttpMedia) {
      return {
        valid: false,
        reason:
          'Taco 2.0 参考视频与参考音频须使用公网 http(s) 链接，不支持 base64/data URI。',
      }
    }
  }

  if (profile.imageUploadFormat === 'data-url' && activeMedia.length > 0) {
    const hasInvalidInlineImage = activeMedia.some(
      (item) => !/^data:image\/(?:jpeg|jpg|png);base64,/i.test(item.url.trim())
    )
    if (hasInvalidInlineImage) {
      return {
        valid: false,
        reason:
          '该模型仅支持本地 JPEG/PNG 图片（data:image/jpeg 或 data:image/png base64），请点击上传本地图片。',
      }
    }
  }

  if (profile.imageUploadFormat === 'url' && activeMedia.length > 0) {
    const hasDataUrl = activeMedia.some((item) =>
      /^data:/i.test(item.url.trim())
    )
    if (hasDataUrl) {
      return {
        valid: false,
        reason: '该模型要求参考素材为公网 URL，不支持本地 base64 data URL。',
      }
    }
  }

  if (!prompt.trim() && !isVideoPromptOptional(profile, params, activeMedia)) {
    return {
      valid: false,
      reason: '请输入视频提示词。',
    }
  }

  if (
    profile.supportsSeed &&
    profile.protocol !== 'relay-video' &&
    profile.protocol !== 'video-tool' &&
    params.seed.trim()
  ) {
    const parsed = parseOptionalSeed(params.seed)
    const minSeed = profile.seedMin ?? -1
    if (parsed === undefined || parsed < minSeed || parsed > 2147483647) {
      return {
        valid: false,
        reason: `随机种子须为 ${minSeed} 到 2147483647 之间的整数。`,
      }
    }
  }

  return { valid: true }
}

function extractFirstString(...candidates: unknown[]): string | undefined {
  for (const candidate of candidates) {
    if (typeof candidate === 'string' && candidate.trim()) {
      return candidate.trim()
    }
  }
  return undefined
}

function parseProgressNumber(raw: unknown): number | undefined {
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return Math.min(100, Math.max(0, Math.round(raw)))
  }
  if (typeof raw === 'string') {
    const match = raw.match(/(\d+(?:\.\d+)?)/)
    if (match) {
      const value = Number.parseFloat(match[1])
      if (Number.isFinite(value)) {
        return Math.min(100, Math.max(0, Math.round(value)))
      }
    }
  }
  return undefined
}

export function parseVideoTaskStatusResponse(
  payload: unknown,
  fallbackTaskId = ''
): ParsedVideoTaskStatus {
  const root =
    payload && typeof payload === 'object'
      ? (payload as Record<string, unknown>)
      : {}
  const data =
    root.data && typeof root.data === 'object' && !Array.isArray(root.data)
      ? (root.data as Record<string, unknown>)
      : undefined
  const output =
    root.output && typeof root.output === 'object'
      ? (root.output as Record<string, unknown>)
      : undefined
  const metadata =
    root.metadata && typeof root.metadata === 'object'
      ? (root.metadata as Record<string, unknown>)
      : undefined
  const dataMetadata =
    data?.metadata && typeof data.metadata === 'object'
      ? (data.metadata as Record<string, unknown>)
      : undefined
  const firstDataItem =
    Array.isArray(root.data) && root.data[0] && typeof root.data[0] === 'object'
      ? (root.data[0] as Record<string, unknown>)
      : undefined
  const firstOutput =
    Array.isArray(root.outputs) &&
    root.outputs[0] &&
    typeof root.outputs[0] === 'object'
      ? (root.outputs[0] as Record<string, unknown>)
      : undefined
  const firstNestedOutput =
    Array.isArray(data?.outputs) &&
    data.outputs[0] &&
    typeof data.outputs[0] === 'object'
      ? (data.outputs[0] as Record<string, unknown>)
      : undefined

  const taskId =
    extractFirstString(
      root.task_id,
      root.id,
      data?.task_id,
      data?.id,
      fallbackTaskId
    ) ?? ''

  const rawStatus =
    extractFirstString(root.status, data?.status, output?.task_status) ??
    'queued'
  const normalizedStatus = rawStatus.toLowerCase()

  const resultUrl = extractFirstString(
    firstOutput?.content_url,
    firstOutput?.url,
    firstOutput?.download_url,
    firstNestedOutput?.content_url,
    firstNestedOutput?.url,
    metadata?.url,
    Array.isArray(metadata?.urls) ? metadata.urls[0] : undefined,
    dataMetadata?.url,
    Array.isArray(dataMetadata?.urls) ? dataMetadata.urls[0] : undefined,
    root.result_url,
    root.video_url,
    root.url,
    root.download_url,
    data?.result_url,
    data?.video_url,
    data?.url,
    output?.video_url,
    output?.url,
    firstDataItem?.url
  )

  const progress = parseProgressNumber(root.progress ?? data?.progress)

  const errorObj =
    (root.error && typeof root.error === 'object'
      ? (root.error as Record<string, unknown>)
      : undefined) ??
    (data?.error && typeof data.error === 'object'
      ? (data.error as Record<string, unknown>)
      : undefined)

  const errorMessage = extractFirstString(
    errorObj?.message,
    root.fail_reason,
    data?.fail_reason,
    root.failure_reason,
    root.message
  )

  let state: VideoAsyncTaskPhase = 'running'
  if (
    ['completed', 'succeeded', 'success', 'done', 'finished'].includes(
      normalizedStatus
    )
  ) {
    const isModerationBlocked =
      !resultUrl &&
      typeof errorObj?.code === 'string' &&
      errorObj.code.toLowerCase() === 'moderation_blocked'
    state = isModerationBlocked ? 'failed' : 'completed'
  } else if (
    [
      'failed',
      'failure',
      'error',
      'cancelled',
      'canceled',
      'expired',
      'rejected',
    ].includes(normalizedStatus)
  ) {
    state = 'failed'
  } else if (
    ['queued', 'pending', 'submitted', 'not_start', 'created'].includes(
      normalizedStatus
    )
  ) {
    state = 'queued'
  }

  return {
    taskId,
    rawStatus,
    state,
    progress,
    resultUrl,
    errorMessage: state === 'failed' ? errorMessage : undefined,
  }
}

export function resolveVideoDownloadTarget(
  taskId: string,
  resultUrl: string | undefined,
  endpointPath: string
): VideoDownloadResolution {
  const normalizedBase = endpointPath.replace(/\/+$/, '') || '/v1/videos'
  const fallbackContentPath = `${normalizedBase}/${encodeURIComponent(taskId)}/content`

  if (!resultUrl) {
    return { url: fallbackContentPath, requiresAuth: true }
  }

  if (resultUrl.startsWith('/')) {
    return { url: resultUrl, requiresAuth: true }
  }

  try {
    const parsed = new URL(resultUrl)
    const pathname = parsed.pathname.replace(/\/+$/, '')
    const isContentEndpoint =
      pathname.endsWith('/content') &&
      (pathname.includes('/v1/videos/') ||
        pathname.includes('/v1/video/generations/'))
    if (isContentEndpoint) {
      return { url: `${parsed.pathname}${parsed.search}`, requiresAuth: true }
    }
    if (
      typeof window !== 'undefined' &&
      parsed.origin === window.location.origin &&
      pathname.startsWith('/v1/')
    ) {
      return { url: `${parsed.pathname}${parsed.search}`, requiresAuth: true }
    }
  } catch {
    return { url: fallbackContentPath, requiresAuth: true }
  }

  return { url: resultUrl, requiresAuth: false }
}

export function buildVideoPollingGuideSnippets(input: {
  baseUrl: string
  endpointPath: string
  payloadJson: string
  taskId?: string
}): VideoPollingGuideSnippets {
  const baseUrl = input.baseUrl.replace(/\/+$/, '')
  const endpointPath = input.endpointPath.startsWith('/')
    ? input.endpointPath
    : `/${input.endpointPath}`
  const taskIdToken = input.taskId?.trim() || 'task_xxxxxxxxxxxxxxxxxxxxxxxx'
  const singleLinePayload = input.payloadJson.replaceAll(/\r?\n/g, '\n')

  const submitCurl = [
    `curl -X POST "${baseUrl}${endpointPath}" \\`,
    '  -H "Authorization: Bearer $MAGIROUTER_API_KEY" \\',
    '  -H "Content-Type: application/json" \\',
    `  -d '${singleLinePayload}'`,
  ].join('\n')

  const pollCurl = [
    `curl "${baseUrl}${endpointPath}/${taskIdToken}" \\`,
    '  -H "Authorization: Bearer $MAGIROUTER_API_KEY"',
  ].join('\n')

  const downloadCurl = [
    `curl -L "${baseUrl}${endpointPath}/${taskIdToken}/content" \\`,
    '  -H "Authorization: Bearer $MAGIROUTER_API_KEY" \\',
    '  -o output.mp4',
  ].join('\n')

  const bashScript = [
    '#!/usr/bin/env bash',
    'set -euo pipefail',
    `BASE_URL="${baseUrl}"`,
    'API_KEY="$MAGIROUTER_API_KEY"',
    '',
    '# 第 1 步：创建视频任务（仅提交一次，拿到 task_id 后不要重复提交）',
    `CREATE_RES=$(curl -sS -X POST "$BASE_URL${endpointPath}" \\`,
    '  -H "Authorization: Bearer $API_KEY" \\',
    '  -H "Content-Type: application/json" \\',
    `  -d '${singleLinePayload}')`,
    'TASK_ID=$(echo "$CREATE_RES" | jq -r ".task_id // .id")',
    'echo "任务已创建: $TASK_ID"',
    '',
    '# 第 2 步：每隔 5 秒轮询一次任务状态',
    'while true; do',
    `  STATUS_RES=$(curl -sS "$BASE_URL${endpointPath}/$TASK_ID" -H "Authorization: Bearer $API_KEY")`,
    '  STATUS=$(echo "$STATUS_RES" | jq -r ".status")',
    '  PROGRESS=$(echo "$STATUS_RES" | jq -r ".progress // 0")',
    '  echo "当前状态: $STATUS ($PROGRESS%)"',
    '  if [ "$STATUS" = "completed" ] || [ "$STATUS" = "succeeded" ]; then',
    '    break',
    '  elif [ "$STATUS" = "failed" ] || [ "$STATUS" = "cancelled" ]; then',
    '    echo "生成失败: $STATUS_RES" >&2',
    '    exit 1',
    '  fi',
    '  sleep 5',
    'done',
    '',
    '# 第 3 步：携带 API Key 下载成品视频',
    `curl -L "$BASE_URL${endpointPath}/$TASK_ID/content" \\`,
    '  -H "Authorization: Bearer $API_KEY" \\',
    '  -o "${TASK_ID}.mp4"',
    'echo "已保存到 ${TASK_ID}.mp4"',
  ].join('\n')

  const powershellScript = [
    `$BaseUrl = "${baseUrl}"`,
    '$Headers = @{ Authorization = "Bearer $env:MAGIROUTER_API_KEY" }',
    "$Body = @'",
    singleLinePayload,
    "'@",
    '',
    '# 第 1 步：创建视频任务（拿到 task_id 后勿重复提交）',
    `$Created = Invoke-RestMethod -Method Post -Uri "$BaseUrl${endpointPath}" -Headers $Headers -ContentType "application/json" -Body $Body`,
    '$TaskId = if ($Created.task_id) { $Created.task_id } else { $Created.id }',
    'Write-Host "任务已创建: $TaskId"',
    '',
    '# 第 2 步：每隔 5 秒查询进度',
    'do {',
    '  Start-Sleep -Seconds 5',
    `  $Status = Invoke-RestMethod -Method Get -Uri "$BaseUrl${endpointPath}/$TaskId" -Headers $Headers`,
    '  Write-Host "当前状态: $($Status.status) ($($Status.progress)%)"',
    '  if ($Status.status -in @("failed", "cancelled")) { throw "任务失败: $($Status | ConvertTo-Json -Compress)" }',
    '} while ($Status.status -notin @("completed", "succeeded"))',
    '',
    '# 第 3 步：下载成品视频',
    `Invoke-WebRequest -Uri "$BaseUrl${endpointPath}/$TaskId/content" -Headers $Headers -OutFile "$TaskId.mp4"`,
    'Write-Host "已保存到 $TaskId.mp4"',
  ].join('\n')

  return {
    submitCurl,
    pollCurl,
    downloadCurl,
    bashScript,
    powershellScript,
  }
}
