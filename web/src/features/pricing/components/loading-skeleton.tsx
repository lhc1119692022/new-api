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
import { Skeleton } from '@/components/ui/skeleton'

import { VIEW_MODES, type ViewMode } from '../constants'

export interface LoadingSkeletonProps {
  viewMode?: ViewMode
}

export function LoadingSkeleton(props: LoadingSkeletonProps) {
  return (
    <div className='models-main-inner' aria-busy='true'>
      <Skeleton className='mb-6 h-48 w-full rounded-(--rounded-card) sm:h-32' />
      <div className='catalog-top-bar'>
        <Skeleton className='h-9 w-36' />
        <Skeleton className='h-8 w-full max-w-md' />
      </div>
      <div className='filter-rows'>
        <Skeleton className='h-8 w-4/5' />
        <Skeleton className='h-8 w-3/5' />
      </div>
      {props.viewMode === VIEW_MODES.TABLE ? (
        <div className='el-table-wrap divide-y'>
          {Array.from({ length: 8 }, (_, index) => (
            <div key={index} className='flex gap-4 p-4'>
              <Skeleton className='h-5 w-1/3' />
              <Skeleton className='h-5 flex-1' />
              <Skeleton className='h-5 w-1/5' />
            </div>
          ))}
        </div>
      ) : (
        <div className='sr-model-grid flat-grid is-cells'>
          {Array.from({ length: 6 }, (_, index) => (
            <div
              className='mr-card-paper flex min-h-[244px] flex-col gap-4 p-5'
              key={index}
            >
              <Skeleton className='size-8' />
              <Skeleton className='h-6 w-3/4' />
              <Skeleton className='h-5 w-1/2' />
              <Skeleton className='mt-auto h-5 w-full' />
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
