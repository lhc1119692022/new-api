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
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  ChevronDown,
  Search,
  X,
  Info,
  Plus,
  Trash2,
} from 'lucide-react'
import { Reorder } from 'motion/react'
import {
  useState,
  useMemo,
  useEffect,
  useCallback,
  memo,
  type AriaAttributes,
  type ReactNode,
} from 'react'
import { useTranslation } from 'react-i18next'

import { AutoGroupOrderItem } from '@/components/auto-group-order-item'
import { SortableColumnHeader } from '@/components/data-table'
import { StaticDataTable } from '@/components/data-table/static/static-data-table'
import { StaticRowActions } from '@/components/data-table/static/static-row-actions'
import { Dialog } from '@/components/dialog'
import {
  sideDrawerContentClassName,
  sideDrawerFormClassName,
  sideDrawerHeaderClassName,
} from '@/components/drawer-layout'
import { EmptyState } from '@/components/empty-state'
import { StatusBadge } from '@/components/status-badge'
import { Alert, AlertAction, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { ButtonGroup } from '@/components/ui/button-group'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible'
import { Combobox } from '@/components/ui/combobox'
import { Input } from '@/components/ui/input'
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from '@/components/ui/input-group'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Separator } from '@/components/ui/separator'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { useConfiguredGroupOrder } from '@/hooks/use-group-order'
import { toIntlLocale } from '@/i18n/languages'
import { formatNumber } from '@/lib/format'
import { sortGroupNamesByOrder } from '@/lib/group-order'

import { safeJsonParse } from '../utils/json-parser'
import {
  DEFAULT_GROUP_DESCRIPTION,
  DEFAULT_GROUP_NAME,
  DEFAULT_GROUP_SORT_DESC,
  buildGroupPricingRows,
  createGroupPricingId,
  groupPricingSignature,
  normalizeRatio,
  parseNestedRatioMap,
  parseRatioMap,
  parseUsableMap,
  serializeGroupPricingRows,
  sortGroupPricingRows,
  sourceGroupPricingSignature,
  validateGroupName,
  type GroupPricingRow,
  type GroupPricingSortField,
} from './group-pricing-rows'
import { GroupSpecialUsableRulesEditor } from './group-special-usable-editor'
import { SmartRoutingEditor } from './smart-routing-editor'

export type GroupSettingsSection =
  | 'pricing'
  | 'overrides'
  | 'visibility'
  | 'auto'
  | 'smart-routing'

type GroupRatioVisualEditorProps = {
  section: GroupSettingsSection
  onSectionChange: (section: GroupSettingsSection) => void
  pricingError?: string
  defaultUseAutoGroupField: ReactNode
  groupRatio: string
  topupGroupRatio: string
  userUsableGroups: string
  userManagementGroups: string
  groupGroupRatio: string
  autoGroups: string
  smartRoutingConfig?: string
  maxTokenAutoGroupsField: ReactNode
  groupSpecialUsableGroup: string
  savedGroupNames?: ReadonlySet<string>
  pricingRows?: GroupPricingRow[]
  onPricingRowsChange?: (rows: GroupPricingRow[]) => void
  onChange: (field: string, value: string) => void
}

type RegistryEntry = {
  name: string
  ratio?: number
  userManagementOnly: boolean
}

const sectionCardClassName = 'min-w-0'
const sectionHeaderClassName = 'gap-2'

function UnknownGroupBadge() {
  const { t } = useTranslation()
  return (
    <StatusBadge variant='danger' copyable={false}>
      <AlertTriangle className='mr-1 h-3 w-3' />
      {t('Not in pricing table')}
    </StatusBadge>
  )
}

type GroupNameSelectProps = {
  options: string[]
  value: string | null
  placeholder: string
  onValueChange: (value: string) => void
  className?: string
}

function GroupNameSelect(props: GroupNameSelectProps) {
  const configuredGroupOrder = useConfiguredGroupOrder()
  const options = useMemo(() => {
    const ordered = sortGroupNamesByOrder(props.options, configuredGroupOrder)
    if (props.value && !ordered.includes(props.value)) {
      return [props.value, ...ordered]
    }
    return ordered
  }, [props.options, props.value, configuredGroupOrder])

  return (
    <Combobox
      options={options.map((name) => ({ value: name, label: name }))}
      value={props.value}
      onValueChange={(value) => {
        if (value) props.onValueChange(value)
      }}
      className={props.className ?? 'w-48'}
      placeholder={props.placeholder}
      aria-label={props.placeholder}
    />
  )
}

export const GroupRatioVisualEditor = memo(function GroupRatioVisualEditor(
  props: GroupRatioVisualEditorProps
) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const [detailGroup, setDetailGroup] = useState<string | null>(null)
  const onChange = props.onChange

  const registry = useMemo<RegistryEntry[]>(() => {
    const ratioMap = parseRatioMap(props.groupRatio)
    const usableMap = parseUsableMap(props.userUsableGroups)
    const topupMap = parseRatioMap(props.topupGroupRatio)
    const userManagementMap = parseUsableMap(props.userManagementGroups)
    const names = new Set([
      ...Object.keys(ratioMap),
      ...Object.keys(usableMap),
      ...Object.keys(topupMap),
      ...Object.keys(userManagementMap),
    ])
    return [...names].map((name) => {
      const userManagementOnly = Object.hasOwn(userManagementMap, name)
      return {
        name,
        ratio: userManagementOnly ? undefined : normalizeRatio(ratioMap[name]),
        userManagementOnly,
      }
    })
  }, [
    props.groupRatio,
    props.userUsableGroups,
    props.topupGroupRatio,
    props.userManagementGroups,
  ])

  const allGroupNames = useMemo(
    () => registry.map((entry) => entry.name),
    [registry]
  )

  const billingGroupNames = useMemo(
    () =>
      registry
        .filter((entry) => !entry.userManagementOnly)
        .map((entry) => entry.name),
    [registry]
  )

  const userManagementGroupSet = useMemo(
    () =>
      new Set(
        registry
          .filter((entry) => entry.userManagementOnly)
          .map((entry) => entry.name)
      ),
    [registry]
  )

  // Auto groups
  const autoGroupsList = useMemo(() => {
    return safeJsonParse<string[]>(props.autoGroups, {
      fallback: [],
      context: 'auto groups',
    })
  }, [props.autoGroups])

  const handleAutoGroupAdd = useCallback(
    (name: string) => {
      if (autoGroupsList.includes(name)) return
      onChange('AutoGroups', JSON.stringify([...autoGroupsList, name], null, 2))
    },
    [autoGroupsList, onChange]
  )

  const handleAutoGroupDelete = useCallback(
    (index: number) => {
      const list = autoGroupsList.filter((_, i) => i !== index)
      onChange('AutoGroups', JSON.stringify(list, null, 2))
    },
    [autoGroupsList, onChange]
  )

  const handleAutoGroupMove = useCallback(
    (index: number, direction: 'up' | 'down') => {
      const list = [...autoGroupsList]
      const newIndex = direction === 'up' ? index - 1 : index + 1
      if (newIndex < 0 || newIndex >= list.length) return
      ;[list[index], list[newIndex]] = [list[newIndex], list[index]]
      onChange('AutoGroups', JSON.stringify(list, null, 2))
    },
    [autoGroupsList, onChange]
  )

  const autoGroupCandidates = useMemo(
    () => billingGroupNames.filter((name) => !autoGroupsList.includes(name)),
    [billingGroupNames, autoGroupsList]
  )

  const renderAutoGroupWarning = (group: string) => {
    if (userManagementGroupSet.has(group)) {
      return (
        <StatusBadge variant='danger' copyable={false}>
          <AlertTriangle className='mr-1 h-3 w-3' />
          {t('User management only')}
        </StatusBadge>
      )
    }
    if (!allGroupNames.includes(group)) {
      return <UnknownGroupBadge />
    }
    return null
  }

  return (
    <Tabs
      value={props.section}
      onValueChange={(value) =>
        props.onSectionChange(value as GroupSettingsSection)
      }
      className='min-w-0 gap-5'
    >
      <div className='min-w-0 overflow-x-auto pb-1'>
        <TabsList aria-label={t('Group settings')} className='w-full min-w-max'>
          <TabsTrigger value='pricing' className='px-3'>
            {t('Pricing groups')}
          </TabsTrigger>
          <TabsTrigger value='overrides' className='px-3'>
            {t('Special ratio rules')}
          </TabsTrigger>
          <TabsTrigger value='visibility' className='px-3'>
            {t('Group visibility')}
          </TabsTrigger>
          <TabsTrigger value='auto' className='px-3'>
            {t('Auto group order')}
          </TabsTrigger>
          <TabsTrigger value='smart-routing' className='px-3'>
            {t('Smart routing')}
          </TabsTrigger>
        </TabsList>
      </div>
      <TabsContent value='pricing' keepMounted>
        <GroupPricingTable
          groupRatio={props.groupRatio}
          userUsableGroups={props.userUsableGroups}
          topupGroupRatio={props.topupGroupRatio}
          userManagementGroups={props.userManagementGroups}
          pricingError={props.pricingError}
          savedGroupNames={props.savedGroupNames}
          rows={props.pricingRows}
          onRowsChange={props.onPricingRowsChange}
          onChange={onChange}
          onShowDetail={setDetailGroup}
        />
      </TabsContent>
      <TabsContent value='overrides' keepMounted>
        <GroupOverrideRules
          registry={registry}
          allGroupNames={allGroupNames}
          billingGroupNames={billingGroupNames}
          userManagementGroupSet={userManagementGroupSet}
          groupGroupRatio={props.groupGroupRatio}
          onChange={onChange}
        />
      </TabsContent>
      <TabsContent value='visibility' keepMounted>
        <GroupSpecialUsableRulesEditor
          value={props.groupSpecialUsableGroup}
          userGroupOptions={allGroupNames}
          billingGroupOptions={billingGroupNames}
          userManagementGroups={userManagementGroupSet}
          onChange={(value) => onChange('GroupSpecialUsableGroup', value)}
        />
      </TabsContent>
      <TabsContent value='auto' keepMounted>
        <Card className={sectionCardClassName}>
          <CardHeader className={sectionHeaderClassName}>
            <CardTitle>{t('Auto group order')}</CardTitle>
            <CardDescription>
              {t(
                'Priority order for tokens in the auto group. The system tries groups from top to bottom.'
              )}
            </CardDescription>
          </CardHeader>
          <CardContent className='grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(16rem,0.7fr)]'>
            <div className='flex min-w-0 flex-col gap-3'>
              <GroupNameSelect
                options={autoGroupCandidates}
                value={null}
                className='w-full'
                placeholder={t('Add group')}
                onValueChange={handleAutoGroupAdd}
              />
              {autoGroupsList.length === 0 ? (
                <EmptyState
                  className='min-h-40'
                  title={t('No auto groups configured')}
                  description={t(
                    'Add groups in the order they should be tried.'
                  )}
                />
              ) : (
                <Reorder.Group
                  as='ol'
                  axis='y'
                  values={autoGroupsList}
                  onReorder={(groups) =>
                    onChange('AutoGroups', JSON.stringify(groups, null, 2))
                  }
                  aria-label={t('Auto group order')}
                  className='flex flex-col gap-2'
                >
                  {autoGroupsList.map((group, index) => (
                    <AutoGroupOrderItem
                      key={group}
                      group={group}
                      index={index}
                      count={autoGroupsList.length}
                      onMove={handleAutoGroupMove}
                      onRemove={() => handleAutoGroupDelete(index)}
                      leading={
                        <span className='text-muted-foreground w-5 shrink-0 text-center text-sm tabular-nums'>
                          {formatNumber(index + 1, locale)}
                        </span>
                      }
                    >
                      {renderAutoGroupWarning(group)}
                    </AutoGroupOrderItem>
                  ))}
                </Reorder.Group>
              )}
            </div>
            <div className='flex min-w-0 flex-col gap-4 self-start'>
              {props.defaultUseAutoGroupField}
              <Separator />
              {props.maxTokenAutoGroupsField}
            </div>
          </CardContent>
        </Card>
      </TabsContent>
      <TabsContent value='smart-routing' keepMounted>
        <SmartRoutingEditor
          value={props.smartRoutingConfig ?? ''}
          billingGroupNames={billingGroupNames}
          active={props.section === 'smart-routing'}
          onChange={(value) => onChange('SmartRoutingConfig', value)}
        />
      </TabsContent>

      <GroupDetailSheet
        groupName={detailGroup}
        onOpenChange={(open) => {
          if (!open) setDetailGroup(null)
        }}
        registry={registry}
        topupGroupRatio={props.topupGroupRatio}
        userUsableGroups={props.userUsableGroups}
        userManagementGroups={props.userManagementGroups}
        groupGroupRatio={props.groupGroupRatio}
        autoGroups={autoGroupsList}
        groupSpecialUsableGroup={props.groupSpecialUsableGroup}
      />
    </Tabs>
  )
})

type GroupPricingTableProps = {
  groupRatio: string
  userUsableGroups: string
  topupGroupRatio: string
  userManagementGroups: string
  pricingError?: string
  savedGroupNames?: ReadonlySet<string>
  rows?: GroupPricingRow[]
  onRowsChange?: (rows: GroupPricingRow[]) => void
  onChange: (field: string, value: string) => void
  onShowDetail: (name: string) => void
}

function GroupPricingTable(props: GroupPricingTableProps) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const onChange = props.onChange
  const onRowsChange = props.onRowsChange
  const isControlled = props.rows !== undefined && onRowsChange !== undefined
  const [search, setSearch] = useState('')
  const [sortField, setSortField] = useState<GroupPricingSortField>('none')
  const [sortDesc, setSortDesc] = useState(false)
  const [sortedRowIds, setSortedRowIds] = useState<string[] | null>(null)
  const [internalRows, setInternalRows] = useState<GroupPricingRow[]>(() =>
    buildGroupPricingRows(
      props.groupRatio,
      props.userUsableGroups,
      props.topupGroupRatio,
      props.userManagementGroups,
      props.savedGroupNames
    )
  )

  const rows: GroupPricingRow[] =
    isControlled && props.rows !== undefined ? props.rows : internalRows

  useEffect(() => {
    if (isControlled) return
    const incomingSignature = sourceGroupPricingSignature(
      props.groupRatio,
      props.userUsableGroups,
      props.topupGroupRatio,
      props.userManagementGroups
    )
    setInternalRows((currentRows) => {
      if (groupPricingSignature(currentRows) === incomingSignature) {
        return currentRows
      }
      return buildGroupPricingRows(
        props.groupRatio,
        props.userUsableGroups,
        props.topupGroupRatio,
        props.userManagementGroups,
        props.savedGroupNames
      )
    })
  }, [
    isControlled,
    props.groupRatio,
    props.userUsableGroups,
    props.topupGroupRatio,
    props.userManagementGroups,
    props.savedGroupNames,
  ])

  const emitRows = useCallback(
    (nextRows: GroupPricingRow[]) => {
      if (isControlled) {
        onRowsChange(nextRows)
        return
      }
      setInternalRows(nextRows)
      const serialized = serializeGroupPricingRows(nextRows)
      onChange('GroupRatio', serialized.GroupRatio)
      onChange('UserUsableGroups', serialized.UserUsableGroups)
      onChange('TopupGroupRatio', serialized.TopupGroupRatio)
      onChange('UserManagementGroups', serialized.UserManagementGroups)
    },
    [isControlled, onRowsChange, onChange]
  )

  const updateRow = useCallback(
    (
      id: string,
      field: Exclude<keyof GroupPricingRow, '_id'>,
      value: string | number | boolean
    ) => {
      const target = rows.find((row) => row._id === id)
      if (!target) return
      if (field === 'name' && target.isProtectedDefault) {
        return
      }
      if (
        field === 'userManagementOnly' &&
        value === true &&
        !target.userManagementOnly
      ) {
        const remainingBillingCount = rows.filter(
          (row) =>
            row._id !== id &&
            !row.userManagementOnly &&
            row.name.trim() !== '' &&
            row.name.trim() !== 'auto'
        ).length
        if (remainingBillingCount === 0) {
          return
        }
      }
      emitRows(
        rows.map((row) => (row._id === id ? { ...row, [field]: value } : row))
      )
    },
    [emitRows, rows]
  )

  const addRow = useCallback(() => {
    setSearch('')
    const existingNames = new Set(rows.map((row) => row.name))
    let index = 1
    let name = `group_${index}`
    while (existingNames.has(name)) {
      index += 1
      name = `group_${index}`
    }
    const newId = createGroupPricingId()
    setSortedRowIds((current) => (current ? [newId, ...current] : null))
    emitRows([
      {
        _id: newId,
        name,
        ratio: '1',
        topupRatio: '',
        selectable: true,
        userManagementOnly: false,
        description: '',
      },
      ...rows,
    ])
  }, [emitRows, rows])

  const restoreDefaultGroup = useCallback(() => {
    setSearch('')
    const existingIndex = rows.findIndex(
      (row) => row.name.trim() === DEFAULT_GROUP_NAME
    )
    if (existingIndex >= 0) {
      emitRows(
        rows.map((row, index) =>
          index === existingIndex
            ? {
                ...row,
                userManagementOnly: false,
                isProtectedDefault: true,
              }
            : row
        )
      )
      return
    }
    const newId = createGroupPricingId()
    setSortedRowIds((current) => (current ? [newId, ...current] : null))
    emitRows([
      {
        _id: newId,
        name: DEFAULT_GROUP_NAME,
        ratio: '1',
        topupRatio: '',
        selectable: true,
        userManagementOnly: false,
        description: DEFAULT_GROUP_DESCRIPTION,
        isProtectedDefault: true,
      },
      ...rows,
    ])
  }, [emitRows, rows])

  const removeRow = useCallback(
    (id: string) => {
      const target = rows.find((row) => row._id === id)
      if (!target || target.isProtectedDefault) {
        return
      }
      const isTargetBilling =
        !target.userManagementOnly &&
        target.name.trim() !== '' &&
        target.name.trim() !== 'auto'
      if (isTargetBilling) {
        const remainingBillingCount = rows.filter(
          (row) =>
            row._id !== id &&
            !row.userManagementOnly &&
            row.name.trim() !== '' &&
            row.name.trim() !== 'auto'
        ).length
        if (remainingBillingCount === 0) {
          return
        }
      }
      emitRows(rows.filter((row) => row._id !== id))
    },
    [emitRows, rows]
  )

  const billingRowCount = useMemo(
    () =>
      rows.filter(
        (row) =>
          !row.userManagementOnly &&
          row.name.trim() !== '' &&
          row.name.trim() !== 'auto'
      ).length,
    [rows]
  )

  const hasDefaultGroup = useMemo(() => {
    const ratioMap = parseRatioMap(props.groupRatio)
    const userManagementMap = parseUsableMap(props.userManagementGroups)
    return (
      Object.hasOwn(ratioMap, DEFAULT_GROUP_NAME) ||
      Object.hasOwn(userManagementMap, DEFAULT_GROUP_NAME)
    )
  }, [props.groupRatio, props.userManagementGroups])

  const duplicateNames = useMemo(() => {
    const counts = new Map<string, number>()
    for (const row of rows) {
      const name = row.name.trim()
      if (!name) continue
      counts.set(name, (counts.get(name) ?? 0) + 1)
    }
    return [...counts.entries()]
      .filter(([, count]) => count > 1)
      .map(([name]) => name)
  }, [rows])

  const applySort = useCallback(
    (nextField: GroupPricingSortField, nextDesc: boolean) => {
      setSortField(nextField)
      setSortDesc(nextDesc)
      if (nextField === 'none') {
        setSortedRowIds(null)
        return
      }
      const ordered = sortGroupPricingRows(rows, nextField, nextDesc, locale)
      setSortedRowIds(ordered.map((row) => row._id))
    },
    [locale, rows]
  )

  const handleColumnSortToggle = useCallback(
    (columnField: Exclude<GroupPricingSortField, 'none'>) => {
      const defaultDesc = DEFAULT_GROUP_SORT_DESC[columnField]
      if (sortField !== columnField) {
        applySort(columnField, defaultDesc)
        return
      }
      if (sortDesc === defaultDesc) {
        applySort(columnField, !defaultDesc)
        return
      }
      applySort('none', false)
    },
    [applySort, sortDesc, sortField]
  )

  const sortOptions = useMemo<
    Array<{ value: GroupPricingSortField; label: string }>
  >(
    () => [
      { value: 'none', label: t('Default order') },
      { value: 'name', label: t('Group name') },
      { value: 'userManagementOnly', label: t('User management only') },
      { value: 'ratio', label: t('Ratio') },
      { value: 'topupRatio', label: t('Top-up ratio') },
      { value: 'selectable', label: t('User selectable') },
      { value: 'description', label: t('Description') },
    ],
    [t]
  )

  const orderedRows = useMemo(() => {
    if (sortField === 'none' || sortedRowIds === null) {
      return rows
    }
    const rowById = new Map(rows.map((row) => [row._id, row]))
    const knownIds = new Set(sortedRowIds)
    const pinnedNewRows = rows.filter((row) => !knownIds.has(row._id))
    const keptSortedRows: GroupPricingRow[] = []
    for (const id of sortedRowIds) {
      const found = rowById.get(id)
      if (found) keptSortedRows.push(found)
    }
    if (keptSortedRows.length === 0 && rows.length > 0) {
      return sortGroupPricingRows(rows, sortField, sortDesc, locale)
    }
    return [...pinnedNewRows, ...keptSortedRows]
  }, [locale, rows, sortDesc, sortField, sortedRowIds])

  const renderSortableHeader = (
    columnField: Exclude<GroupPricingSortField, 'none'>,
    label: string,
    centered = false
  ) => {
    const isActive = sortField === columnField
    let direction: 'asc' | 'desc' | false = false
    if (isActive) {
      direction = sortDesc ? 'desc' : 'asc'
    }
    return (
      <SortableColumnHeader
        title={label}
        direction={direction}
        onClick={() => handleColumnSortToggle(columnField)}
        className={centered ? 'mx-auto' : undefined}
      />
    )
  }

  const getAriaSort = (
    columnField: Exclude<GroupPricingSortField, 'none'>
  ): AriaAttributes['aria-sort'] => {
    if (sortField !== columnField) {
      return 'none'
    }
    return sortDesc ? 'descending' : 'ascending'
  }

  const query = search.trim().toLowerCase()
  const visibleRows = orderedRows.filter(
    (row) =>
      !query ||
      row.name.toLowerCase().includes(query) ||
      row.description.toLowerCase().includes(query)
  )

  return (
    <Card className={sectionCardClassName}>
      <CardHeader className={sectionHeaderClassName}>
        <div className='flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between'>
          <div>
            <CardTitle>{t('Pricing groups')}</CardTitle>
            <CardDescription>
              {t(
                'All group names live here. Ratio applies when calls are billed as this group; top-up ratio applies to users whose account is in this group.'
              )}
            </CardDescription>
          </div>
          <Button onClick={addRow} size='sm' className='sm:self-start'>
            <Plus className='mr-2 h-4 w-4' />
            {t('Add group')}
          </Button>
        </div>
      </CardHeader>
      <CardContent>
        <div className='flex min-w-0 flex-col gap-4'>
          <div className='flex flex-wrap items-center justify-between gap-2'>
            <InputGroup className='w-full sm:max-w-sm'>
              <InputGroupAddon>
                <Search aria-hidden='true' />
              </InputGroupAddon>
              <InputGroupInput
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                aria-label={t('Search groups by name or description')}
                placeholder={t('Search groups by name or description')}
              />
              {search && (
                <InputGroupAddon align='inline-end'>
                  <InputGroupButton
                    size='icon-xs'
                    aria-label={t('Clear search')}
                    onClick={() => setSearch('')}
                  >
                    <X aria-hidden='true' />
                  </InputGroupButton>
                </InputGroupAddon>
              )}
            </InputGroup>
            <ButtonGroup aria-label={t('Sort groups by')} className='shrink-0'>
              <Select
                value={sortField}
                onValueChange={(value) => {
                  if (!value) return
                  const nextField = value as GroupPricingSortField
                  const nextDesc =
                    nextField === sortField
                      ? sortDesc
                      : DEFAULT_GROUP_SORT_DESC[nextField]
                  applySort(nextField, nextDesc)
                }}
                items={sortOptions}
              >
                <SelectTrigger
                  aria-label={t('Sort groups by')}
                  className='bg-background h-8 min-w-32'
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {sortOptions.map((option) => (
                    <SelectItem key={option.value} value={option.value}>
                      {option.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Button
                type='button'
                size='icon-sm'
                variant='outline'
                disabled={sortField === 'none'}
                aria-label={sortDesc ? t('Descending') : t('Ascending')}
                title={sortDesc ? t('Descending') : t('Ascending')}
                onClick={() => applySort(sortField, !sortDesc)}
              >
                {sortDesc ? (
                  <ArrowDown aria-hidden='true' className='size-4' />
                ) : (
                  <ArrowUp aria-hidden='true' className='size-4' />
                )}
              </Button>
            </ButtonGroup>
          </div>
          <StaticDataTable
            tableClassName='min-w-[880px]'
            tableProps={{ 'aria-label': t('Pricing groups') }}
            data={visibleRows}
            getRowKey={(row) => row._id}
            emptyClassName='text-muted-foreground h-20 text-sm'
            emptyContent={
              <EmptyState
                className='min-h-40'
                title={
                  query
                    ? t('No results found')
                    : t('No groups yet. Add a group to get started.')
                }
                action={
                  query ? (
                    <Button
                      variant='outline'
                      size='sm'
                      onClick={() => setSearch('')}
                    >
                      {t('Clear search')}
                    </Button>
                  ) : undefined
                }
              />
            }
            columns={[
              {
                id: 'group',
                header: renderSortableHeader('name', t('Group name')),
                ariaSort: getAriaSort('name'),
                className: 'min-w-40',
                cell: (row) => {
                  const isProtectedDefault = row.isProtectedDefault === true
                  const trimmedName = row.name.trim()
                  const isDuplicate =
                    trimmedName !== '' && duplicateNames.includes(trimmedName)
                  const validationError = validateGroupName(
                    row.name,
                    isProtectedDefault
                  )
                  const isRenamed =
                    Boolean(row.originalName) &&
                    trimmedName !== '' &&
                    trimmedName !== row.originalName
                  const nameInputTitle = isProtectedDefault
                    ? t('The default group cannot be renamed')
                    : undefined
                  let nameHelper: ReactNode = null
                  if (validationError) {
                    nameHelper = (
                      <p className='text-destructive text-xs'>
                        {t(validationError)}
                      </p>
                    )
                  } else if (isRenamed) {
                    nameHelper = (
                      <p className='text-muted-foreground text-xs'>
                        {t('Renamed from {{name}}', {
                          name: row.originalName,
                        })}
                      </p>
                    )
                  }
                  return (
                    <div className='space-y-1'>
                      <Input
                        value={row.name}
                        aria-label={t('Group name')}
                        disabled={isProtectedDefault}
                        title={nameInputTitle}
                        onChange={(event) =>
                          updateRow(row._id, 'name', event.target.value)
                        }
                        aria-invalid={isDuplicate || Boolean(validationError)}
                      />
                      {nameHelper}
                    </div>
                  )
                },
              },
              {
                id: 'user-management-only',
                header: renderSortableHeader(
                  'userManagementOnly',
                  t('User management only'),
                  true
                ),
                ariaSort: getAriaSort('userManagementOnly'),
                className: 'w-36 text-center',
                cell: (row) => {
                  const isOnlyBillingGroup =
                    !row.userManagementOnly &&
                    row.name.trim() !== '' &&
                    row.name.trim() !== 'auto' &&
                    billingRowCount <= 1
                  return (
                    <div className='flex justify-center'>
                      <Checkbox
                        checked={row.userManagementOnly}
                        disabled={isOnlyBillingGroup}
                        title={
                          isOnlyBillingGroup
                            ? t('At least one billing group must be kept')
                            : undefined
                        }
                        onCheckedChange={(checked) =>
                          updateRow(
                            row._id,
                            'userManagementOnly',
                            checked === true
                          )
                        }
                        aria-label={t('User management only')}
                      />
                    </div>
                  )
                },
              },
              {
                id: 'ratio',
                header: renderSortableHeader('ratio', t('Ratio')),
                ariaSort: getAriaSort('ratio'),
                className: 'w-28',
                cell: (row) =>
                  row.userManagementOnly ? (
                    <span className='text-muted-foreground px-3 text-sm'>
                      -
                    </span>
                  ) : (
                    <Input
                      type='number'
                      min={0}
                      step={0.0001}
                      value={row.ratio}
                      aria-label={t('Ratio')}
                      onChange={(event) =>
                        updateRow(row._id, 'ratio', event.target.value)
                      }
                    />
                  ),
              },
              {
                id: 'topup-ratio',
                header: renderSortableHeader('topupRatio', t('Top-up ratio')),
                ariaSort: getAriaSort('topupRatio'),
                className: 'w-28',
                cell: (row) => (
                  <Input
                    type='number'
                    min={0}
                    step={0.0001}
                    value={row.topupRatio}
                    aria-label={t('Top-up ratio')}
                    placeholder={t('Not set')}
                    onChange={(event) =>
                      updateRow(row._id, 'topupRatio', event.target.value)
                    }
                  />
                ),
              },
              {
                id: 'selectable',
                header: renderSortableHeader(
                  'selectable',
                  t('User selectable'),
                  true
                ),
                ariaSort: getAriaSort('selectable'),
                className: 'w-28 text-center',
                cell: (row) => (
                  <div className='flex justify-center'>
                    {row.userManagementOnly ? (
                      <span className='text-muted-foreground text-sm'>-</span>
                    ) : (
                      <Checkbox
                        checked={row.selectable}
                        onCheckedChange={(checked) =>
                          updateRow(row._id, 'selectable', checked === true)
                        }
                        aria-label={t('User selectable')}
                      />
                    )}
                  </div>
                ),
              },
              {
                id: 'description',
                header: renderSortableHeader('description', t('Description')),
                ariaSort: getAriaSort('description'),
                className: 'min-w-56',
                cell: (row) =>
                  row.userManagementOnly || row.selectable ? (
                    <Input
                      value={row.description}
                      aria-label={t('Group description')}
                      placeholder={t('Group description')}
                      onChange={(event) =>
                        updateRow(row._id, 'description', event.target.value)
                      }
                    />
                  ) : (
                    <span className='text-muted-foreground px-3 text-sm'>
                      -
                    </span>
                  ),
              },
              {
                id: 'actions',
                header: t('Actions'),
                className: 'text-right',
                cellClassName: 'text-right',
                cell: (row) => {
                  const isProtectedDefault = row.isProtectedDefault === true
                  const isOnlyBillingGroup =
                    !row.userManagementOnly &&
                    row.name.trim() !== '' &&
                    row.name.trim() !== 'auto' &&
                    billingRowCount <= 1
                  const cannotDelete = isProtectedDefault || isOnlyBillingGroup
                  let deleteTitle: string | undefined
                  if (isProtectedDefault) {
                    deleteTitle = t('The default group cannot be deleted')
                  } else if (isOnlyBillingGroup) {
                    deleteTitle = t('At least one billing group must be kept')
                  }
                  return (
                    <div className='flex justify-end gap-1'>
                      <Button
                        variant='ghost'
                        size='sm'
                        onClick={() => props.onShowDetail(row.name.trim())}
                        disabled={!row.name.trim()}
                        aria-label={t('Details')}
                      >
                        <Info className='h-4 w-4' />
                      </Button>
                      <Button
                        variant='ghost'
                        size='sm'
                        onClick={() => removeRow(row._id)}
                        disabled={cannotDelete}
                        title={deleteTitle}
                        aria-label={t('Delete')}
                      >
                        <Trash2 className='h-4 w-4' />
                      </Button>
                    </div>
                  )
                },
              },
            ]}
          />

          {!hasDefaultGroup && (
            <Alert variant='destructive' className='items-center'>
              <AlertTriangle className='h-4 w-4' />
              <AlertDescription>
                {t('The default group cannot be deleted')}
              </AlertDescription>
              <AlertAction>
                <Button
                  type='button'
                  variant='outline'
                  size='sm'
                  onClick={restoreDefaultGroup}
                >
                  {t('Restore default group')}
                </Button>
              </AlertAction>
            </Alert>
          )}

          {props.pricingError && hasDefaultGroup && (
            <p className='text-destructive text-sm'>{props.pricingError}</p>
          )}

          {duplicateNames.length > 0 && (
            <p className='text-destructive text-sm'>
              {t('Duplicate group names: {{names}}', {
                names: duplicateNames.join(', '),
              })}
            </p>
          )}
        </div>
      </CardContent>
    </Card>
  )
}

type GroupOverride = {
  targetGroup: string
  ratio: number
}

type GroupOverrideRulesProps = {
  registry: RegistryEntry[]
  allGroupNames: string[]
  billingGroupNames: string[]
  userManagementGroupSet: Set<string>
  groupGroupRatio: string
  onChange: (field: string, value: string) => void
}

function GroupOverrideRules(props: GroupOverrideRulesProps) {
  const { t } = useTranslation()
  const onChange = props.onChange
  const [userGroupDialogOpen, setUserGroupDialogOpen] = useState(false)
  const [userGroupInput, setUserGroupInput] = useState<string | null>(null)
  const [overrideDialogOpen, setOverrideDialogOpen] = useState(false)
  const [overrideUserGroup, setOverrideUserGroup] = useState<string | null>(
    null
  )
  const [overrideEditData, setOverrideEditData] =
    useState<GroupOverride | null>(null)

  const baseRatioByName = useMemo(() => {
    const map = new Map<string, number>()
    for (const entry of props.registry) {
      if (!entry.userManagementOnly && entry.ratio !== undefined) {
        map.set(entry.name, entry.ratio)
      }
    }
    return map
  }, [props.registry])

  const groupGroupRatioList = useMemo(() => {
    const map = parseNestedRatioMap(props.groupGroupRatio)
    return Object.entries(map).map(([userGroup, overrides]) => ({
      userGroup,
      overrides: Object.entries(overrides).map(([targetGroup, ratio]) => ({
        targetGroup,
        ratio,
      })),
    }))
  }, [props.groupGroupRatio])

  const emitMap = useCallback(
    (map: Record<string, Record<string, number>>) => {
      onChange('GroupGroupRatio', JSON.stringify(map, null, 2))
    },
    [onChange]
  )

  const handleUserGroupSave = useCallback(() => {
    if (!userGroupInput) return
    const map = parseNestedRatioMap(props.groupGroupRatio)
    if (!map[userGroupInput]) {
      map[userGroupInput] = {}
    }
    emitMap(map)
    setUserGroupDialogOpen(false)
    setUserGroupInput(null)
  }, [userGroupInput, props.groupGroupRatio, emitMap])

  const handleUserGroupDelete = useCallback(
    (userGroup: string) => {
      const map = parseNestedRatioMap(props.groupGroupRatio)
      delete map[userGroup]
      emitMap(map)
    },
    [props.groupGroupRatio, emitMap]
  )

  const handleOverrideAdd = useCallback((userGroup: string) => {
    setOverrideUserGroup(userGroup)
    setOverrideEditData(null)
    setOverrideDialogOpen(true)
  }, [])

  const handleOverrideEdit = useCallback(
    (userGroup: string, override: GroupOverride) => {
      setOverrideUserGroup(userGroup)
      setOverrideEditData(override)
      setOverrideDialogOpen(true)
    },
    []
  )

  const handleOverrideSave = useCallback(
    (targetGroup: string, ratio: number, oldTargetGroup?: string) => {
      if (!overrideUserGroup) return
      const map = parseNestedRatioMap(props.groupGroupRatio)
      if (!map[overrideUserGroup]) {
        map[overrideUserGroup] = {}
      }
      if (oldTargetGroup && oldTargetGroup !== targetGroup) {
        delete map[overrideUserGroup][oldTargetGroup]
      }
      map[overrideUserGroup][targetGroup] = ratio
      emitMap(map)
      setOverrideDialogOpen(false)
    },
    [overrideUserGroup, props.groupGroupRatio, emitMap]
  )

  const handleOverrideDelete = useCallback(
    (userGroup: string, targetGroup: string) => {
      const map = parseNestedRatioMap(props.groupGroupRatio)
      if (map[userGroup]) {
        delete map[userGroup][targetGroup]
        if (Object.keys(map[userGroup]).length === 0) {
          delete map[userGroup]
        }
      }
      emitMap(map)
    },
    [props.groupGroupRatio, emitMap]
  )

  return (
    <Card className={sectionCardClassName}>
      <CardHeader className={sectionHeaderClassName}>
        <CardTitle>{t('Special ratio rules')}</CardTitle>
        <CardDescription>
          {t(
            'Each rule reads as a sentence: users of one group pay a special ratio when billed as another group. Without a rule, the billing group base ratio applies.'
          )}
        </CardDescription>
      </CardHeader>
      <CardContent>
        <div className='space-y-4'>
          <Button
            onClick={() => {
              setUserGroupInput(null)
              setUserGroupDialogOpen(true)
            }}
            size='sm'
          >
            <Plus className='mr-2 h-4 w-4' />
            {t('Add user group')}
          </Button>
          {groupGroupRatioList.length === 0 && (
            <EmptyState
              className='min-h-40'
              title={t('No special ratios configured')}
              description={t(
                'Base group ratios apply until you add an override.'
              )}
            />
          )}
          {groupGroupRatioList.length > 0 && (
            <div className='space-y-3'>
              {groupGroupRatioList.map((userGroupData) => (
                <Collapsible key={userGroupData.userGroup}>
                  <div className='flat-section pt-2'>
                    <div className='flex items-center justify-between gap-2 pb-2'>
                      <CollapsibleTrigger
                        render={
                          <Button
                            variant='ghost'
                            className='h-auto min-w-0 justify-start whitespace-normal'
                          />
                        }
                        aria-label={t('Rules for {{group}}', {
                          group: userGroupData.userGroup,
                        })}
                      >
                        <ChevronDown
                          className='size-4 shrink-0'
                          aria-hidden='true'
                        />
                        <span className='min-w-0 truncate font-semibold'>
                          {userGroupData.userGroup}
                        </span>
                        {!props.allGroupNames.includes(
                          userGroupData.userGroup
                        ) && (
                          <AlertTriangle
                            className='text-destructive h-4 w-4'
                            aria-label={t('Not in pricing table')}
                          />
                        )}
                        <span className='text-muted-foreground text-sm'>
                          {t('{{count}} override', {
                            count: userGroupData.overrides.length,
                          })}
                        </span>
                      </CollapsibleTrigger>
                      <div className='flex shrink-0 gap-1'>
                        <Button
                          variant='ghost'
                          size='sm'
                          aria-label={t('Add ratio override')}
                          onClick={() =>
                            handleOverrideAdd(userGroupData.userGroup)
                          }
                        >
                          <Plus className='h-4 w-4' />
                        </Button>
                        <Button
                          variant='ghost'
                          size='sm'
                          aria-label={t('Remove {{group}}', {
                            group: userGroupData.userGroup,
                          })}
                          onClick={() =>
                            handleUserGroupDelete(userGroupData.userGroup)
                          }
                        >
                          <Trash2 className='h-4 w-4' />
                        </Button>
                      </div>
                    </div>
                    <CollapsibleContent>
                      {userGroupData.overrides.length > 0 && (
                        <div className='border-t'>
                          <StaticDataTable
                            className='rounded-none border-0'
                            data={userGroupData.overrides}
                            getRowKey={(override) => override.targetGroup}
                            columns={[
                              {
                                id: 'target-group',
                                header: t('Billing group'),
                                cellClassName: 'font-medium',
                                cell: (override) => {
                                  const isUserManagementTarget =
                                    props.userManagementGroupSet.has(
                                      override.targetGroup
                                    )
                                  const isUnknownTarget =
                                    !isUserManagementTarget &&
                                    !props.allGroupNames.includes(
                                      override.targetGroup
                                    )
                                  return (
                                    <span className='inline-flex flex-wrap items-center gap-1.5'>
                                      <span
                                        className='max-w-48 truncate'
                                        title={override.targetGroup}
                                      >
                                        {override.targetGroup}
                                      </span>
                                      {isUserManagementTarget && (
                                        <StatusBadge
                                          variant='warning'
                                          copyable={false}
                                        >
                                          <AlertTriangle className='mr-1 h-3 w-3' />
                                          {t('User management only')}
                                        </StatusBadge>
                                      )}
                                      {isUnknownTarget && (
                                        <AlertTriangle
                                          className='text-destructive h-3.5 w-3.5'
                                          aria-label={t('Not in pricing table')}
                                        />
                                      )}
                                    </span>
                                  )
                                },
                              },
                              {
                                id: 'ratio',
                                header: t('Ratio'),
                                cell: (override) => {
                                  const baseRatio = baseRatioByName.get(
                                    override.targetGroup
                                  )
                                  return (
                                    <span className='inline-flex items-center gap-1.5'>
                                      {override.ratio}
                                      {baseRatio !== undefined &&
                                        baseRatio !== override.ratio && (
                                          <span className='text-muted-foreground text-xs'>
                                            {t('(instead of {{ratio}})', {
                                              ratio: baseRatio,
                                            })}
                                          </span>
                                        )}
                                    </span>
                                  )
                                },
                              },
                              {
                                id: 'actions',
                                header: t('Actions'),
                                className: 'text-right',
                                cellClassName: 'text-right',
                                cell: (override) => (
                                  <StaticRowActions
                                    editLabel={t('Edit')}
                                    deleteLabel={t('Delete')}
                                    menuLabel={t('Open menu')}
                                    onEdit={() =>
                                      handleOverrideEdit(
                                        userGroupData.userGroup,
                                        override
                                      )
                                    }
                                    onDelete={() =>
                                      handleOverrideDelete(
                                        userGroupData.userGroup,
                                        override.targetGroup
                                      )
                                    }
                                  />
                                ),
                              },
                            ]}
                          />
                        </div>
                      )}
                    </CollapsibleContent>
                  </div>
                </Collapsible>
              ))}
            </div>
          )}
        </div>
      </CardContent>

      {/* Add user group dialog */}
      <Dialog
        open={userGroupDialogOpen}
        onOpenChange={setUserGroupDialogOpen}
        title={t('Add user group')}
        description={t(
          'Create a new user group to configure ratio overrides for.'
        )}
        contentHeight='auto'
        bodyClassName='space-y-4'
        footer={
          <>
            <Button
              variant='outline'
              onClick={() => setUserGroupDialogOpen(false)}
            >
              {t('Cancel')}
            </Button>
            <Button onClick={handleUserGroupSave} disabled={!userGroupInput}>
              {t('Add')}
            </Button>
          </>
        }
      >
        <div className='space-y-4 py-4'>
          <div className='space-y-2'>
            <Label>{t('User group name')}</Label>
            <GroupNameSelect
              className='w-full'
              options={props.allGroupNames}
              value={userGroupInput}
              placeholder={t('Select a group')}
              onValueChange={setUserGroupInput}
            />
          </div>
        </div>
      </Dialog>

      <GroupOverrideDialog
        open={overrideDialogOpen}
        onOpenChange={setOverrideDialogOpen}
        onSave={handleOverrideSave}
        editData={overrideEditData}
        userGroup={overrideUserGroup}
        groupOptions={props.billingGroupNames}
        baseRatioByName={baseRatioByName}
      />
    </Card>
  )
}

type GroupOverrideDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  onSave: (targetGroup: string, ratio: number, oldTargetGroup?: string) => void
  editData: GroupOverride | null
  userGroup: string | null
  groupOptions: string[]
  baseRatioByName: Map<string, number>
}

function GroupOverrideDialog({
  open,
  onOpenChange,
  onSave,
  editData,
  userGroup,
  groupOptions,
  baseRatioByName,
}: GroupOverrideDialogProps) {
  const { t } = useTranslation()
  const [targetGroup, setTargetGroup] = useState<string | null>(null)
  const [ratio, setRatio] = useState('')

  useEffect(() => {
    if (!open) {
      setTargetGroup(null)
      setRatio('')
      return
    }

    setTargetGroup(editData?.targetGroup ?? null)
    setRatio(editData ? String(editData.ratio) : '')
  }, [editData, open])

  const baseRatio = targetGroup ? baseRatioByName.get(targetGroup) : undefined

  const handleSave = () => {
    if (!targetGroup || !ratio.trim()) return
    const parsedRatio = Number.parseFloat(ratio)
    if (Number.isNaN(parsedRatio)) return

    onSave(targetGroup, parsedRatio, editData?.targetGroup)
    setTargetGroup(null)
    setRatio('')
  }

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={editData ? t('Edit ratio override') : t('Add ratio override')}
      description={
        userGroup
          ? t(
              'Configure a custom ratio for "{{userGroup}}" users when using a specific token group.',
              { userGroup }
            )
          : t(
              'Configure a custom ratio for when users use a specific token group.'
            )
      }
      contentHeight='auto'
      bodyClassName='space-y-4'
      footer={
        <>
          <Button variant='outline' onClick={() => onOpenChange(false)}>
            {t('Cancel')}
          </Button>
          <Button onClick={handleSave}>
            {editData ? t('Update') : t('Add')}
          </Button>
        </>
      }
    >
      <div className='space-y-4 py-4'>
        <div className='space-y-2'>
          <Label>{t('Billing group')}</Label>
          <GroupNameSelect
            className='w-full'
            options={groupOptions}
            value={targetGroup}
            placeholder={t('Select a group')}
            onValueChange={setTargetGroup}
          />
          <p className='text-muted-foreground text-xs'>
            {t('The token group that will have a custom ratio')}
          </p>
        </div>
        <div className='space-y-2'>
          <Label>{t('Ratio')}</Label>
          <Input
            value={ratio}
            onChange={(e) => {
              const val = e.target.value
              if (val === '' || !Number.isNaN(Number.parseFloat(val))) {
                setRatio(val)
              }
            }}
            placeholder={baseRatio === undefined ? '0.9' : String(baseRatio)}
          />
          <p className='text-muted-foreground text-xs'>
            {baseRatio !== undefined
              ? t('(instead of {{ratio}})', { ratio: baseRatio })
              : t(
                  'Multiplier applied when {{userGroup}} uses {{targetGroup}}',
                  {
                    userGroup: userGroup || t('this user group'),
                    targetGroup: targetGroup || t('this token group'),
                  }
                )}
          </p>
        </div>
      </div>
    </Dialog>
  )
}

type GroupDetailSheetProps = {
  groupName: string | null
  onOpenChange: (open: boolean) => void
  registry: RegistryEntry[]
  topupGroupRatio: string
  userUsableGroups: string
  userManagementGroups: string
  groupGroupRatio: string
  autoGroups: string[]
  groupSpecialUsableGroup: string
}

type VisibilityRule = {
  userGroup: string
  visible: boolean
  description: string
}

function parseSpecialGroupKey(rawKey: string): {
  visible: boolean
  groupName: string
} {
  if (rawKey.startsWith('-:')) {
    return { visible: false, groupName: rawKey.slice(2) }
  }
  if (rawKey.startsWith('+:')) {
    return { visible: true, groupName: rawKey.slice(2) }
  }
  return { visible: true, groupName: rawKey }
}

function GroupDetailSheet(props: GroupDetailSheetProps) {
  const { t } = useTranslation()
  const name = props.groupName

  const detail = useMemo(() => {
    if (!name) return null

    const entry = props.registry.find((item) => item.name === name)
    const topupMap = parseRatioMap(props.topupGroupRatio)
    const usableMap = parseUsableMap(props.userUsableGroups)
    const userManagementMap = parseUsableMap(props.userManagementGroups)
    const overrideMap = parseNestedRatioMap(props.groupGroupRatio)
    const specialMap = safeJsonParse<Record<string, Record<string, string>>>(
      props.groupSpecialUsableGroup,
      { fallback: {}, silent: true }
    )
    const userManagementOnly =
      entry?.userManagementOnly ?? Object.hasOwn(userManagementMap, name)
    const description = userManagementOnly
      ? String(userManagementMap[name] ?? usableMap[name] ?? '')
      : String(usableMap[name] ?? '')

    // Overrides that apply when other user groups bill as this group
    const incomingOverrides: { userGroup: string; ratio: number }[] = []
    for (const [userGroup, overrides] of Object.entries(overrideMap)) {
      if (Object.hasOwn(overrides, name)) {
        incomingOverrides.push({ userGroup, ratio: overrides[name] })
      }
    }

    // Overrides that apply when users of this group bill as other groups
    const outgoingOverrides = Object.entries(overrideMap[name] ?? {}).map(
      ([targetGroup, ratio]) => ({ targetGroup, ratio })
    )

    // Visibility rules targeting this group
    const visibilityRules: VisibilityRule[] = []
    for (const [userGroup, inner] of Object.entries(specialMap)) {
      if (typeof inner !== 'object' || inner === null) continue
      for (const [rawKey, desc] of Object.entries(inner)) {
        const parsed = parseSpecialGroupKey(rawKey)
        if (parsed.groupName !== name) continue
        visibilityRules.push({
          userGroup,
          visible: parsed.visible,
          description: typeof desc === 'string' ? desc : '',
        })
      }
    }

    const autoIndex = props.autoGroups.indexOf(name)

    const effectiveBillingMap = new Map<string, string>(
      Object.entries(usableMap)
    )
    const groupSpecialRules = specialMap[name]
    if (typeof groupSpecialRules === 'object' && groupSpecialRules !== null) {
      for (const [rawKey, desc] of Object.entries(groupSpecialRules)) {
        const parsed = parseSpecialGroupKey(rawKey)
        if (!parsed.groupName) continue
        if (!parsed.visible) {
          effectiveBillingMap.delete(parsed.groupName)
        } else {
          effectiveBillingMap.set(
            parsed.groupName,
            typeof desc === 'string' ? desc : ''
          )
        }
      }
    }
    for (const groupKey of effectiveBillingMap.keys()) {
      if (Object.hasOwn(userManagementMap, groupKey)) {
        effectiveBillingMap.delete(groupKey)
      }
    }
    const effectiveBillingGroups = [...effectiveBillingMap.entries()].map(
      ([group, desc]) => ({
        group,
        description: desc,
      })
    )

    return {
      ratio: entry?.ratio,
      topupRatio: Object.hasOwn(topupMap, name) ? String(topupMap[name]) : null,
      selectable: Object.hasOwn(usableMap, name),
      userManagementOnly,
      description,
      effectiveBillingGroups,
      incomingOverrides,
      outgoingOverrides,
      visibilityRules,
      autoIndex,
    }
  }, [
    name,
    props.registry,
    props.topupGroupRatio,
    props.userUsableGroups,
    props.userManagementGroups,
    props.groupGroupRatio,
    props.autoGroups,
    props.groupSpecialUsableGroup,
  ])

  return (
    <Sheet open={name !== null} onOpenChange={props.onOpenChange}>
      <SheetContent
        side='right'
        className={sideDrawerContentClassName('sm:max-w-lg')}
      >
        <SheetHeader className={sideDrawerHeaderClassName()}>
          <SheetTitle>
            {t('Group details')}
            {name ? `: ${name}` : ''}
          </SheetTitle>
          <SheetDescription>
            {t('Everything configured for this group, in one place.')}
          </SheetDescription>
        </SheetHeader>

        {detail && (
          <div className={sideDrawerFormClassName('gap-5')}>
            <section className='space-y-2'>
              <h3 className='text-sm font-semibold'>{t('Overview')}</h3>
              {detail.userManagementOnly && (
                <p className='text-muted-foreground text-sm leading-6'>
                  {t(
                    'This group is used for user management only and is excluded from channel assignment, API key billing, auto groups, and Model Square pricing.'
                  )}
                </p>
              )}
              <dl className='space-y-1.5 text-sm'>
                <div className='flex justify-between'>
                  <dt className='text-muted-foreground'>{t('Role')}</dt>
                  <dd>
                    <StatusBadge
                      variant={detail.userManagementOnly ? 'info' : 'neutral'}
                      copyable={false}
                    >
                      {detail.userManagementOnly
                        ? t('User management only')
                        : t('Billing group')}
                    </StatusBadge>
                  </dd>
                </div>
                {!detail.userManagementOnly && (
                  <div className='flex justify-between'>
                    <dt className='text-muted-foreground'>{t('Ratio')}</dt>
                    <dd className='font-medium'>{detail.ratio ?? '-'}</dd>
                  </div>
                )}
                <div className='flex justify-between'>
                  <dt className='text-muted-foreground'>{t('Top-up ratio')}</dt>
                  <dd className='font-medium'>
                    {detail.topupRatio ?? t('Not set')}
                  </dd>
                </div>
                {!detail.userManagementOnly && (
                  <div className='flex justify-between'>
                    <dt className='text-muted-foreground'>
                      {t('User selectable')}
                    </dt>
                    <dd className='font-medium'>
                      {detail.selectable ? t('Yes') : t('No')}
                    </dd>
                  </div>
                )}
                {(detail.userManagementOnly || detail.selectable) &&
                  detail.description && (
                    <div className='flex justify-between gap-4'>
                      <dt className='text-muted-foreground'>
                        {t('Description')}
                      </dt>
                      <dd className='text-right font-medium'>
                        {detail.description}
                      </dd>
                    </div>
                  )}
                {!detail.userManagementOnly && (
                  <div className='flex justify-between gap-4'>
                    <dt className='text-muted-foreground'>
                      {t('Auto group order')}
                    </dt>
                    <dd className='font-medium'>
                      {detail.autoIndex >= 0
                        ? t('Position {{position}}', {
                            position: detail.autoIndex + 1,
                          })
                        : t('Not included')}
                    </dd>
                  </div>
                )}
              </dl>
            </section>

            {detail.userManagementOnly && (
              <section className='space-y-2'>
                <h3 className='text-sm font-semibold'>
                  {t('Effective billing groups')}
                </h3>
                {detail.effectiveBillingGroups.length === 0 ? (
                  <p className='text-muted-foreground text-sm'>{t('None')}</p>
                ) : (
                  <ul className='flat-rows text-sm'>
                    {detail.effectiveBillingGroups.map((item) => (
                      <li
                        key={item.group}
                        className='flex items-center justify-between gap-4'
                      >
                        <span className='font-medium'>{item.group}</span>
                        {item.description && (
                          <span className='text-muted-foreground truncate text-right'>
                            {item.description}
                          </span>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            )}

            {(!detail.userManagementOnly ||
              detail.incomingOverrides.length > 0) && (
              <section className='space-y-2'>
                <h3 className='text-sm font-semibold'>
                  {t('Ratio overrides when billed as this group')}
                </h3>
                {detail.incomingOverrides.length === 0 ? (
                  <p className='text-muted-foreground text-sm'>{t('None')}</p>
                ) : (
                  <ul className='flat-rows text-sm'>
                    {detail.incomingOverrides.map((item) => (
                      <li key={item.userGroup} className='flex justify-between'>
                        <span>
                          {t('Users in {{group}}', { group: item.userGroup })}
                        </span>
                        <span className='font-medium'>{item.ratio}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            )}

            <section className='space-y-2'>
              <h3 className='text-sm font-semibold'>
                {t('Ratio overrides for users of this group')}
              </h3>
              {detail.outgoingOverrides.length === 0 ? (
                <p className='text-muted-foreground text-sm'>{t('None')}</p>
              ) : (
                <ul className='flat-rows text-sm'>
                  {detail.outgoingOverrides.map((item) => (
                    <li key={item.targetGroup} className='flex justify-between'>
                      <span>
                        {t('When billed as {{group}}', {
                          group: item.targetGroup,
                        })}
                      </span>
                      <span className='font-medium'>{item.ratio}</span>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            {(!detail.userManagementOnly ||
              detail.visibilityRules.length > 0) && (
              <section className='space-y-2'>
                <h3 className='text-sm font-semibold'>
                  {t('Special visibility rules')}
                </h3>
                {detail.visibilityRules.length === 0 ? (
                  <p className='text-muted-foreground text-sm'>{t('None')}</p>
                ) : (
                  <ul className='flat-rows text-sm'>
                    {detail.visibilityRules.map((rule) => (
                      <li
                        key={`${rule.userGroup}-${rule.visible}`}
                        className='flex items-center justify-between'
                      >
                        <span>
                          {rule.visible
                            ? t('Extra visible to {{group}}', {
                                group: rule.userGroup,
                              })
                            : t('Hidden from {{group}}', {
                                group: rule.userGroup,
                              })}
                        </span>
                        <StatusBadge
                          variant={rule.visible ? 'info' : 'danger'}
                          copyable={false}
                        >
                          {rule.visible ? t('Visible') : t('Hidden')}
                        </StatusBadge>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            )}
          </div>
        )}
      </SheetContent>
    </Sheet>
  )
}
