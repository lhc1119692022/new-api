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
import { ArrowUpRight, Settings2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { StatusBadge } from '@/components/status-badge'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Switch } from '@/components/ui/switch'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import type { RequestPluginInstance } from '@/features/task-plugins/types'
import { toIntlLocale } from '@/i18n/languages'
import { formatNumber } from '@/lib/format'
import { cn } from '@/lib/utils'

import type {
  SecurityCategoryView,
  SecurityGuardStats,
  SecurityLexiconSummary,
  SecurityTaskType,
} from '../types'

const CATEGORY_ORDER = new Map([
  ['illegal_high_risk_blocked', 0],
  ['cyber_fraud_abuse_blocked', 1],
  ['political_content_blocked', 2],
  ['celebrity_likeness_blocked', 3],
  ['ip_copyright_blocked', 4],
])

const TASK_TYPE_LABEL_KEYS: Record<SecurityTaskType, string> = {
  image: 'Image',
  video: 'Video',
  text: 'Text',
  audio: 'Audio',
  other: 'Other',
}

type SecurityPrefilterSectionProps = {
  instances: RequestPluginInstance[]
  pipelineBusy: boolean
  busy: boolean
  lexicon: SecurityLexiconSummary
  stats: SecurityGuardStats
  categories: SecurityCategoryView[]
  onToggleInstance: (instance: RequestPluginInstance, enabled: boolean) => void
  onEditInstance: (instance: RequestPluginInstance) => void
  onOpenPipeline: () => void
  onToggleCategory: (categoryId: string, enabled: boolean) => void
  onManageCategory: (category: SecurityCategoryView) => void
}

function categoryToneClass(tone: SecurityCategoryView['tone']) {
  switch (tone) {
    case 'danger':
      return 'bg-destructive/12 text-destructive border-destructive/25'
    case 'warning':
      return 'bg-warning/15 text-warning border-warning/30'
    case 'info':
      return 'bg-info/12 text-info border-info/25'
    case 'purple':
      return 'bg-chart-4/15 text-chart-4 border-chart-4/30'
    default:
      return 'bg-warning/12 text-warning border-warning/25'
  }
}

function PipelineBindingControl(props: {
  label: string
  instance: RequestPluginInstance | null
  running: boolean
  busy: boolean
  onToggle: (instance: RequestPluginInstance, enabled: boolean) => void
  onOpenPipeline: () => void
}) {
  const { t } = useTranslation()
  let variant: 'success' | 'neutral' = 'neutral'
  let statusText = t('Not added')
  if (props.running) {
    variant = 'success'
    statusText = t('Running')
  } else if (props.instance) {
    statusText = t('Disabled')
  }

  const instance = props.instance
  return (
    <div className='bg-muted/30 flex items-center gap-2 rounded-full border px-3 py-1'>
      <span className='text-xs font-medium'>{props.label}</span>
      <StatusBadge
        showDot
        copyable={false}
        variant={variant}
        label={statusText}
        className='text-xs'
      />
      {instance ? (
        <Switch
          checked={instance.enabled}
          disabled={props.busy}
          aria-label={t('Toggle {{name}}', { name: props.label })}
          onCheckedChange={(checked) => props.onToggle(instance, checked)}
        />
      ) : (
        <Button
          type='button'
          variant='ghost'
          size='xs'
          className='h-5 px-1.5 text-xs'
          onClick={props.onOpenPipeline}
        >
          {t('Add')}
          <ArrowUpRight aria-hidden='true' className='size-3' />
        </Button>
      )}
    </div>
  )
}

export function SecurityPrefilterSection(props: SecurityPrefilterSectionProps) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const isZh = (i18n.resolvedLanguage || i18n.language).startsWith('zh')

  const filterInstances = props.instances.filter(
    (item) => item.plugin === 'request-filter'
  )
  const primaryFilter =
    filterInstances.find((item) => item.enabled) ?? filterInstances[0] ?? null
  const filterRunning = filterInstances.some((item) => item.enabled)

  const guardInstances = props.instances.filter(
    (item) => item.plugin === 'llm-security-guard'
  )
  const primaryGuard =
    guardInstances.find((item) => item.enabled) ?? guardInstances[0] ?? null
  const guardRunning = guardInstances.some((item) => item.enabled)

  const orderedCategories = [...props.categories].sort(
    (a, b) => (CATEGORY_ORDER.get(a.id) ?? 99) - (CATEGORY_ORDER.get(b.id) ?? 99)
  )

  return (
    <div className='space-y-4'>
      <Card className='gap-0 overflow-hidden py-0'>
        <div className='flex flex-wrap items-center justify-between gap-3 border-b px-4 py-3.5 sm:px-5'>
          <p className='text-sm font-semibold'>
            {t('Pipeline-linked lexicon status')}
          </p>
          <div className='flex flex-wrap items-center gap-2'>
            <PipelineBindingControl
              label={t('Request filter')}
              instance={primaryFilter}
              running={filterRunning}
              busy={props.pipelineBusy}
              onToggle={props.onToggleInstance}
              onOpenPipeline={props.onOpenPipeline}
            />
            <PipelineBindingControl
              label={t('LLM security guard')}
              instance={primaryGuard}
              running={guardRunning}
              busy={props.pipelineBusy}
              onToggle={props.onToggleInstance}
              onOpenPipeline={props.onOpenPipeline}
            />
          </div>
        </div>

        <div className='grid grid-cols-1 divide-y sm:grid-cols-3 sm:divide-x sm:divide-y-0'>
          <div className='px-4 py-3.5 sm:px-5'>
            <p className='text-muted-foreground text-xs'>
              {t('Direct-block terms (→ Request filter)')}
            </p>
            <p className='mt-1 text-2xl font-semibold tracking-tight tabular-nums'>
              {formatNumber(props.lexicon.block_active_words, locale)}
              <span className='text-muted-foreground ml-1 text-sm font-normal'>
                / {formatNumber(props.lexicon.block_total_words, locale)}
              </span>
            </p>
          </div>
          <div className='px-4 py-3.5 sm:px-5'>
            <p className='text-muted-foreground text-xs'>
              {t('AI trigger terms (→ LLM guard)')}
            </p>
            <p className='mt-1 text-2xl font-semibold tracking-tight tabular-nums'>
              {formatNumber(props.lexicon.trigger_active_words, locale)}
              <span className='text-muted-foreground ml-1 text-sm font-normal'>
                / {formatNumber(props.lexicon.trigger_total_words, locale)}
              </span>
            </p>
            <p className='text-muted-foreground mt-0.5 text-[11px] tabular-nums'>
              {t('Custom added: {{count}}', {
                count: formatNumber(props.lexicon.custom_words, locale),
              })}
            </p>
          </div>
          <div className='px-4 py-3.5 sm:px-5'>
            <p className='text-muted-foreground text-xs'>
              {t('Cumulative lexicon direct blocks')}
            </p>
            <p className='text-warning mt-1 text-2xl font-semibold tracking-tight tabular-nums'>
              {formatNumber(props.stats.prefilter_blocks, locale)}
            </p>
          </div>
        </div>
      </Card>

      {orderedCategories.length > 0 && (
        <Card className='gap-0 overflow-hidden py-0'>
          <div className='border-b px-4 py-3 sm:px-5'>
            <h2 className='text-sm font-semibold'>{t('Lexicon categories')}</h2>
          </div>
          <Table>
            <TableHeader>
              <TableRow className='hover:bg-transparent'>
                <TableHead className='first:pl-4 sm:first:pl-5'>
                  {t('Category')}
                </TableHead>
                <TableHead>{t('Applies to')}</TableHead>
                <TableHead>{t('Pipeline')}</TableHead>
                <TableHead>{t('Active terms')}</TableHead>
                <TableHead>{t('Enable')}</TableHead>
                <TableHead className='text-right last:pr-4 sm:last:pr-5'>
                  {t('Actions')}
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {orderedCategories.map((cat) => {
                const title = isZh ? cat.name : cat.name_en
                const desc = isZh ? cat.description : cat.description_en
                const isTrigger = cat.action === 'ai_trigger'
                const pluginRunning = isTrigger ? guardRunning : filterRunning
                const routeBadgeLabel = isTrigger
                  ? t('→ LLM guard · AI review')
                  : t('→ Request filter · Direct block')
                const scopeLabel =
                  cat.task_types.length > 0
                    ? cat.task_types
                        .map((taskType) =>
                          t(TASK_TYPE_LABEL_KEYS[taskType] ?? taskType)
                        )
                        .join(' / ')
                    : t('All tasks')

                return (
                  <TableRow
                    key={cat.id}
                    className={cn(
                      (!cat.enabled || !pluginRunning) && 'opacity-70'
                    )}
                  >
                    <TableCell className='min-w-64 py-3 whitespace-normal first:pl-4 sm:first:pl-5'>
                      <div className='flex flex-col gap-1'>
                        <span
                          data-table-text='secondary'
                          className={cn(
                            'inline-flex w-fit items-center rounded-md border px-2 py-0.5 font-medium',
                            categoryToneClass(cat.tone)
                          )}
                        >
                          {title}
                        </span>
                        <p
                          data-table-text='secondary'
                          className='text-muted-foreground leading-snug'
                        >
                          {desc}
                        </p>
                      </div>
                    </TableCell>
                    <TableCell>
                      <span
                        data-table-text='secondary'
                        className='text-muted-foreground'
                      >
                        {scopeLabel}
                      </span>
                    </TableCell>
                    <TableCell>
                      <Badge
                        data-table-text='secondary'
                        variant='secondary'
                        className='font-normal'
                      >
                        {routeBadgeLabel}
                      </Badge>
                    </TableCell>
                    <TableCell className='tabular-nums'>
                      <span>{formatNumber(cat.active_count, locale)}</span>
                      <span
                        data-table-text='secondary'
                        className='text-muted-foreground ml-1'
                      >
                        / {formatNumber(cat.total_count, locale)}
                      </span>
                      {!isTrigger && (
                        <span
                          data-table-text='secondary'
                          className='text-muted-foreground ml-2'
                        >
                          · {t('Blocked')}{' '}
                          <span className='text-warning'>
                            {formatNumber(cat.block_count, locale)}
                          </span>
                        </span>
                      )}
                    </TableCell>
                    <TableCell>
                      <Switch
                        checked={cat.enabled}
                        disabled={props.busy}
                        aria-label={t('Toggle {{name}}', { name: title })}
                        onCheckedChange={(checked) =>
                          props.onToggleCategory(cat.id, checked)
                        }
                      />
                    </TableCell>
                    <TableCell className='text-right last:pr-4 sm:last:pr-5'>
                      <Button
                        type='button'
                        variant='ghost'
                        size='xs'
                        disabled={props.busy}
                        onClick={() => props.onManageCategory(cat)}
                      >
                        <Settings2 aria-hidden='true' className='size-3.5' />
                        {t('Lexicon')}
                      </Button>
                    </TableCell>
                  </TableRow>
                )
              })}
            </TableBody>
          </Table>
        </Card>
      )}
    </div>
  )
}
