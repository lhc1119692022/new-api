import { getCoreRowModel, useReactTable } from '@tanstack/react-table'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it } from 'vitest'

import {
  DataTableCardGrid,
  DISABLED_ROW_DESKTOP,
  MobileCardList,
} from '@/components/data-table'
import { Checkbox } from '@/components/ui/checkbox'

const entries = [
  { name: 'Active', enabled: true },
  { name: 'Paused', enabled: false },
]

function Fixture(props: { mobile?: boolean }) {
  const table = useReactTable({
    data: entries,
    columns: [{ accessorKey: 'name', header: 'Name' }],
    getCoreRowModel: getCoreRowModel(),
  })
  if (props.mobile) return <MobileCardList table={table} enableRowSelection />
  return (
    <DataTableCardGrid
      table={table}
      getRowClassName={(row) =>
        row.original.enabled ? undefined : DISABLED_ROW_DESKTOP
      }
      renderCard={(row, helpers) => (
        <Checkbox
          aria-label={row.original.name}
          checked={helpers.isSelected}
          onCheckedChange={(checked) => row.toggleSelected(checked)}
        />
      )}
    />
  )
}

it('keeps a paused item visually distinct when its grid card is selected by keyboard', async () => {
  const user = userEvent.setup()
  render(<Fixture />)
  const paused = screen.getByRole('checkbox', { name: 'Paused' })
  const card = paused.closest('[data-slot="data-table-card"]')
  expect(card?.parentElement).toHaveClass('flat-grid', 'is-cells')
  await user.tab()
  await user.tab()
  expect(paused).toHaveFocus()
  await user.keyboard(' ')
  expect(paused).toBeChecked()
  expect(card).toHaveAttribute('data-state', 'selected')
  expect(card).toHaveClass(
    'data-[state=selected]:![--data-table-card-bg:var(--table-disabled)]'
  )
  expect(screen.getByRole('checkbox', { name: 'Active' })).not.toBeChecked()
  await user.keyboard(' ')
  expect(card).not.toHaveAttribute('data-state')
})

it('keeps mobile controls in one divided card and allows changing individual rows after selecting all', async () => {
  const user = userEvent.setup()
  render(<Fixture mobile />)
  const first = screen.getByRole('checkbox', { name: 'Select row 1' })
  const second = screen.getByRole('checkbox', { name: 'Select row 2' })
  const list = first.closest('.mr-card-inset')
  expect(list).toHaveClass('divide-y')
  expect(list).toContainElement(second)
  await user.click(screen.getByText('Select all'))
  expect(first).toBeChecked()
  expect(second).toBeChecked()
  await user.click(second)
  expect(first).toBeChecked()
  expect(second).not.toBeChecked()
})
