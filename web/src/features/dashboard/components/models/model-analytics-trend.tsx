import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

import type { QuotaDataItem } from '@/features/dashboard/types'
import type { TimeGranularity } from '@/lib/time'

import {
  OverviewTrendChart,
  UsageMetricSwitch,
  type OverviewMetric,
} from '../overview/overview-trend-chart'
import {
  buildUsageBuckets,
  summarizeOverviewModels,
} from '../overview/use-overview-report'

const titles = {
  quota: 'Quota consumption trend',
  count: 'Request count trend',
  token: 'Token throughput trend',
} as const

export function ModelAnalyticsTrend(props: {
  rows: QuotaDataItem[]
  start: number
  end: number
  granularity: TimeGranularity | 'month'
}) {
  const { t } = useTranslation()
  const [metric, setMetric] = useState<OverviewMetric>('quota')
  const buckets = useMemo(
    () =>
      buildUsageBuckets(props.rows, props.granularity, props.start, props.end),
    [props.rows, props.granularity, props.start, props.end]
  )
  const models = useMemo(
    () => summarizeOverviewModels(props.rows),
    [props.rows]
  )
  const title = t(titles[metric])

  return (
    <section className='dash-panel overview-report-trend' aria-label={title}>
      <div className='dash-panel-head'>
        <h2 className='dash-panel-title'>{title}</h2>
        <UsageMetricSwitch metric={metric} onChange={setMetric} />
      </div>
      {props.rows.length ? (
        <OverviewTrendChart
          label={title}
          buckets={buckets}
          models={models}
          metric={metric}
          granularity={props.granularity}
        />
      ) : (
        <p className='overview-report-state'>{t('No data available')}</p>
      )}
    </section>
  )
}
