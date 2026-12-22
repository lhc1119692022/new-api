import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Loader2,
  RefreshCw,
  Trash2,
} from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Dialog } from '@/components/dialog'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Combobox } from '@/components/ui/combobox'
import { Input } from '@/components/ui/input'
import { useConfiguredGroupOrder } from '@/hooks/use-group-order'
import { toIntlLocale } from '@/i18n/languages'
import { formatNumber } from '@/lib/format'
import { sortGroupNamesByOrder } from '@/lib/group-order'
import { getServerMessage } from '@/lib/server-error-message'

import type {
  GroupRenameImpact,
  GroupRenameMapping,
  GroupSettingsSaveImpact,
} from '../types'
import {
  analyzeGroupRows,
  serializeGroupPricingRows,
  type GroupPricingRow,
} from './group-pricing-rows'

const JSON_SKIP_SYNC_VALUE = '__no_sync__'
const TYPING_PREVIEW_DEBOUNCE_MS = 250

export type GroupSaveConfirmDialogProps = {
  open: boolean
  mode: 'visual' | 'json'
  initialRows: readonly GroupPricingRow[]
  jsonRemovedGroups?: readonly string[]
  jsonAddedGroups?: readonly string[]
  onOpenChange: (open: boolean) => void
  onPreview?: (
    resolvedRows: GroupPricingRow[] | null,
    renames: GroupRenameMapping[]
  ) => Promise<GroupSettingsSaveImpact>
  onConfirm: (
    resolvedRows: GroupPricingRow[] | null,
    renames: GroupRenameMapping[]
  ) => Promise<void>
}

function buildInitialConflictIds(rows: readonly GroupPricingRow[]): string[] {
  const analysis = analyzeGroupRows(rows)
  const ids = new Set<string>(analysis.invalidRowMap.keys())
  for (const group of analysis.duplicateGroups) {
    for (const row of group.rows) {
      ids.add(row._id)
    }
  }
  return [...ids]
}

function buildInitialJsonMappings(
  removedGroups: readonly string[],
  addedGroups: readonly string[]
): Record<string, string> {
  const result: Record<string, string> = {}
  for (const oldName of removedGroups) {
    result[oldName] = ''
  }
  if (removedGroups.length === 1 && addedGroups.length === 1) {
    result[removedGroups[0]] = addedGroups[0]
  }
  return result
}

export function GroupSaveConfirmDialog(props: GroupSaveConfirmDialogProps) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const configuredGroupOrder = useConfiguredGroupOrder()
  const [draftRows, setDraftRows] = useState<GroupPricingRow[]>([])
  const [trackedConflictIds, setTrackedConflictIds] = useState<string[]>([])
  const [syncEnabledByOld, setSyncEnabledByOld] = useState<
    Record<string, boolean>
  >({})
  const [jsonTargetByOld, setJsonTargetByOld] = useState<
    Record<string, string>
  >({})
  const [previewImpact, setPreviewImpact] =
    useState<GroupSettingsSaveImpact | null>(null)
  const [previewSignature, setPreviewSignature] = useState<string | null>(null)
  const [previewError, setPreviewError] = useState<string | null>(null)
  const [confirmError, setConfirmError] = useState<string | null>(null)
  const [isPreviewing, setIsPreviewing] = useState(false)
  const [isConfirming, setIsConfirming] = useState(false)
  const [retryNonce, setRetryNonce] = useState(0)

  const previewSeqRef = useRef(0)
  const debounceNextPreviewRef = useRef(false)
  const wasOpenRef = useRef(false)
  const onPreview = props.onPreview

  useEffect(() => {
    if (!props.open) {
      wasOpenRef.current = false
      return
    }
    if (wasOpenRef.current) return
    wasOpenRef.current = true
    const clonedRows = props.initialRows.map((row) => ({ ...row }))
    const initialAnalysis = analyzeGroupRows(clonedRows)
    const nextSync: Record<string, boolean> = {}
    for (const rename of initialAnalysis.renames) {
      nextSync[rename.oldName] = true
    }
    setDraftRows(clonedRows)
    setTrackedConflictIds(buildInitialConflictIds(clonedRows))
    setSyncEnabledByOld(nextSync)
    setJsonTargetByOld(
      buildInitialJsonMappings(
        props.jsonRemovedGroups ?? [],
        props.jsonAddedGroups ?? []
      )
    )
    setPreviewImpact(null)
    setPreviewSignature(null)
    setPreviewError(null)
    setConfirmError(null)
    setIsPreviewing(false)
    setIsConfirming(false)
    debounceNextPreviewRef.current = false
    previewSeqRef.current += 1
  }, [
    props.open,
    props.initialRows,
    props.jsonRemovedGroups,
    props.jsonAddedGroups,
  ])

  const analysis = useMemo(() => analyzeGroupRows(draftRows), [draftRows])

  const visibleConflictRows = useMemo(() => {
    if (props.mode !== 'visual') return []
    const activeIds = new Set<string>(trackedConflictIds)
    for (const id of analysis.invalidRowMap.keys()) {
      activeIds.add(id)
    }
    for (const group of analysis.duplicateGroups) {
      for (const row of group.rows) {
        activeIds.add(row._id)
      }
    }
    return draftRows.filter((row) => activeIds.has(row._id))
  }, [props.mode, trackedConflictIds, analysis, draftRows])

  const billingRowCount = useMemo(
    () =>
      draftRows.filter(
        (row) =>
          !row.userManagementOnly &&
          row.name.trim() !== '' &&
          row.name.trim() !== 'auto'
      ).length,
    [draftRows]
  )

  const hasUnresolvedIssues = props.mode === 'visual' && analysis.hasIssues

  const validRenames = useMemo(
    () =>
      analysis.renames.filter(
        (item) =>
          !analysis.invalidRowMap.has(item.rowId) &&
          !analysis.duplicateNameSet.has(item.newName)
      ),
    [analysis]
  )

  const enabledRenameCount = useMemo(
    () =>
      validRenames.filter((item) => syncEnabledByOld[item.oldName] !== false)
        .length,
    [validRenames, syncEnabledByOld]
  )

  const activeRenames = useMemo<GroupRenameMapping[]>(() => {
    if (hasUnresolvedIssues) return []
    if (props.mode === 'json') {
      const result: GroupRenameMapping[] = []
      for (const oldName of props.jsonRemovedGroups ?? []) {
        const target = (jsonTargetByOld[oldName] ?? '').trim()
        if (target && target !== oldName) {
          result.push({ old_name: oldName, new_name: target })
        }
      }
      return result
    }
    return validRenames
      .filter((item) => syncEnabledByOld[item.oldName] !== false)
      .map((item) => ({ old_name: item.oldName, new_name: item.newName }))
  }, [
    hasUnresolvedIssues,
    props.mode,
    props.jsonRemovedGroups,
    jsonTargetByOld,
    validRenames,
    syncEnabledByOld,
  ])

  const requestSignature = useMemo(() => {
    const rowPayload =
      props.mode === 'visual' ? serializeGroupPricingRows(draftRows) : null
    return JSON.stringify({ rows: rowPayload, renames: activeRenames })
  }, [props.mode, draftRows, activeRenames])

  const runPreview = useCallback(
    async (
      rowsSnapshot: GroupPricingRow[] | null,
      renamesSnapshot: GroupRenameMapping[],
      signature: string
    ) => {
      if (!onPreview) return
      const seq = previewSeqRef.current + 1
      previewSeqRef.current = seq
      setIsPreviewing(true)
      setPreviewError(null)
      try {
        const impact = await onPreview(rowsSnapshot, renamesSnapshot)
        if (previewSeqRef.current !== seq) return
        setPreviewImpact(impact)
        setPreviewSignature(signature)
      } catch (error) {
        if (previewSeqRef.current !== seq) return
        setPreviewImpact(null)
        setPreviewSignature(null)
        setPreviewError(
          getServerMessage(error) || t('Failed to check group rename impact')
        )
      } finally {
        if (previewSeqRef.current === seq) {
          setIsPreviewing(false)
        }
      }
    },
    [onPreview, t]
  )

  useEffect(() => {
    if (!props.open) return
    if (hasUnresolvedIssues || activeRenames.length === 0 || !onPreview) {
      previewSeqRef.current += 1
      setPreviewImpact(null)
      setPreviewSignature(null)
      setPreviewError(null)
      setIsPreviewing(false)
      return
    }
    const delay = debounceNextPreviewRef.current
      ? TYPING_PREVIEW_DEBOUNCE_MS
      : 0
    debounceNextPreviewRef.current = false
    const rowsArg = props.mode === 'visual' ? draftRows : null
    const timer = window.setTimeout(() => {
      void runPreview(rowsArg, activeRenames, requestSignature)
    }, delay)
    return () => {
      window.clearTimeout(timer)
    }
  }, [
    props.open,
    props.mode,
    hasUnresolvedIssues,
    activeRenames,
    draftRows,
    requestSignature,
    onPreview,
    runPreview,
    retryNonce,
  ])

  const previewByOldName = useMemo(() => {
    const map = new Map<string, GroupRenameImpact>()
    if (!previewImpact) return map
    for (const entry of previewImpact.renames) {
      map.set(entry.old_name, entry)
    }
    return map
  }, [previewImpact])

  const previewMatchesCurrent =
    previewImpact !== null && previewSignature === requestSignature

  const handleRowNameChange = (rowId: string, nextName: string) => {
    debounceNextPreviewRef.current = true
    setConfirmError(null)
    setDraftRows((current) =>
      current.map((row) =>
        row._id === rowId ? { ...row, name: nextName } : row
      )
    )
  }

  const handleRemoveConflictRow = (rowId: string) => {
    debounceNextPreviewRef.current = false
    setConfirmError(null)
    setDraftRows((current) => current.filter((row) => row._id !== rowId))
  }

  const handleToggleSync = (oldName: string, checked: boolean) => {
    debounceNextPreviewRef.current = false
    setConfirmError(null)
    setSyncEnabledByOld((current) => ({ ...current, [oldName]: checked }))
  }

  const handleJsonMappingChange = (oldName: string, value: string) => {
    debounceNextPreviewRef.current = false
    setConfirmError(null)
    const target = value === JSON_SKIP_SYNC_VALUE ? '' : value
    setJsonTargetByOld((current) => ({ ...current, [oldName]: target }))
  }

  const handleConfirm = async () => {
    if (hasUnresolvedIssues || isPreviewing || isConfirming) return
    if (
      activeRenames.length > 0 &&
      onPreview &&
      (!previewMatchesCurrent || Boolean(previewError))
    ) {
      return
    }
    setConfirmError(null)
    setIsConfirming(true)
    try {
      await props.onConfirm(
        props.mode === 'visual' ? draftRows : null,
        activeRenames
      )
      props.onOpenChange(false)
    } catch (error) {
      setConfirmError(getServerMessage(error) || t('Failed to update setting'))
    } finally {
      setIsConfirming(false)
    }
  }

  const isBusy = isConfirming
  const confirmDisabled =
    isConfirming ||
    isPreviewing ||
    hasUnresolvedIssues ||
    (activeRenames.length > 0 &&
      Boolean(onPreview) &&
      (!previewMatchesCurrent || Boolean(previewError)))

  let confirmLabel = t('Confirm & save')
  if (isConfirming) {
    confirmLabel = t('Saving...')
  } else if (activeRenames.length > 0) {
    confirmLabel = t('Confirm & sync all')
  }

  const dialogDescription =
    visibleConflictRows.length > 0
      ? t(
          'Resolve duplicate or invalid group names below, then confirm to save and sync all references globally.'
        )
      : t(
          'Review the renamed groups and their global impact. Confirming will atomically sync channels, routing abilities, users, tokens, subscriptions, model group pricing, and related settings.'
        )

  const usedJsonTargets = useMemo(() => {
    const set = new Set<string>()
    for (const target of Object.values(jsonTargetByOld)) {
      if (target) set.add(target)
    }
    return set
  }, [jsonTargetByOld])

  return (
    <Dialog
      open={props.open}
      onOpenChange={(open) => {
        if (!isBusy) props.onOpenChange(open)
      }}
      title={t('Confirm group name changes')}
      description={dialogDescription}
      footer={
        <div className='flex items-center justify-end gap-2'>
          <Button
            type='button'
            variant='outline'
            disabled={isBusy}
            onClick={() => props.onOpenChange(false)}
          >
            {t('Cancel')}
          </Button>
          <Button
            type='button'
            disabled={confirmDisabled}
            onClick={() => void handleConfirm()}
          >
            {confirmLabel}
          </Button>
        </div>
      }
    >
      <div className='space-y-4'>
        {visibleConflictRows.length > 0 ? (
          <section className='space-y-2.5'>
            <div className='flex items-center justify-between gap-2'>
              <h3 className='text-sm font-medium'>
                {t('Group name conflicts')}
              </h3>
              {hasUnresolvedIssues ? (
                <Badge variant='destructive'>{t('Action required')}</Badge>
              ) : (
                <Badge variant='secondary'>{t('Resolved')}</Badge>
              )}
            </div>
            <p className='text-muted-foreground text-xs'>
              {t(
                'Edit names directly (for example, add a suffix) or remove redundant rows before saving.'
              )}
            </p>
            <div className='flat-rows'>
              {visibleConflictRows.map((row) => {
                const trimmed = row.name.trim()
                const validationKey = analysis.invalidRowMap.get(row._id)
                const isDuplicate =
                  trimmed !== '' && analysis.duplicateNameSet.has(trimmed)
                const isProtectedDefault = row.isProtectedDefault === true
                const isOnlyBilling =
                  !row.userManagementOnly &&
                  trimmed !== '' &&
                  trimmed !== 'auto' &&
                  billingRowCount <= 1
                const cannotDelete = isProtectedDefault || isOnlyBilling

                let statusNode = (
                  <span className='text-muted-foreground inline-flex items-center gap-1 text-xs'>
                    <CheckCircle2
                      className='h-3.5 w-3.5 text-emerald-600'
                      aria-hidden='true'
                    />
                    {t('Resolved')}
                  </span>
                )
                if (validationKey) {
                  statusNode = (
                    <span className='text-destructive text-xs'>
                      {t(validationKey)}
                    </span>
                  )
                } else if (isDuplicate) {
                  statusNode = (
                    <span className='text-destructive text-xs'>
                      {t('Duplicate group name')}
                    </span>
                  )
                }

                return (
                  <div key={row._id} className='space-y-2'>
                    <div className='flex flex-wrap items-center justify-between gap-2 text-xs'>
                      <div className='flex flex-wrap items-center gap-1.5'>
                        {row.originalName ? (
                          <Badge variant='outline'>
                            {t('Existing: {{name}}', {
                              name: row.originalName,
                            })}
                          </Badge>
                        ) : (
                          <Badge variant='secondary'>{t('New group')}</Badge>
                        )}
                        <span className='text-muted-foreground'>
                          {row.userManagementOnly
                            ? t('User management only')
                            : `${t('Ratio')}: ${row.ratio}`}
                          {row.description ? ` · ${row.description}` : ''}
                        </span>
                      </div>
                      {statusNode}
                    </div>
                    <div className='flex items-center gap-2'>
                      <Input
                        value={row.name}
                        disabled={isBusy || isProtectedDefault}
                        aria-label={t('Resolve group name')}
                        aria-invalid={Boolean(validationKey) || isDuplicate}
                        onChange={(event) =>
                          handleRowNameChange(row._id, event.target.value)
                        }
                      />
                      <Button
                        type='button'
                        variant='ghost'
                        size='sm'
                        disabled={isBusy || cannotDelete}
                        aria-label={t('Remove row')}
                        onClick={() => handleRemoveConflictRow(row._id)}
                      >
                        <Trash2 className='h-4 w-4' aria-hidden='true' />
                      </Button>
                    </div>
                  </div>
                )
              })}
            </div>
          </section>
        ) : null}

        {props.mode === 'visual' && validRenames.length > 0 ? (
          <section className='space-y-2.5'>
            <div className='flex items-center justify-between gap-2'>
              <h3 className='text-sm font-medium'>
                {t('Global name alignment')}
              </h3>
              <Badge variant='secondary'>
                {formatNumber(enabledRenameCount, locale)} /{' '}
                {formatNumber(validRenames.length, locale)}
              </Badge>
            </div>
            <div className='flat-rows'>
              {validRenames.map((rename) => {
                const syncEnabled = syncEnabledByOld[rename.oldName] !== false
                const itemImpact = previewByOldName.get(rename.oldName)
                return (
                  <div key={rename.rowId} className='space-y-1.5'>
                    <div className='flex flex-wrap items-center justify-between gap-2'>
                      <label className='flex cursor-pointer items-center gap-2.5 text-sm'>
                        <Checkbox
                          checked={syncEnabled}
                          disabled={isBusy}
                          onCheckedChange={(checked) =>
                            handleToggleSync(rename.oldName, checked === true)
                          }
                          aria-label={t(
                            'Sync references globally for {{name}}',
                            {
                              name: rename.oldName,
                            }
                          )}
                        />
                        <span className='flex flex-wrap items-center gap-1.5 font-mono text-xs sm:text-sm'>
                          <span>{rename.oldName}</span>
                          <ArrowRight
                            className='text-muted-foreground h-3.5 w-3.5 shrink-0'
                            aria-hidden='true'
                          />
                          <span className='font-semibold'>
                            {rename.newName}
                          </span>
                        </span>
                      </label>
                      <Badge variant={syncEnabled ? 'secondary' : 'outline'}>
                        {syncEnabled
                          ? t('Sync globally')
                          : t('Replace without sync')}
                      </Badge>
                    </div>
                    {syncEnabled && itemImpact && previewMatchesCurrent ? (
                      <p className='text-muted-foreground pl-7 text-xs tabular-nums'>
                        {t(
                          '{{channels}} channels · {{users}} users · {{tokens}} tokens · {{subscriptions}} subscriptions · {{prices}} model prices',
                          {
                            channels: formatNumber(itemImpact.channels, locale),
                            users: formatNumber(itemImpact.users, locale),
                            tokens: formatNumber(itemImpact.tokens, locale),
                            subscriptions: formatNumber(
                              itemImpact.subscriptions,
                              locale
                            ),
                            prices: formatNumber(
                              itemImpact.model_group_prices,
                              locale
                            ),
                          }
                        )}
                      </p>
                    ) : null}
                  </div>
                )
              })}
            </div>
          </section>
        ) : null}

        {props.mode === 'json' && (props.jsonRemovedGroups?.length ?? 0) > 0 ? (
          <section className='space-y-2.5'>
            <h3 className='text-sm font-medium'>
              {t('Global name alignment')}
            </h3>
            <p className='text-muted-foreground text-xs'>
              {t(
                'Match removed group names to newly added names if you want their channels, users, tokens, and model prices migrated automatically.'
              )}
            </p>
            <div className='flat-rows'>
              {(props.jsonRemovedGroups ?? []).map((oldName) => {
                const selected = jsonTargetByOld[oldName] ?? ''
                const options = [
                  {
                    value: JSON_SKIP_SYNC_VALUE,
                    label: t('Do not sync (delete old group)'),
                  },
                  ...sortGroupNamesByOrder(
                    (props.jsonAddedGroups ?? []).filter(
                      (candidate) =>
                        candidate === selected ||
                        !usedJsonTargets.has(candidate)
                    ),
                    configuredGroupOrder
                  ).map((candidate) => ({
                    value: candidate,
                    label: candidate,
                  })),
                ]
                return (
                  <div
                    key={oldName}
                    className='flex flex-wrap items-center justify-between gap-2'
                  >
                    <div className='flex items-center gap-2 font-mono text-sm'>
                      <span>{oldName}</span>
                      <ArrowRight
                        className='text-muted-foreground h-3.5 w-3.5 shrink-0'
                        aria-hidden='true'
                      />
                    </div>
                    <Combobox
                      options={options}
                      value={selected || JSON_SKIP_SYNC_VALUE}
                      onValueChange={(value) => {
                        if (value) handleJsonMappingChange(oldName, value)
                      }}
                      className='w-64'
                      placeholder={t('Select target group')}
                      aria-label={t('Target group for {{name}}', {
                        name: oldName,
                      })}
                    />
                  </div>
                )
              })}
            </div>
          </section>
        ) : null}

        {!hasUnresolvedIssues && activeRenames.length > 0 && isPreviewing ? (
          <div className='flat-section text-muted-foreground flex items-center gap-2 text-xs'>
            <Loader2 className='h-3.5 w-3.5 animate-spin' aria-hidden='true' />
            <span>{t('Checking global impact...')}</span>
          </div>
        ) : null}

        {!hasUnresolvedIssues && previewError ? (
          <Alert variant='destructive'>
            <AlertTriangle className='h-4 w-4' aria-hidden='true' />
            <AlertDescription className='flex flex-wrap items-center justify-between gap-2'>
              <span>{previewError}</span>
              <Button
                type='button'
                variant='outline'
                size='sm'
                disabled={isPreviewing || isBusy}
                onClick={() => setRetryNonce((n) => n + 1)}
              >
                <RefreshCw className='mr-1.5 h-3.5 w-3.5' aria-hidden='true' />
                {t('Retry check')}
              </Button>
            </AlertDescription>
          </Alert>
        ) : null}

        {!hasUnresolvedIssues &&
        activeRenames.length > 0 &&
        previewMatchesCurrent &&
        previewImpact ? (
          <div className='flat-section space-y-2.5 text-xs'>
            <div className='flex items-center justify-between gap-2'>
              <span className='font-medium'>{t('Impact preview')}</span>
              <Badge variant='secondary'>
                {t('{{count}} group renames', {
                  count: formatNumber(previewImpact.renames.length, locale),
                })}
              </Badge>
            </div>
            <dl className='grid grid-cols-2 gap-x-4 gap-y-1.5 sm:grid-cols-3'>
              <div className='flex items-center justify-between gap-2'>
                <dt className='text-muted-foreground'>
                  {t('Affected channels')}
                </dt>
                <dd className='font-mono font-medium tabular-nums'>
                  {formatNumber(previewImpact.total_channels, locale)}
                </dd>
              </div>
              <div className='flex items-center justify-between gap-2'>
                <dt className='text-muted-foreground'>{t('Affected users')}</dt>
                <dd className='font-mono font-medium tabular-nums'>
                  {formatNumber(previewImpact.total_users, locale)}
                </dd>
              </div>
              <div className='flex items-center justify-between gap-2'>
                <dt className='text-muted-foreground'>
                  {t('Affected tokens')}
                </dt>
                <dd className='font-mono font-medium tabular-nums'>
                  {formatNumber(previewImpact.total_tokens, locale)}
                </dd>
              </div>
              <div className='flex items-center justify-between gap-2'>
                <dt className='text-muted-foreground'>
                  {t('Affected subscriptions')}
                </dt>
                <dd className='font-mono font-medium tabular-nums'>
                  {formatNumber(previewImpact.total_subscriptions, locale)}
                </dd>
              </div>
              <div className='flex items-center justify-between gap-2'>
                <dt className='text-muted-foreground'>
                  {t('Model group prices')}
                </dt>
                <dd className='font-mono font-medium tabular-nums'>
                  {formatNumber(previewImpact.total_model_group_prices, locale)}
                </dd>
              </div>
              <div className='flex items-center justify-between gap-2'>
                <dt className='text-muted-foreground'>
                  {t('Updated settings')}
                </dt>
                <dd className='font-mono font-medium tabular-nums'>
                  {formatNumber(previewImpact.updated_options.length, locale)}
                </dd>
              </div>
            </dl>
          </div>
        ) : null}

        {!hasUnresolvedIssues && activeRenames.length === 0 ? (
          <div className='flat-section flex items-center gap-2 text-xs'>
            <CheckCircle2
              className='h-4 w-4 shrink-0 text-emerald-600'
              aria-hidden='true'
            />
            <span>{t('All group names are valid and ready to save.')}</span>
          </div>
        ) : null}

        {confirmError ? (
          <Alert variant='destructive'>
            <AlertTriangle className='h-4 w-4' aria-hidden='true' />
            <AlertDescription>{confirmError}</AlertDescription>
          </Alert>
        ) : null}
      </div>
    </Dialog>
  )
}
