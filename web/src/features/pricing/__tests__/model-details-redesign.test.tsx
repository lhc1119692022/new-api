/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.

For commercial licensing, please contact support@quantumnous.com
*/
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createInstance } from 'i18next'
import { I18nextProvider } from 'react-i18next'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import zh from '@/i18n/locales/zh.json'
import {
  DEFAULT_CURRENCY_CONFIG,
  useSystemConfigStore,
} from '@/stores/system-config-store'

import {
  ModelDetailsContent,
  ModelDetailsDrawer,
} from '../components/model-details'
import type { PricingModel } from '../types'

vi.mock('../components/model-details-performance', () => ({
  ModelDetailsPerformance: (props: { mode?: string }) => (
    <div data-testid='mock-trends' data-mode={props.mode ?? 'full'}>
      Mock Trends
    </div>
  ),
}))

let client: QueryClient

beforeEach(() => {
  client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity } },
  })
  useSystemConfigStore.getState().setConfig({
    currency: { ...DEFAULT_CURRENCY_CONFIG, quotaDisplayType: 'USD' },
  })
})

afterEach(() => {
  client.clear()
  useSystemConfigStore
    .getState()
    .setConfig({ currency: DEFAULT_CURRENCY_CONFIG })
})

function seedMonitoring(modelName: string) {
  const windowStart = 1789387200
  client.setQueryData(['perf-metrics', modelName, undefined, undefined], {
    model_name: modelName,
    summary: {
      success_rate: 99.6,
      avg_latency_ms: 1250,
      avg_tps: 68.4,
      cache_hit_rate: 42.5,
    },
    series: [
      {
        ts: windowStart,
        avg_ttft_ms: 320,
        avg_latency_ms: 1250,
        success_rate: 99.6,
        avg_tps: 68.4,
        cache_hit_rate: 42.5,
      },
    ],
    window_start: windowStart,
    window_end: windowStart + 3600,
    groups: [
      {
        group: 'vip',
        success_rate: 99.8,
        avg_latency_ms: 980,
        avg_ttft_ms: 240,
        avg_tps: 84.2,
        cache_hit_rate: 51.3,
        series: [
          {
            ts: windowStart,
            avg_ttft_ms: 240,
            avg_latency_ms: 980,
            success_rate: 99.8,
            avg_tps: 84.2,
            cache_hit_rate: 51.3,
          },
        ],
      },
      {
        group: 'default',
        success_rate: 98.5,
        avg_latency_ms: 1620,
        avg_ttft_ms: 410,
        avg_tps: 52.1,
        cache_hit_rate: null,
        series: [],
      },
    ],
  })
}

describe('ModelDetailsContent redesigned 2-panel drawer', () => {
  it('shows identical routes once and places a single close action after model docs', async () => {
    const onOpenChange = vi.fn()
    const modelName = 'kling-4.5-样片-受限'
    seedMonitoring(modelName)
    const pricing = {
      billing_expr: 'tier("480p", u("seconds") * 0.28)',
      billing_usage_schema: {
        seconds: { type: 'number' as const, unit: 'second' as const },
      },
    }
    render(
      <QueryClientProvider client={client}>
        <ModelDetailsDrawer
          open
          onOpenChange={onOpenChange}
          model={{
            ...pricing,
            id: 1,
            model_name: modelName,
            quota_type: 0,
            model_ratio: 0,
            completion_ratio: 1,
            supported_endpoint_types: ['openai-video'],
            enable_groups: ['default'],
            billing_plugin_variants: ['Relay A', 'Relay B'].map((name) => ({
              ...pricing,
              plugin_key: name,
              plugin_name: name,
              icon: 'text:XX',
            })),
          }}
          groupRatio={{ default: 1 }}
          usableGroup={{ default: { desc: '', ratio: 1 } }}
          endpointMap={{ 'openai-video': { path: '/v1/videos' } }}
          autoGroups={[]}
          priceRate={1}
          usdExchangeRate={1}
          tokenUnit='M'
        />
      </QueryClientProvider>
    )
    const drawer = await screen.findByRole('dialog')
    expect(drawer).not.toHaveTextContent(/Relay A|Relay B|XX/)
    expect(within(drawer).getAllByRole('tab')).toHaveLength(2)
    expect(within(drawer).getByText('¥0.28')).toBeVisible()
    const docs = within(drawer).getByRole('link', { name: 'Calling docs' })
    expect(docs).toHaveAttribute(
      'href',
      `/docs?doc=${encodeURIComponent(`model:${modelName}`)}`
    )
    const close = within(drawer).getByRole('button', { name: 'Close' })
    expect(docs.nextElementSibling).toBe(close)
    await userEvent.setup().click(close)
    expect(onOpenChange.mock.calls[0][0]).toBe(false)
  })

  it('renders 2 top tabs, first-glance specs, protocol-aware calling docs button, and fused group metrics', async () => {
    const onOpenDocs = vi.fn()
    const model: PricingModel = {
      id: 1,
      model_name: 'claude-opus-4-6',
      vendor_name: 'Anthropic',
      quota_type: 0,
      model_ratio: 2.5,
      completion_ratio: 5,
      cache_ratio: 0.1,
      context_length: 200_000,
      max_output_tokens: 32_000,
      input_modalities: ['text', 'image'],
      output_modalities: ['text'],
      supported_endpoint_types: ['anthropic', 'openai'],
      enable_groups: ['vip', 'default'],
      group_ratio: { vip: 0.5, default: 1 },
    }
    seedMonitoring(model.model_name)

    render(
      <QueryClientProvider client={client}>
        <ModelDetailsContent
          model={model}
          groupRatio={{ vip: 0.5, default: 1 }}
          usableGroup={{
            vip: { desc: 'VIP', ratio: 0.5 },
            default: { desc: 'Default', ratio: 1 },
          }}
          endpointMap={{}}
          autoGroups={[]}
          priceRate={1}
          usdExchangeRate={1}
          tokenUnit='M'
          onOpenDocs={onOpenDocs}
        />
      </QueryClientProvider>
    )

    // Exactly 2 top-level panels: Pricing & Performance + API & Docs
    const tabs = screen.getAllByRole('tab')
    expect(tabs).toHaveLength(2)
    expect(
      screen.getByRole('tab', { name: 'Pricing & Performance' })
    ).toBeVisible()
    expect(screen.getByRole('tab', { name: 'API & Docs' })).toBeVisible()

    // First-glance specs & direct calling docs button in header
    const header = screen.getByRole('banner')
    expect(within(header).getByText('200K')).toBeVisible()
    expect(within(header).getByText('32K')).toBeVisible()
    const docsLink = within(header).getByRole('link', { name: /Calling docs/ })
    expect(docsLink).toHaveAttribute('href', '/docs?doc=proto-anthropic')

    const user = userEvent.setup()
    await user.click(docsLink)
    expect(onOpenDocs).toHaveBeenCalledWith('proto-anthropic')

    // Summary strip shows all 4 metrics including cache hit rate
    expect(screen.getByText('42.5%')).toBeVisible()
    expect(screen.getByText('68.4 t/s')).toBeVisible()

    // Per-group unified blocks show throughput, cache hit, availability (no latency) and prices
    expect(screen.getByText('99.80%')).toBeVisible()
    expect(screen.getByText('84.2 t/s')).toBeVisible()
    expect(screen.getByText('51.3%')).toBeVisible()
    expect(screen.queryByText(/980ms/)).not.toBeInTheDocument()
    expect(screen.queryByText(/TTFT 240ms/)).not.toBeInTheDocument()
    expect(screen.getByText('98.50%')).toBeVisible()
    expect(screen.getByText('52.1 t/s')).toBeVisible()
    expect(screen.getByText('$5')).toBeVisible()
    expect(screen.getByText('$25')).toBeVisible()
    expect(screen.getByText('¥2.5')).toBeVisible()
    expect(screen.getByText('¥12.5')).toBeVisible()

    // Official base pricing strip sits flat without a background plate or border box
    const officialHeading = screen.getByText('Official base pricing')
    const officialStrip =
      officialHeading.parentElement?.parentElement?.parentElement
    expect(officialHeading).toBeVisible()
    expect(officialStrip).not.toHaveClass('bg-muted/30')
    expect(officialStrip).not.toHaveClass('border')
    expect(
      screen.getByText('Reference rate before group multiplier')
    ).toBeVisible()
    expect(screen.getAllByText('Cache').length).toBeGreaterThanOrEqual(2)

    // Ratio model official base pricing keeps Input, Output, and Cache in one flex-wrap row
    const officialPriceRow = officialStrip?.children[1]
    expect(officialPriceRow).toHaveClass('flex-wrap')
    expect(
      within(officialPriceRow as HTMLElement).getByText('Input')
    ).toBeVisible()
    expect(
      within(officialPriceRow as HTMLElement).getByText('Output')
    ).toBeVisible()
    expect(
      within(officialPriceRow as HTMLElement).getByText('Cache')
    ).toBeVisible()

    // Group list uses only top + inner dividers (no duplicate bottom border before footer)
    const groupHeading = screen.getByText('Pricing by Group')
    const groupList =
      groupHeading.parentElement?.parentElement?.nextElementSibling
    expect(groupList).toHaveClass('border-t')
    expect(groupList).not.toHaveClass('border-y')

    // Group names render as plain flush-left text without badge horizontal padding
    const vipBadge = screen
      .getByText('vip')
      .closest('[data-slot="status-badge"]')
    const defaultBadge = screen
      .getByText('default')
      .closest('[data-slot="status-badge"]')
    expect(vipBadge).not.toHaveClass('px-1.5')
    expect(defaultBadge).not.toHaveClass('px-1.5')

    // Availability in group rows places percentage before the 24-slot mini status blocks
    const sampledBar = screen.getByRole('img', {
      name: 'Sampled request success rates',
    })
    const vipRate = screen.getByText('99.80%')
    expect(
      vipRate.compareDocumentPosition(sampledBar) &
        Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy()
    expect(sampledBar.querySelectorAll('[data-state]')).toHaveLength(24)
    expect(
      sampledBar.querySelectorAll('[data-state="ok"]').length
    ).toBeGreaterThan(0)
    const emptyBar = screen.getByRole('img', { name: 'Not monitored' })
    expect(emptyBar.querySelectorAll('[data-state="empty"]')).toHaveLength(24)

    // Local toggle switches between Group routes and 24h trends
    await user.click(screen.getByRole('button', { name: '24h trends' }))
    expect(screen.getByTestId('mock-trends')).toHaveAttribute(
      'data-mode',
      'trends'
    )
    await user.click(screen.getByRole('button', { name: 'Group routes' }))
    expect(screen.queryByTestId('mock-trends')).not.toBeInTheDocument()
  })

  it('renders inline multi-tier token pricing without the group selector panel and standardizes threshold labels', () => {
    const model: PricingModel = {
      id: 2,
      model_name: 'gpt-5.4',
      vendor_name: 'OpenAI',
      quota_type: 0,
      model_ratio: 2,
      completion_ratio: 4,
      billing_mode: 'tiered_expr',
      billing_expr:
        'len < 128000 ? tier("std", p * 4 + cr * 0.4 + cc * 5 + c * 16) : tier("long", p * 8 + cr * 0.8 + cc * 10 + c * 32)',
      supported_endpoint_types: ['openai-response'],
      enable_groups: ['vip', 'default'],
      group_ratio: { vip: 0.5, default: 2 },
    }
    seedMonitoring(model.model_name)

    render(
      <QueryClientProvider client={client}>
        <ModelDetailsContent
          model={model}
          groupRatio={{ vip: 0.5, default: 2 }}
          usableGroup={{
            vip: { desc: 'VIP', ratio: 0.5 },
            default: { desc: 'Default', ratio: 2 },
          }}
          endpointMap={{}}
          autoGroups={[]}
          priceRate={1}
          usdExchangeRate={1}
          tokenUnit='M'
        />
      </QueryClientProvider>
    )

    expect(screen.getByRole('link', { name: /Calling docs/ })).toHaveAttribute(
      'href',
      '/docs?doc=proto-responses'
    )

    // No redundant selector panel, table, or pill buttons for 2-tier token models
    const panel = screen.getByRole('tabpanel')
    expect(within(panel).queryByText('Dynamic Pricing')).not.toBeInTheDocument()
    expect(
      within(panel).queryByText('Tiered price table')
    ).not.toBeInTheDocument()
    expect(within(panel).queryByText('Actual pricing')).not.toBeInTheDocument()
    expect(within(panel).queryByText('Selected')).not.toBeInTheDocument()
    expect(within(panel).queryByRole('table')).not.toBeInTheDocument()
    expect(
      within(panel).queryByRole('button', { name: /Official Base/ })
    ).not.toBeInTheDocument()
    expect(within(panel).queryByText(/\.0000/)).not.toBeInTheDocument()

    // Official base pricing lists both tiers inline in USD with standardized threshold labels
    const officialHeading = within(panel).getByText('Official base pricing')
    const officialStrip =
      officialHeading.parentElement?.parentElement?.parentElement
    expect(officialStrip).toBeTruthy()
    const officialScope = within(officialStrip as HTMLElement)
    expect(officialScope.getByText('< 128K')).toBeVisible()
    expect(officialScope.getByText('≥ 128K')).toBeVisible()
    expect(officialScope.getByText('$4')).toBeVisible()
    expect(officialScope.getByText('$16')).toBeVisible()
    expect(officialScope.getByText('$8')).toBeVisible()
    expect(officialScope.getByText('$32')).toBeVisible()

    // Group rows list both tiers inline in RMB directly under the group header
    const vipBadge = within(panel)
      .getByText('vip')
      .closest('[data-slot="status-badge"]')
    const vipRow = vipBadge?.parentElement?.parentElement?.parentElement
    const vipScope = within(vipRow as HTMLElement)
    expect(vipScope.getByText('< 128K')).toBeVisible()
    expect(vipScope.getByText('≥ 128K')).toBeVisible()
    expect(vipScope.getByText('¥2')).toBeVisible()
    expect(vipScope.getByText('¥8')).toBeVisible()
    expect(vipScope.getByText('¥0.2')).toBeVisible()
    expect(vipScope.getByText('¥2.5')).toBeVisible()
    expect(vipScope.getByText('¥4')).toBeVisible()
    expect(vipScope.getByText('¥16')).toBeVisible()
    expect(vipScope.getByText('¥0.4')).toBeVisible()
    expect(vipScope.getByText('¥5')).toBeVisible()

    const defaultBadge = within(panel)
      .getByText('default')
      .closest('[data-slot="status-badge"]')
    const defaultRow = defaultBadge?.parentElement?.parentElement?.parentElement
    const defaultScope = within(defaultRow as HTMLElement)
    expect(defaultScope.getByText('¥8')).toBeVisible()
    expect(defaultScope.getByText('¥32')).toBeVisible()
    expect(defaultScope.getByText('¥16')).toBeVisible()
    expect(defaultScope.getByText('¥64')).toBeVisible()
    expect(defaultScope.getByText('¥0.8')).toBeVisible()
    expect(defaultScope.getByText('¥10')).toBeVisible()
  })

  it('places group telemetry on the top row and input/output plus compact cache prices below the divider', () => {
    const model: PricingModel = {
      id: 3,
      model_name: 'kimi-k3.1-pro',
      vendor_name: 'Moonshot AI',
      quota_type: 0,
      model_ratio: 1,
      completion_ratio: 5,
      billing_mode: 'tiered_expr',
      billing_expr:
        'tier("base", p * 2 + c * 10 + cr * 0.2 + cc * 2 + cc1h * 4)',
      supported_endpoint_types: ['openai'],
      enable_groups: ['kimi-promo'],
      group_ratio: { 'kimi-promo': 0.09 },
    }

    render(
      <QueryClientProvider client={client}>
        <ModelDetailsContent
          model={model}
          groupRatio={{ 'kimi-promo': 0.09 }}
          usableGroup={{
            'kimi-promo': { desc: 'Kimi Promo', ratio: 0.09 },
          }}
          endpointMap={{}}
          autoGroups={[]}
          priceRate={1}
          usdExchangeRate={1}
          tokenUnit='M'
        />
      </QueryClientProvider>
    )

    const panel = screen.getByRole('tabpanel')
    const pricingSection = within(panel)
      .getByText('Pricing & Routes')
      .closest('section')
    expect(pricingSection).not.toBeNull()
    expect(pricingSection).not.toHaveClass('border')

    // Domestic model official base pricing displays in CNY (¥) in a single wrapping row
    expect(within(panel).getAllByText('¥2').length).toBeGreaterThanOrEqual(1)
    expect(within(panel).getByText('¥10')).toBeVisible()
    const officialHeading = within(panel).getByText('Official base pricing')
    const officialStrip =
      officialHeading.parentElement?.parentElement?.parentElement
    const officialPriceRow = officialStrip?.children[1]
    expect(officialPriceRow).toHaveClass('flex-wrap')
    expect(
      within(officialPriceRow as HTMLElement).getByText('Input')
    ).toBeVisible()
    expect(
      within(officialPriceRow as HTMLElement).getByText('Cache Read')
    ).toBeVisible()

    const ratioBadge = within(panel).getByText('0.09x')
    const topRow = ratioBadge.parentElement?.parentElement
    expect(topRow).not.toBeNull()
    expect(
      within(topRow as HTMLElement).queryByText('¥0.18')
    ).not.toBeInTheDocument()
    expect(
      within(topRow as HTMLElement).queryByText('Latency')
    ).not.toBeInTheDocument()

    // Unmonitored group rows still render the 24-slot empty status strip on the top row
    const emptyBar = within(topRow as HTMLElement).getByRole('img', {
      name: 'Not monitored',
    })
    expect(emptyBar.querySelectorAll('[data-state="empty"]')).toHaveLength(24)

    const groupCard = topRow?.parentElement
    expect(groupCard).not.toBeNull()
    expect(groupCard).not.toHaveClass('border')
    expect((groupCard as HTMLElement).querySelector('.border-t')).toBeNull()
    const bottomRow = within(groupCard as HTMLElement)
      .getByText('¥0.9')
      .closest('.justify-between')
    expect(bottomRow).not.toBeNull()
    const bottomRowEl = bottomRow as HTMLElement
    expect(bottomRowEl.children).toHaveLength(2)
    expect(
      within(bottomRowEl.children[0] as HTMLElement).getByText('¥0.18')
    ).toBeVisible()
    expect(
      within(bottomRowEl.children[0] as HTMLElement).getByText('¥0.9')
    ).toBeVisible()
    expect(
      within(bottomRowEl.children[1] as HTMLElement).getByText(
        'Cache read short'
      )
    ).toBeVisible()
    expect(
      within(bottomRowEl.children[1] as HTMLElement).getByText(
        'Cache write 5m short'
      )
    ).toBeVisible()
    expect(
      within(bottomRowEl.children[1] as HTMLElement).getByText(
        'Cache write 1h short'
      )
    ).toBeVisible()
    expect(
      within(bottomRowEl.children[1] as HTMLElement).getByText('¥0.018')
    ).toBeVisible()
    expect(
      within(bottomRowEl.children[1] as HTMLElement).getByText('¥0.36')
    ).toBeVisible()
  })

  it('avoids red for degraded available groups, reserves red for 0% unavailability, and displays insufficient throughput samples', () => {
    const windowStart = 1789387200
    const model: PricingModel = {
      id: 4,
      model_name: 'claude-sonnet-5-5',
      vendor_name: 'Anthropic',
      quota_type: 0,
      model_ratio: 1,
      completion_ratio: 5,
      supported_endpoint_types: ['anthropic'],
      enable_groups: ['claude-aws', 'claude-down'],
      group_ratio: { 'claude-aws': 0.55, 'claude-down': 1 },
    }
    client.setQueryData(
      ['perf-metrics', model.model_name, undefined, undefined],
      {
        model_name: model.model_name,
        summary: {
          success_rate: 60,
          avg_latency_ms: 9460,
          avg_tps: 0,
          tps_insufficient: true,
          cache_hit_rate: 0,
        },
        series: [],
        window_start: windowStart,
        window_end: windowStart + 23 * 3600,
        groups: [
          {
            group: 'claude-aws',
            success_rate: 60,
            avg_latency_ms: 9460,
            avg_ttft_ms: 6770,
            avg_tps: 0,
            tps_insufficient: true,
            cache_hit_rate: 0,
            series: [
              {
                ts: windowStart,
                avg_ttft_ms: 6770,
                avg_latency_ms: 9460,
                success_rate: 100,
                avg_tps: 0,
              },
              {
                ts: windowStart + 3600,
                avg_ttft_ms: 0,
                avg_latency_ms: 9460,
                success_rate: 0,
                avg_tps: 0,
              },
            ],
          },
          {
            group: 'claude-down',
            success_rate: 0,
            avg_latency_ms: 2000,
            avg_ttft_ms: 0,
            avg_tps: 0,
            tps_insufficient: true,
            cache_hit_rate: null,
            series: [
              {
                ts: windowStart,
                avg_ttft_ms: 0,
                avg_latency_ms: 2000,
                success_rate: 0,
                avg_tps: 0,
              },
            ],
          },
        ],
      }
    )

    render(
      <QueryClientProvider client={client}>
        <ModelDetailsContent
          model={model}
          groupRatio={{ 'claude-aws': 0.55, 'claude-down': 1 }}
          usableGroup={{
            'claude-aws': { desc: 'Claude AWS', ratio: 0.55 },
            'claude-down': { desc: 'Claude Down', ratio: 1 },
          }}
          endpointMap={{}}
          autoGroups={[]}
          priceRate={1}
          usdExchangeRate={1}
          tokenUnit='M'
        />
      </QueryClientProvider>
    )

    const insufficientLabels = screen.getAllByText('Insufficient samples')
    expect(insufficientLabels.length).toBeGreaterThanOrEqual(3)

    const degradedRateLabels = screen.getAllByText('60.00%')
    for (const label of degradedRateLabels) {
      expect(label).toHaveClass('text-amber-600')
      expect(label).not.toHaveClass('text-red-600')
    }

    const unavailableRateLabel = screen.getByText('0.00%')
    expect(unavailableRateLabel).toHaveClass('text-red-600')

    const bars = screen.getAllByRole('img', {
      name: 'Sampled request success rates',
    })
    expect(bars).toHaveLength(2)
    expect(bars[0].querySelectorAll('[data-state="warn"]')).toHaveLength(1)
    expect(bars[0].querySelectorAll('[data-state="err"]')).toHaveLength(0)
    expect(bars[1].querySelectorAll('[data-state="err"]')).toHaveLength(1)
  })

  it('renders each group with its own billing mode and price without global override chrome', () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    const model: PricingModel = {
      id: 99,
      model_name: 'gpt-image-2.6-sunburst',
      vendor_name: 'OpenAI',
      quota_type: 0,
      model_ratio: 0,
      completion_ratio: 1,
      billing_mode: 'tiered_expr',
      billing_expr: 'tier("standard", p * 5 + c * 30)',
      group_billing_exprs: {
        percall: 'tier("image", fixed(0.08)) * image_count',
      },
      enable_groups: ['default', 'percall'],
    }

    render(
      <QueryClientProvider client={client}>
        <ModelDetailsContent
          model={model}
          groupRatio={{ default: 1, percall: 1.5 }}
          usableGroup={{
            default: { desc: 'Token group', ratio: 1 },
            percall: { desc: 'Per-image group', ratio: 1.5 },
          }}
          endpointMap={{}}
          autoGroups={[]}
          priceRate={1}
          usdExchangeRate={1}
          tokenUnit='M'
        />
      </QueryClientProvider>
    )

    expect(screen.queryByText('Official Base')).not.toBeInTheDocument()
    expect(screen.queryByText('Official base pricing')).not.toBeInTheDocument()
    expect(screen.getByText('default')).toBeInTheDocument()
    expect(screen.getByText('percall')).toBeInTheDocument()
    expect(screen.getByText('¥5')).toBeInTheDocument()
    expect(screen.getByText('¥30')).toBeInTheDocument()
    expect(screen.getByText('¥0.12')).toBeInTheDocument()
  })

  it('shows dynamic exchange rate badge on simple and tiered pricing strips', () => {
    const simpleModel: PricingModel = {
      id: 101,
      model_name: 'claude-sonnet-4-6',
      vendor_name: 'Anthropic',
      quota_type: 0,
      model_ratio: 1.5,
      completion_ratio: 5,
      enable_groups: ['default'],
      group_ratio: { default: 1 },
    }
    const tieredModel: PricingModel = {
      id: 102,
      model_name: 'gpt-5.4-tiered',
      vendor_name: 'OpenAI',
      quota_type: 0,
      model_ratio: 2,
      completion_ratio: 4,
      billing_mode: 'tiered_expr',
      billing_expr:
        'len < 128000 ? tier("std", p * 4 + c * 16) : tier("long", p * 8 + c * 32)',
      enable_groups: ['default'],
      group_ratio: { default: 1 },
    }

    const { rerender } = render(
      <QueryClientProvider client={client}>
        <ModelDetailsContent
          model={simpleModel}
          groupRatio={{ default: 1 }}
          usableGroup={{ default: { desc: 'Default', ratio: 1 } }}
          endpointMap={{}}
          autoGroups={[]}
          priceRate={1}
          usdExchangeRate={1}
          tokenUnit='M'
        />
      </QueryClientProvider>
    )
    expect(screen.getByText('Exchange rate 1:1')).toBeVisible()

    rerender(
      <QueryClientProvider client={client}>
        <ModelDetailsContent
          model={tieredModel}
          groupRatio={{ default: 1 }}
          usableGroup={{ default: { desc: 'Default', ratio: 1 } }}
          endpointMap={{}}
          autoGroups={[]}
          priceRate={1}
          usdExchangeRate={1}
          tokenUnit='M'
        />
      </QueryClientProvider>
    )
    expect(screen.getByText('Exchange rate 1:1')).toBeVisible()

    rerender(
      <QueryClientProvider client={client}>
        <ModelDetailsContent
          model={simpleModel}
          groupRatio={{ default: 1 }}
          usableGroup={{ default: { desc: 'Default', ratio: 1 } }}
          endpointMap={{}}
          autoGroups={[]}
          priceRate={7.2}
          usdExchangeRate={1}
          tokenUnit='M'
        />
      </QueryClientProvider>
    )
    expect(screen.getByText('Exchange rate 7.2:1')).toBeVisible()
  })

  it('shows unconfigured official price, RMB actual pricing, reference-video hint, ordered fallback row, Chinese examples, and deduplicated single-group view for domestic video models', async () => {
    const zhI18n = createInstance()
    await zhI18n.init({
      lng: 'zhCN',
      fallbackLng: 'en',
      resources: { zhCN: zh },
      interpolation: { escapeValue: false },
    })
    const videoModel: PricingModel = {
      id: 201,
      model_name: 'seedance-2-0',
      vendor_name: '字节跳动',
      quota_type: 0,
      model_ratio: 0,
      completion_ratio: 1,
      billing_mode: 'tiered_expr',
      billing_expr:
        'u("resolution") == "480p" ? tier("r480", u("seconds") * 0.265) : u("resolution") == "720p" ? tier("r720", u("seconds") * 0.365) : u("resolution") == "1080p" && u("has_reference_video") == "none" ? tier("r1080_no_ref", u("seconds") * 0.895) : u("resolution") == "1080p" && u("has_reference_video") == "video" ? tier("r1080_ref", u("seconds") * 1.29) : u("resolution") == "4k" && u("has_reference_video") == "none" ? tier("r4k_no_ref", u("seconds") * 2.26) : tier("r4k_ref", u("seconds") * 3.11)',
      billing_usage_schema: {
        seconds: {
          type: 'number',
          unit: 'second',
          description: { en: 'Video unit price', zh: '视频生成单价' },
        },
        resolution: {
          enum: ['480p', '720p', '1080p', '4k'],
          description: { en: 'Output resolution', zh: '输出视频分辨率' },
        },
        has_reference_video: {
          enum: ['none', 'video'],
          description: { en: 'Reference video', zh: '参考视频' },
          enumLabels: {
            none: { en: 'No reference video', zh: '无参考视频' },
            video: { en: 'With reference video', zh: '有参考视频' },
          },
        },
      },
      billing_usage_examples: [
        {
          label: '720p 5s · no ref',
          facts: {
            seconds: 5,
            resolution: '720p',
            has_reference_video: 'none',
          },
        },
        {
          label: '1080p 5s · with ref',
          facts: {
            seconds: 5,
            resolution: '1080p',
            has_reference_video: 'video',
          },
        },
      ],
      enable_groups: ['「视频」特惠'],
      group_ratio: { '「视频」特惠': 1 },
    }

    render(
      <I18nextProvider i18n={zhI18n}>
        <QueryClientProvider client={client}>
          <ModelDetailsContent
            model={videoModel}
            groupRatio={{ '「视频」特惠': 1 }}
            usableGroup={{ '「视频」特惠': { desc: '视频特惠', ratio: 1 } }}
            endpointMap={{}}
            autoGroups={[]}
            priceRate={1}
            usdExchangeRate={1}
            tokenUnit='M'
          />
        </QueryClientProvider>
      </I18nextProvider>
    )

    const panel = screen.getByRole('tabpanel')
    expect(within(panel).getByText('官方基准定价')).toBeVisible()
    expect(within(panel).getByText('未配置')).toBeVisible()
    expect(
      within(panel).queryByRole('button', { name: /官方基准/ })
    ).not.toBeInTheDocument()
    expect(within(panel).queryByText('按分组定价')).not.toBeInTheDocument()
    expect(
      within(panel).getByText(
        '计费说明：传入参考视频时按「有参考视频」档位计费，仅按输出时长结算，不额外叠加参考视频时长。'
      )
    ).toBeVisible()
    expect(
      within(panel).getByText('输出视频分辨率: 4k · 无参考视频')
    ).toBeVisible()
    expect(
      within(panel).getByText('输出视频分辨率: 4k · 有参考视频')
    ).toBeVisible()
    expect(within(panel).getByText('720p 5秒 · 无参考视频')).toBeVisible()
    expect(within(panel).getByText('1080p 5秒 · 有参考视频')).toBeVisible()
    expect(within(panel).getByText('≈ ¥1.825')).toBeVisible()
    expect(within(panel).getByText('≈ ¥6.45')).toBeVisible()
    expect(within(panel).queryByText('$0.265')).not.toBeInTheDocument()
    expect(within(panel).queryByText(/no ref|with ref/)).not.toBeInTheDocument()
    const singleGroupBar = within(panel).getByRole('img', { name: '未监测' })
    expect(
      singleGroupBar.querySelectorAll('[data-state="empty"]')
    ).toHaveLength(24)
  })

  it('expands resolution multiplier video rules into plain-language spec rows without raw params or multiplier badges', async () => {
    const zhI18n = createInstance()
    await zhI18n.init({
      lng: 'zhCN',
      fallbackLng: 'en',
      resources: { zhCN: zh },
      interpolation: { escapeValue: false },
    })
    const multiplierVideoModel: PricingModel = {
      id: 209,
      model_name: 'seedance-2.5-按秒',
      vendor_name: '字节跳动',
      quota_type: 0,
      model_ratio: 0,
      completion_ratio: 1,
      billing_mode: 'tiered_expr',
      billing_expr:
        '(tier("video", fixed(0.46)) * video_seconds) * (param("resolution") == "480p" || param("metadata.resolution") == "480p" || param("resolution") == "480P" || param("metadata.resolution") == "480P" ? 0.7174 : 1) * (param("resolution") == "1080p" || param("metadata.resolution") == "1080p" || param("resolution") == "1080P" || param("metadata.resolution") == "1080P" ? 1.6304 : 1) * (param("resolution") == "4k" || param("metadata.resolution") == "4k" || param("resolution") == "4K" || param("metadata.resolution") == "4K" ? 2.0652 : 1)',
      enable_groups: ['「视频」特惠'],
      group_ratio: { '「视频」特惠': 1 },
    }

    render(
      <I18nextProvider i18n={zhI18n}>
        <QueryClientProvider client={client}>
          <ModelDetailsContent
            model={multiplierVideoModel}
            groupRatio={{ '「视频」特惠': 1 }}
            usableGroup={{ '「视频」特惠': { desc: '视频特惠', ratio: 1 } }}
            endpointMap={{}}
            autoGroups={[]}
            priceRate={1}
            usdExchangeRate={1}
            tokenUnit='M'
          />
        </QueryClientProvider>
      </I18nextProvider>
    )

    const panel = screen.getByRole('tabpanel')
    const table = within(panel).getByRole('table')
    expect(within(table).getByText('分辨率 480p')).toBeVisible()
    expect(within(table).getByText('¥0.33')).toBeVisible()
    expect(within(table).getByText('其他分辨率（默认）')).toBeVisible()
    expect(within(table).getByText('¥0.46')).toBeVisible()
    expect(within(table).getByText('分辨率 1080p')).toBeVisible()
    expect(within(table).getByText('¥0.75')).toBeVisible()
    expect(within(table).getByText('分辨率 4K')).toBeVisible()
    expect(within(table).getByText('¥0.95')).toBeVisible()
    expect(within(panel).queryByText('条件乘数')).not.toBeInTheDocument()
    expect(within(panel).queryByText(/param\(/)).not.toBeInTheDocument()
    expect(within(panel).queryByText(/0\.7174x/)).not.toBeInTheDocument()
    const statusStrip = within(panel).getByRole('img', { name: '未监测' })
    expect(statusStrip.querySelectorAll('[data-state="empty"]')).toHaveLength(
      24
    )
  })

  it('shows additive input-video billing rule for models billing input_video_seconds', async () => {
    const zhI18n = createInstance()
    await zhI18n.init({
      lng: 'zhCN',
      fallbackLng: 'en',
      resources: { zhCN: zh },
      interpolation: { escapeValue: false },
    })
    const wanModel: PricingModel = {
      id: 202,
      model_name: 'wan-3.0',
      vendor_name: '阿里云',
      quota_type: 0,
      model_ratio: 0,
      completion_ratio: 1,
      billing_mode: 'tiered_expr',
      billing_expr:
        'u("resolution") == "720p" ? tier("r720", u("seconds") * 0.4 + u("input_video_seconds") * 0.2) : tier("r1080", u("seconds") * 0.8 + u("input_video_seconds") * 0.4)',
      billing_usage_schema: {
        seconds: {
          type: 'number',
          unit: 'second',
          description: { en: 'Output price', zh: '生成单价' },
        },
        input_video_seconds: {
          type: 'number',
          unit: 'second',
          description: { en: 'Input video price', zh: '参考视频输入单价' },
        },
        resolution: {
          enum: ['720p', '1080p'],
          description: { en: 'Output resolution', zh: '输出视频分辨率' },
        },
      },
      enable_groups: ['「视频」特惠'],
      group_ratio: { '「视频」特惠': 1 },
    }

    render(
      <I18nextProvider i18n={zhI18n}>
        <QueryClientProvider client={client}>
          <ModelDetailsContent
            model={wanModel}
            groupRatio={{ '「视频」特惠': 1 }}
            usableGroup={{ '「视频」特惠': { desc: '视频特惠', ratio: 1 } }}
            endpointMap={{}}
            autoGroups={[]}
            priceRate={1}
            usdExchangeRate={1}
            tokenUnit='M'
          />
        </QueryClientProvider>
      </I18nextProvider>
    )

    expect(
      screen.getByText(
        '计费说明：除输出视频时长外，参考/输入视频时长会按输入单价单独叠加计费。'
      )
    ).toBeVisible()
  })

  it('formats configured non-token official_price in CNY for domestic models and USD for foreign models', () => {
    const domesticModel: PricingModel = {
      id: 203,
      model_name: 'seed-audio-1-5',
      vendor_name: '字节跳动',
      quota_type: 1,
      model_ratio: 0,
      completion_ratio: 1,
      model_price: 0.08,
      official_price: {
        source_url: 'https://example.com/pricing',
        usd_per_request: 0.12,
      },
      enable_groups: ['音频生成'],
      group_ratio: { 音频生成: 1 },
    }
    const foreignModel: PricingModel = {
      ...domesticModel,
      id: 204,
      model_name: 'sora-3',
      vendor_name: 'OpenAI',
    }

    const { rerender } = render(
      <QueryClientProvider client={client}>
        <ModelDetailsContent
          model={domesticModel}
          groupRatio={{ 音频生成: 1 }}
          usableGroup={{ 音频生成: { desc: '音频生成', ratio: 1 } }}
          endpointMap={{}}
          autoGroups={[]}
          priceRate={1}
          usdExchangeRate={1}
          tokenUnit='M'
        />
      </QueryClientProvider>
    )
    expect(screen.getByText('¥0.12')).toBeVisible()
    expect(screen.getByText('¥0.08')).toBeVisible()

    rerender(
      <QueryClientProvider client={client}>
        <ModelDetailsContent
          model={foreignModel}
          groupRatio={{ 音频生成: 1 }}
          usableGroup={{ 音频生成: { desc: '音频生成', ratio: 1 } }}
          endpointMap={{}}
          autoGroups={[]}
          priceRate={1}
          usdExchangeRate={1}
          tokenUnit='M'
        />
      </QueryClientProvider>
    )
    expect(screen.getByText('$0.12')).toBeVisible()
    expect(screen.getByText('¥0.08')).toBeVisible()
  })

  it('badges video_seconds models as task billing, hides spurious cache fallback, uses usage-unit hint, and shows media telemetry metrics', async () => {
    const zhI18n = createInstance()
    await zhI18n.init({
      lng: 'zhCN',
      fallbackLng: 'en',
      resources: { zhCN: zh },
      interpolation: { escapeValue: false },
    })
    const videoModel: PricingModel = {
      id: 301,
      model_name: 'magi-2-1080p-按秒',
      vendor_name: '字节跳动',
      quota_type: 0,
      model_ratio: 0,
      completion_ratio: 1,
      billing_mode: 'tiered_expr',
      billing_expr: 'tier("video", fixed(0.5)) * video_seconds',
      supported_endpoint_types: ['openai-video'],
      enable_groups: ['「视频」特惠'],
      group_ratio: { '「视频」特惠': 1 },
    }
    const windowStart = 1789387200
    client.setQueryData(
      ['perf-metrics', videoModel.model_name, undefined, undefined],
      {
        model_name: videoModel.model_name,
        summary: {
          success_rate: 96.5,
          avg_latency_ms: 58000,
          last_latency_ms: 42000,
          avg_tps: 0,
        },
        series: [
          {
            ts: windowStart,
            avg_ttft_ms: 0,
            avg_latency_ms: 58000,
            success_rate: 96.5,
            avg_tps: 0,
          },
        ],
        window_start: windowStart,
        window_end: windowStart + 3600,
        groups: [
          {
            group: '「视频」特惠',
            success_rate: 96.5,
            avg_latency_ms: 58000,
            last_latency_ms: 42000,
            last_sample_at: windowStart + 1800,
            avg_ttft_ms: 0,
            avg_tps: 0,
            series: [
              {
                ts: windowStart,
                avg_ttft_ms: 0,
                avg_latency_ms: 58000,
                success_rate: 96.5,
                avg_tps: 0,
              },
            ],
          },
        ],
      }
    )

    render(
      <I18nextProvider i18n={zhI18n}>
        <QueryClientProvider client={client}>
          <ModelDetailsContent
            model={videoModel}
            groupRatio={{ '「视频」特惠': 1 }}
            usableGroup={{ '「视频」特惠': { desc: '视频特惠', ratio: 1 } }}
            endpointMap={{}}
            autoGroups={[]}
            priceRate={1}
            usdExchangeRate={1}
            tokenUnit='M'
          />
        </QueryClientProvider>
      </I18nextProvider>
    )

    const header = screen.getByRole('banner')
    expect(within(header).getByText('任务计费')).toBeVisible()
    expect(within(header).queryByText('动态计费')).not.toBeInTheDocument()

    const panel = screen.getByRole('tabpanel')
    expect(within(panel).queryByText('缓存')).not.toBeInTheDocument()
    expect(within(panel).queryByText(/缓存 —/)).not.toBeInTheDocument()
    expect(within(panel).getByText('价格按每个用量单位显示')).toBeVisible()
    expect(
      within(panel).queryByText('价格按每 1M Token 显示')
    ).not.toBeInTheDocument()

    expect(
      within(panel).getAllByText('最近完成耗时').length
    ).toBeGreaterThanOrEqual(1)
    expect(within(panel).getAllByText('42.00s').length).toBeGreaterThanOrEqual(
      1
    )
    expect(within(panel).getAllByText('成功率').length).toBeGreaterThanOrEqual(
      1
    )
    expect(within(panel).getAllByText('96.50%').length).toBeGreaterThanOrEqual(
      1
    )
    expect(
      within(panel).getAllByText('平均完成耗时').length
    ).toBeGreaterThanOrEqual(1)
    expect(within(panel).getAllByText('58.00s').length).toBeGreaterThanOrEqual(
      1
    )
    expect(within(panel).queryByText('延迟')).not.toBeInTheDocument()
    expect(within(panel).queryByText('吞吐量')).not.toBeInTheDocument()
    expect(within(panel).queryByText('缓存命中率')).not.toBeInTheDocument()

    // Unified 2-row non-token group row:
    // Top row: flush-left group name (with CJK bracket optical shift), then 成功率 · 平均完成耗时 · 可用性 [24格]
    const groupBadge = within(panel)
      .getByText('「视频」特惠')
      .closest('[data-slot="status-badge"]')
    expect(groupBadge).not.toHaveClass('px-1.5')
    expect(groupBadge).toHaveClass('-ml-[0.35em]')
    const groupRow = groupBadge?.parentElement?.parentElement?.parentElement
    expect(groupRow).toBeTruthy()
    const rowScope = within(groupRow as HTMLElement)
    const rowSuccessRate = rowScope.getByText('成功率')
    const rowAvgDuration = rowScope.getByText('平均完成耗时')
    const rowAvailability = rowScope.getByText('可用性')
    const statusBar = rowScope.getByRole('img', {
      name: '已监测请求的成功率',
    })
    expect(
      rowSuccessRate.compareDocumentPosition(rowAvgDuration) &
        Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy()
    expect(
      rowAvgDuration.compareDocumentPosition(rowAvailability) &
        Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy()
    expect(
      rowAvailability.compareDocumentPosition(statusBar) &
        Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy()
    expect(statusBar.querySelectorAll('[data-state]')).toHaveLength(24)

    // Bottom row: price on the left, 最近请求时间 and 最近完成耗时 on the right
    const rowPrice = rowScope.getByText('¥0.5')
    const rowLatestTime = rowScope.getByText('最近请求时间')
    const rowLatestDuration = rowScope.getByText('最近完成耗时')
    expect(rowLatestTime).toBeVisible()
    expect(rowScope.getByText('42.00s')).toBeVisible()
    expect(
      rowPrice.compareDocumentPosition(rowLatestTime) &
        Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy()
    expect(
      rowLatestTime.compareDocumentPosition(rowLatestDuration) &
        Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy()
  })

  it('unifies token and non-token group rows for mixed image models while preserving 4-rate prices', async () => {
    const zhI18n = createInstance()
    await zhI18n.init({
      lng: 'zhCN',
      fallbackLng: 'en',
      resources: { zhCN: zh },
      interpolation: { escapeValue: false },
    })
    const imageModel: PricingModel = {
      id: 302,
      model_name: 'gemini-nano-banana-3',
      vendor_name: 'Google',
      quota_type: 0,
      model_ratio: 0,
      completion_ratio: 1,
      billing_mode: 'tiered_expr',
      billing_expr: 'tier("4 汇率", p * 6 + cr * 0.3 + c * 30 + img_o * 120)',
      group_billing_exprs: {
        '「生图」官渠': 'tier("image", fixed(0.12)) * image_count',
      },
      supported_endpoint_types: ['gemini', 'image-generation'],
      enable_groups: ['「生图」官 Key', '「生图」官渠'],
      group_ratio: { '「生图」官 Key': 1, '「生图」官渠': 1 },
    }
    const windowStart = 1789387200
    client.setQueryData(
      ['perf-metrics', imageModel.model_name, undefined, undefined],
      {
        model_name: imageModel.model_name,
        summary: {
          success_rate: 99,
          avg_latency_ms: 15000,
          avg_tps: 0,
        },
        series: [],
        window_start: windowStart,
        window_end: windowStart + 3600,
        groups: [
          {
            group: '「生图」官 Key',
            success_rate: 99,
            avg_latency_ms: 15000,
            avg_ttft_ms: 0,
            avg_tps: 20,
            cache_hit_rate: 10,
            series: [],
          },
          {
            group: '「生图」官渠',
            success_rate: 97.5,
            avg_latency_ms: 21000,
            last_latency_ms: 18500,
            last_sample_at: windowStart + 900,
            avg_ttft_ms: 0,
            avg_tps: 0,
            series: [],
          },
        ],
      }
    )

    render(
      <I18nextProvider i18n={zhI18n}>
        <QueryClientProvider client={client}>
          <ModelDetailsContent
            model={imageModel}
            groupRatio={{ '「生图」官 Key': 1, '「生图」官渠': 1 }}
            usableGroup={{
              '「生图」官 Key': { desc: '官 Key', ratio: 1 },
              '「生图」官渠': { desc: '官渠', ratio: 1 },
            }}
            endpointMap={{}}
            autoGroups={[]}
            priceRate={1}
            usdExchangeRate={1}
            tokenUnit='M'
          />
        </QueryClientProvider>
      </I18nextProvider>
    )

    const panel = screen.getByRole('tabpanel')
    const officialKeyBadge = within(panel)
      .getByText('「生图」官 Key')
      .closest('[data-slot="status-badge"]')
    const officialChannelBadge = within(panel)
      .getByText('「生图」官渠')
      .closest('[data-slot="status-badge"]')
    expect(officialKeyBadge).not.toHaveClass('px-1.5')
    expect(officialKeyBadge).toHaveClass('-ml-[0.35em]')
    expect(officialChannelBadge).not.toHaveClass('px-1.5')
    expect(officialChannelBadge).toHaveClass('-ml-[0.35em]')

    const officialKeyRow =
      officialKeyBadge?.parentElement?.parentElement?.parentElement
    const officialChannelRow =
      officialChannelBadge?.parentElement?.parentElement?.parentElement
    expect(officialKeyRow).toBeTruthy()
    expect(officialChannelRow).toBeTruthy()

    const keyScope = within(officialKeyRow as HTMLElement)
    expect(keyScope.getByText('¥6')).toBeVisible()
    expect(keyScope.getByText('¥30')).toBeVisible()
    expect(keyScope.getByText('¥120')).toBeVisible()
    expect(keyScope.getByText('吞吐量')).toBeVisible()
    expect(keyScope.getByText('99.00%')).toBeVisible()

    const channelScope = within(officialChannelRow as HTMLElement)
    expect(channelScope.getByText('¥0.12')).toBeVisible()
    expect(channelScope.getByText('成功率')).toBeVisible()
    expect(channelScope.getByText('97.50%')).toBeVisible()
    expect(channelScope.getByText('平均完成耗时')).toBeVisible()
    expect(channelScope.getByText('21.00s')).toBeVisible()
    expect(channelScope.getByText('最近请求时间')).toBeVisible()
    expect(channelScope.getByText('最近完成耗时')).toBeVisible()
    expect(channelScope.getByText('18.50s')).toBeVisible()
    expect(
      channelScope
        .getByRole('img', { name: '未监测' })
        .querySelectorAll('[data-state]')
    ).toHaveLength(24)
  })

  it('humanizes holiday-aware DeepSeek time rules and uses compact peak/off-peak tier labels inline', async () => {
    const zhI18n = createInstance()
    await zhI18n.init({
      lng: 'zhCN',
      fallbackLng: 'en',
      resources: { zhCN: zh },
      interpolation: { escapeValue: false },
    })
    const dsModel: PricingModel = {
      id: 303,
      model_name: 'deepseek-v4.1-flash-1214',
      vendor_name: 'DeepSeek',
      quota_type: 0,
      model_ratio: 0,
      completion_ratio: 1,
      billing_mode: 'tiered_expr',
      billing_expr: `(
  weekday("Asia/Shanghai") >= 1 && weekday("Asia/Shanghai") <= 5
  && (
    (hour("Asia/Shanghai") >= 9 && hour("Asia/Shanghai") < 12)
    || (hour("Asia/Shanghai") >= 14 && hour("Asia/Shanghai") < 18)
  )
  && !(
    (month("Asia/Shanghai") == 1 && day("Asia/Shanghai") == 1)
    || (month("Asia/Shanghai") == 2 && (
      (day("Asia/Shanghai") == 5 && weekday("Asia/Shanghai") == 5)
      || (day("Asia/Shanghai") == weekday("Asia/Shanghai") + 7)
    ))
    || (month("Asia/Shanghai") == 4 && day("Asia/Shanghai") == 5 && weekday("Asia/Shanghai") == 1)
    || (month("Asia/Shanghai") == 5 && (day("Asia/Shanghai") <= 2
      || (day("Asia/Shanghai") <= 5 && day("Asia/Shanghai") == weekday("Asia/Shanghai") + 2)))
    || (month("Asia/Shanghai") == 6 && day("Asia/Shanghai") == 9 && weekday("Asia/Shanghai") == 3)
    || (month("Asia/Shanghai") == 9 && day("Asia/Shanghai") == 15 && weekday("Asia/Shanghai") == 3)
    || (month("Asia/Shanghai") == 10 && (day("Asia/Shanghai") <= 3
      || (day("Asia/Shanghai") <= 7 && day("Asia/Shanghai") == weekday("Asia/Shanghai") + 3)))
  )
)
? tier("peak", p * 2 + c * 8 + cr * 0.04)
: tier("off_peak", p * 1 + c * 4 + cr * 0.02)`,
      enable_groups: ['DS 特惠', '国模「企业」'],
      group_ratio: { 'DS 特惠': 0.08, '国模「企业」': 0.35 },
    }

    render(
      <I18nextProvider i18n={zhI18n}>
        <QueryClientProvider client={client}>
          <ModelDetailsContent
            model={dsModel}
            groupRatio={{ 'DS 特惠': 0.08, '国模「企业」': 0.35 }}
            usableGroup={{
              'DS 特惠': { desc: 'DS 特惠', ratio: 0.08 },
              '国模「企业」': { desc: '国模企业', ratio: 0.35 },
            }}
            endpointMap={{}}
            autoGroups={[]}
            priceRate={1}
            usdExchangeRate={1}
            tokenUnit='M'
          />
        </QueryClientProvider>
      </I18nextProvider>
    )

    const panel = screen.getByRole('tabpanel')
    expect(
      within(panel).getByText(
        '时段规则: 周一至周五 09:00至12:00或14:00至18:00，不含法定节假日（Asia/Shanghai）'
      )
    ).toBeVisible()
    expect(
      within(panel).queryByText(/weekday\(|month\(|day\(/)
    ).not.toBeInTheDocument()
    expect(within(panel).queryByText('实际计费')).not.toBeInTheDocument()
    expect(within(panel).queryByText('已选择')).not.toBeInTheDocument()
    expect(within(panel).getAllByText('高峰')).toHaveLength(3)
    expect(within(panel).getAllByText('低谷')).toHaveLength(3)
    expect(within(panel).getByText('¥0.16')).toBeVisible()
    expect(within(panel).getByText('¥0.08')).toBeVisible()
    expect(within(panel).getByText('¥0.35')).toBeVisible()
  })

  it('renders claude-haiku-5-5 and gpt-6-astra with unified inline layout and standardized threshold labels', async () => {
    const zhI18n = createInstance()
    await zhI18n.init({
      lng: 'zhCN',
      fallbackLng: 'en',
      resources: { zhCN: zh },
      interpolation: { escapeValue: false },
    })
    const haikuModel: PricingModel = {
      id: 304,
      model_name: 'claude-haiku-5-5',
      vendor_name: 'Anthropic',
      quota_type: 0,
      model_ratio: 0,
      completion_ratio: 1,
      billing_mode: 'tiered_expr',
      billing_expr:
        'len <= 100000 ? tier("0_100k", p * 0.1 + cr * 0.01 + cc * 0.125 + cc1h * 0.2 + c * 0.5) : tier("100k_plus", p * 0.5 + cr * 0.05 + cc * 0.625 + cc1h * 1 + c * 2.5)',
      enable_groups: ['Claude Max「0注入」', 'Claude Max'],
      group_ratio: { 'Claude Max「0注入」': 1.5, 'Claude Max': 0.95 },
    }
    const astraModel: PricingModel = {
      id: 305,
      model_name: 'gpt-6-astra',
      vendor_name: 'OpenAI',
      quota_type: 0,
      model_ratio: 0,
      completion_ratio: 1,
      billing_mode: 'tiered_expr',
      billing_expr:
        'len <= 272000 ? tier("standard", p * 10 + c * 50 + cr * 1 + cc * 12.5 + cc12h * 25) : tier("long_context", p * 20 + c * 75 + cr * 2 + cc * 25 + cc12h * 50)',
      enable_groups: ['GPT Pro'],
      group_ratio: { 'GPT Pro': 0.18 },
    }

    const { rerender } = render(
      <I18nextProvider i18n={zhI18n}>
        <QueryClientProvider client={client}>
          <ModelDetailsContent
            model={haikuModel}
            groupRatio={{ 'Claude Max「0注入」': 1.5, 'Claude Max': 0.95 }}
            usableGroup={{
              'Claude Max「0注入」': { desc: '0注入', ratio: 1.5 },
              'Claude Max': { desc: 'Max', ratio: 0.95 },
            }}
            endpointMap={{}}
            autoGroups={[]}
            priceRate={1}
            usdExchangeRate={1}
            tokenUnit='M'
          />
        </QueryClientProvider>
      </I18nextProvider>
    )

    const panel = screen.getByRole('tabpanel')
    expect(within(panel).queryByText('实际计费')).not.toBeInTheDocument()
    expect(within(panel).queryByText('0_100k')).not.toBeInTheDocument()
    expect(within(panel).queryByText('100k_plus')).not.toBeInTheDocument()
    expect(within(panel).getAllByText('≤ 100K')).toHaveLength(3)
    expect(within(panel).getAllByText('> 100K')).toHaveLength(3)
    expect(within(panel).getByText('¥0.15')).toBeVisible()
    // ¥0.75 appears for both ≤ 100K output (0.5 * 1.5) and > 100K input (0.5 * 1.5)
    expect(within(panel).getAllByText('¥0.75')).toHaveLength(2)

    rerender(
      <I18nextProvider i18n={zhI18n}>
        <QueryClientProvider client={client}>
          <ModelDetailsContent
            model={astraModel}
            groupRatio={{ 'GPT Pro': 0.18 }}
            usableGroup={{ 'GPT Pro': { desc: 'Pro', ratio: 0.18 } }}
            endpointMap={{}}
            autoGroups={[]}
            priceRate={1}
            usdExchangeRate={1}
            tokenUnit='M'
          />
        </QueryClientProvider>
      </I18nextProvider>
    )

    expect(within(panel).queryByText('standard')).not.toBeInTheDocument()
    expect(within(panel).queryByText('long_context')).not.toBeInTheDocument()
    expect(within(panel).getAllByText('≤ 272K')).toHaveLength(2)
    expect(within(panel).getAllByText('> 272K')).toHaveLength(2)
  })
})
