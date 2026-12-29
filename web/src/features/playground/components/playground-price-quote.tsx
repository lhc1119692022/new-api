import { Coins } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/components/ui/tooltip'
import { useBillingTime } from '@/features/pricing/hooks/use-billing-time'
import { compileBillingExpression } from '@/features/pricing/lib/billing-expression/parser'
import {
  evaluateBillingExpression,
  readRequestPath,
} from '@/features/pricing/lib/billing-expression/runtime'
import { readConditionalTaskPricing } from '@/features/pricing/lib/billing-expression/task-display'
import { TIME_FUNCTIONS } from '@/features/pricing/lib/billing-expression/types'
import {
  getDynamicPriceEntries,
  getDynamicPriceUnitLabelKey,
  getDynamicPricingSummary,
  isUnconfiguredTaskUsageModel,
} from '@/features/pricing/lib/dynamic-price'
import { withGroupPricing } from '@/features/pricing/lib/group-pricing'
import { parseGroupRatio } from '@/features/pricing/lib/model-helpers'
import { officialPrice } from '@/features/pricing/lib/official-price'
import { withBasePricing } from '@/features/pricing/lib/plugin-pricing'
import { calculateTokenPrice } from '@/features/pricing/lib/price'
import { taskUsageUnitLabel } from '@/features/pricing/lib/task-price-display'
import type { PricingModel } from '@/features/pricing/types'
import { useStatus } from '@/hooks/use-status'
import { toIntlLocale } from '@/i18n/languages'
import { formatQuotedAmount } from '@/lib/currency'
import { cn } from '@/lib/utils'

import { extractImageReferenceCountFromPayload } from '../lib/image-routing'
import type { GroupOption } from '../types'

export function PlaygroundOfficialPrice(props: {
  price?: PricingModel['official_price']
}) {
  const { t, i18n } = useTranslation()
  const result = officialPrice.safeParse(props.price)
  if (!result.success) {
    return <span className='pg-compare-missing'>{t('Not provided')}</span>
  }
  const price = result.data
  const numbers = {
    locale: toIntlLocale(i18n.resolvedLanguage || i18n.language),
    digitsLarge: 4,
    digitsSmall: 8,
    abbreviate: false,
  }
  const values: string[] = []
  if (price.input_usd_per_million !== undefined) {
    values.push(
      `${t('Input')} ${formatQuotedAmount(price.input_usd_per_million, 'USD', numbers)} / ${t('1M token')}`
    )
  }
  if (price.output_usd_per_million !== undefined) {
    values.push(
      `${t('Output')} ${formatQuotedAmount(price.output_usd_per_million, 'USD', numbers)} / ${t('1M token')}`
    )
  }
  if (price.usd_per_request !== undefined) {
    values.push(
      `${formatQuotedAmount(price.usd_per_request, 'USD', numbers)} / ${t('request')}`
    )
  }
  return (
    <a
      className='pg-compare-authority'
      href={price.source_url}
      target='_blank'
      rel='noopener noreferrer'
      aria-label={`${t('Official list price')}: ${values.join(', ')}`}
    >
      {values.map((value) => (
        <span key={value}>{value}</span>
      ))}
    </a>
  )
}

type QuoteLine = {
  key: string
  label: string
  unit: string
  unitKind: 'token' | 'request' | 'image' | 'second' | 'count' | 'credit'
  platformUSD: number
  listUSD?: number
}

function validAmount(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
}

// ResolveVideoBillingRequestInput uses this order. A smart duration (-1)
// cannot be quoted as if the provider promised a one-second output.
function requestedVideoSeconds(body: unknown): number | undefined {
  for (const path of [
    'seconds',
    'duration',
    'parameters.seconds',
    'parameters.duration',
    'metadata.seconds',
    'metadata.duration',
  ]) {
    const raw = readRequestPath(body, path)
    if (raw === null || (typeof raw === 'string' && !raw.trim())) continue
    if (typeof raw !== 'number' && typeof raw !== 'string') return Number.NaN
    const seconds = Number(raw)
    return seconds === -1 ? undefined : seconds
  }
  return undefined
}

// Only an explicitly selected, schema-declared video resolution identifies a
// rate. Requested seconds, arbitrary body fields and examples are not usage.
function videoRateFacts(
  body: unknown,
  resolutions?: string[]
): Record<string, string> {
  if (!resolutions?.length) return {}
  let resolution: string | undefined
  for (const path of [
    'resolution',
    'parameters.resolution',
    'metadata.resolution',
  ]) {
    const raw = readRequestPath(body, path)
    if (raw === null) continue
    if (typeof raw !== 'string' || !raw.trim()) return {}
    const matches = resolutions.filter(
      (value) => value.toLowerCase() === raw.trim().toLowerCase()
    )
    if (matches.length !== 1 || (resolution && resolution !== matches[0])) {
      return {}
    }
    resolution = matches[0]
  }
  return resolution ? { resolution } : {}
}

export function PlaygroundPriceQuote(props: {
  model?: PricingModel
  group: string
  groups: GroupOption[]
  compact?: boolean
  minimal?: boolean
  mode?: 'image' | 'video' | 'audio'
  requestBody?: object
  imageRequests?: readonly object[]
}) {
  const { t, i18n } = useTranslation()
  const { status, loading } = useStatus()
  const { group, compact = false, minimal = false } = props
  const baseModel = props.mode
    ? props.model
    : props.model && withBasePricing(props.model)
  const model = baseModel ? withGroupPricing(baseModel, group) : undefined
  const billingTime = useBillingTime(model?.billing_expr)
  const renderFallback = (label: string) => {
    if (minimal) {
      return (
        <span
          className='pg-price-minimal is-muted'
          aria-label={t('Reference price')}
          title={label}
        >
          <Coins
            size={14}
            className='pg-price-minimal-icon'
            aria-hidden='true'
          />
          <span className='pg-price-minimal-value'>{label}</span>
        </span>
      )
    }
    if (compact) {
      return (
        <span
          className='pg-price-compact'
          aria-label={t('Reference price')}
          title={label}
        >
          {label}
        </span>
      )
    }
    return <span>{label}</span>
  }
  const multiplier = parseGroupRatio(
    props.groups.find((option) => option.value === group)?.ratio
  )
  const exchange = status?.usd_exchange_rate
  if (group === 'auto') {
    return renderFallback(t('Determined by the routed group'))
  }
  if (
    !model ||
    model.price_unconfigured ||
    !validAmount(multiplier) ||
    !model.enable_groups.some((name) => name === group || name === 'all')
  ) {
    return renderFallback(t('Unset price'))
  }
  if (!validAmount(exchange) || exchange === 0) {
    if (loading && !status) {
      return renderFallback(t('Loading'))
    }
    return renderFallback(t('CNY exchange rate unavailable'))
  }
  if (isUnconfiguredTaskUsageModel(model)) {
    return renderFallback(t('Not configured'))
  }
  const list = officialPrice.safeParse(model.official_price).data
  const source = list?.source_url
  const numbers = {
    locale: toIntlLocale(i18n.resolvedLanguage || i18n.language),
    digitsLarge: 4,
    digitsSmall: 8,
    abbreviate: false,
  }
  const tokenUnit = t('1M token')
  const lines: QuoteLine[] = []
  const requestedCount =
    props.requestBody && 'n' in props.requestBody
      ? props.requestBody.n
      : undefined
  const imageCaps =
    props.mode === 'image'
      ? model.model_contract?.variants.find(
          (variant) => variant.category === 'image'
        )?.capabilities
      : undefined
  const layerMode =
    !!imageCaps?.max_layers &&
    readRequestPath(props.requestBody, 'layer_decomposition') === true
  let imageCount: unknown =
    requestedCount === undefined || requestedCount === 0 ? 1 : requestedCount
  if (layerMode) {
    imageCount =
      readRequestPath(
        props.requestBody,
        'layer_decomposition_options.max_images'
      ) ?? imageCaps?.max_layers
    if (
      typeof imageCount !== 'number' ||
      !Number.isInteger(imageCount) ||
      imageCount < 2 ||
      imageCount > (imageCaps?.max_layers ?? 0)
    ) {
      return renderFallback(t('Tiered pricing'))
    }
  }
  const independent = props.mode === 'image' ? props.imageRequests : undefined
  let independentEstimateUSD: number | undefined
  let imageEstimateUSD: number | undefined
  let billedReferences = 0
  const sequential =
    readRequestPath(props.requestBody, 'sequential_image_generation') === 'auto'
  let batchSize = 1
  let duration: number | undefined
  if (
    model.billing_mode === 'tiered_expr' ||
    model.billing_plugin_variants?.length
  ) {
    const now = billingTime === undefined ? undefined : new Date(billingTime)
    const summary = getDynamicPricingSummary(model, { tokenUnit: 'M', now })
    if (!summary || model.billing_plugin_variants?.length) {
      return renderFallback(t('Tiered pricing'))
    }
    const compiled = compileBillingExpression(summary.rawExpression)
    if (compiled.status !== 'ready' || compiled.functions.has('header')) {
      return renderFallback(t('Tiered pricing'))
    }
    if (compiled.functions.has('fixed')) {
      // The runtime selects the actual request branch. Do not supply guessed
      // token counts, task facts or headers when that context is unavailable.
      const wantsImages = compiled.variables.has('image_count')
      const wantsSeconds = compiled.variables.has('video_seconds')
      const seconds = wantsSeconds
        ? requestedVideoSeconds(props.requestBody)
        : undefined
      if (wantsImages && typeof imageCount !== 'number') {
        return renderFallback(t('Tiered pricing'))
      }
      // An unknown quantity can only be used to show a flat unit rate,
      // never to select a quantity-dependent tier or to promise a total.
      if (
        ((wantsSeconds && seconds === undefined) ||
          (wantsImages && sequential)) &&
        (summary.tierCount !== 1 || summary.hasRequestRules)
      ) {
        return renderFallback(t('Tiered pricing'))
      }
      const evaluated = evaluateBillingExpression(compiled, {
        now,
        imageCount:
          wantsImages && typeof imageCount === 'number'
            ? imageCount
            : undefined,
        videoSeconds: seconds,
        request: props.requestBody ? { body: props.requestBody } : undefined,
      })
      if (
        evaluated.status !== 'success' ||
        evaluated.billingUnit !== 'request'
      ) {
        return renderFallback(t('Tiered pricing'))
      }
      let label = t('Per-call')
      let unit = t('request')
      let unitKind: QuoteLine['unitKind'] = 'request'
      if (evaluated.fixedQuantity === 'image_count') {
        batchSize = evaluated.imageCount ?? 1
        if (layerMode) {
          imageEstimateUSD = (evaluated.cost / 1_000_000) * multiplier
        }
        if (
          imageCaps?.reference_image_price !== undefined &&
          props.requestBody
        ) {
          const references = extractImageReferenceCountFromPayload(
            props.requestBody as Record<string, unknown>
          )
          const included = imageCaps.free_reference_images ?? 0
          if (
            !validAmount(imageCaps.reference_image_price) ||
            !Number.isInteger(included) ||
            included < 0 ||
            references > (imageCaps.max_images ?? 0)
          ) {
            return renderFallback(t('Tiered pricing'))
          }
          billedReferences = Math.max(0, references - included)
          // The input surcharge applies once, regardless of the reserved output count.
          imageEstimateUSD =
            (evaluated.cost / 1_000_000 +
              billedReferences * imageCaps.reference_image_price) *
            multiplier
        }
        label = t('Per image')
        unit = t('image')
        unitKind = 'image'
      } else if (evaluated.fixedQuantity === 'video_seconds') {
        duration = seconds
        label = t('Per Second')
        unit = t('s')
        unitKind = 'second'
      }
      // Independent prompts can match different price branches. Each request
      // reuses the same references and incurs its own input surcharge.
      if (independent?.length && independent.length > 1) {
        let cost = evaluated.cost
        for (const body of independent.slice(1)) {
          const next = evaluateBillingExpression(compiled, {
            now,
            imageCount: wantsImages ? 1 : undefined,
            request: { body },
          })
          if (
            next.status !== 'success' ||
            next.billingUnit !== 'request' ||
            next.fixedQuantity !== evaluated.fixedQuantity
          ) {
            return renderFallback(t('Tiered pricing'))
          }
          cost += next.cost
        }
        const surcharge =
          billedReferences * (imageCaps?.reference_image_price ?? 0)
        independentEstimateUSD =
          (cost / 1_000_000 + surcharge * independent.length) * multiplier
      }
      lines.push({
        key: 'fixed',
        label,
        unit,
        unitKind,
        platformUSD:
          (evaluated.cost / 1_000_000 / (duration ?? batchSize)) * multiplier,
        listUSD: unitKind === 'request' ? list?.usd_per_request : undefined,
      })
      if (billedReferences && imageCaps?.reference_image_price) {
        lines.push({
          key: 'references',
          label: `${t('Reference images')} × ${billedReferences}`,
          unit: t('image'),
          unitKind: 'image',
          platformUSD: imageCaps.reference_image_price * multiplier,
        })
      }
    } else {
      let effectiveEntries = summary.entries
      if (summary.isTaskUsage && model.billing_usage_schema) {
        const schema = model.billing_usage_schema
        const facts =
          props.mode === 'video'
            ? videoRateFacts(props.requestBody, schema.resolution?.enum)
            : {}
        const tiers = readConditionalTaskPricing(
          summary.rawExpression,
          schema,
          {
            facts,
            now: now ?? new Date(),
          }
        )
        if (tiers?.length !== 1) {
          return renderFallback(t('Tiered pricing'))
        }
        effectiveEntries = getDynamicPriceEntries(tiers[0], {
          tokenUnit: 'M',
          usageSchema: schema,
        })
      } else {
        if (
          summary.isSpecialExpression ||
          summary.hasRequestRules ||
          summary.tierCount !== 1 ||
          TIME_FUNCTIONS.some((name) => compiled.functions.has(name))
        ) {
          return renderFallback(t('Tiered pricing'))
        }
        const mediaEntries = summary.secondaryEntries.filter(
          (entry) => entry.variable?.group === 'media'
        )
        effectiveEntries = [...summary.primaryEntries, ...mediaEntries]
        if (!effectiveEntries.length) {
          effectiveEntries = summary.entries.slice(0, 3)
        }
      }
      for (const entry of effectiveEntries) {
        const unit = getDynamicPriceUnitLabelKey(entry)
        let listUSD: number | undefined
        if (entry.unit === 'token' && entry.field === 'inputPrice') {
          listUSD = list?.input_usd_per_million
        }
        if (entry.unit === 'token' && entry.field === 'outputPrice') {
          listUSD = list?.output_usd_per_million
        }
        if (entry.unit === 'request' && entry.field === 'modelPrice') {
          listUSD = list?.usd_per_request
        }
        lines.push({
          key: entry.key,
          label:
            entry.labelKind === 'schema'
              ? entry.shortLabel
              : t(entry.shortLabel),
          unit: taskUsageUnitLabel(
            entry,
            i18n.language,
            unit ? t(unit) : tokenUnit
          ),
          unitKind: entry.unit,
          platformUSD: entry.value * multiplier,
          listUSD,
        })
      }
    }
  } else if (model.quota_type === 1 && validAmount(model.model_price)) {
    const perImage =
      props.mode === 'image' && (requestedCount !== undefined || sequential)
    if (perImage) {
      if (
        typeof imageCount !== 'number' ||
        !Number.isInteger(imageCount) ||
        imageCount < 1 ||
        imageCount > 128
      ) {
        return renderFallback(t('Unset price'))
      }
      batchSize = imageCount
    }
    lines.push({
      key: 'request',
      label: perImage ? t('Per image') : t('Per-request'),
      unit: perImage ? t('image') : t('request'),
      unitKind: perImage ? 'image' : 'request',
      platformUSD: model.model_price * multiplier,
      listUSD: perImage ? undefined : list?.usd_per_request,
    })
  } else if (model.quota_type === 0 && validAmount(model.model_ratio)) {
    lines.push({
      key: 'input',
      label: t('Input'),
      unit: tokenUnit,
      unitKind: 'token',
      platformUSD: calculateTokenPrice(model, 'input', multiplier),
      listUSD: list?.input_usd_per_million,
    })
    if (validAmount(model.completion_ratio)) {
      lines.push({
        key: 'output',
        label: t('Output'),
        unit: tokenUnit,
        unitKind: 'token',
        platformUSD: calculateTokenPrice(model, 'output', multiplier),
        listUSD: list?.output_usd_per_million,
      })
    }
  }
  const quotes = lines.filter(
    (line) =>
      validAmount(line.platformUSD) && validAmount(line.platformUSD * exchange)
  )
  if (!quotes.length) return renderFallback(t('Unset price'))
  const hasList = Boolean(
    source && quotes.some((line) => validAmount(line.listUSD))
  )
  if (compact || minimal) {
    const sharedUnit = quotes.every((line) => line.unit === quotes[0].unit)
      ? quotes[0].unit
      : null
    const formattedLines = quotes.map((line) => ({
      ...line,
      platformCNY: formatQuotedAmount(
        line.platformUSD * exchange,
        'CNY',
        numbers
      ),
      listedUSD:
        source && validAmount(line.listUSD)
          ? formatQuotedAmount(line.listUSD, 'USD', numbers)
          : undefined,
    }))
    const platformTitle = `${t('Platform price')} · CNY: ${formattedLines
      .map((line) => `${line.label} ${line.platformCNY} / ${line.unit}`)
      .join(' · ')}`
    const listParts = formattedLines
      .filter((line) => line.listedUSD)
      .map((line) => `${line.label} ${line.listedUSD} / ${line.unit}`)
    const tooltip = hasList
      ? `${platformTitle} | ${t('Publisher list price')}: ${listParts.join(' · ')}`
      : `${platformTitle} | ${t('No published list price')}`
    if (minimal) {
      const hasTokenLine = formattedLines.some(
        (line) => line.unitKind === 'token'
      )
      const isDirectPerCall =
        formattedLines.length === 1 &&
        (formattedLines[0].unitKind === 'request' ||
          (formattedLines[0].unitKind === 'image' && !sequential))
      let minimalValue: string
      let minimalMuted = false
      if (hasTokenLine) {
        minimalValue = t('Token-based')
        minimalMuted = true
      } else if (
        independent &&
        independent.length > 1 &&
        (isDirectPerCall || independentEstimateUSD !== undefined)
      ) {
        const total =
          (independentEstimateUSD ??
            quotes[0].platformUSD * independent.length) * exchange
        if (!validAmount(total)) return renderFallback(t('Tiered pricing'))
        minimalValue = formatQuotedAmount(total, 'CNY', numbers)
      } else if (
        imageEstimateUSD !== undefined &&
        (billedReferences > 0 || layerMode)
      ) {
        if (!validAmount(imageEstimateUSD * exchange)) {
          return renderFallback(t('Tiered pricing'))
        }
        const total = formatQuotedAmount(
          imageEstimateUSD * exchange,
          'CNY',
          numbers
        )
        minimalValue = layerMode ? `≤ ${total}` : total
      } else if (isDirectPerCall) {
        minimalValue =
          batchSize > 1
            ? `${formatQuotedAmount(quotes[0].platformUSD * exchange * batchSize, 'CNY', numbers)} (${batchSize} × ${formattedLines[0].platformCNY})`
            : formattedLines[0].platformCNY
      } else if (formattedLines.length === 1) {
        const line = formattedLines[0]
        minimalValue = `${line.platformCNY} / ${line.unit}`
        if (duration !== undefined) {
          const total = formatQuotedAmount(
            line.platformUSD * exchange * duration,
            'CNY',
            numbers
          )
          minimalValue = `${total} (${duration} × ${minimalValue})`
        }
      } else if (sharedUnit) {
        minimalValue = `${formattedLines.map((line) => line.platformCNY).join(' / ')} / ${sharedUnit}`
      } else {
        minimalValue = formattedLines
          .map((line) => `${line.platformCNY} / ${line.unit}`)
          .join(' · ')
      }
      return (
        <TooltipProvider delay={150}>
          <Tooltip>
            <TooltipTrigger
              render={
                <span
                  className={cn(
                    'pg-price-minimal tabular-nums',
                    minimalMuted && 'is-muted'
                  )}
                  aria-label={t('Reference price')}
                  tabIndex={0}
                />
              }
            >
              <Coins
                size={14}
                className='pg-price-minimal-icon'
                aria-hidden='true'
              />
              <span className='pg-price-minimal-value'>{minimalValue}</span>
            </TooltipTrigger>
            <TooltipContent
              side='top'
              align='end'
              className='flex-col items-start gap-1 py-2 text-left tabular-nums'
            >
              <span className='opacity-75'>{t('Platform price')} · CNY</span>
              {formattedLines.map((line) => (
                <div
                  key={line.key}
                  className='flex w-full items-baseline justify-between gap-4'
                >
                  <span className='opacity-80'>{line.label}</span>
                  <span className='font-medium whitespace-nowrap'>
                    {line.platformCNY} / {line.unit}
                  </span>
                </div>
              ))}
              {layerMode && (
                <span>
                  {t(
                    'Layers are estimated at the selected limit and billed by the number delivered.'
                  )}
                </span>
              )}
              {hasList && listParts.length > 0 && (
                <span className='border-background/20 mt-0.5 border-t pt-1 opacity-75'>
                  {t('Publisher list price')}: {listParts.join(' · ')}
                </span>
              )}
            </TooltipContent>
          </Tooltip>
        </TooltipProvider>
      )
    }
    let summaryText: string
    if (
      sharedUnit &&
      formattedLines.length === 1 &&
      formattedLines[0].key === 'request'
    ) {
      summaryText = `${formattedLines[0].platformCNY} / ${sharedUnit}`
    } else if (sharedUnit) {
      summaryText = `${formattedLines.map((line) => `${line.label} ${line.platformCNY}`).join(' · ')} / ${sharedUnit}`
    } else {
      summaryText = formattedLines
        .map((line) => `${line.label} ${line.platformCNY} / ${line.unit}`)
        .join(' · ')
    }
    return (
      <span
        className='pg-price-compact tabular-nums'
        aria-label={t('Reference price')}
        title={tooltip}
      >
        {summaryText}
      </span>
    )
  }
  return (
    <div
      className='flex min-w-0 flex-col gap-1 text-xs tabular-nums'
      aria-label={t('Reference price')}
    >
      <div className='text-muted-foreground flex flex-wrap items-baseline gap-x-2'>
        <span>{t('Platform price')} · CNY</span>
        {hasList ? (
          <a
            href={source}
            target='_blank'
            rel='noopener noreferrer'
            className='underline underline-offset-2'
          >
            {t('Publisher list price')}
          </a>
        ) : (
          <span>{t('No published list price')}</span>
        )}
      </div>
      <div className='flex flex-wrap gap-x-4 gap-y-1'>
        {quotes.map((line) => {
          const listed =
            source && validAmount(line.listUSD)
              ? formatQuotedAmount(line.listUSD, 'USD', numbers)
              : undefined
          return (
            <span key={line.key} className='inline-flex items-baseline gap-1'>
              <span>{line.label}</span>
              {listed &&
                (validAmount(line.listUSD) &&
                line.listUSD > line.platformUSD ? (
                  <del
                    className='text-muted-foreground'
                    title={t('Publisher list price')}
                  >
                    {listed}
                  </del>
                ) : (
                  <span
                    className='text-muted-foreground'
                    title={t('Publisher list price')}
                  >
                    {listed}
                  </span>
                ))}
              <strong>
                {formatQuotedAmount(
                  line.platformUSD * exchange,
                  'CNY',
                  numbers
                )}
              </strong>
              <span className='text-muted-foreground'>/ {line.unit}</span>
            </span>
          )
        })}
      </div>
    </div>
  )
}
