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
import type { RequestPluginInstance } from '@/features/task-plugins/types'
import { toIntlLocale } from '@/i18n/languages'
import { formatNumber } from '@/lib/format'
import { cn } from '@/lib/utils'

import type { SecurityGuardStats, SecurityLexiconSummary } from '../types'
import { SecurityRecordsSection } from './security-records-section'

type SecurityPipelineMonitorSectionProps = {
  instances: RequestPluginInstance[]
  lexicon: SecurityLexiconSummary
  stats: SecurityGuardStats
  clearingCache: boolean
  onClearCache: () => void
  onEditInstance: (instance: RequestPluginInstance) => void
  onConfigureInPipeline: () => void
}

function getInstanceModelName(instance: RequestPluginInstance) {
  const model = instance.config?.model
  return typeof model === 'string' && model.trim() ? model.trim() : ''
}

export function SecurityPipelineMonitorSection(
  props: SecurityPipelineMonitorSectionProps
) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)

  const guardInstances = props.instances.filter(
    (item) => item.plugin === 'llm-security-guard'
  )
  const enabledGuards = guardInstances.filter((item) => item.enabled)
  const primaryGuard = enabledGuards[0] ?? guardInstances[0] ?? null
  const isRunning = enabledGuards.length > 0

  const modelNames = [
    ...new Set(enabledGuards.map(getInstanceModelName).filter(Boolean)),
  ]
  const hasFullMediaReview = enabledGuards.some(
    (item) =>
      item.config?.reviewAllMedia === true || item.config?.mode === 'always'
  )

  let statusLabel = t('Not added in pipeline')
  let statusVariant: 'success' | 'neutral' = 'neutral'
  if (isRunning) {
    statusLabel = t('LLM guard running')
    statusVariant = 'success'
  } else if (guardInstances.length > 0) {
    statusLabel = t('LLM guard disabled')
  }

  const avgLatencyText =
    props.stats.ai_api_calls > 0
      ? `${formatNumber(Number(props.stats.average_latency_ms.toFixed(1)), locale)} ms`
      : '-'

  const cacheRateText =
    props.stats.prompt_input_tokens > 0
      ? `${formatNumber(Number(props.stats.prompt_cache_rate.toFixed(1)), locale)}%`
      : '-'

  return (
    <Card className='gap-0 overflow-hidden py-0'>
      <div className='flex flex-wrap items-center justify-between gap-3 border-b px-4 py-3.5 sm:px-5'>
        <div className='flex min-w-0 flex-wrap items-center gap-2.5'>
          <StatusBadge
            showDot
            copyable={false}
            variant={statusVariant}
            label={statusLabel}
            className={cn(
              'rounded-full border px-2.5 py-1 text-xs',
              isRunning
                ? 'border-success/30 bg-success/10'
                : 'border-border bg-muted/50'
            )}
          />
          {modelNames.map((modelName) => (
            <Badge key={modelName} variant='secondary' className='font-mono'>
              {modelName}
            </Badge>
          ))}
          {hasFullMediaReview && (
            <Badge variant='outline' className='text-[11px]'>
              {t('Full image/video review')}
            </Badge>
          )}
          <span className='text-muted-foreground text-xs'>
            {isRunning
              ? t('Linked AI triggers {{count}} terms (ver {{version}})', {
                  count: formatNumber(
                    props.lexicon.trigger_active_words,
                    locale
                  ),
                  version: props.lexicon.version || '-',
                })
              : t(
                  'Configure reviewer models in Plugin pipeline (content moderation is handled separately and feeds Violation Audit)'
                )}
          </span>
        </div>

        <div className='flex shrink-0 items-center gap-2'>
          <Button
            type='button'
            variant='ghost'
            size='sm'
            disabled={
              props.clearingCache || props.stats.result_cache_entries === 0
            }
            onClick={props.onClearCache}
          >
            {t('Clear cache ({{count}})', {
              count: formatNumber(props.stats.result_cache_entries, locale),
            })}
          </Button>
          {primaryGuard ? (
            <Button
              type='button'
              variant='outline'
              size='sm'
              onClick={() => props.onEditInstance(primaryGuard)}
            >
              <Settings2 aria-hidden='true' className='size-3.5' />
              {t('Configure model')}
            </Button>
          ) : (
            <Button
              type='button'
              variant='outline'
              size='sm'
              onClick={props.onConfigureInPipeline}
            >
              {t('Open plugin pipeline')}
              <ArrowUpRight aria-hidden='true' className='size-3.5' />
            </Button>
          )}
        </div>
      </div>

      <div className='grid grid-cols-2 divide-x divide-y border-b sm:grid-cols-3 lg:grid-cols-6 lg:divide-y-0'>
        <div className='px-4 py-3'>
          <p className='text-muted-foreground text-xs'>
            {t('Total AI reviews')}
          </p>
          <p className='mt-1 text-xl font-semibold tabular-nums'>
            {formatNumber(props.stats.ai_reviews, locale)}
          </p>
        </div>
        <div className='px-4 py-3'>
          <p className='text-muted-foreground text-xs'>{t('AI blocks')}</p>
          <p className='text-destructive mt-1 text-xl font-semibold tabular-nums'>
            {formatNumber(props.stats.ai_blocks, locale)}
          </p>
        </div>
        <div className='px-4 py-3'>
          <p className='text-muted-foreground text-xs'>
            {t('Prefilter saved calls')}
          </p>
          <p className='mt-1 text-xl font-semibold tabular-nums'>
            {formatNumber(props.stats.builtin_bypass_saved, locale)}
          </p>
        </div>
        <div className='px-4 py-3'>
          <p className='text-muted-foreground text-xs'>
            {t('Result cache hits')}
          </p>
          <p className='mt-1 text-xl font-semibold tabular-nums'>
            {formatNumber(props.stats.result_cache_hits, locale)}
          </p>
        </div>
        <div className='px-4 py-3'>
          <p className='text-muted-foreground text-xs'>
            {t('Average latency')}
          </p>
          <p className='mt-1 text-xl font-semibold tabular-nums'>
            {avgLatencyText}
          </p>
        </div>
        <div className='px-4 py-3'>
          <p className='text-muted-foreground text-xs'>
            {t('Prompt cache / Errors')}
          </p>
          <p className='mt-1 text-xl font-semibold tabular-nums'>
            {cacheRateText}
            <span className='text-muted-foreground ml-1 text-sm font-normal'>
              / {formatNumber(props.stats.ai_error_count, locale)}
            </span>
          </p>
        </div>
      </div>

      <SecurityRecordsSection stats={props.stats} embedded />
    </Card>
  )
}
