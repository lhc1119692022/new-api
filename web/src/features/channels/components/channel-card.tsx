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
import { flexRender, type Row } from '@tanstack/react-table'
import { memo } from 'react'
import { useTranslation } from 'react-i18next'

import { GroupBadge } from '@/components/group-badge'
import { StatusBadgeTypeContext } from '@/components/status-badge'

import { CHANNEL_STATUS } from '../constants'
import { isTagAggregateRow, parseGroupsList } from '../lib'
import type { Channel } from '../types'
import { ChannelRowActionsLayoutContext } from './channel-row-actions-context'
import { useChannels } from './channels-provider'

const SENSITIVE_MASK = '••••'

/**
 * Bespoke channel card for the card view. Reuses every column's existing cell
 * renderer via `flexRender`, so the table's information and interactions are
 * preserved: row selection, provider/multi-key/IO.NET type badge, id,
 * name/remark + warning icons, status (with tooltips), groups, inline
 * priority/weight spinners, balance refresh, response/test times, tag
 * expand-collapse, and the per-row (or per-tag) actions menu.
 */
function ChannelCardComponent({
  row,
  isSelected,
  reorderEnabled = false,
}: {
  row: Row<Channel>
  isSelected: boolean
  reorderEnabled?: boolean
}) {
  const { t } = useTranslation()
  const { sensitiveVisible } = useChannels()
  const isTagRow = isTagAggregateRow(row.original)
  const cells = row.getAllCells()

  const renderCell = (id: string) => {
    const cell = cells.find((c) => c.column.id === id)
    if (!cell || !cell.column.columnDef.cell) {
      return null
    }
    return flexRender(cell.column.columnDef.cell, cell.getContext())
  }

  const groups = parseGroupsList(row.original.group ?? '')

  const reorderCell = reorderEnabled ? renderCell('reorder') : null
  const selectCell = renderCell('select')
  const typeCell = renderCell('type')
  const nameCell = renderCell('name')
  const statusCell = renderCell('status')
  const actionsCell = renderCell('actions')
  const priorityCell = renderCell('priority')
  const weightCell = renderCell('weight')
  const balanceCell = renderCell('balance')
  const responseCell = renderCell('response_time')
  const testCell = renderCell('test_time')
  const ratioCell = renderCell('ratio')

  const labelClass = 'text-muted-foreground text-xs font-normal'

  // In card view the enable/disable state is already conveyed by the inline
  // power toggle, so the plain "Enabled"/"Disabled" badge is redundant. Keep
  // only the informative states (e.g. auto-disabled, unknown) and tag rows.
  const showStatusBadge =
    isTagRow ||
    (row.original.status !== CHANNEL_STATUS.ENABLED &&
      row.original.status !== CHANNEL_STATUS.MANUAL_DISABLED)

  return (
    <ChannelRowActionsLayoutContext.Provider value='card'>
      <article
        aria-label={sensitiveVisible ? row.original.name : SENSITIVE_MASK}
        data-state={isSelected ? 'selected' : undefined}
        className='@container flex h-full min-w-0 flex-col'
      >
        <header className='flex min-w-0 items-center justify-between gap-2'>
          <div className='flex min-w-0 flex-1 items-center gap-2'>
            {reorderCell}
            {!isTagRow && selectCell && (
              <span className='shrink-0'>{selectCell}</span>
            )}
            <div className='min-w-0 overflow-hidden'>{typeCell}</div>
            {!isTagRow && (
              <span className='text-muted-foreground shrink-0 text-xs tabular-nums'>
                #{sensitiveVisible ? row.original.id : SENSITIVE_MASK}
              </span>
            )}
          </div>
          <div className='shrink-0'>{actionsCell}</div>
        </header>
        <div className='mt-1.5 flex min-w-0 items-start gap-2'>
          <div className='min-w-0 flex-1 overflow-hidden text-sm wrap-anywhere'>
            {nameCell}
          </div>
          {showStatusBadge && <div className='max-w-1/2'>{statusCell}</div>}
        </div>

        <StatusBadgeTypeContext.Provider value='text'>
          <dl className='mt-3 grid grid-cols-2 gap-3 border-y border-(--grid-rule) py-3 text-sm tabular-nums @xs:grid-cols-[minmax(0,1fr)_auto_auto] [&_[data-slot=status-badge]]:ml-0 [&_dd]:mt-1 [&>div]:min-w-0'>
            <div className='col-span-2 @xs:col-span-1'>
              <dt className={labelClass}>{t('Used / Remaining')}</dt>
              <dd className='[&>div]:ml-0 [&>div]:flex-wrap [&>div]:gap-x-3'>
                {balanceCell ?? (
                  <span className='text-muted-foreground'>-</span>
                )}
              </dd>
            </div>
            <div className='max-w-28'>
              <dt className={labelClass}>{t('Response')}</dt>
              <dd>
                {responseCell ?? (
                  <span className='text-muted-foreground'>-</span>
                )}
              </dd>
            </div>
            <div className='max-w-28'>
              <dt className={labelClass}>{t('Last Tested')}</dt>
              <dd>
                {testCell ?? <span className='text-muted-foreground'>-</span>}
              </dd>
            </div>
            <div className='col-span-2 @xs:col-span-1'>
              <dt className={labelClass}>{t('Multiplier')}</dt>
              <dd className='flex min-h-7 items-center'>{ratioCell}</dd>
            </div>
            <div data-column-id='priority'>
              <dt className={labelClass}>{t('Priority')}</dt>
              <dd>{priorityCell}</dd>
            </div>
            <div>
              <dt className={labelClass}>{t('Weight')}</dt>
              <dd>{weightCell}</dd>
            </div>
          </dl>
        </StatusBadgeTypeContext.Provider>

        <footer className='flex min-w-0 items-baseline gap-3 pt-3'>
          <span className={labelClass}>{t('Groups')}</span>
          <div className='flex min-w-0 flex-1 flex-wrap gap-x-3 gap-y-1'>
            {groups.length ? (
              groups.map((group) => (
                <GroupBadge
                  key={group}
                  group={group}
                  label={sensitiveVisible ? undefined : SENSITIVE_MASK}
                  type='text'
                  className='font-normal'
                />
              ))
            ) : (
              <span className='text-muted-foreground text-sm'>-</span>
            )}
          </div>
        </footer>
      </article>
    </ChannelRowActionsLayoutContext.Provider>
  )
}

/**
 * Memoized so each card only re-renders when its own react-table row reference
 * changes, instead of every card re-rendering whenever the parent table state
 * (filters, pagination, sensitive toggle, etc.) updates.
 */
export const ChannelCard = memo(ChannelCardComponent)
