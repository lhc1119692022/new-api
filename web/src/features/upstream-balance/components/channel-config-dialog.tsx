import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Dialog } from '@/components/dialog'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { Switch } from '@/components/ui/switch'
import { cn } from '@/lib/utils'

import { formatEditableNumber, parseOptionalNumber } from '../lib/format'
import type {
  UpstreamBalanceChannelConfig,
  UpstreamBalanceChannelView,
  UpstreamChannelProviderOverride,
} from '../types'

interface ChannelConfigDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  channel: UpstreamBalanceChannelView | null
  siteName: string
  siteKey?: string
  officialProvider?: string
  onConfigureSiteBalance?: () => void
  isSaving: boolean
  onSave: (
    channelId: number,
    config: UpstreamBalanceChannelConfig
  ) => Promise<void>
}

export function ChannelConfigDialog(props: ChannelConfigDialogProps) {
  const { t } = useTranslation()
  const [providerOverride, setProviderOverride] =
    useState<UpstreamChannelProviderOverride>('')
  const [manualDebitCNY, setManualDebitCNY] = useState('')
  const [manualBalanceCNY, setManualBalanceCNY] = useState('')
  const [referenceTotalCNY, setReferenceTotalCNY] = useState('')
  const [alertEnabled, setAlertEnabled] = useState(true)
  const [minBalanceCNY, setMinBalanceCNY] = useState('')
  const [minPercent, setMinPercent] = useState('')
  const [note, setNote] = useState('')

  useEffect(() => {
    if (!props.open || !props.channel) return
    const cfg = props.channel.config
    const override = cfg.provider_override || ''
    setProviderOverride(
      props.officialProvider &&
        (override === 'new_api' || override === 'sub2api')
        ? ''
        : override
    )
    setManualBalanceCNY(formatEditableNumber(cfg.manual_balance_cny))
    setManualDebitCNY(formatEditableNumber(cfg.manual_debit_cny))
    setReferenceTotalCNY(formatEditableNumber(cfg.reference_total_cny))
    setAlertEnabled(cfg.alert_enabled ?? true)
    setMinBalanceCNY(formatEditableNumber(cfg.min_balance_cny))
    setMinPercent(formatEditableNumber(cfg.min_percent))
    setNote(cfg.note || '')
  }, [props.open, props.channel, props.officialProvider])

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!props.channel) return
    const parsedManualBalance = parseOptionalNumber(manualBalanceCNY)
    const resolvedOverride: UpstreamChannelProviderOverride =
      parsedManualBalance !== null && providerOverride !== 'ignore'
        ? 'manual'
        : providerOverride
    await props.onSave(props.channel.channel_id, {
      provider_override: resolvedOverride,
      manual_debit_cny:
        resolvedOverride === 'manual' && parsedManualBalance !== null
          ? parseOptionalNumber(manualDebitCNY)
          : null,
      manual_balance_cny:
        resolvedOverride === 'manual' ? parsedManualBalance : null,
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
            disabled={props.isSaving}
          >
            {props.isSaving ? t('Saving...') : t('Save')}
          </Button>
        </div>
      }
    >
      <form
        id='upstream-balance-channel-config-form'
        className='space-y-4'
        onSubmit={handleSubmit}
      >
        {props.onConfigureSiteBalance && props.siteKey ? (
          <div className='bg-muted/30 flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2 text-xs'>
            <div className='min-w-0'>
              <span className='text-muted-foreground'>
                {t('Upstream source')}:{' '}
              </span>
              <span className='font-mono font-medium'>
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
                if (next !== 'manual') setManualBalanceCNY('')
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
          <div
            className={cn(
              'space-y-1.5 rounded-lg border p-3',
              providerOverride === 'manual'
                ? 'border-primary/40 bg-primary/5'
                : 'bg-muted/30'
            )}
          >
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
              step='any'
              required={providerOverride === 'manual'}
              placeholder={
                providerOverride === 'manual' || props.officialProvider
                  ? t('e.g. 100.00')
                  : t('Leave blank to follow site or auto query')
              }
              value={manualBalanceCNY}
              onChange={(event) => {
                const nextValue = event.target.value
                setManualBalanceCNY(nextValue)
                if (nextValue.trim() && providerOverride !== 'manual') {
                  setProviderOverride('manual')
                }
              }}
            />
            <p className='text-muted-foreground text-xs'>
              {t(
                'For channels whose balance cannot be queried automatically. Leave blank if this channel shares its upstream site balance.'
              )}
            </p>
            {manualBalanceCNY.trim() && (
              <div className='space-y-1.5 pt-2'>
                <Label htmlFor='ub-ch-manual-debit'>
                  {t('Budget per attempt (CNY ¥)')}
                </Label>
                <Input
                  id='ub-ch-manual-debit'
                  type='number'
                  min='0.000001'
                  max='100000000'
                  step='0.000001'
                  value={manualDebitCNY}
                  onChange={(event) => setManualDebitCNY(event.target.value)}
                  placeholder={t('Leave blank for monitoring only')}
                />
                <p className='text-muted-foreground text-xs'>
                  {manualDebitCNY.trim()
                    ? t(
                        'The balance becomes a cumulative limit. Each attempt, including failures and retries, uses this amount. Routing stops before the next attempt exceeds the limit. Raise the limit to add funds.'
                      )
                    : t(
                        'Monitoring only. Set a maximum amount per attempt to enable automatic cutoff.'
                      )}
                </p>
              </div>
            )}
          </div>
        ) : null}

        <div className='flex items-center justify-between rounded-lg border p-3'>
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
    </Dialog>
  )
}
