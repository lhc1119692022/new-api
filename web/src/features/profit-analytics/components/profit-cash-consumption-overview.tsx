import { AlertTriangle, ArrowUpRight, Layers, Wallet } from 'lucide-react'
import { useMemo, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import { Separator } from '@/components/ui/separator'
import { toIntlLocale } from '@/i18n/languages'
import { formatNumber } from '@/lib/format'
import { cn } from '@/lib/utils'

import {
  deltaBadgeClass,
  formatDateTime,
  formatDeltaPercent,
  formatMoney,
  formatOneDecimal,
  marginToneClass,
} from '../lib/format'
import type {
  ProfitChannelBreakdown,
  ProfitChannelFinanceSummary,
  ProfitCurrencyMeta,
  ProfitLiabilitySnapshot,
  ProfitSummary,
} from '../types'

interface ProfitCashConsumptionOverviewProps {
  summary: ProfitSummary
  liability: ProfitLiabilitySnapshot | undefined
  channelFinance: ProfitChannelFinanceSummary | undefined
  channels: ProfitChannelBreakdown[]
  currency: ProfitCurrencyMeta
  onInspectChannel: (channelName: string) => void
  onInspectUsers: () => void
}

export function ProfitCashConsumptionOverview(
  props: ProfitCashConsumptionOverviewProps
) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const symbol = props.currency.symbol || '$'
  const summary = props.summary
  const liability = props.liability
  const channelFinance = props.channelFinance

  const cashVsBilledDiff =
    summary.cash_vs_billed_diff ??
    summary.net_cash_inflow - summary.billed_local
  const cashCoverageRatio =
    summary.billed_local > 0
      ? (summary.net_cash_inflow / summary.billed_local) * 100
      : 0
  const fixedCostTotal =
    summary.channel_fixed_cost + summary.platform_fixed_cost
  const totalLiabilityLocal =
    (liability?.user_remaining_local ?? 0) +
    (liability?.subscription_remaining_local ?? 0)

  const upstreamDeltaText = formatDeltaPercent(
    channelFinance?.upstream_drain_change_pct ??
      summary.upstream_cost_change_pct,
    locale
  )

  const spotlightChannels = useMemo(() => {
    return [...props.channels]
      .filter(
        (item) =>
          item.variable_cost > 0 ||
          item.billed_local > 0 ||
          Math.abs(item.variable_cost_delta ?? 0) > 0
      )
      .sort((left, right) => {
        if (right.variable_cost !== left.variable_cost) {
          return right.variable_cost - left.variable_cost
        }
        return (
          Math.abs(right.variable_cost_delta ?? 0) -
          Math.abs(left.variable_cost_delta ?? 0)
        )
      })
      .slice(0, 3)
  }, [props.channels])

  const hasLowBalance = (channelFinance?.low_balance_channels ?? 0) > 0

  let upstreamStatusBadge: ReactNode = null
  if (hasLowBalance) {
    upstreamStatusBadge = (
      <Badge
        variant='outline'
        className='border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-400'
      >
        <AlertTriangle className='mr-1 size-3' aria-hidden='true' />
        {t('{{count}} low-balance channel(s)', {
          count: channelFinance?.low_balance_channels ?? 0,
        })}
      </Badge>
    )
  } else if (upstreamDeltaText) {
    upstreamStatusBadge = (
      <span
        className={cn(
          'inline-flex items-center rounded-md px-2 py-0.5 text-xs font-semibold tabular-nums',
          deltaBadgeClass(
            channelFinance?.upstream_drain_change_pct ??
              summary.upstream_cost_change_pct,
            true
          )
        )}
      >
        {t('Upstream {{delta}}', { delta: upstreamDeltaText })}
      </span>
    )
  }

  return (
    <div
      className={cn(
        'grid gap-4',
        !summary.pending_requests && 'lg:grid-cols-2'
      )}
    >
      <Card>
        <CardHeader className='flex flex-row flex-wrap items-start justify-between gap-2 pb-3'>
          <div className='space-y-1'>
            <CardTitle className='flex items-center gap-2 text-base'>
              <Wallet
                className='text-muted-foreground size-4'
                aria-hidden='true'
              />
              {t('Cash flow & prepaid ledger')}
            </CardTitle>
            <CardDescription>
              {t('External cash inflow, fees, and unspent user balances')}
            </CardDescription>
          </div>
          <Badge variant='outline' className='font-medium tabular-nums'>
            {t('Net receipts minus spending')}{' '}
            {formatMoney(cashVsBilledDiff, symbol, locale, true)}
          </Badge>
        </CardHeader>
        <CardContent className='space-y-4'>
          <div className='space-y-2 text-sm'>
            <div className='flex items-center justify-between gap-2'>
              <span>{t('Cash revenue')}</span>
              <span className='font-medium tabular-nums'>
                {formatMoney(summary.cash_revenue, symbol, locale)}
              </span>
            </div>
            <div className='flex items-center justify-between gap-2'>
              <span className='text-muted-foreground'>
                {t('Wallet top-up')} ({summary.wallet_topup_orders})
              </span>
              <span className='font-medium tabular-nums'>
                {formatMoney(summary.wallet_topup_money, symbol, locale)}
              </span>
            </div>
            <div className='flex items-center justify-between gap-2'>
              <span className='text-muted-foreground'>
                {t('Subscription direct')} ({summary.subscription_direct_orders}
                )
              </span>
              <span className='font-medium tabular-nums'>
                {formatMoney(summary.subscription_direct_money, symbol, locale)}
              </span>
            </div>
            <div className='flex items-center justify-between gap-2'>
              <span className='text-muted-foreground'>{t('Payment fees')}</span>
              <span className='text-muted-foreground tabular-nums'>
                {formatMoney(summary.payment_fee_cost, symbol, locale)}
              </span>
            </div>
            <div className='bg-muted/40 flex items-center justify-between gap-2 rounded-md px-3 py-2'>
              <div>
                <div className='font-medium'>{t('Net cash inflow')}</div>
                {summary.billed_local > 0 && (
                  <div className='text-muted-foreground text-xs'>
                    {t('Covers {{pct}}% of billed consumption', {
                      pct: formatOneDecimal(cashCoverageRatio, locale),
                    })}
                  </div>
                )}
              </div>
              <span className='text-base font-semibold tabular-nums'>
                {formatMoney(summary.net_cash_inflow, symbol, locale)}
              </span>
            </div>
            {summary.subscription_balance_money > 0 && (
              <div className='text-muted-foreground flex items-center justify-between gap-2 px-1 text-xs'>
                <span>
                  {t('Balance sub conversion')} (
                  {summary.subscription_balance_orders} ·{' '}
                  {t('internal transfer, not new cash')})
                </span>
                <span className='tabular-nums'>
                  {formatMoney(
                    summary.subscription_balance_money,
                    symbol,
                    locale
                  )}
                </span>
              </div>
            )}
          </div>

          <Separator />

          <div className='space-y-2.5'>
            <div className='flex items-center justify-between gap-2'>
              <span className='text-muted-foreground text-xs font-medium'>
                {t('Deferred liability & giveaways')}
              </span>
              <span className='text-xs font-medium tabular-nums'>
                {t('Unspent total')}:{' '}
                {formatMoney(totalLiabilityLocal, symbol, locale)}
              </span>
            </div>
            <div className='grid grid-cols-2 gap-x-4 gap-y-2.5 text-sm'>
              <div>
                <div className='text-muted-foreground text-xs'>
                  {t('User wallet unspent')}
                </div>
                <div className='font-semibold tabular-nums'>
                  {formatMoney(
                    liability?.user_remaining_local ?? 0,
                    symbol,
                    locale
                  )}
                </div>
                <div className='text-muted-foreground text-[11px] tabular-nums'>
                  {formatMoney(liability?.user_remaining_usd ?? 0, '$', locale)}{' '}
                  USD
                </div>
              </div>
              <div>
                <div className='text-muted-foreground text-xs'>
                  {t('Active subscription unspent')}
                </div>
                <div className='font-semibold tabular-nums'>
                  {formatMoney(
                    liability?.subscription_remaining_local ?? 0,
                    symbol,
                    locale
                  )}
                </div>
                <div className='text-muted-foreground text-[11px] tabular-nums'>
                  {formatMoney(
                    liability?.subscription_remaining_usd ?? 0,
                    '$',
                    locale
                  )}{' '}
                  USD
                </div>
              </div>
              <div>
                <div className='text-muted-foreground text-xs'>
                  {t('Redemption codes used')}
                </div>
                <div className='font-medium tabular-nums'>
                  {formatMoney(liability?.redeemed_local ?? 0, symbol, locale)}
                </div>
                <div className='text-muted-foreground text-[11px]'>
                  {t('{{count}} codes in range', {
                    count: liability?.redeemed_count ?? 0,
                  })}
                </div>
              </div>
              <div>
                <div className='text-muted-foreground text-xs'>
                  {t('Check-in rewards issued')}
                </div>
                <div className='font-medium tabular-nums'>
                  {formatMoney(liability?.checkin_local ?? 0, symbol, locale)}
                </div>
                <div className='text-muted-foreground text-[11px]'>
                  {t('{{count}} check-ins in range', {
                    count: liability?.checkin_count ?? 0,
                  })}
                </div>
              </div>
            </div>
          </div>

          <div className='flex flex-wrap items-center justify-between gap-2 pt-1'>
            <span className='text-muted-foreground text-xs'>
              {t(
                'Display currency rate: 1 USD = {{rate}} ({{symbol}}) · Top-up price: {{price}}',
                {
                  rate: formatNumber(
                    props.currency.usd_to_currency_rate,
                    locale
                  ),
                  symbol,
                  price: formatNumber(props.currency.topup_price, locale),
                }
              )}
            </span>
            <Button
              type='button'
              variant='ghost'
              size='sm'
              className='h-7 gap-1 px-2 text-xs'
              onClick={props.onInspectUsers}
            >
              {t('Inspect by user')}
              <ArrowUpRight className='size-3.5' aria-hidden='true' />
            </Button>
          </div>
        </CardContent>
      </Card>

      {!summary.pending_requests && (
        <Card>
          <CardHeader className='flex flex-row flex-wrap items-start justify-between gap-2 pb-3'>
            <div className='space-y-1'>
              <CardTitle className='flex items-center gap-2 text-base'>
                <Layers
                  className='text-muted-foreground size-4'
                  aria-hidden='true'
                />
                {t('Consumption & upstream channel flow')}
              </CardTitle>
              <CardDescription>
                {t(
                  'API usage margin alongside upstream channel balance and spend shifts'
                )}
              </CardDescription>
            </div>
            {upstreamStatusBadge}
          </CardHeader>
          <CardContent className='space-y-4'>
            <div className='space-y-2 text-sm'>
              <div className='flex items-center justify-between gap-2'>
                <span className='text-muted-foreground'>
                  {t('User spending')}
                </span>
                <span className='font-medium tabular-nums'>
                  {formatMoney(summary.billed_local, symbol, locale)}
                </span>
              </div>
              <div className='flex items-center justify-between gap-2'>
                <span className='text-muted-foreground'>
                  {t('Estimated upstream cost')}
                </span>
                <span className='text-muted-foreground tabular-nums'>
                  {formatMoney(summary.upstream_variable_cost, symbol, locale)}
                </span>
              </div>
              <div className='flex items-center justify-between gap-2'>
                <span className='text-muted-foreground'>
                  {t('Fixed amortized')}
                </span>
                <span className='text-muted-foreground tabular-nums'>
                  {formatMoney(fixedCostTotal, symbol, locale)}
                </span>
              </div>
              <div className='bg-muted/40 flex items-center justify-between gap-2 rounded-md px-3 py-2'>
                <div>
                  <div className='font-medium'>{t('Billed net profit')}</div>
                  <div className='text-muted-foreground text-xs tabular-nums'>
                    {t('Gross')}{' '}
                    {formatMoney(
                      summary.billed_gross_profit,
                      symbol,
                      locale,
                      true
                    )}{' '}
                    ({formatOneDecimal(summary.billed_gross_margin, locale)}%)
                  </div>
                </div>
                <span
                  className={cn(
                    'text-base font-semibold tabular-nums',
                    marginToneClass(summary.billed_net_profit)
                  )}
                >
                  {formatMoney(summary.billed_net_profit, symbol, locale, true)}
                </span>
              </div>
            </div>

            <Separator />

            <div className='space-y-3'>
              <div className='grid grid-cols-3 gap-3 text-sm'>
                <div>
                  <div className='text-muted-foreground text-xs'>
                    {t('Channel balance pool')}
                  </div>
                  <div className='mt-0.5 font-semibold tabular-nums'>
                    {channelFinance
                      ? formatMoney(
                          channelFinance.total_balance_usd,
                          '$',
                          locale
                        )
                      : '-'}
                  </div>
                  <div className='text-muted-foreground text-[11px] tabular-nums'>
                    {channelFinance &&
                    channelFinance.balance_tracked_channels > 0
                      ? t('{{tracked}}/{{total}} synced', {
                          tracked: channelFinance.balance_tracked_channels,
                          total: channelFinance.total_channels,
                        })
                      : t('No balance synced')}
                  </div>
                </div>

                <div>
                  <div className='text-muted-foreground text-xs'>
                    {t('Estimated upstream cost')}
                  </div>
                  <div className='mt-0.5 font-semibold tabular-nums'>
                    {formatMoney(
                      channelFinance?.period_upstream_drain ??
                        summary.upstream_variable_cost,
                      symbol,
                      locale
                    )}
                  </div>
                  <div className='text-muted-foreground text-[11px] tabular-nums'>
                    {channelFinance && channelFinance.prev_upstream_drain > 0
                      ? t('Prev {{amount}}', {
                          amount: formatMoney(
                            channelFinance.prev_upstream_drain,
                            symbol,
                            locale
                          ),
                        })
                      : `${formatMoney(channelFinance?.period_upstream_drain_usd ?? 0, '$', locale)} USD`}
                  </div>
                </div>

                <div>
                  <div className='text-muted-foreground text-xs'>
                    {t('Active channels')}
                  </div>
                  <div className='mt-0.5 font-semibold tabular-nums'>
                    {channelFinance
                      ? `${formatNumber(channelFinance.active_channels, locale)} / ${formatNumber(channelFinance.total_channels, locale)}`
                      : formatNumber(props.channels.length, locale)}
                  </div>
                  <div className='text-muted-foreground text-[11px] tabular-nums'>
                    {channelFinance?.last_balance_updated_at
                      ? t('Synced {{time}}', {
                          time: formatDateTime(
                            channelFinance.last_balance_updated_at,
                            locale
                          ),
                        })
                      : t('Not synced yet')}
                  </div>
                </div>
              </div>

              {spotlightChannels.length > 0 && (
                <div className='space-y-1.5'>
                  <div className='text-muted-foreground text-xs font-medium'>
                    {t('Top upstream channel spend & balance')}
                  </div>
                  <div className='divide-y rounded-md border'>
                    {spotlightChannels.map((item) => {
                      const chDelta = formatDeltaPercent(
                        item.variable_cost_change_pct,
                        locale
                      )
                      const hasBalance =
                        (item.balance_updated_time ?? 0) > 0 || item.balance > 0
                      const lowRunway =
                        item.estimated_runway_days != null &&
                        item.estimated_runway_days <= 7
                      return (
                        <Button
                          key={item.channel_id}
                          variant='ghost'
                          type='button'
                          onClick={() =>
                            props.onInspectChannel(item.channel_name)
                          }
                          className='hover:bg-muted/50 flex h-auto w-full items-center justify-between gap-3 px-3 py-2 text-left text-xs transition-colors'
                        >
                          <div className='min-w-0'>
                            <div className='flex items-center gap-1.5 font-medium'>
                              <span className='truncate'>
                                {item.channel_name}
                              </span>
                              {lowRunway && (
                                <Badge
                                  variant='outline'
                                  className='border-amber-500/40 px-1 py-0 text-[10px] font-normal text-amber-700 dark:text-amber-400'
                                >
                                  ~
                                  {formatOneDecimal(
                                    item.estimated_runway_days ?? 0,
                                    locale
                                  )}
                                  d
                                </Badge>
                              )}
                            </div>
                            <div className='text-muted-foreground mt-0.5 tabular-nums'>
                              {hasBalance
                                ? t('Bal {{usd}}', {
                                    usd: formatMoney(item.balance, '$', locale),
                                  })
                                : t('Bal untracked')}
                              {' · '}
                              {t('{{count}} users', {
                                count: item.active_users ?? 0,
                              })}
                            </div>
                          </div>
                          <div className='shrink-0 text-right tabular-nums'>
                            <div className='font-semibold'>
                              {formatMoney(item.variable_cost, symbol, locale)}
                            </div>
                            <div className='mt-0.5 flex items-center justify-end gap-1.5'>
                              {chDelta ? (
                                <span
                                  className={cn(
                                    'rounded px-1 py-0.5 text-[10px] font-medium',
                                    deltaBadgeClass(
                                      item.variable_cost_change_pct,
                                      true
                                    )
                                  )}
                                >
                                  {chDelta}
                                </span>
                              ) : (
                                <span className='text-muted-foreground text-[11px]'>
                                  {formatOneDecimal(
                                    item.cost_share_pct ?? 0,
                                    locale
                                  )}
                                  %
                                </span>
                              )}
                            </div>
                          </div>
                        </Button>
                      )
                    })}
                  </div>
                </div>
              )}
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  )
}
