import { useTranslation } from 'react-i18next'

import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { formatEditableDecimal } from '@/features/profit-analytics/lib/cost-calc'
import type { ProfitChannelCostConfig } from '@/features/profit-analytics/types'
import { cn } from '@/lib/utils'

import {
  costMode,
  type CostMode,
  usesChannelRatio,
  validChannelCostRule,
} from '../../lib/channel-cost'

interface RuleProps {
  scope: string
  source?: string
  isChannel?: boolean
  channelRatio?: number
  rule?: ProfitChannelCostConfig
  showErrors: boolean
  onChange: (rule?: ProfitChannelCostConfig) => void
}

export function ChannelCostRule(props: RuleProps) {
  const { t } = useTranslation()
  const mode = costMode(props.rule)
  const invalid = props.showErrors && !validChannelCostRule(props.rule)
  const rule = props.rule ?? { monthly_fixed_cost: 0, note: '' }

  function selectMode(next: CostMode) {
    if (next === 'auto') {
      props.onChange(undefined)
      return
    }
    const base = {
      monthly_fixed_cost: rule.monthly_fixed_cost,
      note: rule.note,
    }
    if (next === 'at_cost') {
      props.onChange({ ...base, cost_ratio: 1 })
      return
    }
    props.onChange({
      ...base,
      pricing_mode: next,
      upstream_value: next === 'ratio' ? props.channelRatio : undefined,
    })
  }

  function input(
    field: 'upstream_value' | 'platform_value' | 'cost_ratio',
    label: string
  ) {
    const current = rule[field]
    const scale = field === 'cost_ratio' ? 100 : 1
    return (
      <Label className='grid min-w-0 gap-1 text-xs'>
        {label}
        <Input
          type='number'
          step='any'
          min={0}
          aria-invalid={invalid}
          aria-label={t('{{model}} {{field}}', {
            model: props.scope,
            field: label,
          })}
          value={current == null ? '' : formatEditableDecimal(current * scale)}
          onChange={(event) => {
            const value = event.target.value
            props.onChange({
              ...rule,
              [field]: value === '' ? undefined : Number(value) / scale,
            })
          }}
        />
      </Label>
    )
  }

  let inputs = null
  if (mode === 'per_request') {
    inputs = input('upstream_value', t('Cost per request'))
  } else if (mode === 'per_output') {
    inputs = input('upstream_value', t('Cost per output'))
  } else if (mode === 'per_second') {
    inputs = input('upstream_value', t('Cost per second'))
  } else if (mode === 'exchange_rate' || mode === 'unit_price') {
    const exchange = mode === 'exchange_rate'
    inputs = (
      <>
        {input(
          'upstream_value',
          exchange ? t('Upstream exchange rate') : t('Upstream unit price')
        )}
        {input(
          'platform_value',
          exchange ? t('Selling exchange rate') : t('My unit price')
        )}
      </>
    )
  } else if (mode === 'ratio' && !usesChannelRatio(rule)) {
    inputs = (
      <>
        {input('upstream_value', t('Upstream ratio'))}
        {input('platform_value', t('My ratio'))}
      </>
    )
  } else if (mode === 'ratio' && !props.isChannel) {
    inputs = input('upstream_value', t('Upstream ratio'))
  } else if (mode === 'percent') {
    inputs = input('cost_ratio', t('Cost %'))
  }

  return (
    <div
      className={cn(
        'grid min-w-0 gap-2',
        invalid && 'border-destructive border-l-2 pl-2'
      )}
    >
      <div className='flex flex-wrap items-center justify-between gap-2'>
        <div className='min-w-0 flex-1 text-sm font-medium wrap-anywhere'>
          {props.scope}
          {props.source && (
            <p className='text-muted-foreground mt-1 text-xs font-normal whitespace-pre-line'>
              {props.source}
            </p>
          )}
        </div>
        <NativeSelect
          aria-label={
            props.isChannel
              ? t('Channel cost mode')
              : t('{{model}} cost mode', { model: props.scope })
          }
          value={mode}
          onChange={(event) => selectMode(event.target.value as CostMode)}
        >
          <NativeSelectOption value='auto'>
            {props.isChannel ? t('Auto') : t('Inherit')}
          </NativeSelectOption>
          <NativeSelectOption value='ratio'>{t('By ratio')}</NativeSelectOption>
          <NativeSelectOption value='per_request'>
            {t('Per request')}
          </NativeSelectOption>
          <NativeSelectOption value='per_output'>
            {t('Per output')}
          </NativeSelectOption>
          <NativeSelectOption value='per_second'>
            {t('Per second')}
          </NativeSelectOption>
          <NativeSelectOption value='exchange_rate'>
            {t('Exchange rate')}
          </NativeSelectOption>
          <NativeSelectOption value='free'>
            {t('No upstream cost')}
          </NativeSelectOption>
          <NativeSelectOption value='at_cost'>
            {t('At cost')}
          </NativeSelectOption>
          {mode === 'unit_price' && (
            <NativeSelectOption value='unit_price'>
              {t('Unit price ratio')}
            </NativeSelectOption>
          )}
          {mode === 'percent' && (
            <NativeSelectOption value='percent'>
              {t('Cost %')}
            </NativeSelectOption>
          )}
        </NativeSelect>
      </div>
      {inputs && (
        <div className='grid min-w-0 grid-cols-2 items-end gap-2'>{inputs}</div>
      )}
    </div>
  )
}
