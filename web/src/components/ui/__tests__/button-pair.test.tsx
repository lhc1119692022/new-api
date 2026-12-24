import { readFileSync } from 'node:fs'

import { render, screen } from '@testing-library/react'
import type { ReactNode } from 'react'
import { expect, test } from 'vitest'

import { Button } from '../button'

const css = readFileSync('src/styles/elevenlabs-spec.css', 'utf8')

function renderWithStyles(children: ReactNode) {
  render(
    <>
      <style>{css}</style>
      {children}
    </>
  )
}

function hasPlate(name: string) {
  const style = getComputedStyle(screen.getByRole('button', { name }))
  return (
    style.getPropertyValue('--btn-plate') !== '' &&
    style.getPropertyValue('--btn-plate-line') !== ''
  )
}

test('a secondary button next to a solid button keeps a visible plate on either side', () => {
  renderWithStyles(
    <>
      <div>
        <Button variant='outline'>Cancel</Button>
        <Button>Save</Button>
      </div>
      <div>
        <Button>Fill in</Button>
        <Button variant='secondary'>Ignore</Button>
      </div>
      <div>
        <Button variant='outline'>Keep</Button>
        <Button variant='destructive'>Delete</Button>
      </div>
      <div>
        <button type='button' className='el-btn el-btn-white'>
          Sign in
        </button>
        <button type='button' className='el-btn el-btn-primary'>
          Sign up
        </button>
      </div>
    </>
  )

  for (const name of ['Cancel', 'Ignore', 'Keep', 'Sign in']) {
    expect(hasPlate(name), name).toBe(true)
  }
})

test('standalone, icon and table row buttons stay light', () => {
  renderWithStyles(
    <>
      <div>
        <Button variant='outline'>Copy</Button>
        <Button variant='outline'>Export</Button>
      </div>
      <div>
        <Button variant='outline' size='icon' aria-label='Refresh' />
        <Button>Create</Button>
      </div>
      <table>
        <tbody>
          <tr>
            <td>
              <Button variant='outline'>Disable</Button>
              <Button variant='destructive'>Remove</Button>
            </td>
          </tr>
        </tbody>
      </table>
    </>
  )

  for (const name of ['Copy', 'Export', 'Refresh', 'Disable']) {
    expect(hasPlate(name), name).toBe(false)
  }
})

test('unselected options in a mode switch are not treated as the secondary of a pair', () => {
  renderWithStyles(
    <div>
      <Button aria-pressed>Visual</Button>
      <Button variant='outline' aria-pressed={false}>
        JSON
      </Button>
      <Button variant='outline'>Reset</Button>
    </div>
  )

  expect(hasPlate('JSON')).toBe(false)
  expect(hasPlate('Reset')).toBe(false)
})
