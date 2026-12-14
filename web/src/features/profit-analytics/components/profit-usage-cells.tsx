import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { TableCell } from '@/components/ui/table'
import { toIntlLocale } from '@/i18n/languages'
import { formatNumber } from '@/lib/format'
import { cn } from '@/lib/utils'

import { formatMargin, formatMoney, marginToneClass } from '../lib/format'
import type {
  ProfitChannelBreakdown,
  ProfitUserChannelItem,
  ProfitUserModelItem,
} from '../types'

export function ProfitUsageCells(props: {
  item: ProfitChannelBreakdown | ProfitUserChannelItem | ProfitUserModelItem
  symbol: string
  costDetail?: ReactNode
}) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const money = (amount: number, signed = false) =>
    formatMoney(amount, props.symbol, locale, signed)
  const { item } = props
  const pending =
    !!item.pending_requests ||
    ('cost_source' in item && item.cost_source === 'pending')
  const partial =
    !!item.pending_requests && item.requests > item.pending_requests
  const showPriced = !pending || partial
  const covered = Math.max(0, item.billed_local - (item.pending_billed ?? 0))
  const channel = 'variable_cost' in item
  const cost = channel ? item.variable_cost : item.estimated_cost
  const profit = item.gross_profit ?? covered - cost
  // Channel margin_rate includes fixed charges. Only the user rows report
  // gross margin directly, and partial rows need the priced denominator.
  const reportedMargin = channel
    ? (1 - item.cost_ratio) * 100
    : item.margin_rate
  const calculatedMargin = covered > 0 ? (profit / covered) * 100 : 0
  const margin = partial
    ? calculatedMargin
    : (reportedMargin ?? calculatedMargin)

  return (
    <>
      <TableCell className='text-right'>
        {money(item.billed_local)}
        {channel && (
          <div className='text-muted-foreground' data-table-text='secondary'>
            {formatNumber(item.requests, locale)} {t('Requests')}
          </div>
        )}
        {pending && item.pending_billed != null && (
          <div className='text-warning' data-table-text='secondary'>
            {t('{{amount}} unpriced', { amount: money(item.pending_billed) })}
          </div>
        )}
      </TableCell>
      <TableCell className='text-right'>
        {showPriced ? (
          <>
            {money(cost)}
            {props.costDetail && (
              <div
                className='text-muted-foreground'
                data-table-text='secondary'
              >
                {props.costDetail}
              </div>
            )}
          </>
        ) : (
          <span className='text-warning'>{t('Price pending')}</span>
        )}
      </TableCell>
      <TableCell
        className={cn('text-right', showPriced && marginToneClass(profit))}
      >
        {showPriced ? money(profit, true) : '—'}
        {partial && (
          <div className='text-muted-foreground' data-table-text='secondary'>
            {t('Priced usage only')}
          </div>
        )}
      </TableCell>
      <TableCell
        className={cn('text-right', showPriced && marginToneClass(margin))}
      >
        {showPriced ? formatMargin(covered, margin, locale) : '—'}
      </TableCell>
    </>
  )
}
