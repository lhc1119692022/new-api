import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Activity } from 'lucide-react'
import { afterEach, describe, expect, test, vi } from 'vitest'

import { Button } from '@/components/ui/button'

import { StatCard } from '../stat-card'

afterEach(cleanup)

describe('stat card layout', () => {
  test('a paper card presents its detail rows without nested cards', () => {
    render(
      <StatCard
        surface='paper'
        icon={Activity}
        title='Storage'
        description='Ready files'
        value='101 B'
        details={[{ label: 'File count', value: '1' }]}
      />
    )

    const detail = screen.getByText('File count')
    expect(detail.closest('.mr-card-paper')).not.toBeNull()
    expect(detail.closest('.mr-card-inset')).toBeNull()
  })

  test('a long title yields space to a keyboard-accessible action', async () => {
    const user = userEvent.setup()
    const showReport = vi.fn()
    const title = 'Media traffic across all active channels today'
    render(
      <StatCard
        title={title}
        icon={Activity}
        value='15 GB'
        description='Total transfer'
        action={<Button onClick={showReport}>Report</Button>}
      />
    )

    const action = screen.getByRole('button', { name: 'Report' })
    expect(screen.getByText(title).parentElement).toHaveClass('min-w-0')
    expect(action.parentElement).toHaveClass('shrink-0')
    await user.tab()
    expect(action).toHaveFocus()
    await user.keyboard('{Enter}')
    expect(showReport).toHaveBeenCalledOnce()
  })

  test('compact cards keep the main value and expose full details on wider screens', () => {
    const breakdown = '1,073,741,824 bytes'
    render(
      <StatCard
        compactMobile
        title='Traffic'
        icon={Activity}
        value='1 GB'
        description='Last hour'
        details={[{ label: 'Download', value: breakdown }]}
      />
    )

    expect(screen.getByText('1 GB').closest('.hidden')).toBeNull()
    expect(screen.getByText('Last hour')).toHaveClass('hidden', 'sm:block')
    const detail = screen.getByText(breakdown)
    expect(detail.closest('.hidden')).toHaveClass('sm:block')
    expect(detail.parentElement).toHaveClass('min-w-0')
    expect(detail).toHaveClass('truncate')
    expect(detail).toHaveAttribute('title', breakdown)
  })

  test('narrow traffic cards wrap threshold labels instead of hiding the warning condition', () => {
    const threshold = 'Near daily limit (>=80%)'
    const description = 'Active targeted user quota overrides'
    render(
      <StatCard
        title='Quota & overrides'
        icon={Activity}
        value={7}
        description={description}
        details={[
          { label: threshold, value: '3', tone: 'warning' },
          { label: 'Active uploaders in range', value: '94' },
        ]}
      />
    )

    const label = screen.getByText(threshold)
    expect(label).not.toHaveClass('truncate')
    expect(label.parentElement).toHaveClass('flex-wrap')
    expect(label.parentElement?.parentElement).toHaveClass('grid-cols-1')
    expect(screen.getByText(description)).not.toHaveClass('line-clamp-1')
    expect(screen.getByText('3')).toHaveClass('text-warning')
  })
})
