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
import { ChevronDown } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible'
import { cn } from '@/lib/utils'

type DataTableMobileFilterPanelProps = {
  children: ReactNode
  actions: ReactNode
  /** Filters in effect, shown on the toggle while the panel hides them. */
  activeCount?: number
  /** Stretch the labelled actions across the row instead of right-aligning them. */
  fillActions?: boolean
  className?: string
}

export function DataTableMobileFilterPanel(
  props: DataTableMobileFilterPanelProps
) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(true)
  const label = open ? t('Collapse') : t('Expand')
  const hiddenCount = open ? 0 : (props.activeCount ?? 0)

  return (
    <Collapsible
      open={open}
      onOpenChange={setOpen}
      className={cn(
        'table-toolbar-mobile flex min-w-0 flex-col',
        open && 'gap-2.5',
        props.className
      )}
    >
      <CollapsibleContent>{props.children}</CollapsibleContent>
      <div className='table-toolbar-row grid min-w-0 grid-cols-[auto_minmax(0,1fr)] items-start gap-1.5'>
        <CollapsibleTrigger
          aria-label={label}
          render={
            <Button
              variant='outline'
              size={props.fillActions ? 'icon' : 'default'}
              className={props.fillActions ? undefined : 'gap-1.5 px-3'}
            />
          }
        >
          {!props.fillActions && label}
          {hiddenCount > 0 && (
            <Badge className='size-5 justify-center p-0 text-[11px] tabular-nums'>
              {hiddenCount}
            </Badge>
          )}
          <ChevronDown
            aria-hidden='true'
            className={cn(
              'size-4 transition-transform duration-200',
              open && 'rotate-180'
            )}
          />
        </CollapsibleTrigger>
        <div
          role='group'
          aria-label={t('Actions')}
          className={cn(
            'flex min-w-0 flex-wrap items-center justify-end gap-1.5',
            props.fillActions &&
              '[&>button:not(.btn-icon)]:flex-auto [&>button:not(.btn-icon)]:px-2'
          )}
        >
          {props.actions}
        </div>
      </div>
    </Collapsible>
  )
}
