// From new-api: go run ./scripts/creation-sites/contract-catalog | node scripts/creation-sites/contract-catalog/render.mjs --check
// The checked-in gateway catalog is the source, not a projection of any UI.
// This command intentionally never rewrites prices or capabilities from client defaults.
import { readFileSync } from 'node:fs'
import { ok, deepStrictEqual } from 'node:assert/strict'
import { PROFILES as directVideo, MAX_VIDEO_AUDIO } from '../../../plugins/tasks/manxiaobai-video/plugin.js'
import { PROFILES as omniVideo } from '../../../plugins/tasks/holo-omni/plugin.js'

const inventory = JSON.parse(readFileSync(0, 'utf8'))
const rows = JSON.parse(readFileSync(new URL('../../../model/creation_defaults.json', import.meta.url), 'utf8'))
const expected = new Set()
const splitSelectors = new Set()
for (const [plugin, models] of Object.entries(inventory.videos)) {
  for (const name of Object.keys(models)) {
    const key = `${plugin}:${name}`
    if (inventory.native_only.includes(name) && !rows[key]) continue
    ok(rows[key], `Declare the adapter's public constraints in creation_defaults.json: ${key}`)
    expected.add(key)
    const profile = rows[key]
    if (plugin === 'manxiaobai-video') {
      const spec = directVideo[name]
      deepStrictEqual(profile.resolutions, spec.res, key)
      deepStrictEqual(profile.aspect_ratios, spec.ratios, key)
      deepStrictEqual(profile.max_images, Math.max(spec.frames ?? 0, spec.images ?? 0), key)
      deepStrictEqual(profile.max_videos, spec.videos ?? 0, key)
      deepStrictEqual(profile.max_audios, spec.audios ?? 0, key)
      if (profile.max_videos + profile.max_audios > MAX_VIDEO_AUDIO) deepStrictEqual(profile.max_video_audio_references, MAX_VIDEO_AUDIO, key)
      deepStrictEqual(profile.native_audio, Boolean(spec.sound), key)
    } else if (plugin === 'holo-omni') {
      const spec = omniVideo[name]
      deepStrictEqual(profile.resolutions, spec.resolutions, key)
      deepStrictEqual(profile.max_images, spec.images, key)
    }
  }
}
for (const [key, profile] of Object.entries(rows)) {
  if (key.startsWith('standby:')) {
    ok(key === `standby:${profile.split.plugin}` && profile.split.upstream && profile.split.reason, key)
    continue
  }
  if (profile.standby) {
    const peer = key.startsWith('image:') ? `standby:${profile.standby}` : `${profile.standby}:${key.slice(key.indexOf(':') + 1)}`
    ok(peer !== key && rows[peer] && !rows[peer].standby, `No independent standby decoder: ${key}`)
  }
  if (key.startsWith('split:')) {
    const { source, plugin, limits, reason, size_field } = profile.split
    const selector = JSON.stringify([source, plugin ?? 'generation-only'])
    ok(!splitSelectors.has(selector), `Ambiguous product selection: ${key}`)
    splitSelectors.add(selector)
    ok(!size_field || (size_field === 'resolution' && profile.split.upstream), `Size field needs an exact upstream: ${key}`)
    ok(rows[`image:${source}`] || rows[`${plugin}:${source}`], `No base specification: ${key}`)
    ok(reason && Object.keys(limits).length > 0 && source !== key.slice(6), key)
    continue
  }
  if (key.startsWith('image:')) {
    ok(profile.image_profile && profile.max_prompt_length > 0 && profile.max_outputs > 0, key)
    ok(['always-generations', 'always-edits', 'auto'].includes(profile.reference_route), key)
  } else {
    ok(expected.has(key), `No registered video decoder: ${key}`)
  }
  for (const [field, values] of Object.entries({default_duration: 'durations', default_aspect_ratio: 'aspect_ratios', default_resolution: 'resolutions', default_quality: 'qualities', default_output_format: 'output_formats', default_background: 'backgrounds', default_complexity: 'complexities', default_effort: 'efforts'})) {
    if (profile[field] != null) ok(profile[values]?.includes(profile[field]), `${key}: ${field}`)
  }
}
console.log('Gateway creation defaults:', Object.keys(rows).length, 'model/profile combinations checked')
