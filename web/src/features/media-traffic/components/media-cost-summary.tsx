import { useTranslation } from 'react-i18next'

import { toIntlLocale } from '@/i18n/languages'
import { formatQuotedAmount } from '@/lib/currency'

import type {
  MediaTrafficAnalyticsSummary,
  MediaTrafficPublicConfig,
} from '../types'

type MediaCostSummaryProps = {
  config: Pick<
    MediaTrafficPublicConfig,
    'storage_price_usd_per_gib_month' | 'download_price_usd_per_gib'
  >
  summary: Pick<
    MediaTrafficAnalyticsSummary,
    | 'start_date'
    | 'end_date'
    | 'range_storage_gib_months'
    | 'range_download_bytes'
  >
}

function estimateCost(quantity: number, rate: number): number | null {
  if (
    !Number.isFinite(quantity) ||
    quantity < 0 ||
    !Number.isFinite(rate) ||
    rate <= 0
  ) {
    return null
  }
  return quantity * rate
}

export function MediaCostSummary(props: MediaCostSummaryProps) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const quantityFormat = new Intl.NumberFormat(locale, {
    maximumFractionDigits: 6,
  })
  const formatQuantity = (value: number) => {
    if (!Number.isFinite(value)) return '—'
    return value > 0 && value < 0.000001
      ? `< ${quantityFormat.format(0.000001)}`
      : quantityFormat.format(value)
  }
  const formatUSD = (amount: number) => {
    const formatted = formatQuotedAmount(amount, 'USD', {
      locale,
      digitsSmall: 6,
      digitsLarge: 6,
    })
    return amount > 0 && amount < 0.000001 ? `< ${formatted}` : formatted
  }
  const storage = props.summary.range_storage_gib_months
  const downloads = props.summary.range_download_bytes / 1024 ** 3
  const items = [
    {
      label: t('Storage cost'),
      quantity: storage,
      unit: t('GiB-month'),
      rate: props.config.storage_price_usd_per_gib_month,
      cost: estimateCost(storage, props.config.storage_price_usd_per_gib_month),
    },
    {
      label: t('Download cost'),
      quantity: downloads,
      unit: 'GiB',
      rate: props.config.download_price_usd_per_gib,
      cost: estimateCost(downloads, props.config.download_price_usd_per_gib),
    },
  ]
  const total = items.reduce<number | null>(
    (sum, item) =>
      sum !== null && item.cost !== null ? sum + item.cost : null,
    0
  )

  return (
    <section aria-label={t('Estimated cost')} className='space-y-2.5'>
      <dl className='divide-border border-border grid divide-y border-y tabular-nums md:grid-cols-3 md:divide-x md:divide-y-0'>
        <div className='space-y-1 py-3 md:pr-5'>
          <dt className='text-sm font-medium'>{t('Estimated cost')} · USD</dt>
          <dd className='text-xl'>{total === null ? '—' : formatUSD(total)}</dd>
          <dd className='text-muted-foreground text-xs'>
            {props.summary.start_date} – {props.summary.end_date}
          </dd>
        </div>
        {items.map((item) => (
          <div key={item.unit} className='space-y-1 py-3 md:px-5'>
            <dt className='text-sm font-medium'>{item.label}</dt>
            <dd className='text-xl'>
              {item.cost === null ? '—' : formatUSD(item.cost)}
            </dd>
            <dd className='text-muted-foreground text-xs'>
              {formatQuantity(item.quantity)} {item.unit}
              {item.rate > 0 ? (
                ` × ${formatUSD(item.rate)}`
              ) : (
                <>
                  {' '}
                  · <span>{t('Not configured')}</span>
                </>
              )}
            </dd>
          </div>
        ))}
      </dl>
      <p className='text-muted-foreground text-xs leading-relaxed'>
        {t(
          'Estimate for the selected period at current rates. Storage uses 30-day months. Only metered downloads are included, not direct bucket traffic.'
        )}
      </p>
    </section>
  )
}
