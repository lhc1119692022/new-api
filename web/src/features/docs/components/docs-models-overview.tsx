import {
  ArrowRight,
  AudioLines,
  Image as ImageIcon,
  MessageSquare,
  Search,
  Video,
  Wrench,
} from 'lucide-react'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { CopyButton } from '@/components/copy-button'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import type { PricingModel } from '@/features/pricing/types'
import { toIntlLocale } from '@/i18n/languages'
import { formatNumber } from '@/lib/format'
import { supportsImageTask } from '@/lib/model-contract'
import { cn } from '@/lib/utils'

import {
  DOCS_MODALITY_ORDER,
  DOCS_MODALITY_TITLES,
  isVideoToolModel,
  resolveDocsTextProtocol,
  type DocsModality,
  type DocsModelFamily,
} from '../data/docs-data'

type ModalityFilter = 'all' | DocsModality

const MODALITY_SHORT_LABELS: Record<ModalityFilter, string> = {
  all: '全部',
  text: '文本推理',
  image: '图像生成',
  video: '视频生成',
  audio: '语音音频',
  other: '其他模型',
}

function getDefaultEndpointLabel(
  cap: DocsModality,
  modelId: string,
  model?: PricingModel
): string {
  const variant = model?.model_contract?.variants.find(
    (item) => item.category === cap
  )
  const textProtocol =
    cap === 'text' ? resolveDocsTextProtocol(model) : undefined
  switch (textProtocol ?? variant?.protocol) {
    case 'openai-images':
      return variant && supportsImageTask(variant, 'generate')
        ? '/images/generations'
        : '/images/edits'
    case 'google-images':
    case 'gemini':
      return '/v1beta/models/...:generateContent'
    case 'messages':
      return '/v1/messages'
    case 'responses':
      return '/responses'
    case 'chatCompletions':
      return '/chat/completions'
    case 'video-api':
      return '/videos'
    case 'audio-speech':
      if (!variant?.native_only) return '/audio/speech'
  }
  const lower = modelId.toLowerCase()
  if (cap === 'image') {
    if (/^gemini.*(image|banana)|^nano-banana/i.test(modelId)) {
      return '/v1beta/models/...:generateContent'
    }
    return '/images/generations'
  }
  if (cap === 'video' || isVideoToolModel(modelId)) return '/videos'
  if (cap === 'audio') {
    if (/^gemini.*tts/i.test(modelId)) {
      return '/v1beta/models/...:generateContent'
    }
    if (/^(?:doubao-)?seed[-.]?(?:audio|tts)/i.test(modelId)) {
      return '/audio/generations'
    }
    if (/^suno/i.test(modelId)) return '/chat/completions'
    if (
      lower.includes('whisper') ||
      model?.supported_endpoint_types?.some((item) =>
        item.includes('transcription')
      )
    ) {
      return '/audio/transcriptions'
    }
    if (
      model?.model_contract &&
      !model.supported_endpoint_types?.some((item) => item.includes('speech'))
    ) {
      return '—'
    }
    return '/audio/speech'
  }
  if (lower.startsWith('claude')) return '/v1/messages'
  if (lower.startsWith('gemini')) return '/v1beta/models/...:generateContent'
  return '/responses · /chat/completions'
}

function FilterIcon(props: { cap: DocsModality }) {
  if (props.cap === 'image') return <ImageIcon size={13} aria-hidden='true' />
  if (props.cap === 'video') return <Video size={13} aria-hidden='true' />
  if (props.cap === 'audio') return <AudioLines size={13} aria-hidden='true' />
  if (props.cap === 'other') return <Wrench size={13} aria-hidden='true' />
  return <MessageSquare size={13} aria-hidden='true' />
}

export interface DocsModelsOverviewProps {
  families: DocsModelFamily[]
  liveModelMap: Map<string, PricingModel>
  isLoading: boolean
  onSelectModel: (modelId: string) => void
}

interface ModelRowItem {
  modelId: string
  cap: DocsModality
  familyName: string
  vendor: string
  description: string
  groups: string[]
  endpoint: string
}

export function DocsModelsOverview(props: DocsModelsOverviewProps) {
  const { i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const [filter, setFilter] = useState<ModalityFilter>('all')
  const [keyword, setKeyword] = useState('')

  const allRows = useMemo<ModelRowItem[]>(() => {
    const rows: ModelRowItem[] = []
    for (const family of props.families) {
      for (const modelId of family.models) {
        const live = props.liveModelMap.get(modelId)
        rows.push({
          modelId,
          cap: family.cap,
          familyName: family.name,
          vendor: live?.vendor_name || family.vendor,
          description:
            live?.description?.trim() ||
            `${DOCS_MODALITY_TITLES[family.cap]} · ${family.name}`,
          groups:
            live?.enable_groups && live.enable_groups.length > 0
              ? live.enable_groups
              : ['default'],
          endpoint: getDefaultEndpointLabel(family.cap, modelId, live),
        })
      }
    }
    return rows
  }, [props.families, props.liveModelMap])

  const counts = useMemo(() => {
    const tally: Record<ModalityFilter, number> = {
      all: allRows.length,
      text: 0,
      image: 0,
      video: 0,
      audio: 0,
      other: 0,
    }
    for (const row of allRows) {
      tally[row.cap] += 1
    }
    return tally
  }, [allRows])

  const visibleRows = useMemo(() => {
    const normalized = keyword.trim().toLowerCase()
    return allRows.filter((row) => {
      if (filter !== 'all' && row.cap !== filter) return false
      if (!normalized) return true
      return (
        row.modelId.toLowerCase().includes(normalized) ||
        row.familyName.toLowerCase().includes(normalized) ||
        row.vendor.toLowerCase().includes(normalized) ||
        row.description.toLowerCase().includes(normalized)
      )
    })
  }, [allRows, filter, keyword])

  return (
    <section className='docs-models-overview' aria-label='在线模型目录'>
      <div className='docs-models-toolbar'>
        <div
          className='docs-pill-tabs'
          role='tablist'
          aria-label='按能力筛选模型'
        >
          {(['all', ...DOCS_MODALITY_ORDER] as const)
            .filter((key) => key !== 'other' || counts.other > 0)
            .map((key) => {
              const active = filter === key
              return (
                <button
                  key={key}
                  type='button'
                  role='tab'
                  aria-selected={active}
                  onClick={() => setFilter(key)}
                  className={cn('docs-pill-tab', active && 'is-active')}
                >
                  <span>{MODALITY_SHORT_LABELS[key]}</span>
                  <span className='docs-pill-count tabular-nums'>
                    {formatNumber(counts[key], locale)}
                  </span>
                </button>
              )
            })}
        </div>

        <div className='docs-models-search'>
          <Search
            className='docs-models-search-icon'
            size={14}
            aria-hidden='true'
          />
          <Input
            type='search'
            value={keyword}
            onChange={(event) => setKeyword(event.target.value)}
            placeholder='按模型名称、系列或厂商筛选…'
            aria-label='筛选模型列表'
            className='docs-models-search-input'
          />
        </div>
      </div>

      {props.isLoading && allRows.length === 0 ? (
        <p className='docs-models-empty'>正在读取线上模型目录…</p>
      ) : null}

      {!props.isLoading && allRows.length === 0 ? (
        <p className='docs-models-empty'>
          当前没有可展示的在线模型，请先在控制台启用模型与分组。
        </p>
      ) : null}

      {allRows.length > 0 && visibleRows.length === 0 ? (
        <p className='docs-models-empty'>
          没有找到匹配「{keyword.trim()}」的模型，请尝试更换关键词或切换分类。
        </p>
      ) : null}

      {visibleRows.length > 0 && (
        <div className='docs-table-wrap'>
          <table className='docs-models-table'>
            <thead>
              <tr>
                <th>模型名称 / ID</th>
                <th>说明与端点</th>
                <th>可用分组</th>
                <th className='is-actions'>操作</th>
              </tr>
            </thead>
            <tbody>
              {visibleRows.map((row) => (
                <tr key={row.modelId}>
                  <td>
                    <div className='docs-model-cell'>
                      <div className='docs-model-id-row'>
                        <span className={cn('docs-cap-icon', `is-${row.cap}`)}>
                          <FilterIcon cap={row.cap} />
                        </span>
                        <button
                          type='button'
                          className='docs-model-link'
                          onClick={() => props.onSelectModel(row.modelId)}
                        >
                          {row.modelId}
                        </button>
                        <CopyButton
                          value={row.modelId}
                          variant='ghost'
                          size='icon'
                          className='size-6 shrink-0'
                          iconClassName='size-3'
                          tooltip='复制模型 ID'
                          aria-label={`复制模型 ID：${row.modelId}`}
                        />
                      </div>
                      <div className='docs-model-meta'>
                        <span>{row.vendor}</span>
                        <span>·</span>
                        <span>{row.familyName}</span>
                      </div>
                    </div>
                  </td>
                  <td>
                    <div className='docs-model-desc'>{row.description}</div>
                    <code className='docs-model-endpoint'>{row.endpoint}</code>
                  </td>
                  <td>
                    <div className='docs-model-groups'>
                      {row.groups.map((group) => (
                        <Badge
                          key={group}
                          variant='outline'
                          className='docs-model-group'
                        >
                          {group}
                        </Badge>
                      ))}
                    </div>
                  </td>
                  <td className='is-actions'>
                    <Button
                      type='button'
                      variant='ghost'
                      size='sm'
                      aria-label={`查看 ${row.modelId} 文档`}
                      onClick={() => props.onSelectModel(row.modelId)}
                    >
                      <span>查看</span>
                      <ArrowRight size={13} aria-hidden='true' />
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}
