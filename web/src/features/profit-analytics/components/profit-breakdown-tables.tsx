import { ChevronRight, Search, Trash2 } from 'lucide-react'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { EmptyState } from '@/components/empty-state'
import { GroupBadge } from '@/components/group-badge'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { toIntlLocale } from '@/i18n/languages'
import { formatCompactNumber, formatNumber } from '@/lib/format'
import { cn } from '@/lib/utils'

import {
  formatDateTime,
  formatMargin,
  formatMoney,
  marginToneClass,
} from '../lib/format'
import type {
  ProfitChannelBreakdown,
  ProfitGroupBreakdown,
  ProfitModelBreakdown,
  ProfitPaymentMethodBreakdown,
  ProfitRecentOrderItem,
  ProfitUserBreakdown,
} from '../types'
import { ProfitChannelTable } from './profit-channel-table'

export type ProfitBreakdownTab =
  | 'channels'
  | 'users'
  | 'models'
  | 'groups'
  | 'orders'

type UserSortKey = 'billed' | 'cash' | 'profit' | 'remaining'

interface ProfitBreakdownTablesProps {
  activeTab: ProfitBreakdownTab
  onTabChange: (tab: ProfitBreakdownTab) => void
  keyword: string
  onKeywordChange: (keyword: string) => void
  symbol: string
  isRoot: boolean
  channels: ProfitChannelBreakdown[]
  users: ProfitUserBreakdown[]
  userCount: number
  usersPending: boolean
  models: ProfitModelBreakdown[]
  groups: ProfitGroupBreakdown[]
  paymentMethods: ProfitPaymentMethodBreakdown[]
  recentOrders: ProfitRecentOrderItem[]
  pendingOnly: boolean
  onPendingOnlyChange: (pending: boolean) => void
  onSelectUser: (user: ProfitUserBreakdown) => void
  onCleanupDeletedUser: (userId: number) => void
  onEditChannelCost?: (target: {
    id: number
    name?: string
    pendingModels?: string[]
  }) => void
}

export function ProfitBreakdownTables(props: ProfitBreakdownTablesProps) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const [userSort, setUserSort] = useState<UserSortKey>('billed')

  const needle = props.keyword.trim().toLowerCase()

  const pendingChannels = useMemo(
    () =>
      props.channels.filter(
        (item) =>
          item.pending_requests ||
          item.cost_source === 'pending' ||
          item.pending_routes?.length
      ),
    [props.channels]
  )
  const filteredChannels = useMemo(() => {
    const channels = props.pendingOnly ? pendingChannels : props.channels
    const results = channels.filter((item) => {
      if (!needle) return true
      if (needle.startsWith('#')) return `#${item.channel_id}` === needle
      return (
        item.channel_name.toLowerCase().includes(needle) ||
        String(item.channel_id).includes(needle) ||
        item.group?.toLowerCase().includes(needle) ||
        item.tag?.toLowerCase().includes(needle) ||
        item.pending_routes?.some((route) =>
          route.model_name.toLowerCase().includes(needle)
        )
      )
    })
    if (props.pendingOnly) {
      return results.sort(
        (a, b) => (b.pending_billed ?? 0) - (a.pending_billed ?? 0)
      )
    }
    return results.sort((a, b) => b.billed_local - a.billed_local)
  }, [needle, props.channels, props.pendingOnly, pendingChannels])

  const filteredUsers = useMemo(() => {
    const list = needle
      ? props.users.filter((item) => {
          if (needle.startsWith('#')) return `#${item.user_id}` === needle
          return (
            item.username.toLowerCase().includes(needle) ||
            (item.display_name ?? '').toLowerCase().includes(needle) ||
            String(item.user_id).includes(needle) ||
            item.group.toLowerCase().includes(needle)
          )
        })
      : props.users
    return [...list].sort((left, right) => {
      if (userSort === 'cash') {
        if (right.cash_paid !== left.cash_paid) {
          return right.cash_paid - left.cash_paid
        }
        return right.billed_local - left.billed_local
      }
      if (userSort === 'profit') {
        if (right.gross_profit !== left.gross_profit) {
          return right.gross_profit - left.gross_profit
        }
        return right.billed_local - left.billed_local
      }
      if (userSort === 'remaining') {
        if (right.total_remaining_local !== left.total_remaining_local) {
          return right.total_remaining_local - left.total_remaining_local
        }
        return right.billed_local - left.billed_local
      }
      if (right.billed_local !== left.billed_local) {
        return right.billed_local - left.billed_local
      }
      return right.cash_paid - left.cash_paid
    })
  }, [needle, props.users, userSort])

  const filteredModels = useMemo(() => {
    if (!needle) return props.models
    return props.models.filter((item) =>
      item.model_name.toLowerCase().includes(needle)
    )
  }, [needle, props.models])

  const filteredGroups = useMemo(() => {
    if (!needle) return props.groups
    return props.groups.filter((item) =>
      item.group.toLowerCase().includes(needle)
    )
  }, [needle, props.groups])

  const filteredOrders = useMemo(() => {
    if (!needle) return props.recentOrders
    return props.recentOrders.filter(
      (item) =>
        item.trade_no.toLowerCase().includes(needle) ||
        item.username.toLowerCase().includes(needle) ||
        item.display_name.toLowerCase().includes(needle) ||
        item.payment_method.toLowerCase().includes(needle) ||
        (item.plan_title ?? '').toLowerCase().includes(needle)
    )
  }, [needle, props.recentOrders])

  const orderTypeLabel = (
    orderType: 'topup' | 'subscription' | 'subscription_balance'
  ): string => {
    if (orderType === 'subscription') return t('Subscription direct pay')
    if (orderType === 'subscription_balance') return t('Subscription balance')
    return t('Wallet top-up')
  }

  const handleTabChange = (value: string) => {
    if (
      value === 'channels' ||
      value === 'users' ||
      value === 'models' ||
      value === 'groups' ||
      value === 'orders'
    ) {
      if (value !== props.activeTab) props.onKeywordChange('')
      props.onTabChange(value)
    }
  }

  return (
    <Card>
      <Tabs value={props.activeTab} onValueChange={handleTabChange}>
        <CardHeader className='flex flex-row flex-wrap items-center justify-between gap-3 pb-3'>
          <TabsList className='max-w-full flex-wrap group-data-horizontal/tabs:h-auto [&_[data-slot=tabs-trigger]]:h-7'>
            <TabsTrigger value='channels'>
              {t('By channel')} ({props.channels.length})
            </TabsTrigger>
            <TabsTrigger value='models'>
              {t('By model')} ({props.models.length})
            </TabsTrigger>
            <TabsTrigger value='groups'>
              {t('By group')} ({props.groups.length})
            </TabsTrigger>
            <TabsTrigger value='users'>
              {t('By user')} ({props.userCount})
            </TabsTrigger>
            <TabsTrigger value='orders'>
              {t('Payments & orders')} ({props.recentOrders.length})
            </TabsTrigger>
          </TabsList>
          <div className='flex w-full flex-wrap items-center gap-2 sm:w-auto'>
            {props.activeTab === 'channels' &&
              (pendingChannels.length > 0 || props.pendingOnly) && (
                <Button
                  type='button'
                  variant={props.pendingOnly ? 'secondary' : 'outline'}
                  size='sm'
                  aria-pressed={props.pendingOnly}
                  onClick={() => props.onPendingOnlyChange(!props.pendingOnly)}
                >
                  {t('Price pending')} ({pendingChannels.length})
                </Button>
              )}
            <div className='relative min-w-36 flex-1 sm:w-64 sm:flex-none'>
              <Search
                className='text-muted-foreground pointer-events-none absolute top-2.5 left-2.5 h-4 w-4'
                aria-hidden='true'
              />
              <Input
                value={props.keyword}
                onChange={(event) => props.onKeywordChange(event.target.value)}
                aria-label={t('Search')}
                placeholder={
                  props.activeTab === 'users'
                    ? t('Username, name, group or #ID')
                    : t('Filter channel, user, model, trade no...')
                }
                className='h-9 pl-8'
              />
            </div>
          </div>
        </CardHeader>
        <CardContent>
          <TabsContent value='channels' className='mt-0'>
            <ProfitChannelTable
              channels={filteredChannels}
              symbol={props.symbol}
              isRoot={props.isRoot}
              pendingOnly={props.pendingOnly}
              onEditChannelCost={props.onEditChannelCost}
            />
          </TabsContent>

          <TabsContent value='users' className='mt-0 space-y-3'>
            <div className='flex flex-wrap items-center justify-between gap-2'>
              <span className='text-muted-foreground text-xs'>
                {t(
                  'Upstream costs are estimated from current channel settings. Top-ups are tracked separately.'
                )}
              </span>
              <div className='bg-muted/60 inline-flex max-w-full flex-wrap items-center rounded-md border p-0.5'>
                {(
                  [
                    { key: 'billed', label: t('Sort by consumption') },
                    { key: 'cash', label: t('Sort by cash') },
                    { key: 'profit', label: t('Sort by profit') },
                    { key: 'remaining', label: t('Sort by balance') },
                  ] as const
                ).map((opt) => (
                  <Button
                    key={opt.key}
                    type='button'
                    size='sm'
                    variant={userSort === opt.key ? 'secondary' : 'ghost'}
                    className='h-6 px-2 text-xs'
                    aria-pressed={userSort === opt.key}
                    onClick={() => setUserSort(opt.key)}
                  >
                    {opt.label}
                  </Button>
                ))}
              </div>
            </div>

            {props.users.length >= 100 && props.userCount > 100 && (
              <p className='text-muted-foreground text-xs'>
                {t(
                  'Showing up to 100 matches. Search by username or #ID to narrow the list.'
                )}
              </p>
            )}
            {filteredUsers.length === 0 && props.usersPending && (
              <p role='status'>{t('Loading...')}</p>
            )}
            {filteredUsers.length === 0 && !props.usersPending && (
              <EmptyState
                className='min-h-[200px]'
                title={t('No user cash or consumption data in this period')}
              />
            )}
            {filteredUsers.length > 0 && (
              <div className='overflow-x-auto'>
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>{t('User')}</TableHead>
                      <TableHead className='text-right'>
                        {t('User spending')}
                      </TableHead>
                      <TableHead className='text-right'>
                        {t('Estimated upstream cost')}
                      </TableHead>
                      <TableHead className='text-right'>
                        {t('Estimated gross profit')}
                      </TableHead>
                      <TableHead className='text-right'>
                        {t('Gross margin')}
                      </TableHead>
                      <TableHead className='text-right'>
                        {t('Requests')}
                      </TableHead>
                      <TableHead className='text-right'>
                        {t('Cash paid')}
                      </TableHead>
                      <TableHead className='text-right'>
                        {t('Remaining balance')}
                      </TableHead>
                      <TableHead className='text-right'>
                        {t('Actions')}
                      </TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {filteredUsers.map((user) => {
                      return (
                        <TableRow key={user.user_id}>
                          <TableCell>
                            <div className='flex flex-wrap items-center gap-1.5 font-medium'>
                              <Button
                                type='button'
                                variant='link'
                                className='h-auto max-w-52 truncate p-0'
                                onClick={() => props.onSelectUser(user)}
                              >
                                {user.display_name ||
                                  user.username ||
                                  `#${user.user_id}`}
                              </Button>
                              {user.group && (
                                <GroupBadge group={user.group} size='sm' />
                              )}
                              {user.user_deleted && (
                                <Badge
                                  variant='outline'
                                  className='border-amber-500/40 text-[11px] font-normal text-amber-700 dark:text-amber-400'
                                >
                                  {t('Deleted user')}
                                </Badge>
                              )}
                            </div>
                            <div className='text-muted-foreground font-mono text-xs'>
                              @{user.username || `user_${user.user_id}`} · #
                              {user.user_id}
                            </div>
                          </TableCell>
                          <TableCell className='text-right tabular-nums'>
                            {formatMoney(
                              user.billed_local,
                              props.symbol,
                              locale
                            )}
                          </TableCell>
                          <TableCell className='text-right tabular-nums'>
                            {user.pending_requests
                              ? t('Price pending')
                              : formatMoney(
                                  user.estimated_cost,
                                  props.symbol,
                                  locale
                                )}
                          </TableCell>
                          <TableCell
                            className={cn(
                              'text-right font-medium tabular-nums',
                              marginToneClass(user.gross_profit)
                            )}
                          >
                            {user.pending_requests
                              ? t('Price pending')
                              : formatMoney(
                                  user.gross_profit,
                                  props.symbol,
                                  locale,
                                  true
                                )}
                          </TableCell>
                          <TableCell
                            className={cn(
                              'text-right tabular-nums',
                              marginToneClass(user.margin_rate)
                            )}
                          >
                            {user.pending_requests
                              ? '—'
                              : formatMargin(
                                  user.billed_local,
                                  user.margin_rate,
                                  locale
                                )}
                          </TableCell>
                          <TableCell className='text-muted-foreground text-right tabular-nums'>
                            {formatNumber(user.requests, locale)}
                          </TableCell>
                          <TableCell className='text-muted-foreground text-right tabular-nums'>
                            {formatMoney(user.cash_paid, props.symbol, locale)}
                          </TableCell>
                          <TableCell className='text-muted-foreground text-right tabular-nums'>
                            {formatMoney(
                              user.total_remaining_local,
                              props.symbol,
                              locale
                            )}
                          </TableCell>
                          <TableCell className='text-right'>
                            <Button
                              type='button'
                              variant='ghost'
                              size='sm'
                              className='gap-1'
                              onClick={() => props.onSelectUser(user)}
                            >
                              {t('Details')}
                              <ChevronRight
                                className='size-3.5'
                                aria-hidden='true'
                              />
                            </Button>
                          </TableCell>
                        </TableRow>
                      )
                    })}
                  </TableBody>
                </Table>
              </div>
            )}
          </TabsContent>

          <TabsContent value='models' className='mt-0'>
            {filteredModels.length === 0 ? (
              <EmptyState
                className='min-h-[200px]'
                title={t('No model profitability data')}
              />
            ) : (
              <div className='overflow-x-auto'>
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>{t('Model')}</TableHead>
                      <TableHead className='text-right'>
                        {t('Requests')}
                      </TableHead>
                      <TableHead className='text-right'>
                        {t('Tokens')}
                      </TableHead>
                      <TableHead className='text-right'>
                        {t('User spending')}
                      </TableHead>
                      <TableHead className='text-right'>
                        {t('Estimated upstream cost')}
                      </TableHead>
                      <TableHead className='text-right'>
                        {t('Gross profit')}
                      </TableHead>
                      <TableHead className='text-right'>
                        {t('Gross margin')}
                      </TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {filteredModels.map((item) => (
                      <TableRow key={item.model_name}>
                        <TableCell className='font-mono text-xs font-medium'>
                          {item.model_name}
                        </TableCell>
                        <TableCell className='text-right tabular-nums'>
                          {formatNumber(item.requests, locale)}
                        </TableCell>
                        <TableCell className='text-right tabular-nums'>
                          {formatCompactNumber(item.tokens, locale)}
                        </TableCell>
                        <TableCell className='text-right tabular-nums'>
                          {formatMoney(item.billed_local, props.symbol, locale)}
                        </TableCell>
                        <TableCell className='text-right tabular-nums'>
                          {item.pending_requests
                            ? t('Price pending')
                            : formatMoney(
                                item.estimated_cost,
                                props.symbol,
                                locale
                              )}
                        </TableCell>
                        <TableCell
                          className={cn(
                            'text-right font-medium tabular-nums',
                            marginToneClass(item.gross_profit)
                          )}
                        >
                          {item.pending_requests
                            ? t('Price pending')
                            : formatMoney(
                                item.gross_profit,
                                props.symbol,
                                locale,
                                true
                              )}
                        </TableCell>
                        <TableCell
                          className={cn(
                            'text-right tabular-nums',
                            marginToneClass(item.margin_rate)
                          )}
                        >
                          {item.pending_requests
                            ? '—'
                            : formatMargin(
                                item.billed_local,
                                item.margin_rate,
                                locale
                              )}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )}
          </TabsContent>

          <TabsContent value='groups' className='mt-0'>
            {filteredGroups.length === 0 ? (
              <EmptyState
                className='min-h-[200px]'
                title={t('No group profitability data')}
              />
            ) : (
              <div className='overflow-x-auto'>
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>{t('Group')}</TableHead>
                      <TableHead className='text-right'>
                        {t('Active users')}
                      </TableHead>
                      <TableHead className='text-right'>
                        {t('Requests')}
                      </TableHead>
                      <TableHead className='text-right'>
                        {t('User spending')}
                      </TableHead>
                      <TableHead className='text-right'>
                        {t('Estimated upstream cost')}
                      </TableHead>
                      <TableHead className='text-right'>
                        {t('Gross profit')}
                      </TableHead>
                      <TableHead className='text-right'>
                        {t('Gross margin')}
                      </TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {filteredGroups.map((item) => (
                      <TableRow key={item.group}>
                        <TableCell>
                          <GroupBadge group={item.group} />
                        </TableCell>
                        <TableCell className='text-right tabular-nums'>
                          {formatNumber(item.active_users, locale)}
                        </TableCell>
                        <TableCell className='text-right tabular-nums'>
                          {formatNumber(item.requests, locale)}
                        </TableCell>
                        <TableCell className='text-right tabular-nums'>
                          {formatMoney(item.billed_local, props.symbol, locale)}
                        </TableCell>
                        <TableCell className='text-right tabular-nums'>
                          {item.pending_requests
                            ? t('Price pending')
                            : formatMoney(
                                item.estimated_cost,
                                props.symbol,
                                locale
                              )}
                        </TableCell>
                        <TableCell
                          className={cn(
                            'text-right font-medium tabular-nums',
                            marginToneClass(item.gross_profit)
                          )}
                        >
                          {item.pending_requests
                            ? t('Price pending')
                            : formatMoney(
                                item.gross_profit,
                                props.symbol,
                                locale,
                                true
                              )}
                        </TableCell>
                        <TableCell
                          className={cn(
                            'text-right tabular-nums',
                            marginToneClass(item.margin_rate)
                          )}
                        >
                          {item.pending_requests
                            ? '—'
                            : formatMargin(
                                item.billed_local,
                                item.margin_rate,
                                locale
                              )}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )}
          </TabsContent>

          <TabsContent value='orders' className='mt-0 space-y-5'>
            {props.paymentMethods.length > 0 && (
              <div className='grid gap-3 sm:grid-cols-2 lg:grid-cols-4'>
                {props.paymentMethods.map((method) => (
                  <div
                    key={method.payment_method}
                    className='rounded-lg border p-3 text-sm'
                  >
                    <div className='flex items-center justify-between gap-2'>
                      <span className='font-medium uppercase'>
                        {method.payment_method}
                      </span>
                      <Badge
                        variant={method.is_internal ? 'outline' : 'secondary'}
                      >
                        {method.is_internal
                          ? t('Internal balance')
                          : `${method.order_count} ${t('orders')}`}
                      </Badge>
                    </div>
                    <div className='mt-2 text-lg font-semibold tabular-nums'>
                      {formatMoney(method.gross_money, props.symbol, locale)}
                    </div>
                    <div className='text-muted-foreground mt-1 flex items-center justify-between text-xs'>
                      <span>
                        {t('Fee')}:{' '}
                        {formatMoney(
                          method.estimated_fee,
                          props.symbol,
                          locale
                        )}
                      </span>
                      <span>
                        {t('Net')}:{' '}
                        {formatMoney(method.net_money, props.symbol, locale)}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {filteredOrders.length === 0 ? (
              <EmptyState
                className='min-h-[200px]'
                title={t('No paid orders in this period')}
              />
            ) : (
              <div className='overflow-x-auto'>
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>{t('Trade No.')}</TableHead>
                      <TableHead>{t('User')}</TableHead>
                      <TableHead>{t('Order type')}</TableHead>
                      <TableHead>{t('Payment method')}</TableHead>
                      <TableHead className='text-right'>
                        {t('Amount')}
                      </TableHead>
                      <TableHead className='text-right'>
                        {t('Completed at')}
                      </TableHead>
                      {props.isRoot && (
                        <TableHead className='text-right'>
                          {t('Actions')}
                        </TableHead>
                      )}
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {filteredOrders.map((order) => (
                      <TableRow key={`${order.order_type}-${order.trade_no}`}>
                        <TableCell className='font-mono text-xs'>
                          {order.trade_no}
                        </TableCell>
                        <TableCell>
                          <div className='flex flex-wrap items-center gap-1.5 font-medium'>
                            <span>{order.username || `#${order.user_id}`}</span>
                            {order.user_deleted && (
                              <Badge
                                variant='outline'
                                className='border-amber-500/40 text-[11px] font-normal text-amber-700 dark:text-amber-400'
                              >
                                {t('Deleted user')}
                              </Badge>
                            )}
                          </div>
                          {(order.display_name ||
                            (order.user_deleted && order.username)) && (
                            <div className='text-muted-foreground text-xs'>
                              {order.display_name || `#${order.user_id}`}
                            </div>
                          )}
                        </TableCell>
                        <TableCell>
                          <Badge
                            variant={
                              order.is_internal ? 'outline' : 'secondary'
                            }
                          >
                            {orderTypeLabel(order.order_type)}
                          </Badge>
                          {order.plan_title && (
                            <div className='text-muted-foreground mt-0.5 text-xs'>
                              {order.plan_title}
                            </div>
                          )}
                        </TableCell>
                        <TableCell className='uppercase'>
                          {order.payment_method || '-'}
                        </TableCell>
                        <TableCell className='text-right font-medium tabular-nums'>
                          {formatMoney(order.money, props.symbol, locale)}
                        </TableCell>
                        <TableCell className='text-muted-foreground text-right text-xs tabular-nums'>
                          {formatDateTime(order.completed_at, locale)}
                        </TableCell>
                        {props.isRoot && (
                          <TableCell className='text-right'>
                            {order.user_deleted ? (
                              <Button
                                type='button'
                                variant='ghost'
                                size='sm'
                                className='text-destructive hover:text-destructive'
                                onClick={() =>
                                  props.onCleanupDeletedUser(order.user_id)
                                }
                              >
                                <Trash2
                                  className='mr-1 h-3.5 w-3.5'
                                  aria-hidden='true'
                                />
                                {t('Clean up')}
                              </Button>
                            ) : (
                              <span className='text-muted-foreground text-xs'>
                                -
                              </span>
                            )}
                          </TableCell>
                        )}
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )}
          </TabsContent>
        </CardContent>
      </Tabs>
    </Card>
  )
}
