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
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { ExternalLink } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { toIntlLocale } from '@/i18n/languages'
import { formatNumber } from '@/lib/format'
import { handleServerError } from '@/lib/handle-server-error'

import {
  clearSecurityGuardRecords,
  listSecurityGuardRecords,
  SECURITY_GUARD_RECORDS_KEY,
} from '../api'
import type { SecurityGuardStats, SecurityTaskType } from '../types'

const TASK_TYPE_LABEL_KEYS: Record<SecurityTaskType, string> = {
  image: 'Image',
  video: 'Video',
  text: 'Text',
  audio: 'Audio',
  other: 'Other',
}

type SecurityRecordsSectionProps = {
  stats: SecurityGuardStats
  embedded?: boolean
}

function formatRecordTime(ts: number, locale?: string) {
  if (!ts) return '-'
  return new Date(ts * 1000).toLocaleString(locale)
}

export function SecurityRecordsSection(props: SecurityRecordsSectionProps) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const queryClient = useQueryClient()
  const [recordMode, setRecordMode] = useState<'blocked' | 'all'>('blocked')
  const [taskFilter, setTaskFilter] = useState('all')
  const [expandedId, setExpandedId] = useState<number | null>(null)
  const [clearConfirmOpen, setClearConfirmOpen] = useState(false)

  const recordsQuery = useQuery({
    queryKey: [...SECURITY_GUARD_RECORDS_KEY, recordMode, taskFilter],
    queryFn: () =>
      listSecurityGuardRecords({ mode: recordMode, taskType: taskFilter }),
  })

  const clearRecordsMutation = useMutation({
    mutationFn: clearSecurityGuardRecords,
    onSuccess: () => {
      setClearConfirmOpen(false)
      toast.success(t('AI review records cleared'))
      void queryClient.invalidateQueries({
        queryKey: SECURITY_GUARD_RECORDS_KEY,
      })
    },
    onError: (error) => {
      handleServerError(error, t('Failed to clear AI review records'))
    },
  })

  const records = recordsQuery.data?.items ?? []
  const blockCount =
    recordsQuery.data?.block_count ?? props.stats.recent_block_count
  const allCount = recordsQuery.data?.all_count ?? props.stats.recent_all_count

  const body = (
    <>
      <div className='flex flex-wrap items-center justify-between gap-2 border-b px-4 py-3 sm:px-5'>
        <div className='flex flex-wrap items-center gap-2'>
          <span className='text-sm font-semibold'>
            {t('AI review records')}
          </span>
          <ToggleGroup
            value={[recordMode]}
            variant='outline'
            size='sm'
            onValueChange={(next) => {
              const selected = next.at(-1)
              if (selected === 'blocked' || selected === 'all') {
                setRecordMode(selected)
              }
            }}
          >
            <ToggleGroupItem value='blocked' className='h-7 px-2.5 text-xs'>
              {t('Blocks only ({{count}})', {
                count: blockCount,
              })}
            </ToggleGroupItem>
            <ToggleGroupItem value='all' className='h-7 px-2.5 text-xs'>
              {t('Recent reviews ({{count}})', {
                count: allCount,
              })}
            </ToggleGroupItem>
          </ToggleGroup>
          <Select
            value={taskFilter}
            items={[
              { value: 'all', label: t('All tasks') },
              { value: 'image', label: t('Image') },
              { value: 'video', label: t('Video') },
              { value: 'text', label: t('Text') },
              { value: 'audio', label: t('Audio') },
            ]}
            onValueChange={(value) => {
              if (value) setTaskFilter(value)
            }}
          >
            <SelectTrigger className='h-7 w-28 text-xs'>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value='all'>{t('All tasks')}</SelectItem>
              <SelectItem value='image'>{t('Image')}</SelectItem>
              <SelectItem value='video'>{t('Video')}</SelectItem>
              <SelectItem value='text'>{t('Text')}</SelectItem>
              <SelectItem value='audio'>{t('Audio')}</SelectItem>
            </SelectContent>
          </Select>
        </div>

        <div className='flex items-center gap-1'>
          <Button
            variant='ghost'
            size='xs'
            render={<Link to='/violation-audit' />}
          >
            <ExternalLink aria-hidden='true' className='size-3.5' />
            {t('Violation Audit')}
          </Button>
          <Button
            type='button'
            variant='ghost'
            size='xs'
            disabled={blockCount === 0 && allCount === 0}
            onClick={() => setClearConfirmOpen(true)}
          >
            {t('Clear')}
          </Button>
        </div>
      </div>

      {records.length === 0 ? (
        <p className='text-muted-foreground py-8 text-center text-xs'>
          {t('No AI review records in memory yet.')}
        </p>
      ) : (
        <div className='overflow-x-auto'>
          <Table aria-label={t('AI review records')}>
            <TableHeader>
              <TableRow>
                <TableHead className='w-36'>{t('Time')}</TableHead>
                <TableHead className='w-20'>{t('Task')}</TableHead>
                <TableHead className='w-24'>{t('Result')}</TableHead>
                <TableHead>{t('Category / Reason')}</TableHead>
                <TableHead>{t('Prompt excerpt')}</TableHead>
                <TableHead className='w-24 text-right'>
                  {t('Latency')}
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {records.map((rec) => {
                const expanded = expandedId === rec.id
                let badgeVariant: 'destructive' | 'warning' | 'secondary' =
                  'secondary'
                let actionLabel = t('Allow')
                if (rec.action === 'block') {
                  badgeVariant = 'destructive'
                  actionLabel = t('Block')
                } else if (rec.action === 'error') {
                  badgeVariant = 'warning'
                  actionLabel = t('Error')
                }
                return (
                  <TableRow key={rec.id}>
                    <TableCell className='text-muted-foreground text-xs whitespace-nowrap tabular-nums'>
                      {formatRecordTime(rec.timestamp, locale)}
                    </TableCell>
                    <TableCell>
                      <Badge variant='outline' className='text-[11px]'>
                        {t(
                          TASK_TYPE_LABEL_KEYS[rec.task_type] ?? rec.task_type
                        )}
                      </Badge>
                    </TableCell>
                    <TableCell>
                      <div className='flex items-center gap-1.5'>
                        <Badge variant={badgeVariant}>{actionLabel}</Badge>
                        {rec.action !== 'error' && (
                          <span className='text-muted-foreground text-xs tabular-nums'>
                            {rec.risk_score}
                          </span>
                        )}
                      </div>
                    </TableCell>
                    <TableCell className='max-w-56 text-xs'>
                      <div className='font-mono text-[11px]'>
                        {rec.category}
                      </div>
                      {rec.reason && (
                        <p className='text-muted-foreground line-clamp-2'>
                          {rec.reason}
                        </p>
                      )}
                    </TableCell>
                    <TableCell className='max-w-xs text-xs'>
                      <button
                        type='button'
                        className='text-left font-mono text-[11px] break-words whitespace-pre-wrap hover:underline'
                        onClick={() => setExpandedId(expanded ? null : rec.id)}
                      >
                        <span className={expanded ? '' : 'line-clamp-2'}>
                          {rec.prompt_excerpt || '-'}
                        </span>
                      </button>
                    </TableCell>
                    <TableCell className='text-right text-xs whitespace-nowrap tabular-nums'>
                      {rec.cached ? (
                        <Badge variant='secondary'>{t('Cache')}</Badge>
                      ) : (
                        `${formatNumber(rec.latency_ms, locale)} ms`
                      )}
                    </TableCell>
                  </TableRow>
                )
              })}
            </TableBody>
          </Table>
        </div>
      )}
    </>
  )

  return (
    <>
      {props.embedded ? (
        <div>{body}</div>
      ) : (
        <Card className='gap-0 overflow-hidden py-0'>
          <CardContent className='p-0'>{body}</CardContent>
        </Card>
      )}

      <ConfirmDialog
        open={clearConfirmOpen}
        onOpenChange={setClearConfirmOpen}
        title={t('Clear AI review records?')}
        desc={t(
          'This clears the in-memory recent block and review lists. Historical account violation events in Violation Audit are kept.'
        )}
        destructive
        isLoading={clearRecordsMutation.isPending}
        confirmText={t('Clear')}
        handleConfirm={() => clearRecordsMutation.mutate()}
      />
    </>
  )
}
