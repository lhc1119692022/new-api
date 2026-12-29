import type { TFunction } from 'i18next'
import { describe, expect, it } from 'vitest'

import type { PricingModel } from '@/features/pricing/types'

import {
  resolveComparisonContextWindow,
  resolveComparisonFacts,
  resolveComparisonFormats,
} from '../comparison-metadata'
import { resolveImageModelProfile } from '../image-model-params'

const identityT = ((key: string) => key) as unknown as TFunction

function makeModel(overrides: Partial<PricingModel>): PricingModel {
  return {
    id: 1,
    model_name: 'test-model',
    quota_type: 0,
    model_ratio: 1,
    completion_ratio: 1,
    enable_groups: ['default'],
    ...overrides,
  }
}

describe('Playground comparison metadata auto-recognition', () => {
  it('displays the shared image specification when only sales groups and order differ', () => {
    const model = makeModel({
      model_name: 'gpt-image-2.6-flare',
      enable_groups: ['standard', 'premium'],
      group_ratio: { standard: 0.5, premium: 2 },
      model_contract: {
        version: 'v1',
        variants: ['standard', 'premium'].map((group, i) => ({
          group,
          variant_id: `variant-${i}`,
          summary: group,
          category: 'image',
          protocol: 'openai-images',
          endpoints: ['image-generation', 'image-edits'],
          capabilities: {
            modes: i ? ['image', 'text'] : ['text', 'image'],
            max_images: 2,
          },
        })),
      },
    })
    const [inputs, outputs, tasks] = resolveComparisonFacts(model, 'image', {
      t: identityT,
    })
    expect(inputs).toBe('Text · Image')
    expect(outputs).toContain('PNG')
    expect(tasks).toContain('Text to Image · Image to image')
    const first = model.model_contract?.variants[0]
    if (!first) throw new Error('Expected the standard image offer')
    first.capabilities.max_images = 0
    expect(resolveComparisonFacts(model, 'image', { t: identityT })[2]).toBe(
      'Partially available'
    )
  })

  it.each(['catalog-photo', 'gpt-image-2.6-flare'])(
    'describes a v2 image offer without borrowing the controls of %s',
    (model_name) => {
      const model = makeModel({
        model_name,
        model_contract: {
          spec_version: 2,
          version: 'image',
          variants: [
            {
              group: 'default',
              category: 'image',
              protocol: 'openai-images',
              endpoints: ['image-generation'],
              capabilities: { modes: ['text'], output_formats: ['webp'] },
            },
          ],
        },
      })
      expect(resolveComparisonFacts(model, 'image', { t: identityT })).toEqual([
        'Text',
        'Image (WEBP)',
        'Text to Image',
      ])
    }
  )

  it('does not split a public standard video contract solely by private encoders', () => {
    const model = makeModel({
      model_name: 'clip',
      model_contract: {
        spec_version: 2,
        version: 'v2',
        variants: ['flat-media', 'multishot'].map((video_profile) => ({
          group: video_profile,
          category: 'video',
          protocol: 'video-api',
          endpoints: ['openai-video'],
          video_profile,
          capabilities: { modes: ['text'], resolutions: ['720p'], durations: [5] },
        })),
      },
    })
    expect(resolveComparisonFacts(model, 'video', { t: identityT })[2]).not.toBe('Partially available')
  })

  it('keeps speech facts separate from specialist audio tools', () => {
    const specialist = makeModel({
      output_modalities: ['audio'],
      model_contract: {
        version: 'rev',
        variants: [
          {
            category: 'audio',
            group: 'shared',
            protocol: 'audio-speech',
            native_only: true,
            endpoints: ['music-generation'],
            capabilities: {},
          },
        ],
      },
    })
    expect(
      resolveComparisonFacts(specialist, 'audio', { t: identityT })[2]
    ).not.toContain('Text to speech')
  })

  it('describes both modes of one video offer rather than marking it partially available', () => {
    const model = makeModel({
      model_name: 'alias-video',
      input_modalities: ['text'],
      model_contract: {
        version: 'v1',
        variants: ['text', 'image'].map((mode) => ({
          group: 'default',
          category: 'video',
          protocol: 'video-api',
          video_profile: 'flat-media',
          endpoints: ['openai-video'],
          capabilities: {
            modes: [mode],
            max_images: mode === 'image' ? 1 : 0,
            native_audio: false,
            resolutions: ['720p'],
            durations: mode === 'image' ? [4] : [8],
          },
        })),
      },
    })
    const [inputs, outputs, tasks] = resolveComparisonFacts(model, 'video', {
      t: identityT,
    })
    expect(inputs).toBe('Text · Image')
    expect(outputs).toBe('Video (720p)')
    expect(tasks).toContain('Text to Video · Image to Video')
  })

  it.each([0, 1])(
    'respects max_images=%i over stale image endpoints and input modalities',
    (max_images) => {
      const endpoints = ['image-generation', 'image-edits']
      const model = makeModel({
        model_name: 'gpt-image-2.6-flare',
        input_modalities: ['text', 'image'],
        output_modalities: ['image'],
        supported_endpoint_types: endpoints,
        model_contract: {
          version: 'v1',
          variants: [
            {
              category: 'image',
              protocol: 'openai-images',
              group: 'default',
              endpoints,
              capabilities: {
                max_images,
                modes: max_images ? ['text', 'image'] : ['text'],
              },
            },
          ],
        },
      })
      const [inputs, , tasks] = resolveComparisonFacts(model, 'image', {
        t: identityT,
      })
      expect(inputs).toBe(max_images ? 'Text · Image' : 'Text')
      expect(tasks?.includes('Image to image')).toBe(Boolean(max_images))
      expect(resolveComparisonFormats(model, 'image', {})).toBe(
        max_images ? 'Images · Image edits' : 'Images'
      )
    }
  )

  it('derives image inputs, outputs, capabilities, and clean request formats for gpt-image families even without backend modality fields', () => {
    const pollutedEndpoints = [
      'image-generation',
      'openai',
      'openai-response',
      'openai-response-compact',
      'anthropic',
      'gemini',
      'openai-alpha-search',
      'image-edits',
    ]
    const endpointMap = {
      'openai-alpha-search': { path: '/v1/alpha/search' },
      'image-edits': { path: '/v1/images/edits' },
    }
    const sunburst26 = makeModel({
      model_name: 'gpt-image-2.6-sunburst',
      supported_endpoint_types: pollutedEndpoints,
      image_delivery_mode: 'async',
    })
    const flare25 = makeModel({
      model_name: 'gpt-image-2.5-flare',
      supported_endpoint_types: pollutedEndpoints,
    })

    expect(
      resolveComparisonFacts(sunburst26, 'image', {
        t: identityT,
        locale: 'en-US',
      })
    ).toEqual([
      'Text · Image',
      'Image (PNG / JPEG / WEBP / GIF / SVG)',
      'Text to Image · Image to image · Background alpha · Streaming · GIF · SVG · Async task',
    ])
    expect(
      resolveComparisonFacts(flare25, 'image', {
        t: identityT,
        locale: 'en-US',
      })
    ).toEqual([
      'Text · Image',
      'Image (PNG / JPEG / WEBP)',
      'Text to Image · Image to image · Background alpha · Streaming',
    ])
    expect(resolveComparisonFormats(sunburst26, 'image', endpointMap)).toBe(
      'Images · Image edits'
    )
    expect(resolveComparisonFormats(flare25, 'image', endpointMap)).toBe(
      'Images · Image edits'
    )
  })

  it('differentiates seedream, nano-banana, dall-e-3, and generic image models accurately', () => {
    const seedream = makeModel({
      model_name: 'seedream-5.5',
      supported_endpoint_types: ['image-generation', 'image-edits'],
    })
    const nanoBanana = makeModel({
      model_name: 'nano-banana-2',
      supported_endpoint_types: [
        'gemini',
        'openai',
        'anthropic',
        'image-generation',
      ],
    })
    const dalle3 = makeModel({
      model_name: 'dall-e-3',
      supported_endpoint_types: ['image-generation'],
    })
    const unknownImage = makeModel({
      model_name: 'custom/studio-painter',
      supported_endpoint_types: ['image-generation'],
    })

    expect(
      resolveComparisonFacts(seedream, 'image', {
        t: identityT,
        locale: 'en-US',
      })
    ).toEqual([
      'Text · Image',
      'Image (PNG / JPEG)',
      'Text to Image · Image to image · Layer decomposition · Background alpha',
    ])
    expect(
      resolveComparisonFacts(nanoBanana, 'image', {
        t: identityT,
        locale: 'en-US',
      })
    ).toEqual([
      'Text · Image',
      'Image (512px / 1K / 2K / 4K)',
      'Text to Image · Image to image · Web search · Image search',
    ])
    expect(resolveComparisonFormats(nanoBanana, 'image', {})).toBe(
      'generateContent · Images'
    )
    const nanoBanana3 = makeModel({
      model_name: 'gemini-nano-banana-3',
      supported_endpoint_types: ['gemini', 'openai'],
    })
    expect(
      resolveImageModelProfile('gemini-nano-banana-3').outputFormats
    ).toEqual(['png', 'jpeg'])
    expect(
      resolveComparisonFacts(nanoBanana3, 'image', {
        t: identityT,
        locale: 'en-US',
      })
    ).toEqual([
      'Text · Image',
      'Image (1K / 2K / 4K / 8K)',
      'Text to Image · Image to image · Background alpha · Direct upscale · Layered SVG · Web search · Image search',
    ])
    expect(resolveComparisonFormats(nanoBanana3, 'image', {})).toBe(
      'generateContent'
    )
    expect(
      resolveComparisonFacts(dalle3, 'image', {
        t: identityT,
        locale: 'en-US',
      })
    ).toEqual(['Text', 'Image', 'Text to Image'])
    expect(
      resolveComparisonFacts(unknownImage, 'image', {
        t: identityT,
        locale: 'en-US',
      })
    ).toEqual(['Text', 'Image', 'Text to Image'])
  })

  it('derives video facts and filters non-video endpoints while avoiding fabricated specs for generic models', () => {
    const seedance = makeModel({
      model_name: 'seedance-2.5',
      supported_endpoint_types: ['openai', 'anthropic', 'openai-video'],
    })
    const genericVideo = makeModel({
      model_name: 'custom/video-maker',
      supported_endpoint_types: ['openai-video'],
    })

    const seedanceFacts = resolveComparisonFacts(seedance, 'video', {
      t: identityT,
      locale: 'en-US',
    })
    expect(seedanceFacts[0]).toContain('Text')
    expect(seedanceFacts[0]).toContain('Image')
    expect(seedanceFacts[1]).toContain('Video')
    expect(seedanceFacts[1]).toContain('1080p')
    expect(seedanceFacts[2]).toContain('Text to Video')
    expect(seedanceFacts[2]).toContain('Image to Video')
    expect(resolveComparisonFormats(seedance, 'video', {})).toBe('Videos')

    expect(
      resolveComparisonFacts(genericVideo, 'video', {
        t: identityT,
        locale: 'en-US',
      })
    ).toEqual(['Text', 'Video', 'Text to Video'])
  })

  it('parses chat context window tags when context_length is absent and ignores image resolution tags', () => {
    expect(
      resolveComparisonContextWindow(
        makeModel({ tags: '推理,1M,@mr:catalog:v1=text' }),
        'en-US'
      )
    ).toBe('1M')
    expect(
      resolveComparisonContextWindow(
        makeModel({ tags: '200K 上下文,低延迟' }),
        'en-US'
      )
    ).toBe('200K')
    expect(
      resolveComparisonContextWindow(makeModel({ tags: '4K,2K' }), 'en-US')
    ).toBeUndefined()
    expect(
      resolveComparisonContextWindow(
        makeModel({ context_length: 98304, tags: '128K' }),
        'en-US'
      )
    ).toBe('98,304')
  })
})
