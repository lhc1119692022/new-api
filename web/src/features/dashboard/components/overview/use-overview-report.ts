import { useQueries, type UseQueryResult } from '@tanstack/react-query'
import dayjs from 'dayjs'
import { useMemo, useState } from 'react'

import { getUserQuotaDates } from '@/features/dashboard/api'
import type { TrendBucket } from '@/features/dashboard/lib/trend'
import type { QuotaDataItem } from '@/features/dashboard/types'
import { useStatus } from '@/hooks/use-status'
import { CHART_COLORS, getChartSeriesColor } from '@/lib/colors'
import { formatCompactNumber } from '@/lib/format'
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

export type OverviewModelSummary = OverviewModelUsage & {
  name: string
  color: string
  officialQuota?: number
}

export type OverviewTrendBucket = TrendBucket & {
  models: ReadonlyMap<string, OverviewModelUsage>
  input: number | null
  output: number | null
  cacheRead: number | null
  cacheCreation: number | null
  officialQuota?: number
}

export function formatUsageCount(value: number) {
  return formatCompactNumber(value, 'en-US')
}

export const overviewModelColors = CHART_COLORS

const emptyRows: QuotaDataItem[] = []

export function summarizeOverviewModels(
  rows: QuotaDataItem[]
): OverviewModelSummary[] {
  const perModel = new Map<
    string,
    OverviewModelUsage & {
      name: string
      officialQuotaSum: number
      hasOfficialQuota: boolean
    }
  >()
  for (const row of rows) {
    const name = row.model_name?.trim() ?? ''
    const item = perModel.get(name) ?? {
      name,
      quota: 0,
      count: 0,
      token: 0,
      officialQuotaSum: 0,
      hasOfficialQuota: true,
    }
    const rowQuota = Number(row.quota) || 0
    item.quota += rowQuota
    item.count += Number(row.count) || 0
    item.token += Number(row.token_used) || 0
    if (
      typeof row.official_quota === 'number' &&
      Number.isFinite(row.official_quota)
    ) {
      item.officialQuotaSum += Math.max(0, row.official_quota)
    } else {
      item.hasOfficialQuota = false
    }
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
      name: item.name,
      quota: item.quota,
      count: item.count,
      token: item.token,
      officialQuota: item.hasOfficialQuota ? item.officialQuotaSum : undefined,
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
  const buckets = Array.from(
    { length: Math.ceil(count / stride) },
    (_, index) => ({
      startedAt: first.add(index * stride, unit).unix(),
      quota: 0,
      count: 0,
      token: 0,
      input: 0 as number | null,
      output: 0 as number | null,
      cacheRead: 0 as number | null,
      cacheCreation: 0 as number | null,
      officialQuotaSum: 0,
      hasOfficialQuota: true,
      models: new Map<string, OverviewModelUsage>(),
    })
  )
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
    if (
      typeof row.official_quota === 'number' &&
      Number.isFinite(row.official_quota)
    ) {
      bucket.officialQuotaSum += Math.max(0, row.official_quota)
    } else {
      bucket.hasOfficialQuota = false
    }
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
  return buckets.map((bucket) => ({
    startedAt: bucket.startedAt,
    quota: bucket.quota,
    count: bucket.count,
    token: bucket.token,
    input: bucket.input,
    output: bucket.output,
    cacheRead: bucket.cacheRead,
    cacheCreation: bucket.cacheCreation,
    officialQuota:
      bucket.models.size > 0 && bucket.hasOfficialQuota
        ? bucket.officialQuotaSum
        : undefined,
    models: bucket.models,
  }))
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
  const rows = query.rows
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
