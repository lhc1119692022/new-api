import { ChevronDown, ChevronRight } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { formatEditableDecimal } from '@/features/profit-analytics/lib/cost-calc'
import { formatPercent } from '@/features/profit-analytics/lib/format'
import type {
  ProfitChannelCostConfig,
  ProfitRouteCost,
} from '@/features/profit-analytics/types'
import { toIntlLocale } from '@/i18n/languages'
import { getCurrencyDisplay } from '@/lib/currency'

import { fetchChannelUpstreamRatios } from '../../api'
import {
  costMode,
  quotedChannelCost,
  referenceCostLabel,
  ruleForRoute,
  usesChannelRatio,
  validChannelCostRule,
} from '../../lib/channel-cost'
import { formatChannelRatio } from '../../lib/channel-ratio'
import type {
  ChannelPriceList,
  ChannelProfitCost,
  SellingUnit,
} from '../../types'
import { ChannelCostInput, ChannelCostRule } from './channel-cost-rule'

interface Props {
  channelId: number | null
  sourceChanged?: boolean
  saved?: ChannelProfitCost
  draft?: ChannelProfitCost
  models: string[]
  prioritizedModels?: string[]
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
  const [quotes, setQuotes] = useState<ChannelPriceList>()
  const [lookup, setLookup] = useState<'idle' | 'loading' | 'failed' | 'ready'>(
    'idle'
  )
  const [confirmedCurrency, setConfirmedCurrency] = useState<'CNY' | 'USD'>()
  const prices = props.sourceChanged ? undefined : (quotes ?? props.saved)
  const { meta } = getCurrencyDisplay()
  const units = props.saved?.selling_units
  async function refreshQuotes() {
    if (!props.channelId || props.sourceChanged || lookup === 'loading') return
    setLookup('loading')
    setConfirmedCurrency(undefined)
    try {
      const response = await fetchChannelUpstreamRatios({
        channel_id: props.channelId,
        type: 0,
        include_model_prices: true,
      })
      if (!response.success || !response.data) {
        setLookup('failed')
        return
      }
      setQuotes({
        upstream_prices: response.data.model_prices,
        unsupported_models: response.data.unsupported_models,
      })
      setLookup('ready')
    } catch {
      setLookup('failed')
    }
  }
  const symbol = meta.kind === 'tokens' ? '$' : meta.symbol
  const unitLabels = {
    per_request: t('Per request'),
    per_output: t('Per output'),
    per_second: t('Per second'),
    per_1k_chars: t('Per 1,000 characters'),
  }
  const rule = props.draft?.default_rule ??
    props.saved?.default_rule ?? { monthly_fixed_cost: 0, note: '' }
  const overrides = props.draft?.overrides ?? props.saved?.overrides ?? []
  const shared = props.saved?.shared_rules ?? []
  const groups = [
    ...new Set([
      ...props.groups,
      ...overrides.map((item) => item.use_group).filter(Boolean),
    ]),
  ]
  const group = groups.includes(selectedGroup) ? selectedGroup : ''
  const currentGroups = group ? [group] : props.groups
  const effectiveGroups = currentGroups.length ? currentGroups : ['default']
  const allModels = [
    ...new Set([
      ...props.models,
      ...overrides.map((item) => item.model_name).filter(Boolean),
    ]),
  ]
  const priority = new Set(props.prioritizedModels ?? [])
  const models = priority.size
    ? [
        ...allModels.filter((model) => priority.has(model)),
        ...allModels.filter((model) => !priority.has(model)),
      ]
    : allModels
  const byRatio = usesChannelRatio(rule, true)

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
  function ratioDiffPending(name: string) {
    if (props.channelRatio == null) return true
    if (!props.sellingRatios) return false
    const selling = props.sellingRatios[name]
    return !selling || selling <= 0 || props.channelRatio > selling * 10
  }
  function ratioDiffText(targetGroups: string[]) {
    const channelRatio = props.channelRatio
    if (channelRatio == null) return ''
    const upstreamLabel = formatChannelRatio(channelRatio, locale)
    if (!props.sellingRatios) return `${t('By ratio diff')} · ${upstreamLabel}`
    const entries = targetGroups.flatMap((name) => {
      const selling = props.sellingRatios?.[name]
      if (!selling || selling <= 0 || channelRatio > selling * 10) {
        return []
      }
      const pct = formatPercent((channelRatio / selling) * 100, locale)
      return [
        {
          name,
          text: `${upstreamLabel} / ${formatChannelRatio(selling, locale)} (${pct}%)`,
        },
      ]
    })
    if (!entries.length) return ''
    if (
      entries.length === 1 ||
      entries.every((item) => item.text === entries[0].text)
    ) {
      return `${t('By ratio diff')} · ${entries[0].text}`
    }
    const visible = entries
      .slice(0, 3)
      .map((item) => `${item.name}: ${item.text}`)
      .join(' · ')
    return entries.length > 3 ? `${visible} · +${entries.length - 3}` : visible
  }
  function unitLabel(unit: SellingUnit) {
    return unit === 'task' ? t('Task billing') : unitLabels[unit]
  }
  function tierText(
    rates: NonNullable<ProfitChannelCostConfig['video_rates']>
  ) {
    return Object.entries(rates)
      .map(([tier, rate]) => {
        const label = tier === 'input' ? t('Input media') : tier
        const parts = [`${label}: ${formatEditableDecimal(rate.price)}`]
        if (rate.reference_pending) {
          parts.push(`${t('With reference video')}: ${t('Price pending')}`)
        }
        if (rate.with_reference != null) {
          parts.push(
            `${t('With reference video')}: ${formatEditableDecimal(rate.with_reference)}`
          )
        }
        if (rate.input_second != null) {
          parts.push(
            `${t('Input video / s')}: ${formatEditableDecimal(rate.input_second)}`
          )
        }
        if (rate.upload_gb != null) {
          parts.push(
            `${t('Upload / GB')}: ${formatEditableDecimal(rate.upload_gb)}`
          )
        }
        if (rate.extra_image != null) {
          parts.push(
            `${t('Additional image')}: ${formatEditableDecimal(rate.extra_image)}`
          )
        }
        return parts.join(' · ')
      })
      .join('\n')
  }
  function ruleText(applied: ProfitChannelCostConfig, isChannel = false) {
    const mode = costMode(applied, isChannel)
    if (!validChannelCostRule(applied, isChannel)) return t('Price pending')
    switch (mode) {
      case 'free':
        return t('No upstream cost')
      case 'at_cost':
        return t('At cost')
      case 'ratio': {
        const buy = formatChannelRatio(applied.upstream_value, locale)
        const sell = formatChannelRatio(applied.platform_value, locale)
        return `${t('By ratio diff')} · ${sell ? `${buy} / ${sell}` : buy}`
      }
      case 'per_request':
      case 'per_output':
      case 'per_second':
      case 'per_1k_chars':
        if (applied.image_rates) {
          const tiers = Object.entries(applied.image_rates).map(
            ([name, value]) => {
              const reference = referenceCostLabel(name)
              const label = reference ? t(reference) : name
              return `${label}: ${formatEditableDecimal(value)}`
            }
          )
          return `${unitLabels[mode]} (${symbol})\n${tiers.join('\n')}`
        }
        if (applied.video_rates) {
          return `${unitLabels[mode]} (${symbol})\n${tierText(applied.video_rates)}`
        }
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
        return t('By ratio diff')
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
    const proposals: ProfitRouteCost[] = []
    let needsCurrency = false
    const routes = effectiveGroups.map((name) => ({
      name,
      unit: units?.[name]?.[model],
      rule: appliedRule(model, name),
    }))
    const missing = routes.filter(
      (route) => byRatio && !route.rule && route.unit
    )
    const quote = prices?.upstream_prices?.[model]
    const warnings: string[] = []
    let partial = false
    for (const route of routes) {
      const applied = route.rule ?? rule
      if (applied.image_rates?.['1k'] != null) {
        const capped =
          applied.image_rates.reference || applied.image_rates.reference_after_first
        for (const tier of capped ? ['2k'] : ['2k', '4k']) {
          if (applied.image_rates[tier] != null) continue
          partial = true
          warnings.push(`${route.name} · ${tier} · ${t('Price pending')}`)
        }
      }
      for (const [tier, rate] of Object.entries(applied.video_rates ?? {})) {
        if (rate.reference_pending) {
          partial = true
          warnings.push(
            `${route.name} · ${tier} · ${t('With reference video')}: ${t('Price pending')}`
          )
        }
      }
      const mode = applied.pricing_mode
      if (
        route.unit &&
        (mode === 'per_request' ||
          mode === 'per_output' ||
          mode === 'per_1k_chars' ||
          mode === 'per_second') &&
        mode !== route.unit
      ) {
        warnings.push(
          `${route.name} · ${t('Check purchase unit')} · ${t('Selling unit')}: ${unitLabel(route.unit)}`
        )
      }
    }
    if (missing.length) {
      const labels = new Set(missing.map(({ unit }) => unit && unitLabel(unit)))
      warnings.push(`${t('Selling unit')}: ${[...labels].join(' / ')}`)
      if (
        quote &&
        quote.pricing_mode !== 'ratio' &&
        lookup !== 'loading' &&
        lookup !== 'failed'
      ) {
        const currency = quote.currency ?? 'USD'
        const label =
          currency === 'unconfirmed'
            ? (confirmedCurrency ?? t('Confirm currency'))
            : currency
        needsCurrency ||= currency === 'unconfirmed'
        const price = quote.video_rates
          ? `\n${tierText(quote.video_rates)}`
          : formatEditableDecimal(quote.upstream_value)
        warnings.push(
          `${t('Upstream price')} · ${quote.upstream_model} · ${unitLabel(quote.pricing_mode)} · ${label} ${price}`
        )
        for (const route of missing) {
          if (
            !route.unit ||
            !props.channelId ||
            !props.models.includes(model)
          ) {
            continue
          }
          const cost = quotedChannelCost(
            quote,
            route.unit,
            meta.kind === 'tokens' ? 1 : meta.exchangeRate,
            meta.kind === 'currency' ? meta.currencyCode : '',
            confirmedCurrency
          )
          if (cost) {
            proposals.push({
              ...cost,
              channel_id: props.channelId,
              model_name: model,
              use_group: route.name,
            })
          } else if (quote.pricing_mode !== route.unit) {
            warnings.push(`${route.name} · ${t('Check purchase unit')}`)
          }
        }
      } else if (
        prices?.unsupported_models?.includes(model) ||
        lookup === 'ready'
      ) {
        warnings.push(t('No matching quote. Check the upstream rate card.'))
      }
    }
    const inheritedGroups = routes
      .filter((route) => byRatio && !route.rule)
      .map((route) => route.name)
    const pending =
      partial ||
      missing.length > 0 ||
      inheritedGroups.some((name) => ratioDiffPending(name))
    return {
      model,
      pending,
      warnings,
      proposals,
      needsCurrency,
      inheritedGroups,
      specificGroups: currentGroups.length
        ? routes.filter((route) => route.rule?.use_group).length
        : 0,
    }
  })
  function basePrice(row: (typeof rows)[number]) {
    const { model, pending, inheritedGroups } = row
    const local = ruleForRoute(overrides, model, group)
    if (local) {
      return local === override(model)
        ? ''
        : `${t('Inherit')} · ${ruleText(local)}`
    }
    const inherited = ruleForRoute(shared, model, group)
    if (inherited) return `${t('Shared rule')} · ${ruleText(inherited)}`
    if (pending) return t('Price pending')
    if (!byRatio) return ruleText(rule, true)
    if (!inheritedGroups.length) return ''
    return ratioDiffText(inheritedGroups) || t('By ratio diff')
  }
  function sourceFor(row: (typeof rows)[number]) {
    if (group || !row.specificGroups) return basePrice(row)
    if (row.specificGroups === currentGroups.length) return ''
    const price = basePrice(row)
    return price ? `${t('Other groups')} · ${price}` : ''
  }
  let channelSource: string | undefined
  if (byRatio) {
    if (rows.some((row) => row.pending && row.warnings.length)) {
      channelSource = t('Group ratios do not set task purchase prices.')
    } else {
      channelSource =
        props.channelRatio == null
          ? t('Set upstream group ratio above to calculate by ratio difference')
          : ratioDiffText(effectiveGroups) || t('Price pending')
    }
  }
  const pendingCount = rows.filter((row) => row.pending).length
  const filtered = rows.filter(
    (row) =>
      (!pendingFilter || pendingFilter.has(row.model)) &&
      row.model.toLowerCase().includes(search.trim().toLowerCase())
  )
  const proposals = filtered.flatMap((row) => row.proposals)
  const needsCurrency = filtered.some((row) => row.needsCurrency)
  return (
    <div className='min-w-0 space-y-3 border-t pt-3'>
      <fieldset className='min-w-0 space-y-3' disabled={props.disabled}>
        <ChannelCostRule
          scope={t('Upstream billing method')}
          source={channelSource}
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
            {props.channelId && units && Object.keys(units).length > 0 && (
              <div className='flex flex-wrap items-center gap-2 text-xs'>
                <Button
                  type='button'
                  variant='outline'
                  size='sm'
                  disabled={props.sourceChanged || lookup === 'loading'}
                  onClick={() => void refreshQuotes()}
                >
                  {lookup === 'loading'
                    ? t('Checking upstream prices…')
                    : t('Sync upstream prices')}
                </Button>
                {needsCurrency && (
                  <NativeSelect
                    size='sm'
                    aria-label={t('Confirm currency')}
                    value={confirmedCurrency ?? ''}
                    onChange={(event) => {
                      const value = event.target.value
                      setConfirmedCurrency(
                        value === 'CNY' || value === 'USD' ? value : undefined
                      )
                    }}
                  >
                    <NativeSelectOption value=''>
                      {t('Confirm currency')}
                    </NativeSelectOption>
                    <NativeSelectOption value='USD'>USD</NativeSelectOption>
                    {meta.kind === 'currency' &&
                      meta.currencyCode === 'CNY' && (
                        <NativeSelectOption value='CNY'>CNY</NativeSelectOption>
                      )}
                  </NativeSelect>
                )}
                {proposals.length > 0 && (
                  <Button
                    type='button'
                    variant='secondary'
                    size='sm'
                    onClick={() => {
                      props.onChange({
                        default_rule: rule,
                        overrides: [...overrides, ...proposals],
                      })
                      setPendingFilter(null)
                    }}
                  >
                    {t('Apply matching quotes')}
                  </Button>
                )}
                {needsCurrency && (
                  <span className='text-muted-foreground'>
                    {t(
                      'Review the currency against the upstream invoice before applying these quotes.'
                    )}
                  </span>
                )}
                {props.sourceChanged && (
                  <span>
                    {t('Save channel changes before fetching prices.')}
                  </span>
                )}
                {lookup === 'failed' && (
                  <span role='alert' className='text-destructive'>
                    {t('Price lookup failed')}
                  </span>
                )}
              </div>
            )}
            <div className='flex flex-wrap items-center gap-1.5 empty:hidden'>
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
            <div className='max-h-80 divide-y overflow-y-auto border-y px-2'>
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
                  {row.warnings.length > 0 && (
                    <p className='text-muted-foreground text-xs leading-relaxed wrap-anywhere whitespace-pre-line'>
                      {row.warnings.join('\n')}
                    </p>
                  )}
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
              <ChannelCostInput
                label={t('Monthly fixed cost')}
                max={1e8}
                value={rule.monthly_fixed_cost || ''}
                onChange={(value) =>
                  props.onChange({
                    default_rule: {
                      ...rule,
                      monthly_fixed_cost: value ?? 0,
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
    </div>
  )
}
