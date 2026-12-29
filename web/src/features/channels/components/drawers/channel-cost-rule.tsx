import { useState } from 'react'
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
  referenceCostLabel,
  usesChannelRatio,
  validChannelCostRule,
} from '../../lib/channel-cost'

interface CostInputProps {
  label: string
  scope?: string
  value: string | number
  invalid?: boolean
  max?: number
  onChange: (value: number | undefined) => void
}

export function ChannelCostInput(props: CostInputProps) {
  const { t } = useTranslation()
  const [draft, setDraft] = useState<string>()
  return (
    <Input
      type='number'
      inputMode='decimal'
      step='any'
      min={0}
      max={props.max}
      aria-invalid={props.invalid}
      aria-label={
        props.scope
          ? t('{{model}} {{field}}', { model: props.scope, field: props.label })
          : props.label
      }
      value={draft ?? props.value}
      onChange={(event) => {
        // Keep fractional zeros in the editor while previews and validation use numbers.
        const raw = event.currentTarget.value
        setDraft(raw)
        props.onChange(raw === '' ? undefined : Number(raw))
      }}
      onBlur={() => setDraft(undefined)}
    />
  )
}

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
  const mode = costMode(props.rule, props.isChannel)
  const invalid =
    props.showErrors && !validChannelCostRule(props.rule, props.isChannel)
  const rule = props.rule ?? { monthly_fixed_cost: 0, note: '' }
  const options: { value: CostMode; label: string }[] = [
    ...(props.isChannel
      ? []
      : [{ value: 'inherit' as const, label: t('Inherit') }]),
    { value: 'ratio', label: t('By ratio diff') },
    { value: 'per_request', label: t('Per request') },
    { value: 'per_output', label: t('Per output') },
    { value: 'per_second', label: t('Per second') },
    { value: 'exchange_rate', label: t('Exchange rate') },
    { value: 'free', label: t('No upstream cost') },
    { value: 'at_cost', label: t('At cost') },
  ]
  if (mode === 'per_1k_chars') {
    options.push({ value: mode, label: t('Per 1,000 characters') })
  }
  if (mode === 'unit_price') {
    options.push({ value: 'unit_price', label: t('Unit price ratio') })
  }
  if (mode === 'percent') {
    options.push({ value: 'percent', label: t('Cost %') })
  }

  function selectMode(next: CostMode) {
    if (next === mode) return
    if (next === 'inherit') {
      props.onChange(undefined)
      return
    }
    const base = {
      monthly_fixed_cost: rule.monthly_fixed_cost,
      note: rule.note,
    }
    if (next === 'ratio' && props.isChannel) {
      props.onChange(base)
      return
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
        <ChannelCostInput
          scope={props.scope}
          label={label}
          invalid={invalid}
          value={current == null ? '' : formatEditableDecimal(current * scale)}
          onChange={(value) => {
            props.onChange({
              ...rule,
              // Legacy percentages infer the mode from the amount, even while clearing it.
              pricing_mode: mode === 'percent' ? mode : rule.pricing_mode,
              [field]: value == null ? undefined : value / scale,
            })
          }}
        />
      </Label>
    )
  }

  let inputs = null
  if (rule.image_rates) {
    inputs = Object.entries(rule.image_rates).map(([tier, value]) => {
      const reference = referenceCostLabel(tier)
      const label = reference ? t(reference) : `${tier} · ${t('Cost per output')}`
      return (
        <Label key={tier} className='grid min-w-0 gap-1 text-xs'>
          {label}
          <ChannelCostInput
            scope={props.scope}
            label={label}
            value={formatEditableDecimal(value)}
            invalid={invalid && value <= 0}
            onChange={(next) =>
              props.onChange({
                ...rule,
                image_rates: { ...rule.image_rates, [tier]: next ?? 0 },
              })
            }
          />
        </Label>
      )
    })
  } else if (rule.video_rates) {
    inputs = Object.entries(rule.video_rates).flatMap(([tier, rate]) => {
      const labels = {
        price:
          mode === 'per_request' ? t('Cost per request') : t('Cost per second'),
        input_second: t('Input video / s'),
        upload_gb: t('Upload / GB'),
        extra_image: t('Additional image'),
        with_reference: t('With reference video'),
      }
      return (Object.keys(labels) as (keyof typeof labels)[]).map((field) => {
        const value = rate[field]
        if (value == null) return null
        const label = `${tier === 'input' ? t('Input media') : tier} · ${labels[field]}`
        return (
          <Label key={label} className='grid min-w-0 gap-1 text-xs'>
            {label}
            <ChannelCostInput
              scope={props.scope}
              label={label}
              invalid={invalid && value <= 0}
              value={formatEditableDecimal(value)}
              onChange={(next) =>
                props.onChange({
                  ...rule,
                  video_rates: {
                    ...rule.video_rates,
                    [tier]: { ...rate, [field]: next ?? 0 },
                  },
                })
              }
            />
          </Label>
        )
      })
    })
  } else if (mode === 'per_request') {
    inputs = input('upstream_value', t('Cost per request'))
  } else if (mode === 'per_1k_chars') {
    inputs = input('upstream_value', t('Cost per 1,000 characters'))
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
  } else if (mode === 'ratio' && !usesChannelRatio(rule, props.isChannel)) {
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
        <div key={mode} className='grid min-w-0 grid-cols-2 items-end gap-2'>
          {inputs}
        </div>
      )}
    </div>
  )
}
