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
import { Film, ImageIcon, MessageSquareText, Volume2 } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Spinner } from '@/components/ui/spinner'
import { Switch } from '@/components/ui/switch'

import type {
  SecurityAIMode,
  SecurityPolicyTaskType,
  SecurityTaskPolicy,
} from '../types'

const TASK_META: Record<
  SecurityPolicyTaskType,
  { icon: typeof ImageIcon; titleKey: string; hintKey: string }
> = {
  image: {
    icon: ImageIcon,
    titleKey: 'Image generation',
    hintKey: 'Strict: likeness, politics, IP & anti-bypass',
  },
  video: {
    icon: Film,
    titleKey: 'Video generation',
    hintKey: 'Strict: likeness, politics, IP & anti-bypass',
  },
  text: {
    icon: MessageSquareText,
    titleKey: 'Text & reasoning',
    hintKey: 'Relaxed: trigger-only review avoids false positives',
  },
  audio: {
    icon: Volume2,
    titleKey: 'Audio & music',
    hintKey: 'Balanced: illegal direct block + trigger review',
  },
}

type SecurityTaskPolicySectionProps = {
  policies: SecurityTaskPolicy[]
  saving: boolean
  onSave: (policies: SecurityTaskPolicy[]) => void
}

export function SecurityTaskPolicySection(
  props: SecurityTaskPolicySectionProps
) {
  const { t } = useTranslation()
  const [draft, setDraft] = useState<SecurityTaskPolicy[]>(props.policies)
  const [lastSynced, setLastSynced] = useState(props.policies)
  if (props.policies !== lastSynced) {
    setLastSynced(props.policies)
    setDraft(props.policies)
  }

  const updatePolicy = (
    taskType: SecurityPolicyTaskType,
    patch: Partial<SecurityTaskPolicy>
  ) => {
    setDraft((current) =>
      current.map((item) =>
        item.task_type === taskType ? { ...item, ...patch } : item
      )
    )
  }

  return (
    <Card className='gap-0 overflow-hidden py-0'>
      <CardHeader className='flex flex-col gap-2 border-b px-4 py-3 sm:flex-row sm:items-center sm:justify-between sm:px-5'>
        <div>
          <CardTitle className='text-sm font-semibold'>
            {t('Strictness by task type')}
          </CardTitle>
          <CardDescription className='text-xs'>
            {t(
              'Apply strict anti-bypass checks to image and video generation while keeping political, celebrity and IP discussions relaxed in text chat.'
            )}
          </CardDescription>
        </div>
        <Button
          type='button'
          size='sm'
          variant='outline'
          disabled={props.saving}
          onClick={() => props.onSave(draft)}
        >
          {props.saving && <Spinner aria-hidden='true' />}
          {t('Save task policies')}
        </Button>
      </CardHeader>

      <CardContent className='grid grid-cols-1 gap-3 p-4 sm:grid-cols-2 xl:grid-cols-4 sm:p-5'>
        {draft.map((policy) => {
          const meta = TASK_META[policy.task_type]
          const Icon = meta.icon
          const idPrefix = `sg-policy-${policy.task_type}`
          return (
            <div
              key={policy.task_type}
              className='bg-muted/25 space-y-3 rounded-lg border p-3.5'
            >
              <div className='flex items-start justify-between gap-2'>
                <div className='min-w-0'>
                  <div className='flex items-center gap-1.5 text-sm font-medium'>
                    <Icon
                      aria-hidden='true'
                      className='text-muted-foreground size-4 shrink-0'
                    />
                    <span className='truncate'>{t(meta.titleKey)}</span>
                  </div>
                  <p className='text-muted-foreground mt-0.5 text-[11px]'>
                    {t(meta.hintKey)}
                  </p>
                </div>
                <Switch
                  checked={policy.prefilter_enabled}
                  disabled={props.saving}
                  aria-label={t('Enable prefilter for {{task}}', {
                    task: t(meta.titleKey),
                  })}
                  onCheckedChange={(checked) =>
                    updatePolicy(policy.task_type, {
                      prefilter_enabled: checked,
                    })
                  }
                />
              </div>

              <div className='space-y-1'>
                <Label htmlFor={`${idPrefix}-mode`} className='text-xs'>
                  {t('AI review mode')}
                </Label>
                <Select
                  value={policy.ai_mode}
                  disabled={props.saving}
                  items={[
                    { value: 'all', label: t('Full anti-bypass') },
                    { value: 'trigger_only', label: t('Trigger words only') },
                    { value: 'off', label: t('Off') },
                  ]}
                  onValueChange={(value) => {
                    if (
                      value === 'all' ||
                      value === 'trigger_only' ||
                      value === 'off'
                    ) {
                      updatePolicy(policy.task_type, {
                        ai_mode: value as SecurityAIMode,
                      })
                    }
                  }}
                >
                  <SelectTrigger id={`${idPrefix}-mode`} className='h-8 w-full text-xs'>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value='all'>
                      {t('Full anti-bypass')}
                    </SelectItem>
                    <SelectItem value='trigger_only'>
                      {t('Trigger words only')}
                    </SelectItem>
                    <SelectItem value='off'>{t('Off')}</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <div className='grid grid-cols-2 gap-2'>
                <div className='space-y-1'>
                  <Label htmlFor={`${idPrefix}-threshold`} className='text-xs'>
                    {t('Threshold')}
                  </Label>
                  <Input
                    id={`${idPrefix}-threshold`}
                    type='number'
                    min={1}
                    max={100}
                    disabled={props.saving}
                    value={policy.risk_threshold}
                    className='h-8 text-xs tabular-nums'
                    onChange={(event) => {
                      const val = Number.parseInt(event.target.value, 10)
                      updatePolicy(policy.task_type, {
                        risk_threshold: Number.isFinite(val) ? val : 0,
                      })
                    }}
                  />
                </div>
                <div className='space-y-1'>
                  <Label htmlFor={`${idPrefix}-status`} className='text-xs'>
                    {t('HTTP status')}
                  </Label>
                  <Select
                    value={String(policy.reject_status)}
                    disabled={props.saving}
                    items={[
                      { value: '451', label: '451' },
                      { value: '400', label: '400' },
                    ]}
                    onValueChange={(value) => {
                      updatePolicy(policy.task_type, {
                        reject_status: value === '400' ? 400 : 451,
                      })
                    }}
                  >
                    <SelectTrigger id={`${idPrefix}-status`} className='h-8 w-full text-xs'>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value='451'>451</SelectItem>
                      <SelectItem value='400'>400</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>

              <label className='flex cursor-pointer items-center justify-between gap-2 pt-0.5 text-xs'>
                <span className='text-muted-foreground'>
                  {t('Skip system & tools')}
                </span>
                <Switch
                  checked={policy.skip_system_and_tools}
                  disabled={props.saving}
                  onCheckedChange={(checked) =>
                    updatePolicy(policy.task_type, {
                      skip_system_and_tools: checked,
                    })
                  }
                />
              </label>
            </div>
          )
        })}
      </CardContent>
    </Card>
  )
}
