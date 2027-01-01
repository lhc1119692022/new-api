import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, test } from 'vitest'

import { Combobox } from '../combobox'
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSub,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from '../dropdown-menu'
import { Popover, PopoverContent, PopoverTrigger } from '../popover'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../select'

afterEach(() => {
  cleanup()
})

describe('dropdown popup alignment and sizing defaults', () => {
  test('a floating panel opened near the viewport edge is bounded by the available space', async () => {
    const user = userEvent.setup()
    render(
      <Popover>
        <PopoverTrigger>Options</PopoverTrigger>
        <PopoverContent aria-label='Panel'>Details</PopoverContent>
      </Popover>
    )
    await user.click(screen.getByRole('button', { name: 'Options' }))
    const popup = await screen.findByRole('dialog', { name: 'Panel' })
    expect(popup).toHaveClass('max-h-(--available-height)', 'overflow-y-auto')
    expect(popup.className).toContain('max-w-[min(var(--available-width')
  })

  test('SelectContent detaches from the trigger and expands to fit long labels without clipping', async () => {
    const user = userEvent.setup()
    const longLabel = 'GPT UltraFast 「需传参」'

    render(
      <Select defaultValue='all'>
        <SelectTrigger aria-label='Filter by group'>
          <SelectValue />
        </SelectTrigger>
        <SelectContent align='end'>
          <SelectGroup>
            <SelectItem value='all'>All Groups</SelectItem>
            <SelectItem value={longLabel}>{longLabel}</SelectItem>
          </SelectGroup>
        </SelectContent>
      </Select>
    )

    await user.click(screen.getByRole('combobox', { name: 'Filter by group' }))

    const popup = document.querySelector<HTMLElement>(
      '[data-slot="select-content"]'
    )
    expect(popup).not.toBeNull()
    expect(popup).toHaveAttribute('data-align-trigger', 'false')
    expect(popup).not.toHaveClass('w-(--anchor-width)')
    expect(popup).toHaveClass('w-max', 'p-1')
    expect(screen.getByRole('group')).not.toHaveClass('p-1')

    const longOption = await screen.findByRole('option', { name: longLabel })
    const itemText = longOption.querySelector<HTMLElement>(
      '[data-slot="select-item-text"]'
    )
    expect(itemText).not.toBeNull()
    expect(itemText).not.toHaveClass('shrink-0')
    expect(itemText).not.toHaveClass('whitespace-nowrap')
    expect(itemText).toHaveClass('min-w-0')
    expect(itemText).toHaveClass('wrap-anywhere')
  })

  test('ungrouped options keep the same inset when keyboard focus moves off the selected value', async () => {
    const user = userEvent.setup()
    render(
      <Select defaultValue='recent'>
        <SelectTrigger aria-label='Sort skills'>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value='recent'>Recent</SelectItem>
          <SelectItem value='popular'>Popular</SelectItem>
        </SelectContent>
      </Select>
    )
    const trigger = screen.getByRole('combobox', { name: 'Sort skills' })
    await user.click(trigger)
    await user.keyboard('{End}')
    const selected = await screen.findByRole('option', { name: 'Recent' })
    expect(selected).toHaveAttribute('aria-selected', 'true')
    expect(selected.closest('[data-slot=select-content]')).toHaveClass('p-1')
    expect(trigger).toHaveClass('gap-2', 'py-1')
  })

  test('mixed menus keep checkbox, radio and submenu targets at least one standard row high', async () => {
    const user = userEvent.setup()
    render(
      <DropdownMenu>
        <DropdownMenuTrigger>Options</DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuCheckboxItem checked>Column</DropdownMenuCheckboxItem>
          <DropdownMenuRadioGroup value='auto'>
            <DropdownMenuRadioItem value='auto'>
              Automatic
            </DropdownMenuRadioItem>
          </DropdownMenuRadioGroup>
          <DropdownMenuSub>
            <DropdownMenuSubTrigger>More</DropdownMenuSubTrigger>
          </DropdownMenuSub>
        </DropdownMenuContent>
      </DropdownMenu>
    )
    await user.click(screen.getByRole('button', { name: 'Options' }))
    expect(
      await screen.findByRole('menuitemcheckbox', { checked: true })
    ).toHaveClass('min-h-8')
    expect(screen.getByRole('menuitemradio', { checked: true })).toHaveClass(
      'min-h-8'
    )
    expect(screen.getByRole('menuitem', { name: 'More' })).toHaveClass(
      'min-h-8'
    )
  })

  test('DropdownMenuContent expands beyond narrow icon triggers instead of locking to anchor width', async () => {
    const user = userEvent.setup()

    render(
      <DropdownMenu>
        <DropdownMenuTrigger>Actions</DropdownMenuTrigger>
        <DropdownMenuContent align='end'>
          <DropdownMenuItem>Very long menu action label</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    )

    await user.click(screen.getByRole('button', { name: 'Actions' }))

    const popup = document.querySelector<HTMLElement>(
      '[data-slot="dropdown-menu-content"]'
    )
    expect(popup).not.toBeNull()
    expect(popup).not.toHaveClass('w-(--anchor-width)')
    expect(popup).toHaveClass('w-max', 'min-w-32')
  })

  test('ComboboxContent expands beyond narrow triggers instead of locking to anchor width', async () => {
    const user = userEvent.setup()

    render(
      <Combobox
        aria-label='Group'
        value='a'
        options={[
          { value: 'a', label: 'Claude Max 「0注 企业」' },
          { value: 'b', label: 'GPT UltraFast 「需传参」' },
        ]}
      />
    )

    await user.click(screen.getByRole('combobox', { name: 'Group' }))

    const popup = document.querySelector<HTMLElement>(
      '[data-slot="combobox-content"]'
    )
    expect(popup).not.toBeNull()
    expect(popup).not.toHaveClass('w-(--anchor-width)')
    expect(popup).toHaveClass('w-max')
  })
})
