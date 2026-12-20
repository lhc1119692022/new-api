import { describe, expect, it } from 'vitest'

import type { PricingModel } from '@/features/pricing/types'

import {
  buildVideoPollingGuideSnippets,
  buildVideoRequestPayload,
  createDefaultVideoParams,
  extractVideoMediaFromPayload,
  formatVideoStageSpec,
  getEffectiveVideoDurations,
  getEffectiveVideoRatios,
  getEffectiveVideoResolutions,
  parseVideoTaskStatusResponse,
  reconcileVideoParams,
  resolveVideoDownloadTarget,
  resolveVideoEndpointPath,
  resolveVideoModelProfile,
  syncVideoParamsFromJson,
  validateVideoParams,
} from '../video-model-params'

function makeModel(
  modelName: string,
  overrides?: Partial<PricingModel>
): PricingModel {
  return {
    id: 1,
    model_name: modelName,
    quota_type: 1,
    model_ratio: 1,
    completion_ratio: 1,
    enable_groups: ['default'],
    supported_endpoint_types: ['openai-video'],
    ...overrides,
  }
}

describe('wan-3.0-按秒 video requests', () => {
  const model = 'wan-3.0-按秒'
  const profile = resolveVideoModelProfile(makeModel(model))
  const first = 'https://cdn.example.com/first.png'
  const last = 'https://cdn.example.com/last.png'

  it('replays an old single input_reference as the required first_frame_url', () => {
    const previous = { model, input_reference: first, generate_audio: false }
    const payload = buildVideoRequestPayload({
      model,
      profile,
      prompt: 'Slow pan',
      params: syncVideoParamsFromJson(
        previous,
        profile,
        createDefaultVideoParams(profile)
      ),
      media: extractVideoMediaFromPayload(previous, profile),
    })
    expect(payload).toMatchObject({ first_frame_url: first, audio: false })
    expect(payload).not.toHaveProperty('input_reference')
    expect(payload).not.toHaveProperty('last_frame_url')
    expect(payload).not.toHaveProperty('media')
  })

  it('sends first and last frame URLs and restores the adaptive ratio and muted audio', () => {
    const params = createDefaultVideoParams(profile, {
      videoTask: 'i2v',
      resolution: '720P',
      aspectRatio: 'adaptive',
      duration: 7,
      nativeAudio: false,
    })
    params.promptExtend = false
    params.watermark = true
    params.seed = '0'
    params.shotType = 'multi'
    params.negativePrompt = 'noise'

    const payload = buildVideoRequestPayload({
      model,
      profile,
      prompt: '',
      params,
      media: [
        { id: 'first', role: 'first_frame', url: first },
        { id: 'last', role: 'last_frame', url: last },
        { id: 'unused', role: 'reference_image', url: first },
      ],
    })

    expect(payload).toEqual({
      model,
      seconds: 7,
      resolution: '720p',
      aspect_ratio: 'auto',
      audio: false,
      prompt_extend: false,
      watermark: true,
      seed: 0,
      shot_type: 'multi',
      negative_prompt: 'noise',
      first_frame_url: first,
      last_frame_url: last,
    })
    expect(
      syncVideoParamsFromJson(
        payload,
        profile,
        createDefaultVideoParams(profile)
      )
    ).toEqual(params)
    expect(extractVideoMediaFromPayload(payload, profile)).toMatchObject([
      { role: 'first_frame', url: first },
      { role: 'last_frame', url: last },
    ])
  })

  it('replays legacy media as ordered URL arrays and keeps smart duration', () => {
    const video = 'https://cdn.example.com/clip.mp4'
    const audio = 'https://cdn.example.com/sound.mp3'
    const previous = {
      model,
      prompt: 'Dusk',
      duration: -1,
      resolution: '480P',
      ratio: '9:16',
      audio: true,
      media: [
        { type: 'reference_image', url: first },
        { type: 'reference_video', url: video },
        { type: 'reference_audio', url: audio },
        { type: 'reference_image', url: last },
      ],
    }
    const params = syncVideoParamsFromJson(
      previous,
      profile,
      createDefaultVideoParams(profile)
    )
    const payload = buildVideoRequestPayload({
      model,
      profile,
      prompt: previous.prompt,
      params,
      media: extractVideoMediaFromPayload(previous, profile),
    })

    expect(payload).toEqual({
      model,
      prompt: 'Dusk',
      seconds: -1,
      resolution: '480p',
      aspect_ratio: '9:16',
      audio: true,
      prompt_extend: true,
      watermark: false,
      shot_type: 'single',
      reference_images: [first, last],
      reference_videos: [video],
      reference_audios: [audio],
    })
    expect(extractVideoMediaFromPayload(payload, profile)).toMatchObject([
      { role: 'reference_image', url: first },
      { role: 'reference_image', url: last },
      { role: 'reference_video', url: video },
      { role: 'reference_audio', url: audio },
    ])
  })

  it('restores text mode when replaying a prompt without media over a frame request', () => {
    const previous = createDefaultVideoParams(profile, { videoTask: 'i2v' })
    const text = { model, prompt: 'Mist', seconds: 5, aspect_ratio: '16:9' }
    expect(syncVideoParamsFromJson(text, profile, previous).videoTask).toBe(
      't2v'
    )
  })

  it('keeps the media array on other Wan 3.0 models', () => {
    const other = 'wan-3.0'
    const otherProfile = resolveVideoModelProfile(other)
    const payload = buildVideoRequestPayload({
      model: other,
      profile: otherProfile,
      prompt: '',
      params: createDefaultVideoParams(otherProfile, { videoTask: 'i2v' }),
      media: [{ id: 'first', role: 'first_frame', url: first }],
    })
    expect(payload).toMatchObject({
      duration: 5,
      resolution: '1080P',
      ratio: '16:9',
      media: [{ type: 'first_frame', url: first }],
    })
    expect(payload).not.toHaveProperty('first_frame_url')
  })
})

describe('video-model-params profiles', () => {
  it('matches all 9 target video models with accurate capabilities', () => {
    const seedance2 = resolveVideoModelProfile('Seedance 2.0')
    expect(seedance2.family).toBe('seedance-2.0')
    expect(seedance2.resolutions).toEqual(['480p', '720p', '1080p', '4k'])
    expect(seedance2.minDuration).toBe(4)
    expect(seedance2.maxDuration).toBe(15)
    expect(seedance2.supportsSmartDuration).toBe(true)
    expect(seedance2.mediaCaps).toEqual({
      firstFrame: 1,
      lastFrame: 1,
      refImages: 9,
      refVideos: 3,
      refAudios: 3,
    })

    const seedance2Fast = resolveVideoModelProfile(
      'doubao-seedance-2-0-fast-260128'
    )
    expect(seedance2Fast.family).toBe('seedance-2.0-fast')
    expect(seedance2Fast.resolutions).toEqual(['480p', '720p'])
    expect(seedance2Fast.maxDuration).toBe(15)

    const seedance2Mini = resolveVideoModelProfile('Seedance 2.0 Mini')
    expect(seedance2Mini.family).toBe('seedance-2.0-mini')
    expect(seedance2Mini.resolutions).toEqual(['480p', '720p'])

    const seedance25 = resolveVideoModelProfile('Seedance 2.5')
    expect(seedance25.family).toBe('seedance-2.5')
    expect(seedance25.resolutions).toEqual(['480p', '720p', '1080p'])
    expect(seedance25.maxDuration).toBe(30)

    const seedance25Flash = resolveVideoModelProfile('Seedance 2.5 Flash')
    expect(seedance25Flash.family).toBe('seedance-2.5-flash')
    expect(seedance25Flash.resolutions).toEqual(['480p', '720p', '1080p'])
    expect(seedance25Flash.maxDuration).toBe(30)

    const wan3 = resolveVideoModelProfile('Wan 3.0')
    expect(wan3.family).toBe('wan-3.0')
    expect(wan3.resolutions).toEqual(['480P', '720P', '1080P'])
    expect(wan3.defaultResolution).toBe('1080P')
    expect(wan3.minDuration).toBe(2)
    expect(wan3.maxDuration).toBe(30)
    expect(wan3.supportsPromptExtend).toBe(true)
    expect(wan3.supportsShotType).toBe(true)
    expect(wan3.promptOptionalWithMedia).toBe(true)

    const wan3Prime = resolveVideoModelProfile('wan-3.0-prime')
    expect(wan3Prime.family).toBe('wan-3.0-prime')
    expect(wan3Prime.resolutions).toEqual(['480P', '720P', '1080P'])

    const magi2 = resolveVideoModelProfile('MAGI-2')
    expect(magi2.family).toBe('magi-2')
    expect(magi2.resolutions).toEqual(['480p', '720p', '1080p'])
    expect(magi2.ratios).toEqual(['16:9', '9:16', '1:1', '4:3', '3:4'])
    expect(magi2.mediaCaps.refImages).toBe(4)

    const muse = resolveVideoModelProfile('muse')
    expect(muse.family).toBe('muse')
    expect(muse.modes).toEqual(['ref2v', 't2v'])
    expect(muse.defaultMode).toBe('ref2v')
    expect(muse.resolutions).toEqual(['720p'])
    expect(muse.ratios).toEqual(['16:9', '9:16', '1:1', '4:3', '3:4'])
    expect(muse.minDuration).toBe(1)
    expect(muse.maxDuration).toBe(60)
    expect(muse.defaultDuration).toBe(1)
    expect(muse.mediaCaps.refImages).toBe(10)
    expect(muse.mediaCaps.refVideos).toBe(0)
    expect(muse.mediaCaps.refAudios).toBe(0)
    expect(muse.supportsAudio).toBe(false)
  })

  it('builds wire-accurate payloads for Muse, Seedance, Wan 3.0, and MAGI-2', () => {
    const museProfile = resolveVideoModelProfile('muse')
    const museParams = createDefaultVideoParams(museProfile)
    museParams.videoTask = 'ref2v'
    museParams.duration = 6
    museParams.aspectRatio = '9:16'
    const musePayload = buildVideoRequestPayload({
      model: 'muse',
      prompt: 'A cinematic product reveal',
      profile: museProfile,
      params: museParams,
      media: [
        {
          id: 'img-1',
          role: 'reference_image',
          url: 'https://cdn.example.com/product.png',
        },
      ],
    })
    expect(musePayload).toEqual({
      model: 'muse',
      prompt: 'A cinematic product reveal',
      duration: 6,
      resolution: '720p',
      size: '9:16',
      reference_images: ['https://cdn.example.com/product.png'],
    })
    expect('reference_videos' in musePayload).toBe(false)
    expect('reference_audios' in musePayload).toBe(false)

    const seedanceProfile = resolveVideoModelProfile('Seedance 2.5')
    const seedanceParams = createDefaultVideoParams(seedanceProfile)
    seedanceParams.videoTask = 'ref2v'
    seedanceParams.smartDuration = true
    seedanceParams.resolution = '1080p'
    seedanceParams.aspectRatio = 'adaptive'
    seedanceParams.seed = '42'
    const seedancePayload = buildVideoRequestPayload({
      model: 'Seedance 2.5',
      prompt: 'Fast tracking shot',
      profile: seedanceProfile,
      params: seedanceParams,
      media: [
        {
          id: 'vid-1',
          role: 'reference_video',
          url: 'https://cdn.example.com/ref.mp4',
        },
      ],
    })
    expect(seedancePayload).toEqual({
      model: 'Seedance 2.5',
      prompt: 'Fast tracking shot',
      seconds: -1,
      metadata: {
        resolution: '1080p',
        ratio: 'adaptive',
        generate_audio: true,
        camera_fixed: false,
        watermark: false,
        seed: 42,
        content: [
          {
            type: 'video_url',
            video_url: { url: 'https://cdn.example.com/ref.mp4' },
            role: 'reference_video',
          },
        ],
      },
    })

    const wanProfile = resolveVideoModelProfile('wan-3.0-prime')
    const wanParams = createDefaultVideoParams(wanProfile)
    wanParams.videoTask = 'i2v'
    wanParams.shotType = 'multi'
    wanParams.negativePrompt = 'blurry'
    const wanPayload = buildVideoRequestPayload({
      model: 'wan-3.0-prime',
      prompt: '',
      profile: wanProfile,
      params: wanParams,
      media: [
        {
          id: 'ff-1',
          role: 'first_frame',
          url: 'https://cdn.example.com/start.png',
        },
      ],
    })
    expect(wanPayload).toEqual({
      model: 'wan-3.0-prime',
      resolution: '1080P',
      ratio: '16:9',
      duration: 5,
      audio: true,
      prompt_extend: true,
      watermark: false,
      shot_type: 'multi',
      negative_prompt: 'blurry',
      media: [
        { type: 'first_frame', url: 'https://cdn.example.com/start.png' },
      ],
    })

    expect(
      validateVideoParams({
        profile: wanProfile,
        params: wanParams,
        media: [
          {
            id: 'ff-1',
            role: 'first_frame',
            url: 'https://cdn.example.com/start.png',
          },
        ],
        prompt: '',
      }).valid
    ).toBe(true)
  })

  it('narrows capabilities for restricted upstream variants and preserves Wan uppercase P', () => {
    const restrictedSeedance = resolveVideoModelProfile(
      makeModel('Seedance 2.0', {
        tags: '官方特惠,@mr:vcap:v1=m:t2v;r:720p;d:5;au:0;rv:0;sd:0',
      })
    )
    expect(restrictedSeedance.isRestricted).toBe(true)
    expect(restrictedSeedance.modes).toEqual(['t2v'])
    expect(restrictedSeedance.resolutions).toEqual(['720p'])
    expect(restrictedSeedance.minDuration).toBe(5)
    expect(restrictedSeedance.maxDuration).toBe(5)
    expect(restrictedSeedance.supportsAudio).toBe(false)
    expect(restrictedSeedance.supportsSmartDuration).toBe(false)
    expect(restrictedSeedance.mediaCaps.refVideos).toBe(0)
    expect(restrictedSeedance.restrictionBadges).toEqual(
      expect.arrayContaining([
        '仅文生视频',
        '仅支持 720p',
        '时长固定 5s',
        '不支持智能时长',
        '不支持音频生成',
        '不支持参考视频',
      ])
    )

    const restrictedSeedanceWithNoCamera = resolveVideoModelProfile(
      makeModel('Seedance 2.0', {
        tags: '@mr:vcap:v1=m:t2v;r:720p;d:5;au:0;cf:0;sd:0',
      })
    )
    const restrictedPayload = buildVideoRequestPayload({
      model: 'Seedance 2.0',
      prompt: 'City skyline at dusk',
      profile: restrictedSeedanceWithNoCamera,
      params: createDefaultVideoParams(restrictedSeedanceWithNoCamera),
      media: [],
    })
    expect(restrictedPayload.metadata).toEqual({
      resolution: '720p',
      ratio: '16:9',
      watermark: false,
    })
    expect(
      'generate_audio' in
        (restrictedPayload.metadata as Record<string, unknown>)
    ).toBe(false)
    expect(
      'camera_fixed' in (restrictedPayload.metadata as Record<string, unknown>)
    ).toBe(false)

    const restrictedWanNoAudio = resolveVideoModelProfile(
      makeModel('wan-3.0-prime', {
        tags: '@mr:vcap:v1=r:720p;au:0',
      })
    )
    const restrictedWanPayload = buildVideoRequestPayload({
      model: 'wan-3.0-prime',
      prompt: 'Calm river',
      profile: restrictedWanNoAudio,
      params: createDefaultVideoParams(restrictedWanNoAudio),
      media: [],
    })
    expect('audio' in restrictedWanPayload).toBe(false)

    const restrictedWan = resolveVideoModelProfile(
      makeModel('wan-3.0-prime', {
        tags: '@mr:vcap:v1=r:720p',
      })
    )
    expect(restrictedWan.resolutions).toEqual(['720P'])
    expect(restrictedWan.isRestricted).toBe(true)

    const schemaRestricted = resolveVideoModelProfile(
      makeModel('Seedance 2.5', {
        billing_usage_schema: {
          resolution: { enum: ['720p'] },
          generate_audio: { enum: ['false'] },
          video_input: { enum: ['false'] },
        },
      })
    )
    expect(schemaRestricted.resolutions).toEqual(['720p'])
    expect(schemaRestricted.supportsAudio).toBe(false)
    expect(schemaRestricted.mediaCaps.refVideos).toBe(0)

    const customMagi2 = resolveVideoModelProfile(
      makeModel('magi-2-1080p-按条', {
        tags: '@mr:catalog:v1=video,@mr:vcap:v1=r:1080p;a:16:9+21:9;d:4-30;ri:10;rv:5;ra:5',
      })
    )
    expect(customMagi2.resolutions).toEqual(['1080p'])
    expect(customMagi2.ratios).toEqual(['16:9', '21:9'])
    expect(customMagi2.minDuration).toBe(4)
    expect(customMagi2.maxDuration).toBe(30)
    expect(customMagi2.mediaCaps).toEqual({
      firstFrame: 1,
      lastFrame: 0,
      refImages: 10,
      refVideos: 5,
      refAudios: 5,
    })
    expect(customMagi2.mediaNote).toBeUndefined()

    const shortGeneric = resolveVideoModelProfile(
      makeModel('custom-video-v1', {
        tags: '@mr:vcap:v1=d:1-3',
      })
    )
    expect(shortGeneric.minDuration).toBe(1)
    expect(shortGeneric.maxDuration).toBe(3)

    const longGeneric = resolveVideoModelProfile(
      makeModel('custom-video-v1', {
        tags: '@mr:vcap:v1=d:20-30',
      })
    )
    expect(longGeneric.minDuration).toBe(20)
    expect(longGeneric.maxDuration).toBe(30)
  })

  it('parses async task responses, resolves authenticated /content downloads, and builds polling guides', () => {
    expect(resolveVideoEndpointPath(makeModel('muse'))).toBe('/v1/videos')

    const queued = parseVideoTaskStatusResponse({
      id: 'task_12345',
      task_id: 'task_12345',
      object: 'video',
      model: 'muse',
      status: 'queued',
      progress: 0,
    })
    expect(queued).toEqual({
      taskId: 'task_12345',
      rawStatus: 'queued',
      state: 'queued',
      progress: 0,
      resultUrl: undefined,
      errorMessage: undefined,
    })

    const done = parseVideoTaskStatusResponse({
      id: 'task_12345',
      task_id: 'task_12345',
      status: 'completed',
      progress: 100,
      result_url: 'https://api-new.ip233.com/v1/videos/task_12345/content',
    })
    expect(done.state).toBe('completed')
    expect(done.progress).toBe(100)

    const authDownload = resolveVideoDownloadTarget(
      'task_12345',
      done.resultUrl,
      '/v1/videos'
    )
    expect(authDownload).toEqual({
      url: '/v1/videos/task_12345/content',
      requiresAuth: true,
    })

    const externalDownload = resolveVideoDownloadTarget(
      'task_12345',
      'https://cdn.vendor.example/output/video.mp4',
      '/v1/videos'
    )
    expect(externalDownload).toEqual({
      url: 'https://cdn.vendor.example/output/video.mp4',
      requiresAuth: false,
    })

    const snippets = buildVideoPollingGuideSnippets({
      baseUrl: 'https://api-new.ip233.com',
      endpointPath: '/v1/videos',
      payloadJson: '{"model":"muse","prompt":"hello"}',
      taskId: 'task_12345',
    })
    expect(snippets.submitCurl).toContain(
      'POST "https://api-new.ip233.com/v1/videos"'
    )
    expect(snippets.pollCurl).toContain('/v1/videos/task_12345')
    expect(snippets.downloadCurl).toContain('/v1/videos/task_12345/content')
    expect(snippets.bashScript).toContain('sleep 5')
    expect(snippets.powershellScript).toContain('Invoke-RestMethod')
  })

  it('syncs JSON edits back into video parameters', () => {
    const seedanceProfile = resolveVideoModelProfile('Seedance 2.0')
    const initial = createDefaultVideoParams(seedanceProfile)
    const synced = syncVideoParamsFromJson(
      {
        model: 'Seedance 2.0',
        prompt: 'Edited',
        seconds: -1,
        metadata: {
          resolution: '4k',
          ratio: '21:9',
          generate_audio: false,
          camera_fixed: true,
          watermark: true,
          seed: 99,
        },
      },
      seedanceProfile,
      initial
    )
    expect(synced.smartDuration).toBe(true)
    expect(synced.resolution).toBe('4k')
    expect(synced.aspectRatio).toBe('21:9')
    expect(synced.nativeAudio).toBe(false)
    expect(synced.cameraFixed).toBe(true)
    expect(synced.watermark).toBe(true)
    expect(synced.seed).toBe('99')
  })

  it('matches Sora, Veo, Gemini Omni, Kling, Vidu, Hailuo, xAI, Jimeng, Seedance 1.x, and Wan 2.x with accurate profiles', () => {
    const sora2 = resolveVideoModelProfile('sora-2')
    expect(sora2.family).toBe('sora-2')
    expect(sora2.resolutions).toEqual(['720p'])
    expect(sora2.allowedDurations).toEqual([4, 8, 12])
    expect(sora2.defaultDuration).toBe(4)

    const sora2Pro = resolveVideoModelProfile(
      makeModel('sora-2-pro', {
        billing_usage_schema: {
          size: { enum: ['1280x720', '1792x1024'] },
        },
      })
    )
    expect(sora2Pro.resolutions).toEqual(['720p', '1080p'])
    expect(sora2Pro.ratios).toEqual(['16:9'])

    const veoGemini = resolveVideoModelProfile('veo-3.1-generate-preview')
    expect(veoGemini.family).toBe('veo-3.1')
    expect(veoGemini.allowedDurations).toEqual([4, 6, 8])
    expect(veoGemini.defaultDuration).toBe(8)
    expect(veoGemini.resolutions).toEqual(['720p', '1080p', '4k'])
    expect(veoGemini.supportsAudio).toBe(false)
    expect(veoGemini.imageUploadFormat).toBe('data-url')

    const veoVertex = resolveVideoModelProfile(
      makeModel('veo-3.1-generate-preview', {
        billing_plugin_variants: [
          {
            plugin_key: 'vertex-ai',
            plugin_name: 'Vertex AI',
            billing_expr: '',
            billing_usage_schema: {
              seconds: { type: 'number', unit: 'second' },
              resolution: { enum: ['720p', '1080p', '4k'] },
              generate_audio: { type: 'boolean' },
            },
          },
        ],
      })
    )
    expect(veoVertex.supportsAudio).toBe(true)

    const omni = resolveVideoModelProfile('gemini-omni-1.2-flash')
    expect(omni.family).toBe('gemini-omni')
    expect(omni.resolutions).toEqual(['360p', '720p', '1080p', '4k'])
    expect(omni.minDuration).toBe(3)
    expect(omni.maxDuration).toBe(15)
    expect(omni.promptOptionalWithMedia).toBe(true)

    const kling3 = resolveVideoModelProfile('kling-v3')
    expect(kling3.family).toBe('kling-v3')
    expect(kling3.resolutions).toEqual([])
    expect(kling3.qualityModes).toEqual(['std', 'pro', '4k'])
    expect(kling3.supportsAudio).toBe(true)

    const kling4 = resolveVideoModelProfile('kling-4.0')
    expect(kling4.protocol).toBe('kling4')
    expect(kling4.resolutions).toEqual(['720p', '1080p'])
    expect(kling4.minDuration).toBe(3)
    expect(kling4.maxDuration).toBe(30)

    const viduQ4 = resolveVideoModelProfile('viduq4-preview')
    expect(viduQ4.family).toBe('vidu-q4')
    expect(viduQ4.modes).toEqual(['ref2v', 'i2v'])
    expect(viduQ4.defaultMode).toBe('ref2v')
    expect(viduQ4.resolutions).toEqual(['540p', '720p', '1080p', '2K', '4K'])

    const h3 = resolveVideoModelProfile('MiniMax-H3')
    expect(h3.protocol).toBe('hailuo-h3')
    expect(h3.resolutions).toEqual(['768P', '2K'])
    expect(h3.minDuration).toBe(4)
    expect(h3.maxDuration).toBe(15)

    const hailuoFast = resolveVideoModelProfile('MiniMax-Hailuo-2.3-Fast')
    expect(hailuoFast.modes).toEqual(['i2v'])
    expect(hailuoFast.allowedDurations).toEqual([6, 10])
    expect(hailuoFast.ratios).toEqual([])

    const xai = resolveVideoModelProfile('grok-imagine-video-1.5')
    expect(xai.protocol).toBe('xai')
    expect(xai.resolutions).toEqual(['480p', '720p', '1080p'])
    expect(xai.defaultDuration).toBe(8)

    const jimeng3 = resolveVideoModelProfile('jimeng_v30_1080p')
    expect(jimeng3.family).toBe('jimeng-3.0')
    expect(jimeng3.allowedDurations).toEqual([5, 10])
    expect(jimeng3.resolutions).toEqual(['1080p'])

    const seedance15 = resolveVideoModelProfile(
      'doubao-seedance-1-5-pro-251215'
    )
    expect(seedance15.family).toBe('seedance-1.5-pro')
    expect(seedance15.maxDuration).toBe(12)
    expect(seedance15.modes).toEqual(['t2v', 'i2v'])
    expect(seedance15.defaultMode).toBe('t2v')

    const wan26Flash = resolveVideoModelProfile('wan2.6-i2v-flash')
    expect(wan26Flash.protocol).toBe('wan')
    expect(wan26Flash.modes).toEqual(['i2v'])
    expect(wan26Flash.supportsAudio).toBe(true)
    expect(wan26Flash.ratios).toEqual([])

    const wanS2v = resolveVideoModelProfile('wan2.2-s2v')
    expect(wanS2v.family).toBe('wan-2.2-s2v')
    expect(wanS2v.requiresAudioWithImage).toBe(true)

    const aliasedPlugin = resolveVideoModelProfile(
      makeModel('my-custom-alias', {
        billing_plugin_variants: [
          {
            plugin_key: 'sora',
            plugin_name: 'Sora',
            billing_expr: '',
            billing_usage_schema: {
              seconds: { type: 'number', unit: 'second' },
              size: { enum: ['720x1280', '1280x720'] },
            },
          },
        ],
      })
    )
    expect(aliasedPlugin.protocol).toBe('sora')
    expect(aliasedPlugin.resolutions).toEqual(['720p'])
  })

  it('builds wire-accurate /v1/videos payloads and enforces cross-parameter constraints for built-in video plugins', () => {
    const soraProfile = resolveVideoModelProfile('sora-2-pro')
    const soraParams = createDefaultVideoParams(soraProfile)
    soraParams.videoTask = 'i2v'
    soraParams.resolution = '1080p'
    soraParams.aspectRatio = '9:16'
    soraParams.duration = 8
    expect(
      buildVideoRequestPayload({
        model: 'sora-2-pro',
        prompt: 'Ocean waves',
        profile: soraProfile,
        params: soraParams,
        media: [
          {
            id: 'f1',
            role: 'first_frame',
            url: 'https://cdn.example.com/frame.png',
          },
        ],
      })
    ).toEqual({
      model: 'sora-2-pro',
      prompt: 'Ocean waves',
      seconds: 8,
      size: '1024x1792',
      input_reference: 'https://cdn.example.com/frame.png',
    })
    expect(formatVideoStageSpec(soraProfile, soraParams)).toBe('1024x1792 · 8s')

    const veoProfile = resolveVideoModelProfile('veo-3.1-generate-preview')
    const veoParams = createDefaultVideoParams(veoProfile)
    veoParams.videoTask = 'i2v'
    expect(
      validateVideoParams({
        profile: veoProfile,
        params: veoParams,
        media: [
          {
            id: 'v1',
            role: 'first_frame',
            url: 'https://cdn.example.com/frame.png',
          },
        ],
        prompt: 'Slow pan',
      }).valid
    ).toBe(false)
    expect(
      buildVideoRequestPayload({
        model: 'veo-3.1-generate-preview',
        prompt: 'Slow pan',
        profile: veoProfile,
        params: veoParams,
        media: [
          {
            id: 'v1',
            role: 'first_frame',
            url: 'data:image/png;base64,iVBORw0KGgo=',
          },
        ],
      })
    ).toEqual({
      model: 'veo-3.1-generate-preview',
      prompt: 'Slow pan',
      seconds: 8,
      resolution: '720p',
      images: ['data:image/png;base64,iVBORw0KGgo='],
      metadata: {
        resolution: '720p',
        aspectRatio: '16:9',
      },
    })

    const kling26 = resolveVideoModelProfile('kling-v2-6')
    const klingParams = reconcileVideoParams(
      { ...createDefaultVideoParams(kling26), nativeAudio: true },
      kling26
    )
    expect(klingParams.qualityMode).toBe('pro')
    expect(
      buildVideoRequestPayload({
        model: 'kling-v2-6',
        prompt: 'Rainy street',
        profile: kling26,
        params: klingParams,
        media: [],
      })
    ).toEqual({
      model: 'kling-v2-6',
      prompt: 'Rainy street',
      seconds: 5,
      mode: 'pro',
      size: '1280x720',
      metadata: { sound: 'on' },
    })
    expect(getEffectiveVideoRatios(kling26, { videoTask: 'i2v' })).toEqual([])

    const viduTurbo = resolveVideoModelProfile('viduq3-turbo')
    const viduParams = reconcileVideoParams(
      {
        ...createDefaultVideoParams(viduTurbo),
        videoTask: 'ref2v',
        duration: 2,
      },
      viduTurbo
    )
    expect(viduParams.duration).toBe(3)
    expect(
      buildVideoRequestPayload({
        model: 'viduq3-turbo',
        prompt: 'Character walking',
        profile: viduTurbo,
        params: viduParams,
        media: [
          {
            id: 'r1',
            role: 'reference_image',
            url: 'https://cdn.example.com/char.png',
          },
        ],
      })
    ).toEqual({
      model: 'viduq3-turbo',
      prompt: 'Character walking',
      duration: 3,
      resolution: '720p',
      images: ['https://cdn.example.com/char.png'],
      metadata: {
        action: 'reference_to_video',
        aspect_ratio: '16:9',
        audio: true,
      },
    })

    const xaiProfile = resolveVideoModelProfile('grok-imagine-video-1.5')
    const xaiRefParams = reconcileVideoParams(
      {
        ...createDefaultVideoParams(xaiProfile),
        videoTask: 'ref2v',
        resolution: '1080p',
      },
      xaiProfile
    )
    expect(getEffectiveVideoResolutions(xaiProfile, xaiRefParams)).toEqual([
      '480p',
      '720p',
    ])
    expect(xaiRefParams.resolution).toBe('720p')
    expect(
      buildVideoRequestPayload({
        model: 'grok-imagine-video-1.5',
        prompt: 'Neon alley',
        profile: xaiProfile,
        params: xaiRefParams,
        media: [
          {
            id: 'xr1',
            role: 'reference_image',
            url: 'https://cdn.example.com/style.png',
          },
        ],
      })
    ).toEqual({
      model: 'grok-imagine-video-1.5',
      prompt: 'Neon alley',
      duration: 8,
      resolution: '720p',
      aspect_ratio: '16:9',
      generate_audio: true,
      reference_images: [{ url: 'https://cdn.example.com/style.png' }],
    })

    const hailuo02 = resolveVideoModelProfile('MiniMax-Hailuo-02')
    expect(
      getEffectiveVideoResolutions(hailuo02, { videoTask: 't2v', duration: 6 })
    ).toEqual(['768P', '1080P'])
    expect(
      getEffectiveVideoResolutions(hailuo02, { videoTask: 'i2v', duration: 10 })
    ).toEqual(['512P', '768P'])
    expect(
      getEffectiveVideoResolutions(
        hailuo02,
        { videoTask: 'i2v', duration: 6 },
        [
          {
            id: '1',
            role: 'first_frame',
            url: 'https://cdn.example.com/a.png',
          },
          { id: '2', role: 'last_frame', url: 'https://cdn.example.com/b.png' },
        ]
      )
    ).toEqual(['768P', '1080P'])

    const vidu20 = resolveVideoModelProfile('vidu2.0')
    expect(
      getEffectiveVideoDurations(vidu20, { videoTask: 'ref2v' })
        .allowedDurations
    ).toEqual([4])
    expect(
      getEffectiveVideoResolutions(vidu20, { videoTask: 'i2v', duration: 8 })
    ).toEqual(['720p'])
  })

  it('round-trips JSON edits cleanly, handles xAI moderation failures, and resolves outputs/generations download URLs', () => {
    const kling3 = resolveVideoModelProfile('kling-v3')
    const syncedKling = syncVideoParamsFromJson(
      {
        model: 'kling-v3',
        prompt: 'Edited',
        seconds: 10,
        mode: '4k',
        image: 'https://cdn.example.com/start.png',
        metadata: {
          image_tail: 'https://cdn.example.com/end.png',
          sound: 'on',
          negative_prompt: '',
        },
      },
      kling3,
      { ...createDefaultVideoParams(kling3), negativePrompt: 'old-neg' }
    )
    expect(syncedKling.qualityMode).toBe('4k')
    expect(syncedKling.duration).toBe(10)
    expect(syncedKling.nativeAudio).toBe(true)
    expect(syncedKling.videoTask).toBe('i2v')
    expect(syncedKling.negativePrompt).toBe('')
    expect(
      extractVideoMediaFromPayload(
        {
          image: 'https://cdn.example.com/start.png',
          metadata: { image_tail: 'https://cdn.example.com/end.png' },
        },
        kling3
      ).map((item) => [item.role, item.url])
    ).toEqual([
      ['first_frame', 'https://cdn.example.com/start.png'],
      ['last_frame', 'https://cdn.example.com/end.png'],
    ])

    const moderated = parseVideoTaskStatusResponse({
      id: 'task_xai_1',
      status: 'completed',
      error: {
        code: 'moderation_blocked',
        message: 'Output blocked by moderation',
      },
    })
    expect(moderated.state).toBe('failed')
    expect(moderated.errorMessage).toBe('Output blocked by moderation')

    const fromOutputs = parseVideoTaskStatusResponse({
      id: 'task_out_1',
      status: 'completed',
      outputs: [
        {
          content_url:
            'https://api.example.com/v1/video/generations/task_out_1/content',
        },
      ],
    })
    expect(fromOutputs.resultUrl).toBe(
      'https://api.example.com/v1/video/generations/task_out_1/content'
    )
    expect(
      resolveVideoDownloadTarget(
        'task_out_1',
        fromOutputs.resultUrl,
        '/v1/video/generations'
      )
    ).toEqual({
      url: '/v1/video/generations/task_out_1/content',
      requiresAuth: true,
    })
  })

  it('supports taco-2.0-per-second with 10 images/videos/audios, 30s duration, and upstream wire schema', () => {
    const profile = resolveVideoModelProfile('taco-2.0-per-second')
    expect(profile.family).toBe('taco-2.0')
    expect(profile.protocol).toBe('taco')
    expect(profile.modes).toEqual(['ref2v', 't2v', 'i2v'])
    expect(profile.defaultMode).toBe('ref2v')
    expect(profile.minDuration).toBe(1)
    expect(profile.maxDuration).toBe(30)
    expect(profile.mediaCaps).toEqual({
      firstFrame: 1,
      lastFrame: 1,
      refImages: 10,
      refVideos: 10,
      refAudios: 10,
    })

    const refParams = createDefaultVideoParams(profile)
    refParams.videoTask = 'ref2v'
    refParams.duration = 30
    refParams.resolution = '1080p'
    refParams.aspectRatio = '9:16'
    refParams.nativeAudio = false
    refParams.seed = '0'

    const media = [
      ...Array.from({ length: 11 }, (_, idx) => ({
        id: `img-${idx}`,
        role: 'reference_image' as const,
        url: `https://cdn.example.com/img-${idx}.png`,
      })),
      ...Array.from({ length: 11 }, (_, idx) => ({
        id: `vid-${idx}`,
        role: 'reference_video' as const,
        url: `https://cdn.example.com/vid-${idx}.mp4`,
      })),
      ...Array.from({ length: 11 }, (_, idx) => ({
        id: `aud-${idx}`,
        role: 'reference_audio' as const,
        url: `https://cdn.example.com/aud-${idx}.mp3`,
      })),
    ]

    const refPayload = buildVideoRequestPayload({
      model: 'taco-2.0-per-second',
      prompt: 'A dog running through cherry blossoms',
      profile,
      params: refParams,
      media,
    })
    expect(refPayload).toEqual({
      model: 'taco-2.0-per-second',
      prompt: 'A dog running through cherry blossoms',
      resolution: '1080p',
      aspect_ratio: '9:16',
      duration: 30,
      generateAudio: false,
      seed: 0,
      images: Array.from(
        { length: 10 },
        (_, idx) => `https://cdn.example.com/img-${idx}.png`
      ),
      videos: Array.from(
        { length: 10 },
        (_, idx) => `https://cdn.example.com/vid-${idx}.mp4`
      ),
      audios: Array.from(
        { length: 10 },
        (_, idx) => `https://cdn.example.com/aud-${idx}.mp3`
      ),
    })
    expect('seconds' in refPayload).toBe(false)
    expect('reference_images' in refPayload).toBe(false)
    expect('reference_videos' in refPayload).toBe(false)
    expect('reference_audios' in refPayload).toBe(false)

    const i2vParams = createDefaultVideoParams(profile)
    i2vParams.videoTask = 'i2v'
    const i2vPayload = buildVideoRequestPayload({
      model: 'taco-2.0-per-second',
      prompt: 'Smooth transition',
      profile,
      params: i2vParams,
      media: [
        {
          id: 'ff',
          role: 'first_frame',
          url: 'https://cdn.example.com/first.jpg',
        },
        {
          id: 'lf',
          role: 'last_frame',
          url: 'https://cdn.example.com/last.jpg',
        },
      ],
    })
    expect(i2vPayload).toMatchObject({
      first_frame_url: 'https://cdn.example.com/first.jpg',
      last_frame_url: 'https://cdn.example.com/last.jpg',
      aspect_ratio: '16:9',
      duration: 5,
      generateAudio: true,
    })

    expect(
      validateVideoParams({
        profile,
        params: refParams,
        prompt: 'hello',
        media: [
          {
            id: 'bad-vid',
            role: 'reference_video',
            url: 'data:video/mp4;base64,AA==',
          },
        ],
      }).valid
    ).toBe(false)

    const synced = syncVideoParamsFromJson(
      refPayload,
      profile,
      createDefaultVideoParams(profile)
    )
    expect(synced.videoTask).toBe('ref2v')
    expect(synced.duration).toBe(30)
    expect(synced.aspectRatio).toBe('9:16')
    expect(synced.nativeAudio).toBe(false)
    expect(synced.seed).toBe('0')
    expect(
      extractVideoMediaFromPayload(refPayload, profile).filter(
        (item) => item.role === 'reference_video'
      )
    ).toHaveLength(10)
    expect(
      extractVideoMediaFromPayload(refPayload, profile).filter(
        (item) => item.role === 'reference_audio'
      )
    ).toHaveLength(10)

    const completed = parseVideoTaskStatusResponse({
      id: 'task_taco_1',
      status: 'completed',
      progress: 100,
      metadata: {
        url: 'https://asset.ai666.live/videos/task_taco_1.mp4',
      },
    })
    expect(completed.state).toBe('completed')
    expect(completed.resultUrl).toBe(
      'https://asset.ai666.live/videos/task_taco_1.mp4'
    )
  })
})

describe('Stage 2/2.5 unified relay-video and video-tool contracts', () => {
  it('emits flat top-level /v1/videos payloads with integer duration and zero nesting', () => {
    const cases = [
      makeModel('doubao-seedance-2-6', {
        billing_usage_schema: {
          has_reference_video: { enum: ['none', 'video'] },
          resolution: { enum: ['720p', '1080p', '4k'] },
          seconds: { type: 'number' },
        },
        tags: '@mr:catalog:v1=video,@mr:vcap:v1=m:t2v+i2v+ref2v;r:720p+1080p+4k;d:4-30;ri:20;rv:10;ra:10',
      }),
      makeModel('doubao-seedance-2-5-call-novideo', {
        tags: '@mr:catalog:v1=video,@mr:vcap:v1=m:t2v+i2v;r:720p;d:4-30;ri:10;rv:0;ra:5',
      }),
      makeModel('happywan', {
        tags: '@mr:catalog:v1=video,@mr:vcap:v1=m:t2v+i2v+ref2v;r:480p+720p+1080p;d:2-45;ri:20;rv:10;ra:10',
      }),
      makeModel('pixverse-v7', {
        tags: '@mr:catalog:v1=video,@mr:vcap:v1=m:t2v+i2v+ref2v;r:480p+720p+1080p+2k;d:4-60;ri:20;rv:5;ra:5',
      }),
      makeModel('kling-4.5', {
        tags: '@mr:catalog:v1=video,@mr:vcap:v1=m:t2v+i2v;r:1080p;d:4-45;ri:2;rv:0;ra:0',
      }),
      makeModel('MiniMax-H3', {
        billing_plugin_variants: [
          {
            plugin_key: 'hailuo',
            plugin_name: 'Hailuo',
            billing_expr: '',
            billing_usage_schema: {},
          },
          {
            plugin_key: 'relay-kazang',
            plugin_name: 'Kazang Relay Video',
            billing_expr: '',
            billing_usage_schema: {},
          },
        ],
        tags: '@mr:catalog:v1=video,@mr:vcap:v1=m:t2v+i2v+ref2v;r:480p+768p+1080p+2k+4k;d:4-15;ri:9;rv:3;ra:3',
      }),
      makeModel('wan-3.0', {
        billing_plugin_variants: [
          {
            plugin_key: 'relay-808',
            plugin_name: '808 Relay Video',
            billing_expr: '',
            billing_usage_schema: {},
          },
          {
            plugin_key: 'relay-chipan',
            plugin_name: 'Chipan Relay Video',
            billing_expr: '',
            billing_usage_schema: {},
          },
        ],
        tags: '@mr:catalog:v1=video,@mr:vcap:v1=m:t2v+i2v+ref2v;r:480p+720p+1080p;d:2-30;ri:10;rv:5;ra:5',
      }),
      makeModel('grok-imagine-video-1.5-lite', {
        tags: '@mr:catalog:v1=video,@mr:vcap:v1=m:t2v+i2v;r:480p+720p+1080p;d:4-15;ri:14;rv:0;ra:0',
      }),
    ]

    for (const model of cases) {
      const profile = resolveVideoModelProfile(model)
      expect(profile.protocol).toBe('relay-video')
      const params = createDefaultVideoParams(profile)
      const payload = buildVideoRequestPayload({
        model: model.model_name,
        prompt: 'A quiet harbor at sunrise',
        profile,
        params,
        media: [],
      })
      expect(typeof payload.duration).toBe('number')
      expect(Number.isInteger(payload.duration)).toBe(true)
      expect('seconds' in payload).toBe(false)
      expect('metadata' in payload).toBe(false)
      expect('request' in payload).toBe(false)
      expect(payload.resolution).toBe(String(payload.resolution).toLowerCase())
    }

    const noVideoProfile = resolveVideoModelProfile(
      makeModel('doubao-seedance-2-5-call-novideo', {
        tags: '@mr:catalog:v1=video,@mr:vcap:v1=m:t2v+i2v;r:720p;d:4-30;ri:10;rv:0;ra:5',
      })
    )
    expect(noVideoProfile.mediaCaps.refVideos).toBe(0)
  })

  it('supports video tool models with 3600s bounds, engine/mode/fps reconciliation, and JSON sync', () => {
    const upscale = resolveVideoModelProfile(
      makeModel('video-upscale', {
        tags: '@mr:catalog:v1=other,@mr:vcap:v1=m:ref2v;r:720p+1080p+2k+4k;d:5-3600;ri:0;rv:1;ra:0',
      })
    )
    expect(upscale.protocol).toBe('video-tool')
    expect(upscale.displayName).toBe('视频超分')
    expect(upscale.maxDuration).toBe(3600)
    expect(upscale.hideDurationControl).toBe(true)

    const pazParams = reconcileVideoParams(
      {
        ...createDefaultVideoParams(upscale),
        upscaleMode: 'paz',
        resolution: '720p',
        upscaleFps: 60,
      },
      upscale
    )
    expect(pazParams.resolution).toBe('2k')
    expect(pazParams.upscaleFps).toBe(0)

    const upscalePayload = buildVideoRequestPayload({
      model: 'video-upscale',
      prompt: '',
      profile: upscale,
      params: pazParams,
      media: [
        {
          id: 'vid-1',
          role: 'reference_video',
          url: 'https://cdn.example.com/src.mp4',
        },
      ],
    })
    expect(upscalePayload).toEqual({
      model: 'video-upscale',
      video_url: 'https://cdn.example.com/src.mp4',
      resolution: '2k',
      mode: 'paz',
      fps: 0,
    })

    const editProfile = resolveVideoModelProfile('video-edit')
    expect(editProfile.displayName).toBe('视频编辑')
    const editParams = reconcileVideoParams(
      {
        ...createDefaultVideoParams(editProfile),
        toolEngine: 'seedance-2.5-flash',
        resolution: '4k',
      },
      editProfile
    )
    expect(editParams.resolution).toBe('720p')
    const editPayload = buildVideoRequestPayload({
      model: 'video-edit',
      prompt: 'Shift lighting to golden hour',
      profile: editProfile,
      params: editParams,
      media: [
        {
          id: 'vid-1',
          role: 'reference_video',
          url: 'https://cdn.example.com/src.mp4',
        },
      ],
    })
    expect(editPayload).toEqual({
      model: 'video-edit',
      prompt: 'Shift lighting to golden hour',
      video_url: 'https://cdn.example.com/src.mp4',
      resolution: '720p',
      engine: 'seedance-2.5-flash',
    })
    const syncedEdit = syncVideoParamsFromJson(
      {
        model: 'video-edit',
        video_url: 'https://cdn.example.com/src.mp4',
        resolution: '1080p',
        engine: 'happywan-prime',
      },
      editProfile,
      createDefaultVideoParams(editProfile)
    )
    expect(syncedEdit.toolEngine).toBe('happywan-prime')
    expect(syncedEdit.resolution).toBe('1080p')
    expect(
      extractVideoMediaFromPayload(editPayload, editProfile)[0]?.role
    ).toBe('reference_video')
    expect(
      validateVideoParams({
        profile: editProfile,
        params: editParams,
        prompt: 'Edit scene',
        media: [],
      }).valid
    ).toBe(false)

    const motionProfile = resolveVideoModelProfile('MiniMax-H3-motion')
    expect(motionProfile.protocol).toBe('video-tool')
    expect(
      validateVideoParams({
        profile: motionProfile,
        params: createDefaultVideoParams(motionProfile),
        prompt: '',
        media: [
          {
            id: 'vid-1',
            role: 'reference_video',
            url: 'https://cdn.example.com/drive.mp4',
          },
        ],
      }).valid
    ).toBe(false)
  })

  it('resolves renamed Chinese-suffix relay video models accurately', () => {
    const s26 = resolveVideoModelProfile('seedance-2-6')
    expect(s26.protocol).toBe('relay-video')
    expect(s26.resolutions).toEqual(['720p', '1080p', '4k'])
    expect(s26.mediaCaps.refVideos).toBe(10)

    const s25Limited = resolveVideoModelProfile('seedance-2-5-按条-受限')
    expect(s25Limited.protocol).toBe('relay-video')
    expect(s25Limited.resolutions).toEqual(['720p', '1080p'])
    expect(s25Limited.mediaCaps.refVideos).toBe(0)
    expect(s25Limited.mediaCaps.firstFrame).toBe(1)

    for (const prefix of ['seedance-2-5', 'seedance-2-5-face']) {
      const perSecond = resolveVideoModelProfile(`${prefix}-视参免费-受限`)
      expect(perSecond.minDuration).toBe(5)
      expect(perSecond.mediaCaps.firstFrame).toBe(1)
      expect(perSecond.mediaCaps.refVideos).toBe(10)

      const perVideo = resolveVideoModelProfile(`${prefix}-按条-视参免费-受限`)
      expect(perVideo.minDuration).toBe(4)
      expect(perVideo.resolutions).toEqual(['720p', '1080p'])
      expect(perVideo.mediaCaps.firstFrame).toBe(0)
      expect(perVideo.mediaCaps.lastFrame).toBe(0)
      expect(perVideo.mediaCaps.refVideos).toBe(10)
    }

    expect(
      resolveVideoModelProfile('seedance-2-0-按条-视参免费').mediaCaps.refVideos
    ).toBe(3)
    expect(
      resolveVideoModelProfile('seedance-2-0-fast-按条-受限').mediaCaps
        .refVideos
    ).toBe(0)

    const pixverse = resolveVideoModelProfile('pixverse-v7-受限')
    expect(pixverse.protocol).toBe('relay-video')
    expect(pixverse.mediaCaps.lastFrame).toBe(0)
    expect(pixverse.mediaCaps.refVideos).toBe(5)

    const magiFree = resolveVideoModelProfile('magi-2-视参免费-受限')
    expect(magiFree.protocol).toBe('relay-video')
    expect(magiFree.mediaCaps.firstFrame).toBe(0)
    expect(magiFree.mediaCaps.lastFrame).toBe(0)
    expect(magiFree.mediaCaps.refVideos).toBe(5)
    expect(magiFree.mediaCaps.refAudios).toBe(5)

    const magiCall = resolveVideoModelProfile('magi-2-按条-受限')
    expect(magiCall.protocol).toBe('relay-video')
    expect(magiCall.mediaCaps.firstFrame).toBe(1)
    expect(magiCall.mediaCaps.lastFrame).toBe(0)
    expect(magiCall.mediaCaps.refVideos).toBe(0)
    expect(magiCall.mediaCaps.refAudios).toBe(0)

    const h3Call = resolveVideoModelProfile('MiniMax-H3-按条-视参免费')
    expect(h3Call.protocol).toBe('relay-video')
    expect(h3Call.resolutions).toEqual(['768p'])
    expect(h3Call.minDuration).toBe(2)
    expect(h3Call.maxDuration).toBe(30)
    expect(h3Call.mediaCaps.refVideos).toBe(3)

    const h3Lite = resolveVideoModelProfile('MiniMax-H3-lite-受限')
    expect(h3Lite.protocol).toBe('relay-video')
    expect(h3Lite.resolutions).toEqual(['480p', '768p'])
    expect(h3Lite.mediaCaps.refVideos).toBe(0)
    expect(h3Lite.mediaCaps.refAudios).toBe(0)

    const omni = resolveVideoModelProfile('gemini-omni-1.2-flash-受限')
    expect(omni.protocol).toBe('relay-video')
    expect(omni.mediaCaps.lastFrame).toBe(0)
    expect(omni.mediaCaps.refAudios).toBe(0)
  })
})
