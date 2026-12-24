import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Dialog } from '@/components/dialog'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { Switch } from '@/components/ui/switch'
import { ChannelCostInput } from '@/features/channels/components/drawers/channel-cost-rule'

import { useManualCalibration } from '../hooks/use-manual-calibration'
import { formatEditableNumber, parseOptionalNumber } from '../lib/format'
import type {
  UpstreamBalanceChannelConfig,
  UpstreamBalanceChannelView,
  UpstreamChannelProviderOverride,
} from '../types'
import {
  ManualCalibrationConfirm,
  ManualCalibrationOptions,
} from './manual-calibration'

interface ChannelConfigDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  channel: UpstreamBalanceChannelView | null
  siteName: string
  siteKey?: string
  officialProvider?: string
  onConfigureSiteBalance?: () => void
  isSaving: boolean
  onSave: (channelId: number, config: UpstreamBalanceChannelConfig) => void
}

export function ChannelConfigDialog(props: ChannelConfigDialogProps) {
  const { t } = useTranslation()
  const [providerOverride, setProviderOverride] =
    useState<UpstreamChannelProviderOverride>('')
  const calibration = useManualCalibration(
    props.open,
    props.channel,
    providerOverride === 'manual'
  )
  const hasManualBalance = calibration.current != null
  const [creditPrice, setCreditPrice] = useState<number>()
  const invalidCredit =
    creditPrice != null &&
    (!Number.isFinite(creditPrice) ||
      creditPrice < 0.000001 ||
      creditPrice > 100000000)
  const [referenceTotalCNY, setReferenceTotalCNY] = useState('')
  const [alertEnabled, setAlertEnabled] = useState(true)
  const [minBalanceCNY, setMinBalanceCNY] = useState('')
  const [minPercent, setMinPercent] = useState('')
  const [note, setNote] = useState('')

  useEffect(() => {
    if (!props.open || !props.channel) return
    const cfg = props.channel.config
    const override = hasManualBalance ? 'manual' : cfg.provider_override || ''
    setProviderOverride(
      props.officialProvider &&
        (override === 'new_api' || override === 'sub2api')
        ? ''
        : override
    )
    setCreditPrice(cfg.credit_per_request_cny ?? undefined)
    setReferenceTotalCNY(formatEditableNumber(cfg.reference_total_cny))
    setAlertEnabled(cfg.alert_enabled ?? true)
    setMinBalanceCNY(formatEditableNumber(cfg.min_balance_cny))
    setMinPercent(formatEditableNumber(cfg.min_percent))
    setNote(cfg.note || '')
  }, [props.open, props.channel, props.officialProvider, hasManualBalance])

  const save = () => {
    if (!props.channel || props.isSaving || invalidCredit) return
    props.onSave(props.channel.channel_id, {
      provider_override: providerOverride,
      credit_per_request_cny: creditPrice ?? null,
      ...calibration.fields,
      reference_total_cny: parseOptionalNumber(referenceTotalCNY),
      alert_enabled: alertEnabled,
      min_balance_cny: parseOptionalNumber(minBalanceCNY),
      min_percent: parseOptionalNumber(minPercent),
      note: note.trim(),
    })
  }

  return (
    <Dialog
      open={props.open}
      onOpenChange={props.onOpenChange}
      title={t('Configure Channel Balance Rules')}
      descriptionClassName='wrap-anywhere'
      description={
        props.channel
          ? `${props.siteName} / ${props.channel.channel_name} (#${props.channel.channel_id})`
          : undefined
      }
      footer={
        <div className='flex items-center justify-end gap-2'>
          <Button
            type='button'
            variant='outline'
            disabled={props.isSaving}
            onClick={() => props.onOpenChange(false)}
          >
            {t('Cancel')}
          </Button>
          <Button
            type='submit'
            form='upstream-balance-channel-config-form'
            disabled={props.isSaving || invalidCredit}
          >
            {props.isSaving ? t('Saving...') : t('Save')}
          </Button>
        </div>
      }
    >
      <form
        id='upstream-balance-channel-config-form'
        className='space-y-4'
        onSubmit={(event) => {
          event.preventDefault()
          if (invalidCredit) return
          if (calibration.needsConfirmation) calibration.setConfirming(true)
          else save()
        }}
      >
        {props.onConfigureSiteBalance && props.siteKey ? (
          <div className='flex flex-wrap items-center justify-between gap-2 border-b pb-3 text-xs'>
            <div className='min-w-0'>
              <span className='text-muted-foreground'>
                {t('Upstream source')}:{' '}
              </span>
              <span className='font-mono font-medium wrap-anywhere'>
                {props.officialProvider || props.siteKey}
              </span>
            </div>
            <Button
              type='button'
              size='xs'
              variant='outline'
              onClick={props.onConfigureSiteBalance}
            >
              {t('Configure upstream site balance')}
            </Button>
          </div>
        ) : null}

        <div className='grid grid-cols-1 gap-4 sm:grid-cols-2'>
          <div className='space-y-1.5'>
            <Label htmlFor='ub-ch-provider'>{t('Query method override')}</Label>
            <NativeSelect
              id='ub-ch-provider'
              value={providerOverride}
              onChange={(event) => {
                const next = event.target
                  .value as UpstreamChannelProviderOverride
                setProviderOverride(next)
                calibration.setValue(
                  next === 'manual'
                    ? formatEditableNumber(calibration.current)
                    : ''
                )
              }}
            >
              <NativeSelectOption value=''>
                {t('Inherit from site')}
              </NativeSelectOption>
              {!props.officialProvider ? (
                <>
                  <NativeSelectOption value='new_api'>
                    New API
                  </NativeSelectOption>
                  <NativeSelectOption value='sub2api'>
                    Sub2API
                  </NativeSelectOption>
                </>
              ) : null}
              <NativeSelectOption value='manual'>
                {t('Manual balance')}
              </NativeSelectOption>
              <NativeSelectOption value='ignore'>
                {t('Ignore this channel')}
              </NativeSelectOption>
            </NativeSelect>
          </div>

          <div className='space-y-1.5'>
            <Label htmlFor='ub-ch-ref-total'>
              {t('Reference budget total (CNY ¥)')}
            </Label>
            <Input
              id='ub-ch-ref-total'
              type='number'
              min={0}
              step='0.01'
              placeholder={t('Optional, overrides upstream limit')}
              value={referenceTotalCNY}
              onChange={(event) => setReferenceTotalCNY(event.target.value)}
            />
          </div>
        </div>

        {providerOverride !== 'ignore' ? (
          <div className='flat-section space-y-1.5'>
            <div className='flex flex-wrap items-center justify-between gap-2'>
              <Label htmlFor='ub-ch-manual-balance'>
                {t('Manual channel balance (CNY ¥)')}
              </Label>
              {providerOverride === 'manual' ? (
                <Badge variant='secondary' className='text-[11px]'>
                  {t('Manual mode active')}
                </Badge>
              ) : null}
            </div>
            <Input
              id='ub-ch-manual-balance'
              type='number'
              min={0}
              max={100000000}
              step='any'
              required={providerOverride === 'manual'}
              placeholder={
                providerOverride === 'manual' || props.officialProvider
                  ? t('e.g. 100.00')
                  : t('Leave blank to follow site or auto query')
              }
              value={calibration.value}
              onChange={(event) => {
                const nextValue = event.target.value
                calibration.setValue(nextValue)
                if (nextValue.trim() && providerOverride !== 'manual') {
                  setProviderOverride('manual')
                }
              }}
            />
            <p className='text-muted-foreground text-xs'>
              {t(
                'For channels whose balance cannot be queried automatically. Deducts automatically by channel procurement cost rules, pauses routing at zero, and recalibrates when edited. Leave blank if this channel shares its upstream site balance.'
              )}
            </p>
            <ManualCalibrationOptions calibration={calibration} />
          </div>
        ) : null}

        <div className='flat-section space-y-1.5'>
          <Label className='grid gap-1.5'>
            {t('Gift credit per request (CNY ¥)')}
            <ChannelCostInput
              label={t('Gift credit per request (CNY ¥)')}
              max={100000000}
              value={creditPrice ?? ''}
              invalid={invalidCredit}
              onChange={setCreditPrice}
            />
          </Label>
          {invalidCredit ? (
            <p className='text-destructive text-xs' role='alert'>
              {t(
                'Credit per request must be greater than 0 and no more than 100000000'
              )}
            </p>
          ) : null}
          <p className='text-muted-foreground text-xs'>
            {t(
              'Only applies when procurement is marked free, including shared site balances. Enter the actual credit used per request (minimum ¥0.000001).'
            )}
          </p>
          <p className='text-muted-foreground text-xs'>
            {t(
              'If blank, direct official channels try to estimate credit from the official reference price and actual usage, never the selling price.'
            )}
          </p>
        </div>

        <div className='flat-section flex items-center justify-between'>
          <div className='space-y-0.5 pe-4'>
            <Label htmlFor='ub-ch-alert-enabled'>
              {t('Enable independent channel alert')}
            </Label>
            <p className='text-muted-foreground text-xs'>
              {t(
                'Applies only when this channel has its own quota or subscription limit. Unlimited keys follow the site alert.'
              )}
            </p>
          </div>
          <Switch
            id='ub-ch-alert-enabled'
            checked={alertEnabled}
            onCheckedChange={setAlertEnabled}
          />
        </div>

        <div className='grid grid-cols-1 gap-4 sm:grid-cols-2'>
          <div className='space-y-1.5'>
            <Label htmlFor='ub-ch-min-cny'>
              {t('Min balance threshold (CNY ¥)')}
            </Label>
            <Input
              id='ub-ch-min-cny'
              type='number'
              min={0}
              step='0.01'
              placeholder={t('Inherit global default')}
              value={minBalanceCNY}
              onChange={(event) => setMinBalanceCNY(event.target.value)}
            />
          </div>

          <div className='space-y-1.5'>
            <Label htmlFor='ub-ch-min-pct'>
              {t('Min remaining percentage (%)')}
            </Label>
            <Input
              id='ub-ch-min-pct'
              type='number'
              min={0}
              max={100}
              step='0.1'
              placeholder={t('Inherit global default')}
              value={minPercent}
              onChange={(event) => setMinPercent(event.target.value)}
            />
          </div>
        </div>

        <div className='space-y-1.5'>
          <Label htmlFor='ub-ch-note'>{t('Note')}</Label>
          <Input
            id='ub-ch-note'
            value={note}
            placeholder={t('Optional memo for this channel')}
            onChange={(event) => setNote(event.target.value)}
          />
        </div>
      </form>
      <ManualCalibrationConfirm
        calibration={calibration}
        targetName={
          props.channel
            ? `${props.channel.channel_name} (#${props.channel.channel_id})`
            : ''
        }
        isSaving={props.isSaving}
        onConfirm={save}
      />
    </Dialog>
  )
}
