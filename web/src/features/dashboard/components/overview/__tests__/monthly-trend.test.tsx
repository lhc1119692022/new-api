import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it, vi } from 'vitest'

import { OverviewTrendChart } from '../overview-trend-chart'
import {
  summarizeOverviewModels,
  type OverviewTrendBucket,
} from '../use-overview-report'

function monthlyUsage() {
  const buckets: OverviewTrendBucket[] = Array.from(
    { length: 30 },
    (_, index) => ({
      startedAt: new Date(2026, 6, index + 1).getTime() / 1000,
      count: 0,
      token: 0,
      input: 0,
      output: 0,
      quota: 0,
      cacheRead: 0,
      cacheCreation: 0,
      models: new Map(),
    })
  )
  const models = summarizeOverviewModels(
    ['Alpha', 'Beta', 'Gamma', 'Delta', 'Epsilon', 'Zeta'].map(
      (name, index) => ({
        model_name: name,
        created_at: buckets[29].startedAt,
        count: 6 - index,
        quota: 500000,
        token_used: 50,
      })
    )
  )
  buckets[29] = {
    ...buckets[29],
    count: 21,
    token: 300,
    quota: 3000000,
    models: new Map(models.map((model) => [model.name, model])),
  }
  return {
    buckets,
    models,
    granularity: 'day' as const,
    metric: 'count' as const,
  }
}

it('reports unavailable days separately from recorded zeroes and draws a line only for available dates', async () => {
  const user = userEvent.setup()
  const report = monthlyUsage()
  render(
    <OverviewTrendChart
      {...report}
      availableStart={report.buckets[27].startedAt}
    />
  )
  const chart = screen.getByRole('slider', { name: 'Usage trend' })
  await user.tab()
  expect(chart).toHaveAccessibleName('Usage trend')
  expect(chart).toHaveAttribute(
    'aria-valuetext',
    expect.stringContaining('No data for this date')
  )
  expect(screen.getByText('No data for this date')).toBeVisible()
  expect(screen.queryByText('Requests')).toBeNull()
  await user.keyboard('{End}{ArrowLeft}')
  expect(chart).toHaveAttribute(
    'aria-valuetext',
    expect.stringContaining('Requests 0')
  )
  expect(chart.querySelector('path.overview-usage-line')).toHaveAttribute(
    'd',
    expect.stringMatching(/^M[\d.]+,[\d.]+C[^C]+C[^C]+$/)
  )
})

it('can inspect a small model in a busy day without a long tooltip or misleading all-model totals', async () => {
  const user = userEvent.setup()
  const report = monthlyUsage()
  render(<OverviewTrendChart {...report} />)
  const chart = screen.getByRole('slider', { name: 'Usage trend' })
  await user.tab()
  await user.keyboard('{End}')
  expect(chart).toHaveAttribute(
    'aria-valuetext',
    expect.stringContaining('Requests 21')
  )
  expect(screen.getByText('Other models')).toBeVisible()
  const models = within(screen.getByRole('group', { name: 'Models' }))
  const zeta = models.getByRole('button', { name: 'Zeta' })
  await user.click(zeta)
  await user.unhover(zeta)
  chart.focus()
  await user.keyboard('{End}')
  expect(zeta).toHaveAttribute('aria-pressed', 'true')
  expect(chart).toHaveAttribute(
    'aria-valuetext',
    expect.stringContaining('Requests 1')
  )
  expect(chart).toHaveAttribute(
    'aria-valuetext',
    expect.stringContaining('Tokens 50')
  )
  expect(screen.queryByText('Other models')).toBeNull()
  await user.keyboard('{Escape}')
  expect(screen.queryByText('Requests')).toBeNull()
})

it('keeps endpoint labels readable after the panel shrinks to a narrow column', () => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(private onResize: ResizeObserverCallback) {}
      observe() {
        this.onResize(
          [{ contentRect: { width: 320 } } as ResizeObserverEntry],
          this
        )
      }
      unobserve() {}
      disconnect() {}
    }
  )
  try {
    render(<OverviewTrendChart {...monthlyUsage()} />)
    const chart = screen.getByRole('slider', { name: 'Usage trend' })
    const labels = [...chart.querySelectorAll('text[text-anchor="middle"]')]
    expect(labels[0]).toHaveTextContent('7/1')
    expect(labels.at(-1)).toHaveTextContent('7/30')
    expect(labels.length).toBeLessThanOrEqual(5)
    expect(Number(labels.at(-1)?.getAttribute('x'))).toBeLessThan(320)
  } finally {
    vi.unstubAllGlobals()
  }
})

it('keeps the pointer targets inside the plot for short ranges including just one observation', () => {
  const report = monthlyUsage()
  const { rerender } = render(
    <OverviewTrendChart {...report} buckets={report.buckets.slice(-2)} />
  )
  const chart = screen.getByRole('slider', { name: 'Usage trend' })
  const width = Number(chart.getAttribute('viewBox')?.split(' ')[2])
  for (const target of chart.querySelectorAll('rect.dash-chart-hit')) {
    const start = Number(target.getAttribute('x'))
    expect(start).toBeGreaterThanOrEqual(0)
    expect(start + Number(target.getAttribute('width'))).toBeLessThanOrEqual(
      width
    )
  }
  rerender(
    <OverviewTrendChart {...report} buckets={report.buckets.slice(-1)} />
  )
  const dot = chart.querySelector('circle')
  expect(Number(dot?.getAttribute('cx'))).toBeGreaterThan(width * 0.4)
  expect(Number(dot?.getAttribute('cx'))).toBeLessThan(width * 0.6)
})
