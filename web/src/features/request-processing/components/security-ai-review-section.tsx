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
import {
  CheckCircle2,
  ExternalLink,
  PlugZap,
  RefreshCw,
  Trash2,
} from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { StatusBadge } from '@/components/status-badge'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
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
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { toIntlLocale } from '@/i18n/languages'
import { formatNumber } from '@/lib/format'
import { handleServerError } from '@/lib/handle-server-error'
import { cn } from '@/lib/utils'

import {
  clearSecurityGuardRecords,
  listSecurityGuardRecords,
  SECURITY_GUARD_RECORDS_KEY,
} from '../api'
import type {
  SecurityAIProtocol,
  SecurityAIReviewConfig,
  SecurityFailureStrategy,
  SecurityGuardStats,
  SecurityLexiconSummary,
  SecurityLexiconSyncState,
  SecurityReasoningEffort,
  SecurityGuardTestResult,
  SecurityTaskType,
} from '../types'

const TASK_TYPE_LABEL_KEYS: Record<SecurityTaskType, string> = {
  image: 'Image',
  video: 'Video',
  text: 'Text',
  audio: 'Audio',
  other: 'Other',
}

type SecurityAIReviewSectionProps = {
  aiConfig: SecurityAIReviewConfig
  lexicon: SecurityLexiconSummary
  lexiconSync: SecurityLexiconSyncState
  stats: SecurityGuardStats
  saving: boolean
  syncing: boolean
  clearingCache: boolean
  testing: boolean
  testResult: SecurityGuardTestResult | null
  onToggleEnabled: (enabled: boolean) => void
  onSaveAI: (next: SecurityAIReviewConfig) => void
  onSyncLexicon: () => void
  onClearCache: () => void
  onTestAI: (candidate: SecurityAIReviewConfig) => void
}

function formatRecordTime(ts: number, locale?: string) {
  if (!ts) return '-'
  return new Date(ts * 1000).toLocaleString(locale)
}

export function SecurityAIReviewSection(props: SecurityAIReviewSectionProps) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const queryClient = useQueryClient()

  const [form, setForm] = useState<SecurityAIReviewConfig>(props.aiConfig)
  const [lastSynced, setLastSynced] = useState(props.aiConfig)
  if (props.aiConfig !== lastSynced) {
    setLastSynced(props.aiConfig)
    setForm(props.aiConfig)
  }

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

  const updateField = <K extends keyof SecurityAIReviewConfig>(
    key: K,
    value: SecurityAIReviewConfig[K]
  ) => {
    setForm((current) => ({ ...current, [key]: value }))
  }

  const syncedVersion = props.lexiconSync.version || props.lexicon.version
  const syncedCount =
    props.lexiconSync.synced_word_count || props.lexicon.active_words
  const records = recordsQuery.data?.items ?? []
  const blockCount =
    recordsQuery.data?.block_count ?? props.stats.recent_block_count
  const allCount = recordsQuery.data?.all_count ?? props.stats.recent_all_count

  return (
    <>
      <Card className='gap-0 overflow-hidden py-0'>
        <div className='space-y-3 border-b px-4 py-3 sm:px-5'>
          <div className='flex flex-wrap items-center justify-between gap-3'>
            <div className='flex min-w-0 flex-wrap items-center gap-2'>
              <StatusBadge
                showDot
                copyable={false}
                variant={props.aiConfig.enabled ? 'success' : 'neutral'}
                label={
                  props.aiConfig.enabled
                    ? t('AI semantic review running')
                    : t('AI semantic review disabled')
                }
                className={cn(
                  'rounded-full border px-2.5 py-1 text-xs',
                  props.aiConfig.enabled
                    ? 'border-success/30 bg-success/10'
                    : 'border-border bg-muted/50'
                )}
              />
              <span className='text-sm font-semibold'>
                {t('Anti-bypass LLM review')}
              </span>
              <span className='text-muted-foreground font-mono text-xs tabular-nums'>
                {t('Synced {{count}} terms (ver {{version}})', {
                  count: syncedCount,
                  version: syncedVersion,
                })}
              </span>
              {props.lexicon.needs_sync && (
                <Badge variant='warning'>{t('Sync needed')}</Badge>
              )}
            </div>

            <div className='flex flex-wrap items-center gap-2'>
              <Button
                type='button'
                variant='outline'
                size='sm'
                disabled={props.syncing}
                onClick={props.onSyncLexicon}
              >
                {props.syncing ? (
                  <Spinner aria-hidden='true' />
                ) : (
                  <RefreshCw aria-hidden='true' className='size-3.5' />
                )}
                {t('Sync lexicon')}
              </Button>
              <Button
                type='button'
                variant='outline'
                size='sm'
                disabled={props.clearingCache}
                onClick={props.onClearCache}
              >
                {t('Clear cache ({{count}})', {
                  count: props.stats.result_cache_entries,
                })}
              </Button>
              <Button
                type='button'
                variant='outline'
                size='sm'
                disabled={props.testing}
                onClick={() => props.onTestAI(form)}
              >
                {props.testing ? (
                  <Spinner aria-hidden='true' />
                ) : (
                  <PlugZap aria-hidden='true' className='size-3.5' />
                )}
                {t('Test connection')}
              </Button>
              <Button
                variant='ghost'
                size='sm'
                render={<Link to='/violation-audit' />}
              >
                <ExternalLink aria-hidden='true' className='size-3.5' />
                {t('Violation Audit')}
              </Button>
            </div>
          </div>

          <label className='flex w-fit cursor-pointer items-center gap-2.5 text-sm'>
            <span>{t('Enable AI review')}</span>
            <Switch
              checked={props.aiConfig.enabled}
              disabled={props.saving}
              onCheckedChange={props.onToggleEnabled}
            />
          </label>
        </div>

        <div className='grid grid-cols-2 divide-y border-b sm:grid-cols-3 lg:grid-cols-6 lg:divide-x lg:divide-y-0'>
          <div className='space-y-1 px-4 py-3.5'>
            <p className='text-muted-foreground text-xs'>
              {t('Total AI reviews')}
            </p>
            <p className='text-xl font-semibold tabular-nums'>
              {formatNumber(props.stats.ai_reviews, locale)}
            </p>
          </div>
          <div className='space-y-1 px-4 py-3.5'>
            <p className='text-muted-foreground text-xs'>
              {t('AI bypass blocks')}
            </p>
            <p className='text-destructive text-xl font-semibold tabular-nums'>
              {formatNumber(props.stats.ai_blocks, locale)}
            </p>
          </div>
          <div className='space-y-1 px-4 py-3.5'>
            <p className='text-muted-foreground text-xs'>
              {t('Skipped by prefilter')}
            </p>
            <p className='text-xl font-semibold tabular-nums'>
              {formatNumber(props.stats.builtin_bypass_saved, locale)}
            </p>
          </div>
          <div className='space-y-1 px-4 py-3.5'>
            <p className='text-muted-foreground text-xs'>
              {t('Result cache hits')}
            </p>
            <p className='text-xl font-semibold tabular-nums'>
              {formatNumber(props.stats.result_cache_hits, locale)}
            </p>
          </div>
          <div className='space-y-1 px-4 py-3.5'>
            <p className='text-muted-foreground text-xs'>
              {t('Average latency')}
            </p>
            <p className='text-xl font-semibold tabular-nums'>
              {formatNumber(Number(props.stats.average_latency_ms.toFixed(1)), locale)}{' '}
              <span className='text-muted-foreground text-xs font-normal'>
                ms
              </span>
            </p>
          </div>
          <div className='space-y-1 px-4 py-3.5'>
            <p className='text-muted-foreground text-xs'>
              {t('Prompt cache rate / Errors')}
            </p>
            <p className='text-xl font-semibold tabular-nums'>
              {formatNumber(Number(props.stats.prompt_cache_rate.toFixed(1)), locale)}
              %
              <span className='text-warning ml-1.5 text-sm font-medium'>
                / {formatNumber(props.stats.ai_error_count, locale)}
              </span>
            </p>
          </div>
        </div>

        <CardContent className='space-y-4 p-4 sm:p-5'>
          <div className='grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4'>
            <div className='space-y-1'>
              <Label htmlFor='sg-ai-protocol' className='text-xs'>
                {t('API protocol')}
              </Label>
              <Select
                value={form.protocol}
                disabled={props.saving}
                items={[
                  { value: 'auto', label: t('Auto detect from URL') },
                  { value: 'openai_responses', label: 'OpenAI Responses API' },
                  { value: 'openai_chat', label: 'OpenAI Chat Completions' },
                  { value: 'anthropic', label: 'Anthropic Messages' },
                  { value: 'gemini', label: 'Google Gemini' },
                ]}
                onValueChange={(value) => {
                  if (value) updateField('protocol', value as SecurityAIProtocol)
                }}
              >
                <SelectTrigger id='sg-ai-protocol' className='w-full text-xs'>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value='auto'>
                    {t('Auto detect from URL')}
                  </SelectItem>
                  <SelectItem value='openai_responses'>
                    OpenAI Responses API
                  </SelectItem>
                  <SelectItem value='openai_chat'>
                    OpenAI Chat Completions
                  </SelectItem>
                  <SelectItem value='anthropic'>Anthropic Messages</SelectItem>
                  <SelectItem value='gemini'>Google Gemini</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className='space-y-1 sm:col-span-2'>
              <Label htmlFor='sg-ai-endpoint' className='text-xs'>
                {t('Reviewer API endpoint')}
              </Label>
              <Input
                id='sg-ai-endpoint'
                value={form.endpoint}
                disabled={props.saving}
                placeholder='https://api.deepseek.com/v1/responses'
                className='font-mono text-xs'
                onChange={(event) =>
                  updateField('endpoint', event.target.value)
                }
              />
            </div>

            <div className='space-y-1'>
              <Label htmlFor='sg-ai-model' className='text-xs'>
                {t('Model')}
              </Label>
              <Input
                id='sg-ai-model'
                value={form.model}
                disabled={props.saving}
                placeholder='deepseek-flash'
                className='text-xs'
                onChange={(event) => updateField('model', event.target.value)}
              />
            </div>
          </div>

          <div className='grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-6'>
            <div className='space-y-1'>
              <Label htmlFor='sg-ai-effort' className='text-xs'>
                {t('Reasoning effort')}
              </Label>
              <Select
                value={form.reasoning_effort}
                disabled={props.saving}
                items={[
                  { value: 'none', label: t('none (fastest)') },
                  { value: 'minimal', label: t('minimal') },
                  { value: 'low', label: t('low') },
                  { value: 'medium', label: t('medium') },
                  { value: 'default', label: t('Model default') },
                ]}
                onValueChange={(value) => {
                  if (value) {
                    updateField(
                      'reasoning_effort',
                      value as SecurityReasoningEffort
                    )
                  }
                }}
              >
                <SelectTrigger id='sg-ai-effort' className='w-full text-xs'>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value='none'>{t('none (fastest)')}</SelectItem>
                  <SelectItem value='minimal'>{t('minimal')}</SelectItem>
                  <SelectItem value='low'>{t('low')}</SelectItem>
                  <SelectItem value='medium'>{t('medium')}</SelectItem>
                  <SelectItem value='default'>{t('Model default')}</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className='space-y-1'>
              <Label htmlFor='sg-ai-threshold' className='text-xs'>
                {t('Default risk threshold')}
              </Label>
              <Input
                id='sg-ai-threshold'
                type='number'
                min={1}
                max={100}
                disabled={props.saving}
                value={form.risk_threshold}
                className='text-xs tabular-nums'
                onChange={(event) => {
                  const val = Number.parseInt(event.target.value, 10)
                  updateField('risk_threshold', Number.isFinite(val) ? val : 0)
                }}
              />
            </div>

            <div className='space-y-1'>
              <Label htmlFor='sg-ai-timeout' className='text-xs'>
                {t('Timeout (s)')}
              </Label>
              <Input
                id='sg-ai-timeout'
                type='number'
                min={1}
                max={30}
                disabled={props.saving}
                value={form.timeout_seconds}
                className='text-xs tabular-nums'
                onChange={(event) => {
                  const val = Number.parseInt(event.target.value, 10)
                  updateField(
                    'timeout_seconds',
                    Number.isFinite(val) ? val : 0
                  )
                }}
              />
            </div>

            <div className='space-y-1'>
              <Label htmlFor='sg-ai-failure' className='text-xs'>
                {t('Failure strategy')}
              </Label>
              <Select
                value={form.failure_strategy}
                disabled={props.saving}
                items={[
                  { value: 'fail_open', label: t('Fail open (production)') },
                  { value: 'fail_closed', label: t('Fail closed (strict)') },
                ]}
                onValueChange={(value) => {
                  if (value === 'fail_open' || value === 'fail_closed') {
                    updateField(
                      'failure_strategy',
                      value as SecurityFailureStrategy
                    )
                  }
                }}
              >
                <SelectTrigger id='sg-ai-failure' className='w-full text-xs'>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value='fail_open'>
                    {t('Fail open (production)')}
                  </SelectItem>
                  <SelectItem value='fail_closed'>
                    {t('Fail closed (strict)')}
                  </SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className='space-y-1 lg:col-span-2'>
              <Label htmlFor='sg-ai-key' className='text-xs'>
                {props.aiConfig.has_api_key && !form.clear_api_key
                  ? t('API Key ({{masked}})', {
                      masked: props.aiConfig.api_key_masked || '****',
                    })
                  : t('API Key')}
              </Label>
              <div className='flex gap-2'>
                <Input
                  id='sg-ai-key'
                  type='password'
                  value={form.api_key ?? ''}
                  disabled={props.saving}
                  placeholder={
                    props.aiConfig.has_api_key && !form.clear_api_key
                      ? t('Leave blank to keep current key')
                      : 'sk-...'
                  }
                  className='flex-1 font-mono text-xs'
                  onChange={(event) =>
                    setForm((current) => ({
                      ...current,
                      api_key: event.target.value,
                      clear_api_key: false,
                    }))
                  }
                />
                {props.aiConfig.has_api_key && !form.clear_api_key && (
                  <Button
                    type='button'
                    variant='outline'
                    size='icon'
                    title={t('Clear saved API key')}
                    aria-label={t('Clear saved API key')}
                    onClick={() =>
                      setForm((current) => ({
                        ...current,
                        api_key: '',
                        clear_api_key: true,
                      }))
                    }
                  >
                    <Trash2 aria-hidden='true' className='size-4' />
                  </Button>
                )}
                <Button
                  type='button'
                  disabled={props.saving}
                  onClick={() => props.onSaveAI(form)}
                >
                  {props.saving && <Spinner aria-hidden='true' />}
                  {t('Save AI config')}
                </Button>
              </div>
            </div>
          </div>

          <div className='space-y-1'>
            <Label htmlFor='sg-ai-policy' className='text-xs'>
              {t('Additional review policy (optional, sent with synced lexicon)')}
            </Label>
            <Input
              id='sg-ai-policy'
              value={form.extra_policy}
              disabled={props.saving}
              placeholder={t(
                'Example: Strictly block Marvel/Pokemon variants in image generation, allow ordinary anime discussion in chat...'
              )}
              className='text-xs'
              onChange={(event) =>
                updateField('extra_policy', event.target.value)
              }
            />
          </div>

          {props.testResult && (
            <Alert>
              <CheckCircle2
                aria-hidden='true'
                className='text-success size-4'
              />
              <AlertDescription className='text-xs'>
                {t(
                  'Connected ({{protocol}}, {{latency}} ms, cached {{cached}}/{{input}} tokens): {{reply}}',
                  {
                    protocol: props.testResult.protocol,
                    latency: props.testResult.latency_ms,
                    cached: props.testResult.cached_tokens,
                    input: props.testResult.input_tokens,
                    reply: props.testResult.reply,
                  }
                )}
              </AlertDescription>
            </Alert>
          )}
        </CardContent>

        <div className='space-y-3 border-t px-4 py-3 sm:px-5'>
          <div className='flex flex-wrap items-center justify-between gap-2'>
            <div className='flex flex-wrap items-center gap-2'>
              <span className='text-sm font-semibold'>
                {t('AI review records')}
              </span>
              <Button
                type='button'
                size='xs'
                variant={recordMode === 'blocked' ? 'default' : 'outline'}
                onClick={() => setRecordMode('blocked')}
              >
                {t('Blocks only ({{count}})', { count: blockCount })}
              </Button>
              <Button
                type='button'
                size='xs'
                variant={recordMode === 'all' ? 'default' : 'outline'}
                onClick={() => setRecordMode('all')}
              >
                {t('Recent reviews ({{count}})', { count: allCount })}
              </Button>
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
            <Button
              type='button'
              variant='ghost'
              size='xs'
              disabled={blockCount === 0 && allCount === 0}
              onClick={() => setClearConfirmOpen(true)}
            >
              {t('Clear AI records')}
            </Button>
          </div>

          {records.length === 0 ? (
            <p className='text-muted-foreground rounded-md border border-dashed py-6 text-center text-xs'>
              {t('No AI review records in memory yet.')}
            </p>
          ) : (
            <div className='overflow-x-auto rounded-md border'>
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
                              TASK_TYPE_LABEL_KEYS[rec.task_type] ??
                                rec.task_type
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
                            onClick={() =>
                              setExpandedId(expanded ? null : rec.id)
                            }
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
        </div>
      </Card>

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
