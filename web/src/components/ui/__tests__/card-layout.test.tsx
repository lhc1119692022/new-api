import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, test, vi } from 'vitest'

import { Button } from '../button'
import { Card, CardAction, CardFooter, CardHeader, CardTitle } from '../card'

afterEach(cleanup)

describe('card surfaces', () => {
  test('a compact card clips its media and matches the footer to the outer corners', () => {
    render(
      <Card role='group' aria-label='Preview' size='sm'>
        <img alt='Cover' />
        <CardFooter>Details</CardFooter>
      </Card>
    )

    expect(screen.getByRole('group', { name: 'Preview' })).toHaveClass(
      'overflow-hidden',
      'rounded-(--rounded-card-sm)'
    )
    expect(screen.getByText('Details')).toHaveClass('rounded-b-[inherit]')
  })

  test('the default surface yields to a warning ring and an overflowing chart tooltip', () => {
    render(
      <Card
        role='group'
        aria-label='Low balance'
        className='ring-destructive/50 overflow-visible ring-2'
      />
    )

    const panel = screen.getByRole('group', { name: 'Low balance' })
    expect(panel).toHaveClass(
      'overflow-visible',
      'ring-2',
      'ring-destructive/50'
    )
    expect(panel).not.toHaveClass('overflow-hidden')
    expect(panel).not.toHaveClass('ring-(color:--card-paper-edge)')
  })

  test('a static panel leaves the heading action and footer in keyboard order', async () => {
    const user = userEvent.setup()
    const onRefresh = vi.fn()
    render(
      <Card>
        <CardHeader>
          <CardTitle>Usage</CardTitle>
          <CardAction>
            <Button onClick={onRefresh}>Refresh</Button>
          </CardAction>
        </CardHeader>
        <CardFooter>
          <Button disabled>Unavailable</Button>
          <Button>Details</Button>
        </CardFooter>
      </Card>
    )

    await user.tab()
    expect(screen.getByRole('button', { name: 'Refresh' })).toHaveFocus()
    await user.keyboard('{Enter}')
    expect(onRefresh).toHaveBeenCalledOnce()
    await user.tab()
    expect(screen.getByRole('button', { name: 'Details' })).toHaveFocus()
  })
})
