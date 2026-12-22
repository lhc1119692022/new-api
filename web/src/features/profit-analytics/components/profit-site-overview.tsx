import { Link } from '@tanstack/react-router'
import {
  ArrowUpRight,
  Coins,
  CreditCard,
  TrendingUp,
  Wallet,
} from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Progress } from '@/components/ui/progress'
import { StatCard } from '@/features/dashboard/components/ui/stat-card'
import { toIntlLocale } from '@/i18n/languages'
import { formatCompactNumber, formatNumber } from '@/lib/format'
import { cn } from '@/lib/utils'

import {
  formatDeltaPercent,
  formatMargin,
  formatMoney,
  formatPercent,
  marginToneClass,
} from '../lib/format'
import type { ProfitAnalyticsReport } from '../types'

interface ProfitSiteOverviewProps {
  report: ProfitAnalyticsReport
  isRoot: boolean
  onReviewChannels: () => void
  onEditChannelCost?: (target: {
    id: number
    name?: string
    pendingModels?: string[]
  }) => void
}

export function ProfitSiteOverview(props: ProfitSiteOverviewProps) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const summary = props.report.summary
  const currency = props.report.currency
  const money = (amount: number, signed = false) =>
    formatMoney(amount, currency.symbol, locale, signed)
  const pending = Boolean(summary.pending_requests)
  const priced = Math.max(
    0,
    summary.billed_local - (summary.pending_billed ?? 0)
  )
  const hasPricedUsage =
    !pending || summary.total_requests > (summary.pending_requests ?? 0)
  const fixed =
    (summary.channel_fixed_cost ?? 0) + (summary.platform_fixed_cost ?? 0)
  const gross = summary.billed_gross_profit
  const net = pending
    ? t('Price pending')
    : money(summary.billed_net_profit, true)
  const grossMargin = formatMargin(priced, summary.billed_gross_margin, locale)
  const usageDelta = formatDeltaPercent(summary.billed_local_change_pct, locale)
  const cashDelta = formatDeltaPercent(summary.cash_revenue_change_pct, locale)
  const coverage =
    summary.billed_local > 0 ? (priced / summary.billed_local) * 100 : 0

  return (
    <section aria-label={t('Site total')} className='grid gap-3'>
      <div className='text-muted-foreground flex flex-wrap items-center gap-x-3 gap-y-1 text-xs'>
        <h2 className='text-foreground text-sm font-medium'>
          {t('Site total')}
        </h2>
        {!!summary.usage_interval_minutes && (
          <span>
            {t('Usage updates every {{minutes}} min', {
              minutes: summary.usage_interval_minutes,
            })}
          </span>
        )}
        {currency.symbol === '$' && currency.topup_price > 0 && (
          <span>
            {t('Platform credit · $1 costs {{price}} to top up', {
              price: formatMoney(currency.topup_price, '¥', locale),
            })}
          </span>
        )}
      </div>
      <div className='flat-grid grid grid-cols-2 xl:grid-cols-4'>
        <StatCard
          surface='paper'
          title={t('Site consumption')}
          value={money(summary.billed_local)}
          description={t('{{count}} active users', {
            count: summary.active_users ?? 0,
          })}
          icon={Coins}
          iconTone='chart-2'
          valueAddon={
            usageDelta && (
              <span className='text-muted-foreground text-xs'>
                {t('{{delta}} vs previous period', { delta: usageDelta })}
              </span>
            )
          }
          details={[
            {
              label: t('Requests'),
              value: formatNumber(summary.total_requests ?? 0, locale),
            },
            {
              label: t('Tokens'),
              value: formatCompactNumber(summary.total_tokens ?? 0, locale),
            },
          ]}
        />
        <StatCard
          surface='paper'
          title={
            pending
              ? t('Upstream cost on priced usage')
              : t('Estimated upstream cost')
          }
          value={hasPricedUsage ? money(summary.upstream_variable_cost) : '—'}
          description={t('{{count}} active channels', {
            count:
              props.report.channel_finance?.active_channels ??
              (props.report.channels ?? []).filter(
                (channel) => channel.requests > 0
              ).length,
          })}
          icon={CreditCard}
          iconTone='chart-3'
          details={[
            {
              label: t('Pricing coverage'),
              value:
                summary.billed_local > 0
                  ? `${formatPercent(coverage, locale)}%`
                  : '—',
            },
            {
              label: t('Unpriced spending'),
              value: money(summary.pending_billed ?? 0),
              tone: pending ? 'warning' : 'muted',
            },
          ]}
        />
        <StatCard
          surface='paper'
          title={
            pending
              ? t('Gross profit on priced usage')
              : t('Estimated gross profit')
          }
          value={hasPricedUsage ? money(gross, true) : '—'}
          valueClassName={
            hasPricedUsage ? marginToneClass(gross) : 'text-muted-foreground'
          }
          description={
            hasPricedUsage
              ? t('Gross margin {{margin}}', { margin: grossMargin })
              : t('Price pending')
          }
          icon={TrendingUp}
          iconTone='success'
          details={[
            { label: t('Fixed amortized'), value: money(fixed) },
            {
              label: t('Profit after fixed costs'),
              value: net,
              tone: pending ? 'muted' : 'default',
            },
          ]}
        />
        <StatCard
          surface='paper'
          title={t('Cash receipts')}
          value={money(summary.cash_revenue)}
          description={t('Wallet top-ups and direct subscriptions')}
          icon={Wallet}
          iconTone='chart-1'
          valueAddon={
            cashDelta && (
              <span className='text-muted-foreground text-xs'>
                {t('{{delta}} vs previous period', { delta: cashDelta })}
              </span>
            )
          }
          details={[
            {
              label: t('Payment fees'),
              value: money(summary.payment_fee_cost),
            },
            {
              label: t('Net cash inflow'),
              value: money(summary.net_cash_inflow),
            },
          ]}
        />
      </div>
      <dl className='text-muted-foreground grid grid-cols-2 gap-2 text-xs tabular-nums sm:hidden'>
        {[
          [t('Fixed amortized'), money(fixed)],
          [t('Payment fees'), money(summary.payment_fee_cost)],
          [t('Profit after fixed costs'), net],
          [t('Net cash inflow'), money(summary.net_cash_inflow)],
        ].map(([label, value]) => (
          <div key={label} className='flex flex-wrap justify-between gap-1'>
            <dt>{label}</dt>
            <dd className='text-foreground font-medium'>{value}</dd>
          </div>
        ))}
      </dl>
      {pending && (
        <Card role='region' aria-label={t('Missing purchase prices')} size='sm'>
          <CardHeader className='flex flex-wrap items-center justify-between gap-2'>
            <CardTitle>{t('Missing purchase prices')}</CardTitle>
            <div className='flex flex-wrap gap-2'>
              {props.isRoot && (
                <Button
                  variant='outline'
                  size='sm'
                  render={<Link to='/channels' />}
                >
                  {t('Channel management')}
                  <ArrowUpRight aria-hidden='true' />
                </Button>
              )}
              <Button
                type='button'
                size='sm'
                variant='outline'
                onClick={props.onReviewChannels}
              >
                {t('Review affected channels')}
              </Button>
            </div>
          </CardHeader>
          <CardContent className='grid items-center gap-4 lg:grid-cols-[minmax(16rem,1fr)_2fr]'>
            <div className='grid gap-2'>
              <span className='text-sm'>
                {t(
                  '{{amount}} across {{count}} requests excluded from gross profit',
                  {
                    amount: money(summary.pending_billed ?? 0),
                    count: summary.pending_requests,
                  }
                )}
              </span>
              {summary.billed_local > 0 && (
                <>
                  <Progress
                    value={coverage}
                    aria-label={t('Pricing coverage')}
                  />
                  <span className='text-muted-foreground text-xs'>
                    {t('Priced spending')} {money(priced)}
                    <span className='sm:hidden'>
                      {' '}
                      · {formatPercent(coverage, locale)}%
                    </span>
                  </span>
                </>
              )}
            </div>
            <div className='grid gap-2 sm:grid-cols-[repeat(auto-fit,minmax(10rem,1fr))]'>
              {(props.report.channels ?? [])
                .filter((channel) => channel.pending_requests)
                .sort(
                  (a, b) => (b.pending_billed ?? 0) - (a.pending_billed ?? 0)
                )
                .slice(0, 3)
                .map((channel) => {
                  const editable =
                    props.isRoot &&
                    channel.channel_id > 0 &&
                    !channel.channel_deleted
                  const content = (
                    <>
                      <span className='flex min-w-0 items-center gap-1'>
                        <span className='truncate'>{channel.channel_name}</span>
                        {editable && (
                          <ArrowUpRight
                            className='size-3.5 shrink-0'
                            aria-hidden='true'
                          />
                        )}
                      </span>
                      <span className='text-warning tabular-nums'>
                        {money(channel.pending_billed ?? 0)}
                      </span>
                    </>
                  )
                  const pendingModels = [
                    ...new Set(
                      (channel.pending_routes ?? [])
                        .map((route) => route.model_name)
                        .filter(Boolean)
                    ),
                  ]
                  const className = cn(
                    'bg-muted/50 flex min-w-0 flex-wrap items-center justify-between gap-1 rounded-md px-3 py-2 text-sm font-medium',
                    editable && 'hover:bg-muted'
                  )
                  if (!editable) {
                    return (
                      <div key={channel.channel_id} className={className}>
                        {content}
                      </div>
                    )
                  }
                  if (props.onEditChannelCost) {
                    return (
                      <button
                        key={channel.channel_id}
                        type='button'
                        className={cn(
                          className,
                          'w-full cursor-pointer text-left'
                        )}
                        onClick={() =>
                          props.onEditChannelCost?.({
                            id: channel.channel_id,
                            name: channel.channel_name,
                            pendingModels,
                          })
                        }
                      >
                        {content}
                      </button>
                    )
                  }
                  return (
                    <Link
                      key={channel.channel_id}
                      className={className}
                      to='/channels'
                      search={{ channel_id: channel.channel_id }}
                    >
                      {content}
                    </Link>
                  )
                })}
            </div>
          </CardContent>
        </Card>
      )}
    </section>
  )
}
