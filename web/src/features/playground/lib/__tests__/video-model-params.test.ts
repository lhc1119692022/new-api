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
  orbisVideoParameterError,
  parseVideoTaskStatusResponse,
  reconcileVideoParams,
  resolveVideoDownloadTarget,
  resolveVideoEndpointPath,
  resolveVideoModelProfile,
  syncVideoParamsFromJson,
  validateVideoParams,
  type VideoMediaItem,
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

describe('Kling multi-image reference routes', () => {
  it.each([
    ['kling-4.5-多图', '1080p'],
    ['kling-4.5-样片-多图', '480p'],
  ] as const)(
    'keeps reference order and enforces the %s contract',
    (model, resolution) => {
      const profile = resolveVideoModelProfile(
        makeModel(model, {
          tags: `@mr:catalog:v1=video,@mr:vcap:v1=m:ref2v;r:${resolution};d:4-45;ri:9;rv:0;ra:0;sd:0`,
        })
      )
      const params = createDefaultVideoParams(profile)
      expect(profile.modes).toEqual(['ref2v'])
      expect(params.videoTask).toBe('ref2v')
      expect(profile.resolutions).toEqual([resolution])
      const urls = Array.from(
        { length: 9 },
        (_, i) => `https://cdn.example.com/${i}.jpg`
      )
      const request = {
        model,
        prompt: '@Image1 @Image9',
        duration: 45,
        resolution,
        reference_images: urls,
      }
      const media = extractVideoMediaFromPayload(request, profile)
      const payload = buildVideoRequestPayload({
        model,
        profile,
        params: { ...params, duration: 45 },
        prompt: request.prompt,
        media,
      })
      expect(payload).toEqual({
        ...request,
        aspect_ratio: '16:9',
        generate_audio: true,
      })
      expect(orbisVideoParameterError(payload, profile)).toBeUndefined()
      const muted = { ...payload, generate_audio: false }
      expect(orbisVideoParameterError(muted, profile)).toBeUndefined()
      expect(
        buildVideoRequestPayload({
          model,
          profile,
          params: syncVideoParamsFromJson(muted, profile, params),
          prompt: request.prompt,
          media,
        })
      ).toEqual(muted)
      expect(
        orbisVideoParameterError(
          { ...request, duration: 4, reference_images: urls.slice(0, 1) },
          profile
        )
      ).toBeUndefined()
      for (const change of [
        { reference_images: [] },
        { reference_images: [...urls, urls[0]] },
        { first_frame_url: urls[0] },
        { reference_videos: ['https://cdn.example.com/a.mp4'] },
        { reference_audios: ['https://cdn.example.com/a.mp3'] },
        { duration: 3 },
        { duration: 46 },
        { prompt: 'a'.repeat(22001) },
      ]) {
        expect(
          orbisVideoParameterError({ ...request, ...change }, profile)
        ).toBeTruthy()
      }
    }
  )
})

describe('Orbis route-specific video contracts', () => {
  it.each([
    ['wan-3.0-特惠', 3, 15, ['480p', '720p', '1080p'], [0, 0, 10, 5, 5]],
    ['magi-2', 4, 30, ['1080p'], [0, 0, 10, 5, 5]],
    ['kling-4.5', 3, 45, ['480p', '1080p'], [1, 1, 0, 0, 0]],
    ['happywan-特惠', 10, 45, ['480p', '720p', '1080p'], [1, 1, 50, 10, 10]],
    [
      'happywan-prime-特惠',
      10,
      45,
      ['480p', '720p', '1080p'],
      [1, 1, 50, 10, 10],
    ],
  ] as const)(
    'uses the published flat contract and limits for %s',
    (model, min, max, resolutions, caps) => {
      const profile = resolveVideoModelProfile(makeModel(model))
      expect(profile.protocol).toBe('relay-video')
      expect(resolveVideoEndpointPath(model)).toBe('/v1/videos')
      expect(profile.resolutions).toEqual(resolutions)
      expect(profile.mediaCaps).toEqual({
        firstFrame: caps[0],
        lastFrame: caps[1],
        refImages: caps[2],
        refVideos: caps[3],
        refAudios: caps[4],
      })
      expect(profile.ratios).toEqual([
        '16:9',
        '9:16',
        '1:1',
        '4:3',
        '3:4',
        '21:9',
        ...(model.includes('wan') ? ['adaptive'] : []),
      ])
      const params = createDefaultVideoParams(profile, { duration: min })
      const payload = buildVideoRequestPayload({
        model,
        profile,
        params,
        prompt: 'sea',
        media: [],
      })
      expect(payload).toEqual({
        model,
        prompt: 'sea',
        duration: min,
        resolution: profile.defaultResolution,
        aspect_ratio: '16:9',
        generate_audio: true,
      })
      expect(
        orbisVideoParameterError({ ...payload, duration: max }, profile)
      ).toBeUndefined()
      for (const duration of [min - 1, min + 0.1, max + 1, -1, String(min)]) {
        expect(
          orbisVideoParameterError({ ...payload, duration }, profile)
        ).toContain('duration')
      }
      const first_frame_url = 'https://cdn.example.com/start.jpg'
      const last_frame_url = 'https://cdn.example.com/end.jpg'
      expect(
        orbisVideoParameterError({ ...payload, last_frame_url }, profile)
      ).toBeTruthy()
      expect(
        !orbisVideoParameterError(
          { ...payload, first_frame_url, last_frame_url },
          profile
        )
      ).toBe(Boolean(caps[0]))
      for (const [key, count] of [
        ['reference_images', caps[2]],
        ['reference_audios', caps[3]],
        ['reference_videos', caps[4]],
      ] as const) {
        const media = Array.from({ length: count }, () => first_frame_url)
        if (count) {
          expect(
            orbisVideoParameterError({ ...payload, [key]: media }, profile)
          ).toBeUndefined()
        }
        expect(
          orbisVideoParameterError(
            { ...payload, [key]: [...media, last_frame_url] },
            profile
          )
        ).toBeTruthy()
        for (const url of [
          'http://example.com/ref',
          'data:image/png;base64,YQ==',
          'https://127.0.0.1/x',
          'https://[::1]/x',
        ]) {
          expect(
            orbisVideoParameterError({ ...payload, [key]: [url] }, profile)
          ).toBeTruthy()
        }
      }
    }
  )

  it('checks Wan audio and video totals independently, forwarding only reference URLs and explicit false', () => {
    const model = 'wan-3.0-特惠'
    const profile = resolveVideoModelProfile(model)
    const params = createDefaultVideoParams(profile, {
      videoTask: 'ref2v',
      nativeAudio: false,
      aspectRatio: 'adaptive',
    })
    const media: VideoMediaItem[] = [
      {
        id: 'a',
        role: 'reference_audio',
        url: 'https://example.com/a.mp3',
        durationSeconds: 15,
      },
      {
        id: 'v',
        role: 'reference_video',
        url: 'https://example.com/v.mp4',
        durationSeconds: 15,
      },
    ]
    const input = { model, profile, params, media, prompt: 'sea' }
    expect(validateVideoParams(input).valid).toBe(true)
    expect(buildVideoRequestPayload(input)).toEqual({
      model,
      prompt: 'sea',
      duration: 5,
      resolution: '720p',
      aspect_ratio: 'adaptive',
      generate_audio: false,
      reference_audios: [media[0].url],
      reference_videos: [media[1].url],
    })
    for (const extra of media) {
      expect(
        validateVideoParams({
          ...input,
          media: [...media, { ...extra, durationSeconds: 0.1 }],
        }).valid
      ).toBe(false)
    }
  })

  it('does not let a stale preset or JSON disable HappyWan audio', () => {
    const model = 'happywan-prime-特惠'
    const profile = resolveVideoModelProfile(model)
    expect(
      createDefaultVideoParams(profile, { nativeAudio: false }).nativeAudio
    ).toBe(true)
    expect(
      orbisVideoParameterError(
        { model, prompt: 'lake', generate_audio: false },
        profile
      )
    ).toBe('generate_audio')
    expect(resolveVideoModelProfile('happywan').minDuration).toBe(2)
    expect(resolveVideoModelProfile('kling-4.5-受限').resolutions).toEqual([
      '1080p',
    ])
  })
})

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

  it.each([
    ['pixel-size', 'sora'],
    ['quality-mode', 'kling'],
    ['action-images', 'vidu'],
    ['structured-media', 'doubao'],
    ['image-objects', 'xai'],
    ['subject-reference', 'hailuo-v1'],
    ['image-sequence', 'jimeng'],
    ['multishot', 'wan3'],
    ['inline-frame', 'veo'],
    ['inline-frame-audio', 'veo'],
  ])(
    'retains the %s request profile after anonymizing a model alias',
    (hint, protocol) => {
      const profile = resolveVideoModelProfile(
        makeModel('studio-alias', {
          billing_plugin_variants: [
            {
              plugin_key: 'variant-1',
              plugin_name: '',
              video_profile: hint,
              billing_expr: '',
              billing_usage_schema: {},
            },
          ],
        })
      )
      expect(profile.protocol).toBe(protocol)
      if (hint === 'inline-frame-audio') {
        expect(profile.supportsAudio).toBe(true)
      }
    }
  )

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

    expect(
      validateVideoParams({ profile, params: refParams, media, prompt: 'Pan' })
        .valid
    ).toBe(false)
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

describe('relay video protocol limits', () => {
  const first: VideoMediaItem = {
    id: 'first',
    role: 'first_frame',
    url: 'https://cdn.example.com/first.png',
  }
  const last: VideoMediaItem = {
    id: 'last',
    role: 'last_frame',
    url: 'https://cdn.example.com/last.png',
  }
  const image: VideoMediaItem = {
    id: 'image',
    role: 'reference_image',
    url: 'https://cdn.example.com/ref.png',
  }
  const video: VideoMediaItem = {
    id: 'video',
    role: 'reference_video',
    url: 'https://cdn.example.com/ref.mp4',
  }
  const audio: VideoMediaItem = {
    id: 'audio',
    role: 'reference_audio',
    url: 'https://cdn.example.com/ref.mp3',
  }

  it.each([
    [
      'seedance-2-6-flash-特惠',
      4,
      30,
      ['480p', '720p', '1080p'],
      true,
      10,
      5,
      5,
    ],
    ['seedance-2-6-720p-按条-特惠', 4, 30, ['720p'], false, 30, 0, 10],
    ['seedance-2-6-轻享', 4, 30, ['720p', '1080p', '4k'], false, 30, 0, 10],
    ['seedance-2-6-畅享', 4, 30, ['720p', '1080p', '4k'], false, 30, 10, 10],
    ['seedance-2-0-mini-特惠', 4, 15, ['480p', '720p'], false, 9, 3, 3],
    ['seedance-2-5-flash-特惠', 4, 30, ['480p', '720p'], false, 10, 5, 5],
    ['kling-4.5-1080p-按条', 10, 45, ['1080p'], true, 0, 0, 0],
  ] as const)(
    'uses the exact flat request contract for %s before matching its family',
    (model, min, max, resolutions, frames, images, videos, audios) => {
      const profile = resolveVideoModelProfile(makeModel(model))
      const flash = model === 'seedance-2-6-flash-特惠'
      expect(profile.protocol).toBe('relay-video')
      expect(resolveVideoEndpointPath(model)).toBe('/v1/videos')
      expect(profile.resolutions).toEqual(resolutions)
      expect(profile.ratios).toEqual([
        '16:9',
        '9:16',
        '1:1',
        ...(model === 'seedance-2-6-720p-按条-特惠'
          ? []
          : ['4:3', '3:4', '21:9']),
      ])
      expect(profile.modes.includes('i2v')).toBe(frames)
      expect(profile.modes.includes('ref2v')).toBe(images > 0)
      expect(profile.supportsAudio).toBe(flash)
      expect(profile.supportsSeed).toBe(false)
      expect(profile.supportsSmartDuration).toBe(false)
      expect(profile.mediaCaps).toEqual({
        firstFrame: Number(frames),
        lastFrame: Number(frames),
        refImages: images,
        refVideos: videos,
        refAudios: audios,
      })
      const params = createDefaultVideoParams(profile, { videoTask: 't2v' })
      const payload = buildVideoRequestPayload({
        model,
        profile,
        params: {
          ...params,
          seed: '0',
          watermark: true,
          returnLastFrame: true,
          omniReferenceTaskType: 'auto',
        },
        media: [],
        prompt: '  Pan  ',
      })
      expect(payload).toEqual({
        model,
        prompt: 'Pan',
        resolution: min === 10 ? '1080p' : '720p',
        duration: min === 10 ? 10 : 5,
        aspect_ratio: '16:9',
        ...(flash && { generate_audio: true }),
      })
      for (const duration of [min, max]) {
        expect(
          orbisVideoParameterError({ ...payload, duration }, profile)
        ).toBeUndefined()
      }
      for (const duration of [min - 1, min + 0.1, max + 1, -1]) {
        expect(
          orbisVideoParameterError({ ...payload, duration }, profile)
        ).toContain('duration')
      }
      for (const invalid of [
        { prompt: ' ' },
        { seed: 0 },
        { version: 'v1' },
        { media_inputs: [] },
      ]) {
        expect(
          orbisVideoParameterError({ ...payload, ...invalid }, profile)
        ).toBeTruthy()
      }
      expect(
        !orbisVideoParameterError(
          { ...payload, generate_audio: false },
          profile
        )
      ).toBe(flash)
      const framed = {
        ...payload,
        first_frame_url: first.url,
        last_frame_url: last.url,
      }
      expect(!orbisVideoParameterError(framed, profile)).toBe(frames)
      expect(
        orbisVideoParameterError(
          { ...payload, last_frame_url: last.url },
          profile
        )
      ).toBeTruthy()
      expect(
        orbisVideoParameterError(
          { ...framed, reference_images: [image.url] },
          profile
        )
      ).toBeTruthy()
      for (const [field, item, count] of [
        ['reference_images', image, images],
        ['reference_videos', video, videos],
        ['reference_audios', audio, audios],
      ] as const) {
        const urls = Array.from({ length: count }, () => item.url)
        if (count) {
          expect(
            orbisVideoParameterError({ ...payload, [field]: urls }, profile)
          ).toBeUndefined()
        }
        expect(
          orbisVideoParameterError(
            { ...payload, [field]: [...urls, item.url] },
            profile
          )
        ).toBeTruthy()
      }
      const media = frames ? [first] : [image]
      const input = {
        profile,
        params: createDefaultVideoParams(profile, {
          videoTask: frames ? 'i2v' : 'ref2v',
        }),
        media,
        prompt: 'Pan',
      }
      expect(validateVideoParams(input).valid).toBe(true)
      expect(validateVideoParams({ ...input, prompt: '  ' }).valid).toBe(false)
      for (const url of [
        'http://example.com/image.jpg',
        'https://127.0.0.1/image.jpg',
      ]) {
        expect(
          validateVideoParams({ ...input, media: [{ ...media[0], url }] }).valid
        ).toBe(false)
      }
    }
  )

  it('keeps Flash audio-only references and explicit false, enforcing only the declared per-file and video duration bounds', () => {
    const model = 'seedance-2-6-flash-特惠'
    const profile = resolveVideoModelProfile(model)
    const params = createDefaultVideoParams(profile, {
      videoTask: 'ref2v',
      nativeAudio: false,
    })
    const input = { model, profile, params, prompt: 'Pan', media: [audio] }
    expect(validateVideoParams(input).valid).toBe(true)
    expect(buildVideoRequestPayload(input)).toMatchObject({
      generate_audio: false,
      reference_audios: [audio.url],
    })
    const clip = { ...video, durationSeconds: 30, sizeBytes: 200 * 1024 * 1024 }
    const still = { ...image, sizeBytes: 30 * 1024 * 1024 }
    const media = [still, clip, audio]
    expect(validateVideoParams({ ...input, media }).valid).toBe(true)
    expect(
      buildVideoRequestPayload({
        ...input,
        media,
        params: { ...params, referenceVideoDurations: [30] },
      })
    ).toEqual({
      model,
      prompt: 'Pan',
      duration: 5,
      resolution: '720p',
      aspect_ratio: '16:9',
      generate_audio: false,
      reference_images: [image.url],
      reference_videos: [video.url],
      reference_audios: [audio.url],
    })
    for (const extra of [
      { ...video, durationSeconds: 0.1 },
      { ...video, sizeBytes: clip.sizeBytes + 1 },
      { ...image, sizeBytes: still.sizeBytes + 1 },
    ]) {
      expect(
        validateVideoParams({ ...input, media: [...media, extra] }).valid
      ).toBe(false)
    }
  })

  it.each([
    ['seedance-2-6-flash-特惠', 15000],
    ['kling-4.5-1080p-按条', 20000],
  ] as const)(
    'checks the prompt length with both frames on %s',
    (model, limit) => {
      const profile = resolveVideoModelProfile(model)
      const params = createDefaultVideoParams(profile, { videoTask: 'i2v' })
      const input = {
        model,
        profile,
        params,
        media: [first, last],
        prompt: '🌊'.repeat(limit),
      }
      expect(validateVideoParams(input).valid).toBe(true)
      expect(buildVideoRequestPayload(input)).toMatchObject({
        first_frame_url: first.url,
        last_frame_url: last.url,
      })
      expect(
        validateVideoParams({ ...input, prompt: `${input.prompt}!` }).valid
      ).toBe(false)
    }
  )

  it.each(['seedance-2-6-轻享', 'seedance-2-6-畅享'])(
    'enforces the live text-only policy for %s',
    (model) => {
      const profile = resolveVideoModelProfile(
        makeModel(model, {
          tags: '@mr:catalog:v1=video,@mr:vcap:v1=m:t2v;r:720p+1080p+4k;d:4-30;ri:0;rv:0;ra:0;sd:0;au:0',
        })
      )
      expect(profile.modes).toEqual(['t2v'])
      const request = { model, prompt: 'Pan', duration: 5, resolution: '720p' }
      expect(orbisVideoParameterError(request, profile)).toBeUndefined()
      for (const extra of [
        { reference_images: ['https://cdn.example.com/boat.jpg'] },
        { reference_videos: ['https://cdn.example.com/boat.mp4'] },
        { reference_audios: ['https://cdn.example.com/boat.mp3'] },
        { generate_audio: false },
      ]) {
        expect(
          orbisVideoParameterError({ ...request, ...extra }, profile)
        ).toBeTruthy()
      }
    }
  )

  it('requires media in JSON when the public route is narrowed to references only', () => {
    const model = 'seedance-2-0-mini-特惠'
    const profile = resolveVideoModelProfile(
      makeModel(model, { tags: '@mr:vcap:v1=m:ref2v;ri:1;rv:0;ra:0' })
    )
    const record = { model, prompt: 'Pan' }
    expect(orbisVideoParameterError(record, profile)).toContain('ref2v')
    expect(
      orbisVideoParameterError(
        { ...record, reference_images: [image.url] },
        profile
      )
    ).toBeUndefined()
  })

  it('narrows only the selected promotional route without changing its siblings', () => {
    const profile = resolveVideoModelProfile(
      makeModel('seedance-2-6-flash-特惠', {
        tags: '@mr:vcap:v1=m:t2v+ref2v;r:480p+4k;a:9:16+adaptive;d:8-60;ri:2;rv:0;ra:8;au:0',
      })
    )
    expect(profile).toMatchObject({
      modes: ['ref2v', 't2v'],
      resolutions: ['480p'],
      ratios: ['9:16'],
      defaultDuration: 8,
      maxDuration: 30,
      supportsAudio: false,
      mediaCaps: { refImages: 2, refVideos: 0, refAudios: 5 },
    })
    expect(resolveVideoModelProfile('seedance-2-6-flash')).toMatchObject({
      resolutions: ['480p', '720p', '1080p'],
      defaultResolution: '720p',
      maxTotalMedia: 20,
      maxPromptLength: 15000,
    })
    expect(
      resolveVideoModelProfile('seedance-2-6-flash-按条-受限').resolutions
    ).toEqual(['720p'])
    expect(resolveVideoModelProfile('kling-4.5-受限').minDuration).toBe(4)
  })

  it.each([
    ['seedance-2-6', 30, 10, 10, 30],
    ['seedance-2-6-flash', 10, 5, 5, 30],
    ['seedance-2-6-按条-受限', 30, 0, 10, undefined],
    ['seedance-2-6-flash-按条-受限', 10, 0, 5, undefined],
    ['seedance-2-5', 30, 10, 10, 30],
    ['seedance-2-5-视参免费-受限', 30, 10, 10, 30],
    ['seedance-2-5-按条-视参免费-受限', 30, 10, 10, 30],
    ['seedance-2-5-按条-受限', 10, 0, 5, undefined],
    ['seedance-2-5-flash-720p-视参免费', 10, 5, 5, undefined],
    ['seedance-2-5-flash-视参免费', 30, 5, 10, 30],
    ['seedance-2-0', 9, 3, 3, 15],
    ['seedance-2-0-mini-按条-受限', 9, 0, 3, undefined],
    ['seedance-2-0-mini-视参免费', 9, 3, 3, 15],
    ['seedance-2-0-fast-视参免费', 9, 3, 3, 15],
    ['happywan', 50, 10, 10, 30],
    ['happywan-视参免费', 50, 10, 10, 45],
    ['happywan-prime', 50, 10, 10, 30],
    ['pixverse-v7-受限', 30, 5, 5, 30],
    ['wan-3.0-视参免费', 10, 5, 5, 30],
    ['wan-3.0-prime-视参免费', 10, 5, 5, 30],
    ['muse-video-2-视参免费-受限', 20, 5, 5, 30],
    ['gemini-omni-1.1-flash-受限', 14, 3, 0, 15],
    ['gemini-omni-1.2-flash-受限', 14, 3, 0, 15],
  ] as const)(
    'uses the media limits for %s without provider names',
    (name, refImages, refVideos, refAudios, seconds) => {
      const profile = resolveVideoModelProfile(name)
      expect(profile.protocol).toBe('relay-video')
      expect(profile.mediaCaps).toMatchObject({
        refImages,
        refVideos,
        refAudios,
      })
      expect(profile.maxRefVideoTotalSec).toBe(seconds)
    }
  )

  it.each([
    [
      'doubao-seedance-2-5-face-call-freevideo',
      'seedance-2-5-按条-视参免费-受限',
    ],
    ['doubao-seedance-2-5-call-novideo', 'seedance-2-5-按条-受限'],
    [
      'doubao-seedance-2-0-fast-face-call-novideo',
      'seedance-2-0-fast-按条-受限',
    ],
    ['doubao-seedance-2-0-face-call-freevideo', 'seedance-2-0-按条-受限'],
    ['doubao-seedance-2-6-720p', 'seedance-2-6-720p'],
    ['MiniMax-H3-lite-novideo', 'MiniMax-H3-量化版-受限'],
    ['magi-2-call-novideo', 'magi-2-按条-受限'],
    ['pixverse-v7', 'pixverse-v7-受限'],
    ['kling-4.5-draft-受限', 'kling-4.5-样片-受限'],
    ['MiniMax-H3-lite-受限', 'MiniMax-H3-量化版-受限'],
    ['seedance-2-0-按条-视参免费', 'seedance-2-0-按条-受限'],
    ['kivo-video-extend', 'video-extend'],
  ])('keeps the original limits of legacy model %s', (legacy, current) => {
    expect(resolveVideoModelProfile(legacy)).toEqual(
      resolveVideoModelProfile(current)
    )
  })

  it.each([
    'seedance-2-5-按条-视参免费-受限',
    'seedance-2-5-视参免费-受限',
    'seedance-2-0-fast-按条-受限',
    'seedance-2-0-按条-受限',
    'MiniMax-H3-量化版-受限',
    'MiniMax-H3-按条-视参免费',
    'magi-2-视参免费-受限',
    'muse-video-2-视参免费-受限',
  ])(
    'does not re-enable frames for %s when a tag overstates its modes',
    (name) => {
      const profile = resolveVideoModelProfile(
        makeModel(name, {
          tags: '@mr:vcap:v1=m:t2v+i2v+ref2v;ri:12;rv:50;ra:50',
        })
      )
      expect(profile.modes).toEqual(['ref2v', 't2v'])
      expect(profile.mediaCaps).toMatchObject({ firstFrame: 0, lastFrame: 0 })
      expect(
        validateVideoParams({
          profile,
          params: createDefaultVideoParams(profile),
          media: [first, image],
          prompt: 'Pan',
        }).valid
      ).toBe(false)
    }
  )

  it('distinguishes per-call limits and intersects both pricing and administrator constraints', () => {
    for (const id of [
      'seedance-2-5-按条-受限',
      'seedance-2-0-fast-按条-受限',
      'seedance-2-0-按条-受限',
    ]) {
      expect(resolveVideoModelProfile(id).resolutions).toEqual(['720p'])
    }
    const profile = resolveVideoModelProfile(
      makeModel('seedance-2-5-按条-受限', {
        tags: '@mr:vcap:v1=m:t2v+i2v;r:480p+720p+1080p;d:1-10;ri:7;rv:5;ra:9;au:0',
        billing_usage_schema: { resolution: { enum: ['4k'] } },
      })
    )
    expect(profile).toMatchObject({
      modes: ['t2v', 'i2v'],
      resolutions: ['720p'],
      minDuration: 4,
      maxDuration: 10,
      supportsAudio: false,
      mediaCaps: {
        firstFrame: 1,
        lastFrame: 1,
        refImages: 7,
        refVideos: 0,
        refAudios: 5,
      },
    })
    const limitedHappyWan = resolveVideoModelProfile(
      makeModel('happywan', {
        tags: '@mr:vcap:v1=m:t2v+ref2v;ri:20;rv:4;ra:3',
      })
    )
    expect(limitedHappyWan.modes).toEqual(['ref2v', 't2v'])
    expect(limitedHappyWan.mediaCaps).toMatchObject({
      refImages: 20,
      refVideos: 4,
      refAudios: 3,
    })
    expect(
      resolveVideoModelProfile('seedance-2-5-受限').mediaCaps.refVideos
    ).toBe(10)
    expect(
      resolveVideoModelProfile('seedance-2-5-按条-受限').mediaCaps.firstFrame
    ).toBe(1)
  })

  it('recognizes the shared H3 relay from an anonymous variant without changing native H3', () => {
    const nativeSchema = {
      input_images: { type: 'number' as const },
      input_video_seconds: { type: 'number' as const },
      resolution: { enum: ['768P', '2K'] },
    }
    const native = makeModel('MiniMax-H3', {
      billing_usage_schema: nativeSchema,
    })
    expect(resolveVideoModelProfile(native).protocol).toBe('hailuo-h3')
    const profile = resolveVideoModelProfile({
      ...native,
      billing_plugin_variants: [
        {
          plugin_name: '',
          plugin_key: 'variant-2',
          billing_expr: '',
          billing_usage_schema: {
            extra_reference_images: { type: 'number' },
            resolution: { enum: ['480p', '768p', '1080p', '2k', '4k'] },
          },
        },
      ],
    })
    expect(profile.protocol).toBe('relay-video')
    expect(profile.defaultResolution).toBe('768p')
    expect(profile.requiresMediaForHighRes).toEqual(['2k', '4k'])
    const params = createDefaultVideoParams(profile, { videoTask: 't2v' })
    expect(getEffectiveVideoResolutions(profile, params)).toEqual([
      '480p',
      '768p',
      '1080p',
    ])
    const high = { ...params, resolution: '4k' as const }
    expect(
      validateVideoParams({
        profile,
        params: high,
        media: [image],
        prompt: 'Pan',
      }).valid
    ).toBe(false)
    const withMedia = {
      ...high,
      videoTask: 'ref2v' as const,
      promptExtend: true,
    }
    expect(getEffectiveVideoResolutions(profile, withMedia, [audio])).toEqual(
      profile.resolutions
    )
    expect(
      validateVideoParams({
        profile,
        params: withMedia,
        media: [audio],
        prompt: 'Pan',
      }).valid
    ).toBe(true)
    expect(
      validateVideoParams({
        profile,
        params: withMedia,
        media: [audio],
        prompt: '',
      }).valid
    ).toBe(false)
    expect(
      buildVideoRequestPayload({
        model: 'MiniMax-H3',
        profile,
        params: withMedia,
        media: [audio],
        prompt: '',
      })
    ).toMatchObject({
      resolution: '4k',
      prompt_enhance: true,
      reference_audios: [audio.url],
    })
  })

  it('does not broaden Lite or Omni when incompatible labels advertise additional tiers, ratios or media', () => {
    const lite = resolveVideoModelProfile(
      makeModel('MiniMax-H3-量化版-受限', {
        tags: '@mr:vcap:v1=r:720p+1080p;d:1-60;ri:20;rv:2;ra:3',
      })
    )
    expect(lite).toMatchObject({
      resolutions: ['480p', '768p'],
      defaultResolution: '768p',
      minDuration: 4,
      maxDuration: 15,
      mediaCaps: { refImages: 9, refVideos: 0, refAudios: 0 },
    })
    const omni = resolveVideoModelProfile(
      makeModel('gemini-omni-1.2-flash-受限', {
        tags: '@mr:vcap:v1=a:16:9+1:1;ra:1',
      })
    )
    expect(omni.ratios).toEqual(['16:9'])
    expect(omni.mediaCaps.refAudios).toBe(0)
    expect(
      validateVideoParams({
        profile: omni,
        params: { ...createDefaultVideoParams(omni), aspectRatio: '1:1' },
        media: [image],
        prompt: '',
      }).valid
    ).toBe(false)
  })

  it('uses the route-specific reference-second caps and only offers smart duration on a supporting route', () => {
    expect(resolveVideoModelProfile('seedance-2-6-720p').refCapMode).toBe(
      'output_duration'
    )
    const shared = resolveVideoModelProfile(
      makeModel('wan-3.0', {
        billing_usage_schema: { input_video_seconds: { type: 'number' } },
      })
    )
    expect(shared.refCapMode).toBe('min_15_output')
    expect(shared.supportsSmartDuration).toBe(false)
    const prime = resolveVideoModelProfile(
      makeModel('wan-3.0-prime', {
        billing_usage_schema: { input_video_seconds: { type: 'number' } },
      })
    )
    expect(prime.maxRefVideoTotalSec).toBe(15)
    const params = createDefaultVideoParams(prime, {
      videoTask: 't2v',
      duration: -1,
    })
    expect(
      buildVideoRequestPayload({
        model: 'wan-3.0-prime',
        profile: prime,
        params,
        media: [],
        prompt: 'Pan',
      }).duration
    ).toBe(-1)
    expect(
      resolveVideoModelProfile('wan-3.0-prime-视参免费').supportsSmartDuration
    ).toBe(false)
  })

  it('allows a single first frame but no references or last frame for Grok Lite, even with outdated catalog limits', () => {
    const profile = resolveVideoModelProfile(
      makeModel('grok-imagine-video-1.5-lite-受限', {
        tags: '@mr:vcap:v1=m:t2v+i2v+ref2v;r:480p+720p+1080p;d:4-15;ri:14;rv:0;ra:0',
      })
    )
    expect(profile.modes).toEqual(['t2v', 'i2v'])
    expect(profile.mediaCaps).toEqual({
      firstFrame: 1,
      lastFrame: 0,
      refImages: 0,
      refVideos: 0,
      refAudios: 0,
    })
    const params = createDefaultVideoParams(profile, { videoTask: 'i2v' })
    expect(
      validateVideoParams({ profile, params, media: [first], prompt: 'Pan' })
        .valid
    ).toBe(true)
    expect(
      validateVideoParams({
        profile,
        params,
        media: [first, last],
        prompt: 'Pan',
      }).valid
    ).toBe(false)
    expect(
      extractVideoMediaFromPayload({ input_reference: first.url }, profile)
    ).toMatchObject([{ role: 'first_frame', url: first.url }])
    expect(profile.ratios).toContain('5:2')
  })

  it('rejects combining a Grok first frame with ordinary image references', () => {
    const profile = resolveVideoModelProfile('grok-imagine-video-1.5-受限')
    const params = createDefaultVideoParams(profile, { videoTask: 'i2v' })
    expect(profile.disallowFirstFrameWithRefs).toBe(true)
    expect(
      validateVideoParams({ profile, params, media: [first], prompt: '' }).valid
    ).toBe(true)
    expect(
      validateVideoParams({
        profile,
        params,
        media: [first, image],
        prompt: 'Pan',
      }).valid
    ).toBe(false)
  })

  it('limits Omni 1.1 to ten seconds without the 1.2 reasoning control', () => {
    const profile = resolveVideoModelProfile(
      makeModel('gemini-omni-1.1-flash-受限', {
        tags: '@mr:vcap:v1=r:360p+720p+1080p+4k;d:3-15;ri:14;rv:3;ra:0',
      })
    )
    expect(profile.maxDuration).toBe(10)
    expect(profile.supportsReasoningEffort).toBeFalsy()
    const next = resolveVideoModelProfile('gemini-omni-1.2-flash-受限')
    expect(next.maxDuration).toBe(15)
    expect(next.supportsReasoningEffort).toBe(true)
  })

  it('requires visual media alongside audio on PixVerse and official HappyWan', () => {
    for (const name of ['pixverse-v7-受限', 'happywan']) {
      const profile = resolveVideoModelProfile(name)
      const params = createDefaultVideoParams(profile)
      expect(
        validateVideoParams({ profile, params, media: [audio], prompt: 'Pan' })
          .valid
      ).toBe(false)
      expect(
        validateVideoParams({
          profile,
          params,
          media: [audio, image],
          prompt: 'Pan',
        }).valid
      ).toBe(true)
    }
  })

  it('checks combined asset limits before separate counts exceed their ceilings', () => {
    const profile = resolveVideoModelProfile(
      makeModel('MiniMax-H3', {
        billing_usage_schema: { extra_reference_images: { type: 'number' } },
      })
    )
    const params = createDefaultVideoParams(profile)
    const images = Array.from({ length: 9 }, (_, i) => ({
      ...image,
      id: `i${i}`,
      url: `${image.url}?${i}`,
    }))
    const clips = Array.from({ length: 3 }, (_, i) => ({
      ...video,
      id: `v${i}`,
      url: `${video.url}?${i}`,
    }))
    const media = [...images, ...clips]
    expect(
      validateVideoParams({ profile, params, media, prompt: 'Pan' }).valid
    ).toBe(true)
    expect(
      validateVideoParams({
        profile,
        params,
        media: [...media, audio],
        prompt: 'Pan',
      }).valid
    ).toBe(false)
  })

  it('narrows Seedance Flash media counts only when the request uses reference video', () => {
    const profile = resolveVideoModelProfile('seedance-2-5-flash-视参免费')
    const params = createDefaultVideoParams(profile)
    const images = Array.from({ length: 11 }, (_, i) => ({
      ...image,
      id: `i${i}`,
      url: `${image.url}?${i}`,
    }))
    const audios = Array.from({ length: 6 }, (_, i) => ({
      ...audio,
      id: `a${i}`,
      url: `${audio.url}?${i}`,
    }))
    const input = { profile, params, prompt: 'Pan' }
    expect(
      validateVideoParams({ ...input, media: [...images, ...audios] }).valid
    ).toBe(true)
    expect(
      validateVideoParams({ ...input, media: [...images, video] }).valid
    ).toBe(false)
    expect(
      validateVideoParams({ ...input, media: [...audios, video] }).valid
    ).toBe(false)
    expect(
      validateVideoParams({
        ...input,
        media: [...images.slice(0, 10), ...audios.slice(0, 5), video],
      }).valid
    ).toBe(true)
  })

  it('enforces discrete H3 per-call lengths, shot separator and the short-template image limit', () => {
    const profile = resolveVideoModelProfile('MiniMax-H3-按条-视参免费')
    const params = createDefaultVideoParams(profile)
    const images = Array.from({ length: 8 }, (_, i) => ({
      ...image,
      id: `i${i}`,
      url: `${image.url}?${i}`,
    }))
    const validate = (
      duration: number,
      prompt: string,
      media: VideoMediaItem[]
    ) =>
      validateVideoParams({
        profile,
        params: { ...params, duration },
        media,
        prompt,
      }).valid
    expect(validate(15, 'Pan', images)).toBe(false)
    expect(validate(15, 'Pan', images.slice(0, 7))).toBe(true)
    expect(validate(16, 'Pan', [image])).toBe(false)
    expect(validate(20, 'Pan', images)).toBe(false)
    expect(validate(30, 'Pan\n-------\nZoom', images)).toBe(true)
    expect(validate(25, 'Pan\n-------\nZoom', images)).toBe(false)
  })

  it.each(['kling-4.5-受限', 'kling-4.5-样片-受限'])(
    'counts frames and reference images together on %s',
    (name) => {
      const profile = resolveVideoModelProfile(name)
      const params = createDefaultVideoParams(profile, { videoTask: 'i2v' })
      expect(profile.maxTotalImages).toBe(2)
      expect(
        validateVideoParams({
          profile,
          params,
          media: [first, last],
          prompt: 'Pan',
        }).valid
      ).toBe(true)
      expect(
        validateVideoParams({
          profile,
          params,
          media: [first, last, image],
          prompt: 'Pan',
        }).valid
      ).toBe(false)
    }
  )

  it('keeps the existing narrow catalog modes when valid, but maps obsolete frame slots to declared reference images on no-frame routes', () => {
    const lite = resolveVideoModelProfile(
      makeModel('MiniMax-H3-量化版-受限', {
        tags: '@mr:vcap:v1=m:t2v+i2v;r:480p+768p;d:4-15;ri:9;rv:0;ra:0',
      })
    )
    expect(lite.modes).toEqual(['ref2v', 't2v'])
    const narrow = resolveVideoModelProfile(
      makeModel('MiniMax-H3-量化版-受限', {
        tags: '@mr:vcap:v1=m:t2v;r:480p;ri:1',
      })
    )
    expect(narrow.modes).toEqual(['t2v'])
    expect(narrow.resolutions).toEqual(['480p'])
  })

  it('preserves H3 template selection and rejects reference video in dialogue mode', () => {
    const model = 'MiniMax-H3-按条-视参免费'
    const profile = resolveVideoModelProfile(model)
    const params = syncVideoParamsFromJson(
      {
        options: { mode: 'dialogue' },
        duration: 12,
        reference_images: [image.url],
      },
      profile,
      createDefaultVideoParams(profile)
    )
    const input = { model, profile, params, media: [image], prompt: 'Talk' }
    const payload = buildVideoRequestPayload(input)
    expect(payload).toMatchObject({ mode: 'dialogue', duration: 12 })
    expect(payload).not.toHaveProperty('resolution')
    expect(payload).not.toHaveProperty('generate_audio')
    expect(validateVideoParams(input).valid).toBe(true)
    expect(validateVideoParams({ ...input, media: [image, video] }).valid).toBe(
      false
    )
  })

  it('keeps reference duration hints aligned with media and blocks excess duration for capped inputs', () => {
    const profile = resolveVideoModelProfile('seedance-2-6')
    const params = createDefaultVideoParams(profile)
    for (const referenceVideoDurations of [[31], [1, 2]]) {
      expect(
        validateVideoParams({
          profile,
          params: { ...params, referenceVideoDurations },
          media: [video],
          prompt: 'Pan',
        }).valid
      ).toBe(false)
    }
  })

  it('rejects excess or unsupported media before form slot truncation and validates integer duration and resolution', () => {
    const profile = resolveVideoModelProfile(
      makeModel('pixverse-v7-受限', {
        tags: '@mr:vcap:v1=ri:1;rv:1;ra:0',
      })
    )
    const params = createDefaultVideoParams(profile)
    const input = { profile, params, media: [image, video], prompt: 'Pan' }
    expect(validateVideoParams(input).valid).toBe(true)
    for (const extra of [last, image, video, audio]) {
      expect(
        validateVideoParams({
          ...input,
          media: [
            ...input.media,
            { ...extra, id: 'extra', url: `${extra.url}?extra` },
          ],
        }).valid
      ).toBe(false)
    }
    for (const duration of [3, 4.5, 61, Number.NaN]) {
      expect(
        validateVideoParams({ ...input, params: { ...params, duration } }).valid
      ).toBe(false)
    }
    expect(
      validateVideoParams({ ...input, params: { ...params, resolution: '4k' } })
        .valid
    ).toBe(false)
  })

  it('keeps reference duration hints and only forwards extra fields declared by the model', () => {
    const model = 'seedance-2-6'
    const profile = resolveVideoModelProfile(model)
    const record = {
      model,
      return_last_frame: false,
      omni_reference_task_type: 'edit',
      watermark: true,
      reference_video_durations: [3.5],
      reference_videos: [video.url],
      seed: -1,
    }
    const params = syncVideoParamsFromJson(
      record,
      profile,
      createDefaultVideoParams(profile)
    )
    const input = { model, profile, params, media: [video], prompt: '' }
    expect(buildVideoRequestPayload(input)).toMatchObject(record)
    expect(validateVideoParams(input).valid).toBe(true)
    expect(
      validateVideoParams({
        ...input,
        params: { ...params, referenceVideoDurations: undefined },
        media: [image],
        prompt: 'Pan',
      }).valid
    ).toBe(false)
    for (const seconds of [0, -1, 3601, Number.NaN]) {
      expect(
        validateVideoParams({
          ...input,
          params: { ...params, referenceVideoDurations: [seconds] },
        }).valid
      ).toBe(false)
    }
    const omni = resolveVideoModelProfile('gemini-omni-1.2-flash-受限')
    const omniParams = syncVideoParamsFromJson(
      { ...record, reasoning_effort: 'high' },
      omni,
      createDefaultVideoParams(omni)
    )
    const payload = buildVideoRequestPayload({
      ...input,
      profile: omni,
      model: 'gemini-omni-1.2-flash-受限',
      params: omniParams,
    })
    expect(payload.reasoning_effort).toBe('high')
    expect(payload).not.toHaveProperty('return_last_frame')
    expect(payload).not.toHaveProperty('omni_reference_task_type')
  })

  it('checks metered reference tiers of the model actually sent in JSON', () => {
    const ordinary = resolveVideoModelProfile('seedance-2-6')
    const flash = resolveVideoModelProfile('seedance-2-6-flash')
    const request = {
      model: 'seedance-2-6-flash',
      resolution: '480p',
      video_url: 'http://cdn.example.com/source.mp4',
    }
    expect(orbisVideoParameterError(request, ordinary)).toContain('HTTPS')
    expect(
      orbisVideoParameterError({ ...request, resolution: '1080p' }, ordinary)
    ).toBeUndefined()
    expect(
      orbisVideoParameterError({ ...request, model: 'seedance-2-6' }, flash)
    ).toBeUndefined()
    expect(
      orbisVideoParameterError(
        { ...request, video_url: 'https://cdn.example.com/source.mp4' },
        ordinary
      )
    ).toBeUndefined()
  })

  it.each([
    ['seedance-2-6-flash', '480p'],
    ['seedance-2-6-flash', '720p'],
    ['seedance-2-6', '720p'],
  ] as const)(
    'checks metered %s %s video URLs in both editors',
    (model, resolution) => {
      const profile = resolveVideoModelProfile(model)
      const params = { ...createDefaultVideoParams(profile), resolution }
      const check = (url: string) =>
        validateVideoParams({
          profile,
          params,
          media: [{ ...video, url }],
          prompt: 'Pan',
        }).valid
      for (const url of [
        'http://cdn.example.com/source.mp4',
        'https://cdn.example.com:8443/source.mp4',
        'https://cdn.example.com/source.mp4#start',
        'https://127.0.0.1/source.mp4',
        'data:video/mp4;base64,AA==',
      ]) {
        expect(check(url)).toBe(false)
        expect(
          orbisVideoParameterError(
            {
              model,
              resolution: resolution.toUpperCase(),
              reference_videos: [url],
            },
            profile
          )
        ).toContain('HTTPS')
        expect(
          orbisVideoParameterError({ model, video_url: url }, profile)
        ).toContain('HTTPS')
      }
      const valid = 'https://cdn.example.com:443/source.mp4?start=1'
      expect(check(valid)).toBe(true)
      expect(
        orbisVideoParameterError(
          { model, resolution, reference_videos: [valid] },
          profile
        )
      ).toBeUndefined()
    }
  )

  it.each([
    ['seedance-2-6-flash', '1080p'],
    ['seedance-2-6', '1080p'],
    ['seedance-2-6-720p', '720p'],
  ] as const)(
    'does not impose the duration probe on %s %s',
    (model, resolution) => {
      const profile = resolveVideoModelProfile(model)
      const url = 'http://cdn.example.com/source.mp4'
      expect(
        validateVideoParams({
          profile,
          params: { ...createDefaultVideoParams(profile), resolution },
          media: [{ ...video, url }],
          prompt: 'Pan',
        }).valid
      ).toBe(true)
      expect(
        orbisVideoParameterError({ model, resolution, video_url: url }, profile)
      ).toBeUndefined()
    }
  )

  it('requires public video and audio URLs only on the routes that require them', () => {
    const inline = { ...audio, url: 'data:audio/mpeg;base64,AA==' }
    for (const [model, valid] of [
      ['seedance-2-6-720p', false],
      ['seedance-2-6', true],
    ] as const) {
      const profile = resolveVideoModelProfile(model)
      expect(
        validateVideoParams({
          profile,
          params: createDefaultVideoParams(profile),
          media: [inline],
          prompt: '',
        }).valid
      ).toBe(valid)
    }
  })

  it('restores flat image aliases as references, not key frames, and keeps audio, seed zero and relative role order', () => {
    const model = 'happywan'
    const profile = resolveVideoModelProfile(model)
    const record = {
      model,
      input_reference: image.url,
      image_urls: [last.url],
      images: [first.url],
      image_url: 'https://cdn.example.com/single.png',
      video_urls: [video.url],
      audio_urls: [audio.url],
      generate_audio: false,
      seed: 0,
    }
    const media = extractVideoMediaFromPayload(record, profile)
    const params = syncVideoParamsFromJson(
      record,
      profile,
      createDefaultVideoParams(profile)
    )
    expect(params.videoTask).toBe('ref2v')
    expect(
      buildVideoRequestPayload({ model, profile, params, media, prompt: '' })
    ).toMatchObject({
      reference_images: [first.url, last.url, record.image_url, image.url],
      reference_videos: [video.url],
      reference_audios: [audio.url],
      generate_audio: false,
      seed: 0,
    })
    expect(
      syncVideoParamsFromJson({ model, prompt: 'Pan' }, profile, params)
        .videoTask
    ).toBe('t2v')
  })
})

describe('video tool request limits', () => {
  it('keeps a declared 9:21 ratio when submitting HappyWan', () => {
    const model = 'happywan-按条'
    const profile = resolveVideoModelProfile(
      makeModel(model, {
        model_contract: {
          version: 'v1',
          variants: [
            {
              group: 'default',
              category: 'video',
              protocol: 'video-api',
              endpoints: ['openai-video'],
              video_profile: 'flat-media',
              capabilities: {
                modes: ['text'],
                aspect_ratios: ['16:9', '9:21', 'adaptive'],
              },
            },
          ],
        },
      })
    )
    for (const aspectRatio of ['9:21', 'adaptive'] as const) {
      const params = createDefaultVideoParams(profile, { aspectRatio })
      const input = { model, profile, params, prompt: 'Pan', media: [] }
      expect(buildVideoRequestPayload(input).aspect_ratio).toBe(aspectRatio)
    }
  })

  it('submits Omni edits only with one source MP4 and no generated duration', () => {
    const model = 'gemini-omni-1.2-edit'
    const profile = resolveVideoModelProfile(model)
    const params = createDefaultVideoParams(profile)
    const request = { model, profile, params, prompt: 'Remove the sign' }
    const source = 'https://cdn.example.com/clip.mp4?version=1'
    const image = 'https://cdn.example.com/ref.png'
    const media: VideoMediaItem[] = [
      { id: 'ref', role: 'reference_image', url: image },
      { id: 'source', role: 'reference_video', url: source },
    ]
    expect(profile.modes).toEqual(['ref2v'])
    expect(profile.hideDurationControl).toBe(true)
    expect(validateVideoParams({ ...request, media }).valid).toBe(true)
    for (const invalid of [
      media.slice(0, 1),
      [...media, media[1]],
      [{ ...media[1], url: 'https://cdn.example.com/source.mov' }],
      [{ ...media[1], durationSeconds: 16 }],
      [{ ...media[1], sizeBytes: 101 * 1024 * 1024 }],
    ]) {
      expect(validateVideoParams({ ...request, media: invalid }).valid).toBe(
        false
      )
    }
    const payload = buildVideoRequestPayload({ ...request, media })
    expect(payload).toEqual({
      model,
      prompt: request.prompt,
      resolution: '720p',
      aspect_ratio: '16:9',
      reference_videos: [source],
      reference_images: [image],
    })
    expect(
      extractVideoMediaFromPayload(payload, profile).map((m) => m.url)
    ).toEqual([image, source])
  })

  const video: VideoMediaItem = {
    id: 'drive',
    role: 'reference_video',
    url: 'https://cdn.example.com/drive.mp4',
  }
  const image: VideoMediaItem = {
    id: 'target',
    role: 'reference_image',
    url: 'https://cdn.example.com/target.png',
  }

  it('requires and transmits RelayVSR duration while omitting it for H3 upscale', () => {
    const model = 'relayvsr-upscale'
    const profile = resolveVideoModelProfile(model)
    const params = createDefaultVideoParams(profile, { duration: 123 })
    expect(profile.resolutions).toEqual(['720p', '1080p', '2k', '4k'])
    expect(
      buildVideoRequestPayload({
        model,
        profile,
        params: { ...params, resolution: '720p' },
        prompt: '',
        media: [video],
      })
    ).toMatchObject({
      resolution: '720p',
      duration_seconds: 123,
      video_url: video.url,
    })
    expect(profile.hideDurationControl).toBe(false)
    const payload = buildVideoRequestPayload({
      model,
      profile,
      params,
      prompt: '',
      media: [video],
    })
    expect(payload).toEqual({
      model,
      resolution: '1080p',
      video_url: video.url,
      duration_seconds: 123,
    })
    expect(
      syncVideoParamsFromJson(
        payload,
        profile,
        createDefaultVideoParams(profile)
      ).duration
    ).toBe(123)
    const upscale = resolveVideoModelProfile('MiniMax-H3-upscale')
    expect(
      buildVideoRequestPayload({
        model: 'MiniMax-H3-upscale',
        profile: upscale,
        params: createDefaultVideoParams(upscale),
        prompt: '',
        media: [video],
      })
    ).toEqual({
      model: 'MiniMax-H3-upscale',
      resolution: '720p',
      video_url: video.url,
    })
    const synced = syncVideoParamsFromJson(
      {
        video_url: video.url,
        resolution: '1080p',
        reference_video_durations: [12],
      },
      upscale,
      createDefaultVideoParams(upscale)
    )
    expect(synced.resolution).toBe('720p')
  })

  it('requires exactly one target and one driver for motion and restores the default duration of eight seconds', () => {
    const model = 'MiniMax-H3-motion'
    const profile = resolveVideoModelProfile(model)
    const params = createDefaultVideoParams(profile, { resolution: '720p' })
    const input = { model, profile, params, prompt: '', media: [image, video] }
    expect(profile.maxTotalImages).toBe(1)
    expect(params.duration).toBe(8)
    expect(validateVideoParams(input).valid).toBe(true)
    expect(
      validateVideoParams({
        ...input,
        media: [
          image,
          video,
          { ...image, id: 'extra', url: `${image.url}?extra` },
        ],
      }).valid
    ).toBe(false)
    expect(buildVideoRequestPayload(input)).toMatchObject({
      resolution: '720p',
      duration: 8,
      reference_images: [image.url],
      reference_videos: [video.url],
    })
    expect(
      getEffectiveVideoResolutions(profile, { ...params, duration: 12 })
    ).toEqual(['720p'])
    expect(
      getEffectiveVideoResolutions(profile, { ...params, duration: 13 })
    ).toEqual(['480p'])
    expect(validateVideoParams({ ...input, prompt: 'Pan' }).valid).toBe(false)
    const fromFrames = extractVideoMediaFromPayload(
      { first_frame_url: image.url, video_url: video.url },
      profile
    )
    expect(validateVideoParams({ ...input, media: fromFrames }).valid).toBe(
      true
    )
    expect(
      buildVideoRequestPayload({ ...input, media: fromFrames })
    ).toMatchObject({
      reference_images: [image.url],
      reference_videos: [video.url],
    })
  })

  it('preserves extension seed strings and checks prompt limits and engine-specific resolutions', () => {
    const model = 'video-extend'
    const profile = resolveVideoModelProfile(model)
    const seed = '-9007199254740993'
    const params = syncVideoParamsFromJson(
      { seed },
      profile,
      createDefaultVideoParams(profile)
    )
    const input = { model, profile, params, media: [video], prompt: 'Continue' }
    expect(profile.mediaCaps.refImages).toBe(30)
    expect(validateVideoParams(input).valid).toBe(true)
    expect(buildVideoRequestPayload(input)).toMatchObject({
      duration: 10,
      seed,
      video_url: video.url,
    })
    expect(
      validateVideoParams({ ...input, prompt: 'x'.repeat(15001) }).valid
    ).toBe(false)
    expect(
      validateVideoParams({ ...input, params: { ...params, resolution: '4k' } })
        .valid
    ).toBe(false)
    const edit = resolveVideoModelProfile(
      makeModel('video-edit', { tags: '@mr:vcap:v1=r:4k' })
    )
    expect(edit.toolEngines).toEqual(['seedance-2.5'])
    expect(
      validateVideoParams({
        ...input,
        profile: edit,
        params: createDefaultVideoParams(edit),
        prompt: 'x'.repeat(16001),
      }).valid
    ).toBe(false)
  })

  it('counts the source clip against the selected extension engine’s video limit', () => {
    const profile = resolveVideoModelProfile('video-extend')
    const params = createDefaultVideoParams(profile)
    const media = Array.from({ length: 6 }, (_, index) => ({
      ...video,
      id: `clip-${index}`,
      url: `${video.url}?${index}`,
    }))
    const input = { profile, params, media, prompt: 'Continue' }
    expect(validateVideoParams(input).valid).toBe(false)
    expect(
      validateVideoParams({ ...input, media: media.slice(0, 5) }).valid
    ).toBe(true)
    expect(
      validateVideoParams({
        ...input,
        params: { ...params, toolEngine: 'seedance-2.5' },
      }).valid
    ).toBe(true)
  })

  it.each(['video-edit', 'video-extend', 'video-upscale', 'erase-subtitles'])(
    'validates the input duration limit for %s separately from output length',
    (model) => {
      const profile = resolveVideoModelProfile(model)
      const maximum =
        model === 'video-edit' || model === 'video-extend' ? 60 : 3600
      const params = {
        ...createDefaultVideoParams(profile),
        inputVideoSeconds: maximum,
      }
      const input = { profile, params, media: [video], prompt: 'Continue' }
      expect(validateVideoParams(input).valid).toBe(true)
      expect(
        validateVideoParams({
          ...input,
          params: { ...params, inputVideoSeconds: maximum + 1 },
        }).valid
      ).toBe(false)
    }
  )

  it('keeps processing hints, region selections and source aliases when rebuilding an erase request', () => {
    const model = 'erase-subtitles'
    const profile = resolveVideoModelProfile(model)
    const regions = [[0, 100, 800, 200]]
    const record = {
      input_reference: video.url,
      regions,
      input_video_seconds: 30,
    }
    const media = extractVideoMediaFromPayload(record, profile)
    const params = syncVideoParamsFromJson(
      record,
      profile,
      createDefaultVideoParams(profile)
    )
    const input = { model, profile, params, media, prompt: '' }
    expect(buildVideoRequestPayload(input)).toEqual({
      model,
      video_url: video.url,
      regions,
      input_video_seconds: 30,
    })
    expect(validateVideoParams(input).valid).toBe(true)
    const invalid = syncVideoParamsFromJson(
      { ...record, regions: Array.from({ length: 21 }, () => regions[0]) },
      profile,
      params
    )
    expect(validateVideoParams({ ...input, params: invalid }).valid).toBe(false)
  })

  it('accepts a source task instead of a URL for editing and rejects two simultaneous sources', () => {
    const model = 'video-edit'
    const profile = resolveVideoModelProfile(model)
    const params = syncVideoParamsFromJson(
      { source_task_id: 'task_123' },
      profile,
      createDefaultVideoParams(profile)
    )
    const input = { model, profile, params, prompt: 'Edit', media: [] }
    expect(validateVideoParams(input).valid).toBe(true)
    expect(buildVideoRequestPayload(input)).toMatchObject({
      source_task_id: 'task_123',
    })
    expect(validateVideoParams({ ...input, media: [video] }).valid).toBe(false)
  })

  it('respects the fast mode and does not permit PAZ or standard 4k interpolation', () => {
    const profile = resolveVideoModelProfile('video-upscale')
    const params = createDefaultVideoParams(profile, { resolution: '4k' })
    const input = { profile, params, media: [video], prompt: '' }
    expect(profile.upscaleModes).toContain('fast')
    for (const upscaleMode of ['paz', 'standard'] as const) {
      expect(
        validateVideoParams({
          ...input,
          params: { ...params, upscaleMode, upscaleFps: 60 },
        }).valid
      ).toBe(false)
    }
    expect(
      validateVideoParams({
        ...input,
        params: { ...params, upscaleMode: 'fast', upscaleFps: 60 },
      }).valid
    ).toBe(true)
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
    expect(s25Limited.resolutions).toEqual(['720p'])
    expect(s25Limited.mediaCaps.refVideos).toBe(0)
    expect(s25Limited.mediaCaps.firstFrame).toBe(1)

    for (const prefix of ['seedance-2-5', 'seedance-2-5-face']) {
      const perSecond = resolveVideoModelProfile(`${prefix}-视参免费-受限`)
      expect(perSecond.minDuration).toBe(5)
      expect(perSecond.mediaCaps.firstFrame).toBe(0)
      expect(perSecond.mediaCaps.refVideos).toBe(10)

      const perVideo = resolveVideoModelProfile(`${prefix}-按条-视参免费-受限`)
      expect(perVideo.minDuration).toBe(4)
      expect(perVideo.resolutions).toEqual(['720p', '1080p'])
      expect(perVideo.mediaCaps.firstFrame).toBe(0)
      expect(perVideo.mediaCaps.lastFrame).toBe(0)
      expect(perVideo.mediaCaps.refVideos).toBe(10)
    }

    expect(
      resolveVideoModelProfile('seedance-2-0-按条-受限').mediaCaps.refVideos
    ).toBe(0)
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

    const h3Lite = resolveVideoModelProfile('MiniMax-H3-量化版-受限')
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
