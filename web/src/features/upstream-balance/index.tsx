import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import {
  AlertTriangle,
  Bell,
  Filter,
  GitBranch,
  Globe,
  Layers,
  MailWarning,
  RefreshCw,
  Search,
  Settings2,
  Wallet,
  X,
} from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { EmptyState } from '@/components/empty-state'
import { ErrorState } from '@/components/error-state'
import { SectionPageLayout } from '@/components/layout'
import { LoadingState } from '@/components/loading-state'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { toIntlLocale } from '@/i18n/languages'
import { handleServerError } from '@/lib/handle-server-error'
import { ROLE } from '@/lib/roles'
import { getServerErrorStatus } from '@/lib/server-error-message'
import { useChartTheme } from '@/lib/use-chart-theme'
import { cn } from '@/lib/utils'
import { useAuthStore } from '@/stores/auth-store'

import {
  getUpstreamBalanceOverview,
  refreshUpstreamBalances,
  testUpstreamBalanceAlertEmail,
  updateUpstreamBalanceSettings,
} from './api'
import { ChannelConfigDialog } from './components/channel-config-dialog'
import { GlobalSettingsDialog } from './components/global-settings-dialog'
import { SiteCard } from './components/site-card'
import { SiteConfigDialog } from './components/site-config-dialog'
import { UpstreamFlowPanel } from './components/upstream-flow-panel'
import {
  formatCNY,
  formatCheckTime,
  formatPercentValue,
  formatUSD,
} from './lib/format'
import {
  extractRootDomain,
  mergeUpstreamSitesByOrigin,
  type MergedUpstreamSiteView,
} from './lib/site-merge'
import {
  buildSiteColorMap,
  isSameUpstreamFlowSelection,
  upstreamNodeId,
  type UpstreamFlowSelection,
  type UpstreamFlowSelectionDetail,
} from './lib/upstream-flow'
import {
  EMPTY_UPSTREAM_FLOW_FILTERS,
  hasActiveUpstreamFlowFilters,
  UNASSIGNED_VENDOR_KEY,
  type UpstreamFlowFilters,
} from './lib/upstream-flow-filters'
import type {
  UpstreamBalanceChannelConfig,
  UpstreamBalanceChannelView,
  UpstreamBalanceSetting,
  UpstreamBalanceSiteConfig,
  UpstreamBalanceSiteView,
  UpstreamProviderType,
} from './types'

type FilterTab = 'all' | 'monitored' | 'low' | 'unconfigured' | 'ignored'

export function UpstreamBalance() {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const { resolvedTheme } = useChartTheme()
  const themeMode = resolvedTheme === 'dark' ? 'dark' : 'light'
  const queryClient = useQueryClient()
  const role = useAuthStore((state) => state.auth.user?.role ?? 0)
  const isRoot = role >= ROLE.SUPER_ADMIN

  const [activeTab, setActiveTab] = useState<FilterTab>('all')
  const [keyword, setKeyword] = useState('')
  const [mergeSameOrigin, setMergeSameOrigin] = useState(true)
  const [flowSelection, setFlowSelection] = useState<
    UpstreamFlowSelection | undefined
  >(undefined)
  const [flowSelectionDetail, setFlowSelectionDetail] =
    useState<UpstreamFlowSelectionDetail | null>(null)
  const [flowFilters, setFlowFilters] = useState<UpstreamFlowFilters>(
    EMPTY_UPSTREAM_FLOW_FILTERS
  )
  const [filteredFlowSiteKeys, setFilteredFlowSiteKeys] = useState<string[]>([])
  const [filterByFlowSelection, setFilterByFlowSelection] = useState(false)
  const [globalSettingsOpen, setGlobalSettingsOpen] = useState(false)
  const [editingSiteTarget, setEditingSiteTarget] = useState<{
    site: UpstreamBalanceSiteView
    constituentSites?: UpstreamBalanceSiteView[]
    initialProviderType?: UpstreamProviderType
  } | null>(null)
  const [editingChannelTarget, setEditingChannelTarget] = useState<{
    siteName: string
    siteKey: string
    officialProvider?: string
    channel: UpstreamBalanceChannelView
  } | null>(null)
  const [refreshTarget, setRefreshTarget] = useState<{
    siteKey: string | null
    channelId: number | null
  }>({ siteKey: null, channelId: null })

  const editing =
    globalSettingsOpen || !!editingSiteTarget || !!editingChannelTarget
  const overviewQuery = useQuery({
    queryKey: ['upstream-balance-overview'],
    queryFn: getUpstreamBalanceOverview,
    enabled: role >= ROLE.ADMIN,
    refetchInterval: editing ? false : 30_000,
    refetchOnWindowFocus: !editing,
    refetchOnReconnect: !editing,
  })

  const refreshMutation = useMutation({
    mutationFn: async (params?: {
      site_key?: string
      channel_id?: number
      send_alerts?: boolean
    }) => {
      setRefreshTarget({
        siteKey: params?.site_key ?? null,
        channelId: params?.channel_id ?? null,
      })
      return refreshUpstreamBalances(params)
    },
    onSuccess: async (result) => {
      await queryClient.cancelQueries({
        queryKey: ['upstream-balance-overview'],
      })
      queryClient.setQueryData(['upstream-balance-overview'], result.overview)
      if (result.summary.alert_email_error) {
        toast.error(
          t('Balances refreshed, but sending alert email failed: {{error}}', {
            error: result.summary.alert_email_error,
          })
        )
      } else if (result.summary.alert_email_sent) {
        toast.success(
          t('Refreshed balances and sent alert email for {{count}} item(s)', {
            count: result.summary.alerts_triggered,
          })
        )
      } else {
        toast.success(
          t('Refreshed {{sites}} site(s) and {{channels}} channel(s)', {
            sites: result.summary.refreshed_sites,
            channels: result.summary.refreshed_channels,
          })
        )
      }
    },
    onError: (error) => {
      handleServerError(error)
    },
    onSettled: () => {
      setRefreshTarget({ siteKey: null, channelId: null })
    },
  })

  const saveSettingsMutation = useMutation({
    mutationFn: updateUpstreamBalanceSettings,
    onSuccess: async (overview) => {
      await queryClient.cancelQueries({
        queryKey: ['upstream-balance-overview'],
      })
      queryClient.setQueryData(['upstream-balance-overview'], overview)
      setGlobalSettingsOpen(false)
      setEditingSiteTarget(null)
      setEditingChannelTarget(null)
      toast.success(t('Upstream balance settings saved'))
    },
    onError: (error) => {
      handleServerError(error)
      // A stale calibration can be reviewed again after reopening the editor.
      if (getServerErrorStatus(error) === 409 && isRoot) {
        void overviewQuery.refetch()
      }
    },
  })

  const testEmailMutation = useMutation({
    mutationFn: testUpstreamBalanceAlertEmail,
    onSuccess: () => {
      toast.success(t('Test alert email sent'))
    },
    onError: (error) => {
      handleServerError(error)
    },
  })

  const data = overviewQuery.data

  // Count original ledgers, not merged snapshots or channels using a site balance.
  const pendingCount = useMemo(() => {
    let total = 0
    for (const site of data?.sites ?? []) {
      if (
        site.effective_provider === 'manual' &&
        site.config.manual_balance_cny != null
      ) {
        total += site.manual_usage?.pending_count ?? 0
      }
      for (const channel of site.channels) {
        if (
          channel.effective_provider === 'manual' &&
          channel.config.manual_balance_cny != null &&
          !channel.snapshot.follows_site_balance
        ) {
          total += channel.manual_usage?.pending_count ?? 0
        }
      }
    }
    return total
  }, [data?.sites])

  const mergedSites = useMemo(
    () => mergeUpstreamSitesByOrigin(data?.sites ?? []),
    [data?.sites]
  )

  const displaySites = useMemo<MergedUpstreamSiteView[]>(() => {
    if (mergeSameOrigin) {
      return mergedSites
    }
    return (data?.sites ?? []).map((site) => ({
      ...site,
      isMergedOrigin: false,
      originDomain: extractRootDomain(site.site_key) || site.site_key,
      constituentSites: [site],
    }))
  }, [data?.sites, mergeSameOrigin, mergedSites])

  const mergeableDiffCount = (data?.sites.length ?? 0) - mergedSites.length

  const siteColorMap = useMemo(
    () => buildSiteColorMap(displaySites, themeMode),
    [displaySites, themeMode]
  )

  const hasFlowFilters = hasActiveUpstreamFlowFilters(flowFilters)

  // A single chart action can clear both values in the same render.
  useEffect(() => {
    if (!flowSelection && !hasFlowFilters) setFilterByFlowSelection(false)
  }, [flowSelection, hasFlowFilters])

  const linkedSiteKeys = useMemo(() => {
    const keys = new Set<string>()
    if (
      flowFilters.channelIds.length > 0 &&
      filteredFlowSiteKeys.length > 0 &&
      flowSelection?.type === 'node' &&
      flowSelection.kind === 'channel'
    ) {
      for (const siteKey of filteredFlowSiteKeys) {
        keys.add(siteKey)
      }
    } else if (flowSelectionDetail) {
      for (const site of flowSelectionDetail.sites) {
        keys.add(site.siteKey)
      }
    } else if (
      flowSelection?.type === 'node' &&
      flowSelection.kind === 'upstream'
    ) {
      const prefix = 'upstream:'
      if (flowSelection.id.startsWith(prefix)) {
        keys.add(flowSelection.id.slice(prefix.length))
      }
    } else if (hasFlowFilters) {
      for (const siteKey of filteredFlowSiteKeys) {
        keys.add(siteKey)
      }
    }
    return keys
  }, [
    flowFilters.channelIds.length,
    flowSelection,
    flowSelectionDetail,
    hasFlowFilters,
    filteredFlowSiteKeys,
  ])

  let linkageBarTitle = t('{{count}} linked', { count: linkedSiteKeys.size })
  if (flowSelectionDetail?.title) {
    linkageBarTitle = flowSelectionDetail.title
  } else if (
    hasFlowFilters &&
    flowFilters.models.length === 1 &&
    flowFilters.vendors.length === 0 &&
    flowFilters.groups.length === 0 &&
    flowFilters.channelIds.length === 0
  ) {
    linkageBarTitle = flowFilters.models[0] ?? linkageBarTitle
  } else if (
    hasFlowFilters &&
    flowFilters.vendors.length === 1 &&
    flowFilters.models.length === 0 &&
    flowFilters.groups.length === 0 &&
    flowFilters.channelIds.length === 0
  ) {
    const vendor = flowFilters.vendors[0]
    linkageBarTitle =
      vendor === UNASSIGNED_VENDOR_KEY
        ? t('Unassigned')
        : (vendor ?? linkageBarTitle)
  } else if (
    hasFlowFilters &&
    flowFilters.groups.length === 1 &&
    flowFilters.vendors.length === 0 &&
    flowFilters.models.length === 0 &&
    flowFilters.channelIds.length === 0
  ) {
    linkageBarTitle = flowFilters.groups[0] ?? linkageBarTitle
  } else if (
    hasFlowFilters &&
    flowFilters.channelIds.length === 1 &&
    flowFilters.vendors.length === 0 &&
    flowFilters.models.length === 0 &&
    flowFilters.groups.length === 0
  ) {
    linkageBarTitle = `#${flowFilters.channelIds[0]}`
  }

  const displayCounts = useMemo(() => {
    let monitored = 0
    let low = 0
    let unconfigured = 0
    let ignored = 0
    let enabledChannels = 0
    let totalChannels = 0
    for (const site of displaySites) {
      const status = site.snapshot.status
      if (status === 'unconfigured') {
        unconfigured += 1
      } else if (status === 'ignored') {
        ignored += 1
      } else {
        monitored += 1
      }
      if (status === 'low' || site.low_channel_count > 0) {
        low += 1
      }
      enabledChannels += site.enabled_channel_count
      totalChannels += site.channels.length
    }
    return {
      total: displaySites.length,
      monitored,
      low,
      unconfigured,
      ignored,
      enabledChannels,
      totalChannels,
    }
  }, [displaySites])

  const filteredSites = useMemo(() => {
    const q = keyword.trim().toLowerCase()
    return displaySites.filter((site) => {
      if (
        filterByFlowSelection &&
        linkedSiteKeys.size > 0 &&
        !linkedSiteKeys.has(site.site_key)
      ) {
        return false
      }
      switch (activeTab) {
        case 'monitored':
          if (
            site.snapshot.status === 'unconfigured' ||
            site.snapshot.status === 'ignored'
          ) {
            return false
          }
          break
        case 'low':
          if (site.snapshot.status !== 'low' && site.low_channel_count === 0) {
            return false
          }
          break
        case 'unconfigured':
          if (site.snapshot.status !== 'unconfigured') return false
          break
        case 'ignored':
          if (site.snapshot.status !== 'ignored') return false
          break
        default:
          break
      }
      if (!q) return true
      if (
        site.display_name.toLowerCase().includes(q) ||
        site.official_provider?.toLowerCase().includes(q) ||
        site.site_key.toLowerCase().includes(q) ||
        site.originDomain.toLowerCase().includes(q) ||
        site.constituentSites.some(
          (item) =>
            item.display_name.toLowerCase().includes(q) ||
            item.site_key.toLowerCase().includes(q)
        )
      ) {
        return true
      }
      return site.channels.some(
        (ch) =>
          ch.channel_name.toLowerCase().includes(q) ||
          ch.channel_type_name.toLowerCase().includes(q) ||
          String(ch.channel_id) === q
      )
    })
  }, [displaySites, activeTab, keyword, filterByFlowSelection, linkedSiteKeys])

  const handleFlowSelectionChange = (
    next: UpstreamFlowSelection | undefined
  ) => {
    setFlowSelection(next)
    if (!next) setFlowSelectionDetail(null)
  }

  const handleToggleMergeSameOrigin = (checked: boolean) => {
    setMergeSameOrigin(checked)
    handleFlowSelectionChange(undefined)
  }

  const handleToggleSiteFlowHighlight = (siteKey: string) => {
    const candidate: UpstreamFlowSelection = {
      type: 'node',
      kind: 'upstream',
      id: upstreamNodeId(siteKey),
    }
    if (isSameUpstreamFlowSelection(flowSelection, candidate)) {
      handleFlowSelectionChange(undefined)
      return
    }
    handleFlowSelectionChange(candidate)
  }

  const handleSaveGlobalSettings = (next: UpstreamBalanceSetting) => {
    if (isRoot) saveSettingsMutation.mutate(next)
  }

  const handleSaveSiteConfig = (
    siteKey: string,
    siteConfig: UpstreamBalanceSiteConfig
  ) => {
    if (!data || !isRoot) return
    const next: UpstreamBalanceSetting = {
      ...data.settings,
      sites: {
        ...data.settings.sites,
        [siteKey]: siteConfig,
      },
    }
    saveSettingsMutation.mutate(next)
  }

  const handleQuickSetProvider = (
    siteKey: string,
    provider: UpstreamProviderType
  ) => {
    if (!data || !isRoot) return
    const existingSite = data.settings.sites[siteKey]
    const next: UpstreamBalanceSetting = {
      ...data.settings,
      sites: {
        ...data.settings.sites,
        [siteKey]: {
          name: existingSite?.name ?? '',
          provider_type: provider,
          cny_rate: existingSite?.cny_rate ?? null,
          manual_balance_cny: existingSite?.manual_balance_cny ?? null,
          reference_total_cny: existingSite?.reference_total_cny ?? null,
          alert_enabled: existingSite?.alert_enabled ?? true,
          min_balance_cny: existingSite?.min_balance_cny ?? null,
          min_percent: existingSite?.min_percent ?? null,
          user_id: existingSite?.user_id ?? '',
          note: existingSite?.note ?? '',
        },
      },
    }
    saveSettingsMutation.mutate(next, {
      onSuccess: () => {
        if (provider === 'new_api' || provider === 'sub2api') {
          refreshMutation.mutate({ site_key: siteKey, send_alerts: false })
        }
      },
    })
  }

  const handleSaveChannelConfig = (
    channelId: number,
    channelConfig: UpstreamBalanceChannelConfig
  ) => {
    if (!data || !isRoot) return
    const next: UpstreamBalanceSetting = {
      ...data.settings,
      channels: {
        ...data.settings.channels,
        [String(channelId)]: channelConfig,
      },
    }
    saveSettingsMutation.mutate(next)
  }

  const renderMainBody = () => {
    if (overviewQuery.isLoading) {
      return (
        <LoadingState message={t('Loading upstream balance overview...')} />
      )
    }
    if (overviewQuery.isError && !data) {
      return (
        <ErrorState
          title={t('Failed to load upstream balance overview')}
          onRetry={() => {
            void overviewQuery.refetch()
          }}
        />
      )
    }
    if (!data) {
      return null
    }
    const thresholdSummary =
      [
        data.settings.default_min_balance_cny != null &&
        data.settings.default_min_balance_cny > 0
          ? `< ${formatCNY(data.settings.default_min_balance_cny, locale)}`
          : null,
        data.settings.default_min_percent != null &&
        data.settings.default_min_percent > 0
          ? `< ${formatPercentValue(data.settings.default_min_percent, locale)}`
          : null,
      ]
        .filter(Boolean)
        .join(' / ') || t('No default threshold set')

    const lowAlertTotal = data.summary.low_sites + data.summary.low_channels

    return (
      <div className='space-y-5'>
        {overviewQuery.isRefetchError ? (
          <Alert variant='destructive'>
            <AlertTriangle aria-hidden='true' />
            <AlertTitle>
              {t('Refresh failed. Showing the last known balances.')}
            </AlertTitle>
          </Alert>
        ) : null}
        {pendingCount > 0 ? (
          <Alert className='border-amber-500/40 bg-amber-500/5'>
            <AlertTriangle
              className='text-amber-700 dark:text-amber-300'
              aria-hidden='true'
            />
            <AlertTitle>
              {t('{{count}} pending price checks', { count: pendingCount })}
            </AlertTitle>
            <AlertDescription className='text-xs'>
              {t(
                'Unpriced requests have not been deducted. Check the costs and verify the balance with the supplier.'
              )}
            </AlertDescription>
          </Alert>
        ) : null}
        {!data.meta.email_configured ? (
          <div className='flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/30 bg-amber-500/8 px-3.5 py-2 text-xs'>
            <div className='flex min-w-0 items-center gap-2 text-amber-800 dark:text-amber-200'>
              <MailWarning
                className='h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400'
                aria-hidden='true'
              />
              <span className='font-medium'>
                {t('Email delivery not configured')}
              </span>
              <span className='text-warning'>
                {t(
                  'Configure SMTP or Resend email settings before low-balance email alerts can be delivered.'
                )}
              </span>
            </div>
            {isRoot ? (
              <Button
                size='xs'
                variant='outline'
                render={<Link to='/system-settings/operations' />}
              >
                {t('Go to Email Settings')}
              </Button>
            ) : null}
          </div>
        ) : null}

        <div
          data-slot='upstream-balance-workspace'
          className='mr-card-paper overflow-hidden'
        >
          <div className='grid grid-cols-1 gap-y-1 py-1 sm:grid-cols-2 sm:divide-x lg:grid-cols-4'>
            <div className='flex items-start justify-between gap-3 px-4 py-3'>
              <div className='min-w-0 space-y-0.5'>
                <p className='text-muted-foreground flex items-center gap-1.5 text-xs'>
                  <Wallet className='h-3.5 w-3.5 shrink-0' aria-hidden='true' />
                  <span className='truncate'>
                    {t('Total Monitored Balance')}
                  </span>
                </p>
                <p className='text-xl font-semibold tracking-tight tabular-nums'>
                  {formatCNY(data.summary.total_balance_cny, locale, 6)}
                </p>
                <p className='text-muted-foreground truncate text-[11px] tabular-nums'>
                  {formatUSD(data.summary.total_balance_usd, locale)} ·{' '}
                  {t('Last checked: {{time}}', {
                    time: formatCheckTime(data.meta.last_checked_at, locale),
                  })}
                </p>
              </div>
            </div>

            <div className='flex items-start justify-between gap-3 px-4 py-3'>
              <div className='min-w-0 space-y-0.5'>
                <p className='text-muted-foreground flex items-center gap-1.5 text-xs'>
                  <Globe className='h-3.5 w-3.5 shrink-0' aria-hidden='true' />
                  <span className='truncate'>{t('Monitored Sites')}</span>
                </p>
                <p className='text-xl font-semibold tracking-tight tabular-nums'>
                  {displayCounts.monitored} / {displayCounts.total}
                </p>
                <p className='text-muted-foreground truncate text-[11px] tabular-nums'>
                  {mergeSameOrigin && mergeableDiffCount > 0
                    ? t('Merged from {{count}} endpoints', {
                        count: data.summary.total_sites,
                      })
                    : t('{{count}} unconfigured · {{ignored}} ignored', {
                        count: displayCounts.unconfigured,
                        ignored: displayCounts.ignored,
                      })}
                </p>
              </div>
            </div>

            <button
              type='button'
              onClick={() => setActiveTab(lowAlertTotal > 0 ? 'low' : 'all')}
              className='hover:bg-muted/35 flex items-start justify-between gap-3 px-4 py-3 text-left transition-colors'
            >
              <div className='min-w-0 space-y-0.5'>
                <p className='text-muted-foreground flex items-center gap-1.5 text-xs'>
                  <AlertTriangle
                    className={cn(
                      'h-3.5 w-3.5 shrink-0',
                      lowAlertTotal > 0 && 'text-amber-500'
                    )}
                    aria-hidden='true'
                  />
                  <span className='truncate'>{t('Low Balance Alerts')}</span>
                </p>
                <p
                  className={cn(
                    'text-xl font-semibold tracking-tight tabular-nums',
                    lowAlertTotal > 0 && 'text-amber-600 dark:text-amber-400'
                  )}
                >
                  {lowAlertTotal}
                </p>
                <p className='text-muted-foreground truncate text-[11px] tabular-nums'>
                  {t('{{sites}} site(s) · {{channels}} channel(s)', {
                    sites: data.summary.low_sites,
                    channels: data.summary.low_channels,
                  })}
                </p>
              </div>
            </button>

            <div className='flex items-start justify-between gap-3 px-4 py-3'>
              <div className='min-w-0 space-y-0.5'>
                <p className='text-muted-foreground flex items-center gap-1.5 text-xs'>
                  <Bell className='h-3.5 w-3.5 shrink-0' aria-hidden='true' />
                  <span className='truncate'>{t('Scheduled Monitor')}</span>
                </p>
                <div className='flex items-baseline gap-2'>
                  <p className='text-xl font-semibold tracking-tight tabular-nums'>
                    {data.settings.enabled
                      ? t('Every {{minutes}} min', {
                          minutes: data.settings.check_interval_minutes,
                        })
                      : t('Paused')}
                  </p>
                </div>
                <p className='text-muted-foreground truncate text-[11px] tabular-nums'>
                  {thresholdSummary} ·{' '}
                  {t('{{enabled}}/{{total}} active', {
                    enabled: displayCounts.enabledChannels,
                    total: displayCounts.totalChannels,
                  })}
                </p>
              </div>
            </div>
          </div>

          <UpstreamFlowPanel
            overview={data}
            sites={displaySites}
            locale={locale}
            selection={flowSelection}
            onSelectionChange={handleFlowSelectionChange}
            onSelectionDetailChange={setFlowSelectionDetail}
            filters={flowFilters}
            onFiltersChange={setFlowFilters}
            onMatchedSiteKeysChange={setFilteredFlowSiteKeys}
            embedded
          />
        </div>

        <div className='space-y-4'>
          <div className='flex flex-wrap items-center justify-between gap-3'>
            <div className='flex flex-wrap items-center gap-2'>
              <Tabs
                value={activeTab}
                onValueChange={(value) => setActiveTab(value as FilterTab)}
                className='w-full max-w-full min-w-0 sm:w-fit'
              >
                <TabsList className='h-auto w-full max-w-full flex-wrap sm:h-8 sm:w-fit sm:flex-nowrap'>
                  <TabsTrigger value='all'>
                    {t('All')} ({displayCounts.total})
                  </TabsTrigger>
                  <TabsTrigger value='monitored'>
                    {t('Monitored')} ({displayCounts.monitored})
                  </TabsTrigger>
                  <TabsTrigger value='low'>
                    {t('Low Alert')} ({displayCounts.low})
                  </TabsTrigger>
                  <TabsTrigger value='unconfigured'>
                    {t('Unconfigured')} ({displayCounts.unconfigured})
                  </TabsTrigger>
                  <TabsTrigger value='ignored'>
                    {t('Ignored')} ({displayCounts.ignored})
                  </TabsTrigger>
                </TabsList>
              </Tabs>

              {linkedSiteKeys.size > 0 ? (
                <div
                  data-slot='upstream-flow-linkage-bar'
                  className='border-primary/30 bg-primary/8 inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs'
                >
                  <GitBranch
                    className='text-primary h-3.5 w-3.5 shrink-0'
                    aria-hidden='true'
                  />
                  <span className='font-medium'>{linkageBarTitle}</span>
                  <Button
                    type='button'
                    size='xs'
                    variant={filterByFlowSelection ? 'default' : 'ghost'}
                    className='h-5 gap-1 rounded-full px-2 text-[11px]'
                    onClick={() => setFilterByFlowSelection((prev) => !prev)}
                  >
                    <Filter className='h-3 w-3' aria-hidden='true' />
                    {filterByFlowSelection
                      ? t('Show all')
                      : t('Only linked ({{count}})', {
                          count: linkedSiteKeys.size,
                        })}
                  </Button>
                  <button
                    type='button'
                    onClick={() => {
                      handleFlowSelectionChange(undefined)
                      setFlowFilters(EMPTY_UPSTREAM_FLOW_FILTERS)
                    }}
                    aria-label={t('Clear topology link')}
                    className='text-muted-foreground hover:text-foreground inline-flex h-4 w-4 items-center justify-center rounded-full'
                  >
                    <X className='h-3 w-3' aria-hidden='true' />
                  </button>
                </div>
              ) : null}
            </div>

            <div className='flex flex-wrap items-center gap-2.5'>
              <div className='bg-muted/35 flex items-center gap-2 rounded-lg border px-2.5 py-1.5'>
                <Layers
                  className='text-muted-foreground h-3.5 w-3.5 shrink-0'
                  aria-hidden='true'
                />
                <Switch
                  id='ub-merge-same-origin'
                  checked={mergeSameOrigin}
                  onCheckedChange={handleToggleMergeSameOrigin}
                />
                <Label
                  htmlFor='ub-merge-same-origin'
                  className='cursor-pointer text-xs font-medium'
                >
                  {t('Merge same origin')}
                </Label>
                {mergeableDiffCount > 0 ? (
                  <Badge
                    variant='secondary'
                    className='h-4 px-1.5 text-[10px] font-normal tabular-nums'
                  >
                    {data.sites.length} → {mergedSites.length}
                  </Badge>
                ) : null}
              </div>

              <div className='relative w-64'>
                <Search className='text-muted-foreground pointer-events-none absolute top-1/2 left-2.5 h-4 w-4 -translate-y-1/2' />
                <Input
                  value={keyword}
                  onChange={(event) => setKeyword(event.target.value)}
                  placeholder={t('Search site, URL, or channel...')}
                  className='pl-8'
                />
              </div>
            </div>
          </div>

          {filteredSites.length === 0 ? (
            <EmptyState
              title={t('No upstream sites found')}
              description={
                data.summary.total_sites === 0
                  ? t(
                      'Add channels in Channel Management to monitor their balances here.'
                    )
                  : t(
                      'No upstream sites match the current filter or search query.'
                    )
              }
            />
          ) : (
            <div
              data-slot='upstream-balance-site-grid'
              className='grid grid-cols-1 items-start gap-4 md:grid-cols-2 xl:grid-cols-3'
            >
              {filteredSites.map((site) => (
                <SiteCard
                  key={site.site_key}
                  site={site}
                  constituentSites={site.constituentSites}
                  flowColor={siteColorMap.get(site.site_key)}
                  isFlowHighlighted={linkedSiteKeys.has(site.site_key)}
                  isFlowDimmed={
                    linkedSiteKeys.size > 0 &&
                    !linkedSiteKeys.has(site.site_key)
                  }
                  locale={locale}
                  isRoot={isRoot}
                  isRefreshing={refreshMutation.isPending}
                  refreshingSiteKey={refreshTarget.siteKey}
                  refreshingChannelId={refreshTarget.channelId}
                  onRefreshSite={(siteKey) =>
                    refreshMutation.mutate({
                      site_key: siteKey,
                      send_alerts: false,
                    })
                  }
                  onRefreshChannel={(channelId) =>
                    refreshMutation.mutate({
                      channel_id: channelId,
                      send_alerts: false,
                    })
                  }
                  onQuickSetProvider={handleQuickSetProvider}
                  onEditSite={(targetSite) =>
                    setEditingSiteTarget({
                      site: targetSite,
                      constituentSites: site.constituentSites,
                    })
                  }
                  onManualBalance={(targetSite) =>
                    setEditingSiteTarget({
                      site: targetSite,
                      constituentSites: site.constituentSites,
                      initialProviderType: 'manual',
                    })
                  }
                  onHighlightInFlow={handleToggleSiteFlowHighlight}
                  onEditChannel={(targetSite, channel) =>
                    setEditingChannelTarget({
                      siteName: targetSite.display_name,
                      siteKey: channel.snapshot.site_key || targetSite.site_key,
                      officialProvider: targetSite.official_provider,
                      channel,
                    })
                  }
                />
              ))}
            </div>
          )}
        </div>
      </div>
    )
  }

  return (
    <SectionPageLayout stackActionsOnMobile>
      <SectionPageLayout.Title>{t('Upstream Balance')}</SectionPageLayout.Title>
      <SectionPageLayout.Subtitle>
        {t('Unified supply topology, upstream balances, and alert monitoring')}
      </SectionPageLayout.Subtitle>
      <SectionPageLayout.Actions>
        <Button
          type='button'
          variant='outline'
          disabled={refreshMutation.isPending || overviewQuery.isLoading}
          onClick={() => refreshMutation.mutate({ send_alerts: false })}
        >
          <RefreshCw
            className={cn(
              'mr-1.5 h-4 w-4',
              refreshMutation.isPending && 'animate-spin'
            )}
          />
          {t('Refresh all')}
        </Button>
        {isRoot ? (
          <>
            <Button
              type='button'
              variant='outline'
              disabled={refreshMutation.isPending || overviewQuery.isLoading}
              onClick={() => refreshMutation.mutate({ send_alerts: true })}
            >
              <Bell className='mr-1.5 h-4 w-4' />
              {t('Check & Alert Now')}
            </Button>
            <Button
              type='button'
              disabled={overviewQuery.isLoading}
              onClick={() => setGlobalSettingsOpen(true)}
            >
              <Settings2 className='mr-1.5 h-4 w-4' />
              {t('Alert Settings')}
            </Button>
          </>
        ) : null}
      </SectionPageLayout.Actions>

      <SectionPageLayout.Content>
        {renderMainBody()}

        <GlobalSettingsDialog
          open={isRoot && globalSettingsOpen}
          onOpenChange={setGlobalSettingsOpen}
          settings={data?.settings}
          sites={data?.sites}
          locale={locale}
          emailConfigured={data?.meta.email_configured ?? false}
          isSaving={saveSettingsMutation.isPending}
          isSendingTest={testEmailMutation.isPending}
          onSave={handleSaveGlobalSettings}
          onTestEmail={async (notifyEmails) => {
            await testEmailMutation.mutateAsync({ notify_emails: notifyEmails })
          }}
          onConfigureManualSite={(targetSite) => {
            setGlobalSettingsOpen(false)
            setEditingSiteTarget({
              site: targetSite,
              initialProviderType: 'manual',
            })
          }}
        />

        <SiteConfigDialog
          open={isRoot && editingSiteTarget !== null}
          onOpenChange={(open) => {
            if (!open) setEditingSiteTarget(null)
          }}
          site={editingSiteTarget?.site ?? null}
          constituentSites={editingSiteTarget?.constituentSites}
          onSelectSite={(nextSite) =>
            setEditingSiteTarget((prev) =>
              prev
                ? {
                    site: nextSite,
                    constituentSites: prev.constituentSites,
                  }
                : null
            )
          }
          initialProviderType={editingSiteTarget?.initialProviderType}
          defaultExchangeRate={data?.meta.default_usd_exchange_rate ?? 7.3}
          locale={locale}
          isSaving={saveSettingsMutation.isPending}
          onSave={handleSaveSiteConfig}
        />

        <ChannelConfigDialog
          open={isRoot && editingChannelTarget !== null}
          onOpenChange={(open) => {
            if (!open) setEditingChannelTarget(null)
          }}
          channel={editingChannelTarget?.channel ?? null}
          siteName={editingChannelTarget?.siteName ?? ''}
          siteKey={editingChannelTarget?.siteKey}
          officialProvider={editingChannelTarget?.officialProvider}
          onConfigureSiteBalance={
            editingChannelTarget
              ? () => {
                  const rawSite = (data?.sites ?? []).find(
                    (item) => item.site_key === editingChannelTarget.siteKey
                  )
                  setEditingChannelTarget(null)
                  if (rawSite) {
                    setEditingSiteTarget({
                      site: rawSite,
                      initialProviderType: 'manual',
                    })
                  }
                }
              : undefined
          }
          isSaving={saveSettingsMutation.isPending}
          onSave={handleSaveChannelConfig}
        />
      </SectionPageLayout.Content>
    </SectionPageLayout>
  )
}
