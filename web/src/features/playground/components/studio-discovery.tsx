import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import type { TFunction } from 'i18next'
import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'

import { ErrorState } from '@/components/error-state'
import { Button } from '@/components/ui/button'
import { Table } from '@/components/ui/table'
import {
  getCreationPresetsErrorMessage,
  presetAvailable,
  supportsStudioTask,
  useCreationPresets,
  type StudioMode,
} from '@/features/creation/presets'
import { SceneArt } from '@/features/creation/scene-art'
import { getPerfMetricsSummary } from '@/features/performance-metrics/api'
import { formatUptimePct } from '@/features/performance-metrics/lib/format'
import type { PerfModelSummary } from '@/features/performance-metrics/types'
import { DEFAULT_TOKEN_UNIT, PRICE_MODES } from '@/features/pricing/constants'
import { usePricingData } from '@/features/pricing/hooks'
import { useBillingTime } from '@/features/pricing/hooks/use-billing-time'
import { resolveCatalogPriceDisplay } from '@/features/pricing/lib/catalog-display'
import {
  getDynamicPricingSummary,
  isUnconfiguredTaskUsageModel,
} from '@/features/pricing/lib/dynamic-price'
import {
  getGroupBillingExpr,
  withGroupPricing,
} from '@/features/pricing/lib/group-pricing'
import {
  parseGroupRatio,
  resolveDisplayGroup,
} from '@/features/pricing/lib/model-helpers'
import {
  isMeasuredRate,
  monitoringWindowLabel,
} from '@/features/pricing/lib/monitored-requests'
import { officialPrice } from '@/features/pricing/lib/official-price'
import { withBasePricing } from '@/features/pricing/lib/plugin-pricing'
import type { PricingModel } from '@/features/pricing/types'
import { toIntlLocale } from '@/i18n/languages'
import { withGroupContract } from '@/lib/model-contract'
import { requireServerSuccess } from '@/lib/server-error-message'
import { useSystemConfigStore } from '@/stores/system-config-store'

import type { BillingKeySummary } from '../hooks/use-billing-keys'
import {
  resolveComparisonFacts,
  resolveComparisonFormats,
} from '../lib/comparison-metadata'
import { resolveQuoteGroup } from '../lib/default-billing-key'
import type { GroupOption, ModelOption } from '../types'
import { PlaygroundOfficialPrice } from './playground-price-quote'

interface DiscoveryProps {
  mode: StudioMode
  group: string
  billingKey?: BillingKeySummary
  groups?: GroupOption[]
  currentModel: string
  currentPresetId?: string
  allowed: ModelOption[]
  loadingModels: boolean
  modelsError: Error | null
  retryModels: () => unknown
  busy: boolean
  onSelectModel: (model: string) => void
}

const titles = {
  chat: 'Text model comparison',
  image: 'Image model comparison',
  video: 'Video model comparison',
  audio: 'Audio model comparison',
} as const

type CompareStatusTone =
  | 'available'
  | 'degraded'
  | 'unstable'
  | 'unavailable'
  | 'unmonitored'

interface CompareModelStatus {
  tone: CompareStatusTone
  label: string
  meta: string
  hint: string
}

interface CompareStatusState {
  perf: PerfModelSummary | undefined
  isError: boolean
  isPending: boolean
  monitoringHint: string
}

function resolveCompareModelStatus(
  state: CompareStatusState,
  t: TFunction
): CompareModelStatus {
  const rate = state.perf?.success_rate
  if (isMeasuredRate(rate)) {
    const meta = formatUptimePct(rate)
    if (rate >= 95) {
      return {
        tone: 'available',
        label: t('Available'),
        meta,
        hint: state.monitoringHint,
      }
    }
    if (rate >= 80) {
      return {
        tone: 'degraded',
        label: t('Degraded'),
        meta,
        hint: state.monitoringHint,
      }
    }
    if (rate < 30) {
      return {
        tone: 'unavailable',
        label: t('Not available'),
        meta,
        hint: state.monitoringHint,
      }
    }
    return {
      tone: 'unstable',
      label: t('Unstable'),
      meta,
      hint: state.monitoringHint,
    }
  }
  if (state.isError) {
    const fallback = t('Monitoring unavailable')
    return {
      tone: 'available',
      label: t('Available'),
      meta: fallback,
      hint: fallback,
    }
  }
  if (state.isPending) {
    return {
      tone: 'available',
      label: t('Available'),
      meta: '',
      hint: '',
    }
  }
  return {
    tone: 'unmonitored',
    label: t('Available'),
    meta: t('Not monitored'),
    hint: t(
      'Channel enabled; no request samples recorded in the last 24 hours.'
    ),
  }
}

function ComparisonModelPrice(props: {
  model: PricingModel
  group: string
  mode: DiscoveryProps['mode']
  priceRate: number
  usdExchangeRate: number
}) {
  const { t, i18n } = useTranslation()
  const currency = useSystemConfigStore((state) => state.config.currency)
  const selectedGroup = props.group
  const baseModel = useMemo(
    () => (props.mode === 'chat' ? withBasePricing(props.model) : props.model),
    [props.model, props.mode]
  )
  const displayGroup = useMemo(
    () => resolveDisplayGroup(baseModel, selectedGroup),
    [baseModel, selectedGroup]
  )
  const effectiveModel = useMemo(
    () => withGroupPricing(baseModel, displayGroup.group),
    [baseModel, displayGroup.group]
  )
  const billingTime = useBillingTime(effectiveModel.billing_expr)
  const dynamicPriceOptions = useMemo(
    () => ({
      groupRatioMultiplier: displayGroup.ratio,
      now: billingTime === undefined ? undefined : new Date(billingTime),
      tokenUnit: DEFAULT_TOKEN_UNIT,
      priceMode: PRICE_MODES.YOURS,
      showRechargePrice: true,
      priceRate: props.priceRate,
      usdExchangeRate: props.usdExchangeRate,
    }),
    [displayGroup.ratio, billingTime, props.priceRate, props.usdExchangeRate]
  )
  const dynamicSummary = useMemo(
    () => getDynamicPricingSummary(effectiveModel, dynamicPriceOptions),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [effectiveModel, dynamicPriceOptions, currency]
  )
  const catalogPrice = useMemo(
    () =>
      resolveCatalogPriceDisplay({
        baseModel: effectiveModel,
        displayGroup,
        dynamicSummary,
        dynamicPriceOptions,
        tokenUnit: DEFAULT_TOKEN_UNIT,
        priceMode: PRICE_MODES.YOURS,
        showRechargePrice: true,
        priceRate: props.priceRate,
        usdExchangeRate: props.usdExchangeRate,
        selectedGroup,
        language: i18n.language,
        t,
      }),
    [
      effectiveModel,
      displayGroup,
      dynamicSummary,
      dynamicPriceOptions,
      props.priceRate,
      props.usdExchangeRate,
      selectedGroup,
      i18n.language,
      t,
    ]
  )
  const hasOfficialPrice = officialPrice.safeParse(
    props.model.official_price
  ).success
  const hasGroupOverride = Boolean(
    getGroupBillingExpr(baseModel, displayGroup.group)
  )
  const hasCatalogPrice =
    (hasGroupOverride || !effectiveModel.price_unconfigured) &&
    !isUnconfiguredTaskUsageModel(effectiveModel) &&
    catalogPrice.primary !== '-'

  if (props.group === 'auto') {
    return (
      <span className='pg-compare-missing'>
        {t('Determined by the routed group')}
      </span>
    )
  }
  if (!hasCatalogPrice && !hasOfficialPrice) {
    return <span className='pg-compare-missing'>{t('Not provided')}</span>
  }
  if (!hasCatalogPrice) {
    return <PlaygroundOfficialPrice price={props.model.official_price} />
  }

  return (
    <div className='pg-compare-price-stack'>
      <span className='pg-compare-platform-price' title={catalogPrice.tooltip}>
        {catalogPrice.primary}
        {catalogPrice.suffix}
      </span>
      {hasOfficialPrice && (
        <span
          className='pg-compare-official-sub'
          title={t('Official list price')}
        >
          <PlaygroundOfficialPrice price={props.model.official_price} />
        </span>
      )}
    </div>
  )
}

export function StudioDiscovery(props: DiscoveryProps) {
  const { t, i18n } = useTranslation()
  const published = useCreationPresets()
  const catalog = usePricingData(!!props.group)
  const loading = catalog.isLoading || props.loadingModels
  const error = props.modelsError || catalog.error
  const allowed = new Map(props.allowed.map((item) => [item.value, item]))
  const groupOptions = new Map(
    (
      catalog.modelsByGroup.get(props.group) ??
      catalog.modelsByGroup.get('all') ??
      []
    ).map((model) => [model.model_name, model])
  )
  // 自动分组的实际候选可能由密钥单独指定，不以全站默认候选替代。
  const scopedModels = catalog.models.flatMap((model) => {
    const option = allowed.get(model.model_name)
    if (!option || model.model_contract?.variants.length === 0) return []
    const contract = option.modelContract
    if (!contract) {
      const legacy = groupOptions.get(option.value)
      return legacy && !model.model_contract ? [legacy] : []
    }
    const scoped = withGroupContract(
      { ...model, model_contract: contract },
      props.group
    )
    return scoped.model_contract.variants.length ? [scoped] : []
  })
  const access = {
    allowed: scopedModels.map((entry) => ({
      value: entry.model_name,
      label: entry.model_name,
      modelContract: entry.model_contract,
    })),
    catalog: scopedModels,
    loading,
    error,
  }
  const presets = (published.data ?? []).filter(
    (item) => item.mode === props.mode && presetAvailable(item, access)
  )
  const title = titles[props.mode]
  const columns =
    props.mode === 'chat'
      ? [t('Context window'), t('Supported efforts')]
      : [t('Input'), t('Output'), t('Capabilities')]
  const locale = toIntlLocale(i18n.language)
  const models = scopedModels.filter(
    (item) =>
      item.enable_groups?.length &&
      (supportsStudioTask(item, props.mode) ||
        (props.mode === 'image' && supportsStudioTask(item, 'image', 'edit')) ||
        (props.mode === 'video' && supportsStudioTask(item, 'video', 'i2v')))
  )
  const perfQuery = useQuery({
    queryKey: ['playground-compare-perf-metrics', 24],
    queryFn: async () => requireServerSuccess(await getPerfMetricsSummary(24)),
    enabled: Boolean(props.group) && models.length > 0,
    staleTime: 60_000,
    retry: false,
    meta: { errorToast: false, redirectOnInternalServerError: false },
  })
  const perfData = perfQuery.data?.data
  const perfMap = useMemo(() => {
    const map = new Map<string, PerfModelSummary>()
    for (const model of perfData?.models ?? []) {
      map.set(model.model_name, model)
    }
    return map
  }, [perfData])
  const monitoringHint = [
    t('Best group'),
    t(
      'Success rate excludes business rejections and includes the current partial hour.'
    ),
    monitoringWindowLabel(perfData),
  ]
    .filter(Boolean)
    .join(' · ')
  const retry = () => {
    if (catalog.error) void catalog.refetch()
    if (props.modelsError) void props.retryModels()
  }
  const modelError = error && (
    <ErrorState
      className='min-h-0'
      title={t('Failed to load models')}
      onRetry={retry}
    />
  )
  const waiting = (
    <p role='status' className='el-body-sm'>
      {t('Loading')}
    </p>
  )
  const selectKey = (
    <p className='pg-discovery-state'>
      {t('Select an API key to see available models and presets.')}
    </p>
  )
  const noScope =
    !props.group && (props.loadingModels ? waiting : modelError || selectKey)
  let presetContent
  if (noScope) presetContent = noScope
  else if (published.isError) {
    presetContent = (
      <div className='pg-preset-notice'>
        <span>{t(getCreationPresetsErrorMessage(published.error))}</span>
        <Button
          variant='outline'
          size='sm'
          onClick={() => void published.refetch()}
        >
          {t('Retry')}
        </Button>
      </div>
    )
  } else if (published.isLoading) {
    presetContent = waiting
  } else if (published.data?.length && modelError) {
    presetContent = modelError
  } else if (published.data?.length && loading) {
    presetContent = waiting
  } else if (!presets.length) {
    presetContent = (
      <p className='pg-discovery-state'>
        {t('No presets for this mode and group.')}
      </p>
    )
  } else {
    presetContent = (
      <div className='pg-preset-grid'>
        {presets.map((preset) => (
          <Link
            key={preset.id}
            to='/playground'
            search={{ preset: preset.id, group: props.group }}
            disabled={props.busy}
            className='pg-preset-card'
            aria-current={
              preset.id === props.currentPresetId ? 'true' : undefined
            }
          >
            <span className='pg-preset-art'>
              <SceneArt scene={preset} />
            </span>
            <span className='pg-preset-copy'>
              <span className='pg-preset-label'>
                {preset.category || preset.model}
              </span>
              <strong>{preset.title}</strong>
              <span className='pg-preset-prompt'>{preset.prompt}</span>
            </span>
          </Link>
        ))}
      </div>
    )
  }
  let modelContent
  if (noScope) modelContent = noScope
  else if (modelError) modelContent = modelError
  else if (loading) modelContent = waiting
  else if (!models.length) {
    modelContent = (
      <p className='pg-discovery-state'>{t('No models available')}</p>
    )
  } else {
    modelContent = (
      <div
        className='pg-compare-scroll'
        role='group'
        aria-labelledby='pg-models-title'
        tabIndex={0}
      >
        <Table
          withContainer={false}
          className='pg-compare-table'
          aria-labelledby='pg-models-title'
        >
          <colgroup>
            <col className='pg-model-column' />
            <col className='pg-price-column' />
            {columns.map((column) => (
              <col key={column} />
            ))}
            <col className='pg-endpoints-column' />
            <col className='pg-status-column' />
            <col className='pg-action-column' />
          </colgroup>
          <thead>
            <tr>
              {[
                t('Model'),
                t('Reference price'),
                ...columns,
                t('Request format'),
                t('Status'),
                t('Actions'),
              ].map((column) => (
                <th key={column} scope='col'>
                  {column}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {models.map((model) => {
              const current = model.model_name === props.currentModel
              const status = resolveCompareModelStatus(
                {
                  perf: perfMap.get(model.model_name),
                  isError: perfQuery.isError,
                  isPending: perfQuery.isPending,
                  monitoringHint,
                },
                t
              )
              const facts = resolveComparisonFacts(model, props.mode, {
                t,
                locale,
                chatControls: allowed.get(model.model_name)?.chatControls,
              })
              const quoteGroup = resolveQuoteGroup(
                props.group,
                model,
                props.billingKey,
                catalog.autoGroups,
                props.groups ?? []
              )
              const ratio = props.groups?.find(
                (option) => option.value === quoteGroup
              )?.ratio
              const quoteModel = props.groups
                ? {
                    ...model,
                    group_ratio: { [quoteGroup]: parseGroupRatio(ratio) },
                  }
                : model
              return (
                <tr key={model.model_name} aria-current={current || undefined}>
                  <th scope='row'>
                    <span className='pg-compare-model'>
                      <span className='pg-compare-dot' aria-hidden='true' />
                      <span className='pg-model-name' title={model.model_name}>
                        {model.model_name}
                      </span>
                    </span>
                  </th>
                  <td className='pg-compare-price'>
                    <ComparisonModelPrice
                      model={quoteModel}
                      mode={props.mode}
                      group={quoteGroup}
                      priceRate={catalog.usdExchangeRate}
                      usdExchangeRate={catalog.usdExchangeRate}
                    />
                  </td>
                  {[
                    ...facts,
                    resolveComparisonFormats(
                      model,
                      props.mode,
                      catalog.endpointMap
                    ),
                  ].map((value, index) => (
                    <td key={columns[index] ?? 'endpoints'}>
                      {value ? (
                        <span className='pg-compare-fact'>{value}</span>
                      ) : (
                        <span
                          className='pg-compare-missing'
                          title={t('Not provided by this source')}
                        >
                          {t('Not provided')}
                        </span>
                      )}
                    </td>
                  ))}
                  <td>
                    <span
                      className={`pg-compare-status-badge is-${status.tone}`}
                      title={status.hint || undefined}
                    >
                      <span
                        className='pg-compare-status-dot'
                        aria-hidden='true'
                      />
                      <span>{status.label}</span>
                      {status.meta && (
                        <span className='pg-compare-status-meta'>
                          {status.meta}
                        </span>
                      )}
                    </span>
                  </td>
                  <td>
                    {current ? (
                      <span className='pg-compare-current pg-compare-action'>
                        {t('Current model')}
                      </span>
                    ) : (
                      <Button
                        className='pg-compare-action'
                        variant='outline'
                        size='sm'
                        disabled={props.busy}
                        aria-label={t('Switch to {{model}}', {
                          model: model.model_name,
                          interpolation: { escapeValue: false },
                        })}
                        onClick={() => props.onSelectModel(model.model_name)}
                      >
                        {t('Select model')}
                      </Button>
                    )}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </Table>
      </div>
    )
  }
  return (
    <>
      <section
        className='pg-discovery-panel'
        aria-labelledby='pg-presets-title'
      >
        <div className='pg-discovery-head'>
          <h2 id='pg-presets-title'>{t('Scene presets')}</h2>
          <span className='el-body-sm'>
            {t('Open a preset to fill in its prompt and parameters.')}
          </span>
        </div>
        <div className='pg-discovery-content'>{presetContent}</div>
      </section>
      <section className='pg-discovery-panel' aria-labelledby='pg-models-title'>
        <div className='pg-discovery-head'>
          <div>
            <h2 id='pg-models-title'>{t(title)}</h2>
            <p className='pg-compare-subtitle'>
              {t(
                'Compare published specifications and prices. Switching models keeps your draft.'
              )}
            </p>
          </div>
          {props.group && !loading && !error && (
            <span className='pg-compare-count'>
              {t('{{count}} available models', { count: models.length })}
            </span>
          )}
        </div>
        <div className='pg-discovery-content pg-compare-content'>
          {modelContent}
        </div>
        {!!props.group && !error && !loading && models.length > 0 && (
          <p className='pg-compare-note'>
            {t(
              'Status combines active channel availability with observed 24-hour request success rates; models without recent samples are marked unmonitored.'
            )}
          </p>
        )}
      </section>
    </>
  )
}
