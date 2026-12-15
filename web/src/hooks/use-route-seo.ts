/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.

For commercial licensing, please contact support@quantumnous.com
*/
import { useRouterState } from '@tanstack/react-router'
import { useEffect } from 'react'

export const CANONICAL_ORIGIN = 'https://magirouter.com'

export interface RouteSeoMetadata {
  title: string
  description: string
  canonicalPath: string
  robots: 'index, follow' | 'noindex, nofollow'
  ogTitle: string
  ogDescription: string
}

const HOME_SEO: RouteSeoMetadata = {
  title:
    'MagiRouter — 统一 AI 模型 API 网关 | OpenAI · Claude · Gemini 多模态路由',
  description:
    'MagiRouter 是企业级多协议 AI 模型 API 网关，统一支持 OpenAI Responses、Chat Completions、Anthropic Messages 与 Google Gemini 原生协议，覆盖对话、图像、视频与音频模型，按量透明计费、失败免扣费、默认零对话正文留存。',
  canonicalPath: '/',
  robots: 'index, follow',
  ogTitle:
    'MagiRouter — 统一 AI 模型 API 网关 | OpenAI · Claude · Gemini 多模态路由',
  ogDescription:
    '统一支持 OpenAI、Anthropic Claude、Google Gemini 原生协议，覆盖对话、图像、视频与音频模型，按量透明计费、失败免扣费、默认零对话正文留存。',
}

const PUBLIC_ROUTE_TABLE: Record<string, RouteSeoMetadata> = {
  '/': HOME_SEO,
  '/pricing': {
    title: '模型广场与透明定价 | MagiRouter',
    description:
      '查看 MagiRouter 支持的全部大模型、图像、视频与音频模型实时定价、分组倍率、缓存折扣与协议端点，支持 OpenAI、Claude 与 Gemini 原生调用。',
    canonicalPath: '/pricing',
    robots: 'index, follow',
    ogTitle: '模型广场与透明定价 | MagiRouter',
    ogDescription:
      '实时查询 Claude、GPT、Gemini 及多模态生成模型输入/输出/缓存单价与分组倍率，按量计费、失败请求免扣费。',
  },
  '/docs': {
    title: 'API 接入文档与协议指南 | MagiRouter',
    description:
      'MagiRouter 快速接入文档：亚太 api.magirouter.com 与美国直连 us.magirouter.com 接口地址、鉴权方式，以及 OpenAI Responses、Chat Completions、Anthropic Messages、Gemini 原生协议示例。',
    canonicalPath: '/docs',
    robots: 'index, follow',
    ogTitle: 'API 接入文档与协议指南 | MagiRouter',
    ogDescription:
      '一份文档接通 OpenAI Responses/Chat、Anthropic Messages 与 Google Gemini 原生接口，支持会话缓存亲和与自动重试。',
  },
  '/rankings': {
    title: '热门 AI 模型调用排行榜 | MagiRouter',
    description:
      '基于 MagiRouter 网关真实调用统计的热门 AI 大模型与多模态模型排行榜，按今日、本周与本月维度查看模型热度与使用趋势。',
    canonicalPath: '/rankings',
    robots: 'index, follow',
    ogTitle: '热门 AI 模型调用排行榜 | MagiRouter',
    ogDescription:
      '查看 GPT、Claude、Gemini 等主流 AI 模型在 MagiRouter 网关的实时热度与调用趋势排行。',
  },
  '/about': {
    title: '平台动态与更新日志 | MagiRouter',
    description:
      '了解 MagiRouter 多协议 AI 模型 API 网关的平台定位、最新功能动态、模型上新记录与架构更新日志。',
    canonicalPath: '/about',
    robots: 'index, follow',
    ogTitle: '平台动态与更新日志 | MagiRouter',
    ogDescription: 'MagiRouter 平台介绍、最新能力动态与模型接入更新记录。',
  },
  '/privacy-policy': {
    title: '隐私保护与零内容留存声明 | MagiRouter',
    description:
      'MagiRouter 隐私保护与数据处理声明：默认零对话正文留存（Zero Content Retention），提示词与回复正文仅内存瞬时转发，不落盘、不用于模型训练。',
    canonicalPath: '/privacy-policy',
    robots: 'index, follow',
    ogTitle: '隐私保护与零内容留存声明 | MagiRouter',
    ogDescription:
      'MagiRouter 默认零对话正文留存政策：不存储 Prompt 与回复正文，不用于任何模型训练或广告画像。',
  },
  '/user-agreement': {
    title: '用户服务协议 | MagiRouter',
    description:
      'MagiRouter AI API 技术中转与路由网关用户服务协议，涵盖适用区域、合法合规使用规范、按量计费与退费原则及安全责任说明。',
    canonicalPath: '/user-agreement',
    robots: 'index, follow',
    ogTitle: '用户服务协议 | MagiRouter',
    ogDescription: 'MagiRouter 平台服务条款、合规规范与透明计费原则说明。',
  },
}

const PUBLIC_ALIASES: Record<string, string> = {
  '/privacy': '/privacy-policy',
  '/terms': '/user-agreement',
}

const PRIVATE_ROUTE_TITLES: ReadonlyArray<
  readonly [prefix: string, title: string]
> = [
  ['/sign-in', '登录'],
  ['/login', '登录'],
  ['/sign-up', '注册账号'],
  ['/register', '注册账号'],
  ['/forgot-password', '找回密码'],
  ['/reset', '重置密码'],
  ['/user/reset', '重置密码'],
  ['/otp', '两步验证'],
  ['/oauth', '第三方授权登录'],
  ['/setup', '系统初始化'],
  ['/dashboard', '控制台概览'],
  ['/wallet', '钱包与充值'],
  ['/keys', 'API 密钥管理'],
  ['/channels', '渠道管理'],
  ['/channel-status', '渠道状态'],
  ['/usage-logs', '使用日志'],
  ['/users', '用户管理'],
  ['/profile', '个人资料'],
  ['/security', '账号安全'],
  ['/system-settings', '系统设置'],
  ['/system-info', '系统信息'],
  ['/site-overview', '站点概览'],
  ['/playground', '模型试验场'],
  ['/chat2link', '快捷对话入口'],
  ['/chat', 'AI 对话'],
  ['/create', 'AI 创作中心'],
  ['/models', '模型管理'],
  ['/group-pricing', '分组定价'],
  ['/model-analytics', '模型分析'],
  ['/subscriptions', '订阅管理'],
  ['/redemption-codes', '兑换码'],
  ['/task-plugins', '任务插件'],
  ['/upstream-balance', '上游余额'],
  ['/profit-analytics', '收益分析'],
  ['/media-traffic', '媒体流量'],
  ['/request-processing', '请求处理'],
  ['/violation-audit', '风控审计'],
  ['/errors', '页面异常'],
]

function normalizePathname(rawPathname: string): string {
  const pathOnly = rawPathname.split(/[?#]/)[0] || '/'
  const collapsed = pathOnly.replaceAll(/\/+/g, '/')
  if (collapsed.length > 1 && collapsed.endsWith('/')) {
    return collapsed.slice(0, -1)
  }
  return collapsed || '/'
}

function safeDecodeSegment(segment: string): string {
  try {
    return decodeURIComponent(segment)
  } catch {
    return segment
  }
}

function matchesPrefix(pathname: string, prefix: string): boolean {
  return pathname === prefix || pathname.startsWith(`${prefix}/`)
}

export function resolveRouteSeo(rawPathname: string): RouteSeoMetadata {
  const normalized = normalizePathname(rawPathname)
  const canonicalTarget = PUBLIC_ALIASES[normalized] ?? normalized

  const publicEntry = PUBLIC_ROUTE_TABLE[canonicalTarget]
  if (publicEntry) {
    return publicEntry
  }

  if (canonicalTarget.startsWith('/pricing/')) {
    const rawModelId = canonicalTarget.slice('/pricing/'.length)
    if (rawModelId) {
      const modelId = safeDecodeSegment(rawModelId)
      const encodedId = encodeURIComponent(modelId)
      const title = `${modelId} 模型价格与接入详情 | MagiRouter`
      const description = `查看 ${modelId} 在 MagiRouter API 网关的输入/输出 Token 单价、可用分组倍率、协议端点及快速接入示例。`
      return {
        title,
        description,
        canonicalPath: `/pricing/${encodedId}`,
        robots: 'index, follow',
        ogTitle: title,
        ogDescription: description,
      }
    }
  }

  const matchedPrivate = PRIVATE_ROUTE_TITLES.find(([prefix]) =>
    matchesPrefix(normalized, prefix)
  )
  if (matchedPrivate) {
    const [, sectionTitle] = matchedPrivate
    const title = `${sectionTitle} | MagiRouter`
    return {
      title,
      description: HOME_SEO.description,
      canonicalPath: normalized,
      robots: 'noindex, nofollow',
      ogTitle: title,
      ogDescription: HOME_SEO.ogDescription,
    }
  }

  return {
    ...HOME_SEO,
    canonicalPath: normalized,
    robots: 'noindex, nofollow',
  }
}

function upsertMetaTag(
  attributeName: 'name' | 'property',
  attributeValue: string,
  content: string
): void {
  const selector = `meta[${attributeName}="${attributeValue}"]`
  let element = document.head.querySelector<HTMLMetaElement>(selector)
  if (!element) {
    element = document.createElement('meta')
    element.setAttribute(attributeName, attributeValue)
    document.head.append(element)
  }
  element.setAttribute('content', content)
}

function upsertLinkTag(rel: string, href: string): void {
  const selector = `link[rel="${rel}"]`
  let element = document.head.querySelector<HTMLLinkElement>(selector)
  if (!element) {
    element = document.createElement('link')
    element.setAttribute('rel', rel)
    document.head.append(element)
  }
  element.setAttribute('href', href)
}

export function useRouteSeo(): void {
  const pathname = useRouterState({
    select: (state) => state.location.pathname,
  })

  useEffect(() => {
    if (typeof document === 'undefined') return
    const meta = resolveRouteSeo(pathname)
    const canonicalUrl = `${CANONICAL_ORIGIN}${meta.canonicalPath}`

    document.title = meta.title
    upsertMetaTag('name', 'description', meta.description)
    upsertMetaTag('name', 'robots', meta.robots)
    upsertLinkTag('canonical', canonicalUrl)
    upsertMetaTag('property', 'og:title', meta.ogTitle)
    upsertMetaTag('property', 'og:description', meta.ogDescription)
    upsertMetaTag('property', 'og:url', canonicalUrl)
    upsertMetaTag('name', 'twitter:title', meta.ogTitle)
    upsertMetaTag('name', 'twitter:description', meta.ogDescription)
  }, [pathname])
}
