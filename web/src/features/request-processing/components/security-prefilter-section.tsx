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
import { Settings2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { StatusBadge } from '@/components/status-badge'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Switch } from '@/components/ui/switch'
import { toIntlLocale } from '@/i18n/languages'
import { formatNumber } from '@/lib/format'
import { cn } from '@/lib/utils'

import type {
  SecurityCategoryView,
  SecurityGuardStats,
  SecurityLexiconSummary,
  SecurityTaskType,
} from '../types'

const TASK_TYPE_LABEL_KEYS: Record<SecurityTaskType, string> = {
  image: 'Image',
  video: 'Video',
  text: 'Text',
  audio: 'Audio',
  other: 'Other',
}

type SecurityPrefilterSectionProps = {
  enabled: boolean
  busy: boolean
  lexicon: SecurityLexiconSummary
  stats: SecurityGuardStats
  categories: SecurityCategoryView[]
  onToggleMaster: (enabled: boolean) => void
  onToggleCategory: (categoryId: string, enabled: boolean) => void
  onManageCategory: (category: SecurityCategoryView) => void
}

function categoryToneClass(tone: SecurityCategoryView['tone']) {
  switch (tone) {
    case 'danger':
      return 'bg-destructive/12 text-destructive border-destructive/25'
    case 'warning':
      return 'bg-warning/15 text-warning border-warning/30'
    case 'info':
      return 'bg-info/12 text-info border-info/25'
    case 'purple':
      return 'bg-chart-4/15 text-chart-4 border-chart-4/30'
    default:
      return 'bg-warning/12 text-warning border-warning/25'
  }
}

export function SecurityPrefilterSection(props: SecurityPrefilterSectionProps) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const isZh = (i18n.resolvedLanguage || i18n.language).startsWith('zh')

  return (
    <div className='space-y-4'>
      <Card className='gap-0 overflow-hidden py-0'>
        <div className='flex flex-wrap items-center justify-between gap-3 border-b px-4 py-3 sm:px-5'>
          <div className='flex min-w-0 flex-wrap items-center gap-2.5'>
            <StatusBadge
              showDot
              copyable={false}
              variant={props.enabled ? 'success' : 'neutral'}
              label={
                props.enabled
                  ? t('Prefilter running')
                  : t('Prefilter disabled')
              }
              className={cn(
                'rounded-full border px-2.5 py-1 text-xs',
                props.enabled
                  ? 'border-success/30 bg-success/10'
                  : 'border-border bg-muted/50'
              )}
            />
            <span className='text-muted-foreground text-xs'>
              {t(
                'Sub-millisecond matching (<0.1ms) · Zero quota and channel slot cost · Blocks with HTTP 451 by default'
              )}
            </span>
          </div>
          <label className='flex shrink-0 cursor-pointer items-center gap-2.5 text-sm font-medium'>
            <span>{t('Prefilter master switch')}</span>
            <Switch
              checked={props.enabled}
              disabled={props.busy}
              onCheckedChange={props.onToggleMaster}
            />
          </label>
        </div>

        <CardContent className='grid grid-cols-1 divide-y p-0 sm:grid-cols-3 sm:divide-x sm:divide-y-0'>
          <div className='space-y-1 px-4 py-4 sm:px-5'>
            <p className='text-muted-foreground text-xs'>
              {t('Active rules / Total lexicon')}
            </p>
            <div className='flex items-baseline gap-1.5 tabular-nums'>
              <span className='text-foreground text-2xl font-semibold tracking-tight'>
                {formatNumber(props.lexicon.active_words, locale)}
              </span>
              <span className='text-muted-foreground text-sm'>
                / {formatNumber(props.lexicon.total_words, locale)}
              </span>
            </div>
          </div>

          <div className='space-y-1 px-4 py-4 sm:px-5'>
            <p className='text-muted-foreground text-xs'>
              {t('Custom added terms')}
            </p>
            <div className='flex items-baseline gap-2 tabular-nums'>
              <span className='text-foreground text-2xl font-semibold tracking-tight'>
                {formatNumber(props.lexicon.custom_words, locale)}
              </span>
              {props.lexicon.disabled_words > 0 && (
                <span className='text-muted-foreground text-xs'>
                  {t('{{count}} muted', {
                    count: props.lexicon.disabled_words,
                  })}
                </span>
              )}
            </div>
          </div>

          <div className='space-y-1 px-4 py-4 sm:px-5'>
            <p className='text-muted-foreground text-xs'>
              {t('Cumulative prefilter blocks')}
            </p>
            <div className='text-warning text-2xl font-semibold tracking-tight tabular-nums'>
              {formatNumber(props.stats.prefilter_blocks, locale)}
            </div>
          </div>
        </CardContent>
      </Card>

      <div className='grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3'>
        {props.categories.map((category) => {
          const title = isZh ? category.name : category.name_en
          const desc = isZh ? category.description : category.description_en
          const isAITrigger = category.action === 'ai_trigger'
          return (
            <Card
              key={category.id}
              className={cn(
                'flex flex-col justify-between gap-4 py-4 transition-opacity',
                (!props.enabled || !category.enabled) && 'opacity-75'
              )}
            >
              <div className='space-y-2.5 px-4'>
                <div className='flex items-start justify-between gap-3'>
                  <div className='flex min-w-0 flex-wrap items-center gap-2'>
                    <span
                      className={cn(
                        'inline-flex items-center rounded-md border px-2 py-0.5 text-xs font-medium',
                        categoryToneClass(category.tone)
                      )}
                    >
                      {title}
                    </span>
                    <code className='text-muted-foreground truncate font-mono text-[11px]'>
                      {category.code}
                    </code>
                  </div>
                  <Switch
                    checked={category.enabled}
                    disabled={props.busy}
                    aria-label={t('Toggle {{name}}', { name: title })}
                    onCheckedChange={(checked) =>
                      props.onToggleCategory(category.id, checked)
                    }
                  />
                </div>

                <p className='text-muted-foreground text-xs leading-relaxed'>
                  {desc}
                </p>

                <div className='flex flex-wrap items-center gap-1.5'>
                  <Badge variant={isAITrigger ? 'warning' : 'outline'}>
                    {isAITrigger ? t('AI trigger') : t('Direct block')}
                  </Badge>
                  {category.task_types.map((taskType) => (
                    <Badge
                      key={taskType}
                      variant='secondary'
                      className='text-[11px]'
                    >
                      {t(TASK_TYPE_LABEL_KEYS[taskType] ?? taskType)}
                    </Badge>
                  ))}
                  {category.task_types.length === 0 && (
                    <Badge variant='secondary' className='text-[11px]'>
                      {t('All tasks')}
                    </Badge>
                  )}
                </div>
              </div>

              <div className='flex flex-wrap items-center justify-between gap-2 border-t px-4 pt-3'>
                <div className='flex items-center gap-2 text-xs tabular-nums'>
                  <span className='text-muted-foreground'>
                    {t('Active terms')}{' '}
                    <span className='text-foreground font-semibold'>
                      {formatNumber(category.active_count, locale)}
                    </span>{' '}
                    / {formatNumber(category.total_count, locale)}
                  </span>
                  <Button
                    type='button'
                    variant='ghost'
                    size='xs'
                    className='h-6 px-1.5 text-xs'
                    onClick={() => props.onManageCategory(category)}
                  >
                    <Settings2 aria-hidden='true' className='size-3.5' />
                    {t('Manage terms')}
                  </Button>
                </div>
                <div className='text-xs tabular-nums'>
                  <span className='text-muted-foreground mr-1'>
                    {t('Blocks')}
                  </span>
                  <span className='text-warning font-semibold'>
                    {formatNumber(category.block_count, locale)}
                  </span>
                </div>
              </div>
            </Card>
          )
        })}
      </div>
    </div>
  )
}
