import { Search } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { EmptyState } from '@/components/empty-state'
import { Button } from '@/components/ui/button'
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from '@/components/ui/input-group'
import { BrandFooter } from '@/features/magirouter-home/components/brand-footer'
import { useStatus } from '@/hooks/use-status'
import { resolveWorkspaceBaseUrl } from '@/lib/workspace-handoff'

import {
  CREATION_SCENE_CATEGORIES,
  CREATION_TOOL_PRESETS,
  mergeCreationCatalog,
  STUDIO_WORKSPACE_TOOLS,
} from './builtin-presets'
import {
  CreationSceneCard,
  CreationToolCard,
  StudioWorkspaceToolCard,
} from './components/creation-cards'
import {
  getCreationPresetsErrorMessage,
  mediaLabels,
  useCreationModels,
  useCreationPresets,
  type CreationCatalogItem,
  type StudioMode,
} from './presets'

import './creation.css'

const SCENE_MODES: StudioMode[] = ['image', 'video']
const WORKSPACE_TOOL_CATEGORIES = ['电商', '社媒', '创作', '品牌网页', '影视短剧'] as const
const SCENES_PAGE_SIZE = 20

type CatalogTab = 'scenes' | 'tools'

const CATEGORY_META_MAP = new Map(
  CREATION_SCENE_CATEGORIES.map((meta) => [meta.key, meta])
)

function matchesSearch(
  item: CreationCatalogItem,
  search: string,
  t: (key: string) => string
): boolean {
  if (!search) return true
  return [
    item.title,
    item.description,
    item.model,
    ...(item.recommendedModels ?? []),
    item.category,
    item.prompt,
    item.mode,
    t(mediaLabels[item.mode]),
    ...(item.tags ?? []),
  ].some((value) => value?.toLowerCase().includes(search))
}

function sortCategories(items: CreationCatalogItem[]): string[] {
  const seen = new Set<string>()
  for (const meta of CREATION_SCENE_CATEGORIES) {
    if (items.some((item) => (item.category || '') === meta.key)) {
      seen.add(meta.key)
    }
  }
  for (const item of items) {
    const key = item.category || ''
    if (!seen.has(key)) {
      seen.add(key)
    }
  }
  return [...seen]
}

export function CreationCenter() {
  const { t } = useTranslation()
  const { status } = useStatus()
  const workspaceBaseUrl = resolveWorkspaceBaseUrl(status ?? null)
  const published = useCreationPresets()
  const adminPresets = published.data ?? []
  const presets = mergeCreationCatalog(adminPresets).filter(
    (item) => item.mode === 'image' || item.mode === 'video'
  )
  const models = useCreationModels(
    presets.length > 0 || CREATION_TOOL_PRESETS.length > 0
  )

  const [catalogTab, setCatalogTab] = useState<CatalogTab>('scenes')
  const [query, setQuery] = useState('')
  const [mode, setMode] = useState<StudioMode | null>(null)
  const [category, setCategory] = useState<string | null>(null)
  const [toolCategory, setToolCategory] = useState<string | null>(null)
  const [visibleCount, setVisibleCount] = useState(SCENES_PAGE_SIZE)

  const search = query.trim().toLowerCase()
  const matchingTools = CREATION_TOOL_PRESETS.filter((item) =>
    matchesSearch(item, search, t)
  )
  const matchingWorkspaceBySearch = STUDIO_WORKSPACE_TOOLS.filter((item) => {
    if (!search) return true
    return [item.title, item.description, item.badge, item.tag].some((val) =>
      val.toLowerCase().includes(search)
    )
  })
  const filteredWorkspaceTools = matchingWorkspaceBySearch.filter(
    (item) => toolCategory === null || item.badge === toolCategory
  )
  const matchingBySearch = presets.filter((item) =>
    matchesSearch(item, search, t)
  )
  const matchingByMode = mode
    ? matchingBySearch.filter((item) => item.mode === mode)
    : matchingBySearch

  const categories = sortCategories(presets)
  const filtered = matchingByMode.filter(
    (item) => category === null || (item.category || '') === category
  )
  const visibleItems = filtered.slice(0, visibleCount)

  const activeCategoryMeta =
    category === null ? undefined : CATEGORY_META_MAP.get(category)
  let subheaderTitle = t('All scenes')
  if (category !== null) {
    subheaderTitle =
      activeCategoryMeta?.heading ?? (category || t('Scene presets'))
  }
  const sceneCountLabel = t('{{count}} scenes', { count: filtered.length })
  const subheaderDesc = activeCategoryMeta?.subtitle
    ? `${activeCategoryMeta.subtitle} · ${sceneCountLabel}`
    : sceneCountLabel

  const handleModeChange = (nextMode: StudioMode | null) => {
    setMode(nextMode)
    setVisibleCount(SCENES_PAGE_SIZE)
    if (nextMode !== null && category !== null) {
      const hasMatches = matchingBySearch.some(
        (item) => item.mode === nextMode && (item.category || '') === category
      )
      if (!hasMatches) {
        setCategory(null)
      }
    }
  }

  const handleCategoryChange = (nextCategory: string | null) => {
    setCategory(nextCategory)
    setVisibleCount(SCENES_PAGE_SIZE)
  }

  const handleQueryChange = (value: string) => {
    setQuery(value)
    setVisibleCount(SCENES_PAGE_SIZE)
  }

  const resetFilters = () => {
    setQuery('')
    setMode(null)
    setCategory(null)
    setToolCategory(null)
    setVisibleCount(SCENES_PAGE_SIZE)
  }

  return (
    <>
      <main className='creation-page el-section-md'>
        <div className='el-container'>
          <header className='creation-hero'>
            <div className='creation-hero-copy'>
              <h1 className='el-h2'>{t('AI Creation Center')}</h1>
              <p className='el-body-sm'>
                {t(
                  'Choose a creation tool or explore curated scenarios, then launch in Playground or continue in Workspace.'
                )}
              </p>
            </div>
            <InputGroup className='creation-search'>
              <InputGroupAddon aria-hidden='true'>
                <Search size={16} />
              </InputGroupAddon>
              <InputGroupInput
                type='search'
                aria-label={t('Search scenes')}
                placeholder={t(
                  'Search tools, scenes, or models (e.g. Seedream, TTS)...'
                )}
                value={query}
                onChange={(event) => handleQueryChange(event.target.value)}
              />
            </InputGroup>
          </header>

          <section
            className='creation-tools-section'
            aria-label={t('Creation tools')}
          >
            <h2 className='creation-section-title'>{t('Creation tools')}</h2>
            {matchingTools.length > 0 ? (
              <div className='creation-tools-grid'>
                {matchingTools.map((tool) => (
                  <CreationToolCard
                    key={tool.id}
                    tool={tool}
                    models={models}
                    workspaceBaseUrl={workspaceBaseUrl}
                  />
                ))}
              </div>
            ) : (
              <p className='creation-tools-empty'>
                {t('No matching tools found.')}
              </p>
            )}
          </section>

          <section
            className='creation-scenes-section'
            aria-label={
              catalogTab === 'scenes'
                ? t('Creation scenarios')
                : t('Workspace tools')
            }
          >
            <div className='creation-scenes-header creation-catalog-header'>
              <div className='creation-catalog-top-row'>
                <div
                  className='creation-catalog-tabs'
                  role='tablist'
                  aria-label={t('Catalog view')}
                >
                  <button
                    type='button'
                    role='tab'
                    aria-selected={catalogTab === 'scenes'}
                    className='creation-catalog-tab'
                    onClick={() => setCatalogTab('scenes')}
                  >
                    {t('Creation scenarios')}
                  </button>
                  <button
                    type='button'
                    role='tab'
                    aria-selected={catalogTab === 'tools'}
                    className='creation-catalog-tab'
                    onClick={() => setCatalogTab('tools')}
                  >
                    {t('Workspace tools')}
                  </button>
                </div>

                {catalogTab === 'scenes' && (
                  <div
                    className='creation-mode-segment'
                    role='group'
                    aria-label={t('Mode')}
                  >
                    <Button
                      type='button'
                      variant='ghost'
                      aria-pressed={mode === null}
                      onClick={() => handleModeChange(null)}
                    >
                      {t('All')}
                    </Button>
                    {SCENE_MODES.map((value) => {
                      const count = presets.filter(
                        (item) => item.mode === value
                      ).length
                      return (
                        <Button
                          type='button'
                          variant='ghost'
                          key={value}
                          aria-pressed={mode === value}
                          disabled={count === 0}
                          onClick={() => handleModeChange(value)}
                        >
                          {t(mediaLabels[value])}
                        </Button>
                      )
                    })}
                  </div>
                )}
              </div>

              <p className='creation-section-subtitle'>
                {catalogTab === 'scenes'
                  ? t(
                      'Explore curated examples by scenario. Hover any card to launch in Playground or Workspace.'
                    )
                  : t(
                      'Dedicated creative & e-commerce tools in MagiStudio Workspace.'
                    )}
              </p>
            </div>

            {catalogTab === 'scenes' ? (
              <>
                <div className='creation-scene-toolbar'>
                  <div
                    className='creation-category-tabs'
                    role='group'
                    aria-label={t('All categories')}
                  >
                    <Button
                      type='button'
                      variant='ghost'
                      aria-pressed={category === null}
                      onClick={() => handleCategoryChange(null)}
                    >
                      {t('All scenes')}
                      <span>{matchingByMode.length}</span>
                    </Button>
                    {categories.map((value) => {
                      const count = matchingByMode.filter(
                        (item) => (item.category || '') === value
                      ).length
                      return (
                        <Button
                          type='button'
                          variant='ghost'
                          key={value}
                          aria-pressed={category === value}
                          disabled={count === 0 && category !== value}
                          onClick={() => handleCategoryChange(value)}
                        >
                          {value || t('Scene presets')}
                          <span>{count}</span>
                        </Button>
                      )
                    })}
                  </div>
                </div>

                <div className='creation-scene-subheader'>
                  <h3>{subheaderTitle}</h3>
                  <p>{subheaderDesc}</p>
                </div>

                {published.isError && (
                  <div className='creation-state mb-4'>
                    <p>{t(getCreationPresetsErrorMessage(published.error))}</p>
                    <Button
                      type='button'
                      variant='outline'
                      size='sm'
                      onClick={() => void published.refetch()}
                    >
                      {t('Retry')}
                    </Button>
                  </div>
                )}

                {presets.length > 0 && filtered.length === 0 && (
                  <EmptyState
                    className='creation-state'
                    icon={Search}
                    title={t('No results found')}
                    action={
                      <Button
                        type='button'
                        variant='outline'
                        size='sm'
                        onClick={resetFilters}
                      >
                        {t('Clear filters')}
                      </Button>
                    }
                  />
                )}

                {visibleItems.length > 0 && (
                  <>
                    <div className='creation-grid'>
                      {visibleItems.map((item) => (
                        <CreationSceneCard
                          key={item.id}
                          preset={item}
                          models={models}
                          workspaceBaseUrl={workspaceBaseUrl}
                          showTags={!item.builtin || Boolean(search)}
                        />
                      ))}
                    </div>

                    {filtered.length > visibleCount && (
                      <div className='creation-load-more-wrap'>
                        <Button
                          type='button'
                          variant='outline'
                          className='creation-load-more'
                          onClick={() =>
                            setVisibleCount((prev) => prev + SCENES_PAGE_SIZE)
                          }
                        >
                          {t('Show more')}
                          <span className='tabular-nums'>
                            {visibleItems.length} / {filtered.length}
                          </span>
                        </Button>
                      </div>
                    )}
                  </>
                )}
              </>
            ) : (
              <>
                <div className='creation-scene-toolbar'>
                  <div
                    className='creation-category-tabs'
                    role='group'
                    aria-label={t('All categories')}
                  >
                    <Button
                      type='button'
                      variant='ghost'
                      aria-pressed={toolCategory === null}
                      onClick={() => setToolCategory(null)}
                    >
                      {t('All')}
                      <span>{matchingWorkspaceBySearch.length}</span>
                    </Button>
                    {WORKSPACE_TOOL_CATEGORIES.map((value) => {
                      const count = matchingWorkspaceBySearch.filter(
                        (item) => item.badge === value
                      ).length
                      return (
                        <Button
                          type='button'
                          variant='ghost'
                          key={value}
                          aria-pressed={toolCategory === value}
                          disabled={count === 0 && toolCategory !== value}
                          onClick={() => setToolCategory(value)}
                        >
                          {value}
                          <span>{count}</span>
                        </Button>
                      )
                    })}
                  </div>
                </div>

                {filteredWorkspaceTools.length > 0 ? (
                  <div className='creation-workspace-tools-grid'>
                    {filteredWorkspaceTools.map((tool) => (
                      <StudioWorkspaceToolCard
                        key={tool.id}
                        tool={tool}
                        workspaceBaseUrl={workspaceBaseUrl}
                      />
                    ))}
                  </div>
                ) : (
                  <EmptyState
                    className='creation-state'
                    icon={Search}
                    title={t('No matching tools found.')}
                    action={
                      <Button
                        type='button'
                        variant='outline'
                        size='sm'
                        onClick={resetFilters}
                      >
                        {t('Clear filters')}
                      </Button>
                    }
                  />
                )}
              </>
            )}
          </section>
        </div>
      </main>
      <BrandFooter />
    </>
  )
}
