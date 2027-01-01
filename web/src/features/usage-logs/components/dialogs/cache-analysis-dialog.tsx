import { getRouteApi } from '@tanstack/react-router'
import { useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { StaticDataTable } from '@/components/data-table'
import { Dialog } from '@/components/dialog'
import { EmptyState } from '@/components/empty-state'
import { ErrorState } from '@/components/error-state'
import { LoadingState } from '@/components/loading-state'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Label } from '@/components/ui/label'
import { toIntlLocale } from '@/i18n/languages'
import { formatNumber } from '@/lib/format'
import { handleServerError } from '@/lib/handle-server-error'
import { createServerError } from '@/lib/server-error-message'

import { exportLogs } from '../../api'
import {
  createCacheAnalysis,
  LOW_CACHE_PERCENT,
  MIN_CACHE_INPUT,
  type CacheAnalysisResult,
} from '../../lib/cache-analysis'
import { formatCacheRate, getCacheRate } from '../../lib/format'
import { buildApiParams } from '../../lib/utils'
import { useLogsViewScope } from '../usage-logs-provider'

const route = getRouteApi('/_authenticated/usage-logs/$section')

function CacheResults(props: { result: CacheAnalysisResult }) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const toggleId = useId()
  const [excludeZero, setExcludeZero] = useState(false)
  const proportion = (count: number, total: number) =>
    `${formatNumber(count, locale)} (${formatCacheRate(getCacheRate(count, total), locale)})`
  const numeric = { className: 'text-right', cellClassName: 'text-right' }

  return (
    <div className='space-y-3'>
      <p className='text-sm font-medium tabular-nums' role='status'>
        {t('Eligible requests: {{eligible}} of {{scanned}} logs', {
          eligible: formatNumber(props.result.eligible, locale),
          scanned: formatNumber(props.result.scanned, locale),
        })}
      </p>
      {props.result.legacyZeros ? (
        <p className='text-muted-foreground text-sm'>
          {t(
            'Older logs counted as zero: {{amount}}. The upstream may not have reported cache reads.',
            { amount: formatNumber(props.result.legacyZeros, locale) }
          )}
        </p>
      ) : null}
      {props.result.rows.length > 0 && (
        <>
          <div className='flex items-center gap-2'>
            <Checkbox
              id={toggleId}
              checked={excludeZero}
              onCheckedChange={setExcludeZero}
            />
            <Label htmlFor={toggleId} className='leading-5'>
              {t('Exclude zero reads from the weighted rate')}
            </Label>
          </div>
          <p className='text-muted-foreground text-sm'>
            {t(
              'The weighted rate divides total cache reads by total input tokens. It includes zero reads by default. Unreported reads are not zero. Compare bills only for the same requests and token counts.'
            )}
          </p>
        </>
      )}
      {props.result.rows.length === 0 ? (
        <EmptyState className='min-h-36' title={t('No eligible requests')} />
      ) : (
        <StaticDataTable
          data={props.result.rows}
          tableProps={{ 'aria-label': t('Analyze cache') }}
          columns={[
            {
              id: 'channel',
              header: t('Channel'),
              cell: (row) => `#${row.channel}`,
            },
            {
              id: 'protocol',
              header: t('Protocol'),
              cell: (row) => row.protocol,
            },
            {
              id: 'model',
              header: t('Model'),
              cell: (row) => row.model,
              cellClassName: 'max-w-64',
            },
            {
              id: 'requests',
              header: t('Requests'),
              ...numeric,
              cell: (row) => formatNumber(row.requests, locale),
            },
            {
              id: 'zero',
              header: t('Zero hits'),
              ...numeric,
              cell: (row) => proportion(row.zero, row.requests),
            },
            {
              id: 'low',
              header: t('Low-hit requests'),
              ...numeric,
              cell: (row) => proportion(row.low, row.requests),
            },
            {
              id: 'weighted',
              header: t('Token-weighted hit rate'),
              ...numeric,
              cell: (row) =>
                formatCacheRate(
                  getCacheRate(
                    row.cached,
                    excludeZero ? row.positiveReadInput : row.input
                  ),
                  locale
                ),
            },
          ]}
        />
      )}
    </div>
  )
}

type AnalysisState = 'loading' | 'error' | CacheAnalysisResult | null

export function CacheAnalysisDialog() {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const { isAdminView, excludeAdmins } = useLogsViewScope()
  const searchParams = route.useSearch()
  const [state, setState] = useState<AnalysisState>(null)
  const abortRef = useRef<AbortController | null>(null)

  // 切换筛选范围或退出管理员视图时，旧流和旧结果都不再适用。
  useEffect(() => {
    setState(null)
    return () => abortRef.current?.abort()
  }, [searchParams, excludeAdmins, isAdminView])

  if (!isAdminView) return null

  const analyze = async () => {
    if (abortRef.current && !abortRef.current.signal.aborted) return
    const controller = new AbortController()
    abortRef.current = controller
    setState('loading')
    const analysis = createCacheAnalysis()
    try {
      const count = await exportLogs(
        {
          ...buildApiParams({
            page: 1,
            pageSize: 1,
            searchParams,
            isAdmin: true,
            excludeAdmins,
          }),
          p: undefined,
          page_size: undefined,
        },
        true,
        { signal: controller.signal, onLog: analysis.onLog }
      )
      if (controller.signal.aborted) return
      const result = analysis.result()
      if (result.scanned !== count) throw createServerError(null)
      setState(result)
    } catch (error) {
      if (controller.signal.aborted) return
      setState('error')
      handleServerError(error, t('Cache analysis failed'))
    } finally {
      if (abortRef.current === controller) abortRef.current = null
    }
  }

  const close = () => {
    abortRef.current?.abort()
    setState(null)
  }

  return (
    <Dialog
      open={state !== null}
      onOpenChange={(open) => (open ? void analyze() : close())}
      trigger={
        <Button
          type='button'
          variant='outline'
          className='el-btn el-btn-sm el-btn-white'
        >
          {t('Analyze cache')}
        </Button>
      }
      title={t('Analyze cache')}
      description={t(
        'Across all filtered pages, only text requests with at least {{minimum}} input tokens and recorded cache reads count. Interrupted requests and estimated usage are excluded.',
        { minimum: formatNumber(MIN_CACHE_INPUT, locale) }
      )}
      contentClassName='sm:max-w-5xl'
      footer={
        <Button type='button' variant='outline' onClick={close}>
          {state === 'loading' ? t('Cancel') : t('Close')}
        </Button>
      }
    >
      {state === 'loading' && (
        <div role='status'>
          <LoadingState className='min-h-36' message={t('Scanning logs…')} />
        </div>
      )}
      {state === 'error' && (
        <ErrorState
          className='min-h-36'
          title={t('Cache analysis failed')}
          onRetry={analyze}
        />
      )}
      {state && typeof state === 'object' && <CacheResults result={state} />}
      <p className='text-muted-foreground mt-3 text-sm'>
        {t(
          'Low means a hit rate below {{threshold}}%, including zero. Cold starts count, so a low rate alone does not identify the cause.',
          { threshold: LOW_CACHE_PERCENT }
        )}
      </p>
    </Dialog>
  )
}
