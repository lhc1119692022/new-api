import { useTranslation } from 'react-i18next'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { toIntlLocale } from '@/i18n/languages'

import type { Calibration } from '../hooks/use-manual-calibration'
import { formatCNY } from '../lib/format'

export function ManualCalibrationOptions(props: { calibration: Calibration }) {
  const { t } = useTranslation()
  const calibration = props.calibration
  if (calibration.current == null) return null
  return (
    <>
      <p className='text-muted-foreground text-xs'>
        {t(
          'Enter the actual balance shown by the supplier to correct past discrepancies.'
        )}
      </p>
      {calibration.pending > 0 && calibration.next === calibration.current ? (
        <div className='flex items-center justify-between gap-2 pt-1'>
          <Label htmlFor='ub-clear-pending'>
            {t('Clear pending price checks')}
          </Label>
          <Switch
            id='ub-clear-pending'
            checked={calibration.clearPending}
            onCheckedChange={calibration.setClearPending}
          />
        </div>
      ) : null}
    </>
  )
}

export function ManualCalibrationConfirm(props: {
  calibration: Calibration
  targetName: string
  isSaving: boolean
  onConfirm: () => void
}) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const calibration = props.calibration
  if (!calibration.needsConfirmation || calibration.current == null) return null
  const removing = calibration.next == null
  const amounts = [
    [t('Current balance'), formatCNY(calibration.current, locale, 6)],
  ]
  if (calibration.next != null) {
    const difference = calibration.next - calibration.current
    amounts.push(
      [t('Supplier balance'), formatCNY(calibration.next, locale, 6)],
      [
        t('Adjustment'),
        `${difference > 0 ? '+' : ''}${formatCNY(difference, locale, 6)}`,
      ]
    )
  }
  return (
    <ConfirmDialog
      open={calibration.confirming}
      onOpenChange={calibration.setConfirming}
      title={
        removing ? t('Remove manual balance?') : t('Calibrate manual balance?')
      }
      desc={<span className='wrap-anywhere'>{props.targetName}</span>}
      destructive={removing}
      isLoading={props.isSaving}
      confirmText={
        removing ? t('Remove manual balance') : t('Confirm calibration')
      }
      handleConfirm={() => {
        calibration.setConfirming(false)
        props.onConfirm()
      }}
    >
      <dl className='space-y-1 text-sm tabular-nums'>
        {amounts.map(([label, amount]) => (
          <div className='flex flex-wrap justify-between gap-x-3' key={label}>
            <dt className='text-muted-foreground'>{label}</dt>
            <dd className='font-medium'>{amount}</dd>
          </div>
        ))}
      </dl>
      <div className='space-y-1 text-sm'>
        <p>
          {removing
            ? t('This removes the manual balance and clears its usage history.')
            : t(
                'The supplier balance becomes the new opening balance. Debit and refund totals and recent changes will reset.'
              )}
        </p>
        {calibration.pending > 0 ? (
          <p className='font-medium text-amber-800 dark:text-amber-200'>
            {t(
              'This clears {{count}} pending price checks without deducting them.',
              { count: calibration.pending }
            )}
          </p>
        ) : null}
      </div>
    </ConfirmDialog>
  )
}
