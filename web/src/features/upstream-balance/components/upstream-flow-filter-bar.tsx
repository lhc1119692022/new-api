import { Building2, Check, Cpu, X } from 'lucide-react'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
} from '@/components/ui/command'
import {
  Popover,
  PopoverContent,
  PopoverDescription,
  PopoverHeader,
  PopoverTitle,
  PopoverTrigger,
} from '@/components/ui/popover'
import { Separator } from '@/components/ui/separator'
import { formatNumber, formatQuota } from '@/lib/format'
import { getLobeIcon } from '@/lib/lobe-icon'
import { cn } from '@/lib/utils'

import type {
  UpstreamFlowThemeMode,
  UpstreamFlowWeightMode,
} from '../lib/upstream-flow'
import {
  countActiveUpstreamFlowFilters,
  type UpstreamFlowFacetOption,
  type UpstreamFlowFilterFacets,
  type UpstreamFlowFilters,
} from '../lib/upstream-flow-filters'

interface UpstreamFlowFilterControlsProps {
  facets: UpstreamFlowFilterFacets
  filters: UpstreamFlowFilters
  mode: UpstreamFlowWeightMode
  locale: string | undefined
  themeMode: UpstreamFlowThemeMode
  onChange: (next: UpstreamFlowFilters) => void
  onClearAll?: () => void
}

type TriggerFacetKey = 'vendors' | 'models'
type ActiveChipKey = 'vendors' | 'models' | 'channelIds' | 'groups'

function isUsageMode(mode: UpstreamFlowWeightMode): boolean {
  return mode === 'requests' || mode === 'tokens' || mode === 'quota'
}

function getMetricLabel(
  mode: UpstreamFlowWeightMode,
  t: (key: string) => string
): string {
  if (mode === 'quota') return t('Quota')
  if (mode === 'tokens') return t('Tokens')
  return t('Requests')
}

function formatFacetMetric(
  option: UpstreamFlowFacetOption,
  mode: UpstreamFlowWeightMode,
  locale: string | undefined
): string {
  if (!isUsageMode(mode)) {
    return `${option.enabledChannelCount}/${option.channelCount}`
  }
  if (mode === 'quota') {
    return formatQuota(option.usageValue)
  }
  return formatNumber(option.usageValue, locale)
}

function getMetricClassName(
  option: UpstreamFlowFacetOption,
  mode: UpstreamFlowWeightMode
): string {
  if (isUsageMode(mode)) {
    return 'text-muted-foreground'
  }
  if (option.channelCount > 0 && option.enabledChannelCount === 0) {
    return 'text-red-600 dark:text-red-400'
  }
  if (option.enabledChannelCount < option.channelCount) {
    return 'text-amber-700 dark:text-amber-400'
  }
  return 'text-muted-foreground'
}

function toggleSelection(values: readonly string[], target: string): string[] {
  if (values.includes(target)) {
    return values.filter((item) => item !== target)
  }
  return [...values, target]
}

interface FacetPopoverProps {
  facetKey: TriggerFacetKey
  label: string
  ariaLabel: string
  searchPlaceholder: string
  emptyText: string
  description: string
  icon: ReactNode
  popoverWidthClass: string
  monospaceLabel?: boolean
  showModelCount?: boolean
  options: UpstreamFlowFacetOption[]
  selected: string[]
  mode: UpstreamFlowWeightMode
  locale: string | undefined
  onToggle: (value: string) => void
  onClear: () => void
}

function FacetPopover(props: FacetPopoverProps) {
  const { t } = useTranslation()
  const selectedSet = new Set(props.selected)
  const selectedCount = props.selected.length

  return (
    <Popover>
      <PopoverTrigger
        render={
          <Button
            type='button'
            variant='outline'
            size='sm'
            aria-label={props.ariaLabel}
            className={cn(
              'magi-filter-pill h-8 gap-1.5 px-2.5 text-xs',
              selectedCount > 0 &&
                'border-primary/40 bg-primary/5 text-foreground'
            )}
          />
        }
      >
        <span className='flex shrink-0 items-center' aria-hidden='true'>
          {props.icon}
        </span>
        <span>{props.label}</span>
        {selectedCount > 0 ? (
          <>
            <Separator orientation='vertical' className='mx-0.5 h-3.5' />
            <Badge
              variant='secondary'
              className='rounded-[5px] px-1.5 font-normal tabular-nums'
            >
              {selectedCount}
            </Badge>
          </>
        ) : null}
      </PopoverTrigger>
      <PopoverContent
        align='start'
        className={cn(props.popoverWidthClass, 'p-0')}
      >
        <PopoverHeader className='px-3 pt-2.5 pb-1'>
          <PopoverTitle className='text-xs font-medium'>
            {props.label}
          </PopoverTitle>
          <PopoverDescription className='text-[11px]'>
            {props.description}
          </PopoverDescription>
        </PopoverHeader>
        <Command>
          <CommandInput placeholder={props.searchPlaceholder} />
          <CommandList>
            <CommandEmpty>{props.emptyText}</CommandEmpty>
            <CommandGroup>
              {props.options.map((option) => {
                const isSelected = selectedSet.has(option.value)
                const iconNode = option.iconKey
                  ? getLobeIcon(option.iconKey, 14)
                  : null
                const metricText = formatFacetMetric(
                  option,
                  props.mode,
                  props.locale
                )
                const searchValue = [
                  option.label,
                  option.secondary ?? '',
                  option.value,
                ]
                  .join(' ')
                  .trim()

                return (
                  <CommandItem
                    key={option.value}
                    value={searchValue}
                    data-checked={isSelected}
                    onSelect={() => props.onToggle(option.value)}
                    className='[&>svg:last-child]:hidden'
                  >
                    <span
                      className={cn(
                        'border-primary flex size-4 shrink-0 items-center justify-center rounded-[4px] border',
                        isSelected
                          ? 'bg-primary text-primary-foreground'
                          : 'opacity-50 [&_svg]:invisible'
                      )}
                      aria-hidden='true'
                    >
                      <Check className='size-3' />
                    </span>
                    {iconNode ? (
                      <span
                        className='flex size-4 shrink-0 items-center justify-center'
                        aria-hidden='true'
                      >
                        {iconNode}
                      </span>
                    ) : null}
                    <span
                      className={cn(
                        'min-w-0 flex-1 truncate',
                        props.monospaceLabel && 'font-mono text-xs'
                      )}
                      title={option.label}
                    >
                      {option.label}
                    </span>
                    <span className='ms-auto flex shrink-0 items-center gap-1 text-[11px] tabular-nums'>
                      {props.showModelCount &&
                      option.modelCount !== undefined ? (
                        <>
                          <span className='text-muted-foreground'>
                            {t('{{count}} model(s)', {
                              count: option.modelCount,
                            })}
                          </span>
                          <span
                            className='text-muted-foreground/50'
                            aria-hidden='true'
                          >
                            ·
                          </span>
                        </>
                      ) : null}
                      <span
                        className={cn(
                          'font-mono',
                          getMetricClassName(option, props.mode)
                        )}
                      >
                        {metricText}
                      </span>
                    </span>
                  </CommandItem>
                )
              })}
            </CommandGroup>
            {selectedCount > 0 ? (
              <>
                <CommandSeparator />
                <CommandGroup>
                  <CommandItem
                    value={`__clear_${props.facetKey}__`}
                    onSelect={props.onClear}
                    className='justify-center text-center [&>svg:last-child]:hidden'
                  >
                    {t('Clear selection')}
                  </CommandItem>
                </CommandGroup>
              </>
            ) : null}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  )
}

export function UpstreamFlowFilterTriggers(
  props: UpstreamFlowFilterControlsProps
) {
  const { t } = useTranslation()
  const usageMode = isUsageMode(props.mode)
  const metricLabel = getMetricLabel(props.mode, t)
  const baseDescription = usageMode
    ? `${t('Value metric')}: ${metricLabel}`
    : t('Active / total channels')
  const modelDescription =
    props.filters.vendors.length > 0
      ? `${t('Scoped by selected manufacturers')} · ${baseDescription}`
      : baseDescription

  const handleToggle = (key: TriggerFacetKey, value: string) => {
    props.onChange({
      ...props.filters,
      [key]: toggleSelection(props.filters[key], value),
    })
  }

  const handleClearFacet = (key: TriggerFacetKey) => {
    props.onChange({
      ...props.filters,
      [key]: [],
    })
  }

  return (
    <div
      data-slot='upstream-flow-filters'
      className='flex flex-wrap items-center gap-1.5'
    >
      <FacetPopover
        facetKey='vendors'
        label={t('Manufacturer')}
        ariaLabel={t('Filter by manufacturer')}
        searchPlaceholder={t('Search manufacturers...')}
        emptyText={t('No matching manufacturers')}
        description={baseDescription}
        icon={<Building2 className='size-3.5' />}
        popoverWidthClass='w-[min(22rem,calc(100vw-2rem))]'
        showModelCount
        options={props.facets.vendors}
        selected={props.filters.vendors}
        mode={props.mode}
        locale={props.locale}
        onToggle={(value) => handleToggle('vendors', value)}
        onClear={() => handleClearFacet('vendors')}
      />

      <FacetPopover
        facetKey='models'
        label={t('Model')}
        ariaLabel={t('Filter by model')}
        searchPlaceholder={t('Search models')}
        emptyText={t('No matching models')}
        description={modelDescription}
        icon={<Cpu className='size-3.5' />}
        popoverWidthClass='w-[min(24rem,calc(100vw-2rem))]'
        monospaceLabel
        options={props.facets.models}
        selected={props.filters.models}
        mode={props.mode}
        locale={props.locale}
        onToggle={(value) => handleToggle('models', value)}
        onClear={() => handleClearFacet('models')}
      />
    </div>
  )
}

export interface UpstreamFlowSelectionChip {
  prefix: string
  label: string
  monospace?: boolean
  onRemove: () => void
}

interface UpstreamFlowActiveFiltersBarProps {
  facets: UpstreamFlowFilterFacets
  filters: UpstreamFlowFilters
  channelLabelMap: ReadonlyMap<number, string>
  peerChannelCount?: number
  selectionChip?: UpstreamFlowSelectionChip | null
  onChange: (next: UpstreamFlowFilters) => void
  onRemoveChannel?: (channelId: number) => void
  onRemoveGroup?: (groupName: string) => void
  onClearAll: () => void
}

export function UpstreamFlowActiveFiltersBar(
  props: UpstreamFlowActiveFiltersBarProps
) {
  const { t } = useTranslation()
  const totalActiveCount = countActiveUpstreamFlowFilters(props.filters)
  if (totalActiveCount === 0 && !props.selectionChip) return null

  const lookupLabel = (
    options: readonly UpstreamFlowFacetOption[],
    value: string
  ): string => {
    const matched = options.find((option) => option.value === value)
    return matched?.label ?? value
  }

  const activeChips: Array<{
    key: ActiveChipKey
    prefix: string
    value: string
    label: string
    monospace?: boolean
    isSelection?: boolean
    onRemove: () => void
  }> = [
    ...props.filters.vendors.map((value) => ({
      key: 'vendors' as const,
      prefix: t('Manufacturer'),
      value,
      label: lookupLabel(props.facets.vendors, value),
      onRemove: () =>
        props.onChange({
          ...props.filters,
          vendors: toggleSelection(props.filters.vendors, value),
        }),
    })),
    ...props.filters.models.map((value) => ({
      key: 'models' as const,
      prefix: t('Model'),
      value,
      label: lookupLabel(props.facets.models, value),
      monospace: true,
      onRemove: () =>
        props.onChange({
          ...props.filters,
          models: toggleSelection(props.filters.models, value),
        }),
    })),
    ...props.filters.channelIds.map((channelId) => ({
      key: 'channelIds' as const,
      prefix: t('Channel'),
      value: String(channelId),
      label: props.channelLabelMap.get(channelId) ?? `#${channelId}`,
      onRemove: () => {
        if (props.onRemoveChannel) {
          props.onRemoveChannel(channelId)
          return
        }
        props.onChange({
          ...props.filters,
          channelIds: props.filters.channelIds.filter((id) => id !== channelId),
        })
      },
    })),
    ...props.filters.groups.map((value) => ({
      key: 'groups' as const,
      prefix: t('Group'),
      value,
      label: value,
      onRemove: () => {
        if (props.onRemoveGroup) {
          props.onRemoveGroup(value)
          return
        }
        props.onChange({
          ...props.filters,
          groups: toggleSelection(props.filters.groups, value),
        })
      },
    })),
  ]

  const selectionChip = props.selectionChip

  return (
    <div
      data-slot='upstream-flow-active-filters'
      className='flex flex-wrap items-center gap-1.5 px-4 py-1.5'
    >
      {activeChips.map((chip) => (
        <Badge
          key={`${chip.key}:${chip.value}`}
          variant='secondary'
          className='max-w-[16rem] gap-1 rounded-[5px] pr-1 text-[11px] font-normal'
        >
          <span className='text-muted-foreground shrink-0'>{chip.prefix}:</span>
          <span
            className={cn(
              'truncate',
              chip.monospace && 'font-mono text-[10.5px]'
            )}
            title={chip.label}
          >
            {chip.label}
          </span>
          <button
            type='button'
            aria-label={t('Remove filter {{label}}', {
              label: `${chip.prefix}: ${chip.label}`,
            })}
            onClick={chip.onRemove}
            className='hover:bg-muted-foreground/20 text-muted-foreground hover:text-foreground inline-flex size-4 shrink-0 items-center justify-center rounded-[4px]'
          >
            <X className='size-3' aria-hidden='true' />
          </button>
        </Badge>
      ))}
      {selectionChip ? (
        <Badge
          variant='outline'
          className='border-primary/25 bg-primary/8 max-w-[16rem] gap-1 rounded-[5px] pr-1 text-[11px] font-normal'
        >
          <span className='text-muted-foreground shrink-0'>
            {selectionChip.prefix}:
          </span>
          <span
            className={cn(
              'truncate',
              selectionChip.monospace && 'font-mono text-[10.5px]'
            )}
            title={selectionChip.label}
          >
            {selectionChip.label}
          </span>
          <button
            type='button'
            aria-label={t('Remove filter {{label}}', {
              label: `${selectionChip.prefix}: ${selectionChip.label}`,
            })}
            onClick={selectionChip.onRemove}
            className='hover:bg-muted-foreground/20 text-muted-foreground hover:text-foreground inline-flex size-4 shrink-0 items-center justify-center rounded-[4px]'
          >
            <X className='size-3' aria-hidden='true' />
          </button>
        </Badge>
      ) : null}
      {props.filters.channelIds.length > 0 &&
      (props.peerChannelCount ?? 0) > 0 ? (
        <span className='text-muted-foreground rounded-[5px] border border-dashed px-2 py-0.5 text-[11px] tabular-nums'>
          {t('+{{count}} peer channel(s) in shared groups', {
            count: props.peerChannelCount,
          })}
        </span>
      ) : null}
      <Button
        type='button'
        variant='ghost'
        size='xs'
        onClick={props.onClearAll}
        className='h-6 px-2 text-xs'
      >
        {t('Clear filters')}
      </Button>
    </div>
  )
}
