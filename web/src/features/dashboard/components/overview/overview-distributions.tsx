import { Link, useNavigate } from '@tanstack/react-router'
import { AlertTriangle } from 'lucide-react'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { ErrorState } from '@/components/error-state'
import { LoadingState } from '@/components/loading-state'
import { Button } from '@/components/ui/button'
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip'
import type { QuotaDataItem } from '@/features/dashboard/types'
import type { usePricingData } from '@/features/pricing/hooks/use-pricing-data'
import { toIntlLocale } from '@/i18n/languages'
import { getChartSeriesColor } from '@/lib/colors'
import { formatQuotedAmount } from '@/lib/currency'
import { formatCompactNumber, formatNumber, formatQuota } from '@/lib/format'
import { getLobeIcon } from '@/lib/lobe-icon'
import { cn } from '@/lib/utils'
import { useSystemConfigStore } from '@/stores/system-config-store'

import {
  formatUsageCount,
  summarizeOverviewModels,
} from './use-overview-report'

const circumference = 2 * Math.PI * 56

type Spending = { name: string; quota: number; count: number; tokens: number }
type PricingCatalog = ReturnType<typeof usePricingData>

function spendingRows(rows: QuotaDataItem[]) {
  const summaries = summarizeOverviewModels(rows)
  const total = summaries.reduce((sum, item) => sum + item.quota, 0)
  const positiveSpend = summaries.reduce(
    (sum, item) => sum + Math.max(item.quota, 0),
    0
  )
  const totalCount = summaries.reduce((sum, item) => sum + item.count, 0)
  const totalTokens = summaries.reduce((sum, item) => sum + item.token, 0)
  let offset = 0
  const textModels = summaries.filter((item) => item.hasText)
  const hasText = textModels.length > 0
  const hasNonText = summaries.some((item) => item.hasNonText)
  const totalOfficial = textModels.reduce<number | undefined>(
    (sum, item) => {
      if (sum == null || item.officialQuota == null) return undefined
      return sum + item.officialQuota
    },
    hasText ? 0 : undefined
  )
  const models = summaries.map((item) => {
    const share =
      positiveSpend > 0 ? Math.max(item.quota, 0) / positiveSpend : 0
    const result = { ...item, share, offset }
    offset += share * circumference
    return result
  })
  return {
    total,
    totalCount,
    totalTokens,
    totalOfficial,
    hasText,
    hasNonText,
    models,
  }
}

export function ModelSpendingPanel(props: {
  rows: QuotaDataItem[]
  probes?: { count: number; quota: number }
  catalog: PricingCatalog
  isPending?: boolean
  isError?: boolean
  onRetry?: () => void
}) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const navigate = useNavigate()
  const quotaPerUnit = useSystemConfigStore(
    (state) => state.config.currency.quotaPerUnit || 500000
  )
  const [focus, setFocus] = useState<string | null>(null)
  const metadata = useMemo(
    () =>
      new Map(props.catalog.models.map((model) => [model.model_name, model])),
    [props.catalog.models]
  )
  const spending = useMemo(() => spendingRows(props.rows), [props.rows])
  const selected = spending.models.find((item) => item.name === focus)
  const percent = (share: number) =>
    `${formatNumber(Math.round(share * 100), locale)}%`
  const formatOfficialUsd = (officialQuota: number) =>
    formatQuotedAmount(officialQuota / quotaPerUnit, 'USD', {
      locale,
      digitsLarge: 2,
      digitsSmall: 4,
      abbreviate: true,
    })
  const formatOfficialTooltip = (officialQuota: number) => {
    const officialUsd = officialQuota / quotaPerUnit
    const usdText = formatQuotedAmount(officialUsd, 'USD', {
      locale,
      digitsLarge: 2,
      digitsSmall: 4,
      abbreviate: false,
    })
    const exchangeRate = props.catalog.usdExchangeRate
    if (Number.isFinite(exchangeRate) && exchangeRate > 1.05) {
      const cnyText = formatQuotedAmount(officialUsd * exchangeRate, 'CNY', {
        locale,
        digitsLarge: 2,
        digitsSmall: 2,
        abbreviate: false,
      })
      return `${t('Standard')} (${t('Official pricing')} 1x): ${usdText} (≈ ${cnyText})`
    }
    return `${t('Standard')} (${t('Official pricing')} 1x): ${usdText}`
  }
  const hasData =
    !props.isPending && !props.isError && spending.models.length > 0
  return (
    <section
      className='dash-panel overview-report-model-share'
      aria-label={t('Model spending share')}
    >
      <div className='dash-panel-head'>
        <h2 className='dash-panel-title'>{t('Model spending share')}</h2>
        {hasData && (
          <div className='dash-model-head-stats tabular-nums'>
            <span className='console-head-meta'>
              {t('Total')} {formatQuota(spending.total)}
            </span>
            {spending.hasText && (
              <span className='dash-official-pill'>
                <span
                  title={
                    spending.totalOfficial != null
                      ? formatOfficialTooltip(spending.totalOfficial)
                      : t('Official pricing or usage details are incomplete.')
                  }
                >
                  {t('Standard')}{' '}
                  {spending.totalOfficial != null
                    ? formatOfficialUsd(spending.totalOfficial)
                    : '—'}
                </span>
                {spending.hasNonText && (
                  <Tooltip>
                    <TooltipTrigger
                      render={
                        <Button
                          type='button'
                          variant='ghost'
                          size='icon-xs'
                          className='-me-1.5 cursor-help rounded-full text-amber-700 dark:text-amber-400'
                          aria-label={t('Standard pricing scope')}
                        />
                      }
                    >
                      <AlertTriangle className='size-3.5' aria-hidden='true' />
                    </TooltipTrigger>
                    <TooltipContent role='tooltip' align='end'>
                      {t(
                        'Standard pricing covers text inference only. Image, video, audio and other non-text requests are excluded. Total spending includes all requests.'
                      )}
                    </TooltipContent>
                  </Tooltip>
                )}
              </span>
            )}
          </div>
        )}
      </div>
      {props.probes && props.probes.count > 0 && (
        <p className='console-head-meta mb-2 tabular-nums'>
          {t('Probe consumption {{amount}} · {{requests}} requests', {
            amount: formatQuota(props.probes.quota),
            requests: formatNumber(props.probes.count, locale),
          })}
        </p>
      )}
      {props.isPending && (
        <LoadingState size='sm' className='overview-report-state' />
      )}
      {props.isError && (
        <div role='alert'>
          <ErrorState
            title={t('Failed to load')}
            className='overview-report-state'
            onRetry={props.onRetry}
          />
        </div>
      )}
      {!props.isPending && !props.isError && !spending.models.length && (
        <p className='overview-report-state'>{t('No data available')}</p>
      )}
      {hasData && (
        <div className='dash-pie-layout'>
          <div className='dash-pie-aside'>
            <div className='dash-pie-wrap'>
              <svg
                className='dash-pie-svg'
                viewBox='0 0 152 152'
                role='img'
                aria-label={t('Model spending share')}
              >
                <circle
                  cx='76'
                  cy='76'
                  r='56'
                  fill='none'
                  stroke='var(--bg-cream)'
                  strokeWidth='20'
                />
                {spending.models
                  .filter((item) => item.share > 0)
                  .map((item) => {
                    const length = circumference * item.share
                    const gap = length < 2.2 || item.share === 1 ? 0 : 2.2
                    const known = metadata.has(item.name)
                    return (
                      <circle
                        key={item.name}
                        className='dash-pie-seg'
                        data-linked={known}
                        cx='76'
                        cy='76'
                        r='56'
                        fill='none'
                        stroke={item.color}
                        strokeWidth={focus === item.name ? 23 : 20}
                        opacity={selected && focus !== item.name ? 0.45 : 1}
                        strokeDasharray={`${length - gap} ${circumference}`}
                        strokeDashoffset={-item.offset}
                        transform='rotate(-90 76 76)'
                        onPointerEnter={() => setFocus(item.name)}
                        onPointerLeave={() => setFocus(null)}
                        onClick={
                          known
                            ? () =>
                                void navigate({
                                  to: '/pricing/$modelId',
                                  params: { modelId: item.name },
                                })
                            : undefined
                        }
                      >
                        <title>
                          {item.name || t('Unknown')} ·{' '}
                          {formatQuota(item.quota)} · {percent(item.share)}
                          {item.officialQuota != null
                            ? ` · ${t('Standard')} ${formatOfficialUsd(item.officialQuota)}`
                            : ''}
                        </title>
                      </circle>
                    )
                  })}
              </svg>
              <div className='dash-pie-center' aria-hidden='true'>
                <span className='dash-pie-center-val tabular-nums'>
                  {selected
                    ? percent(selected.share)
                    : formatQuota(spending.total)}
                </span>
                <span className='dash-pie-center-sub'>
                  {selected
                    ? selected.name || t('Unknown')
                    : t('{{count}} models', { count: spending.models.length })}
                </span>
                {selected && selected.officialQuota != null && (
                  <span className='dash-pie-center-official tabular-nums'>
                    {t('Standard')} {formatOfficialUsd(selected.officialQuota)}
                  </span>
                )}
              </div>
            </div>
            <div className='dash-pie-summary tabular-nums'>
              <div className='dash-pie-summary-item'>
                <span className='dash-pie-summary-label'>{t('Requests')}</span>
                <strong
                  className='dash-pie-summary-val'
                  title={formatNumber(spending.totalCount, locale)}
                >
                  {formatUsageCount(spending.totalCount)}
                </strong>
              </div>
              <div className='dash-pie-summary-item'>
                <span className='dash-pie-summary-label'>{t('Tokens')}</span>
                <strong
                  className='dash-pie-summary-val'
                  title={formatNumber(spending.totalTokens, locale)}
                >
                  {formatUsageCount(spending.totalTokens)}
                </strong>
              </div>
            </div>
          </div>
          <div
            className={cn(
              'dash-pie-legend',
              spending.hasText && 'has-standard'
            )}
          >
            <div className='dash-pie-head-row' aria-hidden='true'>
              <span className='dash-pie-col-model'>{t('Model')}</span>
              <span className='dash-pie-col-num'>{t('Requests')}</span>
              <span className='dash-pie-col-num'>{t('Tokens')}</span>
              <span className='dash-pie-col-num'>{t('Spend')}</span>
              {spending.hasText && (
                <span className='dash-pie-col-num'>{t('Standard')}</span>
              )}
            </div>
            {spending.models.map((item) => {
              const name = item.name || t('Unknown')
              const requests = t('{{value}} requests', {
                value: formatNumber(item.count, locale),
              })
              const cost = formatQuota(item.quota)
              const officialText =
                item.officialQuota != null
                  ? formatOfficialUsd(item.officialQuota)
                  : null
              const contents = (
                <>
                  <span className='dash-pie-item-left'>
                    <span
                      className='dash-pie-swatch'
                      aria-hidden='true'
                      style={{ backgroundColor: item.color }}
                    />
                    <span className='dash-pie-name'>{name}</span>
                  </span>
                  <span
                    className='dash-pie-cell dash-pie-requests tabular-nums'
                    title={requests}
                  >
                    <span aria-hidden='true'>
                      {formatUsageCount(item.count)}
                    </span>
                    <span className='sr-only'>{requests}</span>
                  </span>
                  <span
                    className='dash-pie-cell dash-pie-tokens tabular-nums'
                    title={`${formatNumber(item.token, locale)} ${t('Tokens')}`}
                  >
                    {formatUsageCount(item.token)}
                  </span>
                  <span className='dash-pie-stat tabular-nums' title={cost}>
                    <strong>{cost}</strong>
                  </span>
                  {item.hasText && (
                    <span
                      className='dash-pie-cell dash-pie-official tabular-nums'
                      title={
                        item.officialQuota != null
                          ? formatOfficialTooltip(item.officialQuota)
                          : t(
                              'Official pricing or usage details are incomplete.'
                            )
                      }
                    >
                      {officialText ?? '—'}
                    </span>
                  )}
                </>
              )
              const interaction = {
                title: name,
                className: 'dash-pie-item',
                onPointerEnter: () => setFocus(item.name),
                onPointerLeave: () => setFocus(null),
                onFocus: () => setFocus(item.name),
                onBlur: () => setFocus(null),
              }
              return metadata.has(item.name) ? (
                <Link
                  key={item.name}
                  to='/pricing/$modelId'
                  params={{ modelId: item.name }}
                  {...interaction}
                >
                  {contents}
                </Link>
              ) : (
                <div key={item.name} {...interaction}>
                  {contents}
                </div>
              )
            })}
          </div>
        </div>
      )}
    </section>
  )
}

export function VendorBreakdownPanel(props: {
  rows: QuotaDataItem[]
  catalog: PricingCatalog
  isPending?: boolean
}) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const metadata = useMemo(
    () =>
      new Map(props.catalog.models.map((model) => [model.model_name, model])),
    [props.catalog.models]
  )
  const summaries = useMemo(
    () => summarizeOverviewModels(props.rows),
    [props.rows]
  )
  const totalQuota = useMemo(
    () => summaries.reduce((sum, item) => sum + item.quota, 0),
    [summaries]
  )
  const vendors = useMemo(() => {
    const totals = new Map<number, Spending & { id: number; icon?: string }>()
    for (const model of summaries) {
      const entry = metadata.get(model.name)
      const id = entry?.vendor_name ? (entry.vendor_id ?? 0) : 0
      const vendor = totals.get(id) ?? {
        id,
        name: entry?.vendor_name ?? '',
        icon: entry?.vendor_icon,
        quota: 0,
        count: 0,
        tokens: 0,
      }
      vendor.quota += model.quota
      vendor.count += model.count
      vendor.tokens += model.token
      totals.set(id, vendor)
    }
    return [...totals.values()].sort(
      (left, right) =>
        right.quota - left.quota || left.name.localeCompare(right.name)
    )
  }, [metadata, summaries])
  const percent = (share: number) =>
    `${formatNumber(Math.round(share * 100), locale)}%`
  const knownVendorCount = vendors.filter((vendor) => vendor.id !== 0).length
  const loading = props.isPending || props.catalog.isLoading
  const vendorReady = !loading && !props.catalog.error
  const empty = (
    <p className='overview-report-state'>{t('No data available')}</p>
  )

  return (
    <section
      className='dash-panel overview-report-vendor-share'
      aria-label={t('Vendor spending breakdown')}
    >
      <div className='dash-panel-head'>
        <div className='overview-monthly-heading'>
          <h2 className='dash-panel-title'>{t('Vendor spending breakdown')}</h2>
          <span className='console-head-meta'>{t('Last 30 days')}</span>
        </div>
        {vendorReady && (
          <span className='console-head-meta tabular-nums'>
            {t('{{count}} vendors', { count: knownVendorCount })}
          </span>
        )}
      </div>
      {loading && <LoadingState size='sm' className='overview-report-state' />}
      {!loading && props.catalog.error && (
        <div role='alert'>
          <ErrorState
            title={t('Failed to load model metadata')}
            className='overview-report-state'
            onRetry={() => void props.catalog.refetch()}
          />
        </div>
      )}
      {vendorReady && !vendors.length && empty}
      {vendorReady && vendors.length > 0 && (
        <ul className='dash-vendor-list'>
          {vendors.map((vendor, index) => {
            const share = totalQuota > 0 ? vendor.quota / totalQuota : 0
            const name = vendor.name || t('Unassigned vendor')
            return (
              <li key={vendor.id} className='dash-vendor-row'>
                <div className='dash-vendor-top'>
                  <span className='dash-vendor-id'>
                    <span className='dash-vendor-logo' aria-hidden='true'>
                      {vendor.icon
                        ? getLobeIcon(vendor.icon, 15)
                        : name.slice(0, 1)}
                    </span>
                    <span className='dash-vendor-name' title={name}>
                      {name}
                    </span>
                  </span>
                  <span className='dash-vendor-nums tabular-nums'>
                    <strong>{formatQuota(vendor.quota)}</strong> ·{' '}
                    {percent(share)}
                  </span>
                </div>
                <div className='dash-share-track' aria-hidden='true'>
                  <div
                    className='dash-share-fill'
                    style={{
                      width: `${Math.max(0, Math.min(100, share * 100))}%`,
                      backgroundColor: getChartSeriesColor(index),
                    }}
                  />
                </div>
                <div className='dash-vendor-sub tabular-nums'>
                  <span>
                    {t('{{value}} requests', {
                      value: formatNumber(vendor.count, locale),
                    })}
                  </span>
                  <span>
                    {formatCompactNumber(vendor.tokens, locale)} {t('Tokens')}
                  </span>
                </div>
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}
