import type { TFunction } from 'i18next'
import { AlertTriangle, ChevronDown } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible'
import { toIntlLocale } from '@/i18n/languages'
import { cn } from '@/lib/utils'

import { formatCNY, formatCheckTime } from '../lib/format'
import type { ManualEvent, ManualUsage } from '../types'

function eventDescription(event: ManualEvent, t: TFunction): string {
  if (event.kind === 'pending') {
    switch (event.reason) {
      case 'usage':
        return t('Missing usage')
      case 'credit':
        return t('Missing gift credit price')
      case 'group':
        return t('Missing group ratio')
      case 'invalid':
        return t('Invalid cost data')
      case 'price':
        return t('Missing procurement price')
      default:
        return t('Pending price check')
    }
  }
  switch (event.source) {
    case 'credit':
      return t('Gift credit')
    case 'reference':
      return t('Official price estimate')
    case 'procurement':
      return t('Procurement cost')
    default:
      return ''
  }
}

function ManualChange(props: { event: ManualEvent }) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const event = props.event
  const pending = event.kind === 'pending'
  return (
    <li className='flex flex-wrap justify-between gap-x-3 gap-y-1 py-1.5'>
      <div className='min-w-0 flex-1 basis-36'>
        <p className='wrap-anywhere'>
          #{event.channel_id} {event.model}
        </p>
        <div className='text-muted-foreground flex flex-wrap gap-x-2'>
          <span>{formatCheckTime(event.at, locale)}</span>
          <span>{eventDescription(event, t)}</span>
        </div>
      </div>
      <div
        className={cn(
          'text-end',
          pending && 'text-amber-800 dark:text-amber-200'
        )}
      >
        {pending ? (
          t('Pending price check')
        ) : (
          <>
            <p className='font-medium'>
              {event.delta_cny < 0 ? '+' : ''}
              {formatCNY(-event.delta_cny, locale, 6)}
            </p>
            <span className='text-muted-foreground'>
              {event.kind === 'refund' ? t('Refund') : t('Debit')}
            </span>
          </>
        )}
      </div>
    </li>
  )
}

interface ManualUsageDetailsProps {
  principal?: number | null
  balance?: number
  usage?: ManualUsage
  endpoint?: string
}

export function ManualUsageDetails(props: ManualUsageDetailsProps) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  // Events may be identical within one second. Keep each occurrence visible.
  const occurrences = new Map<string, number>()
  const usage = props.usage
  const latest = usage?.last_pending
  const metrics = [
    [t('Opening balance'), formatCNY(props.principal, locale, 6)],
    [t('Current balance'), formatCNY(props.balance, locale, 6)],
  ]
  if (usage) {
    // The old ledger recorded net spend only. Its refunds cannot be reconstructed.
    const debits =
      usage.spent_cny - (usage.legacy_spent_cny ?? 0) + usage.refunded_cny
    metrics.push(
      [t('Recorded debits'), formatCNY(debits, locale, 6)],
      [t('Recorded refunds'), formatCNY(usage.refunded_cny, locale, 6)],
      [t('Net spend'), formatCNY(usage.spent_cny, locale, 6)]
    )
  }
  return (
    <div className='flat-section min-w-0 space-y-2 text-xs tabular-nums'>
      {props.endpoint ? (
        <p className='font-mono wrap-anywhere'>{props.endpoint}</p>
      ) : null}
      {usage && usage.pending_count > 0 ? (
        <Alert className='border-amber-500/40 bg-amber-500/5 text-xs text-amber-800 dark:text-amber-200'>
          <AlertTriangle aria-hidden='true' />
          <AlertTitle>
            {t('Pending price checks: {{count}}', {
              count: usage.pending_count,
            })}
          </AlertTitle>
          {latest ? (
            <AlertDescription className='min-w-0 text-xs wrap-anywhere'>
              <span>
                {t('Latest pending: {{time}}', {
                  time: formatCheckTime(latest.at, locale),
                })}
              </span>
              {' · '}#{latest.channel_id} {latest.model} ·{' '}
              {eventDescription(latest, t)}
            </AlertDescription>
          ) : null}
        </Alert>
      ) : null}
      <dl className='grid grid-cols-2 gap-x-2 gap-y-1.5'>
        {metrics.map(([label, amount]) => (
          <div className='min-w-0 wrap-anywhere' key={label}>
            <dt className='text-muted-foreground'>{label}</dt>
            <dd className='font-medium'>{amount}</dd>
          </div>
        ))}
      </dl>
      {usage?.legacy_spent_cny != null ? (
        <p className='text-muted-foreground'>
          {t(
            'Earlier net spend: {{amount}}. Earlier debits and refunds are not itemized.',
            {
              amount: formatCNY(usage.legacy_spent_cny, locale, 6),
            }
          )}
        </p>
      ) : null}
      {usage?.last_debit_at ? (
        <p className='text-muted-foreground'>
          {t('Last debit: {{time}}', {
            time: formatCheckTime(usage.last_debit_at, locale),
          })}
        </p>
      ) : null}
      {usage?.calibrated_at ? (
        <p className='text-muted-foreground'>
          {t('Calibrated: {{time}}', {
            time: formatCheckTime(usage.calibrated_at, locale),
          })}
        </p>
      ) : null}
      {usage?.recent?.length ? (
        <Collapsible>
          <CollapsibleTrigger
            render={
              <Button
                type='button'
                size='sm'
                variant='ghost'
                className='group w-full justify-between px-1.5 text-xs'
              />
            }
          >
            {t('Recent balance changes')}
            <ChevronDown
              className='size-3.5 group-aria-expanded:rotate-180'
              aria-hidden='true'
            />
          </CollapsibleTrigger>
          <CollapsibleContent>
            <ol className='divide-y'>
              {usage.recent.map((event) => {
                const key = JSON.stringify(event)
                const occurrence = (occurrences.get(key) ?? 0) + 1
                occurrences.set(key, occurrence)
                return (
                  <ManualChange key={`${key}:${occurrence}`} event={event} />
                )
              })}
            </ol>
          </CollapsibleContent>
        </Collapsible>
      ) : null}
    </div>
  )
}
