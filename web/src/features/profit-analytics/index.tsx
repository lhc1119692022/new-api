import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  AlertTriangle,
  ChevronDown,
  RefreshCw,
  Settings2,
  Trash2,
} from 'lucide-react'
import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { ErrorState } from '@/components/error-state'
import { SectionPageLayout } from '@/components/layout'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { useDebounce } from '@/hooks/use-debounce'
import { toIntlLocale } from '@/i18n/languages'
import { formatNumber } from '@/lib/format'
import { handleServerError } from '@/lib/handle-server-error'
import { ROLE } from '@/lib/roles'
import { cn } from '@/lib/utils'
import { useAuthStore } from '@/stores/auth-store'

import { getProfitAnalytics, updateProfitAnalyticsSettings } from './api'
import {
  ProfitBreakdownTables,
  type ProfitBreakdownTab,
} from './components/profit-breakdown-tables'
import { ProfitCashConsumptionOverview } from './components/profit-cash-consumption-overview'
import { ProfitCostSettingsDialog } from './components/profit-cost-settings-dialog'
import { ProfitDeletedUserCleanupDialog } from './components/profit-deleted-user-cleanup-dialog'
import { ProfitHeroCards } from './components/profit-hero-cards'
import {
  ProfitTrendChart,
  type ProfitChartBasis,
} from './components/profit-trend-chart'
import { ProfitUserDetailSheet } from './components/profit-user-detail-sheet'
import { formatMoney } from './lib/format'
import type { ProfitAnalyticsSetting, ProfitRangeKey } from './types'

const RANGE_OPTIONS: { value: ProfitRangeKey; labelKey: string }[] = [
  { value: 'today', labelKey: 'Today' },
  { value: '24h', labelKey: '24h' },
  { value: '7d', labelKey: '7d' },
  { value: '14d', labelKey: '14d' },
  { value: '30d', labelKey: '30d' },
  { value: '90d', labelKey: '90d' },
]

export function ProfitAnalytics({
  initialUserId,
}: { initialUserId?: number } = {}) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const queryClient = useQueryClient()
  const isRoot = useAuthStore(
    (state) => (state.auth.user?.role ?? 0) >= ROLE.SUPER_ADMIN
  )

  const [range, setRange] = useState<ProfitRangeKey>('today')
  const [excludeAdminsOverride, setExcludeAdminsOverride] = useState<
    boolean | null
  >(null)
  const [chartBasis, setChartBasis] = useState<ProfitChartBasis>('billed')
  const [activeTab, setActiveTab] = useState<ProfitBreakdownTab>('users')
  const [keyword, setKeyword] = useState(
    initialUserId ? `#${initialUserId}` : ''
  )
  const [selectedUserId, setSelectedUserId] = useState(initialUserId)
  const breakdownRef = useRef<HTMLDivElement>(null)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [focusChannelId, setFocusChannelId] = useState<number | null>(null)
  const [cleanupOpen, setCleanupOpen] = useState(false)
  const [cleanupUserId, setCleanupUserId] = useState<number | null>(null)

  const params = {
    range,
    order_limit: 50,
    ...(excludeAdminsOverride !== null
      ? { exclude_admins: excludeAdminsOverride }
      : {}),
  }
  const reportQuery = useQuery({
    queryKey: ['profit-analytics', range, excludeAdminsOverride],
    queryFn: () => getProfitAnalytics(params),
  })
  const report = reportQuery.data
  const users = report?.users ?? []
  const userCount = report?.user_count ?? users.length
  const userSearch = activeTab === 'users' ? keyword.trim() : ''
  const debouncedSearch = useDebounce(userSearch, 350)
  const searchAll = userCount > users.length && Boolean(userSearch)
  const searchQuery = useQuery({
    queryKey: [
      'profit-analytics',
      range,
      excludeAdminsOverride,
      debouncedSearch,
    ],
    queryFn: () =>
      getProfitAnalytics({ ...params, user_search: debouncedSearch }),
    enabled: searchAll && debouncedSearch === userSearch,
  })
  const visibleUsers =
    searchAll && debouncedSearch === userSearch
      ? (searchQuery.data?.users ?? [])
      : users
  const selectedUser =
    visibleUsers.find((user) => user.user_id === selectedUserId) ?? null

  const saveSettingsMutation = useMutation({
    mutationFn: (payload: ProfitAnalyticsSetting) =>
      updateProfitAnalyticsSettings(payload),
    onSuccess: () => {
      toast.success(t('Profit cost settings saved'))
      setSettingsOpen(false)
      setFocusChannelId(null)
      setExcludeAdminsOverride(null)
      void queryClient.invalidateQueries({ queryKey: ['profit-analytics'] })
    },
    onError: (error) => {
      handleServerError(error, t('Failed to save profit cost settings'))
    },
  })

  const symbol = report?.currency.symbol ?? '$'
  const summary = report?.summary
  const orphanedDeletedUsers = report?.orphaned_deleted_users
  const hasOrphanedDeletedUsers = (orphanedDeletedUsers?.total_records ?? 0) > 0
  const effectiveExcludeAdmins =
    excludeAdminsOverride ??
    summary?.exclude_admin_users ??
    report?.cost_settings.exclude_admin_users ??
    true
  const bucketUnit =
    summary?.bucket_unit ??
    (range === 'today' || range === '24h' ? 'hour' : 'day')

  let adminFilterBadgeText = ''
  if (summary) {
    if (summary.exclude_admin_users) {
      adminFilterBadgeText =
        summary.excluded_admin_count > 0
          ? t('Admins excluded ({{count}})', {
              count: summary.excluded_admin_count,
            })
          : t('Admins excluded')
    } else {
      adminFilterBadgeText = t('Includes admins')
    }
  }

  const openChannelCostEditor = (channelId: number | null) => {
    setFocusChannelId(channelId)
    setSettingsOpen(true)
  }

  const openDeletedUserCleanup = (userId: number | null) => {
    setCleanupUserId(userId)
    setCleanupOpen(true)
  }

  let trendTitle = t('Daily cash, consumption & profit trend')
  if (bucketUnit === 'hour') {
    trendTitle = t('Hourly cash, consumption & profit trend')
  }

  let trendDescription = t(
    'Cash basis: external paid orders minus total estimated costs'
  )
  if (chartBasis === 'flow') {
    trendDescription = t(
      'Compare external cash inflow against API billed consumption and upstream variable cost'
    )
  } else if (chartBasis === 'billed') {
    trendDescription = t(
      'Billed basis: API consumption billed minus upstream variable cost'
    )
  }

  return (
    <SectionPageLayout>
      <SectionPageLayout.Title>
        <div className='flex flex-wrap items-center gap-2'>
          <span>{t('Profit Analysis')}</span>
          {summary && (
            <Badge
              variant={summary.exclude_admin_users ? 'secondary' : 'outline'}
              className='font-normal'
            >
              {adminFilterBadgeText}
            </Badge>
          )}
        </div>
      </SectionPageLayout.Title>

      <SectionPageLayout.Actions>
        <div className='flex flex-wrap items-center gap-2'>
          <div className='bg-muted/60 inline-flex h-8 items-center gap-2 rounded-md border px-2.5'>
            <Switch
              id='profit-exclude-admins'
              checked={effectiveExcludeAdmins}
              onCheckedChange={(checked) => setExcludeAdminsOverride(checked)}
            />
            <Label
              htmlFor='profit-exclude-admins'
              className='cursor-pointer text-xs font-normal whitespace-nowrap'
            >
              {t('Exclude admins')}
            </Label>
          </div>
          <div
            role='group'
            aria-label={t('Time range')}
            className='console-subtabs max-w-full flex-wrap'
          >
            {RANGE_OPTIONS.map((option) => (
              <Button
                key={option.value}
                type='button'
                size='sm'
                variant='ghost'
                aria-pressed={range === option.value}
                className={cn(
                  'console-subtab-btn',
                  range === option.value && 'is-active'
                )}
                onClick={() => setRange(option.value)}
              >
                {t(option.labelKey)}
              </Button>
            ))}
          </div>
          <Button
            type='button'
            variant='outline'
            size='sm'
            onClick={() =>
              void queryClient.invalidateQueries({
                queryKey: ['profit-analytics', range, excludeAdminsOverride],
              })
            }
            disabled={reportQuery.isFetching || searchQuery.isFetching}
          >
            <RefreshCw
              className={`mr-1.5 h-3.5 w-3.5 ${reportQuery.isFetching ? 'animate-spin' : ''}`}
            />
            {t('Refresh')}
          </Button>
          {isRoot && (
            <Button
              type='button'
              size='sm'
              onClick={() => openChannelCostEditor(null)}
            >
              <Settings2 className='mr-1.5 h-3.5 w-3.5' />
              {t('Cost model')}
            </Button>
          )}
        </div>
      </SectionPageLayout.Actions>

      <SectionPageLayout.Content>
        {reportQuery.isError ? (
          <ErrorState
            title={t('Failed to load profit analytics')}
            onRetry={() => void reportQuery.refetch()}
          />
        ) : (
          <div className='space-y-5'>
            {isRoot && hasOrphanedDeletedUsers && orphanedDeletedUsers && (
              <Alert className='border-amber-500/40 bg-amber-500/5'>
                <AlertTriangle className='text-amber-600 dark:text-amber-400' />
                <AlertTitle className='flex flex-wrap items-center justify-between gap-2'>
                  <span>
                    {t('Residual records from deleted users detected')}
                  </span>
                  <Button
                    type='button'
                    size='sm'
                    variant='outline'
                    className='border-amber-500/40 hover:bg-amber-500/10'
                    onClick={() => openDeletedUserCleanup(null)}
                  >
                    <Trash2 className='mr-1.5 h-3.5 w-3.5' />
                    {t('Review & clean up')}
                  </Button>
                </AlertTitle>
                <AlertDescription>
                  {t(
                    '{{users}} deleted user(s) still have {{total}} residual records (top-ups: {{topups}} / {{topupAmount}}, usage stats: {{usage}} / {{billedAmount}}). You can review and permanently clean them up.',
                    {
                      users: formatNumber(
                        orphanedDeletedUsers.user_count,
                        locale
                      ),
                      total: formatNumber(
                        orphanedDeletedUsers.total_records,
                        locale
                      ),
                      topups: formatNumber(
                        orphanedDeletedUsers.topup_orders,
                        locale
                      ),
                      topupAmount: formatMoney(
                        orphanedDeletedUsers.completed_topup_money,
                        symbol,
                        locale
                      ),
                      usage: formatNumber(
                        orphanedDeletedUsers.quota_data_records,
                        locale
                      ),
                      billedAmount: formatMoney(
                        orphanedDeletedUsers.billed_local,
                        symbol,
                        locale
                      ),
                    }
                  )}
                </AlertDescription>
              </Alert>
            )}

            <ProfitHeroCards
              summary={summary}
              symbol={symbol}
              topupPrice={report?.currency.topup_price}
            />
            {isRoot &&
              report?.channels?.some((ch) => ch.pending_routes?.length) && (
                <Alert>
                  <AlertDescription className='flex flex-wrap items-center justify-between gap-2'>
                    {t(
                      '{{count}} channels have missing purchase prices or matching ratios. Confirm the spread for affected models.',
                      {
                        count: report.channels.filter(
                          (ch) => ch.pending_routes?.length
                        ).length,
                      }
                    )}
                    <Button
                      type='button'
                      variant='outline'
                      size='sm'
                      onClick={() => openChannelCostEditor(null)}
                    >
                      {t('Supply purchase price')}
                    </Button>
                  </AlertDescription>
                </Alert>
              )}
            <div ref={breakdownRef} className='scroll-mt-4'>
              {searchAll && searchQuery.isError ? (
                <ErrorState
                  title={t('Failed to load profit analytics')}
                  onRetry={() => void searchQuery.refetch()}
                />
              ) : null}
              <ProfitBreakdownTables
                activeTab={activeTab}
                onTabChange={setActiveTab}
                keyword={keyword}
                onKeywordChange={(value) => {
                  setSelectedUserId(undefined)
                  setKeyword(value)
                }}
                symbol={symbol}
                isRoot={isRoot}
                channels={report?.channels ?? []}
                users={visibleUsers}
                userCount={userCount}
                usersPending={
                  reportQuery.isLoading ||
                  (searchAll &&
                    (debouncedSearch !== userSearch || searchQuery.isPending))
                }
                models={report?.models ?? []}
                groups={report?.groups ?? []}
                paymentMethods={report?.payment_methods ?? []}
                recentOrders={report?.recent_orders ?? []}
                onEditChannelCost={(channelId) =>
                  openChannelCostEditor(channelId)
                }
                onSelectUser={(user) => setSelectedUserId(user.user_id)}
                onCleanupDeletedUser={(userId) =>
                  openDeletedUserCleanup(userId)
                }
              />
            </div>
            {!summary?.pending_requests && (
              <Card>
                <CardHeader className='flex flex-row flex-wrap items-center justify-between gap-2 pb-2'>
                  <div>
                    <CardTitle className='text-base'>{trendTitle}</CardTitle>
                    <CardDescription>{trendDescription}</CardDescription>
                  </div>
                  <div className='bg-muted/60 inline-flex items-center rounded-md border p-0.5'>
                    <Button
                      type='button'
                      size='sm'
                      variant={chartBasis === 'flow' ? 'secondary' : 'ghost'}
                      className='h-7 px-2.5 text-xs'
                      onClick={() => setChartBasis('flow')}
                    >
                      {t('Cash vs consumption')}
                    </Button>
                    <Button
                      type='button'
                      size='sm'
                      variant={chartBasis === 'cash' ? 'secondary' : 'ghost'}
                      className='h-7 px-2.5 text-xs'
                      onClick={() => setChartBasis('cash')}
                    >
                      {t('Cash basis')}
                    </Button>
                    <Button
                      type='button'
                      size='sm'
                      variant={chartBasis === 'billed' ? 'secondary' : 'ghost'}
                      className='h-7 px-2.5 text-xs'
                      onClick={() => setChartBasis('billed')}
                    >
                      {t('Billed basis')}
                    </Button>
                  </div>
                </CardHeader>
                <CardContent>
                  <ProfitTrendChart
                    data={report?.daily_trend ?? []}
                    symbol={symbol}
                    basis={chartBasis}
                    bucketUnit={bucketUnit}
                    rangeKey={summary?.range_key ?? range}
                  />
                </CardContent>
              </Card>
            )}
            {report && (
              <Collapsible>
                <CollapsibleTrigger
                  render={
                    <Button
                      variant='outline'
                      className='group w-full justify-between'
                    />
                  }
                >
                  {t('Cash flow & prepaid ledger')}
                  <ChevronDown
                    className='size-4 group-aria-expanded:rotate-180'
                    aria-hidden='true'
                  />
                </CollapsibleTrigger>
                <CollapsibleContent className='pt-3'>
                  <ProfitCashConsumptionOverview
                    summary={report.summary}
                    liability={report.liability}
                    channelFinance={report.channel_finance}
                    channels={report.channels}
                    currency={report.currency}
                    onInspectChannel={(channelName) => {
                      setActiveTab('channels')
                      setKeyword(channelName)
                      breakdownRef.current?.scrollIntoView({ block: 'start' })
                    }}
                    onInspectUsers={() => {
                      setActiveTab('users')
                      setKeyword('')
                      breakdownRef.current?.scrollIntoView({ block: 'start' })
                    }}
                  />
                </CollapsibleContent>
              </Collapsible>
            )}
          </div>
        )}

        <ProfitUserDetailSheet
          user={selectedUser}
          topupPrice={report?.currency.topup_price}
          period={t(
            RANGE_OPTIONS.find((option) => option.value === range)?.labelKey ??
              'Today'
          )}
          channels={report?.channels ?? []}
          onEditCost={
            isRoot
              ? (channelId) => {
                  setSelectedUserId(undefined)
                  openChannelCostEditor(channelId)
                }
              : undefined
          }
          onOpenChange={(open) => {
            if (!open) setSelectedUserId(undefined)
          }}
          symbol={symbol}
          orders={report?.recent_orders ?? []}
        />

        {isRoot && (
          <ProfitCostSettingsDialog
            open={settingsOpen}
            onOpenChange={(open) => {
              setSettingsOpen(open)
              if (!open) setFocusChannelId(null)
            }}
            settings={report?.cost_settings}
            channels={report?.channels ?? []}
            pricingRef={report?.pricing_ref}
            symbol={symbol}
            focusChannelId={focusChannelId}
            isSaving={saveSettingsMutation.isPending}
            onSave={async (payload) => {
              await saveSettingsMutation.mutateAsync(payload)
            }}
          />
        )}

        {isRoot && (
          <ProfitDeletedUserCleanupDialog
            open={cleanupOpen}
            onOpenChange={(open) => {
              setCleanupOpen(open)
              if (!open) setCleanupUserId(null)
            }}
            initialUserId={cleanupUserId}
            symbol={symbol}
          />
        )}
      </SectionPageLayout.Content>
    </SectionPageLayout>
  )
}
