import { describe, expect, it } from 'vitest'

import {
  buildImageRequestPayload,
  computePixelsFromFormula,
  createDefaultImageParams,
  createFormulaSizeSpec,
  evaluateImageBatchPixelMismatch,
  extractPromptFromImagePayload,
  extractReferencesFromPayload,
  formatPixelSizeFromDimensions,
  getGeminiImageEndpointPath,
  getReturnedImagePixelSize,
  isExperimentalPixelSize,
  normalizePixelSize,
  parseEditedJsonPayload,
  resolveImageModelProfile,
  resolveRequestedImageSize,
  resolveSizeFromSpec,
  syncImageParamsFromJson,
  usesGeminiNativeImageEndpoint,
  validateImagePixelSize,
  validateSeedreamPixelSize,
} from '../image-model-params'

describe('resolveImageModelProfile', () => {
  it('classifies Seedream, GPT Image generations, DALL-E 3, and generic OpenAI models accurately', () => {
    expect(resolveImageModelProfile('seedream-5.5').family).toBe('seedream-5.5')
    expect(resolveImageModelProfile('doubao-seedream-5-5-260301').family).toBe(
      'seedream-5.5'
    )
    expect(resolveImageModelProfile('doubao-seedream-5-0-pro').family).toBe(
      'seedream-5.0-pro'
    )
    expect(resolveImageModelProfile('seedream-5.0-pro').family).toBe(
      'seedream-5.0-pro'
    )
    expect(resolveImageModelProfile('seedream-5.0-flash').family).toBe(
      'seedream-5.0-flash'
    )
    expect(resolveImageModelProfile('doubao-seedream-4-0-250828').family).toBe(
      'seedream-4'
    )
    expect(resolveImageModelProfile('nano-banana-pro').family).toBe(
      'nano-banana-pro'
    )
    expect(resolveImageModelProfile('gemini-3-pro-image-preview').family).toBe(
      'nano-banana-pro'
    )
    expect(resolveImageModelProfile('nano-banana-2').family).toBe(
      'nano-banana-2'
    )
    expect(
      resolveImageModelProfile('gemini-3.1-flash-image-preview').family
    ).toBe('nano-banana-2')
    expect(resolveImageModelProfile('nano-banana-2.1').family).toBe(
      'nano-banana-2.1'
    )
    expect(resolveImageModelProfile('nano-banana-2-1-preview').family).toBe(
      'nano-banana-2.1'
    )
    expect(resolveImageModelProfile('gemini-nano-banana-3').family).toBe(
      'nano-banana-3'
    )
    expect(resolveImageModelProfile('nano-banana-3').family).toBe(
      'nano-banana-3'
    )
    expect(resolveImageModelProfile('google/gemini-nano-banana-3').family).toBe(
      'nano-banana-3'
    )
    expect(resolveImageModelProfile('gpt-image-1').family).toBe('gpt-image-1.5')
    expect(resolveImageModelProfile('gpt-image-1.5').family).toBe(
      'gpt-image-1.5'
    )
    expect(resolveImageModelProfile('chatgpt-image-latest').family).toBe(
      'gpt-image-1.5'
    )
    expect(resolveImageModelProfile('gpt-image-1-mini').family).toBe(
      'gpt-image-1-mini'
    )
    expect(resolveImageModelProfile('gpt-image-2').family).toBe('gpt-image-2')
    expect(resolveImageModelProfile('gpt-image-2-2026-04-21').family).toBe(
      'gpt-image-2'
    )
    expect(resolveImageModelProfile('gpt-image-2.5-flare').family).toBe(
      'gpt-image-2.5'
    )
    expect(
      resolveImageModelProfile('gpt-image-2.5-sunburst-2026-09-08').family
    ).toBe('gpt-image-2.5')
    expect(resolveImageModelProfile('gpt-image-2.6-flare').family).toBe(
      'gpt-image-2.6'
    )
    expect(resolveImageModelProfile('gpt-image-2.6-sunburst').family).toBe(
      'gpt-image-2.6'
    )
    expect(resolveImageModelProfile('dall-e-3').family).toBe('openai-dall-e-3')
    expect(resolveImageModelProfile('grok-imagine-image-2.0').family).toBe(
      'grok-imagine-image-2.0'
    )
    expect(resolveImageModelProfile('grok-imagine-image').family).toBe(
      'grok-imagine-image'
    )
    expect(resolveImageModelProfile('grok-imagine-image-pro').family).toBe(
      'grok-imagine-image'
    )
    expect(resolveImageModelProfile('grok-2-image-1212').family).toBe(
      'grok-2-image'
    )
    expect(resolveImageModelProfile('catalog-image').family).toBe('openai')
  })
})

describe('resolveSizeFromSpec', () => {
  it('maps Seedream 5.5 resolution tier and aspect ratio via official pixel lookup table', () => {
    const profile = resolveImageModelProfile('seedream-5.5')
    expect(resolveSizeFromSpec(profile.sizeSpec, '1K', '16:9')).toBe('1424x800')
    expect(resolveSizeFromSpec(profile.sizeSpec, '1.5K', '4:3')).toBe(
      '1792x1344'
    )
    expect(resolveSizeFromSpec(profile.sizeSpec, '2K', '21:9')).toBe(
      '3136x1344'
    )

    const seedream50Pro = resolveImageModelProfile('seedream-5.0-pro')
    expect(seedream50Pro.resolutionTiers).toEqual(['1K', '1.5K', '2K'])
    expect(resolveSizeFromSpec(seedream50Pro.sizeSpec, '2K', '16:9')).toBe(
      '2816x1584'
    )

    const nanoBananaPro = resolveImageModelProfile('nano-banana-pro')
    expect(nanoBananaPro.resolutionTiers).toEqual(['1K', '2K', '4K'])
    expect(resolveSizeFromSpec(nanoBananaPro.sizeSpec, '2K', 'auto')).toBe(
      'auto'
    )
    expect(resolveSizeFromSpec(nanoBananaPro.sizeSpec, '2K', '16:9')).toBe(
      '2752x1536'
    )

    const nanoBanana21 = resolveImageModelProfile('nano-banana-2.1')
    expect(nanoBanana21.resolutionTiers).toEqual(['1K', '2K', '4K'])
    expect(nanoBanana21.thinkingLevelOptions).toEqual([
      'minimal',
      'medium',
      'high',
    ])
    expect(nanoBanana21.defaultThinkingLevel).toBe('medium')
    const nanoBanana2 = resolveImageModelProfile('nano-banana-2')
    expect(nanoBanana2.resolutionTiers).toEqual(['512px', '1K', '2K', '4K'])
    expect(nanoBanana2.thinkingLevelOptions).toEqual(['minimal', 'high'])
    expect(resolveSizeFromSpec(nanoBanana2.sizeSpec, '512px', '1:4')).toBe(
      '256x1024'
    )
    expect(resolveSizeFromSpec(nanoBanana21.sizeSpec, '4K', '8:1')).toBe(
      '12288x1536'
    )
  })

  it('aligns GPT Image web routes with their base request parameters', () => {
    for (const model of [
      'gpt-image-2.6-sunburst',
      'gpt-image-2.6-flare',
      'gpt-image-2.5-sunburst',
      'gpt-image-2.5-flare',
    ]) {
      const base = resolveImageModelProfile(model)
      const web = resolveImageModelProfile(`${model}-web`)
      expect(web.resolutionTiers).toEqual(['auto', '1K', '2K', '4K'])
      expect(web.sizeSpec.supportsCustomPixels).toBe(true)
      expect(web.qualityOptions).toEqual(base.qualityOptions)
      expect(web.sizeSpec.aspectRatios).toEqual(base.sizeSpec.aspectRatios)
    }
  })

  it('maps OpenAI gpt-image and dall-e-3 ratios cleanly and supports formula fallback for models without a table', () => {
    const gptImage = resolveImageModelProfile('gpt-image-1')
    expect(resolveSizeFromSpec(gptImage.sizeSpec, '1K', '3:2')).toBe(
      '1536x1024'
    )
    expect(resolveSizeFromSpec(gptImage.sizeSpec, '1K', '1:1')).toBe(
      '1024x1024'
    )

    const gptImage25 = resolveImageModelProfile('gpt-image-2.5-flare')
    expect(resolveSizeFromSpec(gptImage25.sizeSpec, 'auto', '1:1')).toBe('auto')
    expect(resolveSizeFromSpec(gptImage25.sizeSpec, '1K', '16:9')).toBe(
      '1536x864'
    )
    expect(resolveSizeFromSpec(gptImage25.sizeSpec, '2K', '16:9')).toBe(
      '2048x1152'
    )
    expect(resolveSizeFromSpec(gptImage25.sizeSpec, '4K', '16:9')).toBe(
      '3840x2160'
    )

    const dalle3 = resolveImageModelProfile('dall-e-3')
    expect(resolveSizeFromSpec(dalle3.sizeSpec, '1K', '16:9')).toBe('1792x1024')

    const formulaSpec = createFormulaSizeSpec({
      pixelRange: {
        minPixels: 512 * 512,
        maxPixels: 2048 * 2048,
        minRatio: 1 / 4,
        maxRatio: 4,
      },
    })
    const computed = resolveSizeFromSpec(formulaSpec, '1K', '16:9')
    expect(computed).toMatch(/^\d+x\d+$/)
    const [w, h] = computed.split('x').map(Number)
    expect(w % 64).toBe(0)
    expect(h % 64).toBe(0)
    expect(w / h).toBeGreaterThan(1.5)
    expect(computePixelsFromFormula('2K', '1:1')).toBe('2048x2048')

    const grok20 = resolveImageModelProfile('grok-imagine-image-2.0')
    expect(grok20.protocol).toBe('xai-image')
    expect(grok20.isXaiImage).toBe(true)
    expect(grok20.maxReferences).toBe(5)
    expect(grok20.referenceRoutingMode).toBe('always-edits')
    expect(grok20.resolutionTiers).toEqual(['1k', '2k'])
    expect(grok20.sizeSpec.supportsCustomPixels).toBe(false)
    expect(grok20.sizeSpec.aspectRatios).toContain('21:9')
    expect(grok20.sizeSpec.aspectRatios).toContain('5:2')
    expect(grok20.qualityOptions).toEqual(['auto', 'low', 'medium'])
    expect(grok20.defaultQuality).toBe('auto')
    expect(grok20.maxImageCount).toBe(10)
    expect(grok20.outputFormats).toEqual([])
    expect(grok20.supportsResponseFormat).toBe(true)

    const grok10 = resolveImageModelProfile('grok-imagine-image')
    expect(grok10.qualityOptions).toEqual([])
    expect(grok10.sizeSpec.aspectRatios).not.toContain('21:9')
    expect(grok10.sizeSpec.aspectRatios).not.toContain('5:2')

    const grok2 = resolveImageModelProfile('grok-2-image-1212')
    expect(grok2.maxReferences).toBe(0)
    expect(grok2.resolutionTiers).toEqual([])
    expect(grok2.sizeSpec.aspectRatios).toEqual([])
    expect(grok2.qualityOptions).toEqual([])

    const seedreamLite = resolveImageModelProfile('seedream-5.0-lite')
    expect(seedreamLite.resolutionTiers).toEqual(['2K', '3K', '4K'])
    expect(seedreamLite.maxReferences).toBe(14)
    expect(seedreamLite.backgroundOptions).toEqual([])
    expect(seedreamLite.supportsSequentialGeneration).toBe(true)
    for (const tier of ['2K', '3K', '4K']) {
      const payload = buildImageRequestPayload({
        model: 'seedream-5.0-lite',
        prompt: 'A minimalist desk lamp',
        references: [],
        profile: seedreamLite,
        params: {
          ...createDefaultImageParams(seedreamLite),
          sizeMode: 'tier',
          sizeTier: tier,
          aspectRatio: '16:9',
        },
      })
      expect(String(payload.size)).toMatch(/^\d+x\d+$/)
      expect(String(payload.size)).not.toContain('·')
    }

    const moss = resolveImageModelProfile('moss-image-sft-1.0')
    expect(moss.sizePresets.length).toBeGreaterThan(0)
    for (const preset of moss.sizePresets) {
      const match = /^(\d+)x(\d+)$/.exec(preset.value)
      expect(match).not.toBeNull()
      const mw = Number(match?.[1])
      const mh = Number(match?.[2])
      expect(mw % 16).toBe(0)
      expect(mh % 16).toBe(0)
      expect(mw).toBeLessThanOrEqual(2048)
      expect(mh).toBeLessThanOrEqual(2048)
      expect(mw * mh).toBeLessThanOrEqual(2097152)
    }
  })
})

describe('buildImageRequestPayload', () => {
  it('omits only an unselected watermark on a mixed v2 image route', () => {
    const model = 'seedream-5-5'
    const profile = resolveImageModelProfile(
      model,
      undefined,
      {
        group: 'special',
        category: 'image',
        protocol: 'openai-images',
        endpoints: ['image-generation'],
        capabilities: {
          image_profile: 'seedream-5.5',
          resolutions: ['2K'],
          aspect_ratios: ['1:1'],
          output_formats: ['png'],
          backgrounds: ['auto'],
          watermark: true,
          omit_default_watermark: true,
        },
      },
      2
    )
    const defaults = createDefaultImageParams(profile)
    const build = (params = defaults) =>
      buildImageRequestPayload({
        model,
        prompt: 'teacup',
        references: [],
        profile,
        params,
      })
    expect(build()).not.toHaveProperty('watermark')
    expect(build()).toMatchObject({ output_format: 'png', background: 'auto' })
    for (const watermark of [false, true]) {
      const edited = syncImageParamsFromJson({ watermark }, profile, defaults)
      expect(build(edited)).toHaveProperty('watermark', watermark)
      const cleared = syncImageParamsFromJson({}, profile, edited)
      expect(build(cleared)).not.toHaveProperty('watermark')
    }
  })

  it('builds a Volcengine Ark Seedream 5.5 payload with resolved WxH pixels, watermark off by default, and ref semantics', () => {
    const profile = resolveImageModelProfile('seedream-5.5')
    const params = createDefaultImageParams(profile)

    const t2i = buildImageRequestPayload({
      model: 'seedream-5.5',
      prompt: 'A glass teacup on linen',
      references: [],
      profile,
      params,
    })
    expect(t2i).toEqual({
      model: 'seedream-5.5',
      prompt: 'A glass teacup on linen',
      size: '2048x2048',
      output_format: 'png',
      background: 'auto',
      response_format: 'url',
      watermark: false,
    })

    const singleRef = buildImageRequestPayload({
      model: 'seedream-5.5',
      prompt: 'Change background to misty forest',
      references: ['https://example.com/1.png'],
      profile,
      params: { ...params, sizeTier: '1.5K', aspectRatio: '16:9' },
    })
    expect(singleRef.image).toBe('https://example.com/1.png')
    expect(singleRef.size).toBe('2048x1152')

    const multiRef = buildImageRequestPayload({
      model: 'seedream-5.5',
      prompt: 'Blend both images',
      references: ['https://example.com/1.png', 'https://example.com/2.png'],
      profile,
      params,
    })
    expect(multiRef.image).toEqual([
      'https://example.com/1.png',
      'https://example.com/2.png',
    ])
  })

  it('builds a Seedream 5.5 layer decomposition payload without background and allows empty prompt', () => {
    const profile = resolveImageModelProfile('seedream-5.5')
    const params = {
      ...createDefaultImageParams(profile),
      layerDecomposition: true,
      layerMaxImages: 24,
      layerTextRecognition: true,
    }

    const payload = buildImageRequestPayload({
      model: 'seedream-5.5',
      prompt: '',
      references: ['https://example.com/poster.png'],
      profile,
      params,
    })
    expect(payload).toEqual({
      model: 'seedream-5.5',
      image: 'https://example.com/poster.png',
      layer_decomposition: true,
      layer_decomposition_options: {
        max_images: 24,
        text_recognition: true,
      },
      size: 'auto',
      output_format: 'png',
      response_format: 'url',
      watermark: false,
    })
    expect(payload).not.toHaveProperty('background')
    expect(payload).not.toHaveProperty('prompt')
  })

  it('builds Seedream 5.0 Pro payloads without the group, stream, and web search fields it does not support', () => {
    const profile = resolveImageModelProfile('seedream-5.0-pro')
    expect(profile.maxReferences).toBe(10)
    const defaults = createDefaultImageParams(profile)

    const payload = buildImageRequestPayload({
      model: 'seedream-5.0-pro',
      prompt: 'Live weather poster for Shanghai today',
      references: ['https://example.com/style.png'],
      profile,
      params: {
        ...defaults,
        sizeTier: '2K',
        aspectRatio: '16:9',
        outputFormat: 'png',
        background: 'transparent',
        optimizePromptMode: 'fast',
        sequentialGeneration: 'auto',
        sequentialMaxImages: 6,
        stream: true,
        webSearch: true,
      },
    })
    expect(payload).toEqual({
      model: 'seedream-5.0-pro',
      prompt: 'Live weather poster for Shanghai today',
      image: 'https://example.com/style.png',
      size: '2816x1584',
      output_format: 'png',
      background: 'transparent',
      optimize_prompt_options: { mode: 'fast' },
      response_format: 'url',
      watermark: false,
    })

    const layerPayload = buildImageRequestPayload({
      model: 'seedream-5.0-pro',
      prompt: '',
      references: ['https://example.com/poster.png'],
      profile,
      params: {
        ...defaults,
        layerDecomposition: true,
        webSearch: true,
        sequentialGeneration: 'auto',
        stream: true,
      },
    })
    expect(layerPayload.layer_decomposition).toBe(true)
    expect(layerPayload).not.toHaveProperty('tools')
    expect(layerPayload).not.toHaveProperty('sequential_image_generation')
    expect(layerPayload).not.toHaveProperty('stream')
    expect(layerPayload).not.toHaveProperty('background')
  })

  it('builds Gemini native payloads for Nano Banana Pro, 2, and 2.1 and supports OpenAI fallback when gemini endpoint is absent', () => {
    const pro = resolveImageModelProfile('nano-banana-pro')
    expect(usesGeminiNativeImageEndpoint(pro, ['gemini'])).toBe(true)
    expect(
      usesGeminiNativeImageEndpoint(pro, ['image-generation', 'image-edits'])
    ).toBe(false)
    expect(getGeminiImageEndpointPath('nano-banana-pro')).toBe(
      '/v1beta/models/nano-banana-pro:generateContent'
    )
    expect(pro.supportsGeminiResponseModalities).toBe(false)
    expect(pro.defaultGeminiResponseModalities).toBe('image-only')
    expect(pro.supportsIncludeThoughts).toBe(false)
    expect(createDefaultImageParams(pro).geminiResponseModalities).toBe(
      'image-only'
    )
    expect(createDefaultImageParams(pro).includeThoughts).toBe(false)

    const proPayload = buildImageRequestPayload({
      model: 'nano-banana-pro',
      prompt: 'Editorial portrait in warm daylight',
      references: [
        'data:image/png;base64,iVBORw0KGgo=',
        'https://example.com/ref.jpg',
      ],
      profile: pro,
      params: {
        ...createDefaultImageParams(pro),
        sizeTier: '2K',
        aspectRatio: '4:5',
        geminiResponseModalities: 'text-and-image',
        includeThoughts: true,
        webSearch: true,
      },
      useGeminiNative: true,
    })
    expect(proPayload).toEqual({
      contents: [
        {
          role: 'user',
          parts: [
            { text: 'Editorial portrait in warm daylight' },
            { inlineData: { mimeType: 'image/png', data: 'iVBORw0KGgo=' } },
            {
              fileData: {
                mimeType: 'image/jpeg',
                fileUri: 'https://example.com/ref.jpg',
              },
            },
          ],
        },
      ],
      generationConfig: {
        responseModalities: ['IMAGE'],
        imageConfig: {
          imageSize: '2K',
          aspectRatio: '4:5',
        },
      },
      tools: [{ googleSearch: {} }],
    })

    const nb21 = resolveImageModelProfile('nano-banana-2.1')
    expect(nb21.supportsGeminiResponseModalities).toBe(false)
    expect(nb21.defaultGeminiResponseModalities).toBe('image-only')
    expect(nb21.supportsIncludeThoughts).toBe(false)
    const nb21Payload = buildImageRequestPayload({
      model: 'nano-banana-2.1',
      prompt: 'Ultra-wide futuristic skyline banner',
      references: [],
      profile: nb21,
      params: {
        ...createDefaultImageParams(nb21),
        sizeTier: '1K',
        aspectRatio: '8:1',
        thinkingLevel: 'medium',
        includeThoughts: true,
        webSearch: true,
        imageSearch: true,
      },
      useGeminiNative: true,
    })
    expect(nb21Payload).toEqual({
      contents: [
        {
          role: 'user',
          parts: [{ text: 'Ultra-wide futuristic skyline banner' }],
        },
      ],
      generationConfig: {
        responseModalities: ['IMAGE'],
        imageConfig: {
          imageSize: '1K',
          aspectRatio: '8:1',
        },
        thinkingConfig: {
          thinkingLevel: 'medium',
        },
      },
      tools: [
        {
          googleSearch: {
            searchTypes: {
              webSearch: {},
              imageSearch: {},
            },
          },
        },
      ],
    })

    const nb2 = resolveImageModelProfile('gemini-3.1-flash-image-preview')
    expect(nb2.supportsGeminiResponseModalities).toBe(false)
    expect(nb2.defaultGeminiResponseModalities).toBe('image-only')
    expect(nb2.supportsIncludeThoughts).toBe(false)

    const fallbackPayload = buildImageRequestPayload({
      model: 'nano-banana-2',
      prompt: 'Simple sticker',
      references: ['https://example.com/base.png'],
      profile: nb2,
      params: {
        ...createDefaultImageParams(nb2),
        sizeTier: '2K',
        aspectRatio: '16:9',
      },
      useGeminiNative: false,
    })
    expect(fallbackPayload).toEqual({
      model: 'nano-banana-2',
      prompt: 'Simple sticker',
      size: '2752x1536',
      n: 1,
      image: 'https://example.com/base.png',
    })
  })

  it('builds a Seedream 4.0 sequential group payload clamped to 15 minus references', () => {
    const profile = resolveImageModelProfile('doubao-seedream-4-0')
    const params = {
      ...createDefaultImageParams(profile),
      sequentialGeneration: 'auto' as const,
      sequentialMaxImages: 14,
      stream: true,
      optimizePromptMode: 'fast' as const,
    }

    const payload = buildImageRequestPayload({
      model: 'doubao-seedream-4-0',
      prompt: 'Four seasons storyboard',
      references: [
        'https://example.com/1.png',
        'https://example.com/2.png',
        'https://example.com/3.png',
      ],
      profile,
      params,
    })
    expect(payload).toEqual({
      model: 'doubao-seedream-4-0',
      prompt: 'Four seasons storyboard',
      image: [
        'https://example.com/1.png',
        'https://example.com/2.png',
        'https://example.com/3.png',
      ],
      size: '2048x2048',
      optimize_prompt_options: { mode: 'fast' },
      response_format: 'url',
      sequential_image_generation: 'auto',
      sequential_image_generation_options: { max_images: 12 },
      stream: true,
      watermark: false,
    })
  })

  it('builds OpenAI GPT Image 2.5 payloads with auto defaults, extended quality, compression, stream, and images[] edits', () => {
    const profile = resolveImageModelProfile('gpt-image-2.5-flare')
    const defaults = createDefaultImageParams(profile)
    expect(defaults.stream).toBe(false)
    expect(
      createDefaultImageParams(resolveImageModelProfile('dall-e-3')).stream
    ).toBe(false)

    expect(
      buildImageRequestPayload({
        model: 'gpt-image-2.5-flare',
        prompt: 'A kitten photo',
        references: [],
        profile,
        params: defaults,
      })
    ).toEqual({
      model: 'gpt-image-2.5-flare',
      prompt: 'A kitten photo',
      size: 'auto',
      quality: 'auto',
      n: 1,
      background: 'auto',
      output_format: 'png',
      moderation: 'low',
    })

    const editPayload = buildImageRequestPayload({
      model: 'gpt-image-2.5-flare',
      prompt: 'Place this kitten on a sunset beach',
      references: ['https://example.com/cat.png'],
      profile,
      params: {
        ...defaults,
        sizeTier: '2K',
        aspectRatio: '16:9',
        quality: 'xhigh',
        imageCount: 6,
        outputFormat: 'webp',
        outputCompression: 80,
        background: 'transparent',
        moderation: 'low',
        stream: true,
        partialImages: 2,
      },
    })
    expect(editPayload).toEqual({
      model: 'gpt-image-2.5-flare',
      prompt: 'Place this kitten on a sunset beach',
      images: [{ image_url: 'https://example.com/cat.png' }],
      size: '2048x1152',
      quality: 'xhigh',
      n: 6,
      background: 'transparent',
      output_format: 'webp',
      output_compression: 80,
      moderation: 'low',
      stream: true,
      partial_images: 2,
    })
    expect(editPayload).not.toHaveProperty('image')
    expect(editPayload).not.toHaveProperty('input_fidelity')
    expect(editPayload).not.toHaveProperty('complexity')
  })

  it('builds GPT Image 2.6 payloads with complexity, GIF animation fields, and SVG constraints', () => {
    const profile = resolveImageModelProfile('gpt-image-2.6-sunburst')
    const defaults = createDefaultImageParams(profile)

    const gifPayload = buildImageRequestPayload({
      model: 'gpt-image-2.6-sunburst',
      prompt: 'Glowing lantern loop',
      references: [],
      profile,
      params: {
        ...defaults,
        complexity: 'medium',
        quality: 'max',
        outputFormat: 'gif',
        frameCount: 12,
        frameDurationMs: 155,
        stream: true,
        partialImages: 2,
      },
    })
    expect(gifPayload).toEqual({
      model: 'gpt-image-2.6-sunburst',
      prompt: 'Glowing lantern loop',
      size: 'auto',
      quality: 'max',
      complexity: 'medium',
      n: 1,
      background: 'auto',
      output_format: 'gif',
      frame_count: 12,
      frame_duration_ms: 160,
      moderation: 'low',
    })
    expect(gifPayload).not.toHaveProperty('stream')
    expect(gifPayload).not.toHaveProperty('output_compression')

    const svgPayload = buildImageRequestPayload({
      model: 'gpt-image-2.6-sunburst',
      prompt: 'Minimal bakery logo',
      references: [],
      profile,
      params: {
        ...defaults,
        outputFormat: 'svg',
        imageCount: 4,
        stream: true,
      },
    })
    expect(svgPayload.output_format).toBe('svg')
    expect(svgPayload.n).toBe(1)
    expect(svgPayload).not.toHaveProperty('stream')
    expect(svgPayload).not.toHaveProperty('output_compression')

    const svgWithRefPayload = buildImageRequestPayload({
      model: 'gpt-image-2.6-sunburst',
      prompt: 'Edit logo color',
      references: ['https://example.com/logo.png'],
      profile,
      params: { ...defaults, outputFormat: 'svg' },
    })
    expect(svgWithRefPayload.output_format).toBe('png')
  })

  it('includes input_fidelity only on GPT Image 1.5 edits and omits it on GPT Image 1-mini and 2.x', () => {
    const p15 = resolveImageModelProfile('gpt-image-1.5')
    const d15 = createDefaultImageParams(p15)
    const gen15 = buildImageRequestPayload({
      model: 'gpt-image-1.5',
      prompt: 'Portrait',
      references: [],
      profile: p15,
      params: { ...d15, inputFidelity: 'high' },
    })
    expect(gen15).not.toHaveProperty('input_fidelity')

    const edit15 = buildImageRequestPayload({
      model: 'gpt-image-1.5',
      prompt: 'Keep face consistent',
      references: ['https://example.com/face.png'],
      profile: p15,
      params: { ...d15, inputFidelity: 'high', pixelSize: '1536x1024' },
    })
    expect(edit15.input_fidelity).toBe('high')
    expect(edit15.size).toBe('1536x1024')

    const pMini = resolveImageModelProfile('gpt-image-1-mini')
    const editMini = buildImageRequestPayload({
      model: 'gpt-image-1-mini',
      prompt: 'Retouch',
      references: ['https://example.com/face.png'],
      profile: pMini,
      params: createDefaultImageParams(pMini),
    })
    expect(editMini).not.toHaveProperty('input_fidelity')

    const p2 = resolveImageModelProfile('gpt-image-2')
    expect(p2.qualityOptions).toEqual(['auto', 'low', 'medium', 'high'])
    expect(p2.inputFidelityOptions).toEqual([])
  })

  it('builds DALL-E 3 payloads with standard/hd quality, style, response_format, and no output_format', () => {
    const dalle3 = resolveImageModelProfile('dall-e-3')
    const payload = buildImageRequestPayload({
      model: 'dall-e-3',
      prompt: 'Watercolor landscape',
      references: [],
      profile: dalle3,
      params: {
        ...createDefaultImageParams(dalle3),
        pixelSize: '1792x1024',
        quality: 'hd',
        style: 'natural',
        responseFormat: 'b64_json',
      },
    })
    expect(payload).toEqual({
      model: 'dall-e-3',
      prompt: 'Watercolor landscape',
      size: '1792x1024',
      quality: 'hd',
      style: 'natural',
      n: 1,
      response_format: 'b64_json',
    })
    expect(payload).not.toHaveProperty('output_format')
  })
})

describe('validateSeedreamPixelSize', () => {
  it('enforces Seedream 5.5 total pixel range and aspect ratio limits', () => {
    const profile = resolveImageModelProfile('seedream-5.5')
    expect(validateSeedreamPixelSize('2880x1440', profile)).toEqual({
      valid: true,
      normalized: '2880x1440',
    })
    expect(validateSeedreamPixelSize('512x512', profile)).toEqual({
      valid: false,
      reason: 'pixels',
    })
    expect(validateSeedreamPixelSize('4000x3000', profile)).toEqual({
      valid: false,
      reason: 'pixels',
    })
    expect(validateSeedreamPixelSize('4000x200', profile)).toEqual({
      valid: false,
      reason: 'pixels',
    })
    expect(validateSeedreamPixelSize('invalid', profile)).toEqual({
      valid: false,
      reason: 'format',
    })
  })

  it('enforces GPT Image 2.5 custom pixel rules (16px multiple, max edge 3840, ratio 1:3-3:1, pixel range) and experimental threshold', () => {
    const profile = resolveImageModelProfile('gpt-image-2.5-flare')
    expect(validateImagePixelSize('1536x864', profile)).toEqual({
      valid: true,
      normalized: '1536x864',
    })
    expect(validateImagePixelSize('3840x2160', profile)).toEqual({
      valid: true,
      normalized: '3840x2160',
    })
    expect(validateImagePixelSize('1000x1000', profile)).toEqual({
      valid: false,
      reason: 'multiple',
    })
    expect(validateImagePixelSize('4000x2000', profile)).toEqual({
      valid: false,
      reason: 'maxEdge',
    })
    expect(validateImagePixelSize('512x512', profile)).toEqual({
      valid: false,
      reason: 'pixels',
    })
    expect(validateImagePixelSize('3072x768', profile)).toEqual({
      valid: false,
      reason: 'ratio',
    })
    expect(isExperimentalPixelSize('2560x1440', profile)).toBe(false)
    expect(isExperimentalPixelSize('3840x2160', profile)).toBe(true)
  })
})

describe('JSON payload parsing and form sync', () => {
  it('rejects non-object JSON values and reverse-maps pixel dimensions back to tier + aspect ratio', () => {
    expect(parseEditedJsonPayload('[1, 2]').ok).toBe(false)
    expect(parseEditedJsonPayload('{bad').ok).toBe(false)

    const parsed = parseEditedJsonPayload(
      JSON.stringify({
        model: 'seedream-5.5',
        size: '2048x1152',
        output_format: 'jpeg',
        background: 'opaque',
        response_format: 'b64_json',
        watermark: true,
      })
    )
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) return

    const profile = resolveImageModelProfile('seedream-5.5')
    const synced = syncImageParamsFromJson(
      parsed.value,
      profile,
      createDefaultImageParams(profile)
    )
    expect(synced.sizeMode).toBe('tier')
    expect(synced.sizeTier).toBe('1.5K')
    expect(synced.aspectRatio).toBe('16:9')
    expect(synced.outputFormat).toBe('jpeg')
    expect(synced.background).toBe('opaque')
    expect(synced.responseFormat).toBe('b64_json')
    expect(synced.watermark).toBe(true)
  })

  it('syncs GPT Image 2.6 JSON fields and extracts OpenAI images[] references back into form state', () => {
    const profile = resolveImageModelProfile('gpt-image-2.6-flare')
    const payload = {
      model: 'gpt-image-2.6-flare',
      prompt: 'Edit poster',
      images: [
        { image_url: 'https://example.com/ref-1.png' },
        { image_url: 'https://example.com/ref-2.png' },
      ],
      size: '2048x1152',
      quality: 'xhigh',
      complexity: 'low',
      n: 5,
      background: 'transparent',
      output_format: 'webp',
      output_compression: 75,
      moderation: 'low',
      stream: true,
      partial_images: 3,
    }

    expect(extractReferencesFromPayload(payload)).toEqual([
      'https://example.com/ref-1.png',
      'https://example.com/ref-2.png',
    ])
    const synced = syncImageParamsFromJson(
      payload,
      profile,
      createDefaultImageParams(profile)
    )
    expect(synced.sizeMode).toBe('tier')
    expect(synced.sizeTier).toBe('2K')
    expect(synced.aspectRatio).toBe('16:9')
    expect(synced.quality).toBe('xhigh')
    expect(synced.complexity).toBe('low')
    expect(synced.imageCount).toBe(5)
    expect(synced.background).toBe('transparent')
    expect(synced.outputFormat).toBe('webp')
    expect(synced.outputCompression).toBe(75)
    expect(synced.moderation).toBe('low')
    expect(synced.stream).toBe(true)
    expect(synced.partialImages).toBe(3)
  })

  it('syncs Seedream 4 group and stream fields and Nano Banana Gemini native JSON back into form params', () => {
    const seedream4 = resolveImageModelProfile('seedream-4-0')
    const syncedSeedream = syncImageParamsFromJson(
      {
        model: 'seedream-4-0',
        size: '4K',
        sequential_image_generation: 'auto',
        sequential_image_generation_options: { max_images: 8 },
        stream: true,
      },
      seedream4,
      createDefaultImageParams(seedream4)
    )
    expect(syncedSeedream.sizeTier).toBe('4K')
    expect(syncedSeedream.sequentialGeneration).toBe('auto')
    expect(syncedSeedream.sequentialMaxImages).toBe(8)
    expect(syncedSeedream.stream).toBe(true)

    const nb21 = resolveImageModelProfile('nano-banana-2.1')
    const geminiPayload = {
      contents: [
        {
          role: 'user',
          parts: [
            { text: 'Render architectural blueprint' },
            { inlineData: { mimeType: 'image/png', data: 'AAAA' } },
          ],
        },
      ],
      generationConfig: {
        responseModalities: ['TEXT', 'IMAGE'],
        imageConfig: {
          imageSize: '4K',
          aspectRatio: '21:9',
        },
        thinkingConfig: {
          thinkingLevel: 'high',
          includeThoughts: true,
        },
      },
      tools: [
        {
          googleSearch: {
            searchTypes: {
              webSearch: {},
              imageSearch: {},
            },
          },
        },
      ],
    }
    expect(extractPromptFromImagePayload(geminiPayload)).toBe(
      'Render architectural blueprint'
    )
    expect(extractReferencesFromPayload(geminiPayload)).toEqual([
      'data:image/png;base64,AAAA',
    ])
    const syncedGemini = syncImageParamsFromJson(
      geminiPayload,
      nb21,
      createDefaultImageParams(nb21)
    )
    expect(syncedGemini.sizeTier).toBe('4K')
    expect(syncedGemini.aspectRatio).toBe('21:9')
    expect(syncedGemini.geminiResponseModalities).toBe('image-only')
    expect(syncedGemini.thinkingLevel).toBe('high')
    expect(syncedGemini.includeThoughts).toBe(false)
    expect(syncedGemini.webSearch).toBe(true)
    expect(syncedGemini.imageSearch).toBe(true)
  })

  it('builds and syncs xAI grok-imagine-image payloads following official spec', () => {
    const profile = resolveImageModelProfile('grok-imagine-image-2.0')
    const defaults = createDefaultImageParams(profile)

    const t2i = buildImageRequestPayload({
      model: 'grok-imagine-image-2.0',
      prompt: 'London street art collage',
      references: [],
      profile,
      params: defaults,
    })
    expect(t2i).toEqual({
      model: 'grok-imagine-image-2.0',
      prompt: 'London street art collage',
      resolution: '1k',
      quality: 'auto',
      n: 1,
      response_format: 'url',
    })
    expect(t2i.size).toBeUndefined()
    expect(t2i.output_format).toBeUndefined()
    expect(t2i.aspect_ratio).toBeUndefined()

    const singleEdit = buildImageRequestPayload({
      model: 'grok-imagine-image-2.0',
      prompt: 'Render as pencil sketch',
      references: ['https://cdn.example/a.png'],
      profile,
      params: {
        ...defaults,
        sizeTier: '2k',
        aspectRatio: '5:2',
        quality: 'medium',
        imageCount: 2,
        responseFormat: 'b64_json',
      },
    })
    expect(singleEdit).toEqual({
      model: 'grok-imagine-image-2.0',
      prompt: 'Render as pencil sketch',
      image: { url: 'https://cdn.example/a.png', type: 'image_url' },
      resolution: '2k',
      aspect_ratio: '5:2',
      quality: 'medium',
      n: 2,
      response_format: 'b64_json',
    })
    expect(extractReferencesFromPayload(singleEdit)).toEqual([
      'https://cdn.example/a.png',
    ])

    const multiEdit = buildImageRequestPayload({
      model: 'grok-imagine-image-2.0',
      prompt: 'Combine <IMAGE_0> and <IMAGE_1>',
      references: ['https://cdn.example/a.png', 'https://cdn.example/b.png'],
      profile,
      params: defaults,
    })
    expect(multiEdit.image).toBeUndefined()
    expect(multiEdit.images).toEqual([
      { url: 'https://cdn.example/a.png', type: 'image_url' },
      { url: 'https://cdn.example/b.png', type: 'image_url' },
    ])
    expect(extractReferencesFromPayload(multiEdit)).toEqual([
      'https://cdn.example/a.png',
      'https://cdn.example/b.png',
    ])

    const synced = syncImageParamsFromJson(singleEdit, profile, defaults)
    expect(synced.sizeTier).toBe('2k')
    expect(synced.aspectRatio).toBe('5:2')
    expect(synced.quality).toBe('medium')
    expect(synced.imageCount).toBe(2)
    expect(synced.responseFormat).toBe('b64_json')
  })
})

describe('lossless PNG defaults and image delivery mode', () => {
  it('defaults to lossless PNG for every image profile whose outputFormats includes png', () => {
    const pngCapableModels = [
      'seedream-5.5',
      'seedream-5.0-pro',
      'seedream-5.0-flash',
      'gemini-nano-banana-3',
      'gpt-image-2.6-flare',
      'gpt-image-2.5-flare',
      'gpt-image-2',
      'gpt-image-1.5',
      'gpt-image-1-mini',
      'gpt-image-1',
    ]
    for (const modelName of pngCapableModels) {
      const profile = resolveImageModelProfile(modelName)
      expect(profile.outputFormats).toContain('png')
      expect(profile.defaultOutputFormat).toBe('png')
      expect(createDefaultImageParams(profile).outputFormat).toBe('png')
    }
  })

  it('applies preferredDeliveryMode for OpenAI Images models while leaving Gemini native unaffected', () => {
    const gptProfile = resolveImageModelProfile('gpt-image-2.5-flare')
    expect(
      createDefaultImageParams(gptProfile, undefined, 'async')
    ).toMatchObject({
      asyncTask: true,
      stream: false,
    })
    expect(
      createDefaultImageParams(gptProfile, undefined, 'sync')
    ).toMatchObject({
      asyncTask: false,
      stream: false,
    })
    expect(
      createDefaultImageParams(gptProfile, undefined, 'stream')
    ).toMatchObject({
      asyncTask: false,
      stream: true,
    })
    expect(createDefaultImageParams(gptProfile, undefined, '')).toMatchObject({
      asyncTask: false,
      stream: false,
    })
    expect(
      createDefaultImageParams(gptProfile, undefined, 'auto')
    ).toMatchObject({
      asyncTask: false,
      stream: false,
    })

    const gpt26 = resolveImageModelProfile('gpt-image-2.6-flare')
    expect(
      createDefaultImageParams(gpt26, { imageFormat: 'gif' }, 'async')
    ).toMatchObject({
      asyncTask: false,
      stream: false,
    })

    const geminiProfile = resolveImageModelProfile('nano-banana-pro')
    expect(
      createDefaultImageParams(geminiProfile, undefined, 'async')
    ).toMatchObject({
      asyncTask: false,
      stream: false,
    })
    expect(
      createDefaultImageParams(geminiProfile, undefined, 'async', {
        useGeminiNative: false,
      })
    ).toMatchObject({
      asyncTask: true,
      stream: false,
    })
  })

  it('omits stream from Seedream payloads unless streaming is explicitly selected', () => {
    const profile = resolveImageModelProfile('seedream-4-0')
    const defaults = createDefaultImageParams(profile)
    expect(defaults.stream).toBe(false)

    const syncPayload = buildImageRequestPayload({
      model: 'seedream-4-0',
      prompt: 'Quiet mountain lake',
      references: [],
      profile,
      params: defaults,
    })
    expect(syncPayload).not.toHaveProperty('stream')

    const streamPayload = buildImageRequestPayload({
      model: 'seedream-4-0',
      prompt: 'Quiet mountain lake',
      references: [],
      profile,
      params: { ...defaults, stream: true },
    })
    expect(streamPayload.stream).toBe(true)
  })

  it('emits async: true without stream or partial_images and syncs async flag back from JSON', () => {
    const gptProfile = resolveImageModelProfile('gpt-image-2.5-flare')
    const asyncParams = createDefaultImageParams(gptProfile, undefined, 'async')
    const gptPayload = buildImageRequestPayload({
      model: 'gpt-image-2.5-flare',
      prompt: 'Studio product render',
      references: [],
      profile: gptProfile,
      params: { ...asyncParams, partialImages: 2 },
    })
    expect(gptPayload.async).toBe(true)
    expect(gptPayload.output_format).toBe('png')
    expect(gptPayload).not.toHaveProperty('stream')
    expect(gptPayload).not.toHaveProperty('partial_images')

    const seedreamProfile = resolveImageModelProfile('seedream-5.0-pro')
    const seedreamAsyncParams = createDefaultImageParams(
      seedreamProfile,
      undefined,
      'async'
    )
    const seedreamPayload = buildImageRequestPayload({
      model: 'seedream-5.0-pro',
      prompt: 'Editorial poster',
      references: [],
      profile: seedreamProfile,
      params: seedreamAsyncParams,
    })
    expect(seedreamPayload.async).toBe(true)
    expect(seedreamPayload.output_format).toBe('png')
    expect(seedreamPayload).not.toHaveProperty('stream')

    const seedreamLayerPayload = buildImageRequestPayload({
      model: 'seedream-5.0-pro',
      prompt: '',
      references: ['https://example.com/poster.png'],
      profile: seedreamProfile,
      params: { ...seedreamAsyncParams, layerDecomposition: true },
    })
    expect(seedreamLayerPayload).not.toHaveProperty('async')

    const syncedAsync = syncImageParamsFromJson(
      { model: 'gpt-image-2.5-flare', prompt: 'Hi', async: true },
      gptProfile,
      createDefaultImageParams(gptProfile)
    )
    expect(syncedAsync.asyncTask).toBe(true)
    expect(syncedAsync.stream).toBe(false)

    const syncedStream = syncImageParamsFromJson(
      { model: 'gpt-image-2.5-flare', prompt: 'Hi', stream: true },
      gptProfile,
      syncedAsync
    )
    expect(syncedStream.asyncTask).toBe(false)
    expect(syncedStream.stream).toBe(true)
  })

  it('normalizes pixel dimensions, resolves requested sizes, and detects batch pixel mismatches', () => {
    expect(normalizePixelSize(' 3808 × 1632 ')).toBe('3808x1632')
    expect(normalizePixelSize('auto')).toBeNull()
    expect(formatPixelSizeFromDimensions(1448, 1086)).toBe('1448x1086')
    expect(formatPixelSizeFromDimensions(0, 1086)).toBeUndefined()

    expect(
      getReturnedImagePixelSize({
        size: '3808x1632',
        measuredSize: '1448x1086',
      })
    ).toBe('1448x1086')
    expect(getReturnedImagePixelSize({ size: 'auto' })).toBeUndefined()

    const gpt26 = resolveImageModelProfile('gpt-image-2.6-flare')
    const gpt26Params = createDefaultImageParams(gpt26)
    expect(
      resolveRequestedImageSize({
        payload: { model: 'gpt-image-2.6-flare', size: '3808x1632' },
        profile: gpt26,
        params: gpt26Params,
        autoLabel: 'Auto',
      })
    ).toEqual({
      requestedPixelSize: '3808x1632',
      requestedLabel: '3808x1632',
    })
    expect(
      resolveRequestedImageSize({
        payload: { model: 'gpt-image-2.6-flare', size: 'auto' },
        profile: gpt26,
        params: gpt26Params,
        autoLabel: 'Auto',
      })
    ).toEqual({
      requestedLabel: 'auto',
    })

    const geminiProfile = resolveImageModelProfile('nano-banana-pro')
    const geminiParams = createDefaultImageParams(geminiProfile)
    expect(
      resolveRequestedImageSize({
        payload: {
          generationConfig: {
            imageConfig: { imageSize: '2K', aspectRatio: '16:9' },
          },
        },
        profile: geminiProfile,
        params: geminiParams,
        autoLabel: 'Auto',
      })
    ).toEqual({
      requestedPixelSize: '2752x1536',
      requestedLabel: '2752x1536',
    })

    expect(
      evaluateImageBatchPixelMismatch({
        items: [{ size: '3808x1632', measuredSize: '1448x1086' }],
        selectedIndex: 0,
        requestedPixelSize: '3808x1632',
        isLayerOutput: false,
      })
    ).toEqual({
      requestedPixelSize: '3808x1632',
      returnedPixelSizes: ['1448x1086'],
      activeReturnedPixelSize: '1448x1086',
      hasMismatch: true,
      activeMismatched: true,
      mismatchedReturnedPixelSizes: ['1448x1086'],
    })

    expect(
      evaluateImageBatchPixelMismatch({
        items: [{ size: '3808x1632' }, { size: '1448x1086' }],
        selectedIndex: 0,
        requestedPixelSize: '3808x1632',
        isLayerOutput: false,
      })
    ).toEqual({
      requestedPixelSize: '3808x1632',
      returnedPixelSizes: ['3808x1632', '1448x1086'],
      activeReturnedPixelSize: '3808x1632',
      hasMismatch: true,
      activeMismatched: false,
      mismatchedReturnedPixelSizes: ['1448x1086'],
    })

    expect(
      evaluateImageBatchPixelMismatch({
        items: [
          { zIndex: 0, size: '2048x1152' },
          { zIndex: 1, size: '820x160' },
        ],
        selectedIndex: 1,
        requestedPixelSize: '2048x1152',
        isLayerOutput: true,
      })
    ).toEqual({
      requestedPixelSize: '2048x1152',
      returnedPixelSizes: ['2048x1152'],
      activeReturnedPixelSize: '820x160',
      hasMismatch: false,
      activeMismatched: false,
      mismatchedReturnedPixelSizes: [],
    })
  })

  it('configures Nano Banana 3 official pixel dimensions, task payloads, JSON sync, and requested size resolution', () => {
    const nb3 = resolveImageModelProfile('gemini-nano-banana-3')
    expect(nb3.protocol).toBe('gemini-image')
    expect(nb3.isGeminiImage).toBe(true)
    expect(nb3.maxReferences).toBe(14)
    expect(nb3.resolutionTiers).toEqual(['1K', '2K', '4K', '8K'])
    expect(nb3.upscaleResolutionTiers).toEqual(['2K', '4K', '8K'])
    expect(nb3.outputFormats).toEqual(['png', 'jpeg'])
    expect(nb3.defaultOutputFormat).toBe('png')
    expect(nb3.backgroundOptions).toEqual(['auto', 'transparent', 'opaque'])
    expect(nb3.geminiImageTaskOptions).toEqual([
      'generate',
      'upscale',
      'svg_layering',
    ])
    expect(nb3.thinkingLevelOptions).toEqual(['minimal', 'medium', 'high'])
    expect(nb3.defaultThinkingLevel).toBe('medium')
    expect(nb3.supportsGeminiResponseModalities).toBe(false)
    expect(nb3.supportsIncludeThoughts).toBe(false)

    expect(resolveSizeFromSpec(nb3.sizeSpec, '1K', '16:9')).toBe('1344x756')
    expect(resolveSizeFromSpec(nb3.sizeSpec, '1K', '4:5')).toBe('895x1120')
    expect(resolveSizeFromSpec(nb3.sizeSpec, '2K', '3:4')).toBe('1752x2336')
    expect(resolveSizeFromSpec(nb3.sizeSpec, '4K', '21:9')).toBe('6122x2624')
    expect(resolveSizeFromSpec(nb3.sizeSpec, '8K', '1:1')).toBe('8192x8192')
    expect(resolveSizeFromSpec(nb3.sizeSpec, '8K', '16:9')).toBe('10880x6120')
    expect(resolveSizeFromSpec(nb3.sizeSpec, '8K', '9:16')).toBe('6120x10880')
    expect(resolveSizeFromSpec(nb3.sizeSpec, '8K', '8:1')).toBe('22528x2816')
    expect(resolveSizeFromSpec(nb3.sizeSpec, '8K', '4:5')).toBe('7268x9088')

    const defaults = createDefaultImageParams(nb3)
    expect(defaults.sizeTier).toBe('1K')
    expect(defaults.aspectRatio).toBe('auto')
    expect(defaults.outputFormat).toBe('png')
    expect(defaults.background).toBe('auto')
    expect(defaults.geminiImageTask).toBe('generate')
    expect(defaults.thinkingLevel).toBe('medium')

    const standardPayload = buildImageRequestPayload({
      model: 'gemini-nano-banana-3',
      prompt: 'Brass steampunk compass icon',
      references: [],
      profile: nb3,
      params: {
        ...defaults,
        sizeTier: '8K',
        aspectRatio: '16:9',
        background: 'transparent',
        thinkingLevel: 'high',
        webSearch: true,
        imageSearch: true,
      },
      useGeminiNative: true,
    })
    expect(standardPayload).toEqual({
      contents: [
        {
          role: 'user',
          parts: [{ text: 'Brass steampunk compass icon' }],
        },
      ],
      generationConfig: {
        responseModalities: ['IMAGE'],
        imageConfig: {
          imageSize: '8K',
          aspectRatio: '16:9',
          background: 'TRANSPARENT',
        },
        responseFormat: {
          image: {
            mimeType: 'IMAGE_PNG',
          },
        },
        thinkingConfig: {
          thinkingLevel: 'high',
        },
      },
      tools: [
        {
          googleSearch: {
            searchTypes: {
              imageSearch: {},
              webSearch: {},
            },
          },
        },
      ],
    })
    expect(
      resolveRequestedImageSize({
        payload: standardPayload,
        profile: nb3,
        params: { ...defaults, sizeTier: '8K', aspectRatio: '16:9' },
        autoLabel: 'Auto',
      })
    ).toEqual({
      requestedPixelSize: '10880x6120',
      requestedLabel: '10880x6120',
    })

    const upscalePayload = buildImageRequestPayload({
      model: 'gemini-nano-banana-3',
      prompt: 'Should be omitted in upscale mode',
      references: ['data:image/jpeg;base64,AAAA'],
      profile: nb3,
      params: {
        ...defaults,
        geminiImageTask: 'upscale',
        sizeTier: '1K',
        aspectRatio: '16:9',
        background: 'transparent',
        thinkingLevel: 'high',
        webSearch: true,
        imageSearch: true,
      },
      useGeminiNative: true,
    })
    expect(upscalePayload).toEqual({
      contents: [
        {
          role: 'user',
          parts: [{ inlineData: { mimeType: 'image/jpeg', data: 'AAAA' } }],
        },
      ],
      generationConfig: {
        responseModalities: ['IMAGE'],
        imageConfig: {
          task: 'UPSCALE',
          imageSize: '2K',
        },
        responseFormat: {
          image: {
            mimeType: 'IMAGE_PNG',
          },
        },
      },
    })
    expect(
      resolveRequestedImageSize({
        payload: upscalePayload,
        profile: nb3,
        params: { ...defaults, geminiImageTask: 'upscale', sizeTier: '2K' },
        autoLabel: 'Auto',
      })
    ).toEqual({
      requestedLabel: '2K',
    })

    const svgPayload = buildImageRequestPayload({
      model: 'gemini-nano-banana-3',
      prompt: 'Minimalist mid-century jazz poster',
      references: [],
      profile: nb3,
      params: {
        ...defaults,
        geminiImageTask: 'svg_layering',
        sizeTier: '2K',
        aspectRatio: '3:4',
        background: 'transparent',
        thinkingLevel: 'medium',
        webSearch: true,
        imageSearch: true,
      },
      useGeminiNative: true,
    })
    expect(svgPayload).toEqual({
      contents: [
        {
          role: 'user',
          parts: [{ text: 'Minimalist mid-century jazz poster' }],
        },
      ],
      generationConfig: {
        responseModalities: ['TEXT', 'IMAGE'],
        imageConfig: {
          task: 'SVG_LAYERING',
          imageSize: '2K',
          aspectRatio: '3:4',
        },
        thinkingConfig: {
          thinkingLevel: 'medium',
        },
      },
    })
    expect(
      resolveRequestedImageSize({
        payload: svgPayload,
        profile: nb3,
        params: {
          ...defaults,
          geminiImageTask: 'svg_layering',
          sizeTier: '2K',
          aspectRatio: '3:4',
        },
        autoLabel: 'Auto',
      })
    ).toEqual({
      requestedLabel: '2K · 3:4',
    })

    const syncedStandard = syncImageParamsFromJson(
      {
        generationConfig: {
          imageConfig: {
            imageSize: '8k',
            aspectRatio: '21:9',
            background: 'OPAQUE',
          },
          thinkingConfig: {
            thinkingLevel: 'MEDIUM',
          },
        },
      },
      nb3,
      defaults
    )
    expect(syncedStandard.geminiImageTask).toBe('generate')
    expect(syncedStandard.sizeTier).toBe('8K')
    expect(syncedStandard.aspectRatio).toBe('21:9')
    expect(syncedStandard.background).toBe('opaque')
    expect(syncedStandard.thinkingLevel).toBe('medium')

    const syncedUpscale = syncImageParamsFromJson(
      {
        generationConfig: {
          imageConfig: {
            task: 'UPSCALE',
            imageSize: '1K',
          },
        },
      },
      nb3,
      defaults
    )
    expect(syncedUpscale.geminiImageTask).toBe('upscale')
    expect(syncedUpscale.sizeTier).toBe('2K')

    const syncedSvg = syncImageParamsFromJson(
      {
        generationConfig: {
          imageConfig: {
            task: 'SVG_LAYERING',
            imageSize: '4k',
            aspectRatio: '3:4',
          },
        },
      },
      nb3,
      defaults
    )
    expect(syncedSvg.geminiImageTask).toBe('svg_layering')
    expect(syncedSvg.sizeTier).toBe('4K')
    expect(syncedSvg.aspectRatio).toBe('3:4')
  })

  it('builds and syncs Nano Banana 3 PNG/JPEG responseFormat across standard, transparent, upscale, and svg_layering tasks', () => {
    const nb3 = resolveImageModelProfile('gemini-nano-banana-3')
    const defaults = createDefaultImageParams(nb3)

    const jpegStandard = buildImageRequestPayload({
      model: 'gemini-nano-banana-3',
      prompt: 'Sunlit ceramic vase',
      references: [],
      profile: nb3,
      params: {
        ...defaults,
        sizeTier: '2K',
        aspectRatio: '4:3',
        outputFormat: 'jpeg',
        background: 'opaque',
      },
      useGeminiNative: true,
    })
    expect(jpegStandard.generationConfig).toMatchObject({
      imageConfig: {
        imageSize: '2K',
        aspectRatio: '4:3',
        background: 'OPAQUE',
      },
      responseFormat: {
        image: {
          mimeType: 'IMAGE_JPEG',
        },
      },
    })

    const transparentOverridesJpeg = buildImageRequestPayload({
      model: 'gemini-nano-banana-3',
      prompt: 'Isolated glass bottle',
      references: [],
      profile: nb3,
      params: {
        ...defaults,
        outputFormat: 'jpeg',
        background: 'transparent',
      },
      useGeminiNative: true,
    })
    expect(transparentOverridesJpeg.generationConfig).toMatchObject({
      imageConfig: {
        imageSize: '1K',
        background: 'TRANSPARENT',
      },
      responseFormat: {
        image: {
          mimeType: 'IMAGE_PNG',
        },
      },
    })

    const jpegUpscale = buildImageRequestPayload({
      model: 'gemini-nano-banana-3',
      prompt: '',
      references: ['data:image/png;base64,AAAA'],
      profile: nb3,
      params: {
        ...defaults,
        geminiImageTask: 'upscale',
        sizeTier: '4K',
        outputFormat: 'jpeg',
        background: 'transparent',
      },
      useGeminiNative: true,
    })
    expect(jpegUpscale.generationConfig).toEqual({
      responseModalities: ['IMAGE'],
      imageConfig: {
        task: 'UPSCALE',
        imageSize: '4K',
      },
      responseFormat: {
        image: {
          mimeType: 'IMAGE_JPEG',
        },
      },
    })

    const svgOmitsResponseFormat = buildImageRequestPayload({
      model: 'gemini-nano-banana-3',
      prompt: 'Layered Bauhaus poster',
      references: [],
      profile: nb3,
      params: {
        ...defaults,
        geminiImageTask: 'svg_layering',
        outputFormat: 'jpeg',
      },
      useGeminiNative: true,
    })
    expect(svgOmitsResponseFormat.generationConfig).not.toHaveProperty(
      'responseFormat'
    )

    const syncedCamelJpeg = syncImageParamsFromJson(
      {
        generationConfig: {
          imageConfig: { imageSize: '2K' },
          responseFormat: { image: { mimeType: 'IMAGE_JPEG' } },
        },
      },
      nb3,
      defaults
    )
    expect(syncedCamelJpeg.outputFormat).toBe('jpeg')

    const syncedSnakeJpeg = syncImageParamsFromJson(
      {
        generation_config: {
          image_config: { image_size: '2K' },
          response_format: { image: { mime_type: 'image/jpeg' } },
        },
      },
      nb3,
      defaults
    )
    expect(syncedSnakeJpeg.outputFormat).toBe('jpeg')

    const syncedShortPng = syncImageParamsFromJson(
      {
        generationConfig: {
          responseFormat: { image: { mimeType: 'png' } },
        },
      },
      nb3,
      { ...defaults, outputFormat: 'jpeg' }
    )
    expect(syncedShortPng.outputFormat).toBe('png')

    const syncedOmittedDefaultsPng = syncImageParamsFromJson(
      {
        generationConfig: {
          imageConfig: { imageSize: '4K' },
        },
      },
      nb3,
      { ...defaults, outputFormat: 'jpeg' }
    )
    expect(syncedOmittedDefaultsPng.outputFormat).toBe('png')

    const syncedTransparentNormalizesJpeg = syncImageParamsFromJson(
      {
        generationConfig: {
          imageConfig: {
            imageSize: '4K',
            background: 'TRANSPARENT',
          },
          responseFormat: {
            image: { mimeType: 'IMAGE_JPEG' },
          },
        },
      },
      nb3,
      defaults
    )
    expect(syncedTransparentNormalizesJpeg.background).toBe('transparent')
    expect(syncedTransparentNormalizesJpeg.outputFormat).toBe('png')

    const syncedUpscaleJpeg = syncImageParamsFromJson(
      {
        generationConfig: {
          imageConfig: {
            task: 'UPSCALE',
            imageSize: '4K',
          },
          responseFormat: {
            image: { mimeType: 'jpeg' },
          },
        },
      },
      nb3,
      { ...defaults, background: 'transparent', outputFormat: 'png' }
    )
    expect(syncedUpscaleJpeg.geminiImageTask).toBe('upscale')
    expect(syncedUpscaleJpeg.background).toBe('auto')
    expect(syncedUpscaleJpeg.outputFormat).toBe('jpeg')
  })
})

describe('Midjourney, FLUX, and MOSS Image profiles', () => {
  it('keeps V8.2 Fast unchanged and uses synchronous size/image only for the discount group', () => {
    const model = 'midjourney-v8.2'
    const profile = resolveImageModelProfile(model, '「生图」特惠')
    const params = createDefaultImageParams(profile, undefined, 'async')
    expect(profile.maxReferences).toBe(1)
    expect(profile.sizeSpec.aspectRatios).toEqual(['1:1', '16:9', '9:16'])
    expect(params.asyncTask).toBe(false)
    const image = 'data:image/png;base64,YQ=='
    const input = {
      model,
      prompt: '海'.repeat(1024),
      profile,
      references: [image],
      params,
    }
    const request = buildImageRequestPayload(input)
    expect(request).toEqual({
      model,
      prompt: input.prompt,
      n: 1,
      size: '1:1',
      image,
    })
    expect(parseEditedJsonPayload(JSON.stringify(request), profile).ok).toBe(
      true
    )
    const custom = buildImageRequestPayload({
      ...input,
      prompt: `${input.prompt} --ar 3:4`,
    })
    expect(custom).not.toHaveProperty('size')
    expect(custom.prompt).toBe(`${input.prompt} --ar 3:4`)
    for (const field of [
      custom,
      { n: 4 },
      { image: 'http://example.com/x' },
      { async: true },
      { custom_id: 'U1' },
    ]) {
      expect(
        parseEditedJsonPayload(
          JSON.stringify({ ...request, ...field }),
          profile
        ).ok
      ).toBe(false)
    }
    const fast = resolveImageModelProfile(model, '「生图」专线')
    expect(fast).toBe(resolveImageModelProfile(model))
    expect(
      buildImageRequestPayload({
        ...input,
        profile: fast,
        params: { ...params, asyncTask: true },
      })
    ).toMatchObject({
      model,
      images: [image],
      aspect_ratio: '1:1',
      async: true,
    })
  })

  it('round-trips Niji input and style images independently and rejects unsupported follow-ups and flags', () => {
    const model = 'midjourney-niji-8'
    const profile = resolveImageModelProfile(model)
    const params = createDefaultImageParams(profile, undefined, 'async')
    const references = Array.from(
      { length: 14 },
      (_, i) => `https://example.com/${i}.png`
    )
    const request = buildImageRequestPayload({
      model,
      prompt: '🌅'.repeat(1000),
      references,
      profile,
      params: {
        ...params,
        nijiStyle: 'raw',
        styleReferenceUrls: references.join('\n'),
      },
    })
    expect(request).toMatchObject({
      model,
      n: 1,
      input_images: references,
      sref: references,
      style: 'raw',
    })
    expect(request).not.toHaveProperty('async')
    expect(extractReferencesFromPayload(request)).toEqual(references)
    expect(syncImageParamsFromJson(request, profile, params)).toMatchObject({
      nijiStyle: 'raw',
      styleReferenceUrls: references.join('\n'),
    })
    expect(parseEditedJsonPayload(JSON.stringify(request), profile).ok).toBe(
      true
    )
    const tooMany = [...references, references[0]]
    for (const field of [
      { input_images: tooMany },
      { sref: tooMany },
      { style: 1 },
      { cref: 'x' },
      { oref: 'x' },
      { prompt: 'a --cref x' },
      { prompt: 'a --OREF=x' },
      { prompt: '画'.repeat(1001) },
      { task_id: 'U4' },
      { async: true },
      { n: 4 },
    ]) {
      expect(
        parseEditedJsonPayload(
          JSON.stringify({ ...request, ...field }),
          profile
        ).ok
      ).toBe(false)
    }
  })

  it('keeps V9-单张 synchronous even with a previous async preference', () => {
    const model = 'midjourney-v9-单张'
    const profile = resolveImageModelProfile(model)
    expect(profile).toMatchObject({
      family: model,
      maxPromptLength: 1000,
      maxReferences: 20,
      supportsAsync: false,
      supportsStream: false,
      resolutionTiers: [],
    })
    expect(profile.sizeSpec.aspectRatios).not.toContain('auto')
    const params = createDefaultImageParams(profile, undefined, 'async')
    expect(params.asyncTask).toBe(false)
    expect(
      syncImageParamsFromJson({ async: true }, profile, params).asyncTask
    ).toBe(false)
    expect(
      buildImageRequestPayload({
        model,
        prompt: 'A paper boat',
        references: ['https://example.com/ref.jpg'],
        profile,
        params: { ...params, asyncTask: true, sizeTier: '4k' },
      })
    ).toEqual({
      model,
      prompt: 'A paper boat',
      images: ['https://example.com/ref.jpg'],
      n: 1,
      aspect_ratio: '1:1',
      response_format: 'url',
    })
    const four = resolveImageModelProfile('midjourney-v9')
    expect(createDefaultImageParams(four, undefined, 'async').asyncTask).toBe(
      true
    )
  })

  it('uses the FLUX 3 default tier for obsolete presets and accepts both ratio aliases', () => {
    const profile = resolveImageModelProfile('flux-3-image')
    const defaults = createDefaultImageParams(profile, {
      imageSize: '768',
      quality: 'high',
    })
    expect(defaults.sizeTier).toBe('1k')
    for (const alias of ['aspectRatio', 'ratio']) {
      const params = syncImageParamsFromJson(
        { resolution: '4K', [alias]: '3:4' },
        profile,
        defaults
      )
      expect(
        buildImageRequestPayload({
          model: 'flux-3-image',
          prompt: 'A vase',
          references: [],
          profile,
          params,
        })
      ).toEqual({
        model: 'flux-3-image',
        prompt: 'A vase',
        resolution: '4k',
        aspect_ratio: '3:4',
        n: 1,
      })
    }
  })

  it('resolves profiles, builds exact flat payloads, and round-trips JSON cleanly', () => {
    const mj9 = resolveImageModelProfile('midjourney-v9')
    expect(mj9.protocol).toBe('midjourney')
    expect(mj9.referenceRoutingMode).toBe('always-generations')
    expect(mj9.maxReferences).toBe(5)
    expect(mj9.resolutionTiers).toEqual([])
    expect(
      buildImageRequestPayload({
        model: 'midjourney-v9',
        prompt: 'Minimalist concrete courtyard',
        references: ['https://cdn.example.com/ref.png'],
        profile: mj9,
        params: { ...createDefaultImageParams(mj9), aspectRatio: '16:9' },
      })
    ).toEqual({
      model: 'midjourney-v9',
      prompt: 'Minimalist concrete courtyard',
      aspect_ratio: '16:9',
      n: 1,
      images: ['https://cdn.example.com/ref.png'],
      response_format: 'url',
    })

    const mj94k = resolveImageModelProfile('midjourney-v9-4k')
    expect(mj94k.resolutionTiers).toEqual(['4k'])
    const mj94kPayload = buildImageRequestPayload({
      model: 'midjourney-v9-4k',
      prompt: 'Alpine ridge at dawn',
      references: [],
      profile: mj94k,
      params: createDefaultImageParams(mj94k),
    })
    expect(mj94kPayload).toMatchObject({
      model: 'midjourney-v9-4k',
      resolution: '4k',
      n: 1,
    })

    const flux3 = resolveImageModelProfile('flux-3-image')
    expect(flux3.protocol).toBe('flux')
    expect(flux3.maxReferences).toBe(0)
    const flux3Params = {
      ...createDefaultImageParams(flux3),
      sizeTier: '2k',
      aspectRatio: '16:9' as const,
    }
    const flux3Payload = buildImageRequestPayload({
      model: 'flux-3-image',
      prompt: 'Ceramic vase product shot',
      references: [],
      profile: flux3,
      params: flux3Params,
    })
    expect(flux3Payload).toEqual({
      model: 'flux-3-image',
      prompt: 'Ceramic vase product shot',
      resolution: '2k',
      aspect_ratio: '16:9',
      n: 1,
    })
    expect('size' in flux3Payload).toBe(false)
    const syncedFlux3 = syncImageParamsFromJson(
      { resolution: '4k', aspect_ratio: '9:16' },
      flux3,
      createDefaultImageParams(flux3)
    )
    expect(syncedFlux3.sizeTier).toBe('4k')
    expect(syncedFlux3.aspectRatio).toBe('9:16')

    const flux2 = resolveImageModelProfile('flux-2-pro')
    expect(flux2.referenceRoutingMode).toBe('always-generations')
    expect(flux2.maxReferences).toBe(6)
    const flux2Payload = buildImageRequestPayload({
      model: 'flux-2-pro',
      prompt: 'Glass bottle on travertine',
      references: ['https://cdn.example.com/bottle.png'],
      profile: flux2,
      params: { ...createDefaultImageParams(flux2), aspectRatio: '4:3' },
    })
    expect(flux2Payload).toEqual({
      model: 'flux-2-pro',
      prompt: 'Glass bottle on travertine',
      size: '4:3',
      n: 1,
      image: 'https://cdn.example.com/bottle.png',
      response_format: 'url',
    })
    const syncedFlux2 = syncImageParamsFromJson(
      { size: '16:9' },
      flux2,
      createDefaultImageParams(flux2)
    )
    expect(syncedFlux2.aspectRatio).toBe('16:9')

    const moss = resolveImageModelProfile('moss-image-sft-1.0')
    expect(moss.protocol).toBe('moss-image')
    expect(moss.supportsPromptEnhance).toBe(true)
    expect(moss.supportsResponseFormat).toBe(false)
    const mossPayload = buildImageRequestPayload({
      model: 'moss-image-sft-1.0',
      prompt: 'Editorial Chinese poster typography',
      references: [],
      profile: moss,
      params: {
        ...createDefaultImageParams(moss),
        pixelSize: '2048x1152',
        promptEnhance: true,
      },
    })
    expect(mossPayload).toEqual({
      model: 'moss-image-sft-1.0',
      prompt: 'Editorial Chinese poster typography',
      size: '2048x1152',
      n: 1,
      prompt_enhance: true,
    })
    const syncedMoss = syncImageParamsFromJson(
      { size: '1024x768', prompt_enhance: true },
      moss,
      createDefaultImageParams(moss)
    )
    expect(syncedMoss.pixelSize).toBe('1024x768')
    expect(syncedMoss.promptEnhance).toBe(true)
  })
})
