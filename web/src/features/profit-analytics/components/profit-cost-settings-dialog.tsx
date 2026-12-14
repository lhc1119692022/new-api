import { Plus, Trash2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Dialog } from '@/components/dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { Switch } from '@/components/ui/switch'

import { formatEditableDecimal } from '../lib/cost-calc'
import type { ProfitAnalyticsSetting, ProfitFixedCostItem } from '../types'

interface ProfitCostSettingsDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  settings: ProfitAnalyticsSetting | undefined
  symbol: string
  isSaving: boolean
  onSave: (payload: ProfitAnalyticsSetting) => Promise<void>
}

interface FeeRateDraftRow {
  id: string
  method: string
  ratePercentText: string
}

interface FixedCostDraftRow {
  id: string
  name: string
  category: ProfitFixedCostItem['category']
  monthlyCostText: string
  enabled: boolean
  note: string
}

export function ProfitCostSettingsDialog(props: ProfitCostSettingsDialogProps) {
  const { t } = useTranslation()
  const [excludeAdminUsers, setExcludeAdminUsers] = useState(true)
  const [defaultPaymentFeePct, setDefaultPaymentFeePct] = useState('0')
  const [feeRows, setFeeRows] = useState<FeeRateDraftRow[]>([])
  const [fixedRows, setFixedRows] = useState<FixedCostDraftRow[]>([])
  const [validationError, setValidationError] = useState('')
  const [initialized, setInitialized] = useState(false)

  useEffect(() => {
    if (!props.open) {
      setInitialized(false)
      return
    }
    if (initialized || !props.settings) return
    setInitialized(true)
    setValidationError('')
    setExcludeAdminUsers(props.settings.exclude_admin_users ?? true)
    setDefaultPaymentFeePct(
      formatEditableDecimal(props.settings.payment_fee_rate * 100, 2)
    )

    const methodEntries = Object.entries(props.settings.payment_fee_rates ?? {})
    setFeeRows(
      methodEntries.map(([method, rate], index) => ({
        id: `fee-${index}-${method}`,
        method,
        ratePercentText: String(Math.round(rate * 10000) / 100),
      }))
    )

    setFixedRows(
      (props.settings.extra_fixed_costs ?? []).map((item, idx) => ({
        id: item.id || `cost-${idx + 1}`,
        name: item.name,
        category: item.category || 'other',
        monthlyCostText: String(item.monthly_cost),
        enabled: item.enabled,
        note: item.note ?? '',
      }))
    )
  }, [initialized, props.open, props.settings])

  const handleSave = async () => {
    if (!props.settings) return
    setValidationError('')
    const defaultFeePct = Number(defaultPaymentFeePct)
    if (
      !Number.isFinite(defaultFeePct) ||
      defaultFeePct < 0 ||
      defaultFeePct > 100
    ) {
      setValidationError(t('Payment fee rate must be between 0% and 100%'))
      return
    }

    const paymentFeeRates: Record<string, number> = {}
    for (const row of feeRows) {
      const method = row.method.trim().toLowerCase()
      if (!method) continue
      const pct = Number(row.ratePercentText)
      if (!Number.isFinite(pct) || pct < 0 || pct > 100) {
        setValidationError(t('Payment fee rate must be between 0% and 100%'))
        return
      }
      paymentFeeRates[method] = Math.round(pct * 100) / 10000
    }

    const extraFixedCosts: ProfitFixedCostItem[] = []
    for (const row of fixedRows) {
      const name = row.name.trim()
      if (!name) continue
      const cost = Number(row.monthlyCostText)
      if (!Number.isFinite(cost) || cost < 0) {
        setValidationError(t('Monthly fixed cost must be non-negative'))
        return
      }
      extraFixedCosts.push({
        id: row.id,
        name,
        category: row.category,
        monthly_cost: cost,
        enabled: row.enabled,
        note: row.note.trim(),
      })
    }

    await props.onSave({
      ...props.settings,
      exclude_admin_users: excludeAdminUsers,
      payment_fee_rate: Math.round(defaultFeePct * 100) / 10000,
      payment_fee_rates: paymentFeeRates,
      extra_fixed_costs: extraFixedCosts,
    })
  }

  return (
    <Dialog
      open={props.open}
      onOpenChange={props.onOpenChange}
      title={t('Operating costs & fees')}
      contentClassName='sm:max-w-3xl'
      bodyClassName='max-h-[70vh] overflow-y-auto space-y-6 pr-1'
      footer={
        <div className='flex w-full items-center justify-between gap-2'>
          <span className='text-destructive text-xs'>{validationError}</span>
          <div className='flex items-center gap-2'>
            <Button
              type='button'
              variant='outline'
              onClick={() => props.onOpenChange(false)}
              disabled={props.isSaving}
            >
              {t('Cancel')}
            </Button>
            <Button
              type='button'
              onClick={() => void handleSave()}
              disabled={props.isSaving || !initialized}
            >
              {props.isSaving ? t('Saving...') : t('Save settings')}
            </Button>
          </div>
        </div>
      }
    >
      <div className='space-y-2.5'>
        <div className='flex items-center justify-between'>
          <div>
            <h4 className='text-sm font-medium'>
              {t('Platform fixed operating costs')}
            </h4>
            <p className='text-muted-foreground text-xs'>
              {t(
                'Monthly servers, bandwidth, OSS storage, or pool subscriptions amortized across the selected range.'
              )}
            </p>
          </div>
          <Button
            type='button'
            variant='outline'
            size='sm'
            onClick={() =>
              setFixedRows((prev) => [
                ...prev,
                {
                  id: `cost-${Date.now()}`,
                  name: '',
                  category: 'server',
                  monthlyCostText: '0',
                  enabled: true,
                  note: '',
                },
              ])
            }
          >
            <Plus className='mr-1 h-3.5 w-3.5' />
            {t('Add fixed cost')}
          </Button>
        </div>
        {fixedRows.length > 0 && (
          <div className='space-y-2'>
            {fixedRows.map((row) => (
              <div
                key={row.id}
                className='grid gap-2 rounded-md border p-2.5 sm:grid-cols-12 sm:items-center'
              >
                <div className='sm:col-span-4'>
                  <Input
                    placeholder={t('Cost item name')}
                    value={row.name}
                    onChange={(event) => {
                      const val = event.target.value
                      setFixedRows((prev) =>
                        prev.map((item) =>
                          item.id === row.id ? { ...item, name: val } : item
                        )
                      )
                    }}
                  />
                </div>
                <div className='sm:col-span-3'>
                  <NativeSelect
                    value={row.category}
                    onChange={(event) => {
                      const val = event.target
                        .value as ProfitFixedCostItem['category']
                      setFixedRows((prev) =>
                        prev.map((item) =>
                          item.id === row.id ? { ...item, category: val } : item
                        )
                      )
                    }}
                  >
                    <NativeSelectOption value='server'>
                      {t('Server & network')}
                    </NativeSelectOption>
                    <NativeSelectOption value='media'>
                      {t('Media storage / CDN')}
                    </NativeSelectOption>
                    <NativeSelectOption value='account_pool'>
                      {t('Account pool')}
                    </NativeSelectOption>
                    <NativeSelectOption value='other'>
                      {t('Other')}
                    </NativeSelectOption>
                  </NativeSelect>
                </div>
                <div className='sm:col-span-3'>
                  <Input
                    type='number'
                    min={0}
                    step='1'
                    placeholder={`${t('Monthly cost')} (${props.symbol})`}
                    value={row.monthlyCostText}
                    onChange={(event) => {
                      const val = event.target.value
                      setFixedRows((prev) =>
                        prev.map((item) =>
                          item.id === row.id
                            ? { ...item, monthlyCostText: val }
                            : item
                        )
                      )
                    }}
                  />
                </div>
                <div className='flex items-center justify-end gap-2 sm:col-span-2'>
                  <Switch
                    checked={row.enabled}
                    onCheckedChange={(checked) =>
                      setFixedRows((prev) =>
                        prev.map((item) =>
                          item.id === row.id
                            ? { ...item, enabled: checked }
                            : item
                        )
                      )
                    }
                  />
                  <Button
                    type='button'
                    variant='ghost'
                    size='icon-sm'
                    aria-label={t('Delete')}
                    onClick={() =>
                      setFixedRows((prev) =>
                        prev.filter((item) => item.id !== row.id)
                      )
                    }
                  >
                    <Trash2 className='h-4 w-4' />
                  </Button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className='space-y-1.5'>
        <Label htmlFor='profit-default-payment-fee'>
          {t('Default payment gateway fee (%)')}
        </Label>
        <Input
          id='profit-default-payment-fee'
          type='number'
          min={0}
          max={100}
          step='0.01'
          value={defaultPaymentFeePct}
          onChange={(event) => setDefaultPaymentFeePct(event.target.value)}
        />
        <p className='text-muted-foreground text-xs'>
          {t(
            'Deducted from external cash revenue. Wallet balance redemptions are excluded.'
          )}
        </p>
      </div>
      <div className='space-y-2.5'>
        <div className='flex items-center justify-between'>
          <div>
            <h4 className='text-sm font-medium'>
              {t('Per-payment-method fee overrides')}
            </h4>
            <p className='text-muted-foreground text-xs'>
              {t(
                'Optional overrides by payment method code (e.g. alipay, wxpay, stripe, creem, waffo).'
              )}
            </p>
          </div>
          <Button
            type='button'
            variant='outline'
            size='sm'
            onClick={() =>
              setFeeRows((prev) => [
                ...prev,
                {
                  id: `fee-${Date.now()}`,
                  method: '',
                  ratePercentText: defaultPaymentFeePct,
                },
              ])
            }
          >
            <Plus className='mr-1 h-3.5 w-3.5' />
            {t('Add fee rule')}
          </Button>
        </div>
        {feeRows.length > 0 && (
          <div className='space-y-2'>
            {feeRows.map((row) => (
              <div
                key={row.id}
                className='grid gap-2 rounded-md border p-2.5 sm:grid-cols-12 sm:items-center'
              >
                <div className='sm:col-span-6'>
                  <Input
                    placeholder={t('Payment method (e.g. alipay)')}
                    value={row.method}
                    onChange={(event) => {
                      const val = event.target.value
                      setFeeRows((prev) =>
                        prev.map((item) =>
                          item.id === row.id ? { ...item, method: val } : item
                        )
                      )
                    }}
                  />
                </div>
                <div className='sm:col-span-4'>
                  <Input
                    type='number'
                    min={0}
                    max={100}
                    step='0.01'
                    placeholder={t('Fee (%)')}
                    value={row.ratePercentText}
                    onChange={(event) => {
                      const val = event.target.value
                      setFeeRows((prev) =>
                        prev.map((item) =>
                          item.id === row.id
                            ? { ...item, ratePercentText: val }
                            : item
                        )
                      )
                    }}
                  />
                </div>
                <div className='flex justify-end sm:col-span-2'>
                  <Button
                    type='button'
                    variant='ghost'
                    size='icon-sm'
                    aria-label={t('Delete')}
                    onClick={() =>
                      setFeeRows((prev) =>
                        prev.filter((item) => item.id !== row.id)
                      )
                    }
                  >
                    <Trash2 className='h-4 w-4' />
                  </Button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
      <div className='flex items-start justify-between gap-4 rounded-md border p-3'>
        <div className='space-y-0.5'>
          <Label
            htmlFor='profit-exclude-admin-default'
            className='text-sm font-medium'
          >
            {t('Exclude admin accounts by default')}
          </Label>
          <p className='text-muted-foreground text-xs'>
            {t(
              'Exclude admin and super-admin test consumption, paid orders, redemptions, check-ins, and unspent balances from profit metrics.'
            )}
          </p>
        </div>
        <Switch
          id='profit-exclude-admin-default'
          checked={excludeAdminUsers}
          onCheckedChange={setExcludeAdminUsers}
        />
      </div>
    </Dialog>
  )
}
