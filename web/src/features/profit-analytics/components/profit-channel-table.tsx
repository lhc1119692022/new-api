import { Link } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'

import { StaticDataTable } from '@/components/data-table'
import { EmptyState } from '@/components/empty-state'
import { Badge } from '@/components/ui/badge'
import {
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { toIntlLocale } from '@/i18n/languages'
import { cn } from '@/lib/utils'

import { formatEditableDecimal } from '../lib/cost-calc'
import {
  formatMargin,
  formatMoney,
  formatOneDecimal,
  formatUnitPrice,
  marginToneClass,
} from '../lib/format'
import type { ProfitChannelBreakdown } from '../types'
import { ProfitUsageCells } from './profit-usage-cells'

function ChannelPricing(props: {
  channel: ProfitChannelBreakdown
  symbol: string
}) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const item = props.channel
  if (item.cost_source === 'mixed') return t('Mixed pricing')
  if (item.cost_source === 'upstream') return t('Upstream price')
  if (item.has_exceptions) return t('By model and group')
  if (item.pricing_mode === 'free') return t('No upstream cost')
  const unitPrice = formatUnitPrice(item, item, props.symbol, locale, t)
  if (unitPrice) {
    return (
      <>
        {unitPrice}
        {!!item.fallback_units && (
          <div>
            {t('{{count}} requests estimated at one output each', {
              count: item.fallback_units,
            })}
          </div>
        )}
      </>
    )
  }
  if (item.cost_source === 'pending') return null
  if (item.cost_source === 'channel' && item.group?.includes(',')) {
    return t('By model and group')
  }
  return (
    <>
      {item.cost_source === 'channel' && <span>{t('By ratio diff')}</span>}
      {item.pricing_mode === 'exchange_rate' && (
        <span>{t('Exchange rate')}</span>
      )}
      {item.upstream_value != null && item.platform_value != null && (
        <div>
          {formatEditableDecimal(item.upstream_value)} /{' '}
          {formatEditableDecimal(item.platform_value)}
        </div>
      )}
    </>
  )
}

interface ProfitChannelTableProps {
  channels: ProfitChannelBreakdown[]
  symbol: string
  isRoot: boolean
  pendingOnly: boolean
  onEditChannelCost?: (target: {
    id: number
    name?: string
    pendingModels?: string[]
  }) => void
}

export function ProfitChannelTable(props: ProfitChannelTableProps) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const money = (value: number, signed = false) =>
    formatMoney(value, props.symbol, locale, signed)

  if (!props.channels.length) {
    return (
      <EmptyState
        className='min-h-48'
        title={t('No channel profitability data')}
      />
    )
  }
  return (
    <StaticDataTable tableProps={{ 'aria-label': t('By channel') }}>
      <TableHeader>
        <TableRow>
          <TableHead>{t('Channel')}</TableHead>
          <TableHead className='text-right'>{t('User spending')}</TableHead>
          <TableHead className='text-right'>
            {t('Estimated upstream cost')}
          </TableHead>
          <TableHead className='text-right'>{t('Gross profit')}</TableHead>
          <TableHead className='text-right'>{t('Gross margin')}</TableHead>
          <TableHead className='text-right'>{t('Fixed amortized')}</TableHead>
          <TableHead className='text-right'>
            {t('Profit after fixed costs')}
          </TableHead>
          <TableHead className='text-right'>{t('Current balance')}</TableHead>
          {props.isRoot && (
            <TableHead className='text-right'>{t('Actions')}</TableHead>
          )}
        </TableRow>
      </TableHeader>
      <TableBody>
        {props.channels.map((item) => {
          const pending =
            item.pending_requests || item.cost_source === 'pending'
          const missingRoutes = item.pending_routes ?? []
          const hasBalance =
            (item.balance_updated_time ?? 0) > 0 || item.balance > 0
          return (
            <TableRow key={item.channel_id}>
              <TableCell className='max-w-72 min-w-40 wrap-anywhere whitespace-normal'>
                <div className='flex flex-wrap items-center gap-1.5'>
                  {item.channel_name}
                  {item.channel_deleted && (
                    <Badge variant='outline'>{t('Deleted channel')}</Badge>
                  )}
                </div>
                <div
                  className='text-muted-foreground'
                  data-table-text='secondary'
                >
                  {item.channel_name !== `#${item.channel_id}` && (
                    <span>#{item.channel_id}</span>
                  )}
                  {item.group && <span> · {item.group}</span>}
                  {!!item.active_users && (
                    <span>
                      {' '}
                      · {t('{{count}} users', { count: item.active_users })}
                    </span>
                  )}
                  {item.note && <span> · {item.note}</span>}
                </div>
                {props.pendingOnly && missingRoutes.length > 0 && (
                  <div className='text-warning' data-table-text='secondary'>
                    {missingRoutes.slice(0, 2).map((route) => (
                      <div
                        key={JSON.stringify([
                          route.model_name,
                          route.use_group,
                        ])}
                      >
                        {route.model_name}
                        {route.use_group && ` · ${route.use_group}`}
                      </div>
                    ))}
                    {missingRoutes.length > 2 &&
                      t('+{{count}} more', {
                        count: missingRoutes.length - 2,
                      })}
                  </div>
                )}
              </TableCell>
              <ProfitUsageCells
                item={item}
                symbol={props.symbol}
                costDetail={
                  <ChannelPricing channel={item} symbol={props.symbol} />
                }
              />
              <TableCell className='text-right'>
                {money(item.amortized_fixed_cost)}
                {item.monthly_fixed_cost > 0 && (
                  <div
                    className='text-muted-foreground'
                    data-table-text='secondary'
                  >
                    {money(item.monthly_fixed_cost)}/{t('mo')}
                  </div>
                )}
              </TableCell>
              <TableCell
                className={cn(
                  'text-right',
                  !pending && marginToneClass(item.net_profit)
                )}
              >
                {pending ? '—' : money(item.net_profit, true)}
                {!pending && item.amortized_fixed_cost > 0 && (
                  <div
                    className='text-muted-foreground'
                    data-table-text='secondary'
                  >
                    {formatMargin(item.billed_local, item.margin_rate, locale)}
                  </div>
                )}
              </TableCell>
              <TableCell className='text-right'>
                {hasBalance ? formatMoney(item.balance, '$', locale) : '—'}
                {item.estimated_runway_days != null && (
                  <div
                    className={cn(
                      'text-muted-foreground',
                      item.estimated_runway_days <= 7 && 'text-warning'
                    )}
                    data-table-text='secondary'
                  >
                    {t('~{{days}} days', {
                      days: formatOneDecimal(
                        item.estimated_runway_days,
                        locale
                      ),
                    })}
                  </div>
                )}
              </TableCell>
              {props.isRoot && (
                <TableCell className='text-right'>
                  {item.channel_id > 0 &&
                    !item.channel_deleted &&
                    (props.onEditChannelCost ? (
                      <button
                        type='button'
                        className='text-primary cursor-pointer hover:underline'
                        onClick={() =>
                          props.onEditChannelCost?.({
                            id: item.channel_id,
                            name: item.channel_name,
                            pendingModels: [
                              ...new Set(
                                missingRoutes
                                  .map((route) => route.model_name)
                                  .filter(Boolean)
                              ),
                            ],
                          })
                        }
                      >
                        {pending || missingRoutes.length
                          ? t('Supply purchase price')
                          : t('Edit cost')}
                      </button>
                    ) : (
                      <Link
                        className='text-primary hover:underline'
                        to='/channels'
                        search={{ channel_id: item.channel_id }}
                      >
                        {pending || missingRoutes.length
                          ? t('Supply purchase price')
                          : t('Edit cost')}
                      </Link>
                    ))}
                </TableCell>
              )}
            </TableRow>
          )
        })}
      </TableBody>
    </StaticDataTable>
  )
}
