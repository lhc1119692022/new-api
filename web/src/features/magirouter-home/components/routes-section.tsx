import { Link } from '@tanstack/react-router'
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { useTranslation } from 'react-i18next'

import { formatTierDisplayLabel } from '@/features/pricing/lib/tier-label'
import { useCarouselRotation } from '@/hooks/use-carousel-rotation'
import { useMediaQuery } from '@/hooks/use-media-query'
import { toIntlLocale } from '@/i18n/languages'
import { getLobeIcon } from '@/lib/lobe-icon'

import {
  DEFAULT_REFERENCE_USD_CNY_RATE,
  computeEffectiveDiscount,
  type BillingCompareGroup,
  type BillingCompareRow,
  type BillingComparisonData,
} from '../lib/catalog-quote'

interface RoutesSectionProps {
  comparison: BillingComparisonData
  loading: boolean
  failed: boolean
  priceRate?: number
  defaultReferenceUsdRate?: number
}

type PriceViewMode = 'yours' | 'official'

const DEFAULT_VISIBLE_ROWS = 6

function formatRateValue(value: number): string {
  return String(Number(value.toFixed(4)))
}

function resolveGroupsPerPage(viewportWidth: number): number {
  if (viewportWidth >= 1100) return 4
  if (viewportWidth >= 720) return 3
  return 2
}

function resolveGroupSavingsLabel(
  group: BillingCompareGroup,
  rows: readonly BillingCompareRow[],
  priceRate: number,
  referenceUsdRate: number
): string | null {
  if (group.officialCurrency !== 'mixed') {
    const discount = computeEffectiveDiscount({
      yourUsd: group.ratio,
      officialUsd: 1,
      priceRate,
      referenceUsdRate,
      officialCurrency: group.officialCurrency === 'CNY' ? 'CNY' : 'USD',
    })
    if (discount.isFree) return '免费'
    return discount.savingsLabel ? `省 ${discount.savingsLabel}` : null
  }

  let bestPct = 0
  let bestLabel: string | null = null
  let hasFree = false
  for (const row of rows) {
    const discount = computeEffectiveDiscount({
      yourUsd: row.yourInputUsd,
      officialUsd: row.officialInputUsd,
      priceRate,
      referenceUsdRate,
      officialCurrency: row.officialCurrency,
    })
    if (discount.isFree) {
      hasFree = true
      break
    }
    if (
      discount.savingsPercent !== null &&
      discount.savingsLabel &&
      discount.savingsPercent > bestPct
    ) {
      bestPct = discount.savingsPercent
      bestLabel = discount.savingsLabel
    }
  }
  if (hasFree) return '免费'
  return bestLabel ? `至高省 ${bestLabel}` : null
}

export function RoutesSection(props: RoutesSectionProps) {
  const { t, i18n } = useTranslation()
  const { groups, rowsByGroup } = props.comparison
  const priceRate =
    typeof props.priceRate === 'number' &&
    Number.isFinite(props.priceRate) &&
    props.priceRate > 0
      ? props.priceRate
      : 1
  const initialReferenceRate =
    typeof props.defaultReferenceUsdRate === 'number' &&
    Number.isFinite(props.defaultReferenceUsdRate) &&
    props.defaultReferenceUsdRate > 0
      ? props.defaultReferenceUsdRate
      : DEFAULT_REFERENCE_USD_CNY_RATE

  const [selectedGroupName, setSelectedGroupName] = useState<string>('')
  const [userSelectedGroup, setUserSelectedGroup] = useState<boolean>(false)
  const [expanded, setExpanded] = useState<boolean>(false)
  const [priceView, setPriceView] = useState<PriceViewMode>('yours')
  const [referenceUsdRate, setReferenceUsdRate] =
    useState<number>(initialReferenceRate)
  const [rateInput, setRateInput] = useState<string>(
    formatRateValue(initialReferenceRate)
  )
  const groupStripRef = useRef<HTMLDivElement | null>(null)
  const [groupsPerPage, setGroupsPerPage] = useState<number>(() =>
    typeof window === 'undefined' ? 4 : resolveGroupsPerPage(window.innerWidth)
  )

  useEffect(() => {
    if (typeof window === 'undefined') return
    const handleResize = () => {
      setGroupsPerPage(resolveGroupsPerPage(window.innerWidth))
    }
    handleResize()
    window.addEventListener('resize', handleResize)
    return () => {
      window.removeEventListener('resize', handleResize)
    }
  }, [])

  const totalGroupPages = Math.max(1, Math.ceil(groups.length / groupsPerPage))
  const reducedMotion = useMediaQuery('(prefers-reduced-motion: reduce)')
  const rotation = useCarouselRotation(
    totalGroupPages,
    6,
    !reducedMotion && !userSelectedGroup
  )
  const safeGroupPage = Math.min(
    Math.max(rotation.index, 0),
    totalGroupPages - 1
  )
  const maxGroupStart = Math.max(0, groups.length - groupsPerPage)
  const groupWindowStart = Math.min(
    safeGroupPage * groupsPerPage,
    maxGroupStart
  )
  const visibleGroups = useMemo(
    () => groups.slice(groupWindowStart, groupWindowStart + groupsPerPage),
    [groups, groupWindowStart, groupsPerPage]
  )

  const pageItems = useMemo(
    () =>
      Array.from({ length: totalGroupPages }, (_, pageIndex) => {
        const anchorIndex = Math.min(pageIndex * groupsPerPage, maxGroupStart)
        const anchorName = groups[anchorIndex]?.name ?? 'group'
        return {
          pageIndex,
          key: `page-${anchorIndex}-${anchorName}`,
        }
      }),
    [groups, groupsPerPage, maxGroupStart, totalGroupPages]
  )

  const activeGroup = useMemo(() => {
    if (groups.length === 0) return undefined
    return groups.find((group) => group.name === selectedGroupName) ?? groups[0]
  }, [groups, selectedGroupName])

  const rows = useMemo(() => {
    if (!activeGroup) return []
    return rowsByGroup[activeGroup.name] ?? []
  }, [activeGroup, rowsByGroup])

  const visibleRows = useMemo(
    () => (expanded ? rows : rows.slice(0, DEFAULT_VISIBLE_ROWS)),
    [expanded, rows]
  )

  const hasCacheColumn = useMemo(
    () =>
      visibleRows.some(
        (row) => row.yourCacheUsd !== null || row.officialCacheUsd !== null
      ),
    [visibleRows]
  )

  const hasTieredOrTimeModel = useMemo(
    () => rows.some((row) => row.tierCount > 1 || row.isTimePricing),
    [rows]
  )

  const isPureDomesticGroup = activeGroup?.officialCurrency === 'CNY'
  const isMixedGroup = activeGroup?.officialCurrency === 'mixed'

  const rowDiscounts = useMemo(
    () =>
      rows.map((row) =>
        computeEffectiveDiscount({
          yourUsd: row.yourInputUsd,
          officialUsd: row.officialInputUsd,
          priceRate,
          referenceUsdRate,
          officialCurrency: row.officialCurrency,
        })
      ),
    [priceRate, referenceUsdRate, rows]
  )

  const intlLocale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const usd = useMemo(
    () =>
      new Intl.NumberFormat(intlLocale, {
        style: 'currency',
        currency: 'USD',
        currencyDisplay: 'narrowSymbol',
        minimumFractionDigits: 0,
        maximumSignificantDigits: 8,
      }),
    [intlLocale]
  )

  const cny = useMemo(
    () =>
      new Intl.NumberFormat('zh-CN', {
        style: 'currency',
        currency: 'CNY',
        currencyDisplay: 'narrowSymbol',
        minimumFractionDigits: 0,
        maximumSignificantDigits: 6,
      }),
    []
  )

  let emptyMessage = t(
    'No current token price is available for an eligible model and group.'
  )
  if (props.loading) emptyMessage = t('Loading')
  if (props.failed) emptyMessage = t('Failed to load models')

  const isYourPrice = priceView === 'yours'
  const priceRateText = formatRateValue(priceRate)
  const showQuotaSubline = Math.abs(priceRate - 1) > 0.0001
  const hasMultipleGroupPages = totalGroupPages > 1

  const activeBarSavingsLabel = activeGroup
    ? resolveGroupSavingsLabel(activeGroup, rows, priceRate, referenceUsdRate)
    : null

  const handleGroupStripKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
    const strip = groupStripRef.current
    if (!strip) return
    const buttons = [
      ...strip.querySelectorAll<HTMLButtonElement>('.billing-group-pill'),
    ]
    const currentIndex = buttons.indexOf(
      document.activeElement as HTMLButtonElement
    )
    if (currentIndex < 0) return
    event.preventDefault()
    if (event.key === 'ArrowRight' && currentIndex === buttons.length - 1) {
      if (hasMultipleGroupPages) {
        rotation.select((safeGroupPage + 1) % totalGroupPages)
      }
      return
    }
    if (event.key === 'ArrowLeft' && currentIndex === 0) {
      if (hasMultipleGroupPages) {
        rotation.select((safeGroupPage - 1 + totalGroupPages) % totalGroupPages)
      }
      return
    }
    const nextIndex =
      event.key === 'ArrowRight' ? currentIndex + 1 : currentIndex - 1
    buttons[nextIndex]?.focus()
  }

  return (
    <section id='home-billing' className='el-section-md'>
      <div className='el-container'>
        <div className='section-head'>
          <div>
            <h2 className='el-h2'>透明可预测的平台计费体系</h2>
            <p className='el-body-sm' style={{ marginTop: 8, maxWidth: 720 }}>
              <span className='tabular-nums'>
                充 ¥{priceRateText} = $1 站内额度
              </span>{' '}
              · 海外模型按直连汇率对比官价，国产模型按国内官方人民币价直算。
            </p>
          </div>
          <Link to='/pricing' className='el-btn el-btn-lg el-btn-white'>
            查看完整价格列表 →
          </Link>
        </div>

        {activeGroup && rows.length > 0 ? (
          <>
            {groups.length > 1 && (
              <div className='billing-group-carousel' {...rotation.handlers}>
                <div
                  ref={groupStripRef}
                  className='billing-group-strip'
                  role='group'
                  aria-label='分组线路选择'
                  onKeyDown={handleGroupStripKeyDown}
                >
                  {visibleGroups.map((group) => {
                    const selected = group.name === activeGroup.name
                    const capsuleSavingsLabel = resolveGroupSavingsLabel(
                      group,
                      rowsByGroup[group.name] ?? [],
                      priceRate,
                      referenceUsdRate
                    )
                    return (
                      <button
                        key={group.name}
                        type='button'
                        className={`billing-group-pill${selected ? ' is-selected' : ''}`}
                        aria-pressed={selected}
                        onClick={() => {
                          setSelectedGroupName(group.name)
                          setUserSelectedGroup(true)
                          setExpanded(false)
                          setPriceView('yours')
                        }}
                      >
                        <span className='billing-group-name' title={group.name}>
                          {group.name}
                        </span>
                        <span className='billing-group-ratio tabular-nums'>
                          {group.ratio}×
                        </span>
                        {capsuleSavingsLabel && (
                          <span className='billing-group-save tabular-nums'>
                            {capsuleSavingsLabel}
                          </span>
                        )}
                      </button>
                    )
                  })}
                </div>

                {hasMultipleGroupPages && (
                  <div
                    className='billing-group-dots'
                    role='group'
                    aria-label='分组页码切换'
                  >
                    {pageItems.map((page) => (
                      <button
                        key={page.key}
                        type='button'
                        className='billing-group-dot'
                        aria-pressed={page.pageIndex === safeGroupPage}
                        aria-label={`第 ${page.pageIndex + 1} 页分组`}
                        onClick={() => rotation.select(page.pageIndex)}
                      />
                    ))}
                  </div>
                )}
              </div>
            )}

            <section
              className={`billing-compare-shell${isYourPrice ? ' is-yours' : ' is-official'}`}
              aria-label={t('Current catalog input price')}
            >
              <div className='billing-compare-bar'>
                <div className='billing-bar-meta'>
                  <span className='billing-bar-group'>
                    <strong>{activeGroup.name}</strong>
                    <span className='billing-bar-ratio tabular-nums'>
                      {activeGroup.ratio}×
                    </span>
                  </span>
                  <span className='billing-bar-sep' aria-hidden='true'>
                    ·
                  </span>
                  {isPureDomesticGroup ? (
                    <span className='billing-bar-note'>
                      国内官方人民币价直算
                    </span>
                  ) : (
                    <label className='billing-rate-inline tabular-nums'>
                      <span className='billing-rate-prefix'>
                        官方直连 $1 ≈ ¥
                      </span>
                      <input
                        type='number'
                        step='0.1'
                        min='0.1'
                        max='100'
                        aria-label='参考美元汇率'
                        className='billing-rate-input tabular-nums'
                        value={rateInput}
                        onChange={(event) => {
                          const raw = event.target.value
                          setRateInput(raw)
                          const parsed = Number.parseFloat(raw)
                          if (Number.isFinite(parsed) && parsed > 0) {
                            setReferenceUsdRate(
                              Math.min(Math.max(parsed, 0.1), 100)
                            )
                          }
                        }}
                        onBlur={() =>
                          setRateInput(formatRateValue(referenceUsdRate))
                        }
                      />
                    </label>
                  )}
                  {isMixedGroup && (
                    <span className='billing-bar-note'>国产按 ¥ 直算</span>
                  )}
                  {activeBarSavingsLabel && (
                    <span className='billing-bar-save tabular-nums'>
                      {activeBarSavingsLabel}
                    </span>
                  )}
                </div>

                <div
                  className='billing-price-toggle'
                  role='group'
                  aria-label='价格对比切换'
                >
                  <button
                    type='button'
                    className={`billing-toggle-btn${isYourPrice ? ' is-active' : ''}`}
                    aria-pressed={isYourPrice}
                    onClick={() => setPriceView('yours')}
                  >
                    你的价格
                  </button>
                  <button
                    type='button'
                    className={`billing-toggle-btn${!isYourPrice ? ' is-active' : ''}`}
                    aria-pressed={!isYourPrice}
                    onClick={() => setPriceView('official')}
                  >
                    官方价格
                  </button>
                </div>
              </div>

              <div className='billing-table-wrap'>
                <table className='billing-compare-table'>
                  <thead>
                    <tr>
                      <th scope='col'>模型</th>
                      <th scope='col'>
                        {isYourPrice ? '输入 / 1M' : '官方输入 / 1M'}
                      </th>
                      <th scope='col'>
                        {isYourPrice ? '输出 / 1M' : '官方输出 / 1M'}
                      </th>
                      {hasCacheColumn && (
                        <th scope='col'>
                          {isYourPrice ? '缓存读取 / 1M' : '官方缓存 / 1M'}
                        </th>
                      )}
                      <th
                        scope='col'
                        className='billing-savings-col text-right'
                      >
                        {isYourPrice ? '实际优惠' : '定价基准'}
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {visibleRows.map((row, rowIndex) => {
                      const rowDiscount = rowDiscounts[rowIndex]
                      const isDomesticRow = row.officialCurrency === 'CNY'
                      const yourInputCny = row.yourInputUsd * priceRate
                      const yourOutputCny = row.yourOutputUsd * priceRate
                      const yourCacheCny =
                        row.yourCacheUsd !== null
                          ? row.yourCacheUsd * priceRate
                          : null
                      const officialInputCny = isDomesticRow
                        ? row.officialInputUsd
                        : row.officialInputUsd * referenceUsdRate
                      const officialOutputCny = isDomesticRow
                        ? row.officialOutputUsd
                        : row.officialOutputUsd * referenceUsdRate
                      let officialCacheCny: number | null = null
                      if (row.officialCacheUsd !== null) {
                        officialCacheCny = isDomesticRow
                          ? row.officialCacheUsd
                          : row.officialCacheUsd * referenceUsdRate
                      }

                      const tierLabel =
                        (row.tierCount > 1 || row.isTimePricing) &&
                        row.activeTier &&
                        row.tiers
                          ? formatTierDisplayLabel(
                              row.activeTier,
                              row.tiers,
                              t,
                              { compact: true }
                            )
                          : null

                      const renderPriceCell = (
                        yourQuota: number | null,
                        yourCny: number | null,
                        officialAmount: number | null,
                        officialCny: number | null,
                        isSecondary: boolean
                      ) => {
                        const mainClass = isSecondary
                          ? 'billing-price-sub'
                          : `billing-price-main${isYourPrice ? ' is-yours' : ''}`

                        if (isYourPrice) {
                          if (yourCny === null || yourQuota === null) {
                            return (
                              <span className='billing-price-empty'>—</span>
                            )
                          }
                          const showStrike =
                            officialAmount !== null &&
                            officialCny !== null &&
                            officialCny > yourCny
                          let strikeText: string | null = null
                          if (officialAmount !== null && officialCny !== null) {
                            strikeText = isDomesticRow
                              ? `官价 ${cny.format(officialAmount)}`
                              : `官价 ${usd.format(officialAmount)} (≈ ${cny.format(officialCny)})`
                          }
                          return (
                            <div className='billing-price-cell'>
                              <span className={mainClass}>
                                {cny.format(yourCny)}
                              </span>
                              {showStrike && strikeText && (
                                <del className='billing-price-strike'>
                                  {strikeText}
                                </del>
                              )}
                              {showQuotaSubline && (
                                <span className='billing-price-subline'>
                                  扣 {usd.format(yourQuota)}
                                </span>
                              )}
                            </div>
                          )
                        }

                        if (officialAmount === null || officialCny === null) {
                          return <span className='billing-price-empty'>—</span>
                        }
                        return (
                          <div className='billing-price-cell'>
                            <span className={mainClass}>
                              {isDomesticRow
                                ? cny.format(officialAmount)
                                : usd.format(officialAmount)}
                            </span>
                            {!isDomesticRow && (
                              <span className='billing-price-subline'>
                                ≈ {cny.format(officialCny)}
                              </span>
                            )}
                          </div>
                        )
                      }

                      let savingsBadge = (
                        <span className='billing-savings-badge is-official'>
                          {isDomesticRow ? '国内官价' : '官方直连'}
                        </span>
                      )
                      if (isYourPrice) {
                        if (rowDiscount?.isFree) {
                          savingsBadge = (
                            <span className='billing-savings-badge is-discount'>
                              免费
                            </span>
                          )
                        } else if (rowDiscount?.savingsLabel) {
                          savingsBadge = (
                            <span className='billing-savings-badge is-discount'>
                              省 {rowDiscount.savingsLabel}
                            </span>
                          )
                        } else {
                          savingsBadge = (
                            <span className='billing-savings-badge'>—</span>
                          )
                        }
                      }

                      return (
                        <tr key={row.modelName}>
                          <td>
                            <div className='billing-model-wrap'>
                              <Link
                                to='/pricing/$modelId'
                                params={{ modelId: row.modelName }}
                                className='billing-model-cell'
                              >
                                <span className='billing-model-icon'>
                                  {row.iconKey
                                    ? getLobeIcon(row.iconKey, 18)
                                    : null}
                                </span>
                                <span className='billing-model-name'>
                                  {row.modelName}
                                </span>
                              </Link>
                              {tierLabel && (
                                <span className='billing-tier-tag'>
                                  {tierLabel}
                                </span>
                              )}
                            </div>
                          </td>
                          <td className='tabular-nums'>
                            {renderPriceCell(
                              row.yourInputUsd,
                              yourInputCny,
                              row.officialInputUsd,
                              officialInputCny,
                              false
                            )}
                          </td>
                          <td className='tabular-nums'>
                            {renderPriceCell(
                              row.yourOutputUsd,
                              yourOutputCny,
                              row.officialOutputUsd,
                              officialOutputCny,
                              false
                            )}
                          </td>
                          {hasCacheColumn && (
                            <td className='tabular-nums'>
                              {renderPriceCell(
                                row.yourCacheUsd,
                                yourCacheCny,
                                row.officialCacheUsd,
                                officialCacheCny,
                                true
                              )}
                            </td>
                          )}
                          <td className='billing-savings-col text-right tabular-nums'>
                            {savingsBadge}
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>

              <div className='billing-compare-footer'>
                <div className='billing-footer-left'>
                  <span className='billing-footer-note tabular-nums'>
                    {activeGroup.name} 共 {rows.length} 个按量模型
                    {hasTieredOrTimeModel
                      ? ' · 阶梯/分时模型展示当前基础档位'
                      : ''}
                  </span>
                  {rows.length > DEFAULT_VISIBLE_ROWS && (
                    <button
                      type='button'
                      className='billing-expand-btn'
                      aria-expanded={expanded}
                      onClick={() => setExpanded((prev) => !prev)}
                    >
                      {expanded ? '收起' : `展开全部 ${rows.length} 个模型`}
                    </button>
                  )}
                </div>
                <Link to='/pricing' className='billing-footer-link'>
                  查看全部模型报价 →
                </Link>
              </div>
            </section>
          </>
        ) : (
          <div className='billing-empty-shell'>
            <p role='status' className='billing-empty-status'>
              {emptyMessage}
            </p>
            <Link to='/pricing' className='el-btn el-btn-md el-btn-white'>
              前往模型广场查看 →
            </Link>
          </div>
        )}

        <div className='billing-trust-strip' aria-label='计费保障'>
          <div className='billing-trust-item'>
            <span className='billing-trust-dot' aria-hidden='true' />
            <span>余额永久有效 · 零月租</span>
          </div>
          <div className='billing-trust-item'>
            <span className='billing-trust-dot' aria-hidden='true' />
            <span>上游异常或超时 · ¥0 扣费</span>
          </div>
          <div className='billing-trust-item'>
            <span className='billing-trust-dot' aria-hidden='true' />
            <span>多线路池容灾 · 自动兜底</span>
          </div>
          <div className='billing-trust-item'>
            <span className='billing-trust-dot' aria-hidden='true' />
            <span>倍率与缓存明细 · 逐笔可查</span>
          </div>
        </div>
      </div>
    </section>
  )
}
