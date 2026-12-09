import { ChevronDown, Clock, Copy, Plus, Sparkles, Trash2 } from 'lucide-react'
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { DataTableRowActionMenu } from '@/components/data-table'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
  InputGroupText,
} from '@/components/ui/input-group'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import {
  formatPricingAmount,
  type PricingCurrency,
} from '@/features/model-pricing/currency'
import { PricingAmountInput } from '@/features/model-pricing/pricing-amount-input'
import {
  MATCH_CONTAINS,
  MATCH_EQ,
  MATCH_EXISTS,
  MATCH_GT,
  MATCH_GTE,
  MATCH_LT,
  MATCH_LTE,
  MATCH_NE,
  MATCH_RANGE,
  SOURCE_HEADER,
  SOURCE_PARAM,
  SOURCE_TIME,
  createEmptyCondition,
  createEmptyTimeCondition,
  getRequestRuleMatchOptions,
  splitConditionValues,
  type ParamHeaderCondition,
  type RequestRuleMatchMode,
  type TimeCondition,
  type TimeFunc,
} from '@/features/pricing/lib/billing-expr'
import { describeRequestRuleGroup } from '@/features/pricing/lib/request-rule-display'

import {
  BillingTimeProbeFields,
  BillingTimeRangeFields,
} from './billing-time-fields'
import { DraftNumberInput } from './draft-number-input'
import { formatPricingNumber } from './pricing-format'
import {
  QUICK_CONDITION_PRESETS,
  computeMatchedPriceUsd,
  computeMultiplierFromPriceUsd,
  createEditableParamCondition,
  createEditableRuleGroup,
  createEditableTimeCondition,
  duplicateEditableRuleGroup,
  isEmptyParamHeaderCondition,
  toEditableCondition,
  type BaseUnitPriceContext,
  type EditableRequestCondition,
  type EditableRequestRuleGroup,
} from './request-rule-helpers'

const MATCH_MODE_LABELS: Record<string, string> = {
  [MATCH_EQ]: 'Equals',
  [MATCH_NE]: 'Not Equals',
  [MATCH_CONTAINS]: 'Contains',
  [MATCH_EXISTS]: 'Exists',
  [MATCH_GT]: 'Greater than',
  [MATCH_GTE]: 'Greater than or equal',
  [MATCH_LT]: 'Less than',
  [MATCH_LTE]: 'Less than or equal',
  [MATCH_RANGE]: 'Time range',
}

function RequestConditionRow(props: {
  condition: EditableRequestCondition
  canRemove: boolean
  onChange: (next: EditableRequestCondition) => void
  onRemove: () => void
}) {
  const { t } = useTranslation()
  const condition = props.condition
  const matchOptions = getRequestRuleMatchOptions(condition.source)
  const sourceItems = [
    { value: SOURCE_PARAM, label: t('Body param') },
    { value: SOURCE_HEADER, label: t('Header') },
    { value: SOURCE_TIME, label: t('Time') },
  ]
  const operatorItems = matchOptions.map((option) => ({
    value: option.value,
    label: t(MATCH_MODE_LABELS[option.value] ?? option.labelKey),
  }))

  const handleSourceChange = (nextSource: string | null) => {
    if (!nextSource || nextSource === condition.source) return
    if (nextSource === SOURCE_TIME) {
      props.onChange({
        ...createEmptyTimeCondition(),
        id: condition.id,
      })
      return
    }
    if (nextSource === SOURCE_PARAM || nextSource === SOURCE_HEADER) {
      props.onChange({
        ...createEmptyCondition(),
        source: nextSource,
        id: condition.id,
      })
    }
  }

  const handleModeChange = (nextMode: string | null) => {
    if (!nextMode) return
    if (condition.source === SOURCE_TIME) {
      props.onChange({ ...condition, mode: nextMode })
      return
    }
    const keepMulti = nextMode === MATCH_EQ || nextMode === MATCH_NE
    const nextValue = nextMode === MATCH_EXISTS ? '' : condition.value
    const nextValues = keepMulti ? condition.values : undefined
    props.onChange({
      ...condition,
      mode: nextMode,
      value: nextValue,
      values: nextValues,
    })
  }

  const renderTimeFields = (timeCond: TimeCondition & { id: string }) => (
    <>
      <BillingTimeProbeFields
        probe={timeCond.timeFunc}
        timezone={timeCond.timezone}
        onChange={(timeFunc, timezone) =>
          props.onChange({
            ...timeCond,
            timeFunc: timeFunc as TimeFunc,
            timezone,
          })
        }
      />
      <Select
        items={operatorItems}
        value={timeCond.mode}
        onValueChange={handleModeChange}
      >
        <SelectTrigger
          aria-label={t('Match operator')}
          className='w-32'
          size='sm'
        >
          <SelectValue />
        </SelectTrigger>
        <SelectContent alignItemWithTrigger={false}>
          <SelectGroup>
            {operatorItems.map((option) => (
              <SelectItem key={option.value} value={option.value}>
                {option.label}
              </SelectItem>
            ))}
          </SelectGroup>
        </SelectContent>
      </Select>
      {timeCond.mode === MATCH_RANGE ? (
        <BillingTimeRangeFields
          normalizeNumberDrafts
          start={timeCond.rangeStart}
          end={timeCond.rangeEnd}
          onChange={(rangeStart, rangeEnd) =>
            props.onChange({ ...timeCond, rangeStart, rangeEnd })
          }
        />
      ) : (
        <DraftNumberInput
          aria-label={t('Value')}
          value={timeCond.value}
          onValueChange={(value) =>
            props.onChange({ ...timeCond, value: String(value) })
          }
          placeholder={t('Value')}
          className='h-8 w-24'
        />
      )}
    </>
  )

  const renderParamHeaderFields = (
    phCond: ParamHeaderCondition & { id: string }
  ) => {
    const isMultiValueMode =
      phCond.mode === MATCH_EQ || phCond.mode === MATCH_NE
    const displayValue = phCond.value || (phCond.values?.join(', ') ?? '')
    const valuePlaceholder = isMultiValueMode
      ? t('Separate multiple values with commas, e.g. 8K, 8k')
      : t('Value')
    return (
      <>
        <Input
          aria-label={t('Field name')}
          value={phCond.path}
          onChange={(event) =>
            props.onChange({ ...phCond, path: event.target.value })
          }
          placeholder={
            phCond.source === SOURCE_HEADER
              ? 'X-Header-Name'
              : 'generationConfig.imageConfig.imageSize'
          }
          className='h-8 min-w-44 flex-1'
        />
        <Select
          items={operatorItems}
          value={phCond.mode}
          onValueChange={handleModeChange}
        >
          <SelectTrigger
            aria-label={t('Match operator')}
            className='w-32'
            size='sm'
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent alignItemWithTrigger={false}>
            <SelectGroup>
              {operatorItems.map((option) => (
                <SelectItem key={option.value} value={option.value}>
                  {option.label}
                </SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>
        {phCond.mode !== MATCH_EXISTS && (
          <Input
            aria-label={t('Match value')}
            value={displayValue}
            onChange={(event) => {
              const nextText = event.target.value
              if (isMultiValueMode) {
                const split = splitConditionValues(nextText)
                props.onChange({
                  ...phCond,
                  value: nextText,
                  values: split.length > 1 ? split : undefined,
                })
              } else {
                props.onChange({
                  ...phCond,
                  value: nextText,
                  values: undefined,
                })
              }
            }}
            placeholder={valuePlaceholder}
            className={isMultiValueMode ? 'h-8 min-w-40 flex-1' : 'h-8 w-36'}
          />
        )}
      </>
    )
  }

  return (
    <div className='bg-muted/30 flex flex-wrap items-center gap-2 rounded-lg border p-2'>
      <Select
        items={sourceItems}
        value={condition.source}
        onValueChange={handleSourceChange}
      >
        <SelectTrigger
          aria-label={t('Condition source')}
          className='w-28'
          size='sm'
        >
          <SelectValue />
        </SelectTrigger>
        <SelectContent alignItemWithTrigger={false}>
          <SelectGroup>
            {sourceItems.map((option) => (
              <SelectItem key={option.value} value={option.value}>
                {option.label}
              </SelectItem>
            ))}
          </SelectGroup>
        </SelectContent>
      </Select>

      {condition.source === SOURCE_TIME
        ? renderTimeFields(condition)
        : renderParamHeaderFields(condition)}

      {props.canRemove && (
        <Button
          type='button'
          variant='ghost'
          size='icon'
          className='text-muted-foreground hover:text-destructive ml-auto size-8 shrink-0'
          onClick={props.onRemove}
          aria-label={t('Remove condition')}
        >
          <Trash2 aria-hidden='true' className='size-3.5' />
        </Button>
      )}
    </div>
  )
}

function RequestRuleCard(props: {
  group: EditableRequestRuleGroup
  index: number
  currency: PricingCurrency
  baseUnitPrice: BaseUnitPriceContext | null
  onChange: (next: EditableRequestRuleGroup) => void
  onDuplicate: () => void
  onRemove: () => void
}) {
  const { t, i18n } = useTranslation()
  const multiplierId = useId()
  const matchedPriceId = useId()
  const group = props.group
  const number = props.index + 1
  const [open, setOpen] = useState(
    props.index === 0 || group.multiplier.trim() === ''
  )
  const matchMode: RequestRuleMatchMode =
    group.matchMode === 'any' ? 'any' : 'all'
  const locale = i18n.resolvedLanguage || i18n.language
  const conditionSummary =
    describeRequestRuleGroup(group, t, locale) ||
    t('No conditions configured yet')
  const multiplierText = group.multiplier.trim()
  const multiplierNumber = Number(multiplierText)
  const hasMultiplier =
    multiplierText !== '' &&
    Number.isFinite(multiplierNumber) &&
    multiplierNumber >= 0
  const baseUnitPrice = props.baseUnitPrice
  const unitLabel = baseUnitPrice ? t(baseUnitPrice.unitKey) : ''
  const matchedPriceUsd = baseUnitPrice
    ? computeMatchedPriceUsd(baseUnitPrice.usd, group.multiplier)
    : ''
  const hasTimeRange = group.conditions.some(
    (condition) =>
      condition.source === SOURCE_TIME && condition.mode === MATCH_RANGE
  )

  const handleMultiplierChange = (nextRaw: string) => {
    if (!/^(\d+(\.\d*)?|\.\d*)?$/.test(nextRaw)) return
    props.onChange({ ...group, multiplier: nextRaw })
  }

  const handleMatchedPriceUsdChange = (nextUsd: string) => {
    if (!baseUnitPrice) return
    const nextMultiplier = computeMultiplierFromPriceUsd(
      baseUnitPrice.usd,
      nextUsd
    )
    props.onChange({ ...group, multiplier: nextMultiplier })
  }

  const handleConditionChange = (
    conditionId: string,
    nextCondition: EditableRequestCondition
  ) => {
    props.onChange({
      ...group,
      conditions: group.conditions.map((item) =>
        item.id === conditionId ? nextCondition : item
      ),
    })
  }

  const handleConditionRemove = (conditionId: string) => {
    props.onChange({
      ...group,
      conditions: group.conditions.filter((item) => item.id !== conditionId),
    })
  }

  const handleAddCondition = (nextCondition: EditableRequestCondition) => {
    if (
      group.conditions.length === 1 &&
      isEmptyParamHeaderCondition(group.conditions[0]) &&
      !isEmptyParamHeaderCondition(nextCondition)
    ) {
      props.onChange({ ...group, conditions: [nextCondition] })
      return
    }
    props.onChange({
      ...group,
      conditions: [...group.conditions, nextCondition],
    })
  }

  const title = t('Conditional multiplier {{number}}', { number })

  return (
    <Collapsible
      open={open}
      onOpenChange={setOpen}
      render={<section role='group' aria-label={title} />}
      className='bg-background min-w-0 overflow-hidden rounded-xl border data-open:border-blue-300 dark:data-open:border-blue-800'
    >
      <div className='flex items-start gap-1 p-3'>
        <CollapsibleTrigger
          aria-label={t('Edit conditional multiplier {{number}}', { number })}
          className='flex min-w-0 flex-1 items-start gap-3 rounded-md text-left focus-visible:outline-2 focus-visible:outline-offset-2'
        >
          <Badge variant='secondary' className='mt-0.5 shrink-0 tabular-nums'>
            {number}
          </Badge>
          <span className='min-w-0 flex-1 space-y-1.5'>
            <span className='flex flex-wrap items-center gap-2 font-medium'>
              <span>{title}</span>
              {group.conditions.length > 1 && (
                <Badge variant='outline'>
                  {matchMode === 'any'
                    ? t('Any condition')
                    : t('All conditions')}
                </Badge>
              )}
            </span>
            <span className='text-muted-foreground block text-sm break-words'>
              {conditionSummary}
            </span>
            <span className='flex flex-wrap items-center gap-x-4 gap-y-1 text-xs tabular-nums'>
              {hasMultiplier ? (
                <>
                  <span>
                    {t('Multiplier')}:{' '}
                    <span className='font-medium'>{multiplierText}x</span>
                  </span>
                  {baseUnitPrice && matchedPriceUsd !== '' && (
                    <span>
                      {t('Price when matched')}:{' '}
                      <span className='font-medium'>
                        {formatPricingAmount(matchedPriceUsd, props.currency)}/
                        {unitLabel}
                      </span>
                    </span>
                  )}
                </>
              ) : (
                <span className='text-muted-foreground'>
                  {t('Multiplier not set')}
                </span>
              )}
            </span>
          </span>
          <ChevronDown
            aria-hidden='true'
            className='text-muted-foreground mt-0.5 size-4 shrink-0 transition-transform [[data-panel-open]_&]:rotate-180'
          />
        </CollapsibleTrigger>
        <DataTableRowActionMenu
          ariaLabel={t('Conditional multiplier actions {{number}}', { number })}
        >
          <DropdownMenuItem onClick={props.onDuplicate}>
            <Copy aria-hidden='true' />
            {t('Duplicate rule')}
          </DropdownMenuItem>
          <DropdownMenuItem variant='destructive' onClick={props.onRemove}>
            <Trash2 aria-hidden='true' />
            {t('Remove rule group')}
          </DropdownMenuItem>
        </DataTableRowActionMenu>
      </div>

      <CollapsibleContent className='min-w-0 space-y-4 border-t p-3'>
        <div className='space-y-1.5'>
          <div className='flex flex-wrap items-end gap-3'>
            {baseUnitPrice && (
              <div className='space-y-1'>
                <Label
                  htmlFor={matchedPriceId}
                  className='text-muted-foreground text-xs'
                >
                  {t('Price when matched')}
                </Label>
                <InputGroup className='h-8 w-44 max-w-full'>
                  <InputGroupAddon align='inline-start'>
                    <InputGroupText>{props.currency.symbol}</InputGroupText>
                  </InputGroupAddon>
                  <PricingAmountInput
                    id={matchedPriceId}
                    grouped
                    aria-label={t('Price when matched')}
                    currency={props.currency}
                    value={matchedPriceUsd}
                    onChange={handleMatchedPriceUsdChange}
                    placeholder={formatPricingNumber(
                      baseUnitPrice.usd * props.currency.exchangeRate
                    )}
                  />
                  <InputGroupAddon align='inline-end'>
                    <InputGroupText>/{unitLabel}</InputGroupText>
                  </InputGroupAddon>
                </InputGroup>
              </div>
            )}
            <div className='space-y-1'>
              <Label
                htmlFor={multiplierId}
                className='text-muted-foreground text-xs'
              >
                {t('Multiplier')}
              </Label>
              <InputGroup className='h-8 w-32 max-w-full'>
                <InputGroupInput
                  id={multiplierId}
                  aria-label={t('Multiplier')}
                  type='text'
                  inputMode='decimal'
                  value={group.multiplier}
                  onChange={(event) =>
                    handleMultiplierChange(event.target.value)
                  }
                  placeholder='2.5'
                />
                <InputGroupAddon align='inline-end'>
                  <InputGroupText>x</InputGroupText>
                </InputGroupAddon>
              </InputGroup>
            </div>
          </div>
          <p className='text-muted-foreground text-xs'>
            {baseUnitPrice
              ? t(
                  'Base price {{price}} · Editing either field updates the other automatically.',
                  {
                    price: `${formatPricingAmount(baseUnitPrice.usd, props.currency)}/${unitLabel}`,
                  }
                )
              : t('Final cost = base × multiplier when conditions match')}
          </p>
        </div>

        <div className='space-y-2.5'>
          <div className='flex flex-wrap items-center justify-between gap-2'>
            <span className='text-xs font-medium'>{t('Match conditions')}</span>
            <ToggleGroup
              aria-label={t('Match mode')}
              value={[matchMode]}
              variant='outline'
              size='sm'
              onValueChange={(values) => {
                const nextMode = values[0]
                if (nextMode === 'all' || nextMode === 'any') {
                  props.onChange({ ...group, matchMode: nextMode })
                }
              }}
            >
              <ToggleGroupItem
                value='all'
                className='aria-pressed:border-primary aria-pressed:bg-accent text-xs'
              >
                {t('Match All (AND)')}
              </ToggleGroupItem>
              <ToggleGroupItem
                value='any'
                className='aria-pressed:border-primary aria-pressed:bg-accent text-xs'
              >
                {t('Match Any (OR)')}
              </ToggleGroupItem>
            </ToggleGroup>
          </div>

          <div className='space-y-2'>
            {group.conditions.map((condition) => (
              <RequestConditionRow
                key={condition.id}
                condition={condition}
                canRemove={group.conditions.length > 1}
                onChange={(nextCondition) =>
                  handleConditionChange(condition.id, nextCondition)
                }
                onRemove={() => handleConditionRemove(condition.id)}
              />
            ))}
          </div>

          {hasTimeRange && (
            <p className='text-muted-foreground text-xs'>
              {t('Start ≤ end: within the day; start > end: across midnight')}
            </p>
          )}

          <div className='flex flex-wrap items-center gap-2 pt-0.5'>
            <Button
              type='button'
              variant='outline'
              size='sm'
              onClick={() =>
                handleAddCondition(createEditableParamCondition())
              }
            >
              <Plus aria-hidden='true' className='size-3.5' />
              {t('Add condition')}
            </Button>
            <Button
              type='button'
              variant='outline'
              size='sm'
              onClick={() => handleAddCondition(createEditableTimeCondition())}
            >
              <Clock aria-hidden='true' className='size-3.5' />
              {t('Add time condition')}
            </Button>
            <DropdownMenu>
              <DropdownMenuTrigger
                render={<Button type='button' variant='ghost' size='sm' />}
              >
                <Sparkles aria-hidden='true' className='size-3.5' />
                {t('Quick add condition')}
              </DropdownMenuTrigger>
              <DropdownMenuContent align='start' className='w-56'>
                {QUICK_CONDITION_PRESETS.map((preset) => (
                  <DropdownMenuItem
                    key={preset.key}
                    onClick={() =>
                      handleAddCondition(toEditableCondition(preset.create()))
                    }
                  >
                    {t(preset.labelKey)}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>
      </CollapsibleContent>
    </Collapsible>
  )
}

export function RequestRuleVisualEditor(props: {
  groups: EditableRequestRuleGroup[]
  currency: PricingCurrency
  baseUnitPrice: BaseUnitPriceContext | null
  onChange: (next: EditableRequestRuleGroup[]) => void
}) {
  const { t } = useTranslation()

  const handleGroupChange = (
    groupId: string,
    nextGroup: EditableRequestRuleGroup
  ) => {
    props.onChange(
      props.groups.map((item) => (item.id === groupId ? nextGroup : item))
    )
  }

  const handleGroupDuplicate = (groupId: string) => {
    const index = props.groups.findIndex((item) => item.id === groupId)
    if (index < 0) return
    const clone = duplicateEditableRuleGroup(props.groups[index])
    const updated = [...props.groups]
    updated.splice(index + 1, 0, clone)
    props.onChange(updated)
  }

  const handleGroupRemove = (groupId: string) => {
    props.onChange(props.groups.filter((item) => item.id !== groupId))
  }

  return (
    <div className='space-y-3'>
      {props.groups.length > 0 && (
        <ol
          aria-label={t('Conditional multipliers')}
          className='min-w-0 space-y-3'
        >
          {props.groups.map((group, index) => (
            <li key={group.id} className='min-w-0'>
              <RequestRuleCard
                group={group}
                index={index}
                currency={props.currency}
                baseUnitPrice={props.baseUnitPrice}
                onChange={(nextGroup) => handleGroupChange(group.id, nextGroup)}
                onDuplicate={() => handleGroupDuplicate(group.id)}
                onRemove={() => handleGroupRemove(group.id)}
              />
            </li>
          ))}
        </ol>
      )}
      <Button
        type='button'
        variant='outline'
        size='sm'
        onClick={() =>
          props.onChange([...props.groups, createEditableRuleGroup()])
        }
      >
        <Plus aria-hidden='true' className='size-4' />
        {t('Add conditional multiplier')}
      </Button>
    </div>
  )
}
