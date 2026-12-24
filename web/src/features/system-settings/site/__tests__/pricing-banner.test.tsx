import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import { api } from '@/lib/api'

import { PricingBannerSection } from '../pricing-banner-section'

vi.mock('../../components/settings-page-context', async (original) => ({
  ...(await original<
    typeof import('../../components/settings-page-context')
  >()),
  SettingsPageFormActions: (props: {
    onSave: () => void
    isSaveDisabled: boolean
  }) => (
    <button
      type='button'
      disabled={props.isSaveDisabled}
      onClick={props.onSave}
    >
      Save changes
    </button>
  ),
}))

beforeEach(() => {
  vi.spyOn(api, 'get').mockResolvedValue({ data: { success: true, data: {} } })
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

function renderBannerSettings(initial = '[]') {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity } },
  })
  client.setQueryData(['pricing'], {
    success: true,
    data: [
      {
        id: 1,
        model_name: 'studio/film',
        quota_type: 0,
        model_ratio: 1,
        completion_ratio: 1,
        enable_groups: ['default'],
        output_modalities: ['video'],
        supported_endpoint_types: ['openai-video'],
      },
    ],
    vendors: [],
    usable_group: { default: 'default' },
    group_ratio: { default: 0.2 },
  })
  return render(
    <QueryClientProvider client={client}>
      <PricingBannerSection value={initial} />
    </QueryClientProvider>
  )
}

test('adds, validates, and saves model square banner slides with adaptive media URLs', async () => {
  const user = userEvent.setup()
  const putSpy = vi
    .spyOn(api, 'put')
    .mockResolvedValue({ data: { success: true } })

  renderBannerSettings('[{"title":"已有横幅"}]')
  await user.click(screen.getByRole('button', { name: 'Delete' }))
  const saveButton = screen.getByRole('button', { name: 'Save changes' })

  await user.click(screen.getByRole('button', { name: 'Add blank banner' }))
  expect(await screen.findByText('Enter a banner title.')).toBeVisible()
  expect(saveButton).toBeDisabled()

  await user.type(screen.getByLabelText('Headline'), '春季大模型特惠')
  await user.type(
    screen.getByLabelText('Description'),
    '全系旗舰模型低至 0.2× 倍率。'
  )
  await user.type(
    screen.getByLabelText('Background media URL (image or video)'),
    'https://cdn.example.test/banner-8x1.webp'
  )

  await waitFor(() => expect(saveButton).toBeEnabled())
  await user.click(saveButton)

  await waitFor(() => expect(putSpy).toHaveBeenCalledTimes(1))
  expect(putSpy).toHaveBeenCalledWith('/api/option/', {
    key: 'console_setting.pricing_banner',
    value: JSON.stringify([
      {
        title: '春季大模型特惠',
        subtitle: '全系旗舰模型低至 0.2× 倍率。',
        cta_label: '立即体验',
        cta_href: '/playground',
        media_url: 'https://cdn.example.test/banner-8x1.webp',
      },
    ]),
  })
})

function savedSlides(putSpy: { mock: { calls: unknown[][] } }) {
  const request = putSpy.mock.calls[0]?.[1] as { value: string }
  return JSON.parse(request.value) as { title: string; cta_href?: string }[]
}

test('loads the built-in banners for editing and keeps them when a banner is added', async () => {
  const user = userEvent.setup()
  const putSpy = vi
    .spyOn(api, 'put')
    .mockResolvedValue({ data: { success: true } })
  renderBannerSettings()

  const headlines = screen.getAllByLabelText('Headline')
  expect(headlines).toHaveLength(3)
  expect(headlines[0]).toHaveValue('{flagship_model} · Model Pricing')
  expect(screen.getByText('studio/film · Model Pricing')).toBeVisible()
  expect(screen.getByRole('button', { name: 'Save changes' })).toBeDisabled()

  await user.click(screen.getByRole('button', { name: 'Add blank banner' }))
  await user.type(screen.getAllByLabelText('Headline')[3], '周年庆')
  await user.click(screen.getByRole('button', { name: 'Save changes' }))

  await waitFor(() => expect(putSpy).toHaveBeenCalledTimes(1))
  expect(savedSlides(putSpy).map((slide) => slide.title)).toEqual([
    '{flagship_model} · Model Pricing',
    'Video Generation · {video_model}',
    '官方定价 × 分组倍率 · 失败免扣费',
    '周年庆',
  ])
})

test('adds an editable copy of the chosen template without replacing saved banners', async () => {
  const user = userEvent.setup()
  const putSpy = vi
    .spyOn(api, 'put')
    .mockResolvedValue({ data: { success: true } })
  renderBannerSettings('[{"title":"已有横幅"}]')

  await user.click(screen.getByRole('button', { name: 'Add from template' }))
  const dialog = await screen.findByRole('dialog')
  expect(within(dialog).getAllByText('Built-in')).toHaveLength(3)
  await user.click(
    within(dialog).getByRole('button', {
      name: 'Use template: New model launch',
    })
  )
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())

  const headline = screen.getAllByLabelText('Headline')[1]
  expect(headline).toHaveValue('{flagship_model} 现已接入')
  await user.type(headline, '，欢迎试用')
  expect(screen.getByText('studio/film 现已接入，欢迎试用')).toBeVisible()
  await user.click(screen.getByRole('button', { name: 'Save changes' }))

  await waitFor(() => expect(putSpy).toHaveBeenCalledTimes(1))
  expect(savedSlides(putSpy)).toEqual([
    { title: '已有横幅' },
    {
      title: '{flagship_model} 现已接入，欢迎试用',
      subtitle: '沿用现有 API 密钥即可调用，无需额外开通。',
      cta_label: '查看价格',
      cta_href: '/pricing/{flagship_model}',
    },
  ])
})

test('brings the built-in banners back after an empty list is saved', async () => {
  const user = userEvent.setup()
  const putSpy = vi
    .spyOn(api, 'put')
    .mockResolvedValue({ data: { success: true } })
  renderBannerSettings()

  for (const button of screen.getAllByRole('button', { name: 'Delete' })) {
    await user.click(button)
  }
  expect(
    screen.getByText(
      'No banners in the list. Saving it empty restores the built-in banners.'
    )
  ).toBeVisible()
  await user.click(screen.getByRole('button', { name: 'Save changes' }))

  await waitFor(() =>
    expect(screen.getAllByLabelText('Headline')).toHaveLength(3)
  )
  expect(savedSlides(putSpy)).toEqual([])
})

test('stops adding banners once the list reaches the limit of eight', () => {
  renderBannerSettings(
    JSON.stringify(Array.from({ length: 8 }, (_, i) => ({ title: `T${i}` })))
  )
  expect(
    screen.getByRole('button', { name: 'Add from template' })
  ).toBeDisabled()
  expect(
    screen.getByRole('button', { name: 'Add blank banner' })
  ).toBeDisabled()
})
