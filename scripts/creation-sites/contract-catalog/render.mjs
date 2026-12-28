// From new-api: go run ./scripts/creation-sites/contract-catalog | node scripts/creation-sites/contract-catalog/render.mjs [--check]
// The gateway embeds the official form defaults. Live admin declarations are applied at request time.
import { readFileSync, writeFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { PROFILES as directVideo, MAX_VIDEO_AUDIO } from '../../../plugins/tasks/manxiaobai-video/plugin.js'
import { PROFILES as omniVideo } from '../../../plugins/tasks/holo-omni/plugin.js'

const root = resolve('web/src')
registerHooks({
  resolve(specifier, context, next) {
    if (specifier.startsWith('@/')) return next(pathToFileURL(join(root, specifier.slice(2) + '.ts')).href, context)
    if (specifier.startsWith('./') && !specifier.endsWith('.ts') && context.parentURL?.endsWith('.ts')) return next(specifier + '.ts', context)
    return next(specifier, context)
  },
})
const source = name => pathToFileURL(join(root, 'features/playground/lib', `${name}-model-params.ts`))
const { resolveImageModelProfile, DISCOUNT_IMAGE_GROUP } = await import(source('image'))
const { resolveVideoModelProfile } = await import(source('video'))
const inventory = JSON.parse(readFileSync(0, 'utf8'))
const sorted = obj => Object.entries(obj).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)
const rows = {}
const families = readFileSync(source('image'), 'utf8').split('export type ImageModelFamily =')[1].split('\n\n')[0]
const names = new Set([...inventory.images, ...Array.from(families.matchAll(/\| '([^']+)'/g), m => m[1])])
// The built-in pricing source also includes reference-only aliases outside its map.
const pricing = readFileSync('setting/billing_setting/builtin_billing.go', 'utf8')
for (const match of pricing.matchAll(/"([a-z0-9_-]+(?:[.\-][a-z0-9_-]+)+)"/gi)) names.add(match[1])
for (const alias of ['seedream-4.0', 'seedream-4.5', 'seedream-5-5', 'seedream-5-0-lite', 'seedream-5-0-flash', 'seedream-5-0-pro']) names.add(alias)
for (const name of [...names].sort()) {
  if (name.includes('*')) continue
  const p = resolveImageModelProfile(name)
  if (p.family === 'openai' && p.referenceRoutingMode !== 'always-generations') continue
  const image = profile => ({
    aspect_ratios: profile.sizeSpec.aspectRatios.length ? profile.sizeSpec.aspectRatios : undefined,
    resolutions: profile.sizeSpec.resolutionTiers.length ? profile.sizeSpec.resolutionTiers : undefined,
    efforts: profile.thinkingLevelOptions.length ? profile.thinkingLevelOptions : undefined,
    default_effort: profile.thinkingLevelOptions.includes(profile.defaultThinkingLevel) ? profile.defaultThinkingLevel : undefined,
    max_images: profile.maxReferences, watermark: profile.supportsWatermark,
    custom_pixels: profile.sizeSpec.supportsCustomPixels,
    reference_route: profile.referenceRoutingMode,
  })
  rows[`image:${name}`] = image(p)
  const discount = resolveImageModelProfile(name, DISCOUNT_IMAGE_GROUP)
  if (discount !== p) rows[`image:${DISCOUNT_IMAGE_GROUP}:${name}`] = image(discount)
}
// The forms describe the union of menu values. Retain the combinations that
// survive the standard adapter and the plugin's mode-specific decoder. These
// are intersections, not overrides: a document can narrow any of them.
function videoCombinations(key, name, modes, durations, resolutions, ratios) {
  if (key === 'alibaba' && ['wan2.2-t2v-plus', 'wan2.5-t2v-preview', 'wanx2.1-t2v-turbo'].includes(name)) {
    return [
      { modes, resolutions: ['480p'], aspect_ratios: ratios.filter(r => r !== '4:3' && r !== '3:4') },
      { modes, resolutions: resolutions.filter(tier => tier !== '480p'), aspect_ratios: ratios },
    ]
  }
  if (key === 'hailuo' && ['MiniMax-H3', 'MiniMax-H3-Max'].includes(name)) {
    return [
      { modes: ['text'], aspect_ratios: ratios.filter(r => r !== 'adaptive') },
      { modes: modes.filter(mode => mode !== 'text'), aspect_ratios: ratios },
    ]
  }
  if (key === 'relay-kazang' && name === 'MiniMax-H3') {
    return [
      { modes: ['text'], resolutions: resolutions.filter(tier => tier !== '2k' && tier !== '4k') },
      { modes: ['reference'], resolutions },
    ]
  }
  if (key === 'hailuo' && name.startsWith('MiniMax-Hailuo-')) {
    const variants = [
      { resolutions: ['768p'], durations: [6, 10] },
      { resolutions: ['1080p'], durations: [6] },
    ]
    if (name === 'MiniMax-Hailuo-02') variants.push({ modes: ['image'], resolutions: ['512p'], durations: [6, 10] })
    return variants
  }
  if (key === 'kling' && name === 'kling-v2-6') {
    return [{ resolutions: ['std', '720p'], native_audio: false }, { resolutions: ['pro', '1080p'] }]
  }
  if (key === 'vertex-ai' && name === 'gemini-omni-1.2-flash') {
    return [{ modes: modes.filter(mode => mode !== 'frames') }, { modes: ['frames'], durations: durations.filter(n => n <= 10) }]
  }
  if (key === 'xai' && resolutions.includes('1080p')) {
    return [{ modes: modes.filter(mode => mode !== 'reference') }, { modes: ['reference'], resolutions: ['480p', '720p'] }]
  }
  if (key !== 'vidu') return
  // Vidu maps a disallowed resolution to its default instead of rejecting it.
  // The standard submitter forbids that substitution, including at 8 seconds.
  switch (name) {
    case 'viduq2-pro-fast': return [{ modes: ['frames'] }]
    case 'viduq2-pro':
    case 'viduq2-turbo': return [
      { modes: modes.filter(mode => mode !== 'frames'), resolutions: resolutions.filter(tier => tier !== '360p') },
      { modes: ['frames'] },
    ]
    case 'viduq3-turbo': return [
      { modes: modes.filter(mode => mode !== 'reference') },
      { modes: ['reference'], durations: durations.filter(n => n >= 3) },
    ]
    case 'vidu1.5': return [{ durations: [4] }, { durations: [8], resolutions: ['720p'] }]
    case 'vidu2.0': return [
      { modes: ['image', 'frames'], durations: [4] },
      { modes: ['image', 'frames'], durations: [8], resolutions: ['720p'] },
      { modes: ['reference'], durations: [4], resolutions: ['360p', '720p'] },
    ]
  }
}
// URL-based drivers can share a wire shape without sharing model limits.
// Only project public capabilities, never the machine ID from a driver profile.
const seconds = (lo, hi) => Array.from({ length: hi - lo + 1 }, (_, i) => lo + i)
const urlVideo = { camera_fixed: false, watermark: false, smart_duration: false, prompt_extend: false }
function directVideoDefaults(name) {
  const p = directVideo[name]
  const modes = p.requiresFirstFrame ? [] : ['text']
  if (p.frames) modes.push('image')
  if (p.frames === 2) modes.push('frames')
  if (p.images || p.videos || p.audios) modes.push('reference')
  const videoAudio = (p.videos ?? 0) + (p.audios ?? 0)
  let combinations = p.maxByResolution && p.res.map(tier => ({
    resolutions: [tier], durations: seconds(p.min, p.maxByResolution[tier] ?? p.max),
  }))
  // Only these two direct-video profiles drop aspect_ratio with a first frame.
  if (name === 'kling-4.5-样片-16s-按条' || name === 'seedance-2-6-flash-速享') {
    combinations = [
      { modes: modes.filter(mode => mode === 'text' || mode === 'reference') },
      { modes: modes.filter(mode => mode === 'image' || mode === 'frames'), ratio_locked: true },
    ]
  }
  return {
    modes, durations: seconds(p.min, p.max), resolutions: p.res, aspect_ratios: p.ratios,
    combinations,
    max_images: Math.max(p.frames ?? 0, p.images ?? 0), max_videos: p.videos ?? 0, max_audios: p.audios ?? 0,
    max_references: name.startsWith('muse-video-') ? 20 : Math.min(50, (p.images ?? p.frames) + Math.min(MAX_VIDEO_AUDIO, videoAudio)),
    max_video_audio_references: videoAudio > MAX_VIDEO_AUDIO ? MAX_VIDEO_AUDIO : undefined,
    native_audio: Boolean(p.sound), ...urlVideo,
  }
}
for (const [key, models] of sorted(inventory.videos)) {
  for (const [name, shape] of sorted(models)) {
    if (key === 'manxiaobai-video') {
      rows[`${key}:${name}`] = directVideoDefaults(name)
      continue
    }
    if (key === 'holo-omni') {
      const p = omniVideo[name]
      // Source edits have no client-selected duration or generation mode.
      if (!p.min) {
        rows[`${key}:${name}`] = {
          modes: ['reference'], resolutions: p.resolutions, aspect_ratios: ['16:9', '9:16'],
          max_images: p.images, max_videos: 1, max_audios: 0, native_audio: false, ...urlVideo,
        }
        continue
      }
      rows[`${key}:${name}`] = {
        modes: ['text', 'image', 'frames', 'reference'], durations: seconds(p.min, p.max),
        resolutions: p.resolutions, aspect_ratios: ['16:9', '9:16'],
        combinations: [{ modes: ['text', 'image', 'reference'] }, { modes: ['frames'], durations: seconds(p.min, p.frameMax) }],
        max_images: p.images, max_videos: 0, max_audios: 0, native_audio: false, ...urlVideo,
      }
      continue
    }
    const p = resolveVideoModelProfile({ model_name: name, model_contract: { variants: [{ category: 'video', video_profile: shape, capabilities: {} }] } })
    if (p.protocol === 'video-tool' || p.hideDurationControl || p.requiresSourceVideo || p.maxDuration > 300) continue
    const media = p.mediaCaps
    const modes = []
    if (p.modes.includes('t2v')) modes.push('text')
    if (p.modes.includes('i2v') && media.firstFrame) {
      modes.push('image')
      if (media.lastFrame) modes.push('frames')
    }
    if (p.modes.includes('ref2v')) modes.push('reference')
    if (!modes.length) continue
    const durations = p.allowedDurations ?? Array.from({ length: p.maxDuration - p.minDuration + 1 }, (_, i) => p.minDuration + i)
    const options = p.resolutions.length ? p.resolutions : p.qualityModes
    const resolutions = options?.length ? options.map(r => r.toLowerCase()) : undefined
    const combinations = videoCombinations(key, name, modes, durations, resolutions, p.ratios)
    const paired = key === 'alibaba' && name === 'wan2.2-s2v' && p.requiresAudioWithImage
    const audioRequired = key === 'orbis-video' && ['happywan-特惠', 'happywan-prime-特惠'].includes(name) && p.audioRequired
    rows[`${key}:${name}`] = {
      modes: combinations?.every(c => c.modes) ? modes.filter(mode => combinations.some(c => c.modes.includes(mode))) : modes,
      durations, resolutions, combinations,
      aspect_ratios: p.ratios.length ? p.ratios : undefined,
      min_images: paired ? 1 : undefined, min_audios: paired ? 1 : undefined,
      duration_source: paired ? 'audio' : undefined,
      // An omitted list on its own normally means unrestricted. These decoders reject the field entirely.
      ratio_locked: !p.ratios.length && (key === 'alibaba' || key === 'hailuo') || undefined,
      max_images: Math.max(media.refImages, media.firstFrame + media.lastFrame),
      max_videos: media.refVideos, max_audios: media.refAudios, max_references: p.maxTotalMedia,
      native_audio: p.supportsAudio && !(key === 'orbis-video' && ['magi-2', 'kling-4.5'].includes(name)),
      audio_required: audioRequired || undefined,
      camera_fixed: p.supportsCameraFixed && ['doubao', 'openai-video'].includes(key),
      watermark: p.supportsWatermark && ['openai-video', 'relay-kazang', 'alibaba', 'doubao', 'hailuo', 'vidu'].includes(key),
      prompt_extend: p.supportsPromptExtend && ['alibaba', 'hailuo', 'relay-kazang', 'openai-video'].includes(key),
      smart_duration: p.supportsSmartDuration && ['alibaba', 'doubao', 'relay-808'].includes(key),
    }
  }
}
if (!rows['relay-808:wan-3.0'] || !rows['hailuo:MiniMax-H3'] || !rows['image:gpt-image-2']) throw Error('Incomplete built-in catalog')
const output = '{\n' + sorted(rows).map(([name, value]) => `  ${JSON.stringify(name)}: ${JSON.stringify(value)}`).join(',\n') + '\n}\n'
const target = 'model/creation_defaults.json'
if (process.argv.includes('--check')) {
  if (readFileSync(target, 'utf8').replaceAll('\r\n', '\n') !== output) throw Error('Official creation contract is out of date')
} else writeFileSync(target, output)
console.log('Official creation defaults:', Object.keys(rows).length, 'model/profile combinations')
