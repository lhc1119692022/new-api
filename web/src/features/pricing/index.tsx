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
import { useNavigate } from '@tanstack/react-router'
import {
  ArrowDownAZ,
  ArrowDownWideNarrow,
  ArrowUpNarrowWide,
  ArrowUpZA,
  Building2,
  Check,
  ChevronDown,
  Flame,
  Search,
  SlidersHorizontal,
  Sparkles,
  TrendingUp,
} from 'lucide-react'
import { useCallback, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { DataTableViewModeToggle } from '@/components/data-table'
import { PublicLayout } from '@/components/layout'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { supportsStudioTask } from '@/features/creation/presets'
import { BrandFooter } from '@/features/magirouter-home/components/brand-footer'
import { useStatus } from '@/hooks/use-status'
import { getLobeIcon } from '@/lib/lobe-icon'
import { useAuthStore } from '@/stores/auth-store'

import { LoadingSkeleton, ModelDetailsDrawer } from './components'
import { CatalogNavigation } from './components/catalog-navigation'
import { PricingBanner } from './components/pricing-banner'
import { TaskCapabilityFilters } from './components/task-capability-filters'
import { ZmModelCardGrid } from './components/zm-model-card-grid'
import { ZmModelTable } from './components/zm-model-table'
import {
  CATALOG_SORT_OPTIONS,
  DEFAULT_CATALOG_SORT,
  FILTER_ALL,
  PRICE_MODES,
  QUOTA_TYPES,
  VIEW_MODES,
  getQuotaTypeLabels,
  type CatalogSortIconKind,
} from './constants'
import { useFilters } from './hooks/use-filters'
import { usePricingData } from './hooks/use-pricing-data'
import { parsePricingBannerConfig } from './lib/banner-config'
import {
  parsePricingFilterOrderConfig,
  sortCatalogVendors,
} from './lib/filter-order-config'
import { getCatalogFacets, getModelPlaygroundModes } from './lib/filters'

function renderCatalogSortIcon(icon: CatalogSortIconKind, className: string) {
  switch (icon) {
    case 'recommended':
      return <Sparkles className={className} />
    case 'requests':
      return <Flame className={className} />
    case 'tokens':
      return <TrendingUp className={className} />
    case 'vendor':
      return <Building2 className={className} />
    case 'desc':
      return <ArrowDownWideNarrow className={className} />
    case 'asc':
      return <ArrowUpNarrowWide className={className} />
    case 'name-asc':
      return <ArrowDownAZ className={className} />
    case 'name-desc':
      return <ArrowUpZA className={className} />
  }
}

export function Pricing() {
  const { t } = useTranslation()
  const navigate = useNavigate({ from: '/pricing/' })
  const { auth } = useAuthStore()
  const { status } = useStatus()
  const isAdmin = (auth.user?.role ?? 0) >= 10

  const [selectedModelName, setSelectedModelName] = useState<string | null>(
    null
  )
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false)
  const [extraFiltersOpen, setExtraFiltersOpen] = useState(false)

  const {
    models,
    vendors,
    groupRatio,
    usableGroup,
    endpointMap,
    autoGroups,
    catalogReady,
    modelOrder,
    isLoading,
    priceRate,
    usdExchangeRate,
  } = usePricingData()

  const filterOrder = useMemo(
    () =>
      parsePricingFilterOrderConfig(
        status?.pricing_filter_order ?? status?.data?.pricing_filter_order
      ),
    [status?.data?.pricing_filter_order, status?.pricing_filter_order]
  )

  const sortedVendors = useMemo(() => {
    const visibleIds = new Set(models.map((model) => model.vendor_id))
    const visibleVendors = vendors.filter((vendor) => visibleIds.has(vendor.id))
    return sortCatalogVendors(visibleVendors, filterOrder.vendors)
  }, [filterOrder.vendors, models, vendors])

  const {
    searchInput,
    sortBy,
    selectedVendors,
    selectedTasks,
    availableGroups,
    groupFilter,
    quotaTypeFilter,
    tokenUnit,
    viewMode,
    showRechargePrice,
    priceMode,
    setSearchInput,
    setSortBy,
    toggleVendor,
    setTaskFilter,
    setGroupFilter,
    setQuotaTypeFilter,
    setViewMode,
    setPriceMode,
    filteredModels,
    hasActiveFilters,
    clearFilters,
    clearSearch,
  } = useFilters(models, usableGroup, catalogReady, {
    groupRatio,
    vendors: sortedVendors,
    filterOrder,
    modelOrder,
  })

  const handleModelClick = useCallback((modelName: string) => {
    setSelectedModelName(modelName)
  }, [])

  const selectedModel = useMemo(
    () =>
      selectedModelName
        ? (models || []).find(
            (model) => model.model_name === selectedModelName
          ) || null
        : null,
    [models, selectedModelName]
  )

  const facets = useMemo(
    () =>
      getCatalogFacets(models, usableGroup, {
        selectedGroup: groupFilter,
        groupRatio,
        vendors: sortedVendors,
        filterOrder,
      }),
    [models, usableGroup, groupFilter, groupRatio, sortedVendors, filterOrder]
  )
  const hasExtraOptions =
    availableGroups.length > 0 || facets.quotaTypes.length > 0

  const extraActiveCount = useMemo(
    () =>
      (groupFilter !== FILTER_ALL ? 1 : 0) +
      (quotaTypeFilter !== QUOTA_TYPES.ALL ? 1 : 0),
    [groupFilter, quotaTypeFilter]
  )

  const anyFilterActive = hasActiveFilters || Boolean(searchInput.trim())

  const handleClearAll = useCallback(() => {
    clearFilters()
    clearSearch()
    void navigate({
      to: '/pricing',
      search: (previous) => ({
        ...previous,
        search: undefined,
        task: undefined,
        vendor: undefined,
        group: undefined,
        quotaType: undefined,
        endpointType: undefined,
        tag: undefined,
      }),
      resetScroll: false,
    })
  }, [clearFilters, clearSearch, navigate])

  const activeSortOption = useMemo(
    () =>
      CATALOG_SORT_OPTIONS.find((option) => option.value === sortBy) ??
      CATALOG_SORT_OPTIONS.find(
        (option) => option.value === DEFAULT_CATALOG_SORT
      ) ??
      CATALOG_SORT_OPTIONS[0],
    [sortBy]
  )

  const configuredBannerSlides = useMemo(
    () =>
      parsePricingBannerConfig(
        status?.pricing_banner ?? status?.data?.pricing_banner
      ),
    [status?.data?.pricing_banner, status?.pricing_banner]
  )

  const bannerSlides = useMemo(() => {
    if (configuredBannerSlides.length > 0) {
      return configuredBannerSlides.map((slide, position) => ({
        ...slide,
        id: `configured-${position}-${slide.title}`,
        onAction: () => {
          const href = slide.cta_href
          if (!href) return
          if (/^https?:\/\//i.test(href)) {
            window.open(href, '_blank', 'noopener,noreferrer')
            return
          }
          void navigate({ to: href as '/' })
        },
      }))
    }

    const flagshipModel = models?.[0]?.model_name
    const videoModel = models?.find(
      (item) =>
        getModelPlaygroundModes(item).includes('video') &&
        (supportsStudioTask(item, 'video', 't2v') ||
          supportsStudioTask(item, 'video', 'i2v') ||
          supportsStudioTask(item, 'video', 'ref2v'))
    )?.model_name
    const lowestRatioEntry = Object.entries(groupRatio || {})
      .filter(
        ([groupName, ratio]) => facets.groups.includes(groupName) && ratio > 0
      )
      .sort((first, second) => first[1] - second[1])[0]
    const cheapestLabel = lowestRatioEntry
      ? `${lowestRatioEntry[0]} 分组低至 ×${lowestRatioEntry[1]} 倍率`
      : t('Browse model pricing')

    return [
      {
        id: 'default-pricing',
        title: flagshipModel
          ? `${flagshipModel} · ${t('Model Pricing')}`
          : t('No models available'),
        subtitle: `一个 API 密钥统一调用 OpenAI Responses、Anthropic Messages 与 Gemini 原生协议，${cheapestLabel}。`,
        cta_label: '立即体验',
        onAction: () => {
          if (models?.[0]) {
            setSelectedModelName(models[0].model_name)
          } else {
            void navigate({ to: '/playground' })
          }
        },
      },
      {
        id: 'default-playground',
        title: videoModel
          ? `${t('Video Generation')} · ${videoModel}`
          : t('Playground'),
        subtitle:
          '在 Playground 中一站式调试文本推理、图像生成、视频制作与语音合成，实时生成可复用的 cURL 与 JSON 请求。',
        cta_label: '打开 Playground',
        onAction: () => {
          void navigate({
            to: '/playground',
            search: videoModel
              ? { mode: 'video', model: videoModel }
              : undefined,
          })
        },
      },
      {
        id: 'default-docs',
        title: '官方定价 × 分组倍率 · 失败免扣费',
        subtitle: t('Browse model pricing'),
        cta_label: '查看文档说明',
        onAction: () => {
          void navigate({ to: '/docs' })
        },
      },
    ]
  }, [configuredBannerSlides, facets.groups, groupRatio, models, navigate, t])

  const renderPricingContent = () => {
    if (viewMode === VIEW_MODES.CARD) {
      return (
        <ZmModelCardGrid
          models={filteredModels}
          onModelClick={handleModelClick}
          priceRate={priceRate}
          usdExchangeRate={usdExchangeRate}
          tokenUnit={tokenUnit}
          showRechargePrice={showRechargePrice}
          priceMode={priceMode}
          selectedGroup={groupFilter}
          onResetFilters={handleClearAll}
        />
      )
    }

    if (filteredModels.length === 0) {
      return (
        <div className='sr-empty-state'>
          <div
            style={{
              fontSize: '15px',
              fontWeight: 500,
              color: 'var(--ink-strong)',
            }}
          >
            没有找到匹配的模型
          </div>
          <p className='el-body-sm' style={{ marginTop: '6px' }}>
            可以尝试清除搜索关键字，或重置厂商、能力、分组与定价筛选。
          </p>
          <button
            type='button'
            className='el-btn el-btn-sm el-btn-primary'
            style={{ marginTop: '14px' }}
            onClick={handleClearAll}
          >
            重置筛选条件
          </button>
        </div>
      )
    }

    return (
      <ZmModelTable
        models={filteredModels}
        priceRate={priceRate}
        usdExchangeRate={usdExchangeRate}
        tokenUnit={tokenUnit}
        showRechargePrice={showRechargePrice}
        priceMode={priceMode}
        selectedGroup={groupFilter}
        onModelClick={handleModelClick}
      />
    )
  }

  return (
    <PublicLayout
      showMainContainer={false}
      onToggleSidebar={() => setSidebarCollapsed((previous) => !previous)}
      sidebarCollapsed={sidebarCollapsed}
    >
      <section data-page='models' className='models-view-wrap'>
        <div className='models-workspace'>
          <CatalogNavigation collapsed={sidebarCollapsed} loading={isLoading} />

          <div className='models-main'>
            {isLoading ? (
              <LoadingSkeleton viewMode={viewMode} />
            ) : (
              <>
                <div className='models-main-inner'>
                  <PricingBanner slides={bannerSlides} />

                  <div className='catalog-top-bar'>
                    <div className='catalog-title-group'>
                      <h1 className='console-h1'>全部模型</h1>
                      <span className='console-head-meta tabular-nums'>
                        {filteredModels.length} {t('models')}
                      </span>
                    </div>

                    <div className='catalog-controls-right'>
                      <div className='catalog-search-wrap'>
                        <span
                          className='catalog-search-icon'
                          aria-hidden='true'
                        >
                          <Search className='size-3.5' />
                        </span>
                        <Input
                          type='search'
                          className='catalog-search-input'
                          value={searchInput}
                          onChange={(event) =>
                            setSearchInput(event.target.value)
                          }
                          placeholder='搜索模型，如 gpt-6.2、claude…'
                          aria-label='按名称筛选模型'
                        />
                      </div>

                      <div className='sort-dropdown-wrap'>
                        <DropdownMenu modal={false}>
                          <DropdownMenuTrigger
                            render={
                              <Button
                                type='button'
                                variant='outline'
                                className='sort-trigger-btn'
                              />
                            }
                            aria-label='排序方式'
                            title={t(activeSortOption.tooltipKey)}
                          >
                            {renderCatalogSortIcon(
                              activeSortOption.icon,
                              'size-3.5 shrink-0 opacity-75'
                            )}
                            <span>{t(activeSortOption.labelKey)}</span>
                            <ChevronDown className='size-3 shrink-0 opacity-60' />
                          </DropdownMenuTrigger>
                          <DropdownMenuContent
                            align='end'
                            sideOffset={6}
                            aria-label='模型排序选项'
                          >
                            {CATALOG_SORT_OPTIONS.map((option) => {
                              const active = sortBy === option.value
                              const tooltip = t(option.tooltipKey)
                              return (
                                <DropdownMenuItem
                                  key={option.value}
                                  className='gap-2 px-2.5'
                                  title={tooltip}
                                  aria-label={tooltip}
                                  aria-current={active || undefined}
                                  onClick={() => setSortBy(option.value)}
                                >
                                  {renderCatalogSortIcon(
                                    option.icon,
                                    'size-3.5 shrink-0 opacity-70'
                                  )}
                                  <span>{t(option.labelKey)}</span>
                                  {active && (
                                    <Check className='ms-auto size-3.5' />
                                  )}
                                </DropdownMenuItem>
                              )
                            })}
                          </DropdownMenuContent>
                        </DropdownMenu>
                      </div>

                      {hasExtraOptions && (
                        <Button
                          variant='outline'
                          type='button'
                          className={
                            extraFiltersOpen || extraActiveCount > 0
                              ? 'filter-expand-btn is-open'
                              : 'filter-expand-btn'
                          }
                          aria-expanded={extraFiltersOpen}
                          onClick={() =>
                            setExtraFiltersOpen((previous) => !previous)
                          }
                        >
                          <SlidersHorizontal className='size-3.5 shrink-0' />
                          <span>{t('Filters')}</span>
                          {extraActiveCount > 0 && (
                            <span className='filter-badge-count'>
                              {extraActiveCount}
                            </span>
                          )}
                        </Button>
                      )}

                      <Button
                        variant='outline'
                        type='button'
                        className={
                          priceMode === PRICE_MODES.OFFICIAL
                            ? 'sort-trigger-btn is-active'
                            : 'sort-trigger-btn'
                        }
                        aria-pressed={priceMode === PRICE_MODES.OFFICIAL}
                        title={
                          priceMode === PRICE_MODES.OFFICIAL
                            ? t('Click to switch to your price')
                            : t('Click to switch to official price')
                        }
                        onClick={() =>
                          setPriceMode(
                            priceMode === PRICE_MODES.OFFICIAL
                              ? PRICE_MODES.YOURS
                              : PRICE_MODES.OFFICIAL
                          )
                        }
                      >
                        <span>
                          {priceMode === PRICE_MODES.OFFICIAL
                            ? t('Official price')
                            : t('Your price')}
                        </span>
                      </Button>

                      <DataTableViewModeToggle
                        value={viewMode}
                        onChange={setViewMode}
                      />
                    </div>
                  </div>

                  {(models.length > 0 || anyFilterActive) && (
                    <div className='filter-rows'>
                      <div className='filter-header-row'>
                        {sortedVendors.length > 0 && (
                          <div
                            className='filter-line'
                            role='group'
                            aria-label={t('Model manufacturers')}
                          >
                            <span className='filter-group-label'>
                              {t('Model manufacturers')}
                            </span>
                            <div className='filter-pills-wrap'>
                              {sortedVendors.map((vendor) => {
                                const active = selectedVendors.includes(
                                  vendor.name
                                )
                                const vendorLogo = vendor.icon
                                  ? getLobeIcon(vendor.icon, 14)
                                  : null
                                return (
                                  <button
                                    key={vendor.id ?? vendor.name}
                                    type='button'
                                    aria-pressed={active}
                                    className={
                                      active
                                        ? 'filter-pill is-active'
                                        : 'filter-pill'
                                    }
                                    onClick={() => toggleVendor(vendor.name)}
                                  >
                                    {vendorLogo && (
                                      <span className='filter-vendor-logo'>
                                        {vendorLogo}
                                      </span>
                                    )}
                                    <span>{vendor.name}</span>
                                  </button>
                                )
                              })}
                            </div>
                          </div>
                        )}
                        {(anyFilterActive || isAdmin) && (
                          <div className='filter-top-actions'>
                            {anyFilterActive && (
                              <button
                                type='button'
                                className='filter-clear-link'
                                onClick={handleClearAll}
                              >
                                {t('Reset')}
                              </button>
                            )}
                            {isAdmin && (
                              <button
                                type='button'
                                className='filter-clear-link'
                                onClick={() =>
                                  void navigate({
                                    to: '/system-settings/site/$section',
                                    params: { section: 'pricing-filter-order' },
                                  })
                                }
                              >
                                {t('Adjust filter order')}
                              </button>
                            )}
                          </div>
                        )}
                      </div>

                      <TaskCapabilityFilters
                        available={facets.categories}
                        selected={selectedTasks}
                        onChange={setTaskFilter}
                      />

                      {hasExtraOptions && extraFiltersOpen && (
                        <div className='extra-filter-rows'>
                          {availableGroups.length > 0 && (
                            <div
                              className='filter-line'
                              role='group'
                              aria-label={t('Multiplier groups')}
                            >
                              <span className='filter-group-label'>
                                {t('Multiplier groups')}
                              </span>
                              <div className='filter-pills-wrap'>
                                {availableGroups.map((groupName) => {
                                  const active = groupFilter === groupName
                                  const ratioValue = groupRatio?.[groupName]
                                  return (
                                    <button
                                      key={groupName}
                                      type='button'
                                      aria-pressed={active}
                                      className={
                                        active
                                          ? 'filter-pill is-active'
                                          : 'filter-pill'
                                      }
                                      onClick={() =>
                                        setGroupFilter(
                                          active ? FILTER_ALL : groupName
                                        )
                                      }
                                    >
                                      {groupName}
                                      {typeof ratioValue === 'number'
                                        ? ` ×${ratioValue}`
                                        : ''}
                                    </button>
                                  )
                                })}
                              </div>
                            </div>
                          )}

                          {facets.quotaTypes.length > 0 && (
                            <div className='filter-line'>
                              <span className='filter-group-label'>
                                {t('Pricing Type')}
                              </span>
                              <div className='filter-pills-wrap'>
                                {facets.quotaTypes.map((quota) => {
                                  const active = quotaTypeFilter === quota
                                  return (
                                    <button
                                      key={quota}
                                      type='button'
                                      aria-pressed={active}
                                      className={
                                        active
                                          ? 'filter-pill is-active'
                                          : 'filter-pill'
                                      }
                                      onClick={() =>
                                        setQuotaTypeFilter(
                                          active ? QUOTA_TYPES.ALL : quota
                                        )
                                      }
                                    >
                                      {getQuotaTypeLabels(t)[quota]}
                                    </button>
                                  )
                                })}
                              </div>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  )}

                  {renderPricingContent()}
                </div>

                <div className='models-footer-slot'>
                  <BrandFooter />
                </div>
              </>
            )}
          </div>
        </div>

        {selectedModel && (
          <ModelDetailsDrawer
            open={Boolean(selectedModel)}
            onOpenChange={(open) => {
              if (!open) setSelectedModelName(null)
            }}
            model={selectedModel}
            groupRatio={groupRatio || {}}
            usableGroup={usableGroup || {}}
            endpointMap={
              (endpointMap as Record<
                string,
                { path?: string; method?: string }
              >) || {}
            }
            autoGroups={autoGroups || []}
            priceRate={priceRate ?? 1}
            usdExchangeRate={usdExchangeRate ?? 1}
            tokenUnit={tokenUnit}
            showRechargePrice={showRechargePrice}
          />
        )}
      </section>
    </PublicLayout>
  )
}
