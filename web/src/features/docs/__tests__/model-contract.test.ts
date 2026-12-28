import { expect, it } from 'vitest'

import type { PricingModel } from '@/features/pricing/types'

import {
  buildDocMarkdown,
  buildDocsModelFamilies,
  buildModelDocArticle,
} from '../data/docs-data'
import { parseDocsConfig, serializeDocsConfig } from '../lib/docs-config'
import { parseDocsContractDraft } from '../lib/docs-contract'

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
