import { useQueries, type UseQueryResult } from '@tanstack/react-query'
import dayjs from 'dayjs'
import { useMemo, useState } from 'react'

import { getUserQuotaDates } from '@/features/dashboard/api'
import type { TrendBucket } from '@/features/dashboard/lib/trend'
import type { QuotaDataItem } from '@/features/dashboard/types'
import { usePricingData } from '@/features/pricing/hooks/use-pricing-data'
import { useStatus } from '@/hooks/use-status'
import { CHART_COLORS, getChartSeriesColor } from '@/lib/colors'
import { formatCompactNumber } from '@/lib/format'
import { getModelCategories } from '@/lib/model-task-capabilities'
import { requireServerSuccess } from '@/lib/server-error-message'
import type { TimeGranularity } from '@/lib/time'
import { useAuthStore } from '@/stores/auth-store'

export const overviewPeriods = {
  today: {
    label: 'Today',
    title: 'Today’s spending and requests',
    meta: 'Hourly buckets',
    spendLabel: 'Today’s spending',
    requestsLabel: 'Today’s requests',
    tokensLabel: 'Today’s token usage',
    periodBadge: 'TODAY',
    days: 1,
  },
  '7d': {
    label: '7 Days',
    title: 'Spending and requests in the last 7 days',
    meta: 'Daily buckets',
    spendLabel: 'Spending in the last 7 days',
    requestsLabel: 'Requests in the last 7 days',
    tokensLabel: 'Token usage in the last 7 days',
    periodBadge: '7D',
    days: 7,
  },
  '30d': {
    label: '30 days',
    title: 'Spending and requests in the last 30 days',
    meta: 'Daily buckets',
    spendLabel: 'Spending in the last 30 days',
    requestsLabel: 'Requests in the last 30 days',
    tokensLabel: 'Token usage in the last 30 days',
    periodBadge: '30D',
    days: 30,
  },
  all: {
    label: 'All',
    title: 'Spending and requests over the available period',
    meta: 'Monthly buckets',
    spendLabel: 'Spending over the available period',
    requestsLabel: 'Requests over the available period',
    tokensLabel: 'Token usage over the available period',
    periodBadge: 'ALL',
    days: 0,
  },
} as const

export type OverviewRange = keyof typeof overviewPeriods

export type OverviewModelUsage = {
  quota: number
  count: number
  token: number
}

type StandardPricing = {
  hasText?: boolean
  hasNonText?: boolean
  officialQuota?: number
}

// An unavailable text price invalidates the subtotal. An excluded request
// never does, including when one model serves both kinds of request.
function addStandardPrice(total: StandardPricing, row: QuotaDataItem): void {
  if (row.has_non_text || !row.text_inference) total.hasNonText = true
  if (!row.text_inference) return
  if (!total.hasText) total.officialQuota = 0
  total.hasText = true
  const price = row.official_quota
  if (price == null || !Number.isFinite(price) || price < 0) {
    total.officialQuota = undefined
  } else if (total.officialQuota != null) {
    total.officialQuota += price
  }
}

export type OverviewModelSummary = OverviewModelUsage &
  StandardPricing & {
    name: string
    color: string
  }

export type OverviewTrendBucket = TrendBucket &
  StandardPricing & {
    models: ReadonlyMap<string, OverviewModelUsage>
    input: number | null
    output: number | null
    cacheRead: number | null
    cacheCreation: number | null
  }

export function formatUsageCount(value: number) {
  return formatCompactNumber(value, 'en-US')
}

export const overviewModelColors = CHART_COLORS

const emptyRows: QuotaDataItem[] = []

export function summarizeOverviewModels(
  rows: QuotaDataItem[]
): OverviewModelSummary[] {
  const perModel = new Map<string, Omit<OverviewModelSummary, 'color'>>()
  for (const row of rows) {
    const name = row.model_name?.trim() ?? ''
    const item = perModel.get(name) ?? {
      name,
      quota: 0,
      count: 0,
      token: 0,
    }
    const rowQuota = Number(row.quota) || 0
    item.quota += rowQuota
    item.count += Number(row.count) || 0
    item.token += Number(row.token_used) || 0
    addStandardPrice(item, row)
    perModel.set(name, item)
  }
  return [...perModel.values()]
    .sort(
      (left, right) =>
        right.quota - left.quota ||
        right.count - left.count ||
        right.token - left.token ||
        left.name.localeCompare(right.name)
    )
    .map((item, index) => ({
      ...item,
      color: getChartSeriesColor(index),
    }))
}

export function buildOverviewBuckets(
  rows: QuotaDataItem[],
  range: OverviewRange,
  start: number,
  end: number
): OverviewTrendBucket[] {
  if (range === 'today') {
    const day = dayjs.unix(start)
    return buildUsageBuckets(
      rows,
      'hour',
      day.startOf('day').unix(),
      day.endOf('day').unix()
    )
  }
  return buildUsageBuckets(
    rows,
    range === 'all' ? 'month' : 'day',
    start,
    end,
    365
  )
}

export function addReportedTokens(total: number | null, value?: number | null) {
  if (total == null || value == null || !Number.isFinite(value) || value < 0) {
    return null
  }
  return total + value
}

export function buildUsageBuckets(
  rows: QuotaDataItem[],
  unit: TimeGranularity | 'month',
  start: number,
  end: number,
  maxBuckets = 180
): OverviewTrendBucket[] {
  const first = dayjs.unix(start).startOf(unit)
  const last = dayjs.unix(end).startOf(unit)
  const count = Math.max(1, last.diff(first, unit) + 1)
  const stride = Math.ceil(count / maxBuckets)
  const buckets: (Omit<OverviewTrendBucket, 'models'> & {
    models: Map<string, OverviewModelUsage>
  })[] = Array.from({ length: Math.ceil(count / stride) }, (_, index) => ({
    startedAt: first.add(index * stride, unit).unix(),
    quota: 0,
    count: 0,
    token: 0,
    input: 0,
    output: 0,
    cacheRead: 0,
    cacheCreation: 0,
    models: new Map<string, OverviewModelUsage>(),
  }))
  for (const row of rows) {
    if (row.created_at < start || row.created_at > end) continue
    const index = Math.floor(
      dayjs.unix(row.created_at).startOf(unit).diff(first, unit) / stride
    )
    const bucket = buckets[index]
    if (!bucket) continue
    const quota = Number(row.quota) || 0
    const countValue = Number(row.count) || 0
    const token = Number(row.token_used) || 0
    bucket.quota += quota
    bucket.count += countValue
    bucket.token += token
    bucket.input = addReportedTokens(bucket.input, row.input_tokens)
    bucket.output = addReportedTokens(bucket.output, row.output_tokens)
    bucket.cacheRead = addReportedTokens(
      bucket.cacheRead,
      row.cache_read_tokens
    )
    bucket.cacheCreation = addReportedTokens(
      bucket.cacheCreation,
      row.cache_creation_tokens
    )
    addStandardPrice(bucket, row)
    const modelName = row.model_name?.trim() ?? ''
    const existing = bucket.models.get(modelName)
    if (existing) {
      existing.quota += quota
      existing.count += countValue
      existing.token += token
    } else {
      bucket.models.set(modelName, {
        quota,
        count: countValue,
        token,
      })
    }
  }
  return buckets
}

type UsageWindow = { start: number; end: number }
type UsageResult = { end: number; rows: QuotaDataItem[] }

function dailyWindows(
  today: number,
  days: number,
  maxDays: number
): UsageWindow[] {
  const lastDay = dayjs.unix(today)
  const start = lastDay.subtract(days - 1, 'day').unix()
  const monthStart = lastDay.subtract(29, 'day').unix()
  const windows: UsageWindow[] = []
  let end = lastDay.endOf('day').unix()
  while (end >= start) {
    const alignMonth = days === 365 && maxDays < days && end >= monthStart
    const first = Math.max(
      alignMonth ? monthStart : start,
      dayjs
        .unix(end)
        .startOf('day')
        .subtract(maxDays - 1, 'day')
        .unix(),
      end - maxDays * 86400
    )
    windows.push({ start: first, end })
    end = first - 1
  }
  return windows
}

const queuedWindows: (() => void)[] = []
let activeWindows = 0

async function fetchPersonalUsage(
  window: UsageWindow,
  unit: 'hour' | 'day',
  signal: AbortSignal
): Promise<UsageResult> {
  if (activeWindows >= 3) {
    await new Promise<void>((resolve) => queuedWindows.push(resolve))
  } else {
    activeWindows++
  }
  try {
    signal.throwIfAborted()
    const end = Math.min(window.end, dayjs().unix())
    const response = requireServerSuccess(
      await getUserQuotaDates(
        {
          start_timestamp: window.start,
          end_timestamp: end,
          default_time: unit,
        },
        false,
        signal
      )
    )
    const rows = (response.data ?? emptyRows).filter(
      (row) => row.created_at >= window.start && row.created_at <= end
    )
    return { end, rows }
  } finally {
    const next = queuedWindows.shift()
    if (next) next()
    else activeWindows--
  }
}

function combineWindows(results: UseQueryResult<UsageResult>[]) {
  const isError = results.some((result) => result.isError)
  const isSuccess = results.every((result) => result.isSuccess)
  return {
    isError,
    isSuccess,
    isPending: !isError && !isSuccess,
    end: results[0]?.data?.end,
    rows: isSuccess
      ? results.flatMap((result) => result.data?.rows ?? emptyRows)
      : emptyRows,
    refetch: () =>
      Promise.all(
        results
          .filter((result) => result.isError)
          .map((result) => result.refetch())
      ),
  }
}

function usePersonalUsage(range: OverviewRange, days: number) {
  const userId = useAuthStore((state) => state.auth.user?.id)
  const { status, loading } = useStatus()
  const maxDays = Math.max(1, status?.log_max_range_days || 365)
  const today = dayjs().startOf('day').unix()
  const windows = useMemo(
    () =>
      days
        ? dailyWindows(today, days, maxDays)
        : [{ start: 0, end: dayjs.unix(today).endOf('day').unix() }],
    [today, days, maxDays]
  )
  const unit = range === 'today' ? 'hour' : 'day'
  const query = useQueries({
    queries: windows.map((window) => ({
      queryKey: [
        'dashboard',
        'overview',
        'report',
        userId,
        unit,
        window.start,
        window.end,
        maxDays,
      ],
      queryFn: ({ signal }: { signal: AbortSignal }) =>
        fetchPersonalUsage(window, unit, signal),
      enabled: userId != null && !loading,
      staleTime: window.end < today ? 30 * 60_000 : 60_000,
      meta: { errorToast: false },
    })),
    combine: combineWindows,
  })
  const end = query.end ?? today
  const start = windows.at(-1)?.start || Math.max(0, end - maxDays * 86400)
  // During a rolling upgrade, never trust a legacy numeric reference alone.
  // Resolve unclassified rows once so the pie and KPI use the same scope.
  const needsCatalog = query.rows.some(
    (row) => row.text_inference == null && row.official_quota != null
  )
  const catalog = usePricingData(needsCatalog)
  const rows = useMemo(() => {
    if (!needsCatalog || !catalog.models.length) return query.rows
    const textModels = new Set(
      catalog.models
        .filter((model) => getModelCategories(model).includes('text'))
        .map((model) => model.model_name)
    )
    return query.rows.map((row) =>
      row.text_inference == null && textModels.has(row.model_name?.trim() ?? '')
        ? { ...row, text_inference: true }
        : row
    )
  }, [catalog.models, needsCatalog, query.rows])
  const buckets = useMemo(
    () => buildOverviewBuckets(rows, range, start, end),
    [range, rows, start, end]
  )
  const models = useMemo(() => summarizeOverviewModels(rows), [rows])
  return { query, start, end, rows, buckets, models }
}

export function useOverviewReport() {
  const [range, setRange] = useState<OverviewRange>('today')
  const period = overviewPeriods[range]
  const usage = usePersonalUsage(range, period.days)
  return { range, setRange, ...usage, ...period }
}

export type OverviewReport = ReturnType<typeof useOverviewReport>

export function useOverviewDailyReport(days: 30 | 365) {
  const usage = usePersonalUsage('30d', days)
  return { days, ...usage, availableStart: usage.start }
}

export type OverviewDailyReport = ReturnType<typeof useOverviewDailyReport>
