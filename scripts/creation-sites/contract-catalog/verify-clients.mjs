// From new-api: node scripts/creation-sites/contract-catalog/verify-clients.mjs [MagiCanva/web] [MagiStudio]
// For a full local exchange, point MAGI_CONTRACT_REPLAY at an empty scratch directory:
// go test ./controller -run '^TestModelContractClientReplay$' -count=1
// node scripts/creation-sites/contract-catalog/verify-clients.mjs
// Optional: in web, run the image-studio Vitest suite with the same absolute exchange path.
// MAGI_CONTRACT_VERIFY=1 go test ./controller -run '^TestModelContractClientReplay$' -count=1
// No browser storage, user credentials or external network access is required.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { isDeepStrictEqual } from 'node:util'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const api = fileURLToPath(new URL('../../../', import.meta.url))
const webRoot = resolve(api, 'web')
const canvasRoot = resolve(process.argv[2] ?? resolve(api, '../../MagiCanva/web'))
const studioRoot = resolve(process.argv[3] ?? resolve(api, '../../MagiStudio'))
const gateway = 'https://contract.invalid'
const group = 'standard'
const replay = process.env.MAGI_CONTRACT_REPLAY
let currentCatalog
let accountSubmission = false
const digest = value => createHash('sha256').update(value).digest('hex').slice(0, 12)
const catalog = readFileSync(resolve(api, 'model/creation_defaults.json'), 'utf8')
const defaults = JSON.parse(catalog)
const esbuild = createRequire(resolve(studioRoot, 'package.json'))('esbuild')

// Bundle only the public entry points. Keep package resolution local to each checkout;
// neither Vite configuration nor .env files are loaded. Fingerprints include uncommitted changes.
/** @returns {Record<string, any> & {fingerprint: string}} Runtime exports from the selected sibling checkout. */
function bundle(root, entries) {
  const { outputFiles } = esbuild.buildSync({
    absWorkingDir: root, write: false, bundle: true, platform: 'node', format: 'cjs', packages: 'external',
    alias: { '@': resolve(root, 'src') }, define: { 'import.meta.env': JSON.stringify({ MODE: 'test', DEV: false }) },
    stdin: { contents: entries.map(entry => `export * from './src/${entry}.ts'`).join('\n'), resolveDir: root },
  })
  const module = { exports: {} }
  new Function('module', 'require', outputFiles[0].text)(module, createRequire(resolve(root, 'package.json')))
  return { ...module.exports, fingerprint: digest(outputFiles[0].contents) }
}

const requests = []
const bridge = []
const originalFetch = globalThis.fetch
const originalWindow = globalThis.window
let closePort
const failures = []
let total = 0
async function check(client, label, run) {
  total++
  try { return await run() } catch (error) {
    failures.push(`${client} / ${label}: ${error.message}`)
  }
}

function row(id, ...variants) {
  if (typeof id === 'object') {
    assert.equal(id.model_contract.spec_version, 2)
    assert.ok(id.model_contract.version && id.model_contract.variants.length)
    return { ...id, id: id.model_name ?? id.id }
  }
  const version = `fixture-${digest(JSON.stringify(variants))}`
  return { id, model_name: id, model_contract: { spec_version: 2, version, variants } }
}
function image(id, key, patch = {}) {
  assert.ok(defaults[key]?.image_profile, `Missing gateway defaults: ${key}`)
  return row(id, { variant_id: 'image-1', group, category: 'image', protocol: 'openai-images',
    endpoints: ['image-generation'], capabilities: { ...defaults[key], ...patch } })
}
const full = image('midjourney-v8.2', 'image:midjourney-v8.2')
const gridId = 'midjourney-v8.2-特惠'
const grid = image(gridId, 'image:midjourney-v8.2', defaults[`split:${gridId}`].split.limits)
const limited = Object.entries(defaults).filter(([, entry]) => entry.split?.limits.max_images === 0)
  .map(([key, { split }]) => image(key.slice(6), `image:${split.source}`, split.limits))
// Independent snapshots of an opaque public ID. Change only the wire declaration, not a client registry.
const alias = 'unlisted-4711'
const aliasGrid = row(alias, ...grid.model_contract.variants)
const custom = image(alias, 'image:gpt-image-2.6', {
  max_images: 2, max_outputs: 2, max_prompt_length: 17, reference_route: 'always-generations',
  aspect_ratios: ['1:1', '4:3'], default_aspect_ratio: '4:3', resolutions: ['1K', '2K'], default_resolution: '2K',
  qualities: ['low', 'xhigh'], default_quality: 'xhigh', output_formats: ['jpeg', 'png'], default_output_format: 'png',
  backgrounds: ['auto', 'opaque'], default_background: 'opaque', complexities: ['high', 'low'], default_complexity: 'low',
})
const wan = row('wan-3.0-受限', { variant_id: 'video-1', group, category: 'video', protocol: 'video-api',
  endpoints: ['openai-video'], video_profile: 'flat-media-capped', capabilities: defaults['relay-chipan:wan-3.0'] })
const motion = row(alias, { ...wan.model_contract.variants[0], capabilities: {
  ...wan.model_contract.variants[0].capabilities, modes: ['text'], max_images: 0, max_videos: 0, max_audios: 0,
  default_duration: 9, default_resolution: '1080p', default_aspect_ratio: '9:16', default_audio: false,
} })
const speech = { variant_id: 'speech-1', group, category: 'audio', protocol: 'audio-speech', endpoints: ['audio-speech'], capabilities: {} }
const voiceId = 'gpt-4o-mini-tts'
const silent = { ...row(voiceId), tags: '@mr:catalog:v1=audio', supported_endpoint_types: ['audio-speech'] }
const voice = row(voiceId, speech)
const anonymousVoice = row(alias, speech)
const refs = Array.from({ length: 6 }, (_, index) => `https://cdn.example.test/${index}.png`)

// An invalid request must be refused by validation, not by a failed transport or a programming error.
async function denied(send) {
  const before = [requests.length, bridge.length]
  await assert.rejects(send, error => error instanceof Error && (error.constructor === Error || ('stage' in error && error.stage === 'validation')))
  assert.deepEqual([requests.length, bridge.length], before, 'invalid input reached the transport')
}

try {
  globalThis.fetch = async (url, init) => {
    if (currentCatalog && String(url) === `${gateway}/v1/models` && (!init?.method || init.method === 'GET')) return Response.json(currentCatalog)
    const headers = new Headers(init.headers)
    requests.push({ url, body: JSON.parse(init.body), version: headers.get('X-Magi-Contract-Version') ?? '', variant: headers.get('X-Magi-Contract-Variant') ?? '' })
    assert.equal(init.method, 'POST')
    assert.ok([`${gateway}/v1/images/generations`, `${gateway}/v1/videos`].includes(url), 'unexpected transport')
    if (accountSubmission) return Response.json(String(url).endsWith('/videos')
      ? { status: 'completed', url: 'https://cdn.example.test/video.mp4' }
      : { data: [{ url: 'https://cdn.example.test/image.png' }] })
    return Response.json({ id: 'contract_fixture', status: 'queued' })
  }
  const pg = 'features/playground/lib/'
  const web = bundle(webRoot, ['lib/model-contract', `${pg}image-model-params`, `${pg}image-requests`, `${pg}image-routing`, `${pg}media-contract`, `${pg}video-model-params`])
  const studio = bundle(studioRoot, ['lib/model-catalog', 'lib/model-port', 'lib/model-capabilities', 'lib/api-client'])
  const { sourceLoader } = await import(pathToFileURL(resolve(canvasRoot, 'scripts/helpers/load-source.mjs')).href)
  const load = sourceLoader({
    '@/lib/localforage-storage': { localForageStorage: { getItem: async () => null } },
    '@/stores/use-auth-store': { useAuthStore: { getState: () => ({}) } },
    '@/lib/secure-storage': {},
  })
  const canvasEntries = ['domain/flow-contract', 'lib/gateway-models', 'lib/model-catalog', 'lib/generation/model-contract',
    'lib/generation/image-config', 'lib/generation/client', 'lib/generation/batch']
  const canvas = Object.assign({}, ...canvasEntries.map(load))
  const canvasFingerprint = digest(canvasEntries.map(entry => readFileSync(resolve(canvasRoot, `src/${entry}.ts`), 'utf8')).join('\n'))
  console.log(`Contract v2 · defaults ${digest(catalog)} · web ${web.fingerprint} · canvas entries ${canvasFingerprint} · studio ${studio.fingerprint}`)

  // Studio uses the real shared-channel path. Its outbound message is the observable boundary;
  // the in-memory port neither opens a connection nor forwards anything to another application.
  Object.defineProperty(globalThis, 'window', { configurable: true, writable: true,
    value: { setTimeout, clearTimeout, location: new URL(gateway) } })
  const port = { close() {}, postMessage({ id, input }) {
    bridge.push(input)
    port.onmessage({ data: { id, result: { files: ['https://cdn.example.test/result'] } } })
  } }
  closePort = studio.attachModelPort(port, () => {})
  port.onmessage({ data: { type: 'state', channels: [] } })

  function webView(item, kind, protocol, group = 'standard') {
    const model = web.withGroupContract(item, group)
    const variant = model.model_contract.variants[0]
    if (kind === 'audio') return { available: model.model_contract.variants.some(web.supportsSpeechTask) }
    if (!variant) return { available: false }
    assert.equal(variant.protocol, protocol)
    const imageProfile = web.resolveImageModelProfile(item.id, group, variant, model.model_contract.spec_version)
    const videoProfile = web.resolveVideoModelProfile(web.mediaVariantModel(model, variant))
    // Match the explicit text-only request sent by both other clients. The playground opens on reference mode.
    const video = web.createDefaultVideoParams(videoProfile, { videoTask: 't2v' })
    const form = { variant, model, imageProfile, videoProfile, video, videoMedia: [], imageReferences: 0,
      image: web.createDefaultImageParams(imageProfile) }
    return {
      available: true, headers: web.mediaContractHeaders(model.model_contract.version, variant),
      maxImages: imageProfile.maxReferences, ratios: imageProfile.sizeSpec.aspectRatios,
      qualities: imageProfile.qualityOptions, resolutions: imageProfile.resolutionTiers,
      async image({ prompt, references, count, ratio = undefined, quality = undefined, sourceSize = undefined }) {
        const formParams = web.createDefaultImageParams(imageProfile, { aspectRatio: ratio, imageCount: count, quality })
        const params = sourceSize ? web.resolveImageEditParams(imageProfile, formParams, sourceSize) : formParams
        const input = { ...form, image: params, imageReferences: references.length }
        const error = web.mediaContractError(input)
        if (error) throw new Error(error)
        const body = web.buildImageRequestPayload({ model: item.id, profile: imageProfile, params, prompt, references })
        // Also check the editor path: preset normalization can clamp invalid explicit values.
        const edited = { ...body, n: count, ...(quality && { quality }) }
        const issue = web.mediaContractError({ ...input, edited })
        if (issue) throw new Error(issue)
        const route = web.resolveImageRoute({ referenceCount: references.length, prompt,
          alwaysUseGenerationsWithReferences: imageProfile.referenceRoutingMode === 'always-generations',
          alwaysUseEditsWithReferences: imageProfile.referenceRoutingMode === 'always-edits' })
        assert.equal(route.endpoint, '/v1/images/generations')
        return body
      },
      async video(seconds) {
        const body = web.buildVideoRequestPayload({ model: item.id, profile: videoProfile, params: video, prompt: 'pan', media: [] })
        const issue = web.mediaContractError({ ...form, edited: seconds === undefined ? body : { ...body, duration: seconds } })
        if (issue) throw new Error(issue)
        return body
      },
    }
  }

  function canvasView(item, kind, protocol, group = 'standard') {
    const parsed = { ...item, model_contract: canvas.parseModelContract(item.model_contract) }
    const { models, catalog } = canvas.scopeGatewayCatalog([parsed], gateway, protocol, group)
    const channel = { baseURL: gateway, protocol, modelIds: models, catalog, enabled: true }
    const available = canvas.availableModelIds(channel).includes(item.id)
    if (!available || kind === 'audio') return { available }
    const contract = canvas.channelModelContract(channel, item.id)
    const model = canvas.contractGenerationModel({ id: item.id, name: item.id, capabilities: [] }, contract)
    async function submit(config) {
      const before = requests.length
      await canvas.submitGenerationTask({ channel, model, variant: kind, config })
      assert.equal(requests.length, before + 1)
      assert.equal(requests.at(-1).url, gateway + (kind === 'video' ? '/v1/videos' : '/v1/images/generations'))
      return requests.at(-1).body
    }
    return { available, maxImages: model.maxImages, ratios: model.aspectRatios, qualities: model.qualities, resolutions: model.resolutions,
      image: ({ prompt, references, count, ratio = undefined, quality = undefined, parameters = undefined }) => submit({ prompt, aspectRatio: ratio, outputCount: count, quality,
        ...(parameters && { resolution: parameters.resolution, outputFormat: parameters.format,
          background: parameters.background, imageComplexity: parameters.complexity }),
        references: references.map((url, i) => ({ id: String(i), url, source: 'url', type: 'image', role: 'reference_image' })) }),
      video: seconds => submit({ prompt: 'pan', references: [], seconds }),
    }
  }

  function studioView(item, kind, protocol) {
    const settings = studio.withCanvasChannels({ ...studio.automaticModels, availableModels: [], gatewayBaseURL: gateway, apiKey: '' },
      [{ id: 'fixture', kind, protocol, gateway, enabled: true, tokenGroup: group, models: [item.id], contracts: { [item.id]: item.model_contract } }])
    const available = studio.enabledModelsForKind(settings, kind).includes(item.id)
    if (!available) return { available }
    const caps = studio.getModelCapabilities(kind, item.id, {}, [], settings)
    const contract = studio.modelContractFor(settings, kind, item.id)
    async function message(action) {
      const before = bridge.length
      await action()
      assert.equal(bridge.length, before + 1)
      const input = bridge.at(-1)
      assert.equal(input.contractVersion, item.model_contract.version)
      assert.equal(input.model, item.id)
      return input
    }
    return { available, maxImages: caps.maxReferences, ratios: caps.aspectRatios, qualities: caps.qualities, resolutions: caps.resolutions,
      image: ({ prompt, references, count, ratio = undefined, quality = undefined }) => message(() => studio.runImageGeneration({ settings, model: item.id,
        prompt, references, count, aspectRatio: ratio ?? 'auto', parameters: { quality } })),
      speech: () => message(() => studio.runAudioGeneration({ settings, model: item.id, prompt: 'hello', parameters: {
        voice: 'alloy', audioFormat: 'wav', speed: 0.9, voiceInstructions: 'quiet',
      } })),
      async video(seconds) {
        const options = studio.normalizeModelOptions('video', item.id, 'auto', 1, { videoMode: 'text', durationSec: seconds }, [], settings)
        return studio.videoRequest(item.id, 'pan', options.aspectRatio, options.parameters, [], contract)
      },
    }
  }

  if (replay) {
    const projections = JSON.parse(readFileSync(resolve(replay, 'catalog.json'), 'utf8'))
    const submissions = []
    assert.ok(projections.length)
    const apiKey = 'synthetic-replay-only'
    const differences = (left, right) => [...new Set([...Object.keys(left), ...Object.keys(right)])]
      .filter(field => !isDeepStrictEqual(left[field], right[field])).sort()
    for (const projection of projections) {
      const { state, group, list } = projection
      currentCatalog = list
      const item = row(projection.web)
      const contract = item.model_contract
      const { category: kind, protocol, capabilities: caps } = contract.variants[0]
      const id = item.id
      const label = `${state} ${group} ${id}`
      const video = kind === 'video'
      // Repeat the same user choice before and after the edit. Do not feed the
      // published ceiling back into the request as a substitute for validation.
      const count = state === 'transfer' ? 16 : ['edit', 'mixed', 'before'].includes(state) || (state === 'after' && id !== alias) ? 2 : 1
      const repeatOldCount = state === 'after' && id === alias
      const references = state === 'edit' ? [projection.source] : state === 'transfer' ? Array.from({ length: 14 }, (_, i) => `https://cdn.example.test/${i}.png`)
        : video || !caps.max_images || caps.reference_route !== 'always-generations' ? [] : caps.reference_input === 'inline-image'
        ? Array(caps.max_images).fill('data:image/png;base64,QQ==') : refs.slice(0, caps.max_images)
      const input = { prompt: 'lamp', references, count }
      const results = []
      for (const site of ['web', 'canvas', 'studio']) {
        const result = await check(site, label, async () => {
          const before = requests.length
          let sent
          if (site === 'web') {
            const page = webView(item, kind, protocol, group)
            assert.equal(page.available, true)
            if (repeatOldCount) await denied(() => page.image({ ...input, count: 2 }))
            const body = video ? await page.video(undefined) : await page.image(state === 'edit'
              ? { ...input, sourceSize: '1200x800' } : input)
            const headers = new Headers(page.headers)
            sent = { url: gateway + (video ? '/v1/videos' : '/v1/images/generations'), body: JSON.parse(JSON.stringify(body)),
              version: headers.get('X-Magi-Contract-Version') ?? '', variant: headers.get('X-Magi-Contract-Variant') ?? '' }
          } else if (site === 'canvas') {
            const snapshot = await canvas.readGatewayModels(gateway, apiKey, false, true)
            assert.equal(snapshot.catalogVersion, list.catalog_version)
            const selected = row(snapshot.rows.find(entry => entry.id === id))
            assert.equal(selected.model_contract.version, contract.version)
            const page = canvasView(selected, kind, protocol, group)
            assert.equal(page.available, true)
            if (repeatOldCount) await denied(() => page.image({ ...input, count: 2 }))
            if (video) await page.video(undefined)
            else await page.image(input)
            sent = requests.at(-1)
          } else {
            const catalog = await studio.fetchModelCatalog(gateway, apiKey)
            assert.equal(catalog.modelCatalogVersion, list.catalog_version)
            assert.equal(catalog.modelContracts[id].version, contract.version)
            const settings = { ...studio.automaticModels, ...catalog, gatewayBaseURL: gateway, apiKey }
            accountSubmission = true
            try {
              if (repeatOldCount) await denied(() => studio.runImageGeneration({ settings, model: id, ...input, count: 2 }))
              if (video) await studio.runVideoGeneration({ settings, model: id, prompt: 'pan', aspectRatio: 'auto', parameters: { videoMode: 'text' } })
              else await studio.runImageGeneration({ settings, model: id, ...input })
            } finally { accountSubmission = false }
            sent = requests.at(-1)
          }
          assert.equal(requests.length - before, site === 'web' ? 0 : 1)
          const { version, variant, body } = sent
          assert.equal(body.model, id)
          assert.equal(version || body.magi_contract_version, contract.version)
          if (variant || !video) assert.ok(contract.variants.some(v => v.variant_id === variant && v.group === group))
          if (!video) {
            assert.equal(body.n ?? 1, count)
            if (state === 'edit') assert.equal(body.size, '1200x800')
            if (state === 'mixed') {
              assert.equal(body.size, '1K')
              assert.equal(body.aspect_ratio, undefined)
            }
            if ('response_format' in body) assert.equal(body.response_format, 'url')
            if (caps.default_quality && caps.default_quality !== 'auto') assert.equal(body.quality, caps.default_quality)
            if (references.length) assert.deepEqual([body.image, body.images].flat().filter(Boolean), references)
          } else {
            if (site !== 'web') assert.equal(body.magi_video_mode, 'text')
            assert.equal(body.seconds ?? body.duration, caps.default_duration)
            assert.equal(body.generate_audio, caps.default_audio)
            assert.equal(body.resolution, caps.default_resolution)
          }
          return { site, group, state, body, path: new URL(sent.url).pathname, version, variant }
        })
        if (result) { results.push(result); submissions.push(result) }
      }
      if (results.length !== 3) continue
      await check('compare', label, () => {
        const [first, ...others] = results
        const diff = others.map(other => {
          assert.equal(other.path, first.path)
          const fields = differences(first.body, other.body)
          return `${other.site}:[${fields.join(',')}]`
        })
        console.log(`${label} ${contract.version.slice(0, 8)} · web vs ${diff.join(' ')}`)
        if (results.some(req => req.body.size !== first.body.size)) console.log('sizes:', results.map(req => [req.site, req.body.size]))
        // Preserve the real request including endpoint-specific fields. Only
        // delivery flags and the two documented video envelopes may differ.
        for (const other of others) {
          const allowed = video ? ['duration', 'seconds', 'magi_contract_version', 'magi_video_mode'] : ['response_format']
          assert.deepEqual(differences(first.body, other.body).filter(field => !allowed.includes(field)), [], other.site)
        }
      })
    }
    // A real single-output contract must still allow four independent views.
    // Capture the clients' actual payloads, not reconstructed n=1 equivalents.
    for (const sample of projections.filter(p => (p.state === 'after' && p.web.model_name === alias) || (p.state === 'edit' && p.source))) {
      await check('series', `${sample.state} four distinct prompts with locked inputs`, async () => {
      const { group, list } = sample
      const inputs = sample.source ? [sample.source] : []
      currentCatalog = list
      const item = row(sample.web)
      const contract = item.model_contract
      const variant = contract.variants[0]
      if (!sample.source) assert.equal(variant.capabilities.max_outputs, 1)
      const views = ['front', 'side', 'top', 'detail']
      const prompt = ['same blue cup', ...views].join('\n---\n')
      const expected = views.map(text => `same blue cup\n${text}`)
      const profile = web.resolveImageModelProfile(item.id, group, variant, 2)
      const params = { ...web.createDefaultImageParams(profile), imageCount: views.length }
      const imageInput = { model: item.id, profile, params, prompt, prompts: web.splitImagePrompts(prompt),
        references: inputs, sourceSize: sample.source ? '1200x800' : undefined, useGeminiNative: false }
      const legacy = web.planImageRequests({ ...imageInput, allowMultipleRequests: false })
      assert.equal(legacy.requests.length, 1, 'a saved quantity cannot authorize independent submissions')
      if (!sample.source) assert.equal(legacy.needsSelection, true)
      const plan = web.planImageRequests({ ...imageInput, allowMultipleRequests: true })
      const headers = new Headers(web.mediaContractHeaders(contract.version, variant))
      const webRows = []
      await web.runImageRequests(plan.requests, new AbortController().signal, async (request, index) => {
        webRows[index] = { url: gateway + request.route.endpoint, body: JSON.parse(JSON.stringify(request.payload)),
          version: headers.get('X-Magi-Contract-Version'), variant: headers.get('X-Magi-Contract-Variant') }
      }, error => { throw error })
      const snapshot = await canvas.readGatewayModels(gateway, apiKey, false, true)
      const selected = row(snapshot.rows.find(entry => entry.id === item.id))
      const { models, catalog } = canvas.scopeGatewayCatalog([selected], gateway, variant.protocol, group)
      const channel = { baseURL: gateway, protocol: variant.protocol, modelIds: models, catalog, enabled: true }
      const model = canvas.contractGenerationModel({ id: item.id, name: item.id, capabilities: [] }, canvas.channelModelContract(channel, item.id))
      const canvasRows = []
      const canvasStart = requests.length
      const prompts = canvas.imageBatchPrompts(prompt, views.length).prompts
      await canvas.runGenerationBatch({ count: views.length, submittedAt: Date.now(), onTaskUpdate() {}, isolateFailures: true,
        run: async index => {
          const references = inputs.map(url => ({ id: 'ref', type: 'image', role: 'reference_image', source: 'url', url }))
          await canvas.submitGenerationTask({ channel, model, variant: 'image', config: { prompt: prompts[index], outputCount: 1, references } })
          canvasRows[index] = requests.slice(canvasStart).find(request => request.body.prompt === prompts[index])
          return { status: 'completed', resultUrls: ['https://cdn.example.test/image.png'] }
        } })
      assert.equal(requests.length - canvasStart, views.length)
      const settings = { ...studio.automaticModels, ...await studio.fetchModelCatalog(gateway, apiKey), gatewayBaseURL: gateway, apiKey }
      const start = requests.length
      accountSubmission = true
      try {
        const result = await studio.runImageGeneration({ settings, model: item.id, prompt, references: inputs, count: views.length, imageBatch: 'auto' })
        assert.equal(result.deliverables.length, views.length)
      } finally { accountSubmission = false }
      const studioRows = requests.slice(start)
      for (const [site, rows] of Object.entries({ web: webRows, canvas: canvasRows, studio: studioRows })) {
        assert.deepEqual(rows.map(r => r.body.prompt), expected, site)
        rows.forEach(({ url, body, version, variant: key }, index) => {
          assert.equal(body.n ?? 1, 1); assert.equal(body.model, item.id); assert.equal(version, contract.version)
          assert.equal(key, variant.variant_id)
          if (sample.source) {
            assert.ok(body.image === sample.source, 'reference changed')
            assert.equal(body.size, '1200x800')
          } else assert.equal(body.quality, 'high')
          assert.deepEqual(differences(webRows[index].body, body).filter(field => field !== 'response_format'), [])
          submissions.push({ site, group, state: `series-${index}`, path: new URL(url).pathname, body, version, variant: key })
        })
      }
      console.log(`Locked image series ${sample.state}: web, canvas and studio each submitted four ordered singles`)
      })
    }
    currentCatalog = undefined
    if (!failures.length) writeFileSync(resolve(replay, 'requests.json'), JSON.stringify(submissions))
  }

  for (const [name, view] of Object.entries({ web: webView, canvas: canvasView, studio: studioView })) {
    const openImage = item => view(structuredClone(item), 'image', 'openai-images')
    const openAudio = item => view(structuredClone(item), 'audio', 'audio-speech')
    await check(name, 'empty audio vs explicit speech', () => {
      assert.equal(openAudio(silent).available, false)
      assert.equal(openAudio(voice).available, true)
      assert.equal(openAudio(anonymousVoice).available, true)
    })
    await check(name, 'same ID, conflicting groups', () => {
      const second = { ...grid.model_contract.variants[0], group: 'other', variant_id: 'image-2' }
      const conflict = row(full.id, ...full.model_contract.variants, second)
      if (name === 'web') assert.equal(openImage(conflict).available, false)
      else assert.throws(() => openImage(conflict), { message: 'Invalid model contract' })
    })
    await check(name, 'native thinking does not change an otherwise identical public product', () => {
      const first = grid.model_contract.variants[0]
      const native = { ...first, protocol: 'google-images', endpoints: ['gemini'], variant_id: 'native',
        capabilities: { ...first.capabilities, efforts: ['high'], default_effort: 'high' } }
      assert.equal(openImage(row(alias, first, native)).available, true)
    })
    await check(name, 'same image ID cannot change reference limits across protocols', () => {
      const first = grid.model_contract.variants[0]
      const native = { ...first, protocol: 'google-images', endpoints: ['gemini'], variant_id: 'native',
        capabilities: { ...first.capabilities, max_images: 5 } }
      const conflict = row(alias, first, native)
      if (name === 'web') assert.equal(openImage(conflict).available, false)
      else assert.throws(() => openImage(conflict), { message: 'Invalid model contract' })
    })
    for (const item of [full, grid, aliasGrid, ...limited, custom]) {
      const caps = item.model_contract.variants[0].capabilities
      const label = `${item.id} (${caps.image_profile})`
      await check(name, `${label} options`, () => {
        const page = openImage(item)
        assert.equal(page.available, true)
        assert.equal(page.maxImages, caps.max_images)
        assert.deepEqual(page.ratios, caps.aspect_ratios)
        assert.deepEqual(page.qualities, caps.qualities ?? [])
        assert.deepEqual(page.resolutions, caps.resolutions ?? [])
      })
      await check(name, `${label} valid request`, async () => {
        const page = openImage(item)
        const mj = item === full || item === grid || item === aliasGrid
        const ratio = item === full ? '4:3' : mj ? '9:16' : undefined
        const references = mj ? refs.slice(0, caps.max_images) : []
        const count = item === custom ? 2 : 1
        const prompt = mj || item === custom ? '🌙'.repeat(caps.max_prompt_length) : 'lamp'
        const result = await page.image({ prompt, references, count, ratio })
        assert.equal(result.model, item.id)
        assert.ok(result.prompt === prompt, 'prompt lost or truncated')
        if (name === 'studio') {
          assert.equal(result.count, count)
          assert.deepEqual(result.references, references)
          if (caps.default_resolution === 'auto' && ratio === undefined) {
            // Some encoders represent automatic framing without a ratio. The
            // resulting POST, including its size, must equal direct submission.
            const client = canvasView(item, 'image', 'openai-images')
            const direct = await client.image({ prompt, references, count })
            const forwarded = await client.image({ prompt, references, count, ratio: result.aspectRatio,
              quality: result.parameters.quality, parameters: result.parameters })
            assert.deepEqual(forwarded, direct)
            assert.equal(forwarded.size, 'auto')
          } else assert.equal(result.aspectRatio, ratio ?? caps.default_aspect_ratio)
        } else if (mj) {
          assert.equal(result.n, 1)
          assert.deepEqual([result.aspect_ratio, result.images, result.size, result.image], item === full
            ? [ratio, references, undefined, undefined] : [undefined, undefined, ratio, references[0]])
        }
        if (item === custom) {
          if (name === 'studio') {
            assert.partialDeepStrictEqual(result.parameters, { resolution: '2K', quality: 'xhigh', format: 'png', background: 'opaque', complexity: 'low' })
            // V2 carries intent across the bridge. Only the executing encoder
            // determines pixels; check its actual POST, not an optional override.
            const wire = await canvasView(item, 'image', 'openai-images').image({ prompt: result.prompt,
              references: result.references, count: result.count, ratio: result.aspectRatio,
              quality: result.parameters.quality, parameters: result.parameters })
            assert.partialDeepStrictEqual(wire, { size: '2048x1536', quality: 'xhigh', output_format: 'png', complexity: 'low', background: 'opaque' })
          } else {
            assert.partialDeepStrictEqual(result, { n: 2, size: '2048x1536', quality: 'xhigh', output_format: 'png', background: 'opaque', complexity: 'low' })
          }
        }
      })
      await check(name, `${label} reference limit`, async () => {
        const page = openImage(item)
        const send = count => page.image({ prompt: 'lamp', count: 1, references: refs.slice(0, count) })
        if (item === custom) await send(2)
        await denied(() => send(caps.max_images + 1))
      })
      if (item === full || item === grid || item === aliasGrid || item === custom) {
        for (const patch of [{ prompt: '🌙'.repeat(caps.max_prompt_length + 1) }, { count: caps.max_outputs + 1 }, { quality: 'high' }]) {
          await check(name, `${label} rejects ${Object.keys(patch)[0]}`, async () => {
            const page = openImage(item)
            await denied(() => page.image({ prompt: 'lamp', count: 1, references: [], ...patch }))
          })
        }
      }
    }
    // A real-looking ID can trigger legacy branches that never run for a blank-slate alias.
    // These are separate catalog snapshots, never two specifications on the same live ID.
    for (const [source, id] of [[custom, grid.id], [grid, full.id], [full, grid.id]]) {
      await check(name, `rename ${source.id} to ${id} with identical image declaration`, async () => {
        const renamed = row(id, ...source.model_contract.variants)
        const request = { prompt: 'lamp', count: 1, references: refs.slice(0, 1) }
        const base = await openImage(source).image(request)
        const other = await openImage(renamed).image(request)
        assert.deepEqual(other, { ...base, model: id })
      })
    }
    for (const item of [wan, motion]) {
      await check(name, `${item.id} capped video defaults and smart-duration denial`, async () => {
        const page = view(structuredClone(item), 'video', 'video-api')
        const caps = item.model_contract.variants[0].capabilities
        const body = await page.video()
        assert.equal(body.model, item.id)
        assert.equal(name === 'web' ? body.duration : body.seconds, caps.default_duration)
        assert.equal(body.resolution, caps.default_resolution)
        assert.equal(body.aspect_ratio, caps.default_aspect_ratio)
        assert.equal(body.generate_audio, caps.default_audio)
        await denied(() => page.video(-1))
      })
    }
  }
  await check('studio', 'same speech declaration, renamed ID', async () => {
    const open = item => studioView(item, 'audio', 'audio-speech').speech()
    const named = await open(voice)
    const renamed = await open(anonymousVoice)
    assert.deepEqual(renamed.parameters, named.parameters)
  })
  await check('studio', 'speech instruction support follows the contract, not the public name', async () => {
    const spec = { ...speech, capabilities: { voice_instructions: true } }
    for (const id of [voiceId, alias]) {
      const page = studioView(row(id, spec), 'audio', 'audio-speech')
      const result = await page.speech()
      assert.equal(result.parameters.voiceInstructions, 'quiet')
      const disabled = row(id, { ...speech, capabilities: { voice_instructions: false } })
      await denied(() => studioView(disabled, 'audio', 'audio-speech').speech())
    }
  })
} finally {
  closePort?.()
  globalThis.fetch = originalFetch
  if (originalWindow === undefined) delete globalThis.window
  else globalThis.window = originalWindow
}
for (const failure of failures) console.error(`FAIL ${failure}`)
console.log(`Cross-client contracts: ${total - failures.length}/${total} passed; ${failures.length} failed`)
if (failures.length) process.exitCode = 1
