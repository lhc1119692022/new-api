import {
  AlertTriangle,
  Bell,
  ChevronDown,
  ChevronRight,
  Clock,
  GitBranch,
  Globe,
  RefreshCw,
  Settings2,
  SlidersHorizontal,
} from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { GroupBadge } from '@/components/group-badge'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible'
import { Progress } from '@/components/ui/progress'
import { cn } from '@/lib/utils'

import {
  formatCNY,
  formatCheckTime,
  formatPercentValue,
  formatRate,
  formatUSD,
  getBalanceSourceLabel,
  getPercentSourceLabel,
  getProviderLabel,
  getWindowPeriodLabel,
} from '../lib/format'
import type {
  UpstreamBalanceChannelView,
  UpstreamBalanceSiteView,
  UpstreamBalanceStatus,
  UpstreamProviderType,
} from '../types'
import { ManualUsageDetails } from './manual-usage-details'

interface SiteCardProps {
  site: UpstreamBalanceSiteView
  constituentSites?: UpstreamBalanceSiteView[]
  flowColor?: string
  isFlowHighlighted?: boolean
  isFlowDimmed?: boolean
  locale: string | undefined
  isRoot: boolean
  isRefreshing: boolean
  refreshingSiteKey: string | null
  refreshingChannelId: number | null
  onRefreshSite: (siteKey: string) => void
  onRefreshChannel: (channelId: number) => void
  onQuickSetProvider: (siteKey: string, provider: UpstreamProviderType) => void
  onEditSite: (site: UpstreamBalanceSiteView) => void
  onManualBalance?: (site: UpstreamBalanceSiteView) => void
  onHighlightInFlow?: (siteKey: string) => void
  onEditChannel: (
    site: UpstreamBalanceSiteView,
    channel: UpstreamBalanceChannelView
  ) => void
}

function StatusBadge(props: { status: UpstreamBalanceStatus }) {
  const { t } = useTranslation()
  switch (props.status) {
    case 'low':
      return (
        <Badge variant='destructive' className='gap-1'>
          <AlertTriangle className='h-3 w-3' />
          {t('Low balance')}
        </Badge>
      )
    case 'error':
      return <Badge variant='destructive'>{t('Query failed')}</Badge>
    case 'ok':
      return (
        <Badge
          variant='secondary'
          className='bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
        >
          {t('Healthy')}
        </Badge>
      )
    case 'unlimited':
      return <Badge variant='secondary'>{t('Unlimited')}</Badge>
    case 'follows_site':
      return <Badge variant='outline'>{t('Follows site balance')}</Badge>
    case 'ignored':
      return <Badge variant='outline'>{t('Ignored')}</Badge>
    default:
      return (
        <Badge
          variant='outline'
          className='border-amber-500/40 text-amber-700 dark:text-amber-300'
        >
          {t('Unconfigured')}
        </Badge>
      )
  }
}

function ChannelStatusTag(props: { channelStatus: number }) {
  const { t } = useTranslation()
  if (props.channelStatus === 1) {
    return null
  }
  if (props.channelStatus === 3) {
    return (
      <Badge variant='destructive' className='text-[11px]'>
        {t('Auto disabled')}
      </Badge>
    )
  }
  return (
    <Badge variant='outline' className='text-[11px]'>
      {t('Disabled')}
    </Badge>
  )
}

interface SiteChannelItemProps {
  site: UpstreamBalanceSiteView
  channel: UpstreamBalanceChannelView
  locale: string | undefined
  isRoot: boolean
  isRefreshing: boolean
  onRefreshChannel: (channelId: number) => void
  onEditChannel: (
    site: UpstreamBalanceSiteView,
    channel: UpstreamBalanceChannelView
  ) => void
}

function SiteChannelItem(props: SiteChannelItemProps) {
  const { t } = useTranslation()
  const channel = props.channel
  const chSnap = channel.snapshot
  const chPercentSrc = getPercentSourceLabel(chSnap.percent_source, t)
  const isChannelStaleBalance =
    chSnap.status === 'error' &&
    (chSnap.balance_cny != null || chSnap.balance_usd != null)
  const channelStaleLabel = chSnap.last_success_at
    ? t('Last known balance · {{time}}', {
        time: formatCheckTime(chSnap.last_success_at, props.locale),
      })
    : t('Last known balance')

  return (
    <div
      className={cn(
        'space-y-1.5',
        chSnap.status === 'low'
          ? 'border-destructive/50 bg-destructive/5 rounded-lg border p-2.5'
          : 'pt-1'
      )}
    >
      <div className='flex items-start justify-between gap-1.5'>
        <div className='min-w-0 flex-1 space-y-1'>
          <div className='flex flex-wrap items-center gap-x-1.5 gap-y-0.5'>
            <span className='text-xs font-medium break-words'>
              {channel.channel_name}
            </span>
            <span className='text-muted-foreground font-mono text-[11px]'>
              #{channel.channel_id}
            </span>
          </div>
          <div className='flex flex-wrap items-center gap-1'>
            <Badge variant='outline' className='text-[11px]'>
              {channel.channel_type_name}
            </Badge>
            {channel.group ? <GroupBadge group={channel.group} /> : null}
            {channel.budget_stopped ? (
              <Badge variant='destructive'>
                {t('Budget exhausted · routing paused')}
              </Badge>
            ) : (
              <ChannelStatusTag channelStatus={channel.channel_status} />
            )}
            <StatusBadge status={chSnap.status} />
          </div>
        </div>

        <div className='flex shrink-0 items-center gap-0.5'>
          {channel.effective_provider &&
          channel.effective_provider !== 'ignore' &&
          channel.effective_provider !== 'manual' ? (
            <Button
              type='button'
              size='icon-xs'
              variant='ghost'
              disabled={props.isRefreshing}
              onClick={() => props.onRefreshChannel(channel.channel_id)}
              aria-label={t('Refresh channel {{name}}', {
                name: channel.channel_name,
              })}
              title={t('Refresh channel {{name}}', {
                name: channel.channel_name,
              })}
            >
              <RefreshCw
                className={cn(
                  'h-3.5 w-3.5',
                  props.isRefreshing && 'animate-spin'
                )}
                aria-hidden='true'
              />
            </Button>
          ) : null}
          {props.isRoot ? (
            <Button
              type='button'
              size='icon-xs'
              variant='ghost'
              onClick={() => props.onEditChannel(props.site, channel)}
              aria-label={t('Configure channel {{name}}', {
                name: channel.channel_name,
              })}
              title={t('Configure channel {{name}}', {
                name: channel.channel_name,
              })}
            >
              <SlidersHorizontal className='h-3.5 w-3.5' aria-hidden='true' />
            </Button>
          ) : null}
        </div>
      </div>

      {chSnap.has_independent_limit ? (
        <div className='flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs'>
          <span
            className={cn(
              'font-semibold tabular-nums',
              chSnap.status === 'low' && 'text-destructive',
              isChannelStaleBalance && 'text-muted-foreground'
            )}
          >
            {t('Channel quota: {{cny}}', {
              cny: formatCNY(
                chSnap.balance_cny,
                props.locale,
                channel.effective_provider === 'manual' ? 6 : 2
              ),
            })}
            {chSnap.balance_usd != null
              ? ` (${formatUSD(chSnap.balance_usd, props.locale)})`
              : ''}
          </span>
          {isChannelStaleBalance ? (
            <span className='text-amber-600 tabular-nums dark:text-amber-400'>
              {channelStaleLabel}
            </span>
          ) : null}
          {chSnap.total_cny != null ? (
            <span className='text-muted-foreground tabular-nums'>
              {t('Limit: {{cny}}', {
                cny: formatCNY(chSnap.total_cny, props.locale),
              })}
            </span>
          ) : null}
          {chSnap.remaining_percent != null ? (
            <span className='text-muted-foreground tabular-nums'>
              {t('Remaining: {{pct}}', {
                pct: formatPercentValue(chSnap.remaining_percent, props.locale),
              })}
              {chPercentSrc ? ` (${chPercentSrc})` : ''}
            </span>
          ) : null}
          {chSnap.expires_at ? (
            <span className='text-muted-foreground tabular-nums'>
              {t('Expires: {{time}}', {
                time: formatCheckTime(chSnap.expires_at, props.locale),
              })}
            </span>
          ) : null}
        </div>
      ) : null}

      {channel.effective_provider === 'manual' &&
      channel.config.manual_balance_cny != null &&
      !chSnap.follows_site_balance ? (
        <ManualUsageDetails
          principal={channel.config.manual_balance_cny}
          balance={chSnap.balance_cny}
          usage={channel.manual_usage}
        />
      ) : null}

      {!chSnap.has_independent_limit &&
      chSnap.follows_site_balance &&
      !props.site.official_provider ? (
        <p className='text-muted-foreground text-xs'>
          {t('Unlimited API key — spends directly from site account balance.')}
        </p>
      ) : null}

      {chSnap.has_independent_limit && chSnap.remaining_percent != null ? (
        <Progress
          value={Math.max(0, Math.min(100, chSnap.remaining_percent))}
          className={cn(
            'pt-0.5',
            isChannelStaleBalance && 'opacity-60',
            chSnap.status === 'low' &&
              '[&_[data-slot=progress-indicator]]:bg-destructive'
          )}
        />
      ) : null}

      {chSnap.windows && chSnap.windows.length > 0 ? (
        <div className='flex flex-wrap gap-1 pt-0.5'>
          {chSnap.windows.map((win) => (
            <Badge
              key={win.period}
              variant='secondary'
              className='text-[11px] font-normal tabular-nums'
            >
              {getWindowPeriodLabel(win.period, t)}:{' '}
              {win.remaining_cny != null
                ? `${formatCNY(win.remaining_cny, props.locale)} / ${formatCNY(win.limit_cny, props.locale)}`
                : formatCNY(win.limit_cny, props.locale)}
              {win.remaining_percent != null
                ? ` (${formatPercentValue(win.remaining_percent, props.locale)})`
                : ''}
            </Badge>
          ))}
        </div>
      ) : null}

      {chSnap.error ? (
        <p className='text-destructive text-xs break-words'>{chSnap.error}</p>
      ) : null}
    </div>
  )
}

export function SiteCard(props: SiteCardProps) {
  const { t } = useTranslation()
  const site = props.site
  const snap = site.snapshot
  const isOfficial = Boolean(site.official_provider)
  const [expanded, setExpanded] = useState(
    () =>
      isOfficial || site.limited_channel_count > 0 || site.low_channel_count > 0
  )

  const isThisSiteRefreshing =
    props.isRefreshing &&
    (props.refreshingSiteKey === null ||
      props.refreshingSiteKey === site.site_key)
  const isUnconfigured = snap.status === 'unconfigured'
  const isIgnored = snap.status === 'ignored'
  const isLow = snap.status === 'low' || site.low_channel_count > 0
  const isStaleBalance =
    snap.status === 'error' &&
    (snap.unlimited || snap.balance_cny != null || snap.balance_usd != null)
  const constituentSites = props.constituentSites ?? [site]
  const isMergedOrigin = constituentSites.length > 1
  const primarySite =
    constituentSites.find((item) => item.site_key === site.site_key) ?? site
  const manualSites = constituentSites.filter(
    (item) =>
      item.effective_provider === 'manual' &&
      item.config.manual_balance_cny != null
  )
  const pendingManualSites = isMergedOrigin
    ? constituentSites.filter(
        (item) =>
          item.snapshot.status === 'unconfigured' ||
          item.snapshot.status === 'error'
      )
    : []
  const canRemoteRefresh =
    !isUnconfigured && !isIgnored && site.effective_provider !== 'manual'
  const balanceSourceLabel = getBalanceSourceLabel(snap.balance_source, t)
  const percentSourceLabel = getPercentSourceLabel(snap.percent_source, t)

  const alertRuleParts = [
    site.effective_min_balance_cny != null
      ? `< ${formatCNY(site.effective_min_balance_cny, props.locale)}`
      : null,
    site.effective_min_percent != null
      ? `< ${formatPercentValue(site.effective_min_percent, props.locale)}`
      : null,
  ].filter(Boolean)

  let alertRuleText = t('Not set')
  if (isUnconfigured) {
    alertRuleText = t('Not set')
  } else if (isIgnored || !site.effective_alert_enabled) {
    alertRuleText = t('Disabled')
  } else if (alertRuleParts.length > 0) {
    alertRuleText = alertRuleParts.join(' / ')
  }

  const sourceLabel = isOfficial ? t('Official channels') : site.site_key
  let subtitleText = sourceLabel
  if (isMergedOrigin) {
    subtitleText = constituentSites.map((item) => item.site_key).join(' · ')
  } else if (site.config.note) {
    subtitleText = `${sourceLabel} · ${site.config.note}`
  }

  const renderBalancePanel = () => {
    if (isUnconfigured) {
      return (
        <>
          <div className='flex h-[60px] flex-col justify-between'>
            <span className='text-muted-foreground h-4 text-xs leading-4'>
              {t('Site Account Balance')}
            </span>
            <span className='text-muted-foreground/60 h-7 text-2xl leading-7 font-bold tabular-nums'>
              —
            </span>
            <p className='text-muted-foreground h-4 truncate text-xs leading-4'>
              {t('Unconfigured')}
            </p>
          </div>
          <div className='flex h-[52px] flex-wrap items-center gap-1.5 pt-2'>
            {props.isRoot ? (
              <>
                {!isOfficial ? (
                  <>
                    <Button
                      type='button'
                      size='xs'
                      variant='secondary'
                      onClick={() =>
                        props.onQuickSetProvider(site.site_key, 'new_api')
                      }
                    >
                      {t('Set as New API')}
                    </Button>
                    <Button
                      type='button'
                      size='xs'
                      variant='secondary'
                      onClick={() =>
                        props.onQuickSetProvider(site.site_key, 'sub2api')
                      }
                    >
                      {t('Set as Sub2API')}
                    </Button>
                  </>
                ) : null}
                {props.onManualBalance ? (
                  <Button
                    type='button'
                    size='xs'
                    variant='outline'
                    onClick={() => props.onManualBalance?.(primarySite)}
                  >
                    {t('Manual balance')}
                  </Button>
                ) : null}
                <Button
                  type='button'
                  size='xs'
                  variant='ghost'
                  onClick={() =>
                    props.onQuickSetProvider(site.site_key, 'ignore')
                  }
                >
                  {t('Ignore')}
                </Button>
              </>
            ) : (
              <span className='text-muted-foreground text-xs'>
                {t('Unconfigured')}
              </span>
            )}
          </div>
        </>
      )
    }

    if (isIgnored) {
      return (
        <>
          <div className='flex h-[60px] flex-col justify-between'>
            <span className='text-muted-foreground h-4 text-xs leading-4'>
              {t('Site Account Balance')}
            </span>
            <span className='text-muted-foreground/60 h-7 text-2xl leading-7 font-bold tabular-nums'>
              —
            </span>
            <p className='text-muted-foreground h-4 truncate text-xs leading-4'>
              {t('Ignored')}
            </p>
          </div>
          <div className='flex h-[52px] items-center justify-between gap-2 pt-2'>
            <span className='text-muted-foreground text-xs'>
              {t('Remaining Ratio')}
            </span>
            <span className='text-muted-foreground text-xs'>-</span>
          </div>
        </>
      )
    }

    const usedText =
      snap.used_usd != null && manualSites.length === 0
        ? `${t('Used: {{amount}}', {
            amount: formatCNY(
              snap.used_usd * site.effective_cny_rate,
              props.locale
            ),
          })} (${formatUSD(snap.used_usd, props.locale)})`
        : ''
    const staleBalanceLabel = snap.last_success_at
      ? t('Last known balance · {{time}}', {
          time: formatCheckTime(snap.last_success_at, props.locale),
        })
      : t('Last known balance')
    let balanceCaption = usedText
    if (isStaleBalance) {
      balanceCaption = usedText
        ? `${staleBalanceLabel} · ${usedText}`
        : staleBalanceLabel
    }

    return (
      <>
        <div className='flex h-[60px] flex-col justify-between'>
          <div className='text-muted-foreground flex h-4 items-center justify-between gap-2 text-xs leading-4'>
            <span className='shrink-0'>{t('Site Account Balance')}</span>
            {balanceSourceLabel ? (
              <span className='truncate' title={balanceSourceLabel}>
                {balanceSourceLabel}
              </span>
            ) : null}
          </div>
          <div className='flex h-7 items-baseline gap-2 overflow-hidden'>
            <span
              className={cn(
                'truncate text-2xl leading-7 font-bold tracking-tight tabular-nums',
                snap.status === 'low' && 'text-destructive',
                isStaleBalance && 'text-muted-foreground'
              )}
            >
              {snap.unlimited
                ? t('Unlimited')
                : formatCNY(
                    snap.balance_cny,
                    props.locale,
                    manualSites.length > 0 ? 6 : 2
                  )}
            </span>
            {snap.balance_usd != null ? (
              <span className='text-muted-foreground shrink-0 text-xs tabular-nums'>
                ({formatUSD(snap.balance_usd, props.locale)})
              </span>
            ) : null}
          </div>
          <p
            className={cn(
              'h-4 truncate text-xs leading-4 tabular-nums',
              isStaleBalance
                ? 'text-amber-600 dark:text-amber-400'
                : 'text-muted-foreground'
            )}
            title={balanceCaption || undefined}
          >
            {balanceCaption || '\u00A0'}
          </p>
        </div>

        <div className='flex h-[52px] flex-col justify-between pt-2'>
          {snap.error ? (
            <div className='flex h-full items-center justify-between gap-2'>
              <span
                className='text-destructive line-clamp-2 text-xs leading-4 break-words'
                title={snap.error}
              >
                {snap.error}
              </span>
              {props.isRoot ? (
                <div className='flex shrink-0 items-center gap-1'>
                  {props.onManualBalance ? (
                    <Button
                      type='button'
                      size='xs'
                      variant='secondary'
                      onClick={() => props.onManualBalance?.(primarySite)}
                    >
                      {t('Manual balance')}
                    </Button>
                  ) : null}
                  <Button
                    type='button'
                    size='xs'
                    variant='outline'
                    onClick={() => props.onEditSite(primarySite)}
                  >
                    {t('Check site settings')}
                  </Button>
                </div>
              ) : null}
            </div>
          ) : (
            <>
              <div className='flex h-4 items-center justify-between gap-2 text-xs leading-4'>
                <span className='text-muted-foreground truncate'>
                  {t('Remaining Ratio')}
                  {percentSourceLabel ? ` · ${percentSourceLabel}` : ''}
                </span>
                <span className='shrink-0 font-medium tabular-nums'>
                  {formatPercentValue(snap.remaining_percent, props.locale)}
                </span>
              </div>
              {snap.remaining_percent != null ? (
                <>
                  <div className='flex h-2 items-center'>
                    <Progress
                      value={Math.max(0, Math.min(100, snap.remaining_percent))}
                      className={cn(
                        'w-full',
                        snap.status === 'low' &&
                          '[&_[data-slot=progress-indicator]]:bg-destructive'
                      )}
                    />
                  </div>
                  <p className='text-muted-foreground h-3.5 truncate text-[11px] leading-3.5 tabular-nums'>
                    {snap.total_cny != null
                      ? t('Total: {{amount}}', {
                          amount: formatCNY(snap.total_cny, props.locale),
                        })
                      : '\u00A0'}
                  </p>
                </>
              ) : (
                <p className='text-muted-foreground line-clamp-2 h-6 text-[11px] leading-3'>
                  {t(
                    'Set a reference budget in site settings to track remaining percentage.'
                  )}
                </p>
              )}
            </>
          )}
        </div>
      </>
    )
  }

  return (
    <Card
      data-slot='upstream-balance-site-card'
      className={cn(
        'gap-0 py-0 transition-all',
        isLow && 'ring-destructive/50',
        props.isFlowHighlighted && 'ring-primary/60 ring-2',
        props.isFlowDimmed && 'opacity-60 hover:opacity-100',
        isIgnored && 'opacity-70'
      )}
    >
      <div
        data-slot='upstream-balance-site-summary'
        className='flex h-[316px] flex-col justify-between gap-3 p-4'
      >
        <div className='flex h-[64px] shrink-0 flex-col justify-between'>
          <div className='flex h-[38px] items-start justify-between gap-2'>
            <div className='min-w-0 flex-1 space-y-0.5'>
              <div className='flex h-5 items-center gap-1.5'>
                {props.flowColor ? (
                  <span
                    className='ring-background inline-block h-2.5 w-2.5 shrink-0 rounded-full ring-2'
                    style={{ backgroundColor: props.flowColor }}
                    aria-hidden='true'
                  />
                ) : (
                  <Globe
                    className='text-muted-foreground h-4 w-4 shrink-0'
                    aria-hidden='true'
                  />
                )}
                <h3
                  className='truncate text-sm leading-5 font-semibold'
                  title={site.display_name}
                >
                  {site.display_name}
                </h3>
              </div>
              <p
                className='text-muted-foreground h-4 truncate text-xs leading-4'
                title={subtitleText}
              >
                <span className={cn(!isOfficial && 'font-mono')}>
                  {sourceLabel}
                </span>
                {isMergedOrigin ? (
                  <span> (+{constituentSites.length - 1})</span>
                ) : null}
                {!isMergedOrigin && site.config.note ? (
                  <span> · {site.config.note}</span>
                ) : null}
              </p>
            </div>

            <div className='flex shrink-0 items-center gap-1'>
              {props.onHighlightInFlow ? (
                <Button
                  type='button'
                  size='icon-sm'
                  variant={props.isFlowHighlighted ? 'default' : 'outline'}
                  aria-pressed={Boolean(props.isFlowHighlighted)}
                  onClick={() => props.onHighlightInFlow?.(site.site_key)}
                  aria-label={t('Highlight in flow diagram')}
                  title={t('Highlight in flow diagram')}
                >
                  <GitBranch className='h-3.5 w-3.5' aria-hidden='true' />
                </Button>
              ) : null}

              {canRemoteRefresh ? (
                <Button
                  type='button'
                  size='icon-sm'
                  variant='outline'
                  disabled={isThisSiteRefreshing}
                  onClick={() => props.onRefreshSite(site.site_key)}
                  aria-label={t('Refresh')}
                  title={t('Refresh')}
                >
                  <RefreshCw
                    className={cn(
                      'h-3.5 w-3.5',
                      isThisSiteRefreshing && 'animate-spin'
                    )}
                    aria-hidden='true'
                  />
                </Button>
              ) : null}

              {props.isRoot ? (
                <Button
                  type='button'
                  size='icon-sm'
                  variant='outline'
                  onClick={() => props.onEditSite(primarySite)}
                  aria-label={t('Configure')}
                  title={t('Configure')}
                >
                  <Settings2 className='h-3.5 w-3.5' aria-hidden='true' />
                </Button>
              ) : null}
            </div>
          </div>

          <div className='flex h-5 items-center gap-1 overflow-hidden'>
            <Badge variant='secondary' className='shrink-0'>
              {getProviderLabel(site.effective_provider, t)}
            </Badge>
            {site.budget_stopped ? (
              <Badge variant='destructive'>
                {t('Budget exhausted · routing paused')}
              </Badge>
            ) : (
              <StatusBadge status={snap.status} />
            )}
            {isMergedOrigin ? (
              <Badge variant='outline' className='shrink-0'>
                {t('Merged ({{count}})', { count: constituentSites.length })}
              </Badge>
            ) : null}
            {pendingManualSites.length > 0 &&
            props.isRoot &&
            props.onManualBalance ? (
              <button
                type='button'
                onClick={() => props.onManualBalance?.(pendingManualSites[0])}
                className='inline-flex h-5 shrink-0 items-center rounded-full border border-amber-500/40 bg-amber-500/10 px-1.5 text-[11px] font-medium text-amber-700 transition-colors hover:bg-amber-500/20 dark:text-amber-300'
              >
                {t('{{count}} need balance', {
                  count: pendingManualSites.length,
                })}
              </button>
            ) : null}
            {site.low_channel_count > 0 ? (
              <Badge variant='destructive' className='shrink-0'>
                {t('{{count}} channel low', {
                  count: site.low_channel_count,
                })}
              </Badge>
            ) : null}
          </div>
        </div>

        <div className='flex h-[132px] shrink-0 flex-col justify-between'>
          {renderBalancePanel()}
        </div>

        <div className='flex h-[52px] shrink-0 flex-col justify-between text-xs'>
          <div className='text-muted-foreground flex h-4 items-center justify-between gap-2 leading-4'>
            <span className='truncate'>
              {t('{{enabled}}/{{total}} enabled channels', {
                enabled: site.enabled_channel_count,
                total: site.channels.length,
              })}
            </span>
            <span className='shrink-0 tabular-nums'>
              1 USD = ¥{formatRate(site.effective_cny_rate, props.locale)}
              {site.custom_cny_rate ? ` (${t('Custom')})` : ''}
            </span>
          </div>

          <div className='flex h-4 items-center justify-between gap-2 leading-4'>
            <div className='flex min-w-0 items-center gap-1'>
              <Bell
                className='text-muted-foreground h-3.5 w-3.5 shrink-0'
                aria-hidden='true'
              />
              <span className='text-muted-foreground shrink-0'>
                {t('Alert Rules:')}
              </span>
              <span
                className={cn(
                  'truncate',
                  !isUnconfigured &&
                    !isIgnored &&
                    site.effective_alert_enabled &&
                    alertRuleParts.length > 0 &&
                    'font-medium tabular-nums'
                )}
              >
                {alertRuleText}
              </span>
            </div>
            <div className='text-muted-foreground flex shrink-0 items-center gap-1 tabular-nums'>
              <Clock className='h-3.5 w-3.5 shrink-0' aria-hidden='true' />
              <span>
                {t('Checked: {{time}}', {
                  time: formatCheckTime(snap.checked_at, props.locale),
                })}
              </span>
            </div>
          </div>

          <p
            className={cn(
              'h-4 truncate leading-4 tabular-nums',
              snap.last_alert_at
                ? 'text-amber-600 dark:text-amber-400'
                : 'text-muted-foreground/60'
            )}
          >
            {t('Last alerted: {{time}}', {
              time: formatCheckTime(snap.last_alert_at, props.locale),
            })}
          </p>
        </div>
      </div>

      {manualSites.length > 0 ? (
        <div className='space-y-3 px-4 pb-2'>
          {manualSites.map((endpoint) => (
            <ManualUsageDetails
              key={endpoint.site_key}
              endpoint={isMergedOrigin ? endpoint.site_key : undefined}
              principal={endpoint.config.manual_balance_cny}
              balance={endpoint.snapshot.balance_cny}
              usage={endpoint.manual_usage}
            />
          ))}
        </div>
      ) : null}

      <div className='px-4 pb-3'>
        <Collapsible open={expanded} onOpenChange={setExpanded}>
          <CollapsibleTrigger
            render={
              <Button
                type='button'
                variant='ghost'
                size='sm'
                className='text-muted-foreground hover:text-foreground h-7 w-full justify-between px-1.5 text-xs'
              />
            }
          >
            <span className='flex items-center gap-1'>
              {expanded ? (
                <ChevronDown className='h-3.5 w-3.5' aria-hidden='true' />
              ) : (
                <ChevronRight className='h-3.5 w-3.5' aria-hidden='true' />
              )}
              {t('Associated channels ({{count}})', {
                count: site.channels.length,
              })}
            </span>
            {site.limited_channel_count > 0 ? (
              <Badge variant='secondary' className='text-[11px]'>
                {t('{{count}} with independent limit', {
                  count: site.limited_channel_count,
                })}
              </Badge>
            ) : null}
          </CollapsibleTrigger>

          <CollapsibleContent className='mt-2 space-y-2'>
            {isMergedOrigin && props.isRoot ? (
              <div className='flex flex-wrap items-center gap-1.5 py-1 text-xs'>
                <span className='text-muted-foreground font-medium'>
                  {t('Merged endpoints')}:
                </span>
                {constituentSites.map((item) => (
                  <Button
                    key={item.site_key}
                    type='button'
                    size='xs'
                    variant='outline'
                    className='h-auto min-h-6 max-w-full flex-wrap gap-1 font-mono text-[11px] wrap-anywhere whitespace-normal'
                    onClick={() => props.onEditSite(item)}
                  >
                    <span>{item.display_name}</span>
                    {item.snapshot.status === 'unconfigured' ? (
                      <span className='font-sans text-[10px] text-amber-600 dark:text-amber-400'>
                        ({t('Unconfigured')})
                      </span>
                    ) : null}
                    {item.effective_provider === 'manual' &&
                    item.snapshot.balance_cny != null ? (
                      <span className='font-sans text-[10px] tabular-nums opacity-80'>
                        ({formatCNY(item.snapshot.balance_cny, props.locale, 6)}
                        )
                      </span>
                    ) : null}
                    <Settings2 className='h-3 w-3' aria-hidden='true' />
                  </Button>
                ))}
              </div>
            ) : null}
            {site.channels.map((channel) => (
              <SiteChannelItem
                key={channel.channel_id}
                site={site}
                channel={channel}
                locale={props.locale}
                isRoot={props.isRoot}
                isRefreshing={
                  props.isRefreshing &&
                  props.refreshingChannelId === channel.channel_id
                }
                onRefreshChannel={props.onRefreshChannel}
                onEditChannel={props.onEditChannel}
              />
            ))}
          </CollapsibleContent>
        </Collapsible>
      </div>
    </Card>
  )
}
