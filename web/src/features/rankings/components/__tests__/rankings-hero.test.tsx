import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, test, vi } from 'vitest'

import { RankingsHero } from '../rankings-hero'

test('ranking periods use the shared selected and unselected time range style', async () => {
  const user = userEvent.setup()
  const onPeriodChange = vi.fn()
  render(<RankingsHero period='week' onPeriodChange={onPeriodChange} />)

  const periodGroup = screen.getByRole('group', { name: 'Period' })
  const periods = within(periodGroup)
  const selected = periods.getByRole('button', {
    name: 'Week',
    pressed: true,
  })
  const unselected = periods.getByRole('button', {
    name: 'Today',
    pressed: false,
  })
  expect(periodGroup).toHaveClass('console-subtabs')
  expect(selected).toHaveClass('console-subtab-btn', 'is-active')
  expect(unselected).toHaveClass('console-subtab-btn')
  expect(unselected).not.toHaveClass('is-active')

  await user.click(periods.getByRole('button', { name: 'Month' }))
  expect(onPeriodChange).toHaveBeenCalledWith('month')
})
