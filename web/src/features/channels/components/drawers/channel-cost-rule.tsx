import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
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
  selectRef?: (control: HTMLSelectElement | null) => void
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
  const options: { value: CostMode; label: string }[] = [
    { value: 'auto', label: props.isChannel ? t('Auto') : t('Inherit') },
    { value: 'ratio', label: t('By ratio') },
    { value: 'per_request', label: t('Per request') },
    { value: 'per_output', label: t('Per output') },
    { value: 'per_second', label: t('Per second') },
    { value: 'exchange_rate', label: t('Exchange rate') },
    { value: 'free', label: t('No upstream cost') },
    { value: 'at_cost', label: t('At cost') },
  ]
  if (mode === 'unit_price') {
    options.push({ value: 'unit_price', label: t('Unit price ratio') })
  }
  if (mode === 'percent') {
    options.push({ value: 'percent', label: t('Cost %') })
  }

  function selectMode(next: CostMode) {
    if (next === mode) return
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
      <div
        className={
          props.isChannel
            ? 'grid min-w-0 gap-2'
            : 'flex flex-wrap items-center justify-between gap-2'
        }
      >
        <div className='min-w-0 flex-1 text-sm font-medium wrap-anywhere'>
          {props.scope}
          {props.source && (
            <p className='text-muted-foreground mt-1 text-xs font-normal whitespace-pre-line'>
              {props.source}
            </p>
          )}
        </div>
        {props.isChannel ? (
          <RadioGroup
            aria-label={props.scope}
            className='flex min-w-0 flex-wrap gap-1.5'
            value={mode}
            onValueChange={selectMode}
          >
            {options.map(({ value, label }) => (
              <RadioGroupItem
                key={value}
                value={value}
                nativeButton
                className='aspect-auto size-auto min-h-8 max-w-full cursor-pointer rounded-full px-3 py-1 text-center wrap-anywhere whitespace-normal after:hidden sm:px-2'
                render={(radioProps) => (
                  <Button
                    {...radioProps}
                    type='button'
                    size='sm'
                    variant={value === mode ? 'default' : 'outline'}
                  >
                    {label}
                  </Button>
                )}
              />
            ))}
          </RadioGroup>
        ) : (
          <NativeSelect
            ref={props.selectRef}
            aria-label={t('{{model}} cost mode', { model: props.scope })}
            value={mode}
            onChange={(event) => selectMode(event.target.value as CostMode)}
          >
            {options.map(({ value, label }) => (
              <NativeSelectOption key={value} value={value}>
                {label}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        )}
      </div>
      {inputs && (
        <div className='grid min-w-0 grid-cols-2 items-end gap-2'>{inputs}</div>
      )}
    </div>
  )
}
