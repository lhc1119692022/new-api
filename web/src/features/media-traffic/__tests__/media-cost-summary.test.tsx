import { act, render, screen } from '@testing-library/react'
import { createInstance } from 'i18next'
import { I18nextProvider } from 'react-i18next'
import { describe, expect, it } from 'vitest'

import { MediaCostSummary } from '../components/media-cost-summary'

const rates = {
  storage_price_usd_per_gib_month: 0.25,
  download_price_usd_per_gib: 0.125,
}
const period = {
  start_date: '2026-11-01',
  end_date: '2026-11-30',
  range_storage_gib_months: 1.5,
  range_download_bytes: 2147483648,
}

describe('Media cost summary', () => {
  it('updates quantities and USD amounts when the interface language changes', async () => {
    const locale = createInstance()
    await locale.init({ lng: 'en', resources: {}, fallbackLng: false })
    render(
      <I18nextProvider i18n={locale}>
        <MediaCostSummary config={rates} summary={period} />
      </I18nextProvider>
    )

    for (const language of [
      'en',
      'zhCN',
      'zhTW',
      'fr',
      'ru',
      'ja',
      'vi',
      'bad_locale!',
    ]) {
      await act(async () => {
        await locale.changeLanguage(language)
      })
      const decimal = ['fr', 'ru', 'vi'].includes(language) ? ',' : '.'
      expect(
        screen.getByText(`1${decimal}5 GiB-month`, { exact: false })
      ).toBeVisible()
      expect(screen.getByText(`0${decimal}625`, { exact: false })).toBeVisible()
    }
  })

  it('keeps metered zero amounts and sub-cent amounts distinct from missing rates', () => {
    const view = render(
      <MediaCostSummary
        config={rates}
        summary={{
          ...period,
          range_storage_gib_months: 0,
          range_download_bytes: 1,
        }}
      />
    )
    expect(screen.getByText('$0')).toBeVisible()
    expect(screen.getAllByText('< $0.000001')).toHaveLength(2)
    expect(screen.getByText('< 0.000001 GiB', { exact: false })).toBeVisible()
    view.rerender(
      <MediaCostSummary
        config={{
          storage_price_usd_per_gib_month: 0,
          download_price_usd_per_gib: 0,
        }}
        summary={period}
      />
    )
    expect(screen.getAllByText('Not configured')).toHaveLength(2)
    expect(screen.queryByText('$0')).not.toBeInTheDocument()
  })
})
