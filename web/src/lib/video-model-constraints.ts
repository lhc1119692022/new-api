export const VIDEO_CONSTRAINT_MODES = ['t2v', 'i2v', 'ref2v'] as const
export type VideoConstraintMode = (typeof VIDEO_CONSTRAINT_MODES)[number]

export const VIDEO_CONSTRAINT_RESOLUTIONS = [
  '360p',
  '480p',
  '512p',
  '540p',
  '720p',
  '768p',
  '1080p',
  '2k',
  '4k',
] as const
export type VideoConstraintResolution =
  (typeof VIDEO_CONSTRAINT_RESOLUTIONS)[number]

export const VIDEO_CONSTRAINT_RATIOS = [
  '16:9',
  '9:16',
  '1:1',
  '4:3',
  '3:4',
  '3:2',
  '2:3',
  '21:9',
  'adaptive',
] as const
export type VideoConstraintRatio = (typeof VIDEO_CONSTRAINT_RATIOS)[number]

export interface VideoModelConstraints {
  modes?: VideoConstraintMode[]
  resolutions?: VideoConstraintResolution[]
  ratios?: VideoConstraintRatio[]
  minDuration?: number
  maxDuration?: number
  maxRefImages?: number
  maxRefVideos?: number
  maxRefAudios?: number
  disableAudio?: boolean
  disableCameraFixed?: boolean
  disableSmartDuration?: boolean
}

const VIDEO_CONSTRAINT_PREFIX = '@mr:vcap:v1='
const TAG_DELIMITER = /[,，]/
const VALID_MODES = new Set<string>(VIDEO_CONSTRAINT_MODES)
const VALID_RESOLUTIONS = new Set<string>(VIDEO_CONSTRAINT_RESOLUTIONS)
const VALID_RATIOS = new Set<string>(VIDEO_CONSTRAINT_RATIOS)

function parseNonNegativeInt(raw: string): number | undefined {
  if (!/^\d+$/.test(raw)) return undefined
  const value = Number.parseInt(raw, 10)
  return Number.isFinite(value) && value >= 0 ? value : undefined
}

function parsePositiveDuration(raw: string): number | undefined {
  if (!/^\d+$/.test(raw)) return undefined
  const value = Number.parseInt(raw, 10)
  return Number.isFinite(value) && value >= 1 && value <= 3600
    ? value
    : undefined
}

function parseVideoConstraintBody(
  body: string
): VideoModelConstraints | undefined {
  if (!body) return undefined
  const parsed: VideoModelConstraints = {}
  const segments = body.split(';')
  let recognizedAny = false

  for (const segment of segments) {
    if (!segment) return undefined
    const colonIndex = segment.indexOf(':')
    if (colonIndex <= 0) return undefined
    const key = segment.slice(0, colonIndex)
    const value = segment.slice(colonIndex + 1)
    if (!value) return undefined

    switch (key) {
      case 'm': {
        const parts = value.split('+')
        if (!parts.every((part) => VALID_MODES.has(part))) return undefined
        const ordered = VIDEO_CONSTRAINT_MODES.filter((mode) =>
          parts.includes(mode)
        )
        if (ordered.length === 0) return undefined
        parsed.modes = ordered
        recognizedAny = true
        break
      }
      case 'r': {
        const parts = value.split('+').map((part) => part.toLowerCase())
        if (!parts.every((part) => VALID_RESOLUTIONS.has(part))) {
          return undefined
        }
        const ordered = VIDEO_CONSTRAINT_RESOLUTIONS.filter((res) =>
          parts.includes(res)
        )
        if (ordered.length === 0) return undefined
        parsed.resolutions = ordered
        recognizedAny = true
        break
      }
      case 'a': {
        const parts = value.split('+')
        if (!parts.every((part) => VALID_RATIOS.has(part))) return undefined
        const ordered = VIDEO_CONSTRAINT_RATIOS.filter((ratio) =>
          parts.includes(ratio)
        )
        if (ordered.length === 0) return undefined
        parsed.ratios = ordered
        recognizedAny = true
        break
      }
      case 'd': {
        const range = value.split('-')
        if (range.length === 1) {
          const single = parsePositiveDuration(range[0])
          if (single === undefined) return undefined
          parsed.minDuration = single
          parsed.maxDuration = single
          recognizedAny = true
        } else if (range.length === 2) {
          const minVal = range[0] ? parsePositiveDuration(range[0]) : undefined
          const maxVal = range[1] ? parsePositiveDuration(range[1]) : undefined
          if (
            (range[0] && minVal === undefined) ||
            (range[1] && maxVal === undefined) ||
            (minVal === undefined && maxVal === undefined)
          ) {
            return undefined
          }
          if (minVal !== undefined && maxVal !== undefined && minVal > maxVal) {
            return undefined
          }
          if (minVal !== undefined) parsed.minDuration = minVal
          if (maxVal !== undefined) parsed.maxDuration = maxVal
          recognizedAny = true
        } else {
          return undefined
        }
        break
      }
      case 'ri': {
        const count = parseNonNegativeInt(value)
        if (count === undefined || count > 50) return undefined
        parsed.maxRefImages = count
        recognizedAny = true
        break
      }
      case 'rv': {
        const count = parseNonNegativeInt(value)
        if (count === undefined || count > 50) return undefined
        parsed.maxRefVideos = count
        recognizedAny = true
        break
      }
      case 'ra': {
        const count = parseNonNegativeInt(value)
        if (count === undefined || count > 50) return undefined
        parsed.maxRefAudios = count
        recognizedAny = true
        break
      }
      case 'au': {
        if (value !== '0') return undefined
        parsed.disableAudio = true
        recognizedAny = true
        break
      }
      case 'cf': {
        if (value !== '0') return undefined
        parsed.disableCameraFixed = true
        recognizedAny = true
        break
      }
      case 'sd': {
        if (value !== '0') return undefined
        parsed.disableSmartDuration = true
        recognizedAny = true
        break
      }
      default:
        return undefined
    }
  }

  return recognizedAny ? parsed : undefined
}

export function isVideoConstraintDeclaration(tag: string): boolean {
  if (!tag.startsWith(VIDEO_CONSTRAINT_PREFIX)) return false
  return (
    parseVideoConstraintBody(tag.slice(VIDEO_CONSTRAINT_PREFIX.length)) !==
    undefined
  )
}

export function normalizeVideoConstraints(
  constraints?: VideoModelConstraints | null
): VideoModelConstraints | undefined {
  if (!constraints) return undefined
  const normalized: VideoModelConstraints = {}

  if (constraints.modes && constraints.modes.length > 0) {
    const ordered = VIDEO_CONSTRAINT_MODES.filter((mode) =>
      constraints.modes?.includes(mode)
    )
    if (ordered.length > 0) normalized.modes = ordered
  }

  if (constraints.resolutions && constraints.resolutions.length > 0) {
    const lowerSet = new Set(
      constraints.resolutions.map((res) => res.toLowerCase())
    )
    const ordered = VIDEO_CONSTRAINT_RESOLUTIONS.filter((res) =>
      lowerSet.has(res)
    )
    if (ordered.length > 0) normalized.resolutions = ordered
  }

  if (constraints.ratios && constraints.ratios.length > 0) {
    const ordered = VIDEO_CONSTRAINT_RATIOS.filter((ratio) =>
      constraints.ratios?.includes(ratio)
    )
    if (ordered.length > 0) normalized.ratios = ordered
  }

  let minDuration =
    typeof constraints.minDuration === 'number' &&
    Number.isFinite(constraints.minDuration)
      ? Math.min(3600, Math.max(1, Math.round(constraints.minDuration)))
      : undefined
  let maxDuration =
    typeof constraints.maxDuration === 'number' &&
    Number.isFinite(constraints.maxDuration)
      ? Math.min(3600, Math.max(1, Math.round(constraints.maxDuration)))
      : undefined
  if (
    minDuration !== undefined &&
    maxDuration !== undefined &&
    minDuration > maxDuration
  ) {
    const swap = minDuration
    minDuration = maxDuration
    maxDuration = swap
  }
  if (minDuration !== undefined) normalized.minDuration = minDuration
  if (maxDuration !== undefined) normalized.maxDuration = maxDuration

  if (
    typeof constraints.maxRefImages === 'number' &&
    Number.isFinite(constraints.maxRefImages)
  ) {
    normalized.maxRefImages = Math.min(
      50,
      Math.max(0, Math.round(constraints.maxRefImages))
    )
  }
  if (
    typeof constraints.maxRefVideos === 'number' &&
    Number.isFinite(constraints.maxRefVideos)
  ) {
    normalized.maxRefVideos = Math.min(
      50,
      Math.max(0, Math.round(constraints.maxRefVideos))
    )
  }
  if (
    typeof constraints.maxRefAudios === 'number' &&
    Number.isFinite(constraints.maxRefAudios)
  ) {
    normalized.maxRefAudios = Math.min(
      50,
      Math.max(0, Math.round(constraints.maxRefAudios))
    )
  }

  if (constraints.disableAudio) normalized.disableAudio = true
  if (constraints.disableCameraFixed) normalized.disableCameraFixed = true
  if (constraints.disableSmartDuration) normalized.disableSmartDuration = true

  return Object.keys(normalized).length > 0 ? normalized : undefined
}

export function hasVideoConstraints(
  constraints?: VideoModelConstraints | null
): boolean {
  return normalizeVideoConstraints(constraints) !== undefined
}

export function getConfiguredVideoConstraints(
  tags?: string
): VideoModelConstraints | undefined {
  const declaration = tags
    ?.split(TAG_DELIMITER)
    .map((tag) => tag.trim())
    .find(isVideoConstraintDeclaration)
  if (!declaration) return undefined
  return parseVideoConstraintBody(
    declaration.slice(VIDEO_CONSTRAINT_PREFIX.length)
  )
}

export function encodeVideoConstraintDeclaration(
  constraints?: VideoModelConstraints | null
): string | undefined {
  const normalized = normalizeVideoConstraints(constraints)
  if (!normalized) return undefined

  const segments: string[] = []
  if (normalized.modes?.length) {
    segments.push(`m:${normalized.modes.join('+')}`)
  }
  if (normalized.resolutions?.length) {
    segments.push(`r:${normalized.resolutions.join('+')}`)
  }
  if (normalized.ratios?.length) {
    segments.push(`a:${normalized.ratios.join('+')}`)
  }
  if (
    normalized.minDuration !== undefined ||
    normalized.maxDuration !== undefined
  ) {
    if (
      normalized.minDuration !== undefined &&
      normalized.maxDuration !== undefined &&
      normalized.minDuration === normalized.maxDuration
    ) {
      segments.push(`d:${normalized.minDuration}`)
    } else {
      segments.push(
        `d:${normalized.minDuration ?? ''}-${normalized.maxDuration ?? ''}`
      )
    }
  }
  if (normalized.maxRefImages !== undefined) {
    segments.push(`ri:${normalized.maxRefImages}`)
  }
  if (normalized.maxRefVideos !== undefined) {
    segments.push(`rv:${normalized.maxRefVideos}`)
  }
  if (normalized.maxRefAudios !== undefined) {
    segments.push(`ra:${normalized.maxRefAudios}`)
  }
  if (normalized.disableAudio) {
    segments.push('au:0')
  }
  if (normalized.disableCameraFixed) {
    segments.push('cf:0')
  }
  if (normalized.disableSmartDuration) {
    segments.push('sd:0')
  }

  return segments.length > 0
    ? `${VIDEO_CONSTRAINT_PREFIX}${segments.join(';')}`
    : undefined
}
