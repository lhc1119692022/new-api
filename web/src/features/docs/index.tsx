import { Link, useNavigate, useSearch } from '@tanstack/react-router'
import {
  AudioLines,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Image as ImageIcon,
  Menu,
  MessageSquare,
  Search,
  Video,
  Wrench,
} from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { CopyButton } from '@/components/copy-button'
import { PublicLayout } from '@/components/layout'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { Markdown } from '@/components/ui/markdown'
import { useApiInfo } from '@/features/dashboard/hooks/use-status-data'
import { resolveBaseUrl } from '@/features/magirouter-home/lib/snippets'
import { usePricingData } from '@/features/pricing/hooks'
import { parsePricingFilterOrderConfig } from '@/features/pricing/lib/filter-order-config'
import type { PricingModel } from '@/features/pricing/types'
import { useStatus } from '@/hooks/use-status'
import { cn } from '@/lib/utils'

import { DocsCallout } from './components/docs-callout'
import { DocsDomainPanel } from './components/docs-domain-panel'
import { DocsModelsOverview } from './components/docs-models-overview'
import {
  HighlightedCode,
  type CodeLanguage,
} from './components/highlighted-code'
import {
  DOCS_GROUP_DISPLAY_TITLES,
  DOCS_MODALITY_ORDER,
  DOCS_MODALITY_TITLES,
  buildDocMarkdown,
  buildDocsModelFamilies,
  buildModelDocArticle,
  buildStaticDocs,
  type DocsArticle,
  type DocsModality,
  type DocsModelFamily,
} from './data/docs-data'

import './docs.css'
import {
  normalizeDocsApiEntries,
  parseMarkdownSections,
  resolveDocsExampleModels,
  useDocsConfig,
} from './lib/docs-config'
import { getDocsTableColumnClasses } from './lib/docs-table'

const CODE_TABS: {
  value: Exclude<CodeLanguage, 'bash' | 'toml' | 'powershell'>
  label: string
}[] = [
  { value: 'curl', label: 'cURL' },
  { value: 'python', label: 'Python' },
  { value: 'node', label: 'Node.js' },
  { value: 'json', label: 'JSON' },
]

function ModalityIcon(props: { modality: DocsModality }) {
  if (props.modality === 'image') {
    return <ImageIcon size={12} aria-hidden='true' />
  }
  if (props.modality === 'video') {
    return <Video size={12} aria-hidden='true' />
  }
  if (props.modality === 'audio') {
    return <AudioLines size={12} aria-hidden='true' />
  }
  if (props.modality === 'other') {
    return <Wrench size={12} aria-hidden='true' />
  }
  return <MessageSquare size={12} aria-hidden='true' />
}

function escapeHtmlText(raw: string): string {
  return raw
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
}

function buildDocHtml(article: DocsArticle): string {
  const sectionsHtml = article.markdown
    ? (() => {
        const parsed = parseMarkdownSections(article.markdown)
        const blocks: string[] = []
        if (parsed.intro) {
          blocks.push(
            `<section><pre>${escapeHtmlText(parsed.intro)}</pre></section>`
          )
        }
        for (const section of parsed.sections) {
          blocks.push(
            `<section><h2>${escapeHtmlText(section.title)}</h2><pre>${escapeHtmlText(section.body)}</pre></section>`
          )
        }
        return blocks.join('\n')
      })()
    : article.sections
        .map((section) => {
          const paragraphsHtml = section.paragraphs
            .map((paragraph) => `<p>${escapeHtmlText(paragraph)}</p>`)
            .join('\n')
          const tableHtml = section.table
            ? `<table><thead><tr>${section.table.headers
                .map((header) => `<th>${escapeHtmlText(header)}</th>`)
                .join('')}</tr></thead><tbody>${section.table.rows
                .map(
                  (row) =>
                    `<tr>${row
                      .map((cell) => `<td>${escapeHtmlText(cell)}</td>`)
                      .join('')}</tr>`
                )
                .join('')}</tbody></table>`
            : ''
          return `<section><h2>${escapeHtmlText(section.title)}</h2>${paragraphsHtml}${tableHtml}</section>`
        })
        .join('\n')

  const snippetHtml = article.snippets.curl
    ? `<h2>cURL</h2>\n<pre><code>${escapeHtmlText(article.snippets.curl)}</code></pre>`
    : ''

  const urlHtml = article.urlValue
    ? `<p><strong>${escapeHtmlText(article.urlLabel)}:</strong> <code>${escapeHtmlText(article.urlValue)}</code></p>`
    : ''

  return `<!doctype html>
<html lang="zh-CN">
<head><meta charset="utf-8"><title>${escapeHtmlText(article.title)} - MagiRouter Docs</title></head>
<body>
<h1>${escapeHtmlText(article.title)}</h1>
<p>${escapeHtmlText(article.summary)}</p>
${urlHtml}
${sectionsHtml}
${snippetHtml}
</body>
</html>`
}

function downloadFile(filename: string, content: string, mimeType: string) {
  const blob = new Blob([content], { type: mimeType })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
  URL.revokeObjectURL(url)
}

function getMethodBadgeClass(method: string): string {
  if (method === 'GET') return 'docs-ref-method is-get'
  if (method === 'DELETE') return 'docs-ref-method is-delete'
  return 'docs-ref-method'
}

function getNavMethodBadgeClass(method: string): string {
  if (method === 'GET') return 'docs-nav-method is-get'
  if (method === 'DELETE') return 'docs-nav-method is-delete'
  return 'docs-nav-method'
}

function renderTableCell(cell: string, cellIndex: number) {
  if (cellIndex <= 1) {
    if (
      !cell.includes(' ') &&
      !cell.includes('、') &&
      !/[\u4e00-\u9fff]/.test(cell)
    ) {
      if (cell.startsWith('http') || cell.startsWith('/')) {
        return (
          <code className={cell.length <= 36 ? 'docs-code-nowrap' : undefined}>
            {cell}
          </code>
        )
      }
      if (
        /^[a-z0-9][a-zA-Z0-9_.-]*$/.test(cell) ||
        /^[A-Z0-9]+_[A-Z0-9_]+$/.test(cell) ||
        /^[A-Za-z0-9]+-[A-Za-z0-9-]+$/.test(cell)
      ) {
        return <code>{cell}</code>
      }
    }
    const parenMatch = cell.match(/^(.+?)（(\/[^）]+)）$/)
    if (parenMatch) {
      const parts = parenMatch[2]
        .split(/、|\s·\s/)
        .map((part) => part.trim())
        .filter(Boolean)
      if (parts.length > 0 && parts.every((part) => part.startsWith('/'))) {
        return (
          <span className='docs-cell-path-group'>
            <span>{parenMatch[1]}</span>
            {parts.map((part) => (
              <code key={part} className='docs-code-nowrap'>
                {part}
              </code>
            ))}
          </span>
        )
      }
    }
    if (cell.includes('、') || cell.includes(' · ')) {
      const parts = cell
        .split(/、|\s·\s/)
        .map((part) => part.trim())
        .filter(Boolean)
      if (parts.length > 1 && parts.every((part) => part.startsWith('/'))) {
        return (
          <span className='docs-cell-codes'>
            {parts.map((part) => (
              <code key={part} className='docs-code-nowrap'>
                {part}
              </code>
            ))}
          </span>
        )
      }
    }
  }
  return cell
}

type DocsGuideSubsetKey = 'apps' | 'protocols' | 'tasks' | 'account'

const GUIDE_GROUP_TITLE = '接入与使用'

function getGuideSubsetKey(article: DocsArticle): DocsGuideSubsetKey | null {
  if (article.sidebarGroup === '应用接入') return 'apps'
  if (article.group === '接口协议') return 'protocols'
  if (article.group === '任务环节') return 'tasks'
  if (article.group === '资源') return 'account'
  return null
}

export function DocsCenter() {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const search = useSearch({ from: '/docs/' })
  const { status } = useStatus()
  const pricing = usePricingData(true)
  const apiInfo = useApiInfo()
  const docsConfigQuery = useDocsConfig()
  const docsConfig = useMemo(
    () => docsConfigQuery.data ?? {},
    [docsConfigQuery.data]
  )
  const baseUrl = resolveBaseUrl(status?.server_address)

  const [query, setQuery] = useState('')
  const [codeTab, setCodeTab] =
    useState<Exclude<CodeLanguage, 'bash' | 'toml' | 'powershell'>>('curl')
  const [expandedFamilies, setExpandedFamilies] = useState<string[]>([])
  const [expandedSubsets, setExpandedSubsets] = useState<DocsGuideSubsetKey[]>([
    'apps',
  ])
  const [copiedKey, setCopiedKey] = useState<string | null>(null)
  const [activeSectionId, setActiveSectionId] = useState<string>('')
  const [mobileNavOpen, setMobileNavOpen] = useState(false)

  useEffect(() => {
    const previousPage = document.body.dataset.currentPage
    document.body.dataset.currentPage = 'docs'
    return () => {
      if (previousPage) {
        document.body.dataset.currentPage = previousPage
      } else {
        delete document.body.dataset.currentPage
      }
    }
  }, [])

  const liveModelMap = useMemo(() => {
    const map = new Map<string, PricingModel>()
    for (const model of pricing.models) {
      map.set(model.model_name, model)
    }
    return map
  }, [pricing.models])

  const apiEntries = useMemo(
    () =>
      normalizeDocsApiEntries(apiInfo.enabled ? apiInfo.items : [], baseUrl),
    [apiInfo.enabled, apiInfo.items, baseUrl]
  )

  const primaryEntryUrl = apiEntries[0]?.url ?? baseUrl

  const exampleModels = useMemo(
    () => resolveDocsExampleModels(pricing.models, docsConfig.example_models),
    [docsConfig.example_models, pricing.models]
  )

  const modelOverrideMap = useMemo(
    () =>
      new Map(
        (docsConfig.model_overrides ?? []).map((item) => [item.model_id, item])
      ),
    [docsConfig.model_overrides]
  )

  const staticDocs = useMemo(
    () =>
      buildStaticDocs(baseUrl, {
        apiEntries,
        exampleModels,
        imageModel: liveModelMap.get(exampleModels.image),
        videoModel: liveModelMap.get(exampleModels.video),
        config: docsConfig,
      }),
    [apiEntries, baseUrl, docsConfig, exampleModels, liveModelMap]
  )

  const pricingFilterOrder = useMemo(
    () =>
      parsePricingFilterOrderConfig(
        status?.pricing_filter_order ?? status?.data?.pricing_filter_order
      ),
    [status?.data?.pricing_filter_order, status?.pricing_filter_order]
  )

  const modelFamilies = useMemo(
    () =>
      buildDocsModelFamilies(pricing.models, docsConfig.model_overrides, {
        vendors: pricing.vendors,
        vendorOrder: pricingFilterOrder.vendors,
      }),
    [
      docsConfig.model_overrides,
      pricing.models,
      pricing.vendors,
      pricingFilterOrder.vendors,
    ]
  )

  const modelArticles = useMemo(() => {
    const list: DocsArticle[] = []
    const recommendedEntry = apiEntries[1]
    for (const family of modelFamilies) {
      for (const modelId of family.models) {
        list.push(
          buildModelDocArticle(
            modelId,
            baseUrl,
            family,
            liveModelMap.get(modelId),
            {
              recommendedEntry,
              override: modelOverrideMap.get(modelId),
            }
          )
        )
      }
    }
    return list
  }, [apiEntries, baseUrl, liveModelMap, modelFamilies, modelOverrideMap])

  const startArticles = useMemo(
    () =>
      staticDocs.filter(
        (article) =>
          article.group === '快速开始' && article.sidebarGroup !== '应用接入'
      ),
    [staticDocs]
  )
  const appArticles = useMemo(
    () => staticDocs.filter((article) => article.sidebarGroup === '应用接入'),
    [staticDocs]
  )
  const protocolArticles = useMemo(
    () => staticDocs.filter((article) => article.group === '接口协议'),
    [staticDocs]
  )
  const taskArticles = useMemo(
    () => staticDocs.filter((article) => article.group === '任务环节'),
    [staticDocs]
  )
  const accountArticles = useMemo(
    () => staticDocs.filter((article) => article.group === '资源'),
    [staticDocs]
  )

  const orderedArticles = useMemo(() => {
    const orderedModels: DocsArticle[] = []
    for (const cap of DOCS_MODALITY_ORDER) {
      orderedModels.push(
        ...modelArticles.filter((article) => article.cap === cap)
      )
    }
    return [
      ...startArticles,
      ...appArticles,
      ...protocolArticles,
      ...taskArticles,
      ...accountArticles,
      ...orderedModels,
    ]
  }, [
    accountArticles,
    appArticles,
    modelArticles,
    protocolArticles,
    startArticles,
    taskArticles,
  ])

  const articleById = useMemo(() => {
    const map = new Map<string, DocsArticle>()
    for (const article of orderedArticles) {
      map.set(article.id, article)
    }
    return map
  }, [orderedArticles])

  const requestedArticle = search.doc ? articleById.get(search.doc) : undefined
  const fallbackArticle = useMemo(
    () =>
      orderedArticles[0] ??
      staticDocs[0] ??
      buildStaticDocs(baseUrl, { apiEntries, exampleModels })[0],
    [apiEntries, baseUrl, exampleModels, orderedArticles, staticDocs]
  )
  const activeArticle = requestedArticle ?? fallbackArticle
  // Avoid briefly offering an unrelated fallback request while the live
  // video model and its parameter limits are still being resolved.
  let modelMessage =
    activeArticle.id === 'response-async' && pricing.isLoading
      ? t('Loading')
      : ''
  if (search.doc?.startsWith('model:')) {
    if (pricing.isLoading) modelMessage = t('Loading')
    else if (pricing.error) modelMessage = t('Failed to load models')
    else if (!requestedArticle) {
      modelMessage = t('Model documentation unavailable')
    }
  }

  const activeIndex = orderedArticles.findIndex(
    (article) => article.id === activeArticle.id
  )
  const prevArticle = activeIndex > 0 ? orderedArticles[activeIndex - 1] : null
  const nextArticle =
    activeIndex >= 0 && activeIndex < orderedArticles.length - 1
      ? orderedArticles[activeIndex + 1]
      : null

  const activeFamilyKey =
    activeArticle.cap && activeArticle.familyName
      ? `${activeArticle.cap}:${activeArticle.familyName}`
      : ''
  const parsedMarkdown = useMemo(
    () =>
      activeArticle.markdown
        ? parseMarkdownSections(activeArticle.markdown)
        : null,
    [activeArticle.markdown]
  )
  const availableCodeTabs = useMemo(
    () => CODE_TABS.filter((tab) => Boolean(activeArticle.snippets[tab.value])),
    [activeArticle.snippets]
  )
  const activeCodeTab = availableCodeTabs.some((tab) => tab.value === codeTab)
    ? codeTab
    : (availableCodeTabs[0]?.value ?? 'curl')
  const hasReferenceSection =
    activeArticle.endpoints.length > 0 ||
    availableCodeTabs.length > 0 ||
    Boolean(activeArticle.responseJson)

  const tocItems = useMemo(() => {
    const sectionItems = parsedMarkdown
      ? parsedMarkdown.sections.map((section) => ({
          id: section.id,
          title: section.title,
        }))
      : activeArticle.sections.map((section) => ({
          id: section.id,
          title: section.title,
        }))
    const withDomains =
      !parsedMarkdown && activeArticle.widget === 'quickstart-domains'
        ? [{ id: 'domains', title: '可用域名' }, ...sectionItems]
        : sectionItems
    return hasReferenceSection
      ? [...withDomains, { id: 'reference', title: '接口端点与调用示例' }]
      : withDomains
  }, [
    activeArticle.sections,
    activeArticle.widget,
    hasReferenceSection,
    parsedMarkdown,
  ])
  const firstSectionId = tocItems[0]?.id ?? ''

  const activeSubsetKey = getGuideSubsetKey(activeArticle)

  const toggleSubset = (key: DocsGuideSubsetKey) => {
    setExpandedSubsets((prev) =>
      prev.includes(key) ? prev.filter((item) => item !== key) : [...prev, key]
    )
  }

  useEffect(() => {
    if (activeFamilyKey) {
      setExpandedFamilies((prev) =>
        prev.includes(activeFamilyKey) ? prev : [...prev, activeFamilyKey]
      )
    }
    if (activeSubsetKey) {
      setExpandedSubsets((prev) =>
        prev.includes(activeSubsetKey) ? prev : [...prev, activeSubsetKey]
      )
    }
    setActiveSectionId(firstSectionId)
    setMobileNavOpen(false)
  }, [activeArticle.id, activeFamilyKey, activeSubsetKey, firstSectionId])

  useEffect(() => {
    if (
      typeof IntersectionObserver === 'undefined' ||
      tocItems.length === 0 ||
      modelMessage
    ) {
      return
    }
    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries
          .filter((entry) => entry.isIntersecting)
          .sort(
            (left, right) =>
              left.boundingClientRect.top - right.boundingClientRect.top
          )[0]
        if (visible?.target.id.startsWith('doc-sec-')) {
          setActiveSectionId(visible.target.id.slice('doc-sec-'.length))
        }
      },
      { rootMargin: '-88px 0px -60% 0px', threshold: 0 }
    )
    for (const item of tocItems) {
      const element = document.querySelector(`#doc-sec-${item.id}`)
      if (element) observer.observe(element)
    }
    return () => observer.disconnect()
  }, [modelMessage, tocItems])

  const selectArticle = (id: string, sectionId?: string) => {
    void navigate({
      to: '/docs',
      search: { doc: id },
    })
    if (sectionId) {
      window.setTimeout(() => {
        document
          .querySelector(`#doc-sec-${sectionId}`)
          ?.scrollIntoView({ behavior: 'smooth', block: 'start' })
      }, 80)
    } else {
      window.scrollTo({ top: 0, behavior: 'smooth' })
    }
  }

  const toggleFamily = (familyKey: string) => {
    setExpandedFamilies((prev) =>
      prev.includes(familyKey)
        ? prev.filter((key) => key !== familyKey)
        : [...prev, familyKey]
    )
  }

  const normalizedQuery = query.trim().toLowerCase()

  const matchesQuery = (text: string) =>
    !normalizedQuery || text.toLowerCase().includes(normalizedQuery)

  const copyWithFeedback = async (key: string, value: string) => {
    await navigator.clipboard.writeText(value)
    setCopiedKey(key)
    window.setTimeout(() => {
      setCopiedKey((current) => (current === key ? null : current))
    }, 1800)
  }

  const buildAllMarkdown = () =>
    [
      '# MagiRouter 使用与接入文档',
      '',
      `- 默认域名 (Base URL): \`${primaryEntryUrl}\``,
      '',
      ...orderedArticles.map((article) =>
        buildDocMarkdown(article, apiEntries)
      ),
    ].join('\n---\n\n')

  const handleDownloadCurrentMarkdown = () => {
    const safeName = activeArticle.id.replaceAll(/[^a-zA-Z0-9-_]+/g, '-')
    downloadFile(
      `magirouter-${safeName}.md`,
      buildDocMarkdown(activeArticle, apiEntries),
      'text/markdown;charset=utf-8'
    )
  }

  const handleDownloadCurrentHtml = () => {
    const safeName = activeArticle.id.replaceAll(/[^a-zA-Z0-9-_]+/g, '-')
    downloadFile(
      `magirouter-${safeName}.html`,
      buildDocHtml(activeArticle),
      'text/html;charset=utf-8'
    )
  }

  const handleDownloadAllMarkdown = () => {
    downloadFile(
      'magirouter-docs-all.md',
      buildAllMarkdown(),
      'text/markdown;charset=utf-8'
    )
  }

  const isModelDoc = activeArticle.id.startsWith('model:')
  const showUrlBar =
    Boolean(activeArticle.urlValue) &&
    (Boolean(parsedMarkdown) ||
      (activeArticle.widget !== 'quickstart-domains' &&
        activeArticle.widget !== 'models-overview'))

  const scrollToSection = (sectionId: string) => {
    setActiveSectionId(sectionId)
    const target = document.querySelector(`#doc-sec-${sectionId}`)
    target?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }

  const groupDisplayLabel =
    activeArticle.sidebarGroup ?? DOCS_GROUP_DISPLAY_TITLES[activeArticle.group]

  const filterArticles = (title: string, articles: DocsArticle[]) =>
    articles.filter(
      (article) =>
        matchesQuery(article.title) ||
        matchesQuery(article.summary) ||
        matchesQuery(article.group) ||
        matchesQuery(title)
    )

  const renderNavItem = (article: DocsArticle) => {
    const isActive = !modelMessage && activeArticle.id === article.id
    return (
      <button
        key={article.id}
        type='button'
        onClick={() => selectArticle(article.id)}
        className={cn('docs-nav-btn', isActive && 'is-active')}
      >
        <span className='truncate'>{article.title}</span>
        {article.sidebarMethod && (
          <span className={getNavMethodBadgeClass(article.sidebarMethod)}>
            {article.sidebarMethod}
          </span>
        )}
      </button>
    )
  }

  const renderStartGroup = () => {
    const startTitle = DOCS_GROUP_DISPLAY_TITLES['快速开始']
    const visibleStart = filterArticles(startTitle, startArticles)
    if (visibleStart.length === 0) return null
    return (
      <div key='开始使用' className='docs-group'>
        <div className='docs-group-title'>{startTitle}</div>
        <div className='docs-nav-list'>{visibleStart.map(renderNavItem)}</div>
      </div>
    )
  }

  const renderGuideGroup = () => {
    const subsets: Array<{
      key: DocsGuideSubsetKey
      title: string
      articles: DocsArticle[]
    }> = [
      { key: 'apps', title: '应用接入', articles: appArticles },
      {
        key: 'protocols',
        title: DOCS_GROUP_DISPLAY_TITLES['接口协议'],
        articles: protocolArticles,
      },
      {
        key: 'tasks',
        title: DOCS_GROUP_DISPLAY_TITLES['任务环节'],
        articles: taskArticles,
      },
      {
        key: 'account',
        title: DOCS_GROUP_DISPLAY_TITLES['资源'],
        articles: accountArticles,
      },
    ]
    const visibleSubsets = subsets
      .map((subset) => ({
        ...subset,
        visible: matchesQuery(GUIDE_GROUP_TITLE)
          ? subset.articles
          : filterArticles(subset.title, subset.articles),
      }))
      .filter((subset) => subset.visible.length > 0)

    if (visibleSubsets.length === 0) return null

    return (
      <div key={GUIDE_GROUP_TITLE} className='docs-group'>
        <div className='docs-group-title'>{GUIDE_GROUP_TITLE}</div>
        <div className='docs-nav-list'>
          {visibleSubsets.map((subset) => {
            const isOpen =
              Boolean(normalizedQuery) || expandedSubsets.includes(subset.key)
            return (
              <div key={subset.key} className='docs-folder'>
                <button
                  type='button'
                  aria-expanded={isOpen}
                  onClick={() => toggleSubset(subset.key)}
                  className={cn('docs-group-toggle', isOpen && 'is-open')}
                >
                  <span>{subset.title}</span>
                  <span className='docs-family-right'>
                    <span className='docs-family-count'>
                      {subset.visible.length}
                    </span>
                    <ChevronRight
                      size={13}
                      aria-hidden='true'
                      className='docs-folder-chevron'
                    />
                  </span>
                </button>
                {isOpen && (
                  <div className='docs-subset-children'>
                    {subset.visible.map(renderNavItem)}
                  </div>
                )}
              </div>
            )
          })}
        </div>
      </div>
    )
  }

  const renderModelCatalogGroup = () => {
    const displayTitle = DOCS_GROUP_DISPLAY_TITLES['API 概览']
    const visibleBlocks = DOCS_MODALITY_ORDER.map((cap) => {
      const families = modelFamilies
        .filter((family) => family.cap === cap)
        .map((family) => {
          const matchedModels = family.models.filter(
            (modelId) =>
              matchesQuery(modelId) ||
              matchesQuery(family.name) ||
              matchesQuery(family.vendor) ||
              matchesQuery(DOCS_MODALITY_TITLES[cap])
          )
          return {
            ...family,
            models: matchedModels,
          }
        })
        .filter((family) => family.models.length > 0)
      return {
        cap,
        title: DOCS_MODALITY_TITLES[cap],
        families,
      }
    }).filter((block) => block.families.length > 0)

    if (modelFamilies.length === 0) {
      return (
        <div key='API 概览' className='docs-group'>
          <div className='docs-group-title'>{displayTitle}</div>
          <p className='docs-nav-empty'>
            {pricing.isLoading
              ? '正在读取线上模型目录…'
              : '模型目录为空。请先在控制台上线模型与分组。'}
          </p>
        </div>
      )
    }

    if (visibleBlocks.length === 0) return null

    return (
      <div key='API 概览' className='docs-group'>
        <div className='docs-group-title'>{displayTitle}</div>
        <div className='docs-nav-list'>
          {visibleBlocks.map((block) => (
            <div key={block.cap} className='docs-modality-block'>
              <div className='docs-cap-divider'>{block.title}</div>
              {block.families.map((family: DocsModelFamily) => {
                const familyKey = `${family.cap}:${family.name}`
                const isOpen =
                  Boolean(normalizedQuery) ||
                  expandedFamilies.includes(familyKey)
                return (
                  <div key={familyKey} className='docs-folder'>
                    <button
                      type='button'
                      aria-expanded={isOpen}
                      onClick={() => toggleFamily(familyKey)}
                      className={cn('docs-folder-btn', isOpen && 'is-open')}
                    >
                      <span className='docs-family-lead'>
                        <span
                          className={cn('docs-cap-icon', `is-${family.cap}`)}
                        >
                          <ModalityIcon modality={family.cap} />
                        </span>
                        <span className='truncate'>{family.name}</span>
                      </span>
                      <span className='docs-family-right'>
                        <span className='docs-family-count'>
                          {family.models.length}
                        </span>
                        <ChevronRight
                          size={13}
                          aria-hidden='true'
                          className='docs-folder-chevron'
                        />
                      </span>
                    </button>
                    {isOpen && (
                      <div className='docs-folder-children'>
                        {family.models.map((modelId) => {
                          const docId = `model:${modelId}`
                          const isActive = activeArticle.id === docId
                          return (
                            <button
                              key={modelId}
                              type='button'
                              onClick={() => selectArticle(docId)}
                              className={cn(
                                'docs-nav-btn is-model-item',
                                isActive && 'is-active'
                              )}
                            >
                              {modelId}
                            </button>
                          )
                        })}
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          ))}
        </div>
      </div>
    )
  }

  return (
    <PublicLayout showMainContainer={false}>
      <section data-page='docs' id='docs-page'>
        <div className='el-container'>
          <Button
            type='button'
            variant='outline'
            size='sm'
            className='docs-mobile-nav-toggle'
            aria-expanded={mobileNavOpen}
            aria-controls='docs-sidebar-drawer'
            onClick={() => setMobileNavOpen((prev) => !prev)}
          >
            <span className='inline-flex items-center gap-2'>
              <Menu size={15} aria-hidden='true' />
              <span>文档目录</span>
            </span>
            <ChevronDown
              size={14}
              aria-hidden='true'
              className={cn(
                'transition-transform',
                mobileNavOpen && 'rotate-180'
              )}
            />
          </Button>

          <div className='docs-shell'>
            <aside
              id='docs-sidebar-drawer'
              className={cn(
                'docs-sidebar mr-no-scrollbar',
                !mobileNavOpen && 'is-collapsed-mobile'
              )}
              aria-label='文档目录'
            >
              <div className='docs-search-wrap'>
                <Search
                  className='docs-search-icon'
                  size={14}
                  aria-hidden='true'
                />
                <Input
                  type='search'
                  id='docs-search-input'
                  className='docs-search-input'
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder='筛选文档章节或模型…'
                />
              </div>

              <nav id='docs-sidebar-groups'>
                {renderStartGroup()}
                {renderGuideGroup()}
                {renderModelCatalogGroup()}
              </nav>
            </aside>

            <article className='docs-article' id='docs-article-host'>
              {modelMessage ? (
                <div aria-live='polite' aria-busy={pricing.isLoading}>
                  <h1 className='docs-article-title'>{modelMessage}</h1>
                  <div className='mt-4 flex flex-wrap items-center gap-2'>
                    {!pricing.isLoading && (
                      <Link
                        to='/docs'
                        search={{}}
                        className='el-btn el-btn-sm el-btn-white'
                      >
                        {t('Back to documentation')}
                      </Link>
                    )}
                    {pricing.error && (
                      <Button
                        type='button'
                        variant='outline'
                        size='sm'
                        onClick={() => void pricing.refetch()}
                      >
                        {t('Retry')}
                      </Button>
                    )}
                  </div>
                </div>
              ) : (
                <>
                  <div className='docs-header-row'>
                    <div className='docs-breadcrumb'>
                      <span>开发文档</span>
                      {activeSubsetKey ? (
                        <>
                          <span>/</span>
                          <span>{GUIDE_GROUP_TITLE}</span>
                        </>
                      ) : null}
                      <span>/</span>
                      <span>{groupDisplayLabel}</span>
                      {activeArticle.cap && (
                        <>
                          <span>/</span>
                          <span>{DOCS_MODALITY_TITLES[activeArticle.cap]}</span>
                        </>
                      )}
                      {activeArticle.familyName && (
                        <>
                          <span>/</span>
                          <span>{activeArticle.familyName}</span>
                        </>
                      )}
                      <span>/</span>
                      <span className='docs-breadcrumb-current'>
                        {activeArticle.title}
                      </span>
                    </div>

                    <DropdownMenu modal={false}>
                      <DropdownMenuTrigger
                        render={
                          <Button type='button' variant='outline' size='sm' />
                        }
                      >
                        {copiedKey === 'markdown' || copiedKey === 'html' ? (
                          <Check size={14} aria-hidden='true' />
                        ) : (
                          <Copy size={14} aria-hidden='true' />
                        )}
                        <span>
                          {copiedKey === 'markdown' || copiedKey === 'html'
                            ? '已复制'
                            : '复制 Markdown'}
                        </span>
                        <ChevronDown size={13} aria-hidden='true' />
                      </DropdownMenuTrigger>
                      <DropdownMenuContent
                        className='docs-export-menu w-56'
                        align='end'
                        sideOffset={6}
                        aria-label='文档复制与下载选项'
                      >
                        <DropdownMenuGroup>
                          <DropdownMenuLabel>当前文档</DropdownMenuLabel>
                          <DropdownMenuItem
                            className='justify-between gap-2 px-2.5'
                            onClick={() => {
                              void copyWithFeedback(
                                'markdown',
                                buildDocMarkdown(activeArticle, apiEntries)
                              )
                            }}
                          >
                            <span>复制当前 Markdown</span>
                            <span className='docs-export-ext'>.md</span>
                          </DropdownMenuItem>
                          <DropdownMenuItem
                            className='justify-between gap-2 px-2.5'
                            onClick={handleDownloadCurrentMarkdown}
                          >
                            <span>下载当前 Markdown</span>
                            <span className='docs-export-ext'>.md</span>
                          </DropdownMenuItem>
                          <DropdownMenuItem
                            className='justify-between gap-2 px-2.5'
                            onClick={() => {
                              void copyWithFeedback(
                                'html',
                                buildDocHtml(activeArticle)
                              )
                            }}
                          >
                            <span>复制当前 HTML</span>
                            <span className='docs-export-ext'>.html</span>
                          </DropdownMenuItem>
                          <DropdownMenuItem
                            className='justify-between gap-2 px-2.5'
                            onClick={handleDownloadCurrentHtml}
                          >
                            <span>下载当前 HTML</span>
                            <span className='docs-export-ext'>.html</span>
                          </DropdownMenuItem>
                        </DropdownMenuGroup>
                        <DropdownMenuSeparator />
                        <DropdownMenuGroup>
                          <DropdownMenuLabel>全量文档</DropdownMenuLabel>
                          <DropdownMenuItem
                            className='justify-between gap-2 px-2.5'
                            onClick={() => {
                              void copyWithFeedback(
                                'markdown',
                                buildAllMarkdown()
                              )
                            }}
                          >
                            <span>复制全量指南</span>
                            <span className='docs-export-ext'>.md</span>
                          </DropdownMenuItem>
                          <DropdownMenuItem
                            className='justify-between gap-2 px-2.5'
                            onClick={handleDownloadAllMarkdown}
                          >
                            <span>下载全量 Markdown</span>
                            <span className='docs-export-ext'>.md</span>
                          </DropdownMenuItem>
                        </DropdownMenuGroup>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </div>

                  <div className='docs-title-block'>
                    <h1 className='docs-article-title'>
                      {activeArticle.title}
                    </h1>
                    <p className='docs-article-summary'>
                      {activeArticle.summary}
                    </p>
                  </div>

                  {showUrlBar && (
                    <div className='docs-url-bar'>
                      <div className='docs-url-main'>
                        <span className='docs-url-label'>
                          {activeArticle.urlLabel}
                        </span>
                        <code className='docs-url-value'>
                          {activeArticle.urlValue}
                        </code>
                      </div>
                      <div className='docs-url-actions'>
                        <CopyButton
                          value={activeArticle.urlValue}
                          variant='outline'
                          size='sm'
                          aria-label='复制地址'
                        >
                          <span>复制地址</span>
                        </CopyButton>
                        {isModelDoc && (
                          <Link
                            to='/playground'
                            className='el-btn el-btn-sm el-btn-primary'
                          >
                            在 Playground 调试 →
                          </Link>
                        )}
                      </div>
                    </div>
                  )}

                  {!parsedMarkdown &&
                    activeArticle.steps &&
                    activeArticle.steps.length > 0 && (
                      <ol className='docs-steps-list' aria-label='接入步骤'>
                        {activeArticle.steps.map((step) => (
                          <li key={step.step} className='docs-step-row'>
                            <span className='docs-step-num'>{step.step}</span>
                            <h2 className='docs-step-title'>{step.title}</h2>
                            <span className='docs-step-desc'>
                              {step.description}
                            </span>
                            {step.actionLabel && step.actionTo && (
                              <Link
                                to={step.actionTo as '/wallet' | '/keys'}
                                className='docs-step-action'
                              >
                                {step.actionLabel}
                              </Link>
                            )}
                            {step.actionLabel && step.actionDocId && (
                              <button
                                type='button'
                                className='docs-step-action'
                                onClick={() =>
                                  selectArticle(
                                    step.actionDocId ?? 'client-cc-switch'
                                  )
                                }
                              >
                                {step.actionLabel}
                              </button>
                            )}
                          </li>
                        ))}
                      </ol>
                    )}

                  {!parsedMarkdown &&
                    activeArticle.callouts &&
                    activeArticle.callouts.map((callout) => (
                      <DocsCallout
                        key={callout.id}
                        tone={callout.tone}
                        title={callout.title}
                        body={callout.body}
                      />
                    ))}

                  {!parsedMarkdown &&
                    activeArticle.widget === 'quickstart-domains' && (
                      <DocsDomainPanel entries={apiEntries} />
                    )}

                  {!parsedMarkdown &&
                    activeArticle.widget === 'models-overview' && (
                      <DocsModelsOverview
                        families={modelFamilies}
                        liveModelMap={liveModelMap}
                        isLoading={pricing.isLoading}
                        onSelectModel={(modelId) =>
                          selectArticle(`model:${modelId}`)
                        }
                      />
                    )}

                  {parsedMarkdown ? (
                    <>
                      {parsedMarkdown.intro && (
                        <div className='docs-section-block'>
                          <Markdown className='docs-markdown-body'>
                            {parsedMarkdown.intro}
                          </Markdown>
                        </div>
                      )}
                      {parsedMarkdown.sections.map((section) => (
                        <div
                          key={section.id}
                          id={`doc-sec-${section.id}`}
                          className='docs-section-block scroll-mt-28'
                        >
                          <h2>{section.title}</h2>
                          {section.body && (
                            <Markdown className='docs-markdown-body'>
                              {section.body}
                            </Markdown>
                          )}
                        </div>
                      ))}
                    </>
                  ) : (
                    activeArticle.sections.map((section) => {
                      const tableColumnClasses = section.table
                        ? getDocsTableColumnClasses(section.table)
                        : []
                      return (
                        <div
                          key={section.id}
                          id={`doc-sec-${section.id}`}
                          className='docs-section-block scroll-mt-28'
                        >
                          <h2>{section.title}</h2>
                          {section.paragraphs.map((paragraph) => (
                            <p key={`${section.id}-${paragraph.slice(0, 40)}`}>
                              {paragraph}
                            </p>
                          ))}
                          {section.table && (
                            <div className='docs-table-wrap'>
                              <table className='docs-param-table'>
                                <thead>
                                  <tr>
                                    {section.table.headers.map(
                                      (header, headerIndex) => (
                                        <th
                                          key={header}
                                          className={
                                            tableColumnClasses[headerIndex] ||
                                            undefined
                                          }
                                        >
                                          {header}
                                        </th>
                                      )
                                    )}
                                  </tr>
                                </thead>
                                <tbody>
                                  {section.table.rows.map((row) => {
                                    const rowKey = row.join('|')
                                    const headers = section.table?.headers ?? []
                                    return (
                                      <tr key={rowKey}>
                                        {row.map((cell, cellIndex) => (
                                          <td
                                            key={`${rowKey}-${headers[cellIndex] ?? cell}`}
                                            className={
                                              tableColumnClasses[cellIndex] ||
                                              undefined
                                            }
                                          >
                                            {renderTableCell(cell, cellIndex)}
                                          </td>
                                        ))}
                                      </tr>
                                    )
                                  })}
                                </tbody>
                              </table>
                            </div>
                          )}
                          {section.codeBlocks &&
                            section.codeBlocks.length > 0 && (
                              <div className='docs-code-blocks'>
                                {section.codeBlocks.map((block) => (
                                  <div
                                    key={block.title}
                                    className='docs-ref-card docs-code-block'
                                  >
                                    <div className='docs-ref-head'>
                                      <span>{block.title}</span>
                                      <CopyButton
                                        value={block.code}
                                        variant='outline'
                                        size='sm'
                                        aria-label={`复制 ${block.title}`}
                                      >
                                        <span>复制</span>
                                      </CopyButton>
                                    </div>
                                    <HighlightedCode
                                      code={block.code}
                                      language={block.language}
                                      showLineNumbers
                                      className='docs-ref-pre'
                                    />
                                  </div>
                                ))}
                              </div>
                            )}
                          {section.actionLink && (
                            <button
                              type='button'
                              className='docs-section-action-link'
                              onClick={() => {
                                if (section.actionLink) {
                                  selectArticle(
                                    section.actionLink.docId,
                                    section.actionLink.sectionId
                                  )
                                }
                              }}
                            >
                              {section.actionLink.label}
                            </button>
                          )}
                        </div>
                      )
                    })
                  )}

                  {hasReferenceSection && (
                    <div
                      id='doc-sec-reference'
                      className='docs-section-block scroll-mt-28'
                    >
                      <h2>接口端点与调用示例</h2>
                      <div id='docs-inline-ref-host' className='docs-ref-stack'>
                        {activeArticle.endpoints.length > 0 && (
                          <div className='docs-ref-card'>
                            <div className='docs-ref-head'>
                              <span>Endpoints</span>
                              <span>
                                {activeArticle.familyName || groupDisplayLabel}
                              </span>
                            </div>
                            <div className='docs-ref-endpoints'>
                              {activeArticle.endpoints.map((endpoint) => {
                                const epKey = `ep:${endpoint.method}:${endpoint.path}`
                                return (
                                  <div key={epKey} className='docs-ref-ep-row'>
                                    <span className='docs-ref-ep-main'>
                                      <span
                                        className={getMethodBadgeClass(
                                          endpoint.method
                                        )}
                                      >
                                        {endpoint.method}
                                      </span>
                                      <span className='docs-ref-ep-path'>
                                        {endpoint.path}
                                      </span>
                                    </span>
                                    <CopyButton
                                      value={`${baseUrl}${endpoint.path}`}
                                      variant='outline'
                                      size='sm'
                                      aria-label={`复制端点 ${endpoint.path}`}
                                    >
                                      <span>复制</span>
                                    </CopyButton>
                                  </div>
                                )
                              })}
                            </div>
                          </div>
                        )}

                        {availableCodeTabs.length > 0 && (
                          <div className='docs-ref-card'>
                            <div className='docs-ref-head'>
                              <div className='docs-ref-tabs'>
                                {availableCodeTabs.map((tab) => (
                                  <button
                                    key={tab.value}
                                    type='button'
                                    onClick={() => setCodeTab(tab.value)}
                                    className={cn(
                                      'docs-ref-tab',
                                      activeCodeTab === tab.value && 'is-active'
                                    )}
                                  >
                                    {tab.label}
                                  </button>
                                ))}
                              </div>
                              <CopyButton
                                value={activeArticle.snippets[activeCodeTab]}
                                variant='outline'
                                size='sm'
                                aria-label='复制示例'
                              >
                                <span>复制示例</span>
                              </CopyButton>
                            </div>
                            <HighlightedCode
                              code={activeArticle.snippets[activeCodeTab]}
                              language={activeCodeTab}
                              showLineNumbers
                              className='docs-ref-pre'
                            />
                          </div>
                        )}

                        {activeArticle.responseJson && (
                          <div className='docs-ref-card'>
                            <div className='docs-ref-head'>
                              <span>{activeArticle.responseTitle}</span>
                              <CopyButton
                                value={activeArticle.responseJson}
                                variant='outline'
                                size='sm'
                                aria-label='复制响应'
                              >
                                <span>复制响应</span>
                              </CopyButton>
                            </div>
                            <HighlightedCode
                              code={activeArticle.responseJson}
                              language='json'
                              showLineNumbers
                              className='docs-ref-pre'
                            />
                          </div>
                        )}
                      </div>
                    </div>
                  )}

                  <div className='docs-pager'>
                    {prevArticle ? (
                      <button
                        type='button'
                        className='docs-pager-card'
                        onClick={() => selectArticle(prevArticle.id)}
                      >
                        <span className='el-eyebrow'>← 上一篇</span>
                        <span className='docs-pager-title'>
                          {prevArticle.title}
                        </span>
                      </button>
                    ) : (
                      <div />
                    )}
                    {nextArticle ? (
                      <button
                        type='button'
                        className='docs-pager-card is-next'
                        onClick={() => selectArticle(nextArticle.id)}
                      >
                        <span className='el-eyebrow'>下一篇 →</span>
                        <span className='docs-pager-title'>
                          {nextArticle.title}
                        </span>
                      </button>
                    ) : (
                      <div />
                    )}
                  </div>
                </>
              )}
            </article>

            <aside className='docs-toc' aria-label='本页目录'>
              {!modelMessage && tocItems.length > 0 && (
                <>
                  <div className='docs-toc-title'>页内目录</div>
                  {tocItems.map((item) => (
                    <button
                      key={item.id}
                      type='button'
                      onClick={() => scrollToSection(item.id)}
                      className={cn(
                        'docs-toc-link',
                        activeSectionId === item.id && 'is-active'
                      )}
                    >
                      {item.title}
                    </button>
                  ))}
                </>
              )}
            </aside>
          </div>
        </div>
      </section>
    </PublicLayout>
  )
}
