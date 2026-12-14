import { Calculator, Plus, Sparkles, Trash2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Dialog } from '@/components/dialog'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { Switch } from '@/components/ui/switch'

import {
  computeQuickCostMetrics,
  priceLabels,
  formatEditableDecimal,
  formatSignedDecimal,
  roundDecimal,
} from '../lib/cost-calc'
import type {
  ProfitAnalyticsSetting,
  ProfitChannelBreakdown,
  ProfitChannelCostConfig,
  ProfitChannelPricingMode,
  ProfitFixedCostItem,
  ProfitPricingReference,
} from '../types'
import {
  ProfitPriceExceptions,
  type DraftException,
} from './profit-price-exceptions'

interface ProfitCostSettingsDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  settings: ProfitAnalyticsSetting | undefined
  channels: ProfitChannelBreakdown[]
  pricingRef?: ProfitPricingReference
  symbol: string
  focusChannelId?: number | null
  isSaving: boolean
  onSave: (payload: ProfitAnalyticsSetting) => Promise<void>
}

type DraftMode = ProfitChannelPricingMode | 'auto'

function savedCostMode(config?: ProfitChannelCostConfig): DraftMode {
  if (config?.pricing_mode) return config.pricing_mode
  if (config?.cost_ratio === 0) return 'free'
  return config?.cost_ratio != null ? 'percent' : 'auto'
}

function channelGroups(csv: string) {
  return csv
    .split(',')
    .map((group) => group.trim())
    .filter(Boolean)
}

interface ChannelDraftRow {
  channelId: number
  channelName: string
  group: string
  channelUpstreamRatio?: number
  channelUpstreamGroup: string
  pricingMode: DraftMode
  costRatioText: string
  upstreamValueText: string
  platformValueText: string
  suggestedGroupRatio: number
  effectiveAutoRatio?: number
  suggestedUnitPrice: number
  suggestedUnitPriceModel: string
  avgBilledPerRequest: number
  monthlyFixedCostText: string
  note: string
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
  const [defaultCostRatioPct, setDefaultCostRatioPct] = useState('50')
  const [defaultQuickUpstream, setDefaultQuickUpstream] = useState('')
  const [defaultQuickPlatform, setDefaultQuickPlatform] = useState('')
  const [defaultPaymentFeePct, setDefaultPaymentFeePct] = useState('0')
  const [feeRows, setFeeRows] = useState<FeeRateDraftRow[]>([])
  const [routeCosts, setRouteCosts] = useState<DraftException[]>([])
  const [channelRows, setChannelRows] = useState<ChannelDraftRow[]>([])
  const [fixedRows, setFixedRows] = useState<FixedCostDraftRow[]>([])
  const [validationError, setValidationError] = useState('')
  const [channelSearch, setChannelSearch] = useState('')
  const [groupFilter, setGroupFilter] = useState('')
  const [batchMode, setBatchMode] = useState<DraftMode>('per_request')
  const [batchValue, setBatchValue] = useState('')
  const [includeOverrides, setIncludeOverrides] = useState(false)
  const [appliedCount, setAppliedCount] = useState(0)
  const [initialized, setInitialized] = useState(false)
  const [advanced, setAdvanced] = useState(false)

  const defaultGroupRatio =
    props.pricingRef && props.pricingRef.default_group_ratio > 0
      ? props.pricingRef.default_group_ratio
      : 1

  useEffect(() => {
    if (!props.open) {
      setInitialized(false)
      return
    }
    if (initialized || !props.settings) return
    setInitialized(true)
    setAdvanced(false)
    setRouteCosts(
      (props.settings.route_costs ?? []).map((rule, index) => ({
        ...rule,
        draftId: `saved-${index}`,
      }))
    )
    setChannelSearch(props.focusChannelId ? `#${props.focusChannelId}` : '')
    setGroupFilter('')
    setIncludeOverrides(false)
    setAppliedCount(0)
    setBatchValue('')
    setBatchMode('per_request')
    setValidationError('')
    setExcludeAdminUsers(props.settings.exclude_admin_users ?? true)
    setDefaultCostRatioPct(
      formatEditableDecimal(props.settings.default_cost_ratio * 100, 2)
    )
    setDefaultQuickUpstream('')
    setDefaultQuickPlatform(formatEditableDecimal(defaultGroupRatio))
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

    const seen = new Set<number>()
    const rows: ChannelDraftRow[] = []
    for (const ch of props.channels) {
      if (ch.channel_id <= 0) continue
      seen.add(ch.channel_id)
      const existing = props.settings.channel_costs?.[String(ch.channel_id)]
      const pricingMode = savedCostMode(existing)
      const suggestedGroupRatio =
        ch.suggested_group_ratio > 0
          ? ch.suggested_group_ratio
          : defaultGroupRatio
      const suggestedUnitPrice = ch.suggested_unit_price ?? 0
      const avgBilledPerRequest =
        ch.requests > 0 && ch.billed_local > 0
          ? roundDecimal(ch.billed_local / ch.requests, 6)
          : 0
      let platformValueText =
        existing?.platform_value != null
          ? formatEditableDecimal(existing.platform_value)
          : ''
      if (!platformValueText && pricingMode === 'ratio') {
        platformValueText = formatEditableDecimal(suggestedGroupRatio)
      } else if (
        !platformValueText &&
        pricingMode === 'unit_price' &&
        suggestedUnitPrice > 0
      ) {
        platformValueText = formatEditableDecimal(suggestedUnitPrice)
      }
      rows.push({
        channelId: ch.channel_id,
        channelName: ch.channel_name,
        group: ch.group,
        channelUpstreamRatio: ch.channel_upstream_ratio,
        effectiveAutoRatio:
          ch.cost_source === 'channel' &&
          !ch.pending_routes?.length &&
          !ch.has_exceptions
            ? ch.cost_ratio
            : undefined,
        channelUpstreamGroup: ch.channel_upstream_group ?? '',
        pricingMode,
        costRatioText:
          existing?.cost_ratio != null
            ? formatEditableDecimal(existing.cost_ratio * 100, 4)
            : '',
        upstreamValueText:
          existing?.upstream_value != null
            ? formatEditableDecimal(existing.upstream_value)
            : '',
        platformValueText,
        suggestedGroupRatio,
        suggestedUnitPrice,
        suggestedUnitPriceModel: ch.suggested_unit_price_model ?? '',
        avgBilledPerRequest,
        monthlyFixedCostText:
          existing && existing.monthly_fixed_cost > 0
            ? String(existing.monthly_fixed_cost)
            : '',
        note: existing?.note ?? '',
      })
    }
    for (const [idStr, cfg] of Object.entries(
      props.settings.channel_costs ?? {}
    )) {
      const parsed = Number(idStr)
      if (!Number.isInteger(parsed) || parsed <= 0 || seen.has(parsed)) continue
      const pricingMode = savedCostMode(cfg)
      rows.push({
        channelId: parsed,
        channelName: `#${parsed}`,
        group: '',
        channelUpstreamRatio: undefined,
        channelUpstreamGroup: '',
        pricingMode,
        costRatioText:
          cfg.cost_ratio != null
            ? formatEditableDecimal(cfg.cost_ratio * 100, 4)
            : '',
        upstreamValueText:
          cfg.upstream_value != null
            ? formatEditableDecimal(cfg.upstream_value)
            : '',
        platformValueText:
          cfg.platform_value != null
            ? formatEditableDecimal(cfg.platform_value)
            : '',
        suggestedGroupRatio: defaultGroupRatio,
        suggestedUnitPrice: 0,
        suggestedUnitPriceModel: '',
        avgBilledPerRequest: 0,
        monthlyFixedCostText:
          cfg.monthly_fixed_cost > 0 ? String(cfg.monthly_fixed_cost) : '',
        note: cfg.note ?? '',
      })
    }
    if (props.focusChannelId) {
      rows.sort((a, b) => {
        if (a.channelId === props.focusChannelId) return -1
        if (b.channelId === props.focusChannelId) return 1
        return a.channelId - b.channelId
      })
    }
    setChannelRows(rows)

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
  }, [
    initialized,
    defaultGroupRatio,
    props.channels,
    props.focusChannelId,
    props.open,
    props.settings,
  ])

  const defaultQuickMetrics = computeQuickCostMetrics(
    defaultQuickUpstream,
    defaultQuickPlatform
  )

  const handleDefaultQuickChange = (upstream: string, platform: string) => {
    setDefaultQuickUpstream(upstream)
    setDefaultQuickPlatform(platform)
    const metrics = computeQuickCostMetrics(upstream, platform)
    if (metrics && metrics.costRatio <= 10) {
      setDefaultCostRatioPct(formatEditableDecimal(metrics.costRatioPercent, 2))
    }
  }

  const modes: { value: DraftMode; label: string }[] = [
    { value: 'auto', label: t('Auto') },
    { value: 'ratio', label: t('By ratio') },
    { value: 'per_request', label: t('Per request') },
    { value: 'per_output', label: t('Per output') },
    { value: 'free', label: t('No upstream cost') },
  ]
  const groups = [
    ...new Set(channelRows.flatMap((row) => channelGroups(row.group))),
  ].sort()
  const search = channelSearch.trim().toLowerCase()
  const visibleRows = channelRows.filter((row) => {
    if (groupFilter && !channelGroups(row.group).includes(groupFilter)) {
      return false
    }
    if (search.startsWith('#')) return `#${row.channelId}` === search
    return (
      row.channelName.toLowerCase().includes(search) ||
      String(row.channelId).includes(search)
    )
  })
  const overrideCount = visibleRows.filter(
    (row) => row.pricingMode !== 'auto'
  ).length
  const batchTargets = new Set(
    visibleRows
      .filter((row) =>
        batchMode === 'auto'
          ? includeOverrides && row.pricingMode !== 'auto'
          : includeOverrides || row.pricingMode === 'auto'
      )
      .map((row) => row.channelId)
  )
  const batchNeedsValue =
    batchMode === 'per_request' ||
    batchMode === 'per_output' ||
    batchMode === 'ratio'
  const batchInvalid =
    batchNeedsValue &&
    (!batchValue.trim() ||
      !Number.isFinite(Number(batchValue)) ||
      Number(batchValue) < 0 ||
      Number(batchValue) > 1e8 ||
      (Number(batchValue) > 0 && roundDecimal(Number(batchValue)) === 0))

  const changeMode = (
    row: ChannelDraftRow,
    mode: DraftMode,
    upstream = ''
  ): ChannelDraftRow => {
    let platform = ''
    if (mode === 'ratio') {
      platform = formatEditableDecimal(row.suggestedGroupRatio)
    }
    if (mode === 'unit_price' && row.suggestedUnitPrice > 0) {
      platform = formatEditableDecimal(row.suggestedUnitPrice)
    }
    return {
      ...row,
      pricingMode: mode,
      upstreamValueText: upstream,
      platformValueText: platform,
      costRatioText: '',
    }
  }
  const applyToChannels = () => {
    setChannelRows((rows) =>
      rows.map((row) =>
        batchTargets.has(row.channelId)
          ? changeMode(row, batchMode, batchNeedsValue ? batchValue : '')
          : row
      )
    )
    setAppliedCount(batchTargets.size)
    setIncludeOverrides(false)
    setValidationError('')
  }

  const handleSave = async () => {
    setValidationError('')
    const scopes = new Set<string>()
    for (const rule of routeCosts) {
      const key = JSON.stringify([
        rule.channel_id,
        rule.model_name.trim(),
        rule.use_group.trim(),
      ])
      if (
        (!rule.model_name.trim() && !rule.use_group.trim()) ||
        scopes.has(key)
      ) {
        setValidationError(
          t('Choose a model or group and remove duplicate exceptions.')
        )
        return
      }
      scopes.add(key)
      const pair =
        rule.pricing_mode === 'ratio' ||
        rule.pricing_mode === 'unit_price' ||
        rule.pricing_mode === 'exchange_rate'
      const percent = rule.pricing_mode === 'percent' || !rule.pricing_mode
      if (
        (percent &&
          (rule.cost_ratio == null ||
            rule.cost_ratio < 0 ||
            rule.cost_ratio > 10)) ||
        (!percent &&
          rule.pricing_mode !== 'free' &&
          (rule.upstream_value == null || rule.upstream_value < 0)) ||
        (pair && (rule.platform_value == null || rule.platform_value <= 0))
      ) {
        setValidationError(
          t('Complete the purchase price for every exception.')
        )
        return
      }
    }
    const defaultCostPct = Number(defaultCostRatioPct)
    if (
      Number.isNaN(defaultCostPct) ||
      defaultCostPct < 0 ||
      defaultCostPct > 1000
    ) {
      setValidationError(
        t('Default upstream cost ratio must be between 0% and 1000%')
      )
      return
    }
    const defaultFeePct = Number(defaultPaymentFeePct)
    if (
      Number.isNaN(defaultFeePct) ||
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
      if (Number.isNaN(pct) || pct < 0 || pct > 100) {
        setValidationError(t('Payment fee rate must be between 0% and 100%'))
        return
      }
      paymentFeeRates[method] = Math.round(pct * 100) / 10000
    }

    const channelCosts: Record<string, ProfitChannelCostConfig> = {}
    for (const row of channelRows) {
      const ratioTrimmed = row.costRatioText.trim()
      const upstreamTrimmed = row.upstreamValueText.trim()
      const platformTrimmed = row.platformValueText.trim()
      const fixedTrimmed = row.monthlyFixedCostText.trim()
      const noteTrimmed = row.note.trim()

      let costRatio: number | undefined
      let pricingMode: ProfitChannelPricingMode | undefined
      let upstreamValue: number | undefined
      let platformValue: number | undefined

      if (row.pricingMode === 'free') {
        costRatio = 0
        pricingMode = 'free'
      } else if (
        row.pricingMode === 'per_request' ||
        row.pricingMode === 'per_output'
      ) {
        const price = Number(upstreamTrimmed)
        if (
          !upstreamTrimmed ||
          !Number.isFinite(price) ||
          price < 0 ||
          price > 1e8 ||
          (price > 0 && roundDecimal(price) === 0)
        ) {
          setValidationError(
            `${row.channelName} · ${t('Invalid upstream unit cost')}`
          )
          return
        }
        pricingMode = row.pricingMode
        upstreamValue = roundDecimal(price)
      } else if (
        row.pricingMode === 'exchange_rate' ||
        row.pricingMode === 'ratio' ||
        row.pricingMode === 'unit_price'
      ) {
        if (!upstreamTrimmed) {
          setValidationError(
            `${row.channelName} · ${t('Both upstream and platform values are required')}`
          )
          return
        }
        const upstream = Number(upstreamTrimmed)
        const platform = Number(platformTrimmed)
        if (
          !Number.isFinite(upstream) ||
          upstream < 0 ||
          (upstream > 0 && roundDecimal(upstream) === 0)
        ) {
          setValidationError(
            t('Upstream ratio or unit price must be non-negative')
          )
          return
        }
        if (
          platformTrimmed === '' ||
          !Number.isFinite(platform) ||
          roundDecimal(platform) <= 0
        ) {
          setValidationError(
            t('Platform ratio or unit price must be greater than 0')
          )
          return
        }
        const derived = roundDecimal(upstream / platform, 6)
        if (derived < 0 || derived > 10) {
          setValidationError(
            t('Channel cost ratio must be between 0% and 1000%')
          )
          return
        }
        costRatio = derived
        pricingMode = row.pricingMode
        upstreamValue = roundDecimal(upstream, 6)
        platformValue = roundDecimal(platform, 6)
      } else if (row.pricingMode === 'percent' && ratioTrimmed !== '') {
        const pct = Number(ratioTrimmed)
        if (Number.isNaN(pct) || pct < 0 || pct > 1000) {
          setValidationError(
            t('Channel cost ratio must be between 0% and 1000%')
          )
          return
        }
        costRatio = roundDecimal(pct / 100)
      }

      if (
        costRatio === undefined &&
        !pricingMode &&
        !fixedTrimmed &&
        !noteTrimmed
      ) {
        continue
      }

      const fixedVal = fixedTrimmed === '' ? 0 : Number(fixedTrimmed)
      if (Number.isNaN(fixedVal) || fixedVal < 0) {
        setValidationError(t('Monthly fixed cost must be non-negative'))
        return
      }
      channelCosts[String(row.channelId)] = {
        ...(costRatio !== undefined ? { cost_ratio: costRatio } : {}),
        ...(pricingMode ? { pricing_mode: pricingMode } : {}),
        ...(upstreamValue !== undefined
          ? { upstream_value: upstreamValue }
          : {}),
        ...(platformValue !== undefined
          ? { platform_value: platformValue }
          : {}),
        monthly_fixed_cost: fixedVal,
        note: noteTrimmed,
      }
    }

    const extraFixedCosts: ProfitFixedCostItem[] = []
    for (const row of fixedRows) {
      const name = row.name.trim()
      if (!name) continue
      const cost = Number(row.monthlyCostText)
      if (Number.isNaN(cost) || cost < 0) {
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
      exclude_admin_users: excludeAdminUsers,
      default_cost_ratio: Math.round(defaultCostPct * 100) / 10000,
      payment_fee_rate: Math.round(defaultFeePct * 100) / 10000,
      payment_fee_rates: paymentFeeRates,
      channel_costs: channelCosts,
      route_costs: routeCosts.map(({ draftId: _draftId, ...rule }) => rule),
      extra_fixed_costs: extraFixedCosts,
    })
  }

  return (
    <Dialog
      open={props.open}
      onOpenChange={props.onOpenChange}
      title={t('Profit & cost model settings')}
      description={t(
        'Configure upstream cost ratios, payment gateway fees, and monthly fixed costs to estimate true net profit.'
      )}
      contentClassName='sm:max-w-4xl'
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
      <ProfitPriceExceptions
        channels={props.channels}
        visible={new Set(visibleRows.map((row) => row.channelId))}
        groupRatios={props.pricingRef?.group_ratios}
        focusChannelId={props.focusChannelId}
        rules={routeCosts}
        onChange={setRouteCosts}
      />
      <div className='space-y-3'>
        <div className='flex flex-wrap items-center justify-between gap-2'>
          <h4 className='text-sm font-medium'>{t('Channel cost rules')}</h4>
          <Label className='text-xs'>
            <Switch checked={advanced} onCheckedChange={setAdvanced} />
            {t('Advanced rate options')}
          </Label>
        </div>
        <p className='text-muted-foreground text-xs'>
          {t(
            'Channel defaults cover all models without exceptions. Equal automatic ratios require an explicit purchase price or confirmation.'
          )}
        </p>
        <div className='grid gap-2 sm:grid-cols-2'>
          <Input
            type='search'
            aria-label={t('Search channels')}
            placeholder={t('Search channels')}
            value={channelSearch}
            onChange={(event) => {
              setChannelSearch(event.target.value)
              setIncludeOverrides(false)
              setAppliedCount(0)
            }}
          />
          <NativeSelect
            className='w-full'
            aria-label={t('Filter by group')}
            value={groupFilter}
            onChange={(event) => {
              setGroupFilter(event.target.value)
              setIncludeOverrides(false)
              setAppliedCount(0)
            }}
          >
            <NativeSelectOption value=''>{t('All Groups')}</NativeSelectOption>
            {groups.map((group) => (
              <NativeSelectOption key={group} value={group}>
                {group}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        </div>
        {visibleRows.length > 1 && (
          <div className='bg-muted/30 space-y-2 rounded-md border p-3'>
            <div className='flex flex-wrap items-center justify-between gap-2 text-xs'>
              <span>
                {t(
                  '{{matches}} matching channels · {{custom}} with custom rules',
                  { matches: visibleRows.length, custom: overrideCount }
                )}
              </span>
              {overrideCount > 0 && (
                <Label className='text-xs'>
                  <Checkbox
                    checked={includeOverrides}
                    onCheckedChange={setIncludeOverrides}
                  />
                  {t('Overwrite custom rules')}
                </Label>
              )}
            </div>
            <div className='flex flex-wrap items-center gap-2'>
              <NativeSelect
                aria-label={t('Batch cost rule')}
                value={batchMode}
                onChange={(event) => {
                  setBatchMode(event.target.value as DraftMode)
                  setBatchValue('')
                  setAppliedCount(0)
                }}
              >
                {modes.map((mode) => (
                  <NativeSelectOption key={mode.value} value={mode.value}>
                    {mode.label}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
              {batchNeedsValue && (
                <Input
                  className='w-44'
                  type='number'
                  min={0}
                  step='any'
                  aria-label={t('Batch unit cost')}
                  placeholder={
                    batchMode === 'ratio'
                      ? t('Upstream ratio')
                      : `${t('Upstream unit price')} (${props.symbol})`
                  }
                  value={batchValue}
                  onChange={(event) => setBatchValue(event.target.value)}
                />
              )}
              <Button
                type='button'
                size='sm'
                variant='secondary'
                disabled={
                  !batchTargets.size ||
                  batchInvalid ||
                  (batchMode === 'auto' && !includeOverrides)
                }
                onClick={applyToChannels}
              >
                {t('Apply to {{count}} channels', { count: batchTargets.size })}
              </Button>
            </div>
            {appliedCount > 0 && (
              <p role='status' className='text-xs'>
                {t('{{count}} channel changes pending save', {
                  count: appliedCount,
                })}
              </p>
            )}
          </div>
        )}
        {visibleRows.length === 0 ? (
          <p className='text-muted-foreground rounded-md border border-dashed px-3 py-4 text-center text-xs'>
            {t('No matching channels')}
          </p>
        ) : (
          <div className='max-h-96 space-y-2.5 overflow-y-auto pr-1'>
            {visibleRows.map((row) => {
              const rowModes: typeof modes = [
                ...modes,
                { value: 'exchange_rate', label: t('Exchange rate') },
              ]
              if (
                advanced ||
                row.pricingMode === 'percent' ||
                row.pricingMode === 'unit_price'
              ) {
                rowModes.push(
                  { value: 'percent', label: t('Cost %') },
                  { value: 'unit_price', label: t('Unit price ratio') }
                )
              }
              const quickMetrics =
                row.pricingMode === 'exchange_rate' ||
                row.pricingMode === 'ratio' ||
                row.pricingMode === 'unit_price'
                  ? computeQuickCostMetrics(
                      row.upstreamValueText,
                      row.platformValueText
                    )
                  : null
              const suggestedGroupText = formatEditableDecimal(
                row.suggestedGroupRatio
              )
              const suggestedUnitText =
                row.suggestedUnitPrice > 0
                  ? formatEditableDecimal(row.suggestedUnitPrice)
                  : ''
              const avgBilledText =
                row.avgBilledPerRequest > 0
                  ? formatEditableDecimal(row.avgBilledPerRequest)
                  : ''
              const isQuickMode =
                row.pricingMode === 'exchange_rate' ||
                row.pricingMode === 'ratio' ||
                row.pricingMode === 'unit_price'
              const isExchange = row.pricingMode === 'exchange_rate'
              const isRatioMode = row.pricingMode === 'ratio'
              const isUnitCost =
                row.pricingMode === 'per_request' ||
                row.pricingMode === 'per_output'
              const {
                upstreamLabel,
                platformLabel,
                spreadLabel,
                quickEmptyHint,
              } = priceLabels(row.pricingMode, t)
              let upstreamPlaceholder = isExchange ? '' : t('e.g. 0.02')
              if (isRatioMode) {
                upstreamPlaceholder =
                  row.channelUpstreamRatio != null
                    ? formatEditableDecimal(row.channelUpstreamRatio)
                    : t('e.g. 0.5')
              }
              let platformPlaceholder = suggestedUnitText || t('e.g. 0.025')
              if (isExchange) platformPlaceholder = ''
              if (isRatioMode) platformPlaceholder = suggestedGroupText
              let quickMarginClass = 'text-destructive font-medium'
              if (quickMetrics && quickMetrics.grossMarginPercent >= 0) {
                quickMarginClass =
                  'font-medium text-emerald-600 dark:text-emerald-400'
              }

              return (
                <div
                  key={row.channelId}
                  className={`space-y-2.5 rounded-md border p-3 ${
                    props.focusChannelId === row.channelId
                      ? 'border-primary bg-primary/5'
                      : 'border-border'
                  }`}
                >
                  <div className='flex flex-wrap items-center justify-between gap-2'>
                    <div className='min-w-0'>
                      <div className='flex flex-wrap items-center gap-1.5'>
                        <span className='truncate text-sm font-medium'>
                          {row.channelName}
                        </span>
                        {row.pricingMode === 'auto' &&
                          row.effectiveAutoRatio != null && (
                            <Badge variant='secondary' className='text-[11px]'>
                              {t('Auto from channel')}
                            </Badge>
                          )}
                      </div>
                      <div className='text-muted-foreground flex flex-wrap items-center gap-1.5 text-xs'>
                        <span>#{row.channelId}</span>
                        {row.group && <span>· {row.group}</span>}
                        {row.pricingMode === 'auto' &&
                          row.channelUpstreamRatio != null && (
                            <span>
                              ·{' '}
                              {t('Channel upstream ratio {{ratio}}', {
                                ratio: formatEditableDecimal(
                                  row.channelUpstreamRatio
                                ),
                              })}
                            </span>
                          )}
                        {(row.pricingMode === 'auto' ||
                          row.pricingMode === 'ratio') && (
                          <span>
                            ·{' '}
                            {t('Platform ratio {{ratio}}', {
                              ratio: suggestedGroupText,
                            })}
                          </span>
                        )}
                        {row.pricingMode === 'unit_price' &&
                          suggestedUnitText && (
                            <span>
                              ·{' '}
                              {t('Model price {{symbol}}{{price}}', {
                                symbol: props.symbol,
                                price: suggestedUnitText,
                              })}
                            </span>
                          )}
                      </div>
                    </div>
                    <div
                      role='group'
                      aria-label={`${row.channelName} ${t('Calculation mode')}`}
                      className='bg-muted/60 inline-flex flex-wrap items-center rounded-md border p-0.5'
                    >
                      {rowModes.map((mode) => (
                        <Button
                          key={mode.value}
                          type='button'
                          size='sm'
                          variant={
                            row.pricingMode === mode.value
                              ? 'secondary'
                              : 'ghost'
                          }
                          aria-pressed={row.pricingMode === mode.value}
                          className='h-6 px-2 text-xs'
                          onClick={() => {
                            if (row.pricingMode === mode.value) return
                            setChannelRows((rows) =>
                              rows.map((item) =>
                                item.channelId === row.channelId
                                  ? changeMode(item, mode.value)
                                  : item
                              )
                            )
                          }}
                        >
                          {mode.label}
                        </Button>
                      ))}
                    </div>
                  </div>

                  {isQuickMode && (
                    <div className='space-y-2'>
                      <div className='grid gap-2 sm:grid-cols-12 sm:items-end'>
                        <div className='space-y-1 sm:col-span-3'>
                          <Label className='text-muted-foreground text-xs'>
                            {upstreamLabel}
                          </Label>
                          <Input
                            type='number'
                            min={0}
                            step='any'
                            placeholder={upstreamPlaceholder}
                            aria-label={`${row.channelName} ${upstreamLabel}`}
                            value={row.upstreamValueText}
                            onChange={(event) => {
                              const val = event.target.value
                              setChannelRows((prev) =>
                                prev.map((item) =>
                                  item.channelId === row.channelId
                                    ? { ...item, upstreamValueText: val }
                                    : item
                                )
                              )
                            }}
                          />
                        </div>
                        <div className='space-y-1 sm:col-span-3'>
                          <Label className='text-muted-foreground text-xs'>
                            {platformLabel}
                          </Label>
                          <Input
                            type='number'
                            min={0}
                            step='any'
                            placeholder={platformPlaceholder}
                            aria-label={`${row.channelName} ${platformLabel}`}
                            value={row.platformValueText}
                            onChange={(event) => {
                              const val = event.target.value
                              setChannelRows((prev) =>
                                prev.map((item) =>
                                  item.channelId === row.channelId
                                    ? { ...item, platformValueText: val }
                                    : item
                                )
                              )
                            }}
                          />
                        </div>
                        <div className='space-y-1 sm:col-span-3'>
                          <Label className='text-muted-foreground text-xs'>
                            {t('Fixed/mo')} ({props.symbol})
                          </Label>
                          <Input
                            type='number'
                            min={0}
                            step='1'
                            placeholder={`${t('Fixed/mo')} (${props.symbol})`}
                            aria-label={`${row.channelName} ${t('Monthly fixed cost')}`}
                            value={row.monthlyFixedCostText}
                            onChange={(event) => {
                              const val = event.target.value
                              setChannelRows((prev) =>
                                prev.map((item) =>
                                  item.channelId === row.channelId
                                    ? { ...item, monthlyFixedCostText: val }
                                    : item
                                )
                              )
                            }}
                          />
                        </div>
                        <div className='space-y-1 sm:col-span-3'>
                          <Label className='text-muted-foreground text-xs'>
                            {t('Note (optional)')}
                          </Label>
                          <Input
                            placeholder={t('Note (optional)')}
                            value={row.note}
                            onChange={(event) => {
                              const val = event.target.value
                              setChannelRows((prev) =>
                                prev.map((item) =>
                                  item.channelId === row.channelId
                                    ? { ...item, note: val }
                                    : item
                                )
                              )
                            }}
                          />
                        </div>
                      </div>

                      <div className='bg-muted/30 flex flex-wrap items-center justify-between gap-2 rounded px-2.5 py-1.5 text-xs'>
                        {quickMetrics && (
                          <div className='flex flex-wrap items-center gap-2 tabular-nums'>
                            <span className='font-medium'>
                              {t('Cost ratio')}:{' '}
                              {formatEditableDecimal(
                                quickMetrics.costRatioPercent,
                                2
                              )}
                              %
                            </span>
                            <span className={quickMarginClass}>
                              {t('Gross margin')}{' '}
                              {formatSignedDecimal(
                                quickMetrics.grossMarginPercent,
                                2
                              )}
                              %
                            </span>
                            <span className='text-muted-foreground'>
                              {spreadLabel}{' '}
                              {formatSignedDecimal(quickMetrics.spread)}
                            </span>
                          </div>
                        )}
                        {!quickMetrics && (
                          <span className='text-muted-foreground'>
                            {quickEmptyHint}
                          </span>
                        )}

                        <div className='flex flex-wrap items-center gap-1.5'>
                          {row.pricingMode === 'ratio' &&
                            row.platformValueText.trim() !==
                              suggestedGroupText && (
                              <Button
                                type='button'
                                variant='ghost'
                                size='sm'
                                className='h-6 px-2 text-xs'
                                onClick={() =>
                                  setChannelRows((prev) =>
                                    prev.map((item) =>
                                      item.channelId === row.channelId
                                        ? {
                                            ...item,
                                            platformValueText:
                                              suggestedGroupText,
                                          }
                                        : item
                                    )
                                  )
                                }
                              >
                                <Sparkles
                                  className='mr-1 h-3 w-3'
                                  aria-hidden='true'
                                />
                                {t('Auto-fill {{value}}', {
                                  value: suggestedGroupText,
                                })}
                              </Button>
                            )}
                          {row.pricingMode === 'unit_price' &&
                            suggestedUnitText &&
                            row.platformValueText.trim() !==
                              suggestedUnitText && (
                              <Button
                                type='button'
                                variant='ghost'
                                size='sm'
                                className='h-6 px-2 text-xs'
                                onClick={() =>
                                  setChannelRows((prev) =>
                                    prev.map((item) =>
                                      item.channelId === row.channelId
                                        ? {
                                            ...item,
                                            platformValueText:
                                              suggestedUnitText,
                                          }
                                        : item
                                    )
                                  )
                                }
                              >
                                <Sparkles
                                  className='mr-1 h-3 w-3'
                                  aria-hidden='true'
                                />
                                {t('Model price {{symbol}}{{price}}', {
                                  symbol: props.symbol,
                                  price: suggestedUnitText,
                                })}
                              </Button>
                            )}
                          {row.pricingMode === 'unit_price' &&
                            !suggestedUnitText &&
                            avgBilledText &&
                            row.platformValueText.trim() !== avgBilledText && (
                              <Button
                                type='button'
                                variant='ghost'
                                size='sm'
                                className='h-6 px-2 text-xs'
                                onClick={() =>
                                  setChannelRows((prev) =>
                                    prev.map((item) =>
                                      item.channelId === row.channelId
                                        ? {
                                            ...item,
                                            platformValueText: avgBilledText,
                                          }
                                        : item
                                    )
                                  )
                                }
                              >
                                <Sparkles
                                  className='mr-1 h-3 w-3'
                                  aria-hidden='true'
                                />
                                {t('Recent avg {{symbol}}{{price}}', {
                                  symbol: props.symbol,
                                  price: avgBilledText,
                                })}
                              </Button>
                            )}
                        </div>
                      </div>
                    </div>
                  )}
                  {!isQuickMode && (
                    <div className='grid gap-2 sm:grid-cols-12 sm:items-center'>
                      <div className='sm:col-span-4'>
                        {isUnitCost && (
                          <Input
                            type='number'
                            min={0}
                            step='any'
                            placeholder={`${t('Upstream unit price')} (${props.symbol})`}
                            aria-label={`${row.channelName} ${t('Upstream unit price')}`}
                            value={row.upstreamValueText}
                            onChange={(event) => {
                              const upstreamValueText = event.target.value
                              setChannelRows((rows) =>
                                rows.map((item) =>
                                  item.channelId === row.channelId
                                    ? { ...item, upstreamValueText }
                                    : item
                                )
                              )
                            }}
                          />
                        )}
                        {row.pricingMode === 'percent' && (
                          <Input
                            type='number'
                            min={0}
                            max={1000}
                            step='any'
                            placeholder={`${defaultCostRatioPct}%`}
                            aria-label={`${row.channelName} ${t('Cost ratio (%)')}`}
                            value={row.costRatioText}
                            onChange={(event) => {
                              const costRatioText = event.target.value
                              setChannelRows((rows) =>
                                rows.map((item) =>
                                  item.channelId === row.channelId
                                    ? { ...item, costRatioText }
                                    : item
                                )
                              )
                            }}
                          />
                        )}
                        {row.pricingMode === 'free' && (
                          <span className='text-xs'>
                            {t('No upstream cost')} · {props.symbol}0
                          </span>
                        )}
                        {row.pricingMode === 'auto' && (
                          <span className='text-muted-foreground text-xs'>
                            {row.effectiveAutoRatio != null
                              ? `${t('Channel ratio')} · ${formatEditableDecimal(row.effectiveAutoRatio * 100, 2)}%`
                              : t('Check model and group pricing')}
                          </span>
                        )}
                      </div>
                      <div className='sm:col-span-4'>
                        <Input
                          type='number'
                          min={0}
                          step='1'
                          placeholder={`${t('Fixed/mo')} (${props.symbol})`}
                          aria-label={`${row.channelName} ${t('Monthly fixed cost')}`}
                          value={row.monthlyFixedCostText}
                          onChange={(event) => {
                            const val = event.target.value
                            setChannelRows((prev) =>
                              prev.map((item) =>
                                item.channelId === row.channelId
                                  ? { ...item, monthlyFixedCostText: val }
                                  : item
                              )
                            )
                          }}
                        />
                      </div>
                      <div className='sm:col-span-4'>
                        <Input
                          placeholder={t('Note (optional)')}
                          value={row.note}
                          onChange={(event) => {
                            const val = event.target.value
                            setChannelRows((prev) =>
                              prev.map((item) =>
                                item.channelId === row.channelId
                                  ? { ...item, note: val }
                                  : item
                              )
                            )
                          }}
                        />
                      </div>
                    </div>
                  )}
                  {row.pricingMode === 'per_output' && (
                    <p className='text-muted-foreground text-xs'>
                      {t(
                        'Each output uses the purchase price. Missing quantities count as one and are flagged in the report.'
                      )}
                    </p>
                  )}
                  {row.pricingMode === 'per_request' && (
                    <p className='text-muted-foreground text-xs'>
                      {t(
                        'One purchase per request, regardless of the selling price or number of outputs.'
                      )}
                    </p>
                  )}
                </div>
              )
            })}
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

      <div className='grid gap-4 sm:grid-cols-2'>
        <div className='space-y-1.5'>
          <Label htmlFor='profit-default-cost-ratio'>
            {t('Reference cost ratio (%)')}
          </Label>
          <Input
            id='profit-default-cost-ratio'
            type='number'
            min={0}
            max={1000}
            step='any'
            value={defaultCostRatioPct}
            onChange={(event) => setDefaultCostRatioPct(event.target.value)}
          />
          <p className='text-muted-foreground text-xs'>
            {t(
              'Reference for the calculator. Missing purchase prices stay pending.'
            )}
          </p>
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
      </div>

      <div className='bg-muted/30 space-y-2.5 rounded-md border p-3'>
        <div className='flex flex-wrap items-center justify-between gap-2'>
          <div className='flex items-center gap-1.5 text-xs font-medium'>
            <Calculator className='h-3.5 w-3.5' aria-hidden='true' />
            <span>{t('Cost and margin calculator')}</span>
          </div>
          {defaultQuickMetrics ? (
            <div className='flex flex-wrap items-center gap-2 text-xs tabular-nums'>
              <Badge variant='secondary' className='font-normal'>
                {t('Cost ratio')}:{' '}
                {formatEditableDecimal(defaultQuickMetrics.costRatioPercent, 2)}
                %
              </Badge>
              <span
                className={
                  defaultQuickMetrics.grossMarginPercent >= 0
                    ? 'font-medium text-emerald-600 dark:text-emerald-400'
                    : 'text-destructive font-medium'
                }
              >
                {t('Gross margin')}{' '}
                {formatSignedDecimal(defaultQuickMetrics.grossMarginPercent, 2)}
                %
              </span>
              <span className='text-muted-foreground'>
                {t('Spread')} {formatSignedDecimal(defaultQuickMetrics.spread)}
              </span>
            </div>
          ) : (
            <span className='text-muted-foreground text-xs'>
              {t(
                'Enter the purchase and selling prices to estimate the cost ratio and margin.'
              )}
            </span>
          )}
        </div>
        <div className='grid gap-2.5 sm:grid-cols-12 sm:items-end'>
          <div className='space-y-1 sm:col-span-5'>
            <Label
              htmlFor='profit-default-quick-upstream'
              className='text-muted-foreground text-xs'
            >
              {t('Upstream ratio / price')}
            </Label>
            <Input
              id='profit-default-quick-upstream'
              type='number'
              min={0}
              step='any'
              placeholder={t('e.g. 0.5 or 0.02')}
              value={defaultQuickUpstream}
              onChange={(event) =>
                handleDefaultQuickChange(
                  event.target.value,
                  defaultQuickPlatform
                )
              }
            />
          </div>
          <div className='space-y-1 sm:col-span-5'>
            <Label
              htmlFor='profit-default-quick-platform'
              className='text-muted-foreground text-xs'
            >
              {t('My ratio / price')}
            </Label>
            <Input
              id='profit-default-quick-platform'
              type='number'
              min={0}
              step='any'
              placeholder={t('e.g. 0.6 or 0.025')}
              value={defaultQuickPlatform}
              onChange={(event) =>
                handleDefaultQuickChange(
                  defaultQuickUpstream,
                  event.target.value
                )
              }
            />
          </div>
          <div className='sm:col-span-2'>
            <Button
              type='button'
              variant='outline'
              size='sm'
              className='w-full text-xs'
              onClick={() =>
                handleDefaultQuickChange(
                  defaultQuickUpstream,
                  formatEditableDecimal(defaultGroupRatio)
                )
              }
            >
              <Sparkles className='mr-1 h-3 w-3' aria-hidden='true' />
              {t('Default {{ratio}}', {
                ratio: formatEditableDecimal(defaultGroupRatio),
              })}
            </Button>
          </div>
        </div>
      </div>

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
    </Dialog>
  )
}
