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
import { readFileSync } from 'node:fs'

import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, test, vi } from 'vitest'

import { AnnouncementBanner } from '../announcement-banner'

test.for(['light', 'dark'])(
  'public and console announcements share the gradient, action, height and curved ends in %s mode',
  (theme, { onTestFinished }) => {
    const stylesheet = document.createElement('style')
    stylesheet.textContent = readFileSync(
      'src/styles/elevenlabs-spec.css',
      'utf8'
    )
    document.head.appendChild(stylesheet)
    const root = document.documentElement
    const originalTheme = root.dataset.theme
    root.dataset.theme = theme
    onTestFinished(() => {
      stylesheet.remove()
      if (originalTheme === undefined) delete root.dataset.theme
      else root.dataset.theme = originalTheme
    })

    const { container } = render(
      <AnnouncementBanner
        message='Site update'
        showAction
        onAction={vi.fn()}
        onDismiss={vi.fn()}
      />
    )

    const banner = screen.getByRole('region', { name: 'System Announcement' })
    const action = screen.getByRole('button', { name: /查看通知/ })
    const surfaces = ['magi-public', 'console-shell'].map((shell) => {
      container.className = shell
      expect(banner).toHaveStyle({ minHeight: '44px', paddingTop: '8px' })
      const ends = banner.querySelectorAll('svg[class^="el-banner-ear-"]')
      expect(ends).toHaveLength(2)
      ends.forEach((end) => expect(end).toBeVisible())
      const background = getComputedStyle(banner).background
      expect(background).toContain('radial-gradient')
      return {
        background,
        action: getComputedStyle(action).background,
        text: getComputedStyle(action).color,
      }
    })
    expect(surfaces[0]).toEqual(surfaces[1])
  }
)

test('on phones the announcement is one row with a two-line preview while its full text is one tap away', ({
  onTestFinished,
}) => {
  // jsdom applies `screen` blocks only, so present the phone rules as such.
  const stylesheet = document.createElement('style')
  stylesheet.textContent = readFileSync(
    'src/styles/elevenlabs-spec.css',
    'utf8'
  ).replaceAll('@media (max-width: 760px)', '@media screen')
  document.head.appendChild(stylesheet)
  onTestFinished(() => stylesheet.remove())
  const props = {
    message: 'Site update',
    onAction: vi.fn(),
    onDismiss: vi.fn(),
  }

  const { rerender } = render(<AnnouncementBanner {...props} showAction />)
  const message = screen.getByText('Site update')
  expect(message.parentElement).toHaveStyle({ flexWrap: 'nowrap' })
  expect(message).toHaveStyle({ overflow: 'hidden' })
  expect(screen.getByRole('button', { name: 'Close' })).toHaveStyle({
    position: 'static',
  })

  rerender(<AnnouncementBanner {...props} showAction={false} />)
  expect(message).not.toHaveStyle({ overflow: 'hidden' })
})

test('sticky sidebars reserve only the visible part of a wrapping announcement and recover the space on dismissal', ({
  onTestFinished,
}) => {
  const height = vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get')
  height.mockReturnValue(68)
  onTestFinished(() => {
    height.mockRestore()
    vi.unstubAllGlobals()
  })
  vi.stubGlobal('scrollY', 0)
  const { container, unmount } = render(
    <AnnouncementBanner
      message='Site update'
      showAction
      onAction={vi.fn()}
      onDismiss={vi.fn()}
    />
  )
  const visibleHeight = () =>
    container.style.getPropertyValue('--visible-announcement-height')
  expect(visibleHeight()).toBe('68px')

  vi.stubGlobal('scrollY', 20)
  fireEvent.scroll(window)
  expect(visibleHeight()).toBe('48px')
  vi.stubGlobal('scrollY', 130)
  fireEvent.scroll(window)
  expect(visibleHeight()).toBe('0px')
  vi.stubGlobal('scrollY', 0)
  fireEvent.scroll(window)
  expect(visibleHeight()).toBe('68px')

  unmount()
  fireEvent.scroll(window)
  expect(visibleHeight()).toBe('')
})

test('clicking the close control dismisses the banner', async () => {
  const user = userEvent.setup()
  const onDismiss = vi.fn()
  render(
    <AnnouncementBanner
      message='主站稳定运行'
      showAction={false}
      onAction={vi.fn()}
      onDismiss={onDismiss}
    />
  )

  await user.click(screen.getByRole('button', { name: 'Close' }))

  expect(onDismiss).toHaveBeenCalledTimes(1)
})

// The banner close control is centred with `transform: translateY(-50%)`. The
// global press feedback in styles/index.css scales every `:active` button with
// `transform: scale(0.98)`, which replaces that translate and drops the control
// by half its height mid-click, so a press that started on its upper half ended
// outside the element and never produced a click. Opting out keeps the control
// in place for the whole press.
test('the close control does not take the displacing global press transform', () => {
  render(
    <AnnouncementBanner
      message='主站稳定运行'
      showAction={false}
      onAction={vi.fn()}
      onDismiss={vi.fn()}
    />
  )

  expect(screen.getByRole('button', { name: 'Close' })).toHaveAttribute(
    'data-no-press'
  )
})

test('the announcement action appears only when the visitor can use it', async () => {
  const user = userEvent.setup()
  const onAction = vi.fn()
  const props = {
    message: '主站稳定运行',
    onAction,
    onDismiss: vi.fn(),
  }

  const { unmount } = render(
    <AnnouncementBanner {...props} showAction={false} />
  )
  expect(screen.queryByRole('button', { name: /查看通知/ })).toBeNull()
  unmount()

  render(<AnnouncementBanner {...props} showAction />)
  await user.click(screen.getByRole('button', { name: /查看通知/ }))

  expect(onAction).toHaveBeenCalledTimes(1)
})
