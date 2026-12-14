import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'

import { StaticDataTable } from '@/components/data-table'
import { GroupBadge } from '@/components/group-badge'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import {
  TableHeader,
  TableRow,
  TableHead,
  TableBody,
  TableCell,
} from '@/components/ui/table'
import { toIntlLocale } from '@/i18n/languages'
import { formatNumber } from '@/lib/format'

import { formatEditableDecimal } from '../lib/cost-calc'
import {
  formatDateTime,
  formatMoney,
  formatMargin,
  formatPercent,
  marginToneClass,
} from '../lib/format'
import type {
  ProfitChannelBreakdown,
  ProfitRecentOrderItem,
  ProfitUserBreakdown,
  ProfitUserModelItem,
  ProfitUserChannelItem,
} from '../types'
import { ProfitHeroCards } from './profit-hero-cards'

interface ProfitUserDetailSheetProps {
  period: string
  topupPrice?: number
  channels: ProfitChannelBreakdown[]
  onEditCost?: (channelId: number) => void
  user: ProfitUserBreakdown | null
  onOpenChange: (open: boolean) => void
  symbol: string
  orders: ProfitRecentOrderItem[]
}

type Attribution = ProfitUserChannelItem | ProfitUserModelItem

function ProfitAttributionTable(props: {
  title: string
  items: Attribution[]
  symbol: string
  channels?: ProfitChannelBreakdown[]
  onEditCost?: (channelId: number) => void
}) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const channels = useMemo(
    () => new Map(props.channels?.map((ch) => [ch.channel_id, ch])),
    [props.channels]
  )
  const money = (amount: number, signed = false) =>
    formatMoney(amount, props.symbol, locale, signed)
  const sourceLabel = (item: ProfitUserChannelItem) => {
    if (item.pending_requests) return t('Supply purchase price')
    const channel = item.cost_source ? item : channels.get(item.channel_id)
    if (channel?.pricing_mode === 'exchange_rate') {
      return `${t('Exchange rate')} · ${channel.upstream_value} / ${channel.platform_value}`
    }
    if (channel?.pricing_mode === 'free') return t('No upstream cost')
    if (
      channel?.pricing_mode === 'per_request' ||
      channel?.pricing_mode === 'per_output'
    ) {
      const unit =
        channel.pricing_mode === 'per_request'
          ? t('Per request')
          : t('Per output')
      return `${unit} · ${formatNumber(item.cost_units ?? item.requests, locale)} × ${props.symbol}${formatEditableDecimal(channel.upstream_value)}`
    }
    const ratio = item.cost_ratio ?? item.estimated_cost / item.billed_local
    if (!Number.isFinite(ratio) || !item.billed_local) return '—'
    const pct = `${formatPercent(ratio * 100, locale)}%`
    if (
      channel?.cost_source === 'override' ||
      (channel && 'custom_cost_ratio' in channel && channel.custom_cost_ratio)
    ) {
      return `${pct} · ${t('Custom')}`
    }
    if (channel?.cost_source === 'channel') {
      return `${pct} · ${t('Channel ratio')}`
    }
    if (channel?.cost_source === 'default') return `${pct} · ${t('Default')}`
    return pct
  }
  return (
    <section className='space-y-2'>
      <h3 className='text-sm font-medium'>{props.title}</h3>
      <StaticDataTable
        tableProps={{ 'aria-label': props.title }}
        tableClassName='[&_td]:text-xs [&_th]:text-xs'
      >
        <TableHeader>
          <TableRow>
            <TableHead>{props.channels ? t('Channel') : t('Model')}</TableHead>
            <TableHead className='text-right'>{t('User spending')}</TableHead>
            <TableHead className='text-right'>
              {t('Estimated upstream cost')}
            </TableHead>
            <TableHead className='text-right'>{t('Gross profit')}</TableHead>
            <TableHead className='text-right'>{t('Gross margin')}</TableHead>
            {props.channels && (
              <TableHead className='text-right'>{t('Cost rule')}</TableHead>
            )}
          </TableRow>
        </TableHeader>
        <TableBody>
          {props.items.map((item) => {
            const channel = 'channel_id' in item ? item : undefined
            const name =
              'model_name' in item ? item.model_name : item.channel_name
            const profit =
              item.gross_profit ?? item.billed_local - item.estimated_cost
            const margin =
              item.margin_rate ??
              (item.billed_local > 0 ? (profit / item.billed_local) * 100 : 0)
            return (
              <TableRow
                key={
                  channel
                    ? JSON.stringify([
                        channel.channel_id,
                        channel.route_model,
                        channel.use_group,
                      ])
                    : name
                }
              >
                <TableCell>
                  <div className='max-w-56 min-w-32 wrap-anywhere whitespace-normal'>
                    {name}
                    {channel?.route_model && (
                      <div className='text-muted-foreground text-xs'>
                        {channel.route_model} · {channel.use_group}
                      </div>
                    )}
                  </div>
                  <div
                    data-table-text='secondary'
                    className='text-muted-foreground'
                  >
                    {formatNumber(item.requests, locale)} {t('Requests')}
                  </div>
                </TableCell>
                <TableCell className='text-right'>
                  {money(item.billed_local)}
                </TableCell>
                <TableCell className='text-right'>
                  {item.pending_requests
                    ? t('Price pending')
                    : money(item.estimated_cost)}
                </TableCell>
                <TableCell className='text-right'>
                  <span className={marginToneClass(profit)}>
                    {item.pending_requests ? '—' : money(profit, true)}
                  </span>
                </TableCell>
                <TableCell className='text-right'>
                  <span className={marginToneClass(profit)}>
                    {item.pending_requests
                      ? '—'
                      : formatMargin(item.billed_local, margin, locale)}
                  </span>
                </TableCell>
                {channel && (
                  <TableCell className='text-right'>
                    {props.onEditCost && channel.channel_id > 0 ? (
                      <Button
                        type='button'
                        className='h-auto p-0'
                        variant='link'
                        title={t('Edit cost')}
                        onClick={() => props.onEditCost?.(channel.channel_id)}
                      >
                        {sourceLabel(channel)}
                      </Button>
                    ) : (
                      sourceLabel(channel)
                    )}
                    {!!channel.fallback_units && (
                      <div
                        data-table-text='secondary'
                        className='text-amber-700 dark:text-amber-400'
                      >
                        {t('{{count}} requests estimated at one output each', {
                          count: channel.fallback_units,
                        })}
                      </div>
                    )}
                  </TableCell>
                )}
              </TableRow>
            )
          })}
        </TableBody>
      </StaticDataTable>
    </section>
  )
}

export function ProfitUserDetailSheet(props: ProfitUserDetailSheetProps) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const user = props.user

  const userOrders = useMemo(() => {
    if (!user) return []
    return props.orders.filter((item) => item.user_id === user.user_id)
  }, [props.orders, user])

  const orderTypeLabel = (
    orderType: 'topup' | 'subscription' | 'subscription_balance'
  ): string => {
    if (orderType === 'subscription') return t('Subscription direct pay')
    if (orderType === 'subscription_balance') return t('Subscription balance')
    return t('Wallet top-up')
  }

  return (
    <Sheet open={user !== null} onOpenChange={props.onOpenChange}>
      <SheetContent className='w-full overflow-y-auto sm:max-w-4xl'>
        {user && (
          <>
            <SheetHeader className='pb-2'>
              <div className='flex flex-wrap items-center gap-2 pr-9 wrap-anywhere'>
                <SheetTitle>
                  {user.display_name || user.username || `#${user.user_id}`}
                </SheetTitle>
                {user.group && <GroupBadge group={user.group} size='sm' />}
                {user.user_deleted && (
                  <Badge
                    variant='outline'
                    className='border-amber-500/40 text-amber-700 dark:text-amber-400'
                  >
                    {t('Deleted user')}
                  </Badge>
                )}
              </div>
              <SheetDescription>
                @{user.username || `user_${user.user_id}`} · #{user.user_id} ·{' '}
                {props.period}
              </SheetDescription>
            </SheetHeader>

            <div className='space-y-5 px-4 pb-6'>
              <ProfitHeroCards
                user={user}
                symbol={props.symbol}
                topupPrice={props.topupPrice}
              />
              {user.top_models?.length ? (
                <ProfitAttributionTable
                  title={t('By model')}
                  items={user.top_models}
                  symbol={props.symbol}
                />
              ) : null}
              {user.top_channels?.length ? (
                <div className='space-y-2'>
                  <ProfitAttributionTable
                    title={t('Upstream channel attribution')}
                    items={user.top_channels}
                    symbol={props.symbol}
                    channels={props.channels}
                    onEditCost={props.onEditCost}
                  />
                  <p className='text-muted-foreground text-xs leading-relaxed'>
                    {t(
                      'Each row uses the actual selling group and model. Missing purchase prices stay pending.'
                    )}
                  </p>
                  {user.top_channels.some(
                    (item) =>
                      !item.pending_requests &&
                      item.billed_local > 0 &&
                      (item.cost_ratio ??
                        item.estimated_cost / item.billed_local) >= 1
                  ) && (
                    <p className='text-xs leading-relaxed text-amber-700 dark:text-amber-400'>
                      {t(
                        'At 100% cost the estimated profit is zero. Above 100% the channel shows a loss. Check the purchase price.'
                      )}
                    </p>
                  )}
                </div>
              ) : null}
              <div className='space-y-2 border-t pt-4'>
                <h3 className='text-sm font-medium'>
                  {t('Cash flow & prepaid ledger')}
                </h3>
                <dl className='grid grid-cols-2 gap-3 text-xs tabular-nums sm:grid-cols-4'>
                  {(
                    [
                      [t('Wallet top-up'), user.wallet_topup_money],
                      [
                        t('Subscription direct'),
                        user.subscription_direct_money,
                      ],
                      [t('Payment fees'), user.payment_fee],
                      [t('Net cash inflow'), user.net_cash_paid],
                      [t('Wallet'), user.remaining_wallet_local],
                      [t('Subscription balance'), user.remaining_sub_local],
                      [t('Remaining balance'), user.total_remaining_local],
                      [
                        t('Balance sub conversion'),
                        user.subscription_balance_money,
                      ],
                      [t('Redemption codes used'), user.redeemed_local],
                      [t('Check-in rewards issued'), user.checkin_local],
                    ] as const
                  ).map(([label, amount]) => (
                    <div key={label}>
                      <dt className='text-muted-foreground'>{label}</dt>
                      <dd className='mt-1 font-medium'>
                        {formatMoney(amount, props.symbol, locale)}
                      </dd>
                    </div>
                  ))}
                </dl>
              </div>
              {userOrders.length > 0 && (
                <div className='space-y-2'>
                  <div className='text-muted-foreground text-xs font-medium'>
                    {t('Paid orders in period')} ({userOrders.length})
                  </div>
                  <div className='divide-y rounded-lg border'>
                    {userOrders.map((order) => (
                      <div
                        key={`${order.order_type}-${order.trade_no}`}
                        className='flex items-center justify-between gap-2 px-3 py-2 text-xs'
                      >
                        <div className='min-w-0'>
                          <div className='truncate font-mono font-medium'>
                            {order.trade_no}
                          </div>
                          <div className='text-muted-foreground'>
                            {orderTypeLabel(order.order_type)} ·{' '}
                            {order.payment_method.toUpperCase()}
                          </div>
                        </div>
                        <div className='shrink-0 text-right tabular-nums'>
                          <div className='font-medium'>
                            {formatMoney(order.money, props.symbol, locale)}
                          </div>
                          <div className='text-muted-foreground'>
                            {formatDateTime(order.completed_at, locale)}
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </>
        )}
      </SheetContent>
    </Sheet>
  )
}
