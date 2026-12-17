import { Link } from '@tanstack/react-router'
import { useMemo, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { StaticDataTable } from '@/components/data-table'
import { GroupBadge } from '@/components/group-badge'
import { Badge } from '@/components/ui/badge'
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

import {
  formatDateTime,
  formatMoney,
  formatPercent,
  formatUnitPrice,
} from '../lib/format'
import type {
  ProfitChannelBreakdown,
  ProfitRecentOrderItem,
  ProfitUserBreakdown,
  ProfitUserModelItem,
  ProfitUserChannelItem,
} from '../types'
import { ProfitHeroCards } from './profit-hero-cards'
import { ProfitUsageCells } from './profit-usage-cells'

interface ProfitUserDetailSheetProps {
  period: string
  topupPrice?: number
  channels: ProfitChannelBreakdown[]
  canEditCost?: boolean
  user: ProfitUserBreakdown | null
  onOpenChange: (open: boolean) => void
  symbol: string
  orders: ProfitRecentOrderItem[]
  onEditChannelCost?: (target: {
    id: number
    name?: string
    pendingModels?: string[]
  }) => void
}

type Attribution = ProfitUserChannelItem | ProfitUserModelItem

function ProfitAttributionTable(props: {
  title: string
  items: Attribution[]
  symbol: string
  channels?: ProfitChannelBreakdown[]
  canEditCost?: boolean
  onEditChannelCost?: (target: {
    id: number
    name?: string
    pendingModels?: string[]
  }) => void
}) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const channels = useMemo(
    () => new Map(props.channels?.map((ch) => [ch.channel_id, ch])),
    [props.channels]
  )
  const sourceLabel = (item: ProfitUserChannelItem) => {
    const channel = item.cost_source ? item : channels.get(item.channel_id)
    if (channel?.cost_source === 'mixed') return t('Mixed pricing')
    if (
      item.cost_source === 'pending' ||
      (item.pending_requests && item.pending_requests >= item.requests)
    ) {
      return props.canEditCost ? t('Supply purchase price') : t('Price pending')
    }
    if (channel?.cost_source === 'upstream') return t('Upstream price')
    if (channel?.pricing_mode === 'exchange_rate') {
      return `${t('Exchange rate')} · ${channel.upstream_value} / ${channel.platform_value}`
    }
    if (channel?.pricing_mode === 'free') return t('No upstream cost')
    const unitPrice = formatUnitPrice(item, channel, props.symbol, locale, t)
    if (unitPrice) return unitPrice
    const covered = item.billed_local - (item.pending_billed ?? 0)
    if (covered <= 0) return '—'
    const ratio = item.pending_requests
      ? item.estimated_cost / covered
      : (item.cost_ratio ?? item.estimated_cost / covered)
    if (!Number.isFinite(ratio)) return '—'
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
            const canEdit =
              Boolean(props.canEditCost) &&
              channel != null &&
              channel.channel_id > 0 &&
              !channels.get(channel.channel_id)?.channel_deleted
            let costAction: ReactNode = channel ? sourceLabel(channel) : null
            if (channel && canEdit && props.onEditChannelCost) {
              costAction = (
                <button
                  type='button'
                  className='text-primary cursor-pointer font-medium hover:underline'
                  title={t('Edit cost')}
                  onClick={() =>
                    props.onEditChannelCost?.({
                      id: channel.channel_id,
                      name: channel.channel_name,
                      pendingModels: channel.route_model
                        ? [channel.route_model]
                        : undefined,
                    })
                  }
                >
                  {sourceLabel(channel)}
                </button>
              )
            } else if (channel && canEdit) {
              costAction = (
                <Link
                  className='text-primary font-medium hover:underline'
                  title={t('Edit cost')}
                  to='/channels'
                  search={{ channel_id: channel.channel_id }}
                >
                  {sourceLabel(channel)}
                </Link>
              )
            }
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
                <ProfitUsageCells item={item} symbol={props.symbol} />
                {channel && (
                  <TableCell className='text-right'>
                    {costAction}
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
                    canEditCost={props.canEditCost}
                    onEditChannelCost={props.onEditChannelCost}
                  />
                  <p className='text-muted-foreground text-xs leading-relaxed'>
                    {t(
                      'Each row uses the actual selling group and model. Missing purchase prices stay pending.'
                    )}
                  </p>
                  {user.top_channels.some(
                    (item) =>
                      !item.pending_requests &&
                      item.cost_source !== 'pending' &&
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
