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
  buildUnifiedCreationScenes,
  CREATION_SCENE_CATEGORIES,
  CREATION_TOOL_PRESETS,
  matchesWorkspaceToolMode,
  STUDIO_WORKSPACE_TOOLS,
  type StudioWorkspaceToolItem,
  type UnifiedSceneEntry,
} from './builtin-presets'
import {
  CreationSceneCard,
  CreationToolCard,
  StudioWorkspaceToolCard,
} from './components/creation-cards'
import { SkillCatalog } from './components/skill-catalog'
import {
  getCreationPresetsErrorMessage,
  mediaLabels,
  useCreationModels,
  useCreationPresets,
  type CreationCatalogItem,
  type StudioMode,
} from './presets'

import './creation.css'

const SCENE_MODES: readonly ('image' | 'video')[] = ['image', 'video']
const WORKSPACE_TOOL_CATEGORIES = [
  '电商',
  '社媒',
  '创作',
  '品牌网页',
  '影视短剧',
] as const
const SCENES_PAGE_SIZE = 20

type CatalogTab = 'scenes' | 'skills' | 'tools'
type SceneModeFilter = 'image' | 'video' | null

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

function matchesWorkspaceToolSearch(
  item: StudioWorkspaceToolItem,
  search: string,
  t: (key: string) => string
): boolean {
  if (!search) return true
  const supportedModes = item.modes ?? [item.mode]
  return [
    item.title,
    item.description,
    item.badge,
    item.tag,
    item.sceneCategory,
    ...supportedModes,
    ...supportedModes.map((value) => t(mediaLabels[value])),
  ].some((value) => value.toLowerCase().includes(search))
}

function matchesUnifiedEntrySearch(
  entry: UnifiedSceneEntry,
  search: string,
  t: (key: string) => string
): boolean {
  if (entry.kind === 'preset') {
    return matchesSearch(entry.item, search, t)
  }
  return matchesWorkspaceToolSearch(entry.item, search, t)
}

function matchesEntryMode(
  entry: UnifiedSceneEntry,
  mode: SceneModeFilter
): boolean {
  if (!mode) return true
  if (entry.kind === 'preset') {
    return entry.item.mode === mode
  }
  return matchesWorkspaceToolMode(entry.item, mode)
}

function getEntryCategory(entry: UnifiedSceneEntry): string {
  if (entry.kind === 'preset') {
    return entry.item.category || ''
  }
  return entry.item.sceneCategory
}

function sortCategories(items: readonly UnifiedSceneEntry[]): string[] {
  const seen = new Set<string>()
  for (const meta of CREATION_SCENE_CATEGORIES) {
    if (items.some((entry) => getEntryCategory(entry) === meta.key)) {
      seen.add(meta.key)
    }
  }
  for (const entry of items) {
    const key = getEntryCategory(entry)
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
  const unifiedScenes = buildUnifiedCreationScenes(adminPresets)
  const models = useCreationModels(
    unifiedScenes.length > 0 || CREATION_TOOL_PRESETS.length > 0
  )

  const [catalogTab, setCatalogTab] = useState<CatalogTab>('scenes')
  const catalogLabels = {
    scenes: t('Creation scenarios'),
    skills: t('Skill catalog'),
    tools: t('Workspace tools'),
  }
  const [query, setQuery] = useState('')
  const [mode, setMode] = useState<SceneModeFilter>(null)
  const [category, setCategory] = useState<string | null>(null)
  const [toolCategory, setToolCategory] = useState<string | null>(null)
  const [visibleCount, setVisibleCount] = useState(SCENES_PAGE_SIZE)

  const search = query.trim().toLowerCase()
  const matchingTools = CREATION_TOOL_PRESETS.filter((item) =>
    matchesSearch(item, search, t)
  )

  const matchingWorkspaceBySearch = STUDIO_WORKSPACE_TOOLS.filter((item) =>
    matchesWorkspaceToolSearch(item, search, t)
  )
  const matchingWorkspaceByMode = matchingWorkspaceBySearch.filter((item) =>
    matchesWorkspaceToolMode(item, mode)
  )
  const filteredWorkspaceTools = matchingWorkspaceByMode.filter(
    (item) => toolCategory === null || item.badge === toolCategory
  )

  const matchingScenesBySearch = unifiedScenes.filter((entry) =>
    matchesUnifiedEntrySearch(entry, search, t)
  )
  const matchingScenesByMode = matchingScenesBySearch.filter((entry) =>
    matchesEntryMode(entry, mode)
  )

  const categories = sortCategories(unifiedScenes)
  const filteredScenes = matchingScenesByMode.filter(
    (entry) => category === null || getEntryCategory(entry) === category
  )
  const visibleItems = filteredScenes.slice(0, visibleCount)

  const countMode = (value: Exclude<StudioMode, 'chat' | 'audio'>) => {
    if (catalogTab === 'scenes') {
      return unifiedScenes.filter((entry) => matchesEntryMode(entry, value))
        .length
    }
    return STUDIO_WORKSPACE_TOOLS.filter((item) =>
      matchesWorkspaceToolMode(item, value)
    ).length
  }

  const handleModeChange = (nextMode: SceneModeFilter) => {
    setMode(nextMode)
    setVisibleCount(SCENES_PAGE_SIZE)
    if (nextMode !== null && category !== null) {
      const hasSceneMatches = matchingScenesBySearch.some(
        (entry) =>
          matchesEntryMode(entry, nextMode) &&
          getEntryCategory(entry) === category
      )
      if (!hasSceneMatches) {
        setCategory(null)
      }
    }
    if (nextMode !== null && toolCategory !== null) {
      const hasToolMatches = matchingWorkspaceBySearch.some(
        (item) =>
          matchesWorkspaceToolMode(item, nextMode) &&
          item.badge === toolCategory
      )
      if (!hasToolMatches) {
        setToolCategory(null)
      }
    }
  }

  const handleCatalogTabChange = (nextTab: CatalogTab) => {
    setCatalogTab(nextTab)
    if (nextTab === 'scenes' && mode !== null && category !== null) {
      const hasSceneMatches = matchingScenesBySearch.some(
        (entry) =>
          matchesEntryMode(entry, mode) && getEntryCategory(entry) === category
      )
      if (!hasSceneMatches) {
        setCategory(null)
      }
    }
    if (nextTab === 'tools' && mode !== null && toolCategory !== null) {
      const hasToolMatches = matchingWorkspaceBySearch.some(
        (item) =>
          matchesWorkspaceToolMode(item, mode) && item.badge === toolCategory
      )
      if (!hasToolMatches) {
        setToolCategory(null)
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
            aria-label={catalogLabels[catalogTab]}
          >
            <div className='creation-scenes-header creation-catalog-header'>
              <div className='creation-catalog-top-row'>
                <div
                  className='creation-catalog-tabs'
                  role='tablist'
                  aria-label={t('Catalog view')}
                >
                  {(['scenes', 'skills', 'tools'] as const).map((tab) => (
                    <Button
                      key={tab}
                      type='button'
                      variant='ghost'
                      role='tab'
                      aria-selected={catalogTab === tab}
                      className='creation-catalog-tab h-auto rounded-none hover:bg-transparent'
                      onClick={() => handleCatalogTabChange(tab)}
                    >
                      {tab === 'skills' ? t('Skills') : catalogLabels[tab]}
                    </Button>
                  ))}
                </div>

                {catalogTab !== 'skills' && (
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
                      const count = countMode(value)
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
            </div>

            <div className='creation-catalog-panel'>
              {catalogTab === 'skills' && (
                <SkillCatalog
                  search={search}
                  workspaceBaseUrl={workspaceBaseUrl}
                  clearSearch={() => handleQueryChange('')}
                />
              )}
              {catalogTab === 'scenes' && (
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
                        <span>{matchingScenesByMode.length}</span>
                      </Button>
                      {categories.map((value) => {
                        const count = matchingScenesByMode.filter(
                          (entry) => getEntryCategory(entry) === value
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

                  {published.isError && (
                    <div className='creation-state mb-4'>
                      <p>
                        {t(getCreationPresetsErrorMessage(published.error))}
                      </p>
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

                  {unifiedScenes.length > 0 && filteredScenes.length === 0 && (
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
                        {visibleItems.map((entry) => {
                          if (entry.kind === 'preset') {
                            return (
                              <CreationSceneCard
                                key={entry.item.id}
                                preset={entry.item}
                                models={models}
                                workspaceBaseUrl={workspaceBaseUrl}
                                showTags={
                                  !entry.item.builtin || Boolean(search)
                                }
                              />
                            )
                          }
                          return (
                            <StudioWorkspaceToolCard
                              key={entry.item.id}
                              tool={entry.item}
                              workspaceBaseUrl={workspaceBaseUrl}
                              variant='scene'
                            />
                          )
                        })}
                      </div>

                      {filteredScenes.length > visibleCount && (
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
                              {visibleItems.length} / {filteredScenes.length}
                            </span>
                          </Button>
                        </div>
                      )}
                    </>
                  )}
                </>
              )}
              {catalogTab === 'tools' && (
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
                        <span>{matchingWorkspaceByMode.length}</span>
                      </Button>
                      {WORKSPACE_TOOL_CATEGORIES.map((value) => {
                        const count = matchingWorkspaceByMode.filter(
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
                    <div className='creation-grid'>
                      {filteredWorkspaceTools.map((tool) => (
                        <StudioWorkspaceToolCard
                          key={tool.id}
                          tool={tool}
                          workspaceBaseUrl={workspaceBaseUrl}
                          variant='tool'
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
            </div>
          </section>
        </div>
      </main>
      <BrandFooter />
    </>
  )
}
