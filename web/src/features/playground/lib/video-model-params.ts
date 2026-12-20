import type { BillingUsageSchema, PricingModel } from '@/features/pricing/types'
import { getConfiguredTaskCapabilities } from '@/lib/model-task-capabilities'
import {
  getConfiguredVideoConstraints,
  type VideoConstraintMode,
  type VideoConstraintRatio,
  type VideoModelConstraints,
} from '@/lib/video-model-constraints'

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

export type VideoAspectRatioOption = VideoConstraintRatio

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
}

export type WanShotType = 'single' | 'multi'

export type VideoUpscaleMode = 'standard' | 'cinema' | 'paz'
export type VideoUpscaleFps = 0 | 30 | 60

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
  requiresSourceVideo?: boolean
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

function matchPluginFallbackProfile(
  pricingModel?: PricingModel
): BaseVideoProfile | undefined {
  const pluginKeys = (pricingModel?.billing_plugin_variants ?? []).map((item) =>
    item.plugin_key.trim().toLowerCase()
  )
  for (const key of pluginKeys) {
    if (key === 'sora') {
      return createSoraBase('sora-2-pro', 'Sora 2', ['720p', '1080p'])
    }
    if (key === 'google' || key === 'vertex-ai') {
      return createVeoBase('veo-3.1', 'Google Veo', ['720p', '1080p', '4k'])
    }
    if (key === 'kling') {
      return createKlingBase('kling-v3', 'Kling', {
        qualityModes: ['std', 'pro', '4k'],
        minDuration: 3,
        maxDuration: 15,
        supportsAudio: true,
      })
    }
    if (key === 'vidu') {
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
    if (key === 'xai') {
      return createXaiBase(
        'grok-imagine-video-1.5',
        'Grok Imagine Video',
        ['480p', '720p', '1080p'],
        '720p'
      )
    }
    if (key === 'hailuo') {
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
    if (key === 'jimeng') {
      return createJimengBase('jimeng-3.0', '即梦视频', [])
    }
    if (key === 'doubao') {
      return createSeedanceBase(
        'seedance-2.5',
        'Doubao Seedance',
        ['480p', '720p', '1080p', '4k'],
        30
      )
    }
    if (key === 'alibaba') {
      return createWan3Base('wan-3.0', 'Alibaba Wan')
    }
  }
  return undefined
}

const RELAY_PLUGIN_KEYS = new Set(['relay-808', 'relay-kazang', 'relay-chipan'])
const RELAY_SCHEMA_KEYS = [
  'has_reference_video',
  'input_video_seconds',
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

function isNoRefVideoModel(normalized: string): boolean {
  if (/(?:-|^)novideo(?:$|-)/.test(normalized)) {
    return true
  }
  return /(?:-|^)受限(?:$|-)/.test(normalized) && !isFreeVideoModel(normalized)
}

function isUnifiedRelayVideoModel(
  normalized: string,
  pricingModel?: PricingModel
): boolean {
  const variants = pricingModel?.billing_plugin_variants ?? []
  if (
    variants.some((item) =>
      RELAY_PLUGIN_KEYS.has(item.plugin_key.trim().toLowerCase())
    )
  ) {
    return true
  }
  const schema = pricingModel?.billing_usage_schema
  if (schema && RELAY_SCHEMA_KEYS.some((key) => Boolean(schema[key]))) {
    return true
  }
  return (
    /seedance[-.]?2[-.]?6/.test(normalized) ||
    /(?:-|^)(?:freevideo|novideo|视参免费|受限|按条)(?:$|-)/.test(normalized) ||
    normalized.startsWith('happywan') ||
    /^pixverse[-.]?v?7/.test(normalized) ||
    /^kling[-.]?4[-.]?5/.test(normalized) ||
    /^(?:kivo-)?(?:erase-subtitles|video-upscale|video-edit|video-extend)$/.test(
      normalized
    ) ||
    normalized.startsWith('relayvsr') ||
    /^minimax[-.]?h3[-.](?:upscale|motion|call|按条|lite)/.test(normalized) ||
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
    supportsAudio?: boolean
    defaultAudio?: boolean
    supportsSeed?: boolean
    mediaCaps: VideoMediaCaps
    mediaNote?: string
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
    supportsSmartDuration: false,
    supportsAudio: options.supportsAudio ?? true,
    defaultAudio: options.defaultAudio ?? true,
    supportsCameraFixed: false,
    defaultCameraFixed: false,
    supportsWatermark: false,
    defaultWatermark: false,
    supportsSeed: options.supportsSeed ?? true,
    seedMin: 0,
    supportsPromptExtend: false,
    defaultPromptExtend: false,
    supportsShotType: false,
    supportsNegativePrompt: false,
    promptOptionalWithMedia: false,
    imageUploadFormat: 'any',
    mediaCaps: options.mediaCaps,
    mediaNote: options.mediaNote,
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
    ratios: [],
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
    supportsSeed: false,
    supportsPromptExtend: false,
    defaultPromptExtend: false,
    supportsShotType: false,
    supportsNegativePrompt: false,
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

  const useRelayVideo = isUnifiedRelayVideoModel(normalized, pricingModel)

  // Video processing tools
  const toolModelName = stripLegacyKivoPrefix(normalized)
  if (toolModelName === 'erase-subtitles') {
    return createVideoToolBase('erase-subtitles', '字幕擦除', {
      resolutions: ['480p', '720p', '1080p', '2k', '4k'],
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
      upscaleModes: ['standard', 'cinema', 'paz'],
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
      defaultDuration: 5,
      toolEngines: ['seedance-2.5-flash', 'seedance-2.5'],
      defaultToolEngine: 'seedance-2.5-flash',
      mediaCaps: {
        firstFrame: 0,
        lastFrame: 0,
        refImages: 20,
        refVideos: 10,
        refAudios: 10,
      },
      mediaNote: '至少提供 1 段源视频公网 URL，续写时长 4–30s。',
    })
  }
  if (normalized === 'relayvsr-upscale') {
    return createVideoToolBase('relayvsr-upscale', 'RelayVSR 视频超分', {
      resolutions: ['1080p', '2k', '4k'],
      defaultResolution: '2k',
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
      mediaNote: '传入 1 段源视频公网 URL，支持 1080p / 2k / 4k 高质量超分。',
    })
  }
  if (normalized === 'minimax-h3-upscale') {
    return createVideoToolBase('minimax-h3-upscale', 'MiniMax H3 视频超分', {
      resolutions: ['480p', '720p', '1080p'],
      defaultResolution: '1080p',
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
      modes: ['i2v', 'ref2v'],
      resolutions: ['480p', '720p'],
      defaultResolution: '720p',
      minDuration: 2,
      maxDuration: 15,
      hideDurationControl: true,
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

  // Stage 2 unified relay models
  if (/seedance[-.]?2[-.]?6[-.]?flash/.test(normalized)) {
    return createRelayVideoBase('seedance-2.6-flash', 'Seedance 2.6 Flash', {
      resolutions: isPerCallVideoModel(normalized)
        ? ['720p']
        : ['720p', '1080p'],
      minDuration: 4,
      maxDuration: 30,
      mediaCaps: {
        firstFrame: 1,
        lastFrame: 1,
        refImages: 10,
        refVideos: isNoRefVideoModel(normalized) ? 0 : 5,
        refAudios: 5,
      },
    })
  }
  if (/seedance[-.]?2[-.]?6/.test(normalized)) {
    return createRelayVideoBase('seedance-2.6', 'Seedance 2.6', {
      resolutions:
        normalized.includes('720p') || isPerCallVideoModel(normalized)
          ? ['720p']
          : ['720p', '1080p', '4k'],
      minDuration: 4,
      maxDuration: 30,
      mediaCaps: {
        firstFrame: 1,
        lastFrame: 1,
        refImages: 20,
        refVideos: isNoRefVideoModel(normalized) ? 0 : 10,
        refAudios: 10,
      },
    })
  }
  if (/^happywan[-.]?prime/.test(normalized)) {
    return createRelayVideoBase('happywan-prime', 'HappyWan Prime', {
      resolutions: ['480p', '720p', '1080p'],
      minDuration: 4,
      maxDuration: 45,
      mediaCaps: {
        firstFrame: 1,
        lastFrame: 1,
        refImages: 20,
        refVideos: 10,
        refAudios: 10,
      },
    })
  }
  if (normalized.startsWith('happywan')) {
    return createRelayVideoBase('happywan', 'HappyWan', {
      resolutions: ['480p', '720p', '1080p'],
      minDuration: 2,
      maxDuration: 45,
      mediaCaps: {
        firstFrame: 1,
        lastFrame: 1,
        refImages: 20,
        refVideos: 10,
        refAudios: 10,
      },
    })
  }
  if (/^pixverse[-.]?v?7/.test(normalized)) {
    return createRelayVideoBase('pixverse-v7', 'PixVerse v7', {
      resolutions: ['480p', '720p', '1080p', '2k'],
      minDuration: 4,
      maxDuration: 60,
      mediaCaps: {
        firstFrame: 1,
        lastFrame: 0,
        refImages: 20,
        refVideos: 5,
        refAudios: 5,
      },
    })
  }
  if (/^kling[-.]?4[-.]?5[-.]?draft/.test(normalized)) {
    return createRelayVideoBase('kling-4.5-draft', 'Kling 4.5 Draft', {
      modes: ['t2v', 'i2v'],
      resolutions: ['480p'],
      minDuration: 4,
      maxDuration: 45,
      supportsAudio: false,
      defaultAudio: false,
      mediaCaps: {
        firstFrame: 1,
        lastFrame: 1,
        refImages: 2,
        refVideos: 0,
        refAudios: 0,
      },
    })
  }
  if (/^kling[-.]?4[-.]?5/.test(normalized)) {
    return createRelayVideoBase('kling-4.5', 'Kling 4.5', {
      modes: ['t2v', 'i2v'],
      resolutions: ['1080p'],
      minDuration: 4,
      maxDuration: 45,
      supportsAudio: false,
      defaultAudio: false,
      mediaCaps: {
        firstFrame: 1,
        lastFrame: 1,
        refImages: 2,
        refVideos: 0,
        refAudios: 0,
      },
    })
  }

  if (useRelayVideo) {
    if (/seedance[-.]?2[-.]?5[-.]?flash/.test(normalized)) {
      return createRelayVideoBase('seedance-2.5-flash', 'Seedance 2.5 Flash', {
        resolutions: normalized.includes('720p') ? ['720p'] : ['480p', '720p'],
        minDuration: 4,
        maxDuration: 30,
        mediaCaps: {
          firstFrame: 1,
          lastFrame: 1,
          refImages: 20,
          refVideos: 5,
          refAudios: 10,
        },
      })
    }
    if (/seedance[-.]?2[-.]?5/.test(normalized)) {
      const isPerCall = isPerCallVideoModel(normalized)
      const isFaceNoFrame = normalized.includes('face') && isPerCall
      return createRelayVideoBase('seedance-2.5', 'Seedance 2.5', {
        resolutions: isPerCall
          ? ['720p', '1080p']
          : ['480p', '720p', '1080p', '4k'],
        minDuration:
          normalized.includes('face') &&
          isFreeVideoModel(normalized) &&
          !isPerCall
            ? 5
            : 4,
        maxDuration: 30,
        mediaCaps: {
          firstFrame: isFaceNoFrame ? 0 : 1,
          lastFrame: isFaceNoFrame ? 0 : 1,
          refImages: 20,
          refVideos: isNoRefVideoModel(normalized) ? 0 : 10,
          refAudios: 10,
        },
      })
    }
    if (/seedance[-.]?2[-.]?0[-.]?fast/.test(normalized)) {
      return createRelayVideoBase('seedance-2.0-fast', 'Seedance 2.0 Fast', {
        resolutions: ['480p', '720p'],
        minDuration: 4,
        maxDuration: 15,
        mediaCaps: {
          firstFrame: 1,
          lastFrame: 1,
          refImages: 9,
          refVideos: isNoRefVideoModel(normalized) ? 0 : 3,
          refAudios: 3,
        },
      })
    }
    if (/seedance[-.]?2[-.]?0[-.]?mini/.test(normalized)) {
      return createRelayVideoBase('seedance-2.0-mini', 'Seedance 2.0 Mini', {
        resolutions: ['480p', '720p'],
        minDuration: 4,
        maxDuration: 15,
        mediaCaps: {
          firstFrame: 1,
          lastFrame: 1,
          refImages: 9,
          refVideos: isNoRefVideoModel(normalized) ? 0 : 3,
          refAudios: 3,
        },
      })
    }
    if (/seedance[-.]?2[-.]?0/.test(normalized)) {
      return createRelayVideoBase('seedance-2.0', 'Seedance 2.0', {
        resolutions: ['480p', '720p', '1080p', '4k'],
        minDuration: 4,
        maxDuration: 15,
        mediaCaps: {
          firstFrame: 1,
          lastFrame: 1,
          refImages: 9,
          refVideos: 3,
          refAudios: 3,
        },
      })
    }
    if (/wan[-.]?3(?:\.0|-0).*prime/.test(normalized)) {
      return createRelayVideoBase('wan-3.0-prime', 'Wan 3.0 Prime', {
        resolutions: ['480p', '720p', '1080p'],
        minDuration: 2,
        maxDuration: 30,
        mediaCaps: {
          firstFrame: 1,
          lastFrame: 1,
          refImages: 10,
          refVideos: 5,
          refAudios: 5,
        },
      })
    }
    if (/wan[-.]?3(?:\.0|-0)/.test(normalized)) {
      return createRelayVideoBase('wan-3.0', 'Wan 3.0', {
        resolutions: ['480p', '720p', '1080p'],
        minDuration: 2,
        maxDuration: 30,
        mediaCaps: {
          firstFrame: 1,
          lastFrame: 1,
          refImages: 10,
          refVideos: 5,
          refAudios: 5,
        },
      })
    }
    if (/minimax[-.]?h3/.test(normalized)) {
      const isPerCall = isPerCallVideoModel(normalized)
      const isNoRef = isNoRefVideoModel(normalized)
      let h3Resolutions: VideoResolutionOption[] = [
        '480p',
        '768p',
        '1080p',
        '2k',
        '4k',
      ]
      if (normalized.includes('lite')) {
        h3Resolutions = ['480p', '768p']
      } else if (isPerCall) {
        h3Resolutions = ['768p']
      }
      return createRelayVideoBase('minimax-h3', 'MiniMax H3', {
        resolutions: h3Resolutions,
        minDuration: isPerCall ? 2 : 4,
        maxDuration: isPerCall ? 30 : 15,
        supportsAudio: false,
        defaultAudio: false,
        mediaCaps: {
          firstFrame: 1,
          lastFrame: 1,
          refImages: 9,
          refVideos: isNoRef ? 0 : 3,
          refAudios: isNoRef ? 0 : 3,
        },
      })
    }
    if (/gemini[-.]?omni/.test(normalized)) {
      return createRelayVideoBase('gemini-omni', 'Gemini Omni Flash', {
        resolutions: ['360p', '720p', '1080p', '4k'],
        ratios: [...TWO_RATIOS],
        minDuration: 3,
        maxDuration: 15,
        mediaCaps: {
          firstFrame: 1,
          lastFrame: 0,
          refImages: 14,
          refVideos: 3,
          refAudios: 0,
        },
      })
    }
    if (/grok[-.]?imagine[-.]?video[-.]?1[-.]?5/.test(normalized)) {
      return createRelayVideoBase(
        'grok-imagine-video-1.5',
        normalized.includes('lite')
          ? 'Grok Imagine Video 1.5 Lite'
          : 'Grok Imagine Video 1.5',
        {
          modes: ['t2v', 'i2v'],
          resolutions: ['480p', '720p', '1080p'],
          minDuration: 4,
          maxDuration: 15,
          mediaCaps: {
            firstFrame: 1,
            lastFrame: 1,
            refImages: 14,
            refVideos: 0,
            refAudios: 0,
          },
        }
      )
    }
    if (/magi[-.]?2/.test(normalized)) {
      const isFree = isFreeVideoModel(normalized)
      const isNoRef = isNoRefVideoModel(normalized)
      return createRelayVideoBase('magi-2', 'MAGI-2', {
        resolutions: ['1080p'],
        minDuration: 4,
        maxDuration: 30,
        mediaCaps: {
          firstFrame: isFree ? 0 : 1,
          lastFrame: 0,
          refImages: 10,
          refVideos: isNoRef ? 0 : 5,
          refAudios: isNoRef ? 0 : 5,
        },
      })
    }
    if (normalized.startsWith('muse')) {
      return createRelayVideoBase('muse', 'Muse Video 2', {
        modes: ['t2v', 'ref2v'],
        resolutions: ['720p'],
        minDuration: 4,
        maxDuration: 180,
        defaultDuration: 5,
        supportsAudio: false,
        defaultAudio: false,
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
  if (/wan[-.]?2[-.]?2[-.]?s2v/.test(normalized)) {
    return createWanLegacyBase('wan-2.2-s2v', 'Wan 2.2 S2V', {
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
  }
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

function orderVideoTaskModes(modes: readonly VideoTaskMode[]): VideoTaskMode[] {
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
  if (constraints.modes?.length) {
    profile.modes = [...constraints.modes]
    if (
      constraints.modes.includes('i2v') &&
      profile.mediaCaps.firstFrame === 0
    ) {
      profile.mediaCaps.firstFrame = 1
    }
  }
  if (constraints.resolutions?.length) {
    const mapped: VideoResolutionOption[] = []
    for (const item of constraints.resolutions) {
      const formatted = formatResolutionForProtocol(item, profile.protocol)
      if (formatted && !mapped.includes(formatted)) {
        mapped.push(formatted)
      }
    }
    if (mapped.length > 0) {
      profile.resolutions = mapped
    }
  }
  if (constraints.ratios?.length) {
    profile.ratios = [...constraints.ratios]
  }
  if (constraints.minDuration !== undefined) {
    profile.minDuration = constraints.minDuration
  }
  if (constraints.maxDuration !== undefined) {
    profile.maxDuration = constraints.maxDuration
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
    profile.allowedDurations = filtered.length > 0 ? filtered : undefined
  }
  if (constraints.maxRefImages !== undefined) {
    profile.mediaCaps.refImages = constraints.maxRefImages
  }
  if (constraints.maxRefVideos !== undefined) {
    profile.mediaCaps.refVideos = constraints.maxRefVideos
  }
  if (constraints.maxRefAudios !== undefined) {
    profile.mediaCaps.refAudios = constraints.maxRefAudios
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

function hasPluginVariantKey(
  pricingModel: PricingModel | undefined,
  key: string
): boolean {
  return Boolean(
    pricingModel?.billing_plugin_variants?.some(
      (variant) => variant.plugin_key.trim().toLowerCase() === key
    )
  )
}

export function resolveVideoModelProfile(
  model?: PricingModel | string
): VideoModelProfile {
  const modelName = typeof model === 'string' ? model : model?.model_name
  const pricingModel = typeof model === 'string' ? undefined : model
  const base = cloneBaseProfile(matchBaseProfile(modelName, pricingModel))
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
      hasPluginVariantKey(pricingModel, 'vertex-ai'))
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

  if (!hasAnyRefCapability(narrowed.mediaCaps)) {
    narrowed.modes = narrowed.modes.filter((mode) => mode !== 'ref2v')
  }
  if (narrowed.mediaCaps.firstFrame === 0) {
    narrowed.modes = narrowed.modes.filter((mode) => mode !== 'i2v')
  }
  narrowed.modes = orderVideoTaskModes(narrowed.modes)
  if (narrowed.modes.length === 0) {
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
  params: Pick<VideoStudioParams, 'videoTask'>,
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
    }
  }

  return { minDuration, maxDuration, allowedDurations }
}

export function getEffectiveVideoResolutions(
  profile: VideoModelProfile,
  params: Pick<
    VideoStudioParams,
    'videoTask' | 'duration' | 'toolEngine' | 'upscaleMode'
  >,
  media: VideoMediaItem[] = []
): VideoResolutionOption[] {
  if (profile.resolutions.length === 0) return []
  let list = [...profile.resolutions]

  if (profile.family === 'video-edit' && params.toolEngine) {
    const allowed = VIDEO_TOOL_EDIT_ENGINE_RESOLUTIONS[params.toolEngine]
    if (allowed) {
      const filtered = list.filter((res) =>
        allowed.includes(res.toLowerCase() as VideoResolutionOption)
      )
      if (filtered.length > 0) list = filtered
    }
  }
  if (profile.family === 'video-extend' && params.toolEngine) {
    const allowed = VIDEO_TOOL_EXTEND_ENGINE_RESOLUTIONS[params.toolEngine]
    if (allowed) {
      const filtered = list.filter((res) =>
        allowed.includes(res.toLowerCase() as VideoResolutionOption)
      )
      if (filtered.length > 0) list = filtered
    }
  }
  if (profile.family === 'video-upscale' && params.upscaleMode === 'paz') {
    const filtered = list.filter(
      (res) => res.toLowerCase() === '2k' || res.toLowerCase() === '4k'
    )
    if (filtered.length > 0) list = filtered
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
  params: Pick<VideoStudioParams, 'videoTask'>
): VideoAspectRatioOption[] {
  if (profile.ratios.length === 0) return []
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
  params: Pick<VideoStudioParams, 'videoTask'>,
  activeMedia: VideoMediaItem[]
): boolean {
  if (activeMedia.length === 0) return false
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
    if (resolutions.length > 0) {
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
  const effectiveDur = getEffectiveVideoDurations(profile, { videoTask }, media)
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
    { videoTask, duration, toolEngine, upscaleMode },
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
  const aspectRatio =
    profile.ratios.length > 0 && profile.ratios.includes(prev.aspectRatio)
      ? prev.aspectRatio
      : profile.defaultRatio
  const nativeAudio = profile.supportsAudio ? prev.nativeAudio : false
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

export function getActiveVideoMedia(
  media: VideoMediaItem[],
  mode: VideoTaskMode,
  caps: VideoMediaCaps
): VideoMediaItem[] {
  if (mode === 't2v') return []
  if (mode === 'i2v') {
    const first = media
      .filter((item) => item.role === 'first_frame')
      .slice(0, caps.firstFrame)
    const last =
      first.length > 0
        ? media
            .filter((item) => item.role === 'last_frame')
            .slice(0, caps.lastFrame)
        : []
    return [...first, ...last]
  }
  const images = media
    .filter((item) => item.role === 'reference_image')
    .slice(0, caps.refImages)
  const videos = media
    .filter((item) => item.role === 'reference_video')
    .slice(0, caps.refVideos)
  const audios = media
    .filter((item) => item.role === 'reference_audio')
    .slice(0, caps.refAudios)
  return [...images, ...videos, ...audios]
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
  const activeMedia = getActiveVideoMedia(
    media,
    params.videoTask,
    profile.mediaCaps
  )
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
      resolution: params.resolution.toLowerCase(),
    }
    if (profile.ratios.length > 0 && params.aspectRatio !== 'adaptive') {
      payload.aspect_ratio = params.aspectRatio
    }
    if (profile.supportsAudio) {
      payload.generate_audio = params.nativeAudio
    }
    if (parsedSeed !== undefined) {
      payload.seed = parsedSeed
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
    if (profile.family === 'erase-subtitles') {
      return {
        model,
        ...(sourceVideo ? { video_url: sourceVideo } : {}),
      }
    }
    if (profile.family === 'video-upscale') {
      return {
        model,
        ...(sourceVideo ? { video_url: sourceVideo } : {}),
        resolution: params.resolution.toLowerCase(),
        ...(params.upscaleMode ? { mode: params.upscaleMode } : {}),
        ...(params.upscaleFps !== undefined ? { fps: params.upscaleFps } : {}),
      }
    }
    if (profile.family === 'video-edit') {
      return {
        model,
        prompt: cleanedPrompt,
        ...(sourceVideo ? { video_url: sourceVideo } : {}),
        resolution: params.resolution.toLowerCase(),
        ...(params.toolEngine ? { engine: params.toolEngine } : {}),
      }
    }
    if (profile.family === 'video-extend') {
      return {
        model,
        prompt: cleanedPrompt,
        ...(sourceVideo ? { video_url: sourceVideo } : {}),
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
        ...(cleanedPrompt ? { prompt: cleanedPrompt } : {}),
        resolution: params.resolution.toLowerCase(),
        ...(targetImages.length > 0 ? { reference_images: targetImages } : {}),
        ...(refVideos.length > 0 ? { reference_videos: refVideos } : {}),
      }
    }
    return {
      model,
      ...(sourceVideo ? { video_url: sourceVideo } : {}),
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
      payload.aspect_ratio =
        params.aspectRatio === 'adaptive' ? 'auto' : params.aspectRatio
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
      payload.ratio = params.aspectRatio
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
    ...(firstFrame ? { image: firstFrame.url } : {}),
    ...(lastFrame ? { last_frame: lastFrame.url } : {}),
    ...(refImages.length > 0 ? { reference_images: refImages } : {}),
    ...(refVideos.length > 0 ? { reference_videos: refVideos } : {}),
    ...(refAudios.length > 0 ? { reference_audios: refAudios } : {}),
  }
}

export function extractVideoMediaFromPayload(
  record: Record<string, unknown>,
  profile: VideoModelProfile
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
    const isRef =
      metadata?.action === 'reference_to_video' ||
      profile.protocol === 'taco' ||
      (profile.protocol === 'gemini-omni' && record.images.length > 2) ||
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

  let rawDuration: number | undefined
  if (typeof record.seconds === 'number') {
    rawDuration = record.seconds
  } else if (typeof record.seconds === 'string' && record.seconds.trim()) {
    const parsed = Number(record.seconds)
    if (Number.isFinite(parsed)) rawDuration = parsed
  } else if (typeof record.duration === 'number') {
    rawDuration = record.duration
  } else if (typeof record.duration === 'string' && record.duration.trim()) {
    const parsed = Number(record.duration)
    if (Number.isFinite(parsed)) rawDuration = parsed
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
  }

  let rawPromptExtend: boolean | undefined
  if (typeof record.prompt_extend === 'boolean') {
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

  const extracted = extractVideoMediaFromPayload(record, profile)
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
    } else if (perSecondWan && profile.modes.includes('t2v')) {
      next.videoTask = 't2v'
    }
  }

  return reconcileVideoParams(next, profile, extracted)
}

export function validateVideoParams(input: {
  profile: VideoModelProfile
  params: VideoStudioParams
  media: VideoMediaItem[]
  prompt: string
}): VideoParamValidation {
  const { profile, params, media, prompt } = input
  const activeMedia = getActiveVideoMedia(
    media,
    params.videoTask,
    profile.mediaCaps
  )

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
    if (!hasVideo) {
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

  if (params.videoTask === 'ref2v' && activeMedia.length === 0) {
    return {
      valid: false,
      reason: profile.modes.includes('t2v')
        ? '参考生成模式请至少添加 1 个参考素材，或切换为「文生视频」模式直接生成。'
        : '参考生成模式请至少添加 1 个参考素材。',
    }
  }

  if (params.videoTask === 'ref2v' && profile.requiresAudioWithImage) {
    const hasImage = activeMedia.some((item) => item.role === 'reference_image')
    const hasAudio = activeMedia.some((item) => item.role === 'reference_audio')
    if (!hasImage || !hasAudio) {
      return {
        valid: false,
        reason: '该模型需同时提供 1 张参考图与 1 段参考音频。',
      }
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

  if (profile.supportsSeed && params.seed.trim()) {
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
