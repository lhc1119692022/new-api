import i18next from 'i18next'

import {
  modelProtocols,
  resolveApiRoot,
  resolveBaseUrl,
  resolveProtocol,
} from '@/features/magirouter-home/lib/snippets'
import {
  buildImageRequestPayload,
  createDefaultImageParams,
  getGeminiImageEndpointPath,
  type ImageModelProfile,
  resolveImageModelProfile,
} from '@/features/playground/lib/image-model-params'
import { mediaVariantModel } from '@/features/playground/lib/media-contract'
import { buildCurlPreview } from '@/features/playground/lib/request-preview'
import {
  buildProtocolRequestBody,
  getProtocolEndpointPath,
  getProtocolPreviewHeaders,
  toChatProtocol,
} from '@/features/playground/lib/streaming/protocol'
import { sortCatalogVendors } from '@/features/pricing/lib/filter-order-config'
import {
  buildFlux3Guide,
  buildImageQuantityGuide,
  imageExampleReferences,
} from '@/features/pricing/lib/flux-image-guide'
import {
  buildVideoGuide,
  videoSnippets as mediaSnippets,
  withVideoCatalogLimits,
  type VideoGuide,
} from '@/features/pricing/lib/video-guide'
import type { PricingModel, PricingVendor } from '@/features/pricing/types'
import { supportsImageTask, variantEndpoints } from '@/lib/model-contract'

import type { CodeLanguage } from '../components/highlighted-code'
import {
  applyDocsPlaceholders,
  inferCatalogModality,
  renderSectionsToMarkdown,
  resolveDocsExampleModels,
  type DocsArticleOverride,
  type DocsConfig,
  type DocsEntryEndpoint,
  type DocsModelOverride,
  type ResolvedDocsExampleModels,
} from '../lib/docs-config'
import { modelContractSection } from '../lib/model-contract-section'

export type DocsGroupName =
  | '快速开始'
  | '接口协议'
  | 'API 概览'
  | '任务环节'
  | '资源'

export type DocsModality = 'text' | 'image' | 'video' | 'audio' | 'other'

export interface DocsEndpoint {
  method: 'POST' | 'GET' | 'DELETE'
  path: string
}

export interface DocsTable {
  headers: string[]
  rows: string[][]
}

export interface DocsCodeBlock {
  title: string
  language: CodeLanguage
  code: string
}

export interface DocsSectionActionLink {
  label: string
  docId: string
  sectionId?: string
}

export interface DocsSection {
  id: string
  title: string
  paragraphs: string[]
  table?: DocsTable
  codeBlocks?: DocsCodeBlock[]
  actionLink?: DocsSectionActionLink
}

export interface DocsSnippets {
  curl: string
  python: string
  node: string
  json: string
}

export type DocsCalloutTone = 'info' | 'warning' | 'success' | 'danger'

export interface DocsCalloutItem {
  id: string
  tone: DocsCalloutTone
  title: string
  body: string
}

export interface DocsStepItem {
  step: string
  title: string
  description: string
  actionLabel?: string
  actionTo?: string
  actionDocId?: string
}

export type DocsWidgetId = 'quickstart-domains' | 'models-overview'

export interface DocsArticle {
  id: string
  group: DocsGroupName
  sidebarGroup?: '应用接入'
  cap?: DocsModality
  familyName?: string
  title: string
  summary: string
  urlLabel: string
  urlValue: string
  endpoints: DocsEndpoint[]
  sections: DocsSection[]
  callouts?: DocsCalloutItem[]
  steps?: DocsStepItem[]
  widget?: DocsWidgetId
  sidebarMethod?: 'POST' | 'GET' | 'DELETE'
  markdown?: string
  snippets: DocsSnippets
  responseTitle: string
  responseJson: string
}

export interface DocsModelFamily {
  name: string
  cap: DocsModality
  vendor: string
  models: string[]
}

export const DOCS_GROUP_ORDER: DocsGroupName[] = [
  '快速开始',
  '接口协议',
  '任务环节',
  '资源',
  'API 概览',
]

export const DOCS_GROUP_DISPLAY_TITLES: Record<DocsGroupName, string> = {
  快速开始: '开始使用',
  接口协议: '接口协议',
  任务环节: '场景与任务',
  'API 概览': '模型目录',
  资源: '账户与排查',
}

export const DOCS_MODALITY_ORDER: DocsModality[] = [
  'text',
  'image',
  'video',
  'audio',
  'other',
]

export const DOCS_MODALITY_TITLES: Record<DocsModality, string> = {
  text: '文本推理 API',
  image: '图像生成 API',
  video: '视频生成 API',
  audio: '语音音频 API',
  other: '其他模型 API',
}

/**
 * Grouping rules for the live model catalog.
 *
 * The docs center must never invent models: every family and every model
 * listed in the sidebar comes from `/api/pricing`. These rules only decide
 * how a live model is labelled and which modality section it belongs to.
 * Order matters — more specific prefixes are evaluated first.
 */
const DOCS_FAMILY_RULES: Array<{
  test: RegExp
  name: string
  vendor: string
  cap?: DocsModality
}> = [
  {
    test: /^(gpt-image|dall-e)/i,
    name: 'GPT Image 系列',
    vendor: 'OpenAI',
    cap: 'image',
  },
  { test: /^(sora)/i, name: 'Sora 系列', vendor: 'OpenAI', cap: 'video' },
  {
    test: /^(gpt|chatgpt|codex|o[1-9])/i,
    name: 'GPT 系列',
    vendor: 'OpenAI',
    cap: 'text',
  },
  { test: /^claude/i, name: 'Claude 系列', vendor: 'Anthropic', cap: 'text' },
  {
    test: /^gemini.*(image|banana)|^nano-banana/i,
    name: 'Nano Banana 系列',
    vendor: 'Google',
    cap: 'image',
  },
  {
    test: /^gemini.*tts/i,
    name: 'Gemini TTS 系列',
    vendor: 'Google',
    cap: 'audio',
  },
  {
    test: /^gemini[-.]?omni/i,
    name: 'Gemini Omni 系列',
    vendor: 'Google',
    cap: 'video',
  },
  { test: /^gemini/i, name: 'Gemini 系列', vendor: 'Google', cap: 'text' },
  {
    test: /^deepseek-(?:search|fetch)$/i,
    name: 'DeepSeek 工具系列',
    vendor: 'DeepSeek',
    cap: 'other',
  },
  {
    test: /^deepseek/i,
    name: 'DeepSeek 系列',
    vendor: 'DeepSeek',
    cap: 'text',
  },
  {
    test: /^(kimi|moonshot)/i,
    name: 'Kimi 系列',
    vendor: 'Moonshot',
    cap: 'text',
  },
  { test: /^(qwen|qwq)/i, name: 'Qwen 系列', vendor: 'Alibaba', cap: 'text' },
  {
    test: /^grok[-.]?imagine[-.]?image/i,
    name: 'Grok Imagine Image 系列',
    vendor: 'xAI',
    cap: 'image',
  },
  {
    test: /^grok[-.]?imagine[-.]?video/i,
    name: 'Grok Imagine Video 系列',
    vendor: 'xAI',
    cap: 'video',
  },
  { test: /^grok/i, name: 'Grok 系列', vendor: 'xAI', cap: 'text' },
  { test: /^(glm|chatglm)/i, name: 'GLM 系列', vendor: 'Zhipu', cap: 'text' },
  {
    test: /^midjourney|^mj-/i,
    name: 'Midjourney 系列',
    vendor: 'Midjourney',
    cap: 'image',
  },
  {
    test: /^flux/i,
    name: 'FLUX 系列',
    vendor: 'Black Forest Labs',
    cap: 'image',
  },
  {
    test: /^moss[-.]?image/i,
    name: 'MOSS Image 系列',
    vendor: 'MOSS',
    cap: 'image',
  },
  {
    test: /^moss[-.]?tts/i,
    name: 'MOSS Audio 系列',
    vendor: 'MOSS',
    cap: 'audio',
  },
  {
    test: /^(?:doubao-)?seedream/i,
    name: 'Seedream 系列',
    vendor: 'ByteDance',
    cap: 'image',
  },
  {
    test: /^(?:doubao-)?seedance/i,
    name: 'Seedance 系列',
    vendor: 'ByteDance',
    cap: 'video',
  },
  {
    test: /^(?:doubao-)?seed[-.]?(?:audio|tts)/i,
    name: 'Seed Audio / TTS 系列',
    vendor: 'ByteDance',
    cap: 'audio',
  },
  {
    test: /^happywan/i,
    name: 'HappyWan 系列',
    vendor: 'Alibaba',
    cap: 'video',
  },
  { test: /^wan[-.]?/i, name: 'Wan 系列', vendor: 'Alibaba', cap: 'video' },
  {
    test: /^pixverse/i,
    name: 'PixVerse 系列',
    vendor: 'PixVerse',
    cap: 'video',
  },
  {
    test: /^(?:kivo-)?(?:erase-subtitles|video-upscale|video-edit|video-extend)$/i,
    name: '视频处理工具',
    vendor: 'ComfyUI',
    cap: 'other',
  },
  {
    test: /^relayvsr/i,
    name: 'RelayVSR 超分系列',
    vendor: 'ComfyUI',
    cap: 'other',
  },
  { test: /^kling/i, name: 'Kling 系列', vendor: 'Kuaishou', cap: 'video' },
  { test: /^veo/i, name: 'Veo 系列', vendor: 'Google', cap: 'video' },
  {
    test: /^(?:sand\.ai\/|sandai\/|sand-ai\/)?magi(?:$|[-_.:0-9])/i,
    name: 'Magi 系列',
    vendor: 'SandAI',
    cap: 'video',
  },
  {
    test: /^(?:meta\/)?muse(?:$|[-_.:0-9])/i,
    name: 'Muse 系列',
    vendor: 'Meta',
    cap: 'video',
  },
  {
    test: /^minimax[-.]?speech/i,
    name: 'MiniMax Speech 系列',
    vendor: 'MiniMax',
    cap: 'audio',
  },
  {
    test: /^(?:minimax[-.]?h\d|hailuo)/i,
    name: 'MiniMax H3 视频系列',
    vendor: 'MiniMax',
    cap: 'video',
  },
  {
    test: /^minimax/i,
    name: 'MiniMax 系列',
    vendor: 'MiniMax',
    cap: 'text',
  },
  { test: /^suno/i, name: 'Suno 音乐系列', vendor: 'Suno', cap: 'audio' },
  {
    test: /(tts|whisper|audio|speech)/i,
    name: 'OpenAI Audio 系列',
    vendor: 'OpenAI',
    cap: 'audio',
  },
]

export function inferDocsModality(model: {
  model_name: string
  tags?: string
  supported_endpoint_types?: string[]
}): DocsModality {
  return inferCatalogModality(model)
}

export interface BuildDocsModelFamiliesOptions {
  vendors?: readonly PricingVendor[]
  vendorOrder?: readonly string[]
}

const VENDOR_ORDER_ALIASES: Record<string, string[]> = {
  bytedance: ['字节跳动'],
  字节跳动: ['bytedance'],
  zhipu: ['智谱'],
  智谱: ['zhipu'],
  moonshot: ['moonshot ai'],
  'moonshot ai': ['moonshot'],
  alibaba: ['阿里巴巴'],
  阿里巴巴: ['alibaba'],
  kuaishou: ['kling'],
  kling: ['kuaishou'],
  gemini: ['google'],
}

function lookupVendorNameRank(
  rankByVendorName: Map<string, number>,
  rawName: string | undefined
): number | undefined {
  const key = rawName?.trim().toLowerCase()
  if (!key) return undefined
  const direct = rankByVendorName.get(key)
  if (direct !== undefined) return direct
  const aliases = VENDOR_ORDER_ALIASES[key]
  if (!aliases) return undefined
  for (const alias of aliases) {
    const aliasRank = rankByVendorName.get(alias)
    if (aliasRank !== undefined) return aliasRank
  }
  return undefined
}

function resolveModelVendorRank(
  model: PricingModel,
  fallbackVendor: string,
  rankByVendorId: Map<number, number>,
  rankByVendorName: Map<string, number>
): number {
  if (model.vendor_id != null && model.vendor_id !== 0) {
    const byId = rankByVendorId.get(model.vendor_id)
    if (byId !== undefined) return byId
  }
  const byModelVendor = lookupVendorNameRank(
    rankByVendorName,
    model.vendor_name
  )
  if (byModelVendor !== undefined) return byModelVendor
  const byFallback = lookupVendorNameRank(rankByVendorName, fallbackVendor)
  if (byFallback !== undefined) return byFallback
  return Number.POSITIVE_INFINITY
}

/**
 * Build the docs sidebar model tree from the live catalog.
 *
 * Models that are not in the catalog never appear, and catalog models that
 * were added after this file was written still appear under their vendor.
 */
export function buildDocsModelFamilies(
  models: PricingModel[],
  overrides?: DocsModelOverride[],
  options?: BuildDocsModelFamiliesOptions
): DocsModelFamily[] {
  const families = new Map<string, DocsModelFamily>()
  const familyRank = new Map<string, number>()
  const familyOrderIndex = new Map<string, number>()
  const order: string[] = []
  const overrideMap = new Map(
    (overrides ?? []).map((item) => [item.model_id, item])
  )

  const rankByVendorId = new Map<number, number>()
  const rankByVendorName = new Map<string, number>()
  const sortedVendors = sortCatalogVendors(
    options?.vendors ?? [],
    options?.vendorOrder
  )
  const manualOrder = options?.vendorOrder ?? []
  const manualRankByName = new Map<string, number>()
  for (const [index, name] of manualOrder.entries()) {
    const lowerName = name.trim().toLowerCase()
    if (lowerName && !manualRankByName.has(lowerName)) {
      manualRankByName.set(lowerName, index)
      rankByVendorName.set(lowerName, index)
    }
  }
  const fallbackOffset = manualOrder.length
  for (const [index, vendor] of sortedVendors.entries()) {
    const lowerName = vendor.name.trim().toLowerCase()
    const manualRank = lookupVendorNameRank(manualRankByName, lowerName)
    const assignedRank =
      manualRank !== undefined ? manualRank : fallbackOffset + index
    if (!rankByVendorId.has(vendor.id)) {
      rankByVendorId.set(vendor.id, assignedRank)
    }
    if (lowerName && !rankByVendorName.has(lowerName)) {
      rankByVendorName.set(lowerName, assignedRank)
    }
  }

  for (const model of models) {
    const override = overrideMap.get(model.model_name)
    if (override?.hidden) continue
    const rule = DOCS_FAMILY_RULES.find((entry) =>
      entry.test.test(model.model_name)
    )
    const name =
      override?.family_name ??
      rule?.name ??
      `${model.vendor_name || '其他'} 系列`
    const vendor = rule?.vendor ?? model.vendor_name ?? 'MagiRouter'
    const defaultCap = model.model_contract?.variants.length
      ? inferDocsModality(model)
      : rule?.cap
    const cap = override?.cap ?? defaultCap ?? inferDocsModality(model)
    const key = `${cap}:${name}`
    const vendorRank = resolveModelVendorRank(
      model,
      vendor,
      rankByVendorId,
      rankByVendorName
    )

    if (!families.has(key)) {
      families.set(key, { name, cap, vendor, models: [] })
      familyRank.set(key, vendorRank)
      familyOrderIndex.set(key, order.length)
      order.push(key)
    } else {
      const prevRank = familyRank.get(key) ?? Number.POSITIVE_INFINITY
      if (vendorRank < prevRank) {
        familyRank.set(key, vendorRank)
      }
    }
    families.get(key)?.models.push(model.model_name)
  }

  for (const family of families.values()) {
    family.models.sort((left, right) =>
      right.localeCompare(left, 'en', { numeric: true })
    )
  }

  return order
    .sort((leftKey, rightKey) => {
      const left = families.get(leftKey)
      const right = families.get(rightKey)
      if (!left || !right) return 0
      const capDiff =
        DOCS_MODALITY_ORDER.indexOf(left.cap) -
        DOCS_MODALITY_ORDER.indexOf(right.cap)
      if (capDiff !== 0) return capDiff

      const leftRank = familyRank.get(leftKey) ?? Number.POSITIVE_INFINITY
      const rightRank = familyRank.get(rightKey) ?? Number.POSITIVE_INFINITY
      if (leftRank !== rightRank) return leftRank - rightRank

      if (
        leftRank === Number.POSITIVE_INFINITY &&
        left.vendor !== right.vendor
      ) {
        const vendorDiff = left.vendor.localeCompare(right.vendor, 'en', {
          sensitivity: 'base',
          numeric: true,
        })
        if (vendorDiff !== 0) return vendorDiff
      }

      return (
        (familyOrderIndex.get(leftKey) ?? 0) -
        (familyOrderIndex.get(rightKey) ?? 0)
      )
    })
    .map((key) => families.get(key))
    .filter((family): family is DocsModelFamily => Boolean(family))
}

export interface BuildStaticDocsOptions {
  apiEntries?: DocsEntryEndpoint[]
  exampleModels?: ResolvedDocsExampleModels
  imageModel?: PricingModel
  videoModel?: PricingModel
  config?: DocsConfig
}

export function buildStaticDocs(
  baseUrl: string,
  options?: BuildStaticDocsOptions
): DocsArticle[] {
  const root = resolveApiRoot(baseUrl).replace(/\/v1$/i, '')
  const v1 = `${root}/v1`
  const models = options?.exampleModels ?? resolveDocsExampleModels([])
  const video = buildVideoGuide(
    options?.videoModel ?? models.video,
    i18next.getFixedT('zhCN')
  )
  const apiEntries: DocsEntryEndpoint[] =
    options?.apiEntries && options.apiEntries.length > 0
      ? options.apiEntries
      : [
          {
            label: '主站默认域名',
            url: root,
            scene: '默认通用入口，支持全部模型与主流协议',
            isDefault: true,
          },
        ]
  const primaryEntryUrl = apiEntries[0]?.url ?? root
  const clientRoot = resolveBaseUrl(primaryEntryUrl, 'anthropic')
  const clientV1 = resolveBaseUrl(primaryEntryUrl, 'responses')
  const clientGemini = resolveBaseUrl(primaryEntryUrl, 'gemini')
  const openaiPreference =
    '当客户端、模型和密钥同时支持 OpenAI Responses 和 Chat Completions 时，默认优先选择 OpenAI Responses。仅支持 Chat 时使用 Chat Completions；已明确指定且受支持的协议保持不变。'
  const vars = { baseUrl: root, v1Url: v1, model: models.openai }

  const defaults: DocsArticle[] = [
    {
      id: 'quickstart',
      group: '快速开始',
      title: '快速开始',
      summary: '三步接入：准备余额、创建密钥，把域名和密钥填入软件即可调用。',
      urlLabel: '默认域名',
      urlValue: primaryEntryUrl,
      endpoints: [],
      steps: [
        {
          step: '01',
          title: '准备余额',
          description: '按量扣费，失败不扣费。',
          actionLabel: '前往钱包 →',
          actionTo: '/wallet',
        },
        {
          step: '02',
          title: '创建密钥',
          description: '生成 sk- 开头的 API Key。',
          actionLabel: '创建密钥 →',
          actionTo: '/keys',
        },
        {
          step: '03',
          title: '填入软件',
          description: '复制下方域名和密钥，在软件中拉取模型即可。',
          actionLabel: '查看接入指南 →',
          actionDocId: 'client-cc-switch',
        },
      ],
      widget: 'quickstart-domains',
      sections: [
        {
          id: 'protocol-suffixes',
          title: '按模型选择协议',
          paragraphs: [
            openaiPreference,
            '两种 OpenAI 协议的基础地址相同。若软件不自动添加版本号，请在上方根地址后加 /v1；否则直接填根地址。请同时核对协议和下表中的请求路径。',
          ],
          table: {
            headers: ['协议（自动拼接路径）', '厂家', '常见模型'],
            rows: [
              [
                'Responses 协议（/v1/responses）',
                'OpenAI（首选）',
                'GPT-6 / GPT-5 系列、Codex、o 系列、Grok 系列',
              ],
              [
                'Chat 协议（/v1/chat/completions）',
                '兼容接口',
                '支持 Chat Completions 的对话模型，按实际协议选择，不按品牌判断',
              ],
              [
                'Messages 协议（/v1/messages）',
                'Anthropic',
                'Claude Opus / Sonnet / Haiku / Fable 全系列',
              ],
              [
                'Gemini 原生协议（/v1beta/models/...）',
                'Google',
                'Gemini 4 / 2.5 系列、Nano Banana 图像、Gemini TTS',
              ],
              [
                '图像 / 视频 / 语音接口（/v1/images/generations、/v1/videos、/v1/audio/speech）',
                'OpenAI / 普适',
                'GPT Image、FLUX、Midjourney、Seedream、Sora、Seedance、Kling、MOSS TTS 等',
              ],
            ],
          },
        },
        {
          id: 'auth',
          title: '模型名称与连通测试',
          paragraphs: [
            'Claude 和 Gemini 的原生客户端继续使用各自协议。客户端会自动补全 /v1 或 /v1beta 时，直接填根域名即可（多写 /v1 会拼成 /v1/v1/... 导致 404）。',
            `填入 Base URL 与 API Key 后，优先在软件中点「拉取模型」测试连通（免费）；手动填写时使用实际模型 ID（如 ${models.openai}、${models.anthropic}）。`,
            '遇到 404、401、超时或生图/视频任务报错，请查看左侧「常见错误排查」。',
          ],
        },
      ],
      snippets: { curl: '', python: '', node: '', json: '' },
      responseTitle: '',
      responseJson: '',
    },
    {
      id: 'overview',
      group: '快速开始',
      title: '模型总览',
      summary:
        '实时同步当前站内所有在线可调用的模型，按文本、图像、视频、音频筛选，点击模型查看参数与调用示例。',
      urlLabel: '接口根域名',
      urlValue: primaryEntryUrl,
      endpoints: [],
      widget: 'models-overview',
      sections: [
        {
          id: 'mt-matrix',
          title: '四大能力分类与计费说明',
          paragraphs: [
            '同一把密钥可在模型广场查询每项模型的实时单价，费用按实际用量结算，失败不扣费。',
          ],
          table: {
            headers: ['能力分类', '常见用途', '常见计费方式', '返回形式'],
            rows: [
              [
                '文本推理',
                '对话问答、写作翻译、代码辅助、视觉理解',
                '按百万输入 / 输出 Token',
                '实时逐字流式或完整回复',
              ],
              [
                '图像生成',
                '文生图、多图参考编辑、海报设计',
                '独立成图按张，固定整组按任务，按量分组按 Token；单价以模型和分组为准',
                '直接出图 / 流式保活 / 异步查询',
              ],
              [
                '视频生成',
                '文生视频、图生视频、超分与字幕擦除',
                '按次或按秒计费',
                '提交任务后轮询并拉取成片',
              ],
              [
                '语音音频',
                '语音合成、配音、语音转文字、音乐生成',
                '按字符 / 分钟 / 次计费',
                '音频文件或转写文字',
              ],
            ],
          },
        },
        {
          id: 'mt-diff',
          title: '同步返回与异步任务的区别',
          paragraphs: [
            '文本对话和较快的出图请求发出去后直接等待返回；视频生成与高分辨率任务耗时较长，网关会先返回任务编号，后台完成后再按编号拉取结果，避免连接中断白等。',
          ],
        },
      ],
      snippets: { curl: '', python: '', node: '', json: '' },
      responseTitle: '',
      responseJson: '',
    },
    {
      id: 'error-codes',
      group: '快速开始',
      title: '常见错误排查',
      summary:
        '覆盖对话、生图、视频、音频及中转网络常见报错：按状态码与场景快速定位原因与解决办法。',
      urlLabel: '',
      urlValue: '',
      endpoints: [{ method: 'GET', path: '/v1/models' }],
      sections: [
        {
          id: 'ec-http',
          title: '1. 认证、权限与请求参数状态码',
          paragraphs: [
            '先看报错里的三位数字 HTTP 状态码和 error.code，大多数配置问题都能在下面直接定位：',
          ],
          table: {
            headers: ['状态码 / 错误码', '常见原因', '处理方式'],
            rows: [
              [
                '400 invalid_request',
                '请求体 JSON 格式错误、缺少必填字段、参数类型不对（如字符串传成数字）或当前模型不支持该参数',
                '核对对应模型的参数表；检查是否将 Claude/Gemini 原生参数误发到了 Chat 协议',
              ],
              [
                '401 invalid_api_key',
                'API 密钥无效、已禁用、复制漏字、包含前后空格，或未传 Authorization / x-api-key 请求头',
                '重新完整复制 sk- 密钥，在控制台「API 密钥」确认状态为启用且未过期',
              ],
              [
                '403 access_denied',
                '当前密钥无权访问该模型、未绑定对应分组，或请求来源 IP 不在白名单内',
                '在「API 密钥」页检查分组、模型白名单和 IP 白名单设置',
              ],
              [
                '404 model_not_found / 路径不存在',
                '模型 ID 拼写错误、该分组未上线此模型；或 Claude / Gemini 客户端域名末尾多写了 /v1 拼成 /v1/v1/...',
                '从「模型总览」复制准确模型 ID；确认 Base URL 只填根域名，且请求的是文档已开放路径（如 /v1/batches 暂未开放）',
              ],
              [
                '413 Payload Too Large',
                '请求体体积过大（常见于内联多张高清 Base64 图片或超大文件）',
                '压缩图片或改为传公网 HTTPS 图片链接，避免直接塞入超大 Base64',
              ],
              [
                '429 rate_limit_exceeded / insufficient_user_quota',
                '触发每分钟/并发限流，或账户/令牌额度不足',
                '降低并发并做指数退避重试；同时前往「钱包」与「API 密钥」核对剩余额度与上限',
              ],
            ],
          },
        },
        {
          id: 'ec-relay',
          title: '2. 中转网关、网络与对话流式常见报错',
          paragraphs: [
            '使用中转站时，以下错误多与网络线路、协议选错或长文本截断有关，一般不是密钥本身损坏：',
          ],
          table: {
            headers: ['报错特征 / 错误码', '常见原因', '处理方式'],
            rows: [
              [
                '502 / 503 get_channel_failed',
                '上游渠道临时抖动、维护或当前分组暂无健康通道',
                '网关会自动切换健康线路重试；若持续报错可稍后重试或在「API 密钥」切换分组，最终失败不扣费',
              ],
              [
                '504 / channel:response_time_exceeded',
                '长推理、思考模型或慢速代理导致等待上游响应超时',
                '开启流式输出（stream: true）；检查本地代理是否稳定，或切换到延迟更低的亚太入口域名',
              ],
              [
                '流式输出中断 / client_disconnected',
                'VPN/代理节点闪断、浏览器标签页挂起、CDN 空闲超时或客户端提前取消请求',
                '切换直连或更稳线路重试；长回复或耗时请求优先保持长连接稳定并启用自动重连',
              ],
              [
                '协议不匹配报错',
                '把 OpenAI Responses / Anthropic Messages / Gemini 原生模型强行走错端点或发了不兼容字段',
                '回到「快速开始 → 按模型选择协议」核对：OpenAI 优先 Responses，Claude 用 Messages，Gemini 用 Gemini 原生',
              ],
              [
                '上下文超限 / context_length_exceeded',
                '对话历史、系统提示词或附件 Token 总数超出模型上下文窗口',
                '清理早先无关对话、压缩附件内容，或切换到上下文窗口更大的模型',
              ],
              [
                'sensitive_words_detected / prompt_blocked',
                '输入提示词或输出内容触发网关/上游安全合规审核',
                '调整提示词表述，去掉敏感、违规或可能触发误判的词汇后再试',
              ],
            ],
          },
        },
        {
          id: 'ec-image',
          title: '3. 图像生成与编辑常见报错',
          paragraphs: [
            '不同生图模型（GPT Image、FLUX、Midjourney、Seedream、Nano Banana）的参数体系和耗时差异较大：',
          ],
          table: {
            headers: ['报错特征 / 错误码', '常见原因', '处理方式'],
            rows: [
              [
                '参数报错（如不支持 size / resolution / quality）',
                '混用了其他系列图像模型的参数（如给仅支持 resolution 的 FLUX 传了 size）',
                '打开「模型目录」中对应模型的专属说明页，按该模型参数表传入字段',
              ],
              [
                '同步生图超时 / 断开（504 / 空响应）',
                '高清图或多张并发渲染耗时 20–60 秒以上，中间代理断开长连接',
                '优先切到「生图专用」域名（https://api.magirouter.com），或在请求中加 "stream": true / "async": true 改为流式保活或异步轮询',
              ],
              [
                '410 Gone（artifact_expired）',
                '本地异步图像产物超过默认 72 小时保留期已被自动清理',
                '重新发起生成，并在任务完成后及时下载转存到自有 OSS / S3 / R2',
              ],
              [
                '429 media_daily_traffic_exceeded',
                '当日媒体下载流量或临时存储空间超出账户默认配额',
                '清理不再需要的临时文件或次日重试；长期存储请使用自有对象存储',
              ],
              [
                '参考图下载失败 / 内容安全拒绝',
                '传入的参考图 URL 需要鉴权、防盗链拦截或无法公网访问；或生成画面被上游审核拦截',
                '确保参考图为公网可直连 HTTPS 链接（或改用有效文件）；审核拦截与失败任务会自动退还预扣额度',
              ],
            ],
          },
        },
        {
          id: 'ec-video-audio',
          title: '4. 视频生成、音频与异步任务常见报错',
          paragraphs: [
            '视频与部分语音模型走异步任务流转，报错通常发生在参数校验、轮询查询或成品拉取阶段：',
          ],
          table: {
            headers: ['报错特征 / 状态', '常见原因', '处理方式'],
            rows: [
              [
                '视频参数校验失败',
                '外层嵌套了 request: {}、把 duration 写成了字符串 "5"，或同时双写了 duration 与 seconds',
                '使用 POST /v1/videos 顶层扁平契约，duration 传整数秒（如 5），详见「场景与任务 → 异步任务机制」',
              ],
              [
                '参考帧 / 参考视频超限',
                '首尾帧 URL 不可公网访问、视频分辨率/时长/数量超出模型上限',
                '核对模型专属参数上限，确保素材为可直连 HTTPS 链接且格式为标准 MP4 / PNG / JPG',
              ],
              [
                '任务进入 FAILURE / Task timed out',
                '上游渲染失败、提示词违反安全规则或超过最长执行等待时间',
                '查看响应中的 fail_reason 或控制台「任务日志」；失败与超时任务会自动全额退还预扣额度',
              ],
              [
                '/v1/videos/{id}/content 返回 400 / 410',
                '任务尚未完成（400）或上游/本地临时成片链接已过期失效（410）',
                '先轮询 GET /v1/videos/{id} 确认状态为 completed 再下载；过期需重新提交生成',
              ],
              [
                '音频接口报错（voice_id / 端点错误）',
                'TTS 模型未传有效 voice_id，或将异步音乐/语音模型（如 Seed Audio）误调到同步端点',
                '在「模型目录」查看对应音频模型端点（/v1/audio/speech 或 /v1/audio/generations）及必填字段',
              ],
            ],
          },
        },
        {
          id: 'ec-checklist',
          title: '5. 快速自查 3 步与工单反馈信息',
          paragraphs: [
            '1. 先用最简单的 GET /v1/models（或软件内「拉取模型」，免费）验证域名和 sk- 密钥是否正常连通。',
            '2. 打开控制台「使用日志」或「任务日志」，确认失败请求是否已经退费、具体命中的模型名称与报错码。',
            '3. 若仍无法解决，联系支持时请一并提供报错返回中的 request id（或 task_id）、调用时间、模型 ID 与完整 HTTP 状态码，切勿在截图或群聊中暴露完整的 sk- 密钥。',
          ],
        },
      ],
      snippets: {
        curl: `curl -i ${v1}/models -H "Authorization: Bearer $MAGIROUTER_API_KEY"`,
        python: `# 捕获 429/5xx 并使用指数退避重试\n# OpenAI SDK 默认自带 max_retries=2`,
        node: `// OpenAI Node SDK 默认自带 maxRetries: 2`,
        json: `{\n  "error": {\n    "message": "Invalid API key provided",\n    "type": "invalid_request_error",\n    "code": "invalid_api_key"\n  }\n}`,
      },
      responseTitle: 'Error Body Format',
      responseJson: `{\n  "error": {\n    "message": "Upstream service is temporarily busy, please try again later (request id: 202612191234abcd)",\n    "type": "server_error",\n    "code": "rate_limit_exceeded"\n  }\n}`,
    },
    {
      id: 'client-cc-switch',
      group: '快速开始',
      sidebarGroup: '应用接入',
      title: 'CC Switch',
      summary:
        '不想改配置文件时的首选工具：填入一次域名和密钥，即可同步到 Claude Code、Codex 与 Gemini CLI。',
      urlLabel: '接口域名',
      urlValue: primaryEntryUrl,
      endpoints: [],
      sections: [
        {
          id: 'ccs-fields',
          title: '核心填写项',
          paragraphs: [
            '控制台「概览」和「API 密钥」页面都提供一键导入按钮；手动添加供应商时按下面填入即可。',
          ],
          table: {
            headers: ['字段', '填写值', '说明'],
            rows: [
              ['Codex / base_url', clientV1, 'OpenAI Responses'],
              [
                'Claude Code / Gemini CLI',
                clientRoot,
                '客户端自动补全版本路径',
              ],
              ['API Key', 'sk-你的密钥', '在控制台「API 密钥」页面创建'],
              ['Codex 模型示例', models.openai, '按当前密钥可用分组选择'],
              [
                'Claude Code 模型示例',
                models.anthropic,
                '按当前密钥可用分组选择',
              ],
              ['Gemini 模型示例', models.gemini, '按当前密钥可用分组选择'],
            ],
          },
        },
        {
          id: 'ccs-steps',
          title: '配置步骤',
          paragraphs: [
            '1. 安装并打开 CC Switch，或直接点击控制台的「填入 CC Switch」按钮完成自动填充。',
            `2. 若手动添加：在顶部选择目标客户端。Codex 用 OpenAI Responses，地址填 ${clientV1}；Claude Code 用 Messages，Gemini CLI 用 Gemini 原生，地址填 ${clientRoot}。输入密钥与模型 ID。`,
            '3. 保存并启用后，回到对应客户端发送一句「你好」，收到回复即表示连通成功。',
          ],
          actionLink: {
            label: '前往「快速开始」确认按模型选择协议 →',
            docId: 'quickstart',
            sectionId: 'protocol-suffixes',
          },
        },
        {
          id: 'ccs-troubleshoot',
          title: '常见排查',
          paragraphs: [
            '一键导入没有反应：确认本机已安装 CC Switch，且浏览器允许拉起外部应用。',
            '启用后报 404：检查 Claude Code 或 Gemini 供应商的接口地址末尾是否多写了 /v1 或多余空格，因为这两个客户端会自动补全各自路径。',
          ],
        },
      ],
      snippets: { curl: '', python: '', node: '', json: '' },
      responseTitle: '',
      responseJson: '',
    },
    {
      id: 'client-magpie',
      group: '快速开始',
      sidebarGroup: '应用接入',
      title: 'Magpie',
      summary: 'Magpie 是桌面端多协议客户端，支持按目标模型选择协议。',
      urlLabel: 'Base URL（OpenAI Responses / Chat Completions）',
      urlValue: clientV1,
      endpoints: [],
      sections: [
        {
          id: 'magpie-fields',
          title: '核心填写项',
          paragraphs: [
            openaiPreference,
            '在控制台「概览」可一键导入 Magpie。手动配置时按目标模型选择协议，不要优先选 Chat 来代替可用的 Responses。',
          ],
          table: {
            headers: ['配置项', '填写值', '说明'],
            rows: [
              ['OpenAI Responses', clientV1, '请求路径 /v1/responses'],
              [
                'OpenAI Chat Completions',
                clientV1,
                '请求路径 /v1/chat/completions',
              ],
              ['Anthropic Messages', clientRoot, '请求路径 /v1/messages'],
              ['Gemini API', clientGemini, '使用 Gemini 原生协议'],
              ['API Key', 'sk-你的密钥', '在控制台「API 密钥」页面创建'],
            ],
          },
          actionLink: {
            label: '前往「快速开始」确认按模型选择协议 →',
            docId: 'quickstart',
            sectionId: 'protocol-suffixes',
          },
        },
        {
          id: 'magpie-steps',
          title: '配置步骤',
          paragraphs: [
            '1. 前往控制台「概览」，在接入卡片中点击 Magpie 一键导入（最省事）。',
            '2. 若手动添加：打开 Magpie →「设置 → 模型供应商 → 添加供应商」，按所选协议填写上表中的 Base URL。',
            '3. 在本机填写 API Key。若软件会自动添加版本号，请改填根地址。',
            '4. 保存后刷新模型列表，按需选择模型开始使用。',
          ],
        },
        {
          id: 'magpie-troubleshoot',
          title: '常见排查',
          paragraphs: [
            '刷新不出模型：确认密钥处于启用状态、未受 IP 白名单限制，且绑定的分组下有可用模型。',
            '偶发网络超时：回到「快速开始」测速，换成延迟更低的备用域名再试。',
          ],
        },
      ],
      snippets: { curl: '', python: '', node: '', json: '' },
      responseTitle: '',
      responseJson: '',
    },
    {
      id: 'client-codex',
      group: '快速开始',
      sidebarGroup: '应用接入',
      title: 'Codex',
      summary:
        'Codex 使用 OpenAI Responses 协议，可通过 CC Switch 一键写入，或手动编辑 ~/.codex/config.toml 接入。',
      urlLabel: 'base_url',
      urlValue: clientV1,
      endpoints: [],
      sections: [
        {
          id: 'codex-fields',
          title: '核心填写项',
          paragraphs: [
            '确认密钥允许所选模型使用 OpenAI Responses。base_url 以 /v1 结尾，最终请求路径为 /v1/responses。',
          ],
          table: {
            headers: ['配置项', '填写值', '说明'],
            rows: [
              ['base_url', clientV1, 'OpenAI Responses 协议入口'],
              ['env_key', 'OPENAI_API_KEY', '环境变量名，存放 sk- 密钥'],
              [
                'wire_api',
                'responses',
                'OpenAI 优先协议，请勿切回旧版 Chat Completions',
              ],
              ['model', models.openai, '可替换为密钥分组内的其他模型'],
            ],
          },
        },
        {
          id: 'codex-config',
          title: '手动配置文件示例',
          paragraphs: [
            '推荐先用 CC Switch 一键导入；需要手动配置时，按操作系统复制以下内容到 ~/.codex/config.toml 并设置环境变量。',
          ],
          codeBlocks: [
            {
              title: 'macOS / Linux · ~/.codex/config.toml',
              language: 'toml',
              code: `# 1. 设置环境变量\nexport OPENAI_API_KEY="sk-你的密钥"\n\n# 2. 写入 ~/.codex/config.toml\nmodel_provider = "magirouter"\nmodel = "${models.openai}"\n\n[model_providers.magirouter]\nname = "MagiRouter"\nbase_url = "${clientV1}"\nenv_key = "OPENAI_API_KEY"\nwire_api = "responses"`,
            },
            {
              title: 'Windows (PowerShell) · ~/.codex/config.toml',
              language: 'powershell',
              code: `# 1. 临时设置环境变量（或写入系统环境变量）\n$env:OPENAI_API_KEY="sk-你的密钥"\n\n# 2. 写入 $HOME\\.codex\\config.toml\n# model_provider = "magirouter"\n# model = "${models.openai}"\n# [model_providers.magirouter]\n# name = "MagiRouter"\n# base_url = "${clientV1}"\n# env_key = "OPENAI_API_KEY"\n# wire_api = "responses"`,
            },
          ],
        },
        {
          id: 'codex-troubleshoot',
          title: '常见排查',
          paragraphs: [
            '提示未找到 API Key：确认当前终端已执行 export（Windows 为 $env:OPENAI_API_KEY），或写入系统环境变量后新开终端窗口。',
            `提示模型不可用：在控制台「API 密钥」确认密钥所属分组包含 ${models.openai}。`,
          ],
        },
      ],
      snippets: { curl: '', python: '', node: '', json: '' },
      responseTitle: '',
      responseJson: '',
    },
    {
      id: 'client-claude-code',
      group: '快速开始',
      sidebarGroup: '应用接入',
      title: 'Claude Code',
      summary:
        'Claude Code 使用 Anthropic Messages 原生协议，设置 ANTHROPIC_BASE_URL 与 ANTHROPIC_AUTH_TOKEN 即可接入。',
      urlLabel: '接口域名',
      urlValue: primaryEntryUrl,
      endpoints: [],
      sections: [
        {
          id: 'cc-why-root',
          title: '为什么填写根域名',
          paragraphs: [
            `Claude Code 发出请求时会自动在 ANTHROPIC_BASE_URL 后面拼接 /v1/messages。因此将 ANTHROPIC_BASE_URL 设为 ${primaryEntryUrl} 后，实际请求地址才是正确的 ${primaryEntryUrl}/v1/messages；如果多写了 /v1，请求路径会变成 ${primaryEntryUrl}/v1/v1/messages 并返回 404。`,
          ],
          table: {
            headers: ['环境变量', '填写值', '说明'],
            rows: [
              [
                'ANTHROPIC_BASE_URL',
                primaryEntryUrl,
                '客户端会自动拼接 /v1/messages',
              ],
              [
                'ANTHROPIC_AUTH_TOKEN',
                'sk-你的密钥',
                '在控制台「API 密钥」页面创建',
              ],
              ['推荐模型', models.anthropic, '支持 Prompt Caching 命中计费'],
            ],
          },
        },
        {
          id: 'cc-env',
          title: '环境变量启动命令',
          paragraphs: [
            '新手也可通过 CC Switch 选择 Claude Code 一键写入；在终端直接启动时复制对应系统的命令即可。',
          ],
          codeBlocks: [
            {
              title: 'macOS / Linux',
              language: 'bash',
              code: `export ANTHROPIC_BASE_URL="${primaryEntryUrl}"\nexport ANTHROPIC_AUTH_TOKEN="sk-你的密钥"\nclaude`,
            },
            {
              title: 'Windows (PowerShell)',
              language: 'powershell',
              code: `$env:ANTHROPIC_BASE_URL="${primaryEntryUrl}"\n$env:ANTHROPIC_AUTH_TOKEN="sk-你的密钥"\nclaude`,
            },
          ],
        },
        {
          id: 'cc-troubleshoot',
          title: '常见排查',
          paragraphs: [
            '报错 404 Not Found：检查 ANTHROPIC_BASE_URL 末尾是否多加了 /v1，只保留根域名重试。',
            '报错 401：确认设置的是 ANTHROPIC_AUTH_TOKEN 而非官方旧登录态，且密钥处于启用状态。',
          ],
        },
      ],
      snippets: { curl: '', python: '', node: '', json: '' },
      responseTitle: '',
      responseJson: '',
    },
    {
      id: 'client-workbuddy',
      group: '快速开始',
      sidebarGroup: '应用接入',
      title: 'WorkBuddy',
      summary:
        '腾讯 WorkBuddy 国内版可在「设置」中添加自定义模型。以下使用支持 Chat Completions 的模型，无需修改本地文件。',
      urlLabel: '接口地址（自动补全模式）',
      urlValue: clientV1,
      endpoints: [],
      sections: [
        {
          id: 'wb-fields',
          title: '核心填写项',
          paragraphs: [
            '先在 MagiRouter 确认该密钥可用的模型 ID 和协议。仅支持 Responses 的模型不能直接使用以下 Chat 配置。',
          ],
          table: {
            headers: ['字段', '填写值', '说明'],
            rows: [
              ['提供商', '自定义 / Custom', '无需选择预置套餐'],
              ['接口地址', clientV1, '默认自动补全 /chat/completions'],
              ['模型名', '可用的模型 ID', '请完整复制，不填显示名称'],
              ['API Key', '你的专用密钥', '只在客户端本地输入，不发给 AI'],
            ],
          },
          actionLink: {
            label: '前往「快速开始」确认按模型选择协议 →',
            docId: 'quickstart',
            sectionId: 'protocol-suffixes',
          },
        },
        {
          id: 'wb-steps',
          title: '配置步骤',
          paragraphs: [
            '1. 打开「设置 → 模型」，添加自定义模型，选择「自定义 / Custom」。',
            '2. 按上表填写，保持「高级配置」里的「自定义协议」关闭。若客户端已补全 /v1，则去掉地址末尾的 /v1。',
            '3. 保存后，在对话的模型选择器中选中刚添加的模型，不必改动辅助任务模型。测试可能计费，确认后再用空白对话发送一条简短消息，并核对 MagiRouter 用量记录。',
          ],
        },
        {
          id: 'wb-troubleshoot',
          title: '常见排查',
          paragraphs: [
            `报 404 时核对最终地址是否为 ${clientV1}/chat/completions。只有主动开启「自定义协议」时才直接填写这个完整地址，此开关不会转换协议。`,
            '模型置灰或提示 4100：在客户端内检查接口地址和 API Key 是否填写完整。需要撤销时先切回原模型，再移除本次添加的配置。',
          ],
        },
      ],
      snippets: { curl: '', python: '', node: '', json: '' },
      responseTitle: '',
      responseJson: '',
    },
    {
      id: 'client-qoder',
      group: '快速开始',
      sidebarGroup: '应用接入',
      title: 'Qoder CN',
      summary:
        '国内版 Qoder 桌面应用支持自定义接口。以下用于对话模型，不适用于 Qoder CLI CN，也不用于图片或视频生成。',
      urlLabel: 'Base URL（OpenAI Compatible）',
      urlValue: clientV1,
      endpoints: [],
      sections: [
        {
          id: 'qoder-fields',
          title: '选择自定义接口',
          paragraphs: [
            '打开「设置 → 模型 → 添加模型 → 供应商 → 自定义」。优先选择「本地直连」。如果只有「云端连接」或没有自定义权限，先向管理员确认，不要把密钥填入其他供应商。',
            openaiPreference,
            '在 OpenAI Compatible 中选择对应的 API 类型。Base URL 不填完整请求路径。',
          ],
          table: {
            headers: ['供应商', '接口类型', 'Base URL'],
            rows: [
              ['OpenAI Compatible', 'Responses API', clientV1],
              ['OpenAI Compatible', 'Chat Completions API', clientV1],
              [
                'Anthropic Compatible',
                'Messages（自动补全 /v1/messages）',
                clientRoot,
              ],
            ],
          },
        },
        {
          id: 'qoder-steps',
          title: '添加和验证',
          paragraphs: [
            '1. 先填一个密钥允许的 Model ID，不用显示名称代替。只开启该模型支持的视觉、思考等能力。API Key 由你在客户端本地填写，不要发到聊天中。',
            '2. 「校验并添加模型」会逐个校验 Model ID，可能产生费用。确认后再操作。若仅一个模型失败，核对模型 ID 与权限；若整个接口失败，检查协议和地址是否重复拼接了 /v1。',
            '3. 保存后在对话框中选中该模型。校验通过不等于已完成真实对话；如需进一步测试，另行确认费用并核对回复与 MagiRouter 用量记录。',
            '要撤销时，先切回原模型，再移除本次添加的模型。',
          ],
        },
      ],
      snippets: { curl: '', python: '', node: '', json: '' },
      responseTitle: '',
      responseJson: '',
    },
    {
      id: 'client-deepseek-harness',
      group: '快速开始',
      sidebarGroup: '应用接入',
      title: 'DeepSeek Harness 桌面端',
      summary:
        '在桌面端打开「设置 → 模型 → 添加模型提供商 → 自定义模型 API」。不要把 MagiRouter 密钥填入内置的 DeepSeek API 卡片。',
      urlLabel: 'Base URL（OpenAI Responses / Chat Completions）',
      urlValue: clientV1,
      endpoints: [],
      sections: [
        {
          id: 'harness-provider',
          title: '按模型选择协议和地址',
          paragraphs: [
            'Provider ID 使用未占用的小写标识，例如 magirouter，创建后不可改名。显示名称可填 MagiRouter。一个提供商只选一种协议；如果要用另一种协议，请另建提供商。',
            openaiPreference,
            '基础 URL 不填完整请求路径。如果当前版本没有「自定义模型 API」或所需协议，请停止配置。',
          ],
          table: {
            headers: ['API 协议', '基础 URL（Base URL）'],
            rows: [
              ['OpenAI Responses', clientV1],
              ['OpenAI Chat Completions', clientV1],
              ['Anthropic Messages', clientRoot],
              ['Gemini API', clientGemini],
            ],
          },
        },
        {
          id: 'harness-models',
          title: '添加模型并验证',
          paragraphs: [
            '1. 只在桌面端本地填写 API 密钥，手动添加至少一个可用的模型 ID，不填显示名称。也可以点「获取可用模型」；这会用密钥请求上方配置的地址，请先核对地址并确认。列表为空时可手动添加。',
            '2. 保存提供商。选择模型也会更改新会话的默认模型；确认要更改后，再在新会话中选择该提供商和模型。已有会话可能沿用原模型。',
            '3. 拉取模型列表不代表对话成功。测试可能计费，另行确认后再发送一条简短消息，核对回复与 MagiRouter 用量记录。撤销时先恢复原默认模型，再删除本次新增的提供商。',
          ],
        },
      ],
      snippets: { curl: '', python: '', node: '', json: '' },
      responseTitle: '',
      responseJson: '',
    },
    {
      id: 'clients',
      group: '快速开始',
      sidebarGroup: '应用接入',
      title: '其他桌面软件',
      summary:
        'Cherry Studio、Cursor、ChatBox、Dify、豆包工作、ZCode 等软件支持添加自定义供应商，按你要用的模型选择对应协议后填入根域名与密钥即可。',
      urlLabel: '接口域名',
      urlValue: primaryEntryUrl,
      endpoints: [],
      sections: [
        {
          id: 'other-fields',
          title: '通用填写项',
          paragraphs: [
            openaiPreference,
            'Claude 的原生接口使用 Anthropic Messages，Gemini 的原生接口使用 Gemini API。',
          ],
          table: {
            headers: ['设置项', '填写值', '说明'],
            rows: [
              [
                '协议类型',
                '按目标模型选择',
                '两种 OpenAI 协议都可用时优先选 Responses',
              ],
              [
                'API Host / Base URL',
                clientV1,
                'OpenAI 兼容接口；客户端自带 /v1 时改填根地址',
              ],
              ['API Key', 'sk-你的密钥', '在控制台「API 密钥」页面创建'],
              [
                '模型 ID',
                models.openai,
                '优先点击「拉取模型」，或从模型总览复制',
              ],
            ],
          },
          actionLink: {
            label: '前往「快速开始」确认按模型选择协议 →',
            docId: 'quickstart',
            sectionId: 'protocol-suffixes',
          },
        },
        {
          id: 'other-steps',
          title: '通用步骤与补充说明',
          paragraphs: [
            '1. 打开「设置 → 模型服务 / 供应商」，添加自定义供应商并按模型选择对应协议。',
            `2. OpenAI 兼容接口使用 ${clientV1}，Anthropic 使用 ${clientRoot}，Gemini 使用 ${clientGemini}。若软件自动添加版本号，使用根地址 ${clientRoot}。`,
            '3. 在本机填写密钥，选择密钥允许的模型并保存。',
          ],
        },
        {
          id: 'other-apps-table',
          title: '常见软件补充备注',
          paragraphs: ['如遇到个别软件的特定提示，可按下方要点核对。'],
          table: {
            headers: ['软件', '注意事项'],
            rows: [
              [
                'Cherry Studio / ChatBox',
                '不要在基础地址手动追加 /chat/completions；两种 OpenAI 协议都可用时优先开启 Responses。',
              ],
              [
                'Cursor',
                '自定义模型 ID 需与「模型总览」完全一致，区分大小写。',
              ],
              [
                'Dify / 豆包工作 / ZCode',
                '按目标模型选择对应协议后粘贴域名和密钥，优先拉取模型验证连通。',
              ],
            ],
          },
        },
      ],
      snippets: { curl: '', python: '', node: '', json: '' },
      responseTitle: '',
      responseJson: '',
    },
    {
      id: 'proto-responses',
      group: '接口协议',
      title: 'OpenAI Responses API',
      summary:
        '新一代统一推理与工具调用接口，原生支持深度思考、结构化输出与多轮状态续接。',
      urlLabel: 'Endpoint',
      urlValue: `${root}/v1/responses`,
      sidebarMethod: 'POST',
      endpoints: [
        { method: 'POST', path: '/v1/responses' },
        { method: 'POST', path: '/responses' },
      ],
      sections: [
        {
          id: 'pr-fields',
          title: '1. 核心请求字段',
          paragraphs: [
            `OpenAI 官方 SDK（Node v4.80+ / Python v1.66+）内置 client.responses.create()，base_url 填 ${primaryEntryUrl} 或 ${v1} 均可正常路由。`,
          ],
          table: {
            headers: ['字段', '类型', '说明'],
            rows: [
              ['model', 'string', `目标模型 ID，例如 ${models.openai}`],
              ['input', 'string | array', '用户输入文本或多模态消息数组'],
              [
                'reasoning',
                'object',
                '推理深度控制，如 { "effort": "medium" }',
              ],
              ['stream', 'boolean', '是否开启 SSE 流式事件输出'],
            ],
          },
        },
      ],
      snippets: {
        curl: `curl ${v1}/responses \\\n  -H "Authorization: Bearer $MAGIROUTER_API_KEY" \\\n  -H "Content-Type: application/json" \\\n  -d '{\n    "model": "${models.openai}",\n    "input": "设计一个高可用 API 网关的重试策略",\n    "reasoning": { "effort": "medium" }\n  }'`,
        python: `import os\nfrom openai import OpenAI\n\nclient = OpenAI(base_url="${primaryEntryUrl}", api_key=os.environ["MAGIROUTER_API_KEY"])\nresp = client.responses.create(\n    model="${models.openai}",\n    input="设计一个高可用 API 网关的重试策略",\n    reasoning={"effort": "medium"},\n)\nprint(resp.output_text)`,
        node: `import OpenAI from 'openai'\n\nconst client = new OpenAI({ baseURL: '${primaryEntryUrl}', apiKey: process.env.MAGIROUTER_API_KEY })\nconst resp = await client.responses.create({\n  model: '${models.openai}',\n  input: '设计一个高可用 API 网关的重试策略',\n  reasoning: { effort: 'medium' },\n})\nconsole.log(resp.output_text)`,
        json: `{\n  "model": "${models.openai}",\n  "input": "设计一个高可用 API 网关的重试策略",\n  "reasoning": { "effort": "medium" }\n}`,
      },
      responseTitle: 'Response · /v1/responses',
      responseJson: `{\n  "id": "resp_01magirouter",\n  "status": "completed",\n  "model": "${models.openai}",\n  "output_text": "建议采用指数退避 + 熔断隔离 + 幂等键组合策略。",\n  "usage": { "input_tokens": 22, "output_tokens": 118 }\n}`,
    },
    {
      id: 'proto-chat',
      group: '接口协议',
      title: 'OpenAI Chat Completions',
      summary: '面向支持 Chat Completions 的模型及客户端的兼容接口。',
      urlLabel: 'Endpoint',
      urlValue: `${root}/v1/chat/completions`,
      sidebarMethod: 'POST',
      endpoints: [
        { method: 'POST', path: '/v1/chat/completions' },
        { method: 'POST', path: '/chat/completions' },
      ],
      sections: [
        {
          id: 'pc-compat',
          title: '1. 跨模型统一调用',
          paragraphs: [
            openaiPreference,
            `请确认密钥允许目标模型使用 Chat Completions。SDK 的 base_url 填 ${clientV1}，最终请求路径是 /v1/chat/completions。`,
          ],
        },
      ],
      snippets: {
        curl: `curl ${v1}/chat/completions \\\n  -H "Authorization: Bearer $MAGIROUTER_API_KEY" \\\n  -H "Content-Type: application/json" \\\n  -d '{\n    "model": "${models.anthropic}",\n    "stream": true,\n    "messages": [\n      {"role": "system", "content": "你是资深架构师"},\n      {"role": "user", "content": "给出 3 条数据库分表建议"}\n    ]\n  }'`,
        python: `import os\nfrom openai import OpenAI\n\nclient = OpenAI(base_url="${primaryEntryUrl}", api_key=os.environ["MAGIROUTER_API_KEY"])\nstream = client.chat.completions.create(\n    model="${models.anthropic}",\n    stream=True,\n    messages=[{"role": "user", "content": "给出 3 条数据库分表建议"}],\n)\nfor chunk in stream:\n    print(chunk.choices[0].delta.content or "", end="")`,
        node: `import OpenAI from 'openai'\n\nconst client = new OpenAI({ baseURL: '${primaryEntryUrl}', apiKey: process.env.MAGIROUTER_API_KEY })\nconst res = await client.chat.completions.create({\n  model: '${models.anthropic}',\n  messages: [{ role: 'user', content: '给出 3 条数据库分表建议' }],\n})\nconsole.log(res.choices[0].message.content)`,
        json: `{\n  "model": "${models.anthropic}",\n  "stream": true,\n  "messages": [{ "role": "user", "content": "给出 3 条数据库分表建议" }]\n}`,
      },
      responseTitle: 'Response · /v1/chat/completions',
      responseJson: `{\n  "id": "chatcmpl-01",\n  "model": "${models.anthropic}",\n  "choices": [{ "index": 0, "message": { "role": "assistant", "content": "1. 按业务主键范围或哈希拆分..." }, "finish_reason": "stop" }]\n}`,
    },
    {
      id: 'proto-anthropic',
      group: '接口协议',
      title: 'Anthropic Messages API',
      summary:
        '原生兼容 Anthropic SDK 与 Claude Code，完整透传 Prompt Caching、Extended Thinking 与工具调用。',
      urlLabel: 'Base URL',
      urlValue: primaryEntryUrl,
      sidebarMethod: 'POST',
      endpoints: [{ method: 'POST', path: '/v1/messages' }],
      sections: [
        {
          id: 'pa-cache',
          title: '1. 路径拼接与原生请求头',
          paragraphs: [
            `Anthropic SDK 与 Claude Code 会自动在 Base URL 后拼接 /v1/messages，因此直接填根域名 ${primaryEntryUrl} 即可（若末尾多写 /v1 会拼成 /v1/v1/messages 返回 404）。`,
            '支持标准 x-api-key 与 anthropic-version 请求头，并原生支持 Prompt Cache 命中计费优惠。',
          ],
        },
      ],
      snippets: {
        curl: `curl ${primaryEntryUrl}/v1/messages \\\n  -H "x-api-key: $MAGIROUTER_API_KEY" \\\n  -H "anthropic-version: 2023-06-01" \\\n  -H "Content-Type: application/json" \\\n  -d '{\n    "model": "${models.anthropic}",\n    "max_tokens": 1024,\n    "messages": [{"role": "user", "content": "解释一下 Prompt Caching 的收益"}]\n  }'`,
        python: `import os\nimport anthropic\n\nclient = anthropic.Anthropic(\n    base_url="${primaryEntryUrl}",\n    api_key=os.environ["MAGIROUTER_API_KEY"],\n)\nmsg = client.messages.create(\n    model="${models.anthropic}",\n    max_tokens=1024,\n    messages=[{"role": "user", "content": "解释一下 Prompt Caching 的收益"}],\n)\nprint(msg.content[0].text)`,
        node: `import Anthropic from '@anthropic-ai/sdk'\n\nconst client = new Anthropic({\n  baseURL: '${primaryEntryUrl}',\n  apiKey: process.env.MAGIROUTER_API_KEY,\n})\nconst msg = await client.messages.create({\n  model: '${models.anthropic}',\n  max_tokens: 1024,\n  messages: [{ role: 'user', content: '解释一下 Prompt Caching 的收益' }],\n})\nconsole.log(msg.content)`,
        json: `{\n  "model": "${models.anthropic}",\n  "max_tokens": 1024,\n  "messages": [{ "role": "user", "content": "解释一下 Prompt Caching 的收益" }]\n}`,
      },
      responseTitle: 'Response · /v1/messages',
      responseJson: `{\n  "id": "msg_01magirouter",\n  "type": "message",\n  "role": "assistant",\n  "model": "${models.anthropic}",\n  "content": [{ "type": "text", "text": "Prompt Caching 可显著降低长上下文重复输入的延迟与成本。" }]\n}`,
    },
    {
      id: 'proto-gemini',
      group: '接口协议',
      title: 'Gemini 原生 API',
      summary:
        '兼容 Google GenAI SDK 与 /v1beta 原生路径，支持多模态图片/音频/视频理解、联网搜索与思考预算配置。',
      urlLabel: 'Base URL',
      urlValue: primaryEntryUrl,
      sidebarMethod: 'POST',
      endpoints: [
        { method: 'POST', path: '/v1beta/models/{model}:generateContent' },
        {
          method: 'POST',
          path: '/v1beta/models/{model}:streamGenerateContent',
        },
      ],
      sections: [
        {
          id: 'pg-native',
          title: '1. 路径拼接与原生鉴权',
          paragraphs: [
            `Google GenAI SDK 与 Gemini CLI 会自动在 Base URL 后拼接 /v1beta/models/...，因此将 base_url 设为根域名 ${primaryEntryUrl} 即可。`,
            '可通过 x-goog-api-key 请求头或查询参数 ?key= 传递 API 密钥，原生支持 inlineData、fileData 与 Google Search Grounding。',
          ],
        },
      ],
      snippets: {
        curl: `curl "${primaryEntryUrl}/v1beta/models/${models.gemini}:generateContent" \\\n  -H "x-goog-api-key: $MAGIROUTER_API_KEY" \\\n  -H "Content-Type: application/json" \\\n  -d '{\n    "contents": [{ "parts": [{ "text": "总结多模态模型选型要点" }] }]\n  }'`,
        python: `import os\nfrom google import genai\n\nclient = genai.Client(\n    api_key=os.environ["MAGIROUTER_API_KEY"],\n    http_options={"base_url": "${primaryEntryUrl}"},\n)\nres = client.models.generate_content(\n    model="${models.gemini}",\n    contents="总结多模态模型选型要点",\n)\nprint(res.text)`,
        node: `const res = await fetch('${primaryEntryUrl}/v1beta/models/${models.gemini}:generateContent', {\n  method: 'POST',\n  headers: {\n    'x-goog-api-key': process.env.MAGIROUTER_API_KEY!,\n    'Content-Type': 'application/json',\n  },\n  body: JSON.stringify({\n    contents: [{ parts: [{ text: '总结多模态模型选型要点' }] }],\n  }),\n})\nconsole.log(await res.json())`,
        json: `{\n  "contents": [\n    { "parts": [{ "text": "总结多模态模型选型要点" }] }\n  ]\n}`,
      },
      responseTitle: 'Response · Gemini Native',
      responseJson: `{\n  "candidates": [\n    {\n      "content": { "role": "model", "parts": [{ "text": "可从上下文长度、视觉精度、延迟与单价四个维度综合权衡。" }] }\n    }\n  ]\n}`,
    },
    {
      id: 'response-stream',
      group: '任务环节',
      title: '同步与流式输出',
      summary:
        '了解「等完整写完再返回」和「边写边逐字推送（SSE）」的区别、用量统计字段与日志监控。',
      urlLabel: 'Header',
      urlValue: 'Accept: text/event-stream',
      endpoints: [
        { method: 'POST', path: '/v1/responses' },
        { method: 'POST', path: '/v1/chat/completions' },
        { method: 'POST', path: '/v1/messages' },
      ],
      sections: [
        {
          id: 'rs-plain',
          title: '1. 通俗理解：同步 vs 流式',
          paragraphs: [
            '同步调用像发邮件：等模型把整段答案写完再一次性交给你，长回答期间屏幕会一直转圈。',
            '流式输出（SSE）像打字机：模型每吐出一小段就立刻推给你，首字等待短、用户体验好，也能避免长连接被代理误判超时。',
          ],
        },
        {
          id: 'rs-sse',
          title: '2. 开启方式与精确 Token 统计',
          paragraphs: [
            '在 /v1/chat/completions、/v1/responses 或 /v1/messages 请求体中设置 "stream": true 即可开启（Gemini 原生接口使用 :streamGenerateContent?alt=sse）。',
            'OpenAI Chat 接口建议同时传 stream_options.include_usage = true，网关会在流末尾额外返回一条含完整 prompt_tokens / completion_tokens 的汇总包。',
          ],
        },
        {
          id: 'rs-telemetry',
          title: '3. 耗时统计与失败免扣',
          paragraphs: [
            '每次流式调用都会在控制台「使用日志」记录首字延迟（TTFT）、总耗时、命中的渠道分组与实际扣费。上游异常导致的最终失败调用不会扣费。',
          ],
        },
      ],
      snippets: {
        curl: `curl -N ${v1}/chat/completions \\\n  -H "Authorization: Bearer $MAGIROUTER_API_KEY" \\\n  -H "Content-Type: application/json" \\\n  -d '{"model":"${models.openai}","stream":true,"stream_options":{"include_usage":true},"messages":[{"role":"user","content":"Hello"}]}'`,
        python: `stream = client.chat.completions.create(\n    model="${models.openai}",\n    stream=True,\n    stream_options={"include_usage": True},\n    messages=[{"role": "user", "content": "Hello"}],\n)`,
        node: `const stream = await client.chat.completions.create({\n  model: '${models.openai}',\n  stream: true,\n  stream_options: { include_usage: true },\n  messages: [{ role: 'user', content: 'Hello' }],\n})`,
        json: `{\n  "model": "${models.openai}",\n  "stream": true,\n  "stream_options": { "include_usage": true }\n}`,
      },
      responseTitle: 'SSE Stream Chunk',
      responseJson: `{\n  "id": "chatcmpl-stream",\n  "choices": [{ "delta": { "content": "你好！" }, "finish_reason": null }],\n  "usage": { "prompt_tokens": 9, "completion_tokens": 4, "total_tokens": 13 }\n}`,
    },
    {
      id: 'task-media-ops',
      group: '任务环节',
      title: '图像生成、编辑与交付模式',
      summary:
        '统一通过 /v1/images/generations 默认输出无损 PNG，提供直接等待（同步）、心跳保活（stream: true）与后台任务（async: true）三种交付模式。',
      urlLabel: 'Media Endpoint',
      urlValue: `${v1}/images/generations`,
      endpoints: [
        { method: 'POST', path: '/v1/images/generations' },
        { method: 'POST', path: '/v1/images/edits' },
        { method: 'GET', path: '/v1/images/tasks/{task_id}' },
      ],
      sections: [
        {
          id: 'tmo-lifecycle',
          title: '1. 入口与默认无损 PNG',
          paragraphs: [
            `兼容接口文生图调用 https://api.magirouter.com/v1/images/generations（当前环境：${v1}/images/generations）。参考图按型号的 reference_route 和可用端点提交，原生接口请使用对应协议示例。`,
            '画一张高清图通常需要十几到几十秒。为兼顾画质与兼容性，图像接口默认输出无损 PNG，按需显式指定 output_format 才切换为压缩格式。',
            '请求数不等于计费张数。GPT Image 2 和 Grok Imagine Image 2.0 支持 n=1–10。n=4 时网关一次提交，不主动拆单；固定价按 4 张预扣，正常完成后只收实际成图费用。按 Token 的分组不另乘张数。',
            '支持批量的 Seedream 5.0 Pro / 5.5 线路用 n 指定独立成图数量，不是连续出图。参考图按每次请求的超额张数另计，不乘成图数。分层须提供 1 张参考图，n=1，可省略 prompt，按所选上限预估、按实际交付层数结算。具体上限和价格以型号页为准。',
            'FLUX、MOSS 等单张接口需分别提交。Midjourney V8.2 / V9 普通版的 4 张候选图按整组收 1 份，可用的放大操作另计。独立型号 midjourney-v8.2-特惠 不支持 U/V 续作。Niji 8、V9-单张和 V9 4K 每次只返回 1 张，分别按对应型号计费。',
          ],
        },
        {
          id: 'tmo-modes',
          title: '2. 三种拿图方式对比',
          paragraphs: [
            '仅在模型支持时使用对应交付模式：简单脚本直接同步等结果；长连接可用 "stream": true；后台生成可用 "async": true 获取任务号。',
          ],
          table: {
            headers: ['模式', '触发方式', '返回内容', '适合场景'],
            rows: [
              [
                '最简同步',
                '仅传 model 与 prompt（2 个字段）',
                '等待出图后直接返回 JSON data',
                '快速测试、低耗时出图',
              ],
              [
                '流式保活',
                '请求体增加 "stream": true',
                'SSE 心跳防断连 + 最终图像事件（上游不支持时网关自动剥离流字段回退）',
                '想同步等待但避免长连接超时',
              ],
              [
                '后台异步',
                'JSON "async": true / 查询参数 ?async=true / 请求头 X-Async: true / 表单 async=true',
                '立即返回 HTTP 200 及 task_id、poll_url、poll_interval_ms',
                '高清图、批量出图、生产任务',
              ],
            ],
          },
        },
        {
          id: 'tmo-async-detail',
          title: '3. 异步图像任务的后台保障与过期规则',
          paragraphs: [
            '异步图像任务使用 img_ 前缀 ID，提交时立即返回 status: "queued" 与 poll_url（/v1/images/tasks/{task_id}，建议间隔 poll_interval_ms: 2000 毫秒）。后台单任务最长执行 10 分钟，支持自动切换渠道重试；若上游失败或服务重启中断，系统会自动全额退还预扣额度。',
            '查询 GET /v1/images/tasks/{task_id} 默认返回图片 url，加上 ?response_format=b64_json 可直接取 Base64 数据。本地临时图像产物默认保留 72 小时，过期后再拉取会返回 410 Gone（artifact_expired）。',
          ],
        },
      ],
      snippets: {
        curl: `# 1. 最简 2 字段同步调用（默认无损 PNG）\ncurl ${v1}/images/generations \\\n  -H "Authorization: Bearer $MAGIROUTER_API_KEY" \\\n  -H "Content-Type: application/json" \\\n  -d '{"model":"${models.image}","prompt":"极简陶瓷香薰瓶产品摄影，自然窗光"}'\n\n# 2. 流式保活（加 "stream": true）\ncurl -N ${v1}/images/generations \\\n  -H "Authorization: Bearer $MAGIROUTER_API_KEY" \\\n  -H "Content-Type: application/json" \\\n  -d '{"model":"${models.image}","prompt":"极简陶瓷香薰瓶产品摄影，自然窗光","stream":true}'\n\n# 3. 后台异步（加 "async": true，随后 GET poll_url 轮询）\ncurl ${v1}/images/generations \\\n  -H "Authorization: Bearer $MAGIROUTER_API_KEY" \\\n  -H "Content-Type: application/json" \\\n  -d '{"model":"${models.image}","prompt":"极简陶瓷香薰瓶产品摄影，自然窗光","async":true}'`,
        python: `import os, time, requests\n\napi_key = os.environ["MAGIROUTER_API_KEY"]\nheaders = {"Authorization": f"Bearer {api_key}"}\n\n# 最简异步：加 "async": True 后轮询 poll_url\ntask = requests.post(\n    "${v1}/images/generations",\n    headers=headers,\n    json={"model": "${models.image}", "prompt": "极简陶瓷香薰瓶产品摄影，自然窗光", "async": True},\n).json()\npoll_url = f"${root}{task['poll_url']}" if task["poll_url"].startswith("/") else task["poll_url"]\nwhile True:\n    time.sleep(task.get("poll_interval_ms", 2000) / 1000)\n    res = requests.get(poll_url, headers=headers).json()\n    if res["status"] in ("completed", "failed"):\n        print(res)\n        break`,
        node: `const headers = {\n  Authorization: \`Bearer \${process.env.MAGIROUTER_API_KEY}\`,\n  'Content-Type': 'application/json',\n}\n\n// 最简异步：加 async: true 后按 poll_url 轮询（加 ?response_format=b64_json 可取 Base64）\nconst task = await fetch('${v1}/images/generations', {\n  method: 'POST',\n  headers,\n  body: JSON.stringify({ model: '${models.image}', prompt: '极简陶瓷香薰瓶产品摄影，自然窗光', async: true }),\n}).then((r) => r.json())\nconst pollUrl = task.poll_url.startsWith('/') ? \`${root}\${task.poll_url}\` : task.poll_url\nconst result = await fetch(pollUrl, { headers }).then((r) => r.json())\nconsole.log(result.status, result.data)`,
        json: `{\n  "model": "${models.image}",\n  "prompt": "极简陶瓷香薰瓶产品摄影，自然窗光",\n  "async": true\n}`,
      },
      responseTitle: 'Response · Async Accepted',
      responseJson: `{\n  "id": "img_01j9ceramic",\n  "task_id": "img_01j9ceramic",\n  "status": "queued",\n  "model": "${models.image}",\n  "poll_url": "/v1/images/tasks/img_01j9ceramic",\n  "poll_interval_ms": 2000\n}`,
    },
    {
      id: 'response-async',
      group: '任务环节',
      title: '异步任务机制',
      summary:
        '适合视频生成与长耗时任务：提交先拿任务号，后台持续跟踪进度，完成后下载成片，失败自动退款。',
      urlLabel: 'Async Flow',
      urlValue: `${v1}/videos`,
      endpoints: [
        { method: 'POST', path: '/v1/videos' },
        { method: 'POST', path: '/v1/videos/{video_id}/remix' },
        { method: 'GET', path: '/v1/videos/{task_id}' },
        { method: 'GET', path: '/v1/videos/{task_id}/content' },
      ],
      sections: [
        {
          id: 'ra-plain',
          title: '1. 通俗理解：先拿号牌，再取成品',
          paragraphs: [
            '生成一段视频往往要几十秒到几分钟，如果让网页一直等它返回很容易断线。异步机制就像餐厅点单：你下单后先拿到一张叫号牌（task_id），后台厨师做好后把菜放到取餐口，你凭号牌来取即可。',
            '视频入口支持 POST /v1/videos（兼容别名 /v1/video/generations）。仅支持重制的模型可使用 /v1/videos/{video_id}/remix，其他任务请查看所选模型的接口和输入要求。',
          ],
        },
        {
          id: 'ra-lifecycle',
          title: '2. 状态流转与自动退款保障',
          paragraphs: [
            '任务提交时按参数预扣额度，由后台轮询器推进状态；终态到达时支持差额结算，若失败或超时则通过原子状态更新自动全额退还预扣额度，不会出现重复扣费或失败扣钱。',
          ],
          table: {
            headers: ['内部状态', 'OpenAI 映射状态', '含义', '建议动作'],
            rows: [
              [
                'NOT_START / QUEUED / SUBMITTED',
                'queued',
                '已受理排队中',
                '等待 3–5 秒后开始查询',
              ],
              [
                'IN_PROGRESS',
                'in_progress',
                '模型正在渲染生成',
                '按退避间隔继续查询状态',
              ],
              [
                'SUCCESS',
                'completed',
                '产物已就绪',
                '通过 /content 接口尽快拉取并转存',
              ],
              [
                'FAILURE',
                'failed',
                '上游异常或超时',
                '查看 fail_reason，预扣额度自动退还',
              ],
            ],
          },
        },
        {
          id: 'ra-flat-contract',
          title: '3. 统一视频扁平请求契约',
          paragraphs: [
            `下表和请求示例对应 ${models.video}。切换模型时，请查看该模型的参数表，不要直接沿用时长、分辨率或参考素材上限。`,
            '请求体不要嵌套 request，也不要同时传入 duration 和 seconds。成片就绪后通过 GET /v1/videos/{task_id}/content 下载。',
            ...video.notes,
          ],
          table: {
            headers: ['顶层字段', '可用值 / 限制', '说明'],
            rows: video.rows,
          },
        },
      ],
      snippets: mediaSnippets(video.payload, `${v1}/videos`, true),
      responseTitle: 'Response · Task Accepted',
      responseJson: `{\n  "id": "video_01mr9x8k",\n  "status": "queued",\n  "model": "${models.video}"\n}`,
    },
    {
      id: 'response-polling',
      group: '任务环节',
      title: '状态查询与轮询',
      summary:
        '按任务编号查询异步图像、视频或通用任务的进度与产物链接，查询本身免费且幂等。',
      urlLabel: 'Polling Endpoint',
      urlValue: `${v1}/videos/{task_id}`,
      endpoints: [
        { method: 'GET', path: '/v1/images/tasks/{task_id}' },
        { method: 'GET', path: '/v1/videos/{task_id}' },
        { method: 'GET', path: '/v1/videos/{task_id}/content' },
        { method: 'GET', path: '/v1/tasks/{key}' },
        { method: 'GET', path: '/v1/tasks/{key}/artifacts' },
      ],
      sections: [
        {
          id: 'rp-plain',
          title: '1. 通俗理解：隔几秒问一次进度',
          paragraphs: [
            '所有状态查询接口都是只读且完全免费的，不会触发重复生成或二次扣费。只需拿着提交时返回的 task_id，按合适间隔重复发起 GET 请求，看到 completed / SUCCESS 后再下载产物即可。',
          ],
        },
        {
          id: 'rp-endpoints',
          title: '2. 各类任务查询与下载端点',
          paragraphs: [
            '不同模态任务各有对应的查询入口；视频 /content 接口会优先直出已存储产物，否则流式代理上游内容（同时支持 HEAD 请求探测）。',
          ],
          table: {
            headers: ['任务类型', '查询端点', '下载 / 产物端点'],
            rows: [
              [
                '异步图像',
                'GET /v1/images/tasks/{task_id}（加 ?response_format=b64_json 返回 Base64）',
                '响应 data[].url 直接给出签名访问链接',
              ],
              [
                '异步视频',
                'GET /v1/videos/{task_id}（别名 /v1/video/generations/{task_id}）',
                'GET /v1/videos/{task_id}/content',
              ],
              [
                '通用异步任务',
                'GET /v1/tasks/{key}',
                'GET /v1/tasks/{key}/artifacts 与 /artifacts/{artifact_key}/content',
              ],
            ],
          },
        },
        {
          id: 'rp-interval',
          title: '3. 推荐轮询间隔',
          paragraphs: [
            '异步图像按提交响应中的 poll_interval_ms（约 2 秒）查询；视频任务建议提交后等待 3–5 秒首次查询，之后每 5 秒一次，超过 60 秒逐步退避到 10 秒一次，直到进入终态。',
          ],
        },
      ],
      snippets: {
        curl: `# 查询视频进度\ncurl ${v1}/videos/video_01mr9x8k \\\n  -H "Authorization: Bearer $MAGIROUTER_API_KEY"\n\n# 成片完成后下载\ncurl -L ${v1}/videos/video_01mr9x8k/content \\\n  -H "Authorization: Bearer $MAGIROUTER_API_KEY" -o output.mp4`,
        python: `res = requests.get("${v1}/videos/video_01mr9x8k", headers={"Authorization": f"Bearer {api_key}"})\nprint(res.json())`,
        node: `const res = await fetch('${v1}/videos/video_01mr9x8k', {\n  headers: { Authorization: \`Bearer \${process.env.MAGIROUTER_API_KEY}\` },\n})\nconsole.log(await res.json())`,
        json: `{ "task_id": "video_01mr9x8k" }`,
      },
      responseTitle: 'Response · Task Completed',
      responseJson: `{\n  "id": "video_01mr9x8k",\n  "status": "completed",\n  "progress": 100,\n  "url": "https://cdn.magirouter.com/tasks/video_01mr9x8k.mp4"\n}`,
    },
    {
      id: 'task-model-discovery',
      group: '任务环节',
      title: '模型列表发现',
      summary:
        '按当前 API 密钥的分组、模型白名单与计费配置动态返回可调用模型，并按请求头自动适配返回格式。',
      urlLabel: 'Endpoint',
      urlValue: `${v1}/models`,
      endpoints: [
        { method: 'GET', path: '/v1/models' },
        { method: 'GET', path: '/v1/models/{model}' },
        { method: 'GET', path: '/v1beta/models' },
        { method: 'GET', path: '/v1beta/openai/models' },
      ],
      sections: [
        {
          id: 'tmd-plain',
          title: '1. 为什么不同密钥拉到的模型不一样？',
          paragraphs: [
            '软件里点击「拉取模型」时调用的就是模型发现接口（完全免费，适合用来测试密钥和域名是否连通）。返回结果只包含这把密钥所属路由分组（auto 分组会合并所有可用自动分组）、模型白名单允许、且已配置计费规则的模型。',
          ],
        },
        {
          id: 'tmd-headers',
          title: '2. 按鉴权请求头自动适配返回格式',
          paragraphs: [
            '同一条 /v1/models 路径会识别调用方的鉴权请求头，自动返回对应生态的标准 JSON 结构，方便各类 SDK 直接消费。',
          ],
          table: {
            headers: ['鉴权请求头', '返回格式', '常见调用方'],
            rows: [
              [
                'Authorization: Bearer sk-...',
                'OpenAI 格式（含 supported_endpoint_types）',
                'OpenAI SDK、Cherry Studio、Cursor、ChatBox',
              ],
              [
                'x-api-key + anthropic-version',
                'Anthropic 格式（data / first_id / has_more / last_id）',
                'Anthropic SDK、Claude Code',
              ],
              [
                'x-goog-api-key 或 ?key=',
                'Gemini 格式（也可直接请求 /v1beta/models）',
                'Google GenAI SDK、Gemini CLI',
              ],
            ],
          },
        },
      ],
      snippets: {
        curl: `curl ${v1}/models -H "Authorization: Bearer $MAGIROUTER_API_KEY"`,
        python: `for m in client.models.list().data:\n    print(m.id)`,
        node: `const res = await client.models.list()\nconsole.log(res.data.map((m) => m.id))`,
        json: `{ "method": "GET", "path": "/v1/models" }`,
      },
      responseTitle: 'Response · /v1/models',
      responseJson: `{\n  "object": "list",\n  "data": [{ "id": "${models.openai}", "object": "model", "owned_by": "openai", "supported_endpoint_types": ["openai"] }]\n}`,
    },
    {
      id: 'task-batch',
      group: '任务环节',
      title: '文件上传与批量处理',
      summary:
        '通过租户隔离的 /v1/files 上传和管理文件；当前暂未开放 OpenAI /v1/batches 队列接口，批量作业请使用受控并发或异步提交。',
      urlLabel: 'Files Endpoint',
      urlValue: `${v1}/files`,
      endpoints: [
        { method: 'POST', path: '/v1/files' },
        { method: 'GET', path: '/v1/files' },
        { method: 'GET', path: '/v1/files/{file_id}' },
        { method: 'GET', path: '/v1/files/{file_id}/content' },
        { method: 'DELETE', path: '/v1/files/{file_id}' },
      ],
      sections: [
        {
          id: 'tb-status',
          title: '1. 当前支持范围（如实说明）',
          paragraphs: [
            'MagiRouter 已提供按用户与令牌隔离的文件管理接口 /v1/files（上传、列出、查元数据、下载内容与删除），可用于存放需要复用给模型的参考素材或文档。',
            '需要特别说明：网关目前暂未开放 OpenAI 标准的 /v1/batches 离线批处理队列端点，直接请求 /v1/batches 会返回 404。遇到几百条数据的批量处理需求，请参考下方推荐做法。',
          ],
        },
        {
          id: 'tb-patterns',
          title: '2. 批量任务推荐做法',
          paragraphs: [
            '不用等单条任务串行跑完，也不用一次性猛发几百个请求触发限流，按模态选择对应并发或异步方式即可稳定跑完。',
          ],
          table: {
            headers: ['任务类型', '推荐做法', '原因'],
            rows: [
              [
                '批量文本推理 / 翻译 / 评测',
                '客户端控制 5–10 并发池 + 遇到 429/5xx 指数退避重试',
                '单条延迟低，失败只重试单条不影响整批',
              ],
              [
                '批量图像生成',
                '请求 /v1/images/generations 时加 "async": true 批量入队，再按 poll_url 轮询',
                '立即返回 task_id，不占长连接，失败自动退款',
              ],
              [
                '批量视频生成',
                '批量提交 POST /v1/videos 收集所有 id，再用低频定时轮询拉取成片',
                '视频耗时较长，统一收集 task_id 最省连接与资源',
              ],
            ],
          },
        },
      ],
      snippets: {
        curl: `# 上传文件（租户隔离）\ncurl ${v1}/files \\\n  -H "Authorization: Bearer $MAGIROUTER_API_KEY" \\\n  -F "purpose=user_data" \\\n  -F "file=@sample.pdf"\n\n# 列出当前账号/密钥可见文件\ncurl ${v1}/files -H "Authorization: Bearer $MAGIROUTER_API_KEY"`,
        python: `import concurrent.futures, os\nfrom openai import OpenAI\n\nclient = OpenAI(base_url="${primaryEntryUrl}", api_key=os.environ["MAGIROUTER_API_KEY"])\nprompts = ["总结要点 A", "总结要点 B", "总结要点 C"]\n\ndef run_one(text):\n    return client.chat.completions.create(\n        model="${models.openai}",\n        messages=[{"role": "user", "content": text}],\n    ).choices[0].message.content\n\nwith concurrent.futures.ThreadPoolExecutor(max_workers=5) as pool:\n    results = list(pool.map(run_one, prompts))`,
        node: `const form = new FormData()\nform.append('purpose', 'user_data')\nform.append('file', new Blob(['hello world'], { type: 'text/plain' }), 'sample.txt')\n\nconst uploaded = await fetch('${v1}/files', {\n  method: 'POST',\n  headers: { Authorization: \`Bearer \${process.env.MAGIROUTER_API_KEY}\` },\n  body: form,\n}).then((r) => r.json())\nconsole.log(uploaded)`,
        json: `{\n  "id": "file-abc123",\n  "object": "file",\n  "purpose": "user_data",\n  "filename": "sample.pdf"\n}`,
      },
      responseTitle: 'Response · /v1/files',
      responseJson: `{\n  "id": "file-abc123",\n  "object": "file",\n  "bytes": 10240,\n  "purpose": "user_data",\n  "filename": "sample.pdf"\n}`,
    },
    {
      id: 'response-storage',
      group: '任务环节',
      title: '媒体存储与转存',
      summary:
        '区分临时中转与个人云资产，了解图片、视频的保留周期、空间上限和每日下行额度。',
      urlLabel: 'Best Practice',
      urlValue: 'OSS / S3 / R2 转存建议',
      endpoints: [
        { method: 'GET', path: '/v1/files/{file_id}/content' },
        { method: 'GET', path: '/v1/videos/{task_id}/content' },
      ],
      sections: [
        {
          id: 'st-plain',
          title: '1. 临时链接与个人云资产的区别',
          paragraphs: [
            '生成的图片、视频链接可能过期，不适合直接用作长期外链。只有明确存入个人云资产的原件才会永久保存，临时上传或生成结果不会自动转为个人云资产。',
            '工作台与画布共用同一账号的个人云资产空间。管理员须通过 MEDIA_ASSET_BUCKET 配置专用私有桶，未启用时无法收藏到云端。',
          ],
        },
        {
          id: 'st-retention',
          title: '2. 实际保留时间与默认配额',
          paragraphs: [
            '异步任务产物、上传后转为临时外链的素材和回收站共用每人默认 2 GiB（2048 MiB）中转空间。个人云资产另有 300 MiB 永久空间。取消收藏经确认后转入私有回收站，在标明的截止时间前可以恢复，不影响本地历史和已引用的画布节点。',
            '所有存储共用每人每日默认 2 GiB（2048 MiB）的下行额度。北京时间 0 点只重置下行额度，不清理个人云资产。超出容量或每日下行额度会返回 429。',
          ],
          table: {
            headers: ['存储类别', '默认保留周期', '默认限制', '说明'],
            rows: [
              [
                '本地异步图像产物',
                '72 小时（IMAGE_ARTIFACT_TTL_HOURS）',
                '计入临时中转空间',
                '过期后再查询或下载返回 410 Gone',
              ],
              [
                '临时媒体中转（OSS / S3）',
                '1 天（可配置 1–365 天）',
                '单文件 200 MiB / 每人共 2 GiB',
                '用于参考素材中转和服务端任务暂存，预签名链接默认 600 秒有效',
              ],
              [
                '个人云资产（工作台与画布）',
                '永久保存，不自动日清',
                '每人 300 MiB',
                '仅限已明确存入的原件，不受临时文件保留周期影响',
              ],
              [
                '上游直链视频 / 图片',
                '视上游厂商而定（数小时至数天）',
                '不可控，可能随时失效',
                '完成后应立即拉取并转存到自有 OSS / S3 / R2',
              ],
            ],
          },
        },
        {
          id: 'st-reference',
          title: '3. 传入参考素材的建议',
          paragraphs: [
            '传给图像编辑或视频生成接口的参考图片、视频，优先使用公网可直连的 HTTPS URL（服务端会执行安全校验与大小限制），避免塞入超大 Base64 拖慢首包传输。',
          ],
        },
      ],
      snippets: {
        curl: `curl -L "https://cdn.magirouter.com/media/img_01j9ceramic.png" -o output.png`,
        python: `data = requests.get(media_url, timeout=30).content\nopen("output.png", "wb").write(data)`,
        node: `const buf = Buffer.from(await (await fetch(mediaUrl)).arrayBuffer())\nawait fs.writeFile('output.png', buf)`,
        json: `{ "recommended_storage": ["Aliyun OSS", "Cloudflare R2", "AWS S3"] }`,
      },
      responseTitle: 'Storage Checklist',
      responseJson: `{\n  "auto_persist_to_own_bucket": true,\n  "prefer_https_url_input": true\n}`,
    },
    {
      id: 'routing-groups',
      group: '资源',
      title: '路由分组倍率',
      summary:
        '每个路由分组对应独立的渠道池与计费倍率，可在创建 API 密钥时按业务场景绑定。',
      urlLabel: 'Console Path',
      urlValue: '/keys',
      endpoints: [{ method: 'GET', path: '/api/pricing' }],
      sections: [
        {
          id: 'rg-table',
          title: '1. 路由分组与倍率机制',
          paragraphs: [
            '最终调用单价 = 模型基础单价 × 路由分组倍率。你可以为线上服务选择高可用分组，为测试或批处理脚本选择经济分组。',
          ],
        },
        {
          id: 'rg-select',
          title: '2. 切换分组',
          paragraphs: [
            '在控制台「API 密钥」新建或编辑密钥时，调整「分组」下拉选项即可即时生效，无需改动业务代码。',
          ],
        },
      ],
      snippets: {
        curl: `curl ${root}/api/pricing`,
        python: `# 在控制台为不同环境分别签发绑定不同分组的 API Key\n# 线上服务: MAGIROUTER_API_KEY (高可用分组)\n# 离线脚本: MAGIROUTER_BATCH_KEY (经济分组)`,
        node: `// 不同路由分组通过对应 API Key 自动路由，无需额外请求头`,
        json: `{ "formula": "actual_cost = base_model_price * group_ratio" }`,
      },
      responseTitle: 'Pricing Formula',
      responseJson: `{\n  "exchange_rate": "1:1 USD",\n  "failed_request_charge": 0\n}`,
    },
    {
      id: 'billing-model',
      group: '资源',
      title: '计费与余额查询',
      summary:
        '按真实用量透明计费、上游失败自动免扣，每笔消费均可在日志逐条对账。',
      urlLabel: 'Wallet Path',
      urlValue: '/wallet',
      endpoints: [
        { method: 'GET', path: '/api/log/self' },
        { method: 'GET', path: '/api/usage/token/' },
      ],
      sections: [
        {
          id: 'bm-sub',
          title: '1. 充值与余额查询',
          paragraphs: [
            '按量充值永久有效、没有强制月费，也支持兑换码和套餐订阅。平时直接在控制台「钱包」页查看余额；脚本或客户端查询单把密钥剩余额度可请求 GET /api/usage/token/（末尾斜杠不可省略）。',
          ],
        },
        {
          id: 'bm-refund',
          title: '2. 失败免扣与流水对账',
          paragraphs: [
            '上游超时或通道异常导致的失败请求会自动退还预扣。进入控制台「使用日志」可核对每次请求的实际消耗、缓存命中折扣、路由倍率与精准金额。',
          ],
        },
      ],
      snippets: {
        curl: `# 查询当前 API 密钥的可用额度（注意末尾斜杠 /）\ncurl ${root}/api/usage/token/ -H "Authorization: Bearer $MAGIROUTER_API_KEY"`,
        python: `# 每次成功响应均携带标准 usage 字段，可直接对照控制台日志`,
        node: `// 每次成功响应均携带标准 usage 字段，可直接对照控制台日志`,
        json: `{ "billing_mode": "pay-as-you-go", "failed_request_cost": "$0.0000" }`,
      },
      responseTitle: 'Billing Summary',
      responseJson: `{\n  "currency": "USD",\n  "exchange_mode": "1:1",\n  "failed_call_deduction": 0\n}`,
    },
    {
      id: 'api-keys-guide',
      group: '资源',
      title: 'API 密钥管理',
      summary:
        '为不同应用与环境创建独立密钥，配置额度上限、过期时间、IP 白名单与可用模型范围。',
      urlLabel: 'Keys Path',
      urlValue: '/keys',
      endpoints: [{ method: 'GET', path: '/api/token/' }],
      sections: [
        {
          id: 'ak-scope',
          title: '1. 最小权限隔离策略',
          paragraphs: [
            '建议按项目或环境拆分 API 密钥，并为测试密钥设置独立额度上限与可用模型白名单，避免单一密钥泄露影响整个账户余额。',
          ],
        },
        {
          id: 'ak-boundary',
          title: '2. 推理密钥与系统访问令牌',
          paragraphs: [
            'sk-... 密钥仅用于模型推理调用；如需脚本管理账户或查询统计，请在「安全与访问」页面单独创建系统访问令牌（Access Token）。',
          ],
        },
      ],
      snippets: {
        curl: `curl ${v1}/models -H "Authorization: Bearer sk-your-project-key"`,
        python: `# 建议通过环境变量注入密钥，切勿提交到 Git 仓库\napi_key = os.environ["MAGIROUTER_API_KEY"]`,
        node: `// 建议通过环境变量注入密钥，切勿提交到 Git 仓库\nconst apiKey = process.env.MAGIROUTER_API_KEY`,
        json: `{ "key_prefix": "sk-", "supports_quota_cap": true, "supports_model_allowlist": true }`,
      },
      responseTitle: 'Key Policy',
      responseJson: `{\n  "scoped_models": true,\n  "ip_allowlist": true,\n  "expiration_support": true\n}`,
    },
    {
      id: 'security-auth',
      group: '资源',
      title: '账户安全',
      summary:
        '通过强密码策略、两步验证 (2FA)、Passkey 通行密钥与完整审计日志保护账户资产。',
      urlLabel: 'Security Path',
      urlValue: '/security',
      endpoints: [{ method: 'GET', path: '/api/user/self' }],
      sections: [
        {
          id: 'sa-mfa',
          title: '1. 两步验证 (2FA) 与 Passkey',
          paragraphs: [
            '在控制台「安全与访问」页面可绑定 TOTP 两步验证（兼容 1Password / Google Authenticator）并注册 Passkey 通行密钥。',
          ],
        },
        {
          id: 'sa-audit',
          title: '2. 审计日志追溯',
          paragraphs: [
            '密钥创建、额度修改、安全设置变更等关键操作均可在「审计日志」追溯时间、来源 IP 与执行记录。',
          ],
        },
      ],
      snippets: {
        curl: `# 管理操作请在控制台「安全与访问」页面完成，并启用 2FA 保护`,
        python: `# 切勿在前端浏览器或公开客户端中硬编码 API Key`,
        node: `// 切勿在前端浏览器或公开客户端中硬编码 API Key`,
        json: `{ "totp_2fa": true, "passkey": true, "audit_logs": true }`,
      },
      responseTitle: 'Security Features',
      responseJson: `{\n  "totp_enabled": true,\n  "passkey_supported": true,\n  "audit_trail": true\n}`,
    },
  ]

  // 总览选择到原生接口或同步专用型号时，与型号页共用示例，避免发送不支持的异步参数。
  const imageVariant = options?.imageModel?.model_contract?.variants.find(
    (item) => item.category === 'image'
  )
  const imageProfile = resolveImageModelProfile(
    models.image,
    imageVariant?.group,
    imageVariant,
    options?.imageModel?.model_contract?.spec_version
  )
  if (imageVariant || imageProfile.midjourneySyncGrid) {
    const article = defaults.find((item) => item.id === 'task-media-ops')
    if (article) {
      const sample = buildModelDocArticle(
        models.image,
        root,
        {
          cap: 'image',
          vendor: '',
          models: [models.image],
          name: models.image,
        },
        options?.imageModel
      )
      article.snippets = sample.snippets
      article.responseTitle = sample.responseTitle
      article.responseJson = sample.responseJson
      article.urlValue = sample.urlValue
      article.endpoints = sample.endpoints
      article.summary = `下表介绍网关交付模式。当前示例使用 ${models.image}，仅可使用该型号公开规格中支持的参数和交付方式。`
    }
  } else if (models.image.toLowerCase() === 'flux-3-image') {
    const article = defaults.find((item) => item.id === 'task-media-ops')
    if (article) {
      const flux = buildFlux3Guide(models.image, i18next.getFixedT('zhCN'))
      article.snippets = mediaSnippets(
        { ...flux.payload, async: true },
        `${v1}/images/generations`
      )
      article.summary =
        '下表介绍网关的通用交付模式。当前示例使用 FLUX 3 Image，仅支持同步和后台异步文生图，不使用流式输出或自定义图片格式。'
    }
  }

  const overrides = options?.config?.articles
  if (!overrides || overrides.length === 0) {
    return defaults
  }

  const overrideMap = new Map<string, DocsArticleOverride>(
    overrides.map((item) => [item.id, item])
  )
  const builtInIds = new Set(defaults.map((item) => item.id))

  const merged: Array<{ article: DocsArticle; order: number; index: number }> =
    []

  defaults.forEach((article, index) => {
    const override = overrideMap.get(article.id)
    if (!override) {
      merged.push({ article, order: index * 10, index })
      return
    }
    if (override.hidden) return
    const nextArticle: DocsArticle = {
      ...article,
      group: override.group ?? article.group,
      title: override.title ?? article.title,
      summary: override.summary ?? article.summary,
      urlLabel: override.url_label ?? article.urlLabel,
      urlValue: override.url_value
        ? applyDocsPlaceholders(override.url_value, vars)
        : article.urlValue,
      endpoints: override.endpoints ?? article.endpoints,
      markdown: override.markdown
        ? applyDocsPlaceholders(override.markdown, vars)
        : article.markdown,
      snippets: {
        curl: override.snippets?.curl
          ? applyDocsPlaceholders(override.snippets.curl, vars)
          : article.snippets.curl,
        python: override.snippets?.python
          ? applyDocsPlaceholders(override.snippets.python, vars)
          : article.snippets.python,
        node: override.snippets?.node
          ? applyDocsPlaceholders(override.snippets.node, vars)
          : article.snippets.node,
        json: override.snippets?.json
          ? applyDocsPlaceholders(override.snippets.json, vars)
          : article.snippets.json,
      },
      responseTitle: override.response_title ?? article.responseTitle,
      responseJson: override.response_json
        ? applyDocsPlaceholders(override.response_json, vars)
        : article.responseJson,
    }
    merged.push({
      article: nextArticle,
      order: override.order ?? index * 10,
      index,
    })
  })

  overrides.forEach((override, offset) => {
    if (builtInIds.has(override.id) || override.hidden) return
    if (!override.group || !override.title) return
    const customArticle: DocsArticle = {
      id: override.id,
      group: override.group,
      title: override.title,
      summary: override.summary ?? '',
      urlLabel: override.url_label ?? 'Base URL',
      urlValue: override.url_value
        ? applyDocsPlaceholders(override.url_value, vars)
        : primaryEntryUrl,
      endpoints: override.endpoints ?? [],
      sections: [],
      markdown: override.markdown
        ? applyDocsPlaceholders(override.markdown, vars)
        : '',
      snippets: {
        curl: override.snippets?.curl
          ? applyDocsPlaceholders(override.snippets.curl, vars)
          : '',
        python: override.snippets?.python
          ? applyDocsPlaceholders(override.snippets.python, vars)
          : '',
        node: override.snippets?.node
          ? applyDocsPlaceholders(override.snippets.node, vars)
          : '',
        json: override.snippets?.json
          ? applyDocsPlaceholders(override.snippets.json, vars)
          : '',
      },
      responseTitle: override.response_title ?? 'Response · 200 OK',
      responseJson: override.response_json
        ? applyDocsPlaceholders(override.response_json, vars)
        : '',
    }
    merged.push({
      article: customArticle,
      order: override.order ?? 1000 + offset * 10,
      index: defaults.length + offset,
    })
  })

  merged.sort(
    (left, right) => left.order - right.order || left.index - right.index
  )
  return merged.map((entry) => entry.article)
}

function isGeminiNativeImageModel(modelId: string): boolean {
  return /^gemini.*(image|banana)|^nano-banana/i.test(modelId)
}

function isGeminiTtsModel(modelId: string): boolean {
  return /^gemini.*tts/i.test(modelId)
}

function isMidjourneyModel(modelId: string): boolean {
  return /^midjourney|^mj-/i.test(modelId)
}

function isSeedAudioTaskModel(modelId: string): boolean {
  return /^(?:doubao-)?seed[-.]?(?:audio|tts)/i.test(modelId)
}

function isSunoModel(modelId: string): boolean {
  return /^suno/i.test(modelId)
}

function canonicalVideoToolId(modelId: string): string {
  const lower = modelId.trim().toLowerCase()
  if (
    lower === 'kivo-erase-subtitles' ||
    lower === 'kivo-video-upscale' ||
    lower === 'kivo-video-edit' ||
    lower === 'kivo-video-extend'
  ) {
    return lower.slice('kivo-'.length)
  }
  return lower
}

export function isVideoToolModel(modelId: string): boolean {
  const canonical = canonicalVideoToolId(modelId)
  return (
    canonical === 'erase-subtitles' ||
    canonical === 'video-upscale' ||
    canonical === 'video-edit' ||
    canonical === 'video-extend' ||
    canonical === 'relayvsr-upscale'
  )
}

function isDeepSeekToolModel(modelId: string): boolean {
  const lower = modelId.trim().toLowerCase()
  return lower === 'deepseek-search' || lower === 'deepseek-fetch'
}

function getModelEndpointPath(
  cap: DocsModality,
  modelId: string,
  vendor: string
): string {
  const lower = modelId.trim().toLowerCase()
  if (lower === 'deepseek-search') return '/v1/tools/search'
  if (lower === 'deepseek-fetch') return '/v1/tools/fetch'
  if (cap === 'image') {
    if (isGeminiNativeImageModel(modelId)) {
      return `/v1beta/models/${modelId}:generateContent`
    }
    return '/v1/images/generations'
  }
  if (cap === 'video' || isVideoToolModel(modelId)) return '/v1/videos'
  if (cap === 'audio') {
    if (isGeminiTtsModel(modelId)) {
      return `/v1beta/models/${modelId}:generateContent`
    }
    if (isSeedAudioTaskModel(modelId)) {
      return '/v1/audio/generations'
    }
    if (isSunoModel(modelId)) {
      return '/v1/chat/completions'
    }
    return modelId.includes('whisper')
      ? '/v1/audio/transcriptions'
      : '/v1/audio/speech'
  }
  return vendor === 'Anthropic' ? '/v1/messages' : '/v1/chat/completions'
}

function buildModelRequestObject(
  cap: DocsModality,
  modelId: string
): Record<string, unknown> {
  const lower = modelId.toLowerCase()
  if (lower === 'deepseek-search') {
    return { query: 'MagiRouter 统一 API 网关', count: 5 }
  }
  if (lower === 'deepseek-fetch') {
    return { url: 'https://example.com/article' }
  }
  if (cap === 'image') {
    if (isGeminiNativeImageModel(modelId)) {
      return {
        contents: [
          { role: 'user', parts: [{ text: '极简陶瓷花瓶静物摄影，柔光构图' }] },
        ],
        generationConfig: {
          responseModalities: ['TEXT', 'IMAGE'],
          imageConfig: { aspectRatio: '1:1', imageSize: '1K' },
        },
      }
    }
    if (isMidjourneyModel(modelId)) {
      return {
        model: modelId,
        prompt: '极简建筑摄影，晨光与几何阴影',
        aspect_ratio: '16:9',
        ...(lower.includes('4k') ? { resolution: '4k' } : {}),
        n: 1,
      }
    }
    if (lower === 'flux-3-image') {
      return buildFlux3Guide(modelId, i18next.getFixedT('zhCN')).payload
    }
    if (lower === 'flux-2-pro') {
      return {
        model: modelId,
        prompt: '电影感产品图，柔和自然光，主体清晰',
        size: '1:1',
        n: 1,
      }
    }
    if (lower.startsWith('moss-image')) {
      return {
        model: modelId,
        prompt: '极简海报排版，中文主标题清晰锐利，留白均衡',
        size: '1024x1024',
        n: 1,
        prompt_enhance: false,
      }
    }
    return {
      model: modelId,
      prompt: '极简黑白摄影风格，柔光静物构图',
      ...(/^(gpt-image-2|grok-imagine-image)/.test(lower) ? { n: 1 } : {}),
    }
  }
  if (cap === 'audio') {
    if (isSeedAudioTaskModel(modelId)) {
      if (lower.includes('tts')) {
        return {
          model: modelId,
          prompt: '欢迎使用 MagiRouter 统一模型网关。',
          voice_id: 'zh_female_qingxin',
        }
      }
      return {
        model: modelId,
        scenario: lower.includes('video') ? 'video-dubbing' : 'text-reading',
        prompt: '轻快温暖的旁白，伴随轻微咖啡馆环境音',
        ...(lower.includes('video')
          ? { video_urls: ['https://example.com/source.mp4'] }
          : { voice_id: 'zh_female_qingxin' }),
      }
    }
    if (lower.startsWith('moss-tts')) {
      return {
        model: modelId,
        input: '欢迎使用 MagiRouter 统一模型网关。',
        voice_id: 'default',
        expected_duration_sec: 4,
        stream: false,
      }
    }
    if (lower.startsWith('minimax-speech')) {
      return {
        model: modelId,
        input: '欢迎使用 MagiRouter 统一模型网关。',
        voice: 'male-qn-qingse',
        speed: 1,
        response_format: 'mp3',
      }
    }
    if (isGeminiTtsModel(modelId)) {
      return {
        contents: [
          {
            role: 'user',
            parts: [{ text: '用沉稳清晰的中文朗读：欢迎使用 MagiRouter。' }],
          },
        ],
        generationConfig: {
          responseModalities: ['AUDIO'],
        },
      }
    }
    if (isSunoModel(modelId)) {
      return {
        model: modelId,
        messages: [
          {
            role: 'user',
            content: '生成一段 60 秒温暖治愈的木吉他纯音乐，节奏轻柔舒缓',
          },
        ],
      }
    }
    return {
      model: modelId,
      voice: 'marin',
      input: '欢迎使用 MagiRouter 统一模型网关。',
    }
  }
  return {
    model: modelId,
    messages: [{ role: 'user', content: '请简要分析这段架构设计的优缺点' }],
  }
}

function buildModelParameterSection(
  cap: DocsModality,
  modelId: string,
  video?: VideoGuide,
  imageProfile?: ImageModelProfile,
  hasImageSpec = false
): DocsSection | null {
  if (video) {
    return {
      id: 'model-params',
      title: '2. 视频参数与限制',
      paragraphs: [
        '下表仅适用于当前模型。未支持的字段请直接省略。示例中的素材地址需替换为实际可访问的链接。',
        ...video.notes,
        '提交后取返回的 id，使用 GET /v1/videos/{task_id} 查询状态；completed 后使用 GET /v1/videos/{task_id}/content 下载。',
      ],
      table: { headers: ['参数', '可用值 / 限制', '说明'], rows: video.rows },
    }
  }
  const lower = modelId.toLowerCase()
  if (lower === 'deepseek-search') {
    return {
      id: 'model-params',
      title: '2. 联网搜索参数说明',
      paragraphs: [
        '通过 POST /v1/tools/search 直调 DeepSeek 联网搜索接口，按成功请求计费，空结果或服务异常不扣费。',
      ],
      table: {
        headers: ['参数', '类型 / 限制', '说明'],
        rows: [
          [
            'query',
            'string（必填）',
            '搜索关键词，支持 site: / -site: 与精确引号',
          ],
          ['count', 'integer（1–50）', '返回结果条数，默认 10'],
          [
            'ori_question',
            'string（可选）',
            '用户原始问题，用于优化检索意图理解',
          ],
          [
            'need_content',
            'boolean（可选）',
            '是否在返回结果中内联网页正文摘录',
          ],
        ],
      },
    }
  }
  if (lower === 'deepseek-fetch') {
    return {
      id: 'model-params',
      title: '2. 网页抓取参数说明',
      paragraphs: [
        '通过 POST /v1/tools/fetch 抓取目标网页并转换为结构化 Markdown 正文，按成功请求计费。',
      ],
      table: {
        headers: ['参数', '类型 / 限制', '说明'],
        rows: [
          [
            'url',
            'string（必填）',
            '目标网页 HTTP/HTTPS URL，返回页面标题与 Markdown 正文',
          ],
        ],
      },
    }
  }
  if (cap === 'image') {
    if (imageProfile?.family === 'midjourney-v8.2') {
      const grid = imageProfile.midjourneySyncGrid
      const followUps = hasImageSpec
        ? '可使用原任务返回的 U/V 按钮续作，放大另计。'
        : '「生图」专线支持查询任务，可使用原任务返回的 U/V 按钮续作，放大另计。'
      const rows = [
        [
          'prompt',
          'string',
          `必填，含参数最多 ${imageProfile.maxPromptLength} 字符`,
        ],
        [
          grid ? 'size' : 'aspect_ratio',
          imageProfile.sizeSpec.aspectRatios.join(' / '),
          '画幅比例',
        ],
        [
          grid ? 'image' : 'images',
          grid ? 'string' : 'string[]',
          `最多 ${imageProfile.maxReferences} 张参考图`,
        ],
      ]
      if (!grid) {
        rows.push(
          [
            'stylize / chaos / seed / weird / raw / tile',
            'number / boolean',
            '风格化、变化度、随机种子等',
          ],
          ['sref / sw', 'string / number', '风格参考图与权重'],
          [
            'operation / task_id / index / custom_id',
            'string / number',
            '仅限原任务支持的后续操作',
          ]
        )
      }
      return {
        id: 'model-params',
        title: '2. 图片参数与按次计费说明',
        paragraphs: [
          `${modelId} 使用 POST /v1/images/generations，n 固定为 1，每次返回 4 张候选图，整组只计 1 次任务费。`,
          grid
            ? '同步返回，不支持 U/V 续作，无需轮询。提示词已含 --ar 时省略 size。'
            : followUps,
        ],
        table: { headers: ['参数', '类型 / 取值', '说明'], rows },
      }
    }
    // 由契约给出的参数和值已经列在公开规格表中，不能再叠加按名称推断的旧说明。
    if (hasImageSpec) return null
    if (lower === 'midjourney-niji-8') {
      return {
        id: 'model-params',
        title: '2. 单图参数与计费说明',
        paragraphs: [
          'Niji 8 同步调用 POST /v1/images/generations，每次返回 1 张成图，按张计费。不支持 U/V 续作。',
          '不支持 cref、oref，也不能在提示词中使用 --cref 或 --oref。',
        ],
        table: {
          headers: ['参数', '类型 / 取值', '说明'],
          rows: [
            ['prompt', 'string', '必填，最多 1000 字符'],
            ['n', '1', '每次生成 1 张'],
            ['aspect_ratio', '宽:高', '默认 1:1，例如 16:9'],
            ['input_images', 'string[]', '最多 14 张 HTTPS 或 Data URL 参考图'],
            [
              'sref',
              'string[]',
              '最多 14 张 HTTPS 风格参考图，与 input_images 分别计数',
            ],
            ['style', 'string', '可选，指定风格'],
          ],
        },
      }
    }
    if (lower === 'midjourney-v9-单张') {
      return {
        id: 'model-params',
        title: '2. 单图参数与计费说明',
        paragraphs: [
          'V9-单张 每次返回 1 张标准成图，按张计费，不支持 4K 或 U/V 续作。请同步调用 POST /v1/images/generations，网关负责查询原订单。超时后先查任务记录，勿重复提交。',
        ],
        table: {
          headers: ['参数', '类型 / 取值', '说明'],
          rows: [
            ['prompt', 'string', '必填，最多 1000 字符'],
            ['n', '1', '每次生成 1 张'],
            ['aspect_ratio', '宽:高', '默认 1:1，例如 16:9'],
            ['images', 'string[]', '最多 20 张 HTTPS 或 Data URL 参考图'],
            ['sref', 'string[]', '最多 14 张 HTTPS 风格参考图'],
          ],
        },
      }
    }
    if (isMidjourneyModel(modelId)) {
      const fastV9 = lower === 'midjourney-v9'
      const is4k = lower.includes('4k')
      const followUps = fastV9
        ? 'Fast V9 不支持付费续作。'
        : '仅可使用原渠道返回的 U/V 按钮，不支持跨渠道续作。放大另计。'
      return {
        id: 'model-params',
        title: '2. 扁平参数与按次计费说明',
        paragraphs: [
          is4k
            ? 'midjourney-v9-4k 自动锁定 V9 与 4K 分辨率，按次计费且固定输出 1 张 4K 放大成图；U1–U4 / V1–V4 后续操作依赖上游 task_id 与 custom_id，不支持跨渠道滑落。'
            : `${modelId} 使用顶层扁平参数直调 /v1/images/generations。n 固定为 1，生图一次返回 4 张候选图，整组只计 1 次任务费，不要传 n=4。${followUps}`,
        ],
        table: {
          headers: ['参数', '类型 / 取值', '说明'],
          rows: [
            [
              'aspect_ratio',
              '1:1 / 16:9 / 9:16 / 3:2 / 2:3 / 4:3 / 3:4 / 5:4 / 4:5 / 21:9',
              '画幅比例（顶层扁平字段）',
            ],
            [
              'images',
              'string[]（最多 5 张）',
              is4k
                ? '参考图公网 URL（免费）'
                : 'Fast 支持最多 4 张 JPEG、PNG 或 WebP Data URL，合计不超过 8 MiB。HTTPS 或第 5 张参考图依赖备线。',
            ],
            [
              'stylize / chaos / seed / weird / raw / tile',
              'number / boolean',
              '风格化（0–1000）、变化度（0–100）、随机种子、奇异度（0–3000）等',
            ],
            ['sref / sw', 'string / number', '风格参考图与权重（0–1000）'],
            ...(fastV9
              ? []
              : [
                  [
                    'operation / task_id / index / custom_id',
                    'string / number',
                    '仅限原渠道任务支持的后续操作',
                  ],
                ]),
            ...(is4k
              ? [['resolution', '固定 "4k"', '网关已锁定 V9 + 4K，固定返 1 张']]
              : []),
          ],
        },
      }
    }
    if (lower === 'flux-3-image') {
      return {
        id: 'model-params',
        title: '2. 分辨率分档与调用限制',
        paragraphs: [
          'FLUX 3 Image 仅支持文生图，按请求的分辨率档位计费，每次生成 1 张。需要 4 张请提交 4 次请求。只传 model 和 prompt 时，默认使用 1k、1:1。',
          '在 JSON 顶层用 resolution 选择档位，用 aspect_ratio 指定画幅。例如，生成 2K 横图时，传入 "resolution": "2k" 和 "aspect_ratio": "16:9"。画幅也可写作 aspectRatio 或 ratio，三种写法选一种即可。',
          '同步请求成功后，从 data[0].url 读取图片地址。',
        ],
        table: {
          headers: ['参数', '可用值', '说明'],
          rows: buildFlux3Guide(modelId, i18next.getFixedT('zhCN')).rows,
        },
      }
    }
    if (lower === 'flux-2-pro') {
      return {
        id: 'model-params',
        title: '2. 参数与参考图说明',
        paragraphs: [
          'flux-2-pro 通过 POST /v1/images/generations 支持文生图与参考图生成。每次只生成 1 张，需要 4 张请提交 4 次请求。参考图不算成图。',
        ],
        table: {
          headers: ['参数', '可用值', '说明'],
          rows: [
            [
              'size',
              '1:1 / 4:3 / 3:4 / 16:9 / 9:16',
              '按画幅自动决定输出分辨率',
            ],
            [
              'image / images',
              '最多 6 张参考图',
              '支持单图 image 或多图 images 数组',
            ],
            ['n', '固定 1', '每次请求输出 1 张'],
          ],
        },
      }
    }
    if (lower.startsWith('moss-image')) {
      return {
        id: 'model-params',
        title: '2. 参数与输出说明',
        paragraphs: [
          'moss-image-sft-1.0 兼容 /v1/images/generations，仅支持 n=1 与 url 输出，默认关闭可见水印，按标准/高清尺寸及 prompt_enhance 分档计费。',
        ],
        table: {
          headers: ['参数', '可用值', '说明'],
          rows: [
            [
              'size',
              '1024x1024 等标准档 / 2048x2048 等高清档',
              '决定标准或高清计费档位',
            ],
            [
              'prompt_enhance',
              'boolean（默认 false）',
              '开启提示词增强将切换至增强档计费',
            ],
            ['n / response_format', '固定 1 / url', '不支持多张与 b64_json'],
          ],
        },
      }
    }
    if (isGeminiNativeImageModel(modelId)) {
      return {
        id: 'model-params',
        title: '2. Gemini 原生端点与分组差异',
        paragraphs: [
          '该模型推荐使用 Gemini 原生端点 POST /v1beta/models/{model}:generateContent（支持 x-goog-api-key 或 Authorization: Bearer）。',
          '原生接口不支持 n 指定张数；需要 4 张独立成图时请分 4 次提交。固定价分组按实际返回的最终图片计费，输入参考图和思考过程图不收费。',
        ],
        table: {
          headers: ['分组', '定位', '说明'],
          rows: [
            [
              '「生图」官 Key',
              'Vertex AI 官方直连',
              '按 Token 计费，实际价格以模型广场为准',
            ],
            [
              '「生图」专线 / 「生图」官渠',
              '稳定中档（按张）',
              '主线路高稳 + 备用线路高可用兜底',
            ],
            [
              '「生图」特惠',
              '低价档（按张）',
              '仅高性价比单线路，无高价线路兜底',
            ],
          ],
        },
      }
    }
    if (lower.startsWith('seedream')) {
      return {
        id: 'model-params',
        title: '2. 出图数量与分辨率限制',
        paragraphs: [
          'n 固定为 1。独立成图按张计费；分层拆解得到的底图和各图层合计为 1 份，不是多张独立成图。',
          lower === 'seedream-5.0-pro'
            ? '不支持连续出图，需要 4 张请提交 4 次请求。分辨率可选 1K / 1.5K / 2K，最多 10 张参考图。'
            : '不支持连续出图，需要 4 张请提交 4 次请求。分辨率和参考图上限以所选模型 ID 的规格为准。',
        ],
      }
    }
    if (/^(gpt-image-2|grok-imagine-image)/.test(lower)) {
      const gpt = lower.startsWith('gpt-image')
      return {
        id: 'model-params',
        title: '2. 批量出图与结算',
        paragraphs: [
          '顶层 n 支持 1–10，默认 1。n=4 表示一次请求生成 4 张独立图片，网关不拆成 4 次请求。具体交付数量取决于所选线路。',
          '固定价按张计费：先按 n 预扣，正常完成后按实际成功成图数结算，少出退差额，生成失败退回预扣。参考图、流式预览、GIF 帧数和异步查询不另计张数。',
          ...(gpt && !lower.endsWith('-web')
            ? ['「生图」官 Key 按 Token 用量计费，不再按图片数量乘算。']
            : []),
          ...(gpt ? ['支持 SVG 的型号在输出 SVG 时只能传 n=1。'] : []),
        ],
        table: {
          headers: ['参数', '可用值', '说明'],
          rows: [['n', '1–10', '遍历 data 中的 url 或 b64_json 读取成图']],
        },
      }
    }
  }
  return null
}

function buildModelCurlSnippet(
  cap: DocsModality,
  root: string,
  v1: string,
  modelId: string,
  endpointPath: string
): string {
  const targetUrl = endpointPath.startsWith('/v1beta/')
    ? `${root}${endpointPath}`
    : `${v1}${endpointPath.replace(/^\/v1/, '')}`
  if (cap === 'audio' && endpointPath === '/v1/audio/transcriptions') {
    return `curl ${v1}/audio/transcriptions \\\n  -H "Authorization: Bearer $MAGIROUTER_API_KEY" \\\n  -F "model=${modelId}" \\\n  -F "file=@sample.mp3"`
  }
  const bodyJson = JSON.stringify(
    buildModelRequestObject(cap, modelId),
    null,
    2
  )
  const outputFlag =
    cap === 'audio' && endpointPath === '/v1/audio/speech'
      ? ' --output speech.mp3'
      : ''
  const authHeader = endpointPath.startsWith('/v1beta/')
    ? 'x-goog-api-key: $MAGIROUTER_API_KEY'
    : 'Authorization: Bearer $MAGIROUTER_API_KEY'
  return `curl ${targetUrl} \\\n  -H "${authHeader}" \\\n  -H "Content-Type: application/json" \\\n  -d '${bodyJson}'${outputFlag}`
}

function buildModelPythonSnippet(
  cap: DocsModality,
  root: string,
  v1: string,
  modelId: string,
  endpointPath: string
): string {
  const targetUrl = endpointPath.startsWith('/v1beta/')
    ? `${root}${endpointPath}`
    : `${v1}${endpointPath.replace(/^\/v1/, '')}`
  const bodyJson = JSON.stringify(
    buildModelRequestObject(cap, modelId),
    null,
    2
  )
  if (
    cap === 'image' &&
    !isGeminiNativeImageModel(modelId) &&
    !isMidjourneyModel(modelId) &&
    !modelId.toLowerCase().startsWith('flux-') &&
    !modelId.toLowerCase().startsWith('moss-image')
  ) {
    return `import os\nfrom openai import OpenAI\n\nclient = OpenAI(base_url="${v1}", api_key=os.environ["MAGIROUTER_API_KEY"])\nres = client.images.generate(model="${modelId}", prompt="极简黑白摄影风格，柔光静物构图")\nfor image in res.data:\n    print(image.url or image.b64_json)`
  }
  if (cap === 'text') {
    return `import os\nfrom openai import OpenAI\n\nclient = OpenAI(base_url="${v1}", api_key=os.environ["MAGIROUTER_API_KEY"])\nres = client.chat.completions.create(\n    model="${modelId}",\n    messages=[{"role": "user", "content": "请简要分析这段架构设计的优缺点"}],\n)\nprint(res.choices[0].message.content)`
  }
  if (cap === 'audio' && endpointPath === '/v1/audio/transcriptions') {
    return `import os\nfrom openai import OpenAI\n\nclient = OpenAI(base_url="${v1}", api_key=os.environ["MAGIROUTER_API_KEY"])\n# 请按需调用 client.audio.transcriptions.create\nprint("Model ready:", "${modelId}")`
  }
  const headerExpr = endpointPath.startsWith('/v1beta/')
    ? '{"x-goog-api-key": os.environ["MAGIROUTER_API_KEY"]}'
    : '{"Authorization": f"Bearer {os.environ[\'MAGIROUTER_API_KEY\']}"}'
  const pythonBody = bodyJson
    .replaceAll(': true', ': True')
    .replaceAll(': false', ': False')
    .replaceAll(': null', ': None')
  const tail =
    cap === 'audio' && endpointPath === '/v1/audio/speech'
      ? 'with open("speech.mp3", "wb") as f:\n    f.write(res.content)'
      : 'print(res.json())'
  return `import os, requests\n\nres = requests.post(\n    "${targetUrl}",\n    headers=${headerExpr},\n    json=${pythonBody},\n)\n${tail}`
}

function buildModelJsonSnippet(cap: DocsModality, modelId: string): string {
  return JSON.stringify(buildModelRequestObject(cap, modelId), null, 2)
}

export interface BuildModelDocOptions {
  recommendedEntry?: DocsEntryEndpoint
  override?: DocsModelOverride
}

export function resolveDocsTextProtocol(model?: PricingModel) {
  const supported = modelProtocols(
    model?.model_contract,
    model?.supported_endpoint_types
  )
  const first = model?.model_contract?.variants.find(
    (variant) => variant.category === 'text'
  )
  // Keep an existing native example; only change which OpenAI format is preferred.
  const native = supported.find(
    (option) =>
      (option.value === 'anthropic' || option.value === 'gemini') &&
      (first
        ? option.modelProtocol === first.protocol
        : option.id === model?.supported_endpoint_types?.[0])
  )
  return resolveProtocol(supported, native?.value)?.modelProtocol
}

export function buildModelDocArticle(
  modelId: string,
  baseUrl: string,
  family: DocsModelFamily,
  liveModel?: PricingModel,
  options?: BuildModelDocOptions
): DocsArticle {
  const root = resolveApiRoot(baseUrl)
  const v1 = `${root}/v1`
  const cap = family.cap
  const override = options?.override
  const vars = { baseUrl: root, v1Url: v1, model: modelId }

  const variants = liveModel?.model_contract?.variants ?? []
  const specVersion = liveModel?.model_contract?.spec_version
  const contractSection = modelContractSection(
    variants,
    override?.capabilities,
    specVersion
  )
  const protocol =
    cap === 'text' && !override?.endpoint_path && !isDeepSeekToolModel(modelId)
      ? resolveDocsTextProtocol(liveModel)
      : undefined
  const example = variants.find(
    (variant) =>
      variant.category === cap && (!protocol || variant.protocol === protocol)
  )
  const chat = toChatProtocol(protocol ?? example?.protocol)
  const exampleEndpoints = example ? variantEndpoints(example) : []
  let examplePath = exampleEndpoints
    .find((path) => path.startsWith('/'))
    ?.replace('{model}', encodeURIComponent(modelId))
  if (chat) examplePath = getProtocolEndpointPath(chat, modelId, false)
  if (example?.protocol === 'google-images') {
    examplePath = getGeminiImageEndpointPath(modelId)
  }
  if (example?.protocol === 'openai-images' && !examplePath) {
    examplePath =
      exampleEndpoints.some((endpoint) =>
        ['image-edits', 'image-edit'].includes(endpoint)
      ) &&
      (!exampleEndpoints.includes('image-generation') ||
        !supportsImageTask(example, 'generate'))
        ? '/v1/images/edits'
        : '/v1/images/generations'
  }
  if (
    cap === 'audio' &&
    !example &&
    liveModel?.supported_endpoint_types?.some((item) =>
      item.includes('transcription')
    )
  ) {
    examplePath = '/v1/audio/transcriptions'
  }
  const endpointPath =
    override?.endpoint_path ||
    examplePath ||
    getModelEndpointPath(cap, modelId, family.vendor)

  const availableGroups = variants.length
    ? [...new Set(variants.map((variant) => variant.group))]
    : liveModel?.enable_groups
  const groupsText = availableGroups?.join(' / ') || 'default'

  const targetUrl = endpointPath.startsWith('/v1beta/')
    ? `${root}${endpointPath}`
    : `${v1}${endpointPath.replace(/^\/v1/, '')}`
  const isVideoLike = cap === 'video' || (!example && isVideoToolModel(modelId))
  const exampleModel = mediaVariantModel(liveModel, example)
  const video = isVideoLike
    ? buildVideoGuide(exampleModel ?? modelId, i18next.getFixedT('zhCN'))
    : undefined
  const legacyGroup =
    liveModel?.enable_groups?.length === 1
      ? liveModel.enable_groups[0]
      : undefined
  const imageProfile =
    cap === 'image'
      ? resolveImageModelProfile(modelId, legacyGroup, example, specVersion)
      : undefined
  const v8 = imageProfile?.family === 'midjourney-v8.2'
  const discountGridOnly = imageProfile?.midjourneySyncGrid
  let snippets = video && mediaSnippets(video.payload, targetUrl)
  if (!example && discountGridOnly) {
    snippets = mediaSnippets(
      {
        model: modelId,
        prompt: '极简建筑摄影，晨光与几何阴影',
        n: 1,
        size: '16:9',
      },
      targetUrl
    )
  }
  let body: object | undefined
  const native = example?.protocol === 'google-images'
  if (!override?.endpoint_path) {
    if (chat) {
      body = buildProtocolRequestBody(chat, {
        model: modelId,
        messages: [{ role: 'user', content: 'Hello' }],
        stream: false,
      })
    } else if (example && imageProfile) {
      body = buildImageRequestPayload({
        model: modelId,
        prompt: 'A ceramic vase in soft light',
        references: imageExampleReferences(
          example,
          endpointPath.endsWith('/edits')
        ),
        profile: imageProfile,
        params: createDefaultImageParams(imageProfile, undefined, undefined, {
          useGeminiNative: native,
        }),
        useGeminiNative: native,
      })
    }
  }
  if (body) {
    const headers = getProtocolPreviewHeaders(
      chat ?? (native ? 'gemini_v1beta' : 'openai_chat')
    )
    const headerJson = JSON.stringify(headers)
    const json = JSON.stringify(body, null, 2)
    snippets = {
      json,
      curl: buildCurlPreview(body, root, { path: endpointPath, headers }),
      python: `import json, os, requests\n\nheaders = ${headerJson}\nheaders = {k: v.replace('$MAGIROUTER_API_KEY', os.environ['MAGIROUTER_API_KEY']) for k, v in headers.items()}\nres = requests.post(${JSON.stringify(targetUrl)}, headers=headers, json=json.loads(${JSON.stringify(json)}))\nprint(res.json())`,
      node: `const headers = ${headerJson}\nfor (const key in headers) headers[key] = headers[key].replace('$MAGIROUTER_API_KEY', process.env.MAGIROUTER_API_KEY)\nconst res = await fetch(${JSON.stringify(targetUrl)}, { method: 'POST', headers, body: JSON.stringify(${json}) })\nconsole.log(await res.json())`,
    }
  }
  const curlSnippet =
    snippets?.curl ??
    buildModelCurlSnippet(cap, root, v1, modelId, endpointPath)
  const pythonSnippet =
    snippets?.python ??
    buildModelPythonSnippet(cap, root, v1, modelId, endpointPath)
  const transcription = endpointPath === '/v1/audio/transcriptions'
  const reqJson = transcription
    ? JSON.stringify({ model: modelId, file: '@sample.mp3' }, null, 2)
    : (snippets?.json ?? buildModelJsonSnippet(cap, modelId))
  const nodeSnippet =
    snippets?.node ??
    (transcription
      ? `import fs from 'node:fs'\nimport OpenAI from 'openai'\nconst client = new OpenAI({ baseURL: '${v1}', apiKey: process.env.MAGIROUTER_API_KEY })\nconsole.log(await client.audio.transcriptions.create({ model: ${JSON.stringify(modelId)}, file: fs.createReadStream('sample.mp3') }))`
      : undefined) ??
    (isDeepSeekToolModel(modelId) ||
    (cap === 'audio' && !transcription) ||
    isGeminiNativeImageModel(modelId) ||
    cap === 'image' ||
    modelId.toLowerCase().startsWith('flux-') ||
    modelId.toLowerCase().startsWith('moss-image')
      ? `const res = await fetch('${targetUrl}', {\n  method: 'POST',\n  headers: { ${endpointPath.startsWith('/v1beta/') ? `'x-goog-api-key': process.env.MAGIROUTER_API_KEY` : `Authorization: \`Bearer \${process.env.MAGIROUTER_API_KEY}\``}, 'Content-Type': 'application/json' },\n  body: JSON.stringify(${reqJson}),\n})\nconsole.log(${cap === 'audio' && endpointPath === '/v1/audio/speech' ? 'await res.arrayBuffer()' : 'await res.json()'})`
      : `import OpenAI from 'openai'\n\nconst client = new OpenAI({ baseURL: '${v1}', apiKey: process.env.MAGIROUTER_API_KEY })\n// 将 model 设为 '${modelId}' 即可调用\nconsole.log('${modelId}')`)
  const isAsyncAudioTask = cap === 'audio' && isSeedAudioTaskModel(modelId)
  let defaultEndpoints: DocsEndpoint[] = [
    { method: 'POST', path: endpointPath },
  ]
  if (isVideoLike && !override?.endpoint_path) {
    defaultEndpoints = [
      { method: 'POST', path: endpointPath },
      { method: 'GET', path: '/v1/videos/{task_id}' },
      { method: 'GET', path: '/v1/videos/{task_id}/content' },
    ]
  } else if (isAsyncAudioTask && !override?.endpoint_path) {
    defaultEndpoints = [
      { method: 'POST', path: '/v1/audio/generations' },
      { method: 'GET', path: '/v1/audio/generations/{task_id}' },
    ]
  } else if (
    imageProfile?.protocol === 'midjourney' &&
    !['midjourney-v9-单张', 'midjourney-niji-8'].includes(
      imageProfile.family
    ) &&
    !discountGridOnly &&
    !override?.endpoint_path
  ) {
    defaultEndpoints = [
      { method: 'POST', path: '/v1/images/generations' },
      { method: 'GET', path: '/v1/images/tasks/{task_id}' },
    ]
  }
  const astraVideo: DocsSection | undefined =
    modelId === 'gpt-6.3-astra' &&
    (endpointPath === '/v1/chat/completions' ||
      endpointPath === '/v1/responses')
      ? {
          id: 'astra-video-read',
          title: '整段视频理解（仅限已验证渠道）',
          paragraphs: [
            `使用同一把 API 密钥，以 multipart/form-data 向 POST ${v1}/files?tool=video_read 上传完整视频，字段为 file 和 purpose=user_data。tool 是网关选线参数；没有已验证渠道时上传失败，不会改用普通聊天渠道。`,
            `将返回的文件 ID 填入下方 file_id，发送至 POST ${v1}/responses。网关绑定原上传账户，不在本地切片或抽帧；上游由模型按需读取视频。`,
            '验收时按 call_id 将已完成的服务端 video_read_call 与 video_read_call_output 配对，核对 start_seconds、end_seconds 和 output.frames 中的 timestamp_seconds，再用原视频中的已知事件核对回答。只有文本、音频或诊断信息时，无法确认画面覆盖范围。',
            `处理完毕后，用上传时的密钥调用 DELETE ${v1}/files/{file_id} 删除上游文件。`,
          ],
          codeBlocks: [
            {
              title: 'POST /v1/responses',
              language: 'json',
              code: JSON.stringify(
                {
                  model: modelId,
                  tools: [{ type: 'video_read', execution: 'server' }],
                  input: [
                    {
                      role: 'user',
                      content: [
                        {
                          type: 'input_video_reference',
                          execution: 'server',
                          file_id: 'file-abc123',
                        },
                        {
                          type: 'input_text',
                          text: '球第一次落地在什么位置？请给出时间戳。',
                        },
                      ],
                    },
                  ],
                },
                null,
                2
              ),
            },
          ],
        }
      : undefined
  let paramSection = buildModelParameterSection(
    cap,
    modelId,
    video,
    imageProfile,
    !!example?.capabilities.image_profile || (specVersion === 2 && !!example)
  )
  if (example && imageProfile?.seedreamTransfer) {
    const guide = buildImageQuantityGuide(
      modelId,
      i18next.getFixedT('zhCN'),
      false,
      [example.group],
      example,
      specVersion,
      exampleModel?.billing_expr
    )
    if (guide) {
      paramSection = {
        id: 'model-params',
        title: `2. 出图数量与计费 (${example.group} · ${example.protocol})`,
        paragraphs: [
          '使用 POST /v1/images/generations。单张参考图用 image，多张用 images 字符串数组。按次费用 =（实际交付张数 × 对应尺寸单价 + 超出包含数量的参考图张数 × 参考图单价）× 分组倍率。',
        ],
        table: { headers: ['参数', '可用值 / 单价', '说明'], rows: guide.rows },
      }
    }
  } else if (paramSection && example && !v8) {
    // 参数示例只描述一条可执行线路，不把默认表格中的限制推广到其他组。
    const label = `${example.group} · ${example.protocol}`
    paramSection.title += ` (${label})`
    if (cap === 'image') {
      const caps = example.capabilities
      if (paramSection.table) {
        paramSection.table.rows = paramSection.table.rows.filter(([name]) => {
          if (caps.max_images != null || caps.max_references != null) {
            if (['image', 'images', 'input_images'].includes(name)) return false
          }
          if (caps.aspect_ratios && ['aspect_ratio', 'size'].includes(name)) {
            return false
          }
          if (caps.resolutions && name === 'resolution') return false
          return true
        })
      }
      if (isGeminiNativeImageModel(modelId)) {
        if (example.protocol === 'google-images') paramSection.table = undefined
        else paramSection = null
      } else if (
        modelId.toLowerCase().startsWith('seedream') ||
        modelId.toLowerCase() === 'flux-3-image'
      ) {
        if (caps.resolutions || caps.aspect_ratios || caps.max_images != null) {
          paramSection = null
        }
      }
    }
  }
  let markdown = override?.markdown
    ? applyDocsPlaceholders(override.markdown, vars)
    : undefined
  // A custom introduction replaces the generated article, but cannot hide
  // the current request contract from readers or exported copies.
  if (markdown) {
    const standardMedia = video
      ? endpointPath === '/v1/videos'
      : cap === 'image' && !override?.endpoint_path
    const contract = standardMedia && paramSection ? paramSection : astraVideo
    if (contract) {
      // The editor saves numbered headings; appended limits have no number.
      const original = renderSectionsToMarkdown([contract])
      const limits = original.replace(/^## \d+\. /, '## ')
      const body = markdown.replaceAll('\r\n', '\n')
      if (!body.includes(original) && !body.includes(limits)) {
        markdown = `${markdown.trimEnd()}\n\n${limits}`
      }
    }
  }
  if (markdown && contractSection) {
    const current = renderSectionsToMarkdown([contractSection])
    if (!markdown.includes(current)) {
      markdown = `${markdown.trimEnd()}\n\n${current}`
    }
  }
  const defaultResponseTitle =
    isVideoLike || isAsyncAudioTask
      ? 'Response · Async Accepted'
      : 'Response · 200 OK'
  let defaultResponseJson = `{\n  "id": "mr_01ok",\n  "model": "${modelId}",\n  "status": "ok"\n}`
  if (isVideoLike) {
    defaultResponseJson = `{\n  "id": "video_01mr",\n  "model": "${modelId}",\n  "status": "queued"\n}`
  } else if (
    cap === 'image' &&
    (v8 ||
      ['flux-3-image', 'midjourney-v9-单张', 'midjourney-niji-8'].includes(
        modelId.toLowerCase()
      ))
  ) {
    defaultResponseJson = JSON.stringify(
      {
        created: 1784300000,
        data: v8
          ? Array.from({ length: 4 }, (_, index) => ({
              url: `https://example.com/image-${index + 1}.png`,
            }))
          : [{ url: 'https://example.com/image.png' }],
      },
      null,
      2
    )
  } else if (isAsyncAudioTask) {
    defaultResponseJson = `{\n  "id": "audio_01mr",\n  "model": "${modelId}",\n  "status": "queued"\n}`
  }
  const entryHint = options?.recommendedEntry
    ? `如需切换线路，可改用 ${options.recommendedEntry.label}（${options.recommendedEntry.url}）。`
    : `线上请求使用根域名 ${root} 即可。`

  return {
    id: `model:${modelId}`,
    group: 'API 概览',
    cap,
    familyName: family.name,
    title: modelId,
    summary:
      override?.summary ||
      (liveModel &&
        withVideoCatalogLimits(liveModel, i18next.getFixedT('zhCN'))
          .description) ||
      `${modelId} 属于 ${family.name}（${DOCS_MODALITY_TITLES[cap]}），由 ${liveModel?.vendor_name || family.vendor} 提供，可直接通过 MagiRouter 统一密钥调用。`,
    urlLabel: 'API Endpoint',
    urlValue: `${root}${endpointPath}`,
    endpoints: override?.endpoints ?? defaultEndpoints,
    sections: [
      {
        id: 'model-overview',
        title: '1. 模型规格与路由信息',
        paragraphs: [
          `${modelId} 已接入 MagiRouter 统一网关，最终费用将按所选 API 密钥对应的路由分组倍率实时折算，你可以在模型广场查看最新阶梯单价。`,
        ],
        table: {
          headers: ['项目', '规格值', '说明'],
          rows: [
            ['模型标识 (model)', modelId, 'API 请求中直接传入该模型 ID'],
            [
              '所属系列与厂商',
              `${liveModel?.vendor_name || family.vendor} · ${family.name}`,
              DOCS_MODALITY_TITLES[cap],
            ],
            [
              '推荐端点',
              endpointPath,
              example
                ? `${example.group} · ${example.protocol}`
                : '兼容对应官方 SDK 与 HTTP 直调',
            ],
            ['可用路由分组', groupsText, '可在 API 密钥配置中切换分组'],
          ],
        },
      },
      ...(contractSection ? [contractSection] : []),
      ...(paramSection ? [paramSection] : []),
      ...(astraVideo ? [astraVideo] : []),
      {
        id: 'model-routing',
        title: paramSection ? '3. 调试与上线建议' : '2. 调试与上线建议',
        paragraphs: [
          liveModel?.model_contract?.variants.length === 0
            ? `此模型未开放通用创作入口。请按专用接口文档接入；${entryHint}`
            : `建议先在 AI 创作 → Playground 中直观验证提示词与参数，再直接复制生成的请求代码接入线上服务；${entryHint}`,
        ],
      },
    ],
    markdown,
    snippets: {
      curl: override?.snippets?.curl
        ? applyDocsPlaceholders(override.snippets.curl, vars)
        : curlSnippet,
      python: override?.snippets?.python
        ? applyDocsPlaceholders(override.snippets.python, vars)
        : pythonSnippet,
      node: override?.snippets?.node
        ? applyDocsPlaceholders(override.snippets.node, vars)
        : nodeSnippet,
      json: override?.snippets?.json
        ? applyDocsPlaceholders(override.snippets.json, vars)
        : reqJson,
    },
    responseTitle: override?.response_title || defaultResponseTitle,
    responseJson: override?.response_json
      ? applyDocsPlaceholders(override.response_json, vars)
      : defaultResponseJson,
  }
}

export function buildDocMarkdown(
  article: DocsArticle,
  apiEntries?: DocsEntryEndpoint[]
): string {
  const lines: string[] = [`# ${article.title}`, '', article.summary, '']
  if (article.urlValue) {
    lines.push(`- **${article.urlLabel}**: \`${article.urlValue}\``, '')
  }
  if (article.steps && article.steps.length > 0 && !article.markdown) {
    lines.push('## 操作步骤', '')
    for (const step of article.steps) {
      lines.push(`- **${step.step}. ${step.title}**：${step.description}`)
    }
    lines.push('')
  }
  if (
    article.widget === 'quickstart-domains' &&
    apiEntries &&
    apiEntries.length > 0 &&
    !article.markdown
  ) {
    lines.push('## 可用域名与适用环境', '')
    lines.push('| 线路 | 域名 | 适用环境 |')
    lines.push('| --- | --- | --- |')
    for (const entry of apiEntries) {
      const label = entry.isDefault ? `${entry.label}（默认）` : entry.label
      lines.push(`| ${label} | \`${entry.url}\` | ${entry.scene} |`)
    }
    lines.push('')
  }
  if (article.callouts && article.callouts.length > 0 && !article.markdown) {
    for (const callout of article.callouts) {
      lines.push(`> **${callout.title}**`, `> ${callout.body}`, '')
    }
  }
  if (article.markdown) {
    lines.push(article.markdown, '')
  } else {
    const sections = renderSectionsToMarkdown(article.sections)
    if (sections) lines.push(sections, '')
  }
  if (article.snippets.curl) {
    lines.push('## cURL 示例', '', '```bash', article.snippets.curl, '```', '')
  }
  return lines.join('\n')
}
