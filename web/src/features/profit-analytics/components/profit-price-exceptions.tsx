import { Plus, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'

import { priceLabels } from '../lib/cost-calc'
import type {
  ProfitChannelBreakdown,
  ProfitRoute,
  ProfitRouteCost,
} from '../types'

export type DraftException = ProfitRouteCost & { draftId: string }

interface Props {
  channels: ProfitChannelBreakdown[]
  visible: Set<number>
  focusChannelId?: number | null
  groupRatios?: Record<string, number>
  rules: DraftException[]
  onChange: (rules: DraftException[]) => void
}

export function ProfitPriceExceptions({
  channels,
  visible,
  focusChannelId,
  groupRatios,
  rules,
  onChange,
}: Props) {
  const { t } = useTranslation()
  const [query, setQuery] = useState('')
  const [visibleCount, setVisibleCount] = useState(40)
  const search = query.trim().toLowerCase()
  const missing = channels.flatMap((ch) =>
    visible.has(ch.channel_id)
      ? (ch.pending_routes ?? [])
          .filter((route) =>
            `${ch.channel_name} ${route.model_name} ${route.use_group}`
              .toLowerCase()
              .includes(search)
          )
          .map((route) => ({
            ...route,
            channel_id: ch.channel_id,
            name: ch.channel_name,
          }))
      : []
  )

  const add = ({ channel_id, model_name, use_group }: ProfitRoute) => {
    onChange([
      {
        draftId: `new-${Date.now()}`,
        channel_id,
        model_name,
        use_group,
        pricing_mode: 'ratio',
        platform_value: groupRatios?.[use_group],
        monthly_fixed_cost: 0,
        note: '',
      },
      ...rules,
    ])
  }

  return (
    <section className='space-y-2 rounded-lg border p-3'>
      <div className='flex flex-wrap items-center justify-between gap-2'>
        <h4 className='text-sm font-medium'>
          {t('Model and group exceptions')}
        </h4>
        <Button
          type='button'
          size='sm'
          variant='outline'
          onClick={() =>
            add({
              channel_id: focusChannelId ?? 0,
              model_name: '',
              use_group: '',
            })
          }
        >
          <Plus />
          {t('Add exception')}
        </Button>
      </div>
      <p className='text-muted-foreground text-xs'>
        {t(
          'Exceptions take priority over channel defaults. Leave the group blank to cover every selling method for this model.'
        )}
      </p>
      {missing.length > 0 || query ? (
        <div className='space-y-2'>
          <Label
            htmlFor='profit-pending-search'
            className='text-amber-700 dark:text-amber-400'
          >
            {t('Missing purchase prices ({{count}})', {
              count: missing.length,
            })}
          </Label>
          <Input
            id='profit-pending-search'
            type='search'
            value={query}
            onChange={(event) => {
              setQuery(event.target.value)
              setVisibleCount(40)
            }}
            placeholder={t('Search channel, model or group')}
          />
          <div className='flex max-h-32 flex-wrap gap-1 overflow-auto'>
            {missing.slice(0, visibleCount).map((route) => (
              <Button
                type='button'
                key={JSON.stringify([
                  route.channel_id,
                  route.model_name,
                  route.use_group,
                ])}
                variant='outline'
                size='sm'
                className='h-auto max-w-full text-left wrap-anywhere whitespace-normal'
                disabled={rules.some(
                  (rule) =>
                    rule.channel_id === route.channel_id &&
                    rule.model_name === route.model_name &&
                    rule.use_group === route.use_group
                )}
                onClick={() => add(route)}
              >
                {route.name} · {route.model_name} · {route.use_group}
              </Button>
            ))}
            {missing.length > visibleCount && (
              <Button
                type='button'
                variant='ghost'
                size='sm'
                onClick={() => setVisibleCount((count) => count + 40)}
              >
                {t('Show more')}
              </Button>
            )}
          </div>
        </div>
      ) : null}
      {rules.map((rule, index) => {
        const update = (patch: Partial<ProfitRouteCost>) =>
          onChange(
            rules.map((row, i) => (i === index ? { ...row, ...patch } : row))
          )
        const { upstreamLabel, platformLabel } = priceLabels(
          rule.pricing_mode,
          t
        )
        const exchange = rule.pricing_mode === 'exchange_rate'
        const ratio =
          rule.pricing_mode === 'ratio' || rule.pricing_mode === 'unit_price'
        return (
          <div
            key={rule.draftId}
            className='grid gap-2 border-t pt-3 sm:grid-cols-3'
          >
            <Label className='grid min-w-0 gap-1 text-xs'>
              {t('Channel')}
              <NativeSelect
                value={rule.channel_id}
                onChange={(e) => update({ channel_id: Number(e.target.value) })}
              >
                <NativeSelectOption value={0}>
                  {t('All channels')}
                </NativeSelectOption>
                {rule.channel_id > 0 &&
                  !channels.some((ch) => ch.channel_id === rule.channel_id) && (
                    <NativeSelectOption value={rule.channel_id}>
                      #{rule.channel_id}
                    </NativeSelectOption>
                  )}
                {channels.map(
                  (ch) =>
                    ch.channel_id > 0 && (
                      <NativeSelectOption
                        key={ch.channel_id}
                        value={ch.channel_id}
                      >
                        {ch.channel_name} #{ch.channel_id}
                      </NativeSelectOption>
                    )
                )}
              </NativeSelect>
            </Label>
            <Label className='grid gap-1 text-xs'>
              {t('Model')}
              <Input
                value={rule.model_name}
                placeholder={t('All models')}
                onChange={(e) => update({ model_name: e.target.value })}
              />
            </Label>
            <Label className='grid gap-1 text-xs'>
              {t('Group')}
              <Input
                value={rule.use_group}
                placeholder={t('All groups')}
                onChange={(e) => update({ use_group: e.target.value })}
              />
            </Label>
            <Label className='grid gap-1 text-xs'>
              {t('Exception pricing')}
              <NativeSelect
                aria-label={t('Exception pricing')}
                value={rule.pricing_mode || 'percent'}
                onChange={(e) => {
                  const mode = e.target.value as ProfitRouteCost['pricing_mode']
                  update({
                    pricing_mode: mode,
                    upstream_value: undefined,
                    cost_ratio: undefined,
                    platform_value:
                      mode === 'ratio'
                        ? groupRatios?.[rule.use_group]
                        : undefined,
                  })
                }}
              >
                <NativeSelectOption value='ratio'>
                  {t('By ratio')}
                </NativeSelectOption>
                <NativeSelectOption value='exchange_rate'>
                  {t('Exchange rate')}
                </NativeSelectOption>
                <NativeSelectOption value='per_request'>
                  {t('Per request')}
                </NativeSelectOption>
                <NativeSelectOption value='per_output'>
                  {t('Per output')}
                </NativeSelectOption>
                <NativeSelectOption value='free'>
                  {t('No upstream cost')}
                </NativeSelectOption>
                <NativeSelectOption value='percent'>
                  {t('Cost %')}
                </NativeSelectOption>
                {rule.pricing_mode === 'unit_price' && (
                  <NativeSelectOption value='unit_price'>
                    {t('Unit price ratio')}
                  </NativeSelectOption>
                )}
              </NativeSelect>
            </Label>
            {rule.pricing_mode === 'percent' || !rule.pricing_mode ? (
              <Label className='grid gap-1 text-xs'>
                {t('Cost %')}
                <Input
                  type='number'
                  min={0}
                  max={1000}
                  value={
                    rule.cost_ratio == null
                      ? ''
                      : Number((100 * rule.cost_ratio).toFixed(6))
                  }
                  onChange={(e) =>
                    update({
                      cost_ratio:
                        e.target.value === ''
                          ? undefined
                          : e.target.valueAsNumber / 100,
                    })
                  }
                />
              </Label>
            ) : (
              rule.pricing_mode !== 'free' && (
                <Label className='grid gap-1 text-xs'>
                  {upstreamLabel}
                  <Input
                    type='number'
                    min={0}
                    step='any'
                    value={rule.upstream_value ?? ''}
                    onChange={(e) =>
                      update({
                        upstream_value:
                          e.target.value === ''
                            ? undefined
                            : e.target.valueAsNumber,
                      })
                    }
                  />
                </Label>
              )
            )}
            {(exchange || ratio) && (
              <Label className='grid gap-1 text-xs'>
                {platformLabel}
                <Input
                  type='number'
                  min={0}
                  step='any'
                  value={rule.platform_value ?? ''}
                  onChange={(e) =>
                    update({
                      platform_value:
                        e.target.value === ''
                          ? undefined
                          : e.target.valueAsNumber,
                    })
                  }
                />
              </Label>
            )}
            <div className='flex items-center justify-end gap-2 sm:col-span-3'>
              {(exchange || ratio) &&
                rule.upstream_value != null &&
                (rule.platform_value ?? 0) > 0 && (
                  <span className='text-xs tabular-nums'>
                    {t('Gross margin')}{' '}
                    {(
                      (1 - rule.upstream_value / Number(rule.platform_value)) *
                      100
                    ).toFixed(2)}
                    %
                  </span>
                )}
              <Button
                type='button'
                size='sm'
                variant='ghost'
                onClick={() => onChange(rules.filter((_, i) => i !== index))}
              >
                <Trash2 />
                {t('Remove exception')}
              </Button>
            </div>
          </div>
        )
      })}
    </section>
  )
}
