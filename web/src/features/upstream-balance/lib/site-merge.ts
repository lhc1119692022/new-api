import type { UpstreamBalanceSiteView, UpstreamBalanceStatus } from '../types'

export interface MergedUpstreamSiteView extends UpstreamBalanceSiteView {
  isMergedOrigin: boolean
  originDomain: string
  constituentSites: UpstreamBalanceSiteView[]
}

const MULTI_PART_SUFFIXES = new Set([
  'com.cn',
  'net.cn',
  'org.cn',
  'gov.cn',
  'edu.cn',
  'co.uk',
  'org.uk',
  'ac.uk',
  'co.jp',
  'ne.jp',
  'or.jp',
  'com.hk',
  'com.tw',
  'com.sg',
  'com.au',
  'co.kr',
  'com.br',
])

const IPV4_REGEX = /^\d{1,3}(?:\.\d{1,3}){3}$/

export function extractRootDomain(siteKey: string): string {
  const trimmed = siteKey.trim()
  if (!trimmed) return ''
  let hostname = ''
  try {
    hostname = new URL(trimmed).hostname.toLowerCase()
  } catch {
    hostname = trimmed
      .replace(/^https?:\/\//i, '')
      .split('/')[0]
      .split(':')[0]
      .toLowerCase()
  }
  if (
    !hostname ||
    hostname === 'localhost' ||
    hostname.includes(':') ||
    IPV4_REGEX.test(hostname)
  ) {
    return hostname || trimmed.toLowerCase()
  }
  const parts = hostname.split('.').filter(Boolean)
  if (parts.length <= 2) return hostname
  const lastTwo = `${parts.at(-2)}.${parts.at(-1)}`
  if (MULTI_PART_SUFFIXES.has(lastTwo) && parts.length >= 3) {
    return `${parts.at(-3)}.${lastTwo}`
  }
  return lastTwo
}

function statusSortRank(status: UpstreamBalanceStatus): number {
  switch (status) {
    case 'low':
      return 0
    case 'error':
      return 1
    case 'ok':
      return 2
    case 'unlimited':
      return 3
    case 'follows_site':
      return 4
    case 'unconfigured':
      return 5
    case 'ignored':
      return 6
    default:
      return 7
  }
}

function isMonitoredStatus(status: UpstreamBalanceStatus): boolean {
  return status !== 'unconfigured' && status !== 'ignored'
}

function pickPrimarySite(
  sites: UpstreamBalanceSiteView[]
): UpstreamBalanceSiteView {
  const sorted = [...sites].sort((a, b) => {
    const monitoredDiff =
      Number(isMonitoredStatus(b.snapshot.status)) -
      Number(isMonitoredStatus(a.snapshot.status))
    if (monitoredDiff !== 0) return monitoredDiff

    const namedDiff =
      Number(Boolean(b.config.name?.trim())) -
      Number(Boolean(a.config.name?.trim()))
    if (namedDiff !== 0) return namedDiff

    const statusDiff =
      statusSortRank(a.snapshot.status) - statusSortRank(b.snapshot.status)
    if (statusDiff !== 0) return statusDiff

    return (
      a.site_key.length - b.site_key.length ||
      a.site_key.localeCompare(b.site_key)
    )
  })
  return sorted[0] ?? sites[0]
}

function mergeStatus(statuses: UpstreamBalanceStatus[]): UpstreamBalanceStatus {
  if (statuses.includes('error')) return 'error'
  if (statuses.includes('low')) return 'low'
  if (statuses.includes('ok')) return 'ok'
  if (statuses.includes('unlimited')) return 'unlimited'
  if (statuses.includes('unconfigured')) return 'unconfigured'
  return 'ignored'
}

export function mergeUpstreamSitesByOrigin(
  sites: UpstreamBalanceSiteView[]
): MergedUpstreamSiteView[] {
  const buckets = new Map<string, UpstreamBalanceSiteView[]>()
  const order: string[] = []

  for (const site of sites) {
    const domain = extractRootDomain(site.site_key) || site.site_key
    let list = buckets.get(domain)
    if (!list) {
      list = []
      buckets.set(domain, list)
      order.push(domain)
    }
    list.push(site)
  }

  const merged: MergedUpstreamSiteView[] = []
  for (const domain of order) {
    const group = buckets.get(domain) ?? []
    if (group.length === 0) continue
    if (group.length === 1) {
      const only = group[0]
      if (!only) continue
      merged.push({
        ...only,
        isMergedOrigin: false,
        originDomain: domain,
        constituentSites: [only],
      })
      continue
    }

    const primary = pickPrimarySite(group)
    const monitored = group.filter((site) =>
      isMonitoredStatus(site.snapshot.status)
    )
    const combinedChannels = group
      .flatMap((site) => site.channels)
      .sort((a, b) => a.channel_id - b.channel_id)

    const enabledChannelCount = group.reduce(
      (sum, site) => sum + site.enabled_channel_count,
      0
    )
    const limitedChannelCount = group.reduce(
      (sum, site) => sum + site.limited_channel_count,
      0
    )
    const lowChannelCount = group.reduce(
      (sum, site) => sum + site.low_channel_count,
      0
    )

    let snapshot = { ...primary.snapshot }
    if (monitored.length > 1) {
      let balanceCny = 0
      let hasCny = false
      let balanceUsd = 0
      let hasUsd = false
      let totalCny = 0
      let allHaveTotalCny = true
      let latestCheckedAt = 0
      let latestLastSuccessAt = 0
      let earliestErrorLastSuccessAt = 0
      let firstError: string | undefined
      const alertReasons = new Set<'amount' | 'percent'>()

      for (const site of monitored) {
        if (
          site.snapshot.balance_cny != null &&
          Number.isFinite(site.snapshot.balance_cny)
        ) {
          balanceCny += site.snapshot.balance_cny
          hasCny = true
        }
        if (
          site.snapshot.balance_usd != null &&
          Number.isFinite(site.snapshot.balance_usd)
        ) {
          balanceUsd += site.snapshot.balance_usd
          hasUsd = true
        }
        if (
          site.snapshot.total_cny != null &&
          Number.isFinite(site.snapshot.total_cny) &&
          site.snapshot.total_cny > 0
        ) {
          totalCny += site.snapshot.total_cny
        } else {
          allHaveTotalCny = false
        }
        if ((site.snapshot.checked_at ?? 0) > latestCheckedAt) {
          latestCheckedAt = site.snapshot.checked_at ?? 0
        }
        const siteLastSuccessAt = site.snapshot.last_success_at ?? 0
        if (siteLastSuccessAt > latestLastSuccessAt) {
          latestLastSuccessAt = siteLastSuccessAt
        }
        if (
          site.snapshot.status === 'error' &&
          siteLastSuccessAt > 0 &&
          (earliestErrorLastSuccessAt === 0 ||
            siteLastSuccessAt < earliestErrorLastSuccessAt)
        ) {
          earliestErrorLastSuccessAt = siteLastSuccessAt
        }
        if (!firstError && site.snapshot.error) {
          firstError = site.snapshot.error
        }
        for (const reason of site.snapshot.alert_reasons ?? []) {
          alertReasons.add(reason)
        }
      }

      const mergedStatus = mergeStatus(
        monitored.map((site) => site.snapshot.status)
      )
      snapshot = {
        ...primary.snapshot,
        status: mergedStatus,
        error:
          primary.snapshot.error ||
          (mergedStatus === 'error' ? firstError : undefined),
        balance_cny: hasCny
          ? Math.round(balanceCny * 1_000_000) / 1_000_000
          : undefined,
        balance_usd: hasUsd
          ? Math.round(balanceUsd * 10000) / 10000
          : undefined,
        total_cny:
          allHaveTotalCny && totalCny > 0
            ? Math.round(totalCny * 10000) / 10000
            : undefined,
        remaining_percent:
          allHaveTotalCny && totalCny > 0 && hasCny
            ? Math.round(
                Math.min(100, Math.max(0, (balanceCny / totalCny) * 100)) * 10
              ) / 10
            : undefined,
        used_usd: undefined,
        checked_at: latestCheckedAt || primary.snapshot.checked_at,
        last_success_at:
          mergedStatus === 'error'
            ? earliestErrorLastSuccessAt ||
              latestLastSuccessAt ||
              primary.snapshot.last_success_at
            : latestLastSuccessAt || primary.snapshot.last_success_at,
        alert_reasons:
          alertReasons.size > 0
            ? [...alertReasons]
            : primary.snapshot.alert_reasons,
      }
    }

    merged.push({
      ...primary,
      // A merged snapshot is not the ledger of its primary endpoint.
      manual_usage: undefined,
      display_name: primary.config.name?.trim() || domain,
      enabled_channel_count: enabledChannelCount,
      limited_channel_count: limitedChannelCount,
      low_channel_count: lowChannelCount,
      snapshot,
      channels: combinedChannels,
      isMergedOrigin: true,
      originDomain: domain,
      constituentSites: group,
    })
  }

  return merged
}
