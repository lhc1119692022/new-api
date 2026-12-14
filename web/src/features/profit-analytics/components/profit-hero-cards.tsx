import { Coins, CreditCard, Percent, TrendingUp } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { Card, CardContent } from '@/components/ui/card'
import { IconBadge } from '@/components/ui/icon-badge'
import { Skeleton } from '@/components/ui/skeleton'
import { toIntlLocale } from '@/i18n/languages'
import { formatNumber } from '@/lib/format'
import { cn } from '@/lib/utils'

import { formatMargin, formatMoney, marginToneClass } from '../lib/format'
import type { ProfitSummary, ProfitUserBreakdown } from '../types'

type ProfitHeroCardsProps = {
  symbol: string
  topupPrice?: number
} & (
  | { summary: ProfitSummary | undefined; user?: never }
  | { user: ProfitUserBreakdown; summary?: never }
)

export function ProfitHeroCards(props: ProfitHeroCardsProps) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const data = props.user ?? props.summary
  const billed = data?.billed_local ?? 0
  const covered = billed - (data?.pending_billed ?? 0)
  const cost =
    props.user?.estimated_cost ?? props.summary?.upstream_variable_cost ?? 0
  const profit =
    props.user?.gross_profit ?? props.summary?.billed_gross_profit ?? 0
  const margin =
    props.user?.margin_rate ?? props.summary?.billed_gross_margin ?? 0
  const pending = data?.pending_requests ? t('Price pending') : ''
  const metrics = [
    {
      label: t('User spending'),
      value: formatMoney(billed, props.symbol, locale),
      icon: Coins,
    },
    {
      label: t('Estimated upstream cost'),
      value: pending || formatMoney(cost, props.symbol, locale),
      icon: CreditCard,
    },
    {
      label: t('Estimated gross profit'),
      value: pending || formatMoney(profit, props.symbol, locale, true),
      icon: TrendingUp,
      color: pending ? undefined : marginToneClass(profit),
    },
    {
      label: t('Gross margin'),
      value: pending || formatMargin(billed, margin, locale),
      icon: Percent,
      color: pending ? undefined : marginToneClass(margin),
    },
  ]

  return (
    <div className='space-y-2'>
      {data && pending && (
        <p className='text-sm text-amber-700 dark:text-amber-400'>
          {t(
            '{{count}} requests ({{amount}}) need purchase prices before total profit can be calculated.',
            {
              count: data.pending_requests,
              amount: formatMoney(
                data.pending_billed ?? 0,
                props.symbol,
                locale
              ),
            }
          )}
        </p>
      )}
      {data && (
        <div className='text-muted-foreground flex flex-wrap items-center gap-x-2 text-xs tabular-nums'>
          {props.summary && (
            <span className='text-foreground font-medium'>
              {t('Site total')}
            </span>
          )}
          {!!props.summary?.usage_interval_minutes && (
            <span>
              {t('Usage updates every {{minutes}} min', {
                minutes: props.summary.usage_interval_minutes,
              })}
            </span>
          )}
          <span>
            {formatNumber(
              props.user?.requests ?? props.summary?.total_requests ?? 0,
              locale
            )}{' '}
            {t('Requests')}
          </span>
          <span>
            ·{' '}
            {formatNumber(
              props.user?.tokens ?? props.summary?.total_tokens ?? 0,
              locale
            )}{' '}
            {t('Tokens')}
          </span>
          {props.symbol === '$' &&
            props.topupPrice != null &&
            props.topupPrice > 0 && (
              <span>
                {t('Platform credit · $1 costs {{price}} to top up', {
                  price: formatMoney(props.topupPrice, '¥', locale),
                })}
              </span>
            )}
        </div>
      )}
      <dl className='grid grid-cols-2 gap-2 sm:gap-3 lg:grid-cols-4'>
        {metrics.map((item) => (
          <Card key={item.label} className='min-w-0 gap-0 py-0'>
            <CardContent className='space-y-2 p-3 sm:p-4'>
              <dt className='text-muted-foreground flex items-center gap-2 text-xs font-medium'>
                <IconBadge
                  tone='chart-2'
                  size='stat'
                  className='hidden sm:flex'
                >
                  <item.icon aria-hidden='true' />
                </IconBadge>
                {item.label}
              </dt>
              <dd
                className={cn(
                  'text-lg font-semibold tracking-tight wrap-anywhere tabular-nums',
                  !props.user && 'sm:text-2xl',
                  item.color
                )}
              >
                {data ? item.value : <Skeleton className='h-7 w-20' />}
              </dd>
            </CardContent>
          </Card>
        ))}
      </dl>
      <p className='text-muted-foreground text-xs leading-relaxed'>
        {pending && covered > 0.0000005
          ? t(
              'Priced spending {{spending}} · cost {{cost}} · gross profit {{profit}} · margin {{margin}}',
              {
                spending: formatMoney(covered, props.symbol, locale),
                cost: formatMoney(cost, props.symbol, locale),
                profit: formatMoney(profit, props.symbol, locale, true),
                margin: formatMargin(covered, margin, locale),
              }
            )
          : t(
              'Gross profit is spending minus estimated upstream cost. Margin is gross profit divided by spending.'
            )}
      </p>
    </div>
  )
}
