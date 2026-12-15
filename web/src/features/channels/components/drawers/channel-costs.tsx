import { ChevronDown, ChevronRight } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible'
import { FormItem, FormMessage } from '@/components/ui/form'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { formatEditableDecimal } from '@/features/profit-analytics/lib/cost-calc'
import type {
  ProfitChannelCostConfig,
  ProfitRouteCost,
} from '@/features/profit-analytics/types'
import { toIntlLocale } from '@/i18n/languages'
import { formatQuotedAmount, getCurrencyDisplay } from '@/lib/currency'
import { formatNumber } from '@/lib/format'

import {
  costMode,
  ruleForRoute,
  validChannelCostRule,
} from '../../lib/channel-cost'
import { formatChannelRatio } from '../../lib/channel-ratio'
import type {
  ChannelProfitCost,
  ChannelPriceList,
  UpstreamModelPrice,
} from '../../types'
import { ChannelCostRule } from './channel-cost-rule'

interface Props {
  channelId: number | null
  saved?: ChannelProfitCost
  draft?: ChannelProfitCost
  prices?: ChannelPriceList
  priceStatus: 'idle' | 'loading' | 'success' | 'error'
  models: string[]
  groups: string[]
  sellingRatios?: Record<string, number>
  channelRatio?: number
  disabled: boolean
  showErrors: boolean
  onChange: (draft: ChannelProfitCost) => void
}

export function ChannelCosts(props: Props) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const [selectedGroup, setSelectedGroup] = useState('')
  const focusRule = useRef<string | null>(null)
  const [search, setSearch] = useState('')
  const [pendingFilter, setPendingFilter] = useState<Set<string> | null>(null)
  const [limit, setLimit] = useState(20)
  const { meta } = getCurrencyDisplay()
  const symbol = meta.kind === 'tokens' ? '$' : meta.symbol
  const unitLabels = {
    per_request: t('Per request'),
    per_output: t('Per output'),
    per_second: t('Per second'),
  }
  const rule = props.draft?.default_rule ??
    props.saved?.default_rule ?? { monthly_fixed_cost: 0, note: '' }
  const overrides = props.draft?.overrides ?? props.saved?.overrides ?? []
  const shared = props.saved?.shared_rules ?? []
  const prices = props.prices?.upstream_prices ?? {}
  const unsupported = new Set(props.prices?.unsupported_models)
  const groups = [
    ...new Set([
      ...props.groups,
      ...overrides.map((item) => item.use_group).filter(Boolean),
    ]),
  ]
  const group = groups.includes(selectedGroup) ? selectedGroup : ''
  const currentGroups = group ? [group] : props.groups
  const models = [
    ...new Set([
      ...props.models,
      ...overrides.map((item) => item.model_name).filter(Boolean),
    ]),
  ]
  const automatic = costMode(rule) === 'auto'

  const invalid =
    props.showErrors && overrides.find((item) => !validChannelCostRule(item))
  useEffect(() => {
    if (!invalid) return
    setSelectedGroup(invalid.use_group)
    if (models.length > 8) setSearch(invalid.model_name)
    setPendingFilter(null)
  }, [invalid, models.length])

  function override(model: string) {
    return overrides.find(
      (item) => item.model_name === model && item.use_group === group
    )
  }
  function updateOverride(model: string, next?: ProfitChannelCostConfig) {
    const updated = overrides.filter(
      (item) => item.model_name !== model || item.use_group !== group
    )
    if (next) {
      updated.push({
        ...next,
        channel_id: props.channelId ?? 0,
        model_name: model,
        use_group: group,
      })
    }
    props.onChange({ default_rule: rule, overrides: updated })
  }
  function usd(value: number) {
    return formatQuotedAmount(value, 'USD', {
      locale,
      digitsSmall: 6,
      digitsLarge: 6,
    })
  }
  function tokenPrice(price: UpstreamModelPrice, multiplier: number) {
    // Upstream model ratios are quoted against USD 2 per million input tokens.
    const input = price.upstream_value * multiplier * 2
    const output =
      price.completion_ratio == null ? '—' : usd(input * price.completion_ratio)
    return t('Input {{input}} · Output {{output}} / 1M tokens', {
      input: usd(input),
      output,
    })
  }
  function priceText(price: UpstreamModelPrice) {
    const multiplier = props.channelRatio
    const value = price.upstream_value
    if (price.pricing_mode === 'ratio') {
      const base = formatChannelRatio(value, locale)
      if (multiplier == null) return base
      const rate = `${base} · ${tokenPrice(price, multiplier)}`
      if (!price.long_context || !price.above_tokens) return rate
      return `${rate}\n${t('Above {{count}} tokens', { count: formatNumber(price.above_tokens, locale) })} · ${tokenPrice(price.long_context, multiplier)}`
    }
    return `${usd(value)} · ${unitLabels[price.pricing_mode]}`
  }
  function ruleText(applied: ProfitChannelCostConfig) {
    const mode = costMode(applied)
    if (!validChannelCostRule(applied)) return t('Price pending')
    switch (mode) {
      case 'free':
        return t('No upstream cost')
      case 'at_cost':
        return t('At cost')
      case 'ratio': {
        const buy = formatChannelRatio(applied.upstream_value, locale)
        const sell = formatChannelRatio(applied.platform_value, locale)
        return `${t('By ratio')} · ${sell ? `${buy} / ${sell}` : buy}`
      }
      case 'per_request':
      case 'per_output':
      case 'per_second':
        return `${unitLabels[mode]} · ${symbol}${formatEditableDecimal(applied.upstream_value)}`
      case 'exchange_rate':
      case 'unit_price': {
        const label =
          mode === 'exchange_rate' ? t('Exchange rate') : t('Unit price ratio')
        return `${label} · ${formatEditableDecimal(applied.upstream_value)} / ${formatEditableDecimal(applied.platform_value)}`
      }
      case 'percent':
        return `${formatEditableDecimal((applied.cost_ratio ?? 0) * 100)}%`
      default:
        return t('Auto')
    }
  }

  function selectGroup(name: string, model?: string) {
    focusRule.current = model ?? null
    setSelectedGroup(name)
    setPendingFilter(null)
    if (model === undefined) setLimit(20)
  }

  function focusOnSwitch(model: string) {
    return (control: HTMLSelectElement | null) => {
      if (control && focusRule.current === model) {
        focusRule.current = null
        control.focus()
      }
    }
  }

  function appliedRule(model: string, name: string) {
    return (
      ruleForRoute(overrides, model, name) ?? ruleForRoute(shared, model, name)
    )
  }

  // Group defaults appear once above the models. A model row shows only
  // its own effective group overrides, including existing shared rules.
  function groupPrices(model: string) {
    if (group) return null
    const rules = groups
      .map((name) => appliedRule(model, name))
      .filter((item): item is ProfitRouteCost =>
        Boolean(item?.use_group && item.model_name === model)
      )
    if (!rules.length) return null
    return (
      <div className='flex min-w-0 flex-wrap items-center gap-1.5'>
        {!model && (
          <span className='text-xs font-medium'>{t('Group default')}</span>
        )}
        {rules.map((item) => {
          const name = item.use_group
          const price = shared.includes(item)
            ? `${t('Shared rule')} · ${ruleText(item)}`
            : ruleText(item)
          return (
            <Button
              key={name}
              type='button'
              size='xs'
              variant='outline'
              className='h-auto max-w-full flex-wrap justify-start gap-x-1.5 gap-y-0 rounded-full px-2.5 py-1 text-left text-xs whitespace-normal'
              aria-label={t('View {{scope}} in {{group}} · {{price}}', {
                scope: model || t('Group default'),
                group: name,
                price,
              })}
              onClick={() => selectGroup(name, model)}
            >
              <span className='text-info wrap-anywhere'>{name}</span>
              <span className='wrap-anywhere tabular-nums'>{price}</span>
              <ChevronRight aria-hidden='true' />
            </Button>
          )
        })}
      </div>
    )
  }

  const rows = models.map((model) => {
    const routes = currentGroups.map((name) => ({
      name,
      rule: appliedRule(model, name),
    }))
    const automaticGroups = routes.filter((route) => automatic && !route.rule)
    const price =
      automaticGroups.length && Object.hasOwn(prices, model)
        ? prices[model]
        : undefined
    const pending = automaticGroups.some(({ name }) => {
      if (unsupported.has(model)) return true
      if (price) {
        return price.pricing_mode === 'ratio' && props.channelRatio == null
      }
      const sellingRatio = props.sellingRatios?.[name]
      return (
        props.channelRatio == null ||
        !sellingRatio ||
        props.channelRatio === sellingRatio ||
        props.channelRatio > sellingRatio * 10
      )
    })
    return {
      model,
      pending,
      price,
      automaticGroups,
      specificGroups: routes.filter((route) => route.rule?.use_group).length,
    }
  })
  function basePrice(row: (typeof rows)[number]) {
    const { model, price, pending } = row
    const local = ruleForRoute(overrides, model, group)
    if (local) {
      return local === override(model)
        ? ''
        : `${t('Inherit')} · ${ruleText(local)}`
    }
    const inherited = ruleForRoute(shared, model, group)
    if (inherited) return `${t('Shared rule')} · ${ruleText(inherited)}`
    if (pending) return t('Price pending')
    if (!automatic) return ruleText(rule)
    if (!row.automaticGroups.length) return ''
    if (!price) return t('No upstream price. Estimated from group ratios.')
    const alias =
      price.upstream_model === model ? '' : `${price.upstream_model} · `
    return `${alias}${priceText(price)}`
  }
  function sourceFor(row: (typeof rows)[number]) {
    if (group || !row.specificGroups) return basePrice(row)
    if (row.specificGroups === currentGroups.length) return ''
    const price = basePrice(row)
    return price ? `${t('Other groups')} · ${price}` : ''
  }
  const pendingCount = rows.filter((row) => row.pending).length
  const foundCount = rows.filter((row) => row.price).length
  const showDiscovery = rows.some((row) => row.automaticGroups.length)
  const matching = currentGroups.filter(
    (name) =>
      props.channelRatio != null &&
      props.sellingRatios?.[name] === props.channelRatio &&
      rows.some(
        (row) =>
          row.pending &&
          row.automaticGroups.some((route) => route.name === name)
      )
  )
  const filtered = rows.filter(
    (row) =>
      (!pendingFilter || pendingFilter.has(row.model)) &&
      row.model.toLowerCase().includes(search.trim().toLowerCase())
  )
  return (
    <FormItem className='min-w-0 gap-3 border-t pt-3'>
      <fieldset className='min-w-0 space-y-3' disabled={props.disabled}>
        <ChannelCostRule
          scope={t('Upstream billing method')}
          isChannel
          rule={rule}
          showErrors={props.showErrors}
          channelRatio={props.channelRatio}
          onChange={(next) =>
            props.onChange({
              default_rule: next ?? {
                monthly_fixed_cost: rule.monthly_fixed_cost,
                note: rule.note,
              },
              overrides,
            })
          }
        />
        {models.length > 0 && (
          <>
            <div className='flex flex-wrap items-center justify-between gap-2'>
              <span className='text-sm font-medium'>{t('Model costs')}</span>
              <NativeSelect
                className='max-w-full'
                value={group}
                size='sm'
                aria-label={t('Cost by selling group')}
                onChange={(e) => selectGroup(e.target.value)}
              >
                <NativeSelectOption value=''>
                  {t('All groups')}
                </NativeSelectOption>
                {groups.map((name) => {
                  const count = overrides.filter(
                    (item) => item.use_group === name
                  ).length
                  return (
                    <NativeSelectOption key={name} value={name}>
                      {name}
                      {count ? ` · ${t('{{count}} overrides', { count })}` : ''}
                    </NativeSelectOption>
                  )
                })}
              </NativeSelect>
            </div>
            {group ? (
              <ChannelCostRule
                scope={t('Group default')}
                selectRef={focusOnSwitch('')}
                rule={override('')}
                showErrors={props.showErrors}
                channelRatio={props.channelRatio}
                onChange={(next) => updateOverride('', next)}
              />
            ) : (
              groupPrices('')
            )}
            <div className='flex flex-wrap items-center gap-1.5 empty:hidden'>
              {foundCount > 0 && (
                <Badge variant='secondary'>
                  {t('{{count}} model prices found', { count: foundCount })}
                </Badge>
              )}
              {(pendingCount > 0 || pendingFilter) && (
                <Button
                  type='button'
                  size='sm'
                  variant={pendingFilter ? 'secondary' : 'outline'}
                  aria-label={t('Show models that need prices')}
                  aria-pressed={Boolean(pendingFilter)}
                  onClick={() =>
                    setPendingFilter(
                      pendingFilter
                        ? null
                        : new Set(
                            rows
                              .filter((row) => row.pending)
                              .map((row) => row.model)
                          )
                    )
                  }
                >
                  {t('{{count}} need prices', { count: pendingCount })}
                </Button>
              )}
              {models.length > 8 && (
                <Input
                  type='search'
                  className='min-w-32 flex-1'
                  aria-label={t('Search models')}
                  placeholder={t('Search models')}
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
              )}
            </div>
            {showDiscovery && props.priceStatus === 'loading' && (
              <p role='status' className='text-muted-foreground text-xs'>
                {t('Checking upstream prices…')}
              </p>
            )}
            {showDiscovery && props.priceStatus === 'error' && (
              <p
                role='status'
                className='text-xs text-amber-700 dark:text-amber-400'
              >
                {foundCount
                  ? t('Price lookup failed. Saved prices still apply.')
                  : t('Price lookup failed')}
              </p>
            )}
            {pendingCount > 0 && matching.length > 0 && (
              <p
                role='status'
                className='text-xs text-amber-700 dark:text-amber-400'
              >
                {t(
                  'Matching ratios in {{groups}}. Confirm the price below if the upstream price is missing.',
                  { groups: matching.join(', ') }
                )}
              </p>
            )}
            <div className='max-h-80 divide-y overflow-y-auto rounded-lg border px-2'>
              {filtered.slice(0, limit).map((row) => (
                <div key={row.model} className='space-y-1.5 py-2'>
                  <ChannelCostRule
                    scope={row.model}
                    selectRef={focusOnSwitch(row.model)}
                    source={sourceFor(row)}
                    rule={override(row.model)}
                    channelRatio={props.channelRatio}
                    showErrors={props.showErrors}
                    onChange={(next) => updateOverride(row.model, next)}
                  />
                  {groupPrices(row.model)}
                </div>
              ))}
              {filtered.length > limit && (
                <Button
                  type='button'
                  size='sm'
                  variant='ghost'
                  onClick={() => setLimit(limit + 20)}
                >
                  {t('Show more')}
                </Button>
              )}
              {!filtered.length && (
                <p className='text-muted-foreground p-2 text-xs'>
                  {t('No matching models')}
                </p>
              )}
            </div>
          </>
        )}
        <Collapsible>
          <CollapsibleTrigger
            render={
              <Button
                type='button'
                variant='ghost'
                size='sm'
                className='px-0 text-xs'
                aria-label={t('Monthly fixed cost')}
              />
            }
          >
            <ChevronDown aria-hidden='true' className='size-3.5' />
            {t('Monthly fixed cost')}{' '}
            {rule.monthly_fixed_cost > 0 &&
              `${symbol}${formatEditableDecimal(rule.monthly_fixed_cost)}`}
          </CollapsibleTrigger>
          <CollapsibleContent className='grid grid-cols-2 gap-2 py-2'>
            <Label className='grid min-w-0 gap-1 text-xs'>
              {t('Monthly fixed cost')} ({symbol})
              <Input
                aria-label={t('Monthly fixed cost')}
                type='number'
                min={0}
                max={1e8}
                step='any'
                value={rule.monthly_fixed_cost || ''}
                onChange={(e) =>
                  props.onChange({
                    default_rule: {
                      ...rule,
                      monthly_fixed_cost: Number(e.target.value),
                    },
                    overrides,
                  })
                }
              />
            </Label>
            <Label className='grid min-w-0 gap-1 text-xs'>
              {t('Note (optional)')}
              <Input
                value={rule.note ?? ''}
                maxLength={255}
                onChange={(e) =>
                  props.onChange({
                    default_rule: { ...rule, note: e.target.value },
                    overrides,
                  })
                }
              />
            </Label>
          </CollapsibleContent>
        </Collapsible>
      </fieldset>
      <FormMessage />
    </FormItem>
  )
}
