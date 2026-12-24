import type { TFunction } from 'i18next'

import { supportsStudioTask } from '@/features/creation/presets'
import { DEFAULT_SHOWCASE_TABS } from '@/features/magirouter-home/lib/showcase-config'

import type { PricingModel } from '../types'
import type { PricingBannerSlideConfig } from './banner-config'
import { getModelPlaygroundModes } from './filters'

export const PRICING_BANNER_VARIABLES = [
  { name: 'flagship_model', labelKey: 'Featured model' },
  { name: 'video_model', labelKey: 'Video model' },
  { name: 'lowest_ratio', labelKey: 'Lowest group ratio' },
] as const

type PricingBannerVariable = (typeof PRICING_BANNER_VARIABLES)[number]['name']
export type PricingBannerVariables = Partial<
  Record<PricingBannerVariable, string>
>

export interface PricingBannerTemplate {
  id: string
  nameKey: string
  builtIn: boolean
  slide: PricingBannerSlideConfig
}

const VARIABLE_PATTERN = /\{(flagship_model|video_model|lowest_ratio)\}/g

/** Values follow the live catalog, so saved copy never pins an old model. */
export function getPricingBannerVariables(
  models: readonly PricingModel[],
  groups: readonly string[],
  groupRatio: Record<string, number>,
  t: TFunction
): PricingBannerVariables {
  const videoModel = models.find(
    (item) =>
      getModelPlaygroundModes(item).includes('video') &&
      (supportsStudioTask(item, 'video', 't2v') ||
        supportsStudioTask(item, 'video', 'i2v') ||
        supportsStudioTask(item, 'video', 'ref2v'))
  )
  const lowest = Object.entries(groupRatio)
    .filter(([group, ratio]) => groups.includes(group) && ratio > 0)
    .sort((first, second) => first[1] - second[1])[0]
  return {
    flagship_model: models[0]?.model_name,
    video_model: videoModel?.model_name,
    lowest_ratio: lowest
      ? `${lowest[0]} 分组低至 ×${lowest[1]} 倍率`
      : t('Browse model pricing'),
  }
}

function findMissingVariable(
  text: string,
  variables: PricingBannerVariables
): PricingBannerVariable | undefined {
  return PRICING_BANNER_VARIABLES.find(
    (item) => text.includes(`{${item.name}}`) && !variables[item.name]
  )?.name
}

function fillVariables(text: string, variables: PricingBannerVariables) {
  return text.replace(
    VARIABLE_PATTERN,
    (_, name: PricingBannerVariable) => variables[name] ?? ''
  )
}

/**
 * Fills the variables of a slide. Copy that depends on a model the catalog no
 * longer offers falls back to a neutral title and the general workspace.
 */
export function resolvePricingBannerSlide(
  slide: PricingBannerSlideConfig,
  variables: PricingBannerVariables,
  t: TFunction
): PricingBannerSlideConfig {
  const missingInTitle = findMissingVariable(slide.title, variables)
  let title = fillVariables(slide.title, variables)
  if (missingInTitle === 'flagship_model') title = t('No models available')
  if (missingInTitle === 'video_model') title = t('Playground')

  let subtitle = slide.subtitle
  if (subtitle) {
    subtitle = findMissingVariable(subtitle, variables)
      ? undefined
      : fillVariables(subtitle, variables)
  }

  let href = slide.cta_href
  if (href) {
    href = findMissingVariable(href, variables)
      ? '/playground'
      : href.replace(VARIABLE_PATTERN, (_, name: PricingBannerVariable) =>
          encodeURIComponent(variables[name] ?? '')
        )
  }
  return { ...slide, title, subtitle, cta_href: href }
}

export function getPricingBannerTemplates(
  t: TFunction
): PricingBannerTemplate[] {
  return [
    {
      id: 'pricing',
      nameKey: 'Featured model pricing',
      builtIn: true,
      slide: {
        title: `{flagship_model} · ${t('Model Pricing')}`,
        subtitle:
          '一个 API 密钥统一调用 OpenAI Responses、Anthropic Messages 与 Gemini 原生协议，{lowest_ratio}。',
        cta_label: '立即体验',
        cta_href: '/pricing/{flagship_model}',
      },
    },
    {
      id: 'playground',
      nameKey: 'Video generation workspace',
      builtIn: true,
      slide: {
        title: `${t('Video Generation')} · {video_model}`,
        subtitle:
          '在 Playground 中一站式调试文本推理、图像生成、视频制作与语音合成，实时生成可复用的 cURL 与 JSON 请求。',
        cta_label: '打开 Playground',
        cta_href: '/playground?mode=video&model={video_model}',
      },
    },
    {
      id: 'docs',
      nameKey: 'Billing rules and docs',
      builtIn: true,
      slide: {
        title: '官方定价 × 分组倍率 · 失败免扣费',
        subtitle: t('Browse model pricing'),
        cta_label: '查看文档说明',
        cta_href: '/docs',
      },
    },
    {
      id: 'launch',
      nameKey: 'New model launch',
      builtIn: false,
      slide: {
        title: '{flagship_model} 现已接入',
        subtitle: '沿用现有 API 密钥即可调用，无需额外开通。',
        cta_label: '查看价格',
        cta_href: '/pricing/{flagship_model}',
      },
    },
    {
      id: 'offer',
      nameKey: 'Group ratio offer',
      builtIn: false,
      slide: {
        title: '{lowest_ratio}',
        subtitle: '按官方定价乘以分组倍率计费，任务失败不扣费。',
        cta_label: '前往充值',
        cta_href: '/wallet',
      },
    },
    {
      id: 'image',
      nameKey: 'Image background',
      builtIn: false,
      slide: {
        title: DEFAULT_SHOWCASE_TABS.image.title,
        subtitle: DEFAULT_SHOWCASE_TABS.image.description,
        cta_label: '开始生图',
        cta_href: '/playground?mode=image',
        media_url: DEFAULT_SHOWCASE_TABS.image.defaultMediaUrl,
      },
    },
    {
      id: 'video',
      nameKey: 'Video background',
      builtIn: false,
      slide: {
        title: DEFAULT_SHOWCASE_TABS.video.title,
        subtitle: DEFAULT_SHOWCASE_TABS.video.description,
        cta_label: '开始创作',
        cta_href: '/playground?mode=video',
        media_url: DEFAULT_SHOWCASE_TABS.video.defaultMediaUrl,
        poster_url: DEFAULT_SHOWCASE_TABS.video.defaultPosterUrl,
      },
    },
    {
      id: 'audio',
      nameKey: 'Audio background',
      builtIn: false,
      slide: {
        title: DEFAULT_SHOWCASE_TABS.audio.title,
        subtitle: DEFAULT_SHOWCASE_TABS.audio.description,
        cta_label: '试听语音',
        cta_href: '/playground?mode=audio',
        media_url: DEFAULT_SHOWCASE_TABS.audio.defaultMediaUrl,
        poster_url: DEFAULT_SHOWCASE_TABS.audio.defaultPosterUrl,
      },
    },
  ]
}

export function getBuiltInBannerSlides(
  t: TFunction
): PricingBannerSlideConfig[] {
  return getPricingBannerTemplates(t)
    .filter((template) => template.builtIn)
    .map((template) => template.slide)
}
