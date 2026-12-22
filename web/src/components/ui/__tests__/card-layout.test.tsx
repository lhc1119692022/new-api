import { readFileSync } from 'node:fs'

import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, test, vi } from 'vitest'

import { Button } from '../button'
import { Card, CardAction, CardFooter, CardHeader, CardTitle } from '../card'

afterEach(cleanup)

describe('card surfaces', () => {
  test('a card keeps one edge and a card inside it adds none', () => {
    render(
      <>
        <style>{readFileSync('src/styles/flat-surfaces.css', 'utf8')}</style>
        <Card role='group' aria-label='Usage'>
          <CardHeader>
            <CardTitle>Usage</CardTitle>
          </CardHeader>
          <Card role='group' aria-label='Today'>
            <CardFooter>Details</CardFooter>
          </Card>
        </Card>
      </>
    )

    expect(screen.getByRole('group', { name: 'Usage' })).toHaveClass(
      'bg-card',
      'rounded-(--rounded-card)'
    )
    const inner = getComputedStyle(screen.getByRole('group', { name: 'Today' }))
    expect(inner.borderTopStyle).not.toBe('solid')
    expect(inner.borderRadius).toMatch(/^0(px)?$/)
    expect(inner.backgroundColor).toMatch(/transparent|rgba\(0, 0, 0, 0\)/)
  })

  test('a compact card clips its media and matches the footer to the outer corners', () => {
    render(
      <Card role='group' aria-label='Preview' size='sm'>
        <img alt='Cover' />
        <CardFooter>Details</CardFooter>
      </Card>
    )

    expect(screen.getByRole('group', { name: 'Preview' })).toHaveClass(
      'overflow-hidden',
      'rounded-(--rounded-card)'
    )
    expect(screen.getByText('Details')).toHaveClass('rounded-b-[inherit]')
  })

  test('a card yields to a warning ring and an overflowing chart tooltip', () => {
    render(
      <Card
        role='group'
        aria-label='Low balance'
        className='ring-destructive/50 overflow-visible ring-2'
      />
    )

    const card = screen.getByRole('group', { name: 'Low balance' })
    expect(card).toHaveClass(
      'overflow-visible',
      'ring-2',
      'ring-destructive/50'
    )
    expect(card).not.toHaveClass('overflow-hidden')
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
