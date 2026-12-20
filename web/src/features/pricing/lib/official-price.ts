import { z } from 'zod'

const encoder = new TextEncoder()

export const officialPriceSource = z.string().refine((source) => {
  if (
    !source.startsWith('https://') ||
    /[\s\\\p{Cc}]/u.test(source) ||
    /%(?![\da-f]{2})/i.test(source) ||
    encoder.encode(source).length > 2048
  ) {
    return false
  }
  const authority = source.slice(8).split(/[/?#]/u, 1)[0]
  if (!authority || authority.includes('@')) return false
  try {
    return !!new URL(source).hostname
  } catch {
    return false
  }
})

const amount = z.number().finite().nonnegative().optional()
export const officialPrice = z
  .object({
    source_url: officialPriceSource,
    input_usd_per_million: amount,
    output_usd_per_million: amount,
    usd_per_request: amount,
  })
  .strict()
  .refine(
    (price) =>
      (price.input_usd_per_million !== undefined ||
        price.output_usd_per_million !== undefined) !==
      (price.usd_per_request !== undefined)
  )

export type OfficialPriceCurrency = 'CNY' | 'USD'

const DOMESTIC_VENDOR_NAMES = new Set([
  'alibaba',
  '阿里巴巴',
  '阿里',
  '阿里云',
  'qwen',
  '通义',
  '通义千问',
  'dashscope',
  'wan',
  'bytedance',
  '字节跳动',
  '字节',
  'doubao',
  '豆包',
  'volcengine',
  '火山引擎',
  'jimeng',
  '即梦',
  'deepseek',
  'deepseek ai',
  '深度求索',
  'zhipu',
  'zhipu ai',
  'z.ai',
  '智谱',
  '智谱ai',
  '智谱 ai',
  'chatglm',
  'moonshot',
  'moonshot ai',
  '月之暗面',
  'kimi',
  'minimax',
  'minimax ai',
  'kling',
  '可灵',
  '快手',
  '快手可灵',
  'kuaishou',
  'pixverse',
  'sandai',
  'sand.ai',
  'vidu',
  '生数',
  '生数科技',
  'moss',
  '海螺',
  '面壁智能',
  'baidu',
  '百度',
  'ernie',
  '文心',
  'tencent',
  '腾讯',
  'tencent tokenhub',
  'hunyuan',
  '混元',
  'baichuan',
  '百川',
  'iflytek',
  '讯飞',
  'spark',
  'yi',
  '01.ai',
  '零一万物',
  'stepfun',
  '阶跃星辰',
  'internlm',
  'mimo',
  'xiaomi',
  '小米',
  '360',
  '360 ai',
  'baai',
  'aliyun',
  'bailian',
  '百炼',
  '阿里百炼',
  'volcano engine',
])

const DOMESTIC_MODEL_NAME_PATTERN =
  /^(?:qwen|qwq|qvq|wan[-_.\d]|happywan|deepseek|glm[-_.\d]|chatglm|cogview|cogvideo|kimi|moonshot|minimax|abab|hailuo|doubao|seed[-_.\d]|seedaudio|seedtts|seedance|seedream|ernie|hunyuan|baichuan|sparkdesk|yi-|step-|internlm|kling|vidu|jimeng|magi[-_.\d]|moss[-_.\d]|pixverse|mimo-|360gpt)/i

export function getOfficialPriceCurrency(model: {
  model_name?: string
  vendor_name?: string
}): OfficialPriceCurrency {
  const vendorName = model.vendor_name?.trim().toLowerCase() ?? ''
  if (vendorName && DOMESTIC_VENDOR_NAMES.has(vendorName)) {
    return 'CNY'
  }
  const modelName = model.model_name?.trim() ?? ''
  if (modelName && DOMESTIC_MODEL_NAME_PATTERN.test(modelName)) {
    return 'CNY'
  }
  return 'USD'
}
