import { expect, it } from 'vitest'

import type { PricingModel } from '@/features/pricing/types'

import {
  buildDocMarkdown,
  buildDocsModelFamilies,
  buildModelDocArticle,
  buildStaticDocs,
} from '../data/docs-data'
import {
  parseDocsConfig,
  resolveDocsExampleModels,
  serializeDocsConfig,
} from '../lib/docs-config'
import { parseDocsContractDraft } from '../lib/docs-contract'

it('exports China client instructions with the selected route and a single version prefix', () => {
  const routes = [
    {
      label: '上海',
      url: 'https://example.test/gateway/v1/',
      scene: 'test',
      isDefault: true,
    },
  ]
  const docs = buildStaticDocs('https://unused.test', { apiEntries: routes })
  for (const id of ['client-workbuddy', 'client-qoder']) {
    const article = docs.find((doc) => doc.id === id)
    if (!article) throw new Error(id)
    expect(article.sidebarGroup).toBe('应用接入')
    const text = buildDocMarkdown(article, routes)
    expect(text).toContain('https://example.test/gateway/v1')
    expect(text).not.toMatch(/\/v1\/v1|unused\.test|sk-/)
    if (id === 'client-qoder') {
      expect(text).toContain('Responses API')
      expect(text).toContain('Chat Completions API')
      expect(text).toContain('Anthropic Compatible')
      expect(text).toContain('可能产生费用')
    } else {
      expect(text).toContain('https://example.test/gateway/v1/chat/completions')
    }
  }
})

it.each(['/v1/', '/v1beta/', '/v1/messages', ''])(
  'exports the four Harness desktop provider bases for a route ending in %s',
  (suffix) => {
    const routes = [
      {
        label: 'Route',
        url: `https://example.test/gateway${suffix}`,
        scene: 'test',
        isDefault: true,
      },
    ]
    const article = buildStaticDocs('https://unused.test', {
      apiEntries: routes,
    }).find((doc) => doc.id === 'client-deepseek-harness')
    if (!article) throw new Error('Missing DeepSeek Harness desktop guide')
    expect(article.sidebarGroup).toBe('应用接入')
    const text = buildDocMarkdown(article, routes)
    expect(text).toContain(
      '| OpenAI Chat Completions | https://example.test/gateway/v1 |'
    )
    expect(text).toContain(
      '| OpenAI Responses | https://example.test/gateway/v1 |'
    )
    expect(text).toContain(
      '| Anthropic Messages | https://example.test/gateway |'
    )
    expect(text).toContain(
      '| Gemini API | https://example.test/gateway/v1beta |'
    )
    expect(text.indexOf('| OpenAI Responses |')).toBeLessThan(
      text.indexOf('| OpenAI Chat Completions |')
    )
    expect(text).toContain('默认优先选择 OpenAI Responses')
    expect(text).toContain('自定义模型 API')
    expect(text).toContain('至少一个')
    expect(text).not.toMatch(/\/v1\/v1|unused\.test|sk-|\b(?:CLI|dsh)\b/i)
  }
)

it.each(['contract', 'catalog'])(
  'prefers Responses in text model examples when %s lists Chat first',
  (source) => {
    const model: PricingModel = {
      id: 1,
      model_name: 'text-alias',
      quota_type: 0,
      model_ratio: 1,
      completion_ratio: 1,
      enable_groups: ['default'],
      supported_endpoint_types: ['openai', 'openai-response'],
    }
    if (source === 'contract') {
      model.model_contract = {
        version: 'rev',
        variants: [
          {
            group: 'default',
            category: 'text',
            protocol: 'chatCompletions',
            endpoints: ['openai'],
            capabilities: {},
          },
          {
            group: 'default',
            category: 'text',
            protocol: 'responses',
            endpoints: ['openai-response'],
            capabilities: {},
          },
        ],
      }
    }
    const article = buildModelDocArticle(
      model.model_name,
      'https://example.test/v1',
      buildDocsModelFamilies([model])[0],
      model
    )
    expect(article.urlValue).toBe('https://example.test/v1/responses')
    expect(article.snippets.curl).toContain('https://example.test/v1/responses')
    expect(JSON.parse(article.snippets.json)).toHaveProperty('input')
    expect(JSON.parse(article.snippets.json)).not.toHaveProperty('messages')
  }
)

it.each([
  {
    protocols: ['chatCompletions'],
    path: '/v1/chat/completions',
    field: 'messages',
  },
  {
    protocols: ['messages', 'chatCompletions', 'responses'],
    path: '/v1/messages',
    field: 'messages',
  },
  {
    protocols: ['gemini', 'chatCompletions', 'responses'],
    path: '/v1beta/models/text-alias:generateContent',
    field: 'contents',
  },
] as const)(
  'preserves the native or Chat-only model example for $path',
  ({ protocols, path, field }) => {
    const model: PricingModel = {
      id: 1,
      model_name: 'text-alias',
      quota_type: 0,
      model_ratio: 1,
      completion_ratio: 1,
      enable_groups: ['default'],
      supported_endpoint_types: ['openai', 'openai-response'],
      model_contract: {
        version: 'rev',
        variants: protocols.map((protocol) => ({
          category: 'text',
          group: 'default',
          protocol,
          endpoints: [],
          capabilities: {},
        })),
      },
    }
    const article = buildModelDocArticle(
      model.model_name,
      'https://example.test/v1',
      buildDocsModelFamilies([model])[0],
      model
    )
    expect(article.urlValue).toBe(`https://example.test${path}`)
    expect(JSON.parse(article.snippets.json)).toHaveProperty(field)
  }
)

it('keeps one override per model and refuses malformed declarations or duplicate selectors', () => {
  const item = {
    model_id: 'shared',
    capabilities: {
      durations: [5, 10],
      min_images: 0,
      max_images: 0,
      min_audios: 0,
      audio_required: false,
      watermark: false,
      custom_pixels: false,
    },
    variants: [
      { group: 'a', summary: 'Group A', capabilities: { custom_pixels: true } },
      {
        group: 'a',
        protocol: 'video-api',
        channel_id: 3,
        capabilities: {
          min_images: 1,
          min_audios: 1,
          native_audio: true,
          audio_required: true,
        },
      },
    ],
  }
  const parsed = parseDocsConfig({ model_overrides: [item, item] })
  expect(JSON.parse(serializeDocsConfig(parsed))).toEqual({
    model_overrides: [item],
  })
  for (const raw of [
    '{',
    '{"variants":[{}]}',
    '{"variants":[{"channel_id":-1}]}',
    '{"variants":[{"protocol":"unknown"}]}',
    '{"capabilities":{"native_audio":1}}',
    '{"capabilities":{"custom_pixels":"false"}}',
    '{"capabilities":{"max_images":-1}}',
    '{"capabilities":{"min_images":-1}}',
    '{"capabilities":{"min_audios":151}}',
    '{"capabilities":{"min_images":2,"max_images":1}}',
    '{"capabilities":{"min_audios":1,"max_audios":0}}',
    '{"capabilities":{"min_images":1,"min_audios":1,"max_references":1}}',
    '{"capabilities":{"audio_required":"false"}}',
    '{"capabilities":{"native_audio":false,"audio_required":true}}',
    '{"capabilities":{"durations":[0]}}',
    '{"variants":[{"protocol":"messages"},{"protocol":"messages"}]}',
  ]) {
    expect(parseDocsContractDraft(raw).value).toBeUndefined()
  }
})

it('checks overlaps on save without losing stored selectors on read', () => {
  const variants = [
    { group: 'a', capabilities: { min_images: 1 } },
    { protocol: 'openai-images', capabilities: { max_images: 0 } },
  ]
  const parse = (rows: unknown[]) =>
    parseDocsContractDraft(JSON.stringify({ variants: rows }))
  expect(parse(variants).error).toBe('Invalid parameters')
  expect(parse([...variants].reverse()).error).toBe('Invalid parameters')
  expect(
    parse([
      ...variants,
      {
        group: 'a',
        protocol: 'openai-images',
        capabilities: { max_images: 1 },
      },
    ]).error
  ).toBeUndefined()
  expect(
    parse([variants[0], { group: 'b', capabilities: { max_images: 0 } }]).error
  ).toBeUndefined()
  expect(
    parseDocsConfig({ model_overrides: [{ model_id: 'm', variants }] })
      .model_overrides?.[0]?.variants
  ).toEqual(variants)
})

it.each(['midjourney-v8.2-特惠', 'midjourney-v8.2'])(
  'documents one Midjourney specification for %s without group switching',
  (name) => {
    const discount = name.endsWith('特惠')
    const model: PricingModel = {
      id: 1,
      quota_type: 1,
      model_ratio: 1,
      completion_ratio: 1,
      model_name: name,
      enable_groups: ['first', 'second'],
      model_contract: {
        version: 'rev',
        spec_version: 2,
        variants: ['first', 'second'].map((group) => ({
          category: 'image',
          protocol: 'openai-images',
          group,
          variant_id: group,
          endpoints: ['image-generation'],
          capabilities: {
            image_profile: name,
            modes: ['text', 'image'],
            max_images: discount ? 1 : 5,
            max_prompt_length: discount ? 1024 : 4000,
            max_outputs: 1,
            aspect_ratios: discount ? ['1:1', '16:9', '9:16'] : ['1:1', '4:3'],
            default_aspect_ratio: '1:1',
          },
        })),
      },
    }
    const article = buildModelDocArticle(
      name,
      'https://example.com',
      buildDocsModelFamilies([model])[0],
      model
    )
    const markdown = buildDocMarkdown(article)
    expect(markdown).not.toContain('使用密钥分组选择线路')
    expect(markdown).not.toContain('Partially available')
    expect(markdown).toContain(`max_prompt_length: ${discount ? 1024 : 4000}`)
    expect(markdown).not.toContain(discount ? '4000' : '1024')
    expect(article.endpoints).toHaveLength(discount ? 1 : 2)
    expect(JSON.parse(article.snippets.json)).toMatchObject({
      model: name,
      [discount ? 'size' : 'aspect_ratio']: '1:1',
      n: 1,
    })
    expect(JSON.parse(article.responseJson ?? '').data).toHaveLength(4)
  }
)

it('publishes the shared contract defaults and the actual image example instead of examples guessed from a legacy ID', () => {
  const model = {
    model_name: 'midjourney-v8.2',
    enable_groups: ['standard'],
    model_contract: {
      version: 'rev',
      spec_version: 2,
      variants: [
        {
          group: 'standard',
          category: 'image',
          protocol: 'openai-images',
          endpoints: ['image-generation'],
          capabilities: {
            image_profile: 'gpt-image-2.6',
            max_images: 0,
            modes: ['text'],
            aspect_ratios: ['4:3'],
            resolutions: ['2K'],
            qualities: ['low', 'high'],
            default_quality: 'high',
            output_formats: ['webp'],
            max_outputs: 2,
          },
        },
      ],
    },
  } as PricingModel
  const article = buildModelDocArticle(
    model.model_name,
    'https://example.com',
    buildDocsModelFamilies([model])[0],
    model
  )
  const markdown = buildDocMarkdown(article)
  expect(markdown).toContain('default_quality: high')
  expect(markdown).toContain('max_outputs: 2')
  expect(markdown).not.toContain('4 张候选图')
  expect(JSON.parse(article.snippets.json)).toMatchObject({
    model: 'midjourney-v8.2',
    size: '2048x1536',
    quality: 'high',
    output_format: 'webp',
  })
  expect(article.endpoints).toHaveLength(1)
})

it.each([
  {
    image_profile: 'seedream-5.5',
    reference_image_price: 0.04,
    free_reference_images: 0,
    low: 0.095,
    high: 0.165,
  },
  {
    image_profile: 'seedream-5.0-pro',
    reference_image_price: 0.015,
    free_reference_images: 1,
    low: 0.22,
    high: 0.43,
  },
])(
  'documents batch, reference and layer costs for $image_profile from the selected contract, not the alias',
  ({
    image_profile,
    reference_image_price,
    free_reference_images,
    low,
    high,
  }) => {
    const model: PricingModel = {
      id: 7,
      model_name: 'image-alias',
      quota_type: 0,
      model_ratio: 0,
      completion_ratio: 0,
      enable_groups: ['standard'],
      billing_mode: 'tiered_expr',
      billing_expr: `(param("size") in ["1K","1k","1024x1024"] ? tier("1k", fixed(${low})) : tier("2k", fixed(${high}))) * image_count`,
      model_contract: {
        version: 'image',
        spec_version: 2,
        variants: [
          {
            group: 'standard',
            category: 'image',
            protocol: 'openai-images',
            endpoints: ['image-generation'],
            capabilities: {
              image_profile,
              max_images: 14,
              max_outputs: 16,
              max_layers: 30,
              mask: false,
              sequential_generation: false,
              output_formats: ['png'],
              watermark: false,
              reference_route: 'always-generations',
              resolutions: ['1K', '1.5K', '2K'],
              default_resolution: '2K',
              min_pixels: 921600,
              max_pixels: 4624220,
              reference_image_price,
              free_reference_images,
            },
          },
        ],
      },
    }
    const article = buildModelDocArticle(
      model.model_name,
      'https://example.com',
      buildDocsModelFamilies([model])[0],
      model
    )
    const markdown = buildDocMarkdown(article)
    expect(JSON.parse(article.snippets.json)).toMatchObject({
      model: 'image-alias',
      size: '2K',
      n: 1,
    })
    for (const value of [
      '1–16',
      '2–30',
      'layer_decomposition_options.max_images',
      'max_pixels: 4624220',
      'mask: false',
      'sequential_generation: false',
      `free_reference_images: ${free_reference_images}`,
      `reference_image_price: ${reference_image_price}`,
      `$${low}`,
      `$${high}`,
    ]) {
      expect(markdown).toContain(value)
    }
    expect(markdown).not.toContain('需要 4 张请提交 4 次请求')
  }
)

it('uses an unnamed v2 image contract in the model and overview examples', () => {
  const name = 'midjourney-v8.2'
  const model: PricingModel = {
    id: 1,
    model_name: name,
    quota_type: 1,
    model_ratio: 1,
    completion_ratio: 1,
    enable_groups: ['default'],
    model_contract: {
      version: 'image',
      spec_version: 2,
      variants: [
        {
          group: 'default',
          category: 'image',
          protocol: 'openai-images',
          endpoints: ['image-generation'],
          capabilities: {
            modes: ['text'],
            max_images: 0,
            qualities: ['low', 'high'],
            default_quality: 'high',
          },
        },
      ],
    },
  }
  const article = buildModelDocArticle(
    name,
    'https://example.com',
    buildDocsModelFamilies([model])[0],
    model
  )
  const guide = buildStaticDocs('https://example.com', {
    imageModel: model,
    exampleModels: resolveDocsExampleModels([model], { image: name }),
  }).find((item) => item.id === 'task-media-ops')
  expect(JSON.parse(article.snippets.json)).toEqual({
    model: name,
    prompt: expect.any(String),
    quality: 'high',
    n: 1,
  })
  expect(guide?.snippets.json).toBe(article.snippets.json)
  expect(article.endpoints).toHaveLength(1)
  expect(buildDocMarkdown(article)).not.toContain('4 张候选图')
})

it.each(['midjourney-v8.2', 'midjourney-v9'])(
  'documents only permitted data URLs for an inline %s contract',
  (image_profile) => {
    const name = 'example-alias'
    const capabilities = {
      image_profile,
      max_images: 4,
      max_outputs: 1,
      reference_input: 'inline-image' as const,
      max_reference_bytes: 8388608,
      reference_route: 'always-generations' as const,
    }
    const model: PricingModel = {
      id: 1,
      model_name: name,
      quota_type: 1,
      model_ratio: 1,
      completion_ratio: 1,
      enable_groups: ['default'],
      model_contract: {
        version: 'image',
        spec_version: 2,
        variants: [
          {
            group: 'default',
            category: 'image',
            protocol: 'openai-images',
            endpoints: ['image-generation'],
            capabilities,
          },
        ],
      },
    }
    const article = buildModelDocArticle(
      name,
      'https://example.com',
      buildDocsModelFamilies([model])[0],
      model
    )
    const markdown = buildDocMarkdown(article)
    expect(markdown).toContain('reference_input: inline-image')
    expect(markdown).toContain('PNG / JPEG / WebP')
    expect(markdown).toContain('max_reference_bytes: 8388608')
    expect(markdown).not.toContain('「生图」专线')
    const { images } = JSON.parse(article.snippets.json)
    expect(images).toEqual([expect.stringMatching(/^data:image\/png;base64,/u)])
    for (const sample of Object.values(article.snippets)) {
      expect(sample).toContain(images[0])
      expect(sample).not.toContain('https://example.com/input')
    }
  }
)

it('keeps specialist audio documents without projecting them as general speech examples', () => {
  const base = {
    tags: '@mr:catalog:v1=audio',
    enable_groups: ['default'],
    quota_type: 1,
    model_ratio: 1,
    completion_ratio: 1,
  }
  const music: PricingModel = {
    ...base,
    id: 1,
    model_name: 'suno-v6',
    model_contract: { version: 'rev', variants: [] },
    supported_endpoint_types: ['openai'],
  }
  const speech: PricingModel = {
    ...base,
    id: 2,
    model_name: 'ordinary-speech',
    supported_endpoint_types: ['audio-speech'],
  }
  const family = buildDocsModelFamilies([music])[0]
  const article = buildModelDocArticle(
    music.model_name,
    'https://example.com',
    family,
    music
  )
  expect(article.urlValue).toContain('/v1/chat/completions')
  expect(article.snippets.curl).not.toContain('/v1/audio/speech')
  expect(buildDocMarkdown(article)).not.toContain('Playground')
  expect(resolveDocsExampleModels([speech, music]).audio).toBe(
    'ordinary-speech'
  )
})

it('keeps the transcription endpoint and examples for a specialist alias without advertising speech generation', () => {
  const model: PricingModel = {
    id: 1,
    model_name: 'transcriber',
    quota_type: 0,
    model_ratio: 1,
    completion_ratio: 1,
    tags: '@mr:catalog:v1=transcription',
    supported_endpoint_types: ['audio-transcriptions'],
    enable_groups: ['shared'],
    model_contract: { version: 'rev', variants: [] },
  }
  const article = buildModelDocArticle(
    model.model_name,
    'https://example.com',
    buildDocsModelFamilies([model])[0],
    model
  )
  expect(article.urlValue).toBe('https://example.com/v1/audio/transcriptions')
  expect(article.snippets.curl).toContain('file=@sample.mp3')
  expect(article.snippets.json).not.toContain('voice')
  expect(article.snippets.python).toContain('audio.transcriptions.create')
})

it('uses a synchronous example for the discount ID in the general image guide', () => {
  const exampleModels = resolveDocsExampleModels([], {
    image: 'midjourney-v8.2-特惠',
  })
  const guide = buildStaticDocs('https://example.com', { exampleModels }).find(
    (item) => item.id === 'task-media-ops'
  )
  expect(JSON.parse(guide?.snippets.json ?? '{}')).toEqual({
    model: exampleModels.image,
    n: 1,
    prompt: expect.any(String),
    size: '16:9',
  })
  expect(guide?.snippets.curl).not.toContain('"async"')
  expect(guide?.snippets.curl).not.toContain('"stream"')
  expect(guide?.responseTitle).toBe('Response · 200 OK')
})

it('builds a native image example from one visible group without hard-coded fallback tiers', () => {
  const model = {
    model_name: 'alias',
    enable_groups: ['images'],
    model_contract: {
      version: 'v1',
      variants: [
        {
          group: 'images',
          protocol: 'google-images',
          category: 'image',
          endpoints: ['gemini'],
          capabilities: { aspect_ratios: ['9:16'], resolutions: ['2K'] },
        },
      ],
    },
  } as PricingModel
  const article = buildModelDocArticle(
    'alias',
    'https://example.com',
    buildDocsModelFamilies([model])[0],
    model
  )
  expect(article.snippets.curl).toContain(
    '/v1beta/models/alias:generateContent'
  )
  expect(article.snippets.curl).toContain('x-goog-api-key')
  expect(
    JSON.parse(article.snippets.json).generationConfig.imageConfig
  ).toMatchObject({ aspectRatio: '9:16', imageSize: '2K' })
})

it('documents audio-driven Wan duration without exposing an internal five-second default', () => {
  const model = {
    model_name: 'wan2.2-s2v',
    enable_groups: ['default'],
    model_contract: {
      version: 'v1',
      variants: [
        {
          group: 'default',
          protocol: 'video-api',
          category: 'video',
          endpoints: ['openai-video'],
          video_profile: 'multishot',
          duration_source: 'audio',
          ratio_locked: true,
          capabilities: {
            durations: [5],
            modes: ['reference'],
            min_images: 1,
            min_audios: 1,
          },
        },
      ],
    },
  } as PricingModel
  const article = buildModelDocArticle(
    model.model_name,
    'https://example.com',
    buildDocsModelFamilies([model])[0],
    model
  )
  const markdown = buildDocMarkdown(article)
  expect(markdown).not.toContain('durations: 5s')
  expect(markdown).toContain('duration_source: audio')
  const payload = JSON.parse(article.snippets.json)
  expect(payload).toHaveProperty('image_url')
  expect(payload).toHaveProperty('audio_url')
  expect(payload).not.toHaveProperty('duration')
})

it('exports separate public routes even for a custom article, without copying private overrides', () => {
  const model = {
    model_name: 'shared',
    enable_groups: ['all'],
    model_contract: {
      version: 'v1',
      variants: [
        {
          group: 'a',
          protocol: 'responses',
          category: 'text',
          endpoints: ['/v1/responses'],
          capabilities: { efforts: ['low'] },
        },
        {
          group: 'a',
          protocol: 'responses',
          category: 'text',
          endpoints: ['/v1/responses'],
          capabilities: { efforts: ['high'] },
          summary: 'Second route',
        },
        {
          group: 'b',
          protocol: 'messages',
          category: 'text',
          endpoints: ['/v1/messages'],
          capabilities: {},
        },
      ],
    },
  } as PricingModel
  const family = buildDocsModelFamilies([model])[0]
  const article = buildModelDocArticle(
    'shared',
    'https://example.com',
    family,
    model,
    {
      override: {
        model_id: 'shared',
        markdown: '## Intro',
        variants: [{ channel_id: 79999, summary: 'internal' }],
      },
    }
  )
  const markdown = buildDocMarkdown(article)
  expect(markdown).toContain('## Intro')
  expect(markdown).toContain('Partially available')
  expect(markdown).toContain('Second route')
  expect(markdown).toContain('| b | messages')
  expect(markdown).not.toMatch(/internal|79999|channel_id|low \/ high/)
  expect(
    article.sections.find((section) => section.id === 'model-contract')?.table
      ?.rows
  ).toHaveLength(3)
  expect(article.snippets.curl).toContain('/v1/responses')
  expect(JSON.parse(article.snippets.json)).toHaveProperty('input')
})
