import { Link } from '@tanstack/react-router'
import {
  ArrowRight,
  ExternalLink,
  FlaskConical,
  Layers,
  Search,
} from 'lucide-react'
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
import {
  buildWorkspacePresetUrl,
  resolveWorkspaceBaseUrl,
} from '@/lib/workspace-handoff'

import { mergeCreationCatalog } from './builtin-presets'
import {
  getCreationPresetsErrorMessage,
  mediaLabels,
  resolveCreationItemTarget,
  useCreationModels,
  useCreationPresets,
  type CreationCatalogItem,
  type StudioMode,
} from './presets'
import { SceneArt } from './scene-art'

import './creation.css'

const ALL_MODES: StudioMode[] = ['image', 'video', 'chat', 'audio']
const MODE_PRIORITY: Record<StudioMode, number> = {
  image: 0,
  video: 1,
  chat: 2,
  audio: 3,
}

function compareByModalityOrder(
  first: CreationCatalogItem,
  second: CreationCatalogItem
): number {
  return MODE_PRIORITY[first.mode] - MODE_PRIORITY[second.mode]
}

function sortCategoriesByModality(items: CreationCatalogItem[]): string[] {
  const earliest = new Map<string, number>()
  for (const item of items) {
    const key = item.category || ''
    const rank = MODE_PRIORITY[item.mode]
    const prev = earliest.get(key)
    if (prev === undefined || rank < prev) {
      earliest.set(key, rank)
    }
  }
  const seen = [...earliest.keys()]
  return seen.sort((a, b) => (earliest.get(a) ?? 9) - (earliest.get(b) ?? 9))
}

function PresetCard(props: {
  preset: CreationCatalogItem
  models: ReturnType<typeof useCreationModels>
  workspaceBaseUrl?: string
}) {
  const { t } = useTranslation()
  const preset = props.preset
  const target = resolveCreationItemTarget(preset, props.models)
  const resolvedModel = target.model ?? preset.model
  const workspaceHref = props.workspaceBaseUrl
    ? buildWorkspacePresetUrl(props.workspaceBaseUrl, {
        mode: preset.mode,
        title: preset.title,
        prompt: preset.prompt,
        model: resolvedModel,
        parameters: preset.parameters as Record<string, unknown> | undefined,
      })
    : undefined

  let unavailable = t('This model is not available for this preset.')
  if (props.models.loading) unavailable = t('Loading')
  if (props.models.error) unavailable = t('Failed to load models')

  let modelsBadgeLabel = t('Unavailable')
  if (target.supportedCount > 0) {
    modelsBadgeLabel = t('{{count}} models', { count: target.supportedCount })
  } else if (props.models.loading) {
    modelsBadgeLabel = t('Loading')
  }
  const modelsTooltip =
    target.supportedModels.slice(0, 8).join(' / ') || resolvedModel

  const playgroundSearch = target.group
    ? {
        preset: preset.id,
        group: target.group,
        ...(target.model && target.model !== preset.model
          ? { model: target.model }
          : {}),
      }
    : undefined

  return (
    <article className='creation-card'>
      <div className='creation-card-media'>
        <SceneArt scene={preset} />
      </div>
      <span className='creation-card-scrim' aria-hidden='true' />

      <div className='creation-card-top'>
        <span className='creation-card-pill'>
          {t(mediaLabels[preset.mode])}
        </span>
        <span
          className='creation-card-pill creation-card-models-pill'
          title={modelsTooltip}
        >
          {modelsBadgeLabel}
        </span>
      </div>

      <div className='creation-card-overlay-copy'>
        <h3 title={preset.title}>{preset.title}</h3>
        {preset.description && <p>{preset.description}</p>}
        {!!preset.tags?.length && (
          <ul className='creation-card-tags' aria-label={t('Tags')}>
            {preset.tags.slice(0, 3).map((tag) => (
              <li key={tag}>{tag}</li>
            ))}
          </ul>
        )}
        {(props.models.error ||
          (!props.models.loading && !target.available)) && (
          <span className='creation-card-unavailable'>{unavailable}</span>
        )}
      </div>

      <div className='creation-card-hover-overlay'>
        <div className='creation-hover-pills'>
          {workspaceHref ? (
            <a
              href={workspaceHref}
              target='_blank'
              rel='noopener noreferrer'
              className='creation-hover-pill creation-hover-pill-primary'
              aria-label={`${t('Continue in Workspace')}: ${preset.title}`}
            >
              <Layers size={14} aria-hidden='true' />
              <span>{t('Open in Workspace')}</span>
              <ExternalLink
                size={12}
                className='creation-hover-arrow'
                aria-hidden='true'
              />
            </a>
          ) : (
            <span
              className='creation-hover-pill creation-hover-pill-primary is-disabled'
              aria-disabled='true'
            >
              <Layers size={14} aria-hidden='true' />
              <span>{t('Open in Workspace')}</span>
            </span>
          )}

          {!props.models.error && target.available && playgroundSearch ? (
            <Link
              to='/playground'
              search={playgroundSearch}
              className='creation-hover-pill creation-hover-pill-secondary'
              aria-label={`${t('Try in Playground')}: ${preset.title}`}
            >
              <FlaskConical size={13} aria-hidden='true' />
              <span>{t('Open in Playground')}</span>
              <ArrowRight
                size={12}
                className='creation-hover-arrow'
                aria-hidden='true'
              />
            </Link>
          ) : (
            <span
              className='creation-hover-pill creation-hover-pill-secondary is-disabled'
              aria-disabled='true'
              title={unavailable}
            >
              <FlaskConical size={13} aria-hidden='true' />
              <span>{t('Open in Playground')}</span>
            </span>
          )}
        </div>
      </div>
    </article>
  )
}

export function CreationCenter() {
  const { t } = useTranslation()
  const { status } = useStatus()
  const workspaceBaseUrl = resolveWorkspaceBaseUrl(status ?? null)
  const published = useCreationPresets()
  const adminPresets = published.data ?? []
  const presets = [...mergeCreationCatalog(adminPresets)].sort(
    compareByModalityOrder
  )
  const models = useCreationModels(presets.length > 0)
  const [query, setQuery] = useState('')
  const [mode, setMode] = useState<StudioMode | null>(null)
  const [category, setCategory] = useState<string | null>(null)

  const search = query.trim().toLowerCase()
  const matching = presets.filter(
    (item) =>
      (!mode || item.mode === mode) &&
      (!search ||
        [
          item.title,
          item.description,
          item.model,
          ...(item.recommendedModels ?? []),
          item.category,
          item.prompt,
          ...(item.tags ?? []),
        ].some((value) => value?.toLowerCase().includes(search)))
  )
  const categories = sortCategoriesByModality(presets)
  const filtered = matching.filter(
    (item) => category === null || (item.category || '') === category
  )
  const groups = sortCategoriesByModality(filtered)
  const featured = filtered.filter((item) => item.featured)
  const unfilteredView = !search && mode === null && category === null
  const featuredItems = unfilteredView ? featured.slice(0, 6) : featured
  const useBento = unfilteredView && featuredItems.length === 6

  const resetFilters = () => {
    setQuery('')
    setMode(null)
    setCategory(null)
  }

  return (
    <>
      <main className='creation-page el-section-md'>
        <div className='el-container'>
          <header className='creation-hero'>
            <div>
              <h1 className='el-h2'>{t('AI Creation Center')}</h1>
              <p className='el-body-sm'>
                {t(
                  'Choose a curated scene with ready-to-use prompts, then open it in Playground or continue in Workspace.'
                )}
              </p>
            </div>
          </header>

          <div className='creation-controls'>
            <InputGroup className='creation-search'>
              <InputGroupAddon aria-hidden='true'>
                <Search size={16} />
              </InputGroupAddon>
              <InputGroupInput
                type='search'
                aria-label={t('Search scenes')}
                placeholder={t(
                  'Search scenes, prompts, or models (e.g. Seedream, TTS)...'
                )}
                value={query}
                onChange={(event) => setQuery(event.target.value)}
              />
            </InputGroup>
            <div className='creation-pills' role='group' aria-label={t('Mode')}>
              <Button
                variant='ghost'
                aria-pressed={mode === null}
                onClick={() => setMode(null)}
              >
                {t('All')}
                <span>{presets.length}</span>
              </Button>
              {ALL_MODES.map((value) => {
                const count = presets.filter(
                  (item) => item.mode === value
                ).length
                return (
                  <Button
                    variant='ghost'
                    key={value}
                    aria-pressed={mode === value}
                    disabled={count === 0}
                    onClick={() => setMode(value)}
                  >
                    {t(mediaLabels[value])}
                    <span>{count}</span>
                  </Button>
                )
              })}
            </div>
          </div>

          <div
            className='creation-pills creation-categories'
            role='group'
            aria-label={t('All categories')}
          >
            <Button
              variant='ghost'
              aria-pressed={category === null}
              onClick={() => setCategory(null)}
            >
              {t('All categories')}
              <span>{matching.length}</span>
            </Button>
            {categories.map((value) => (
              <Button
                variant='ghost'
                key={value}
                aria-pressed={category === value}
                onClick={() => setCategory(value)}
              >
                {value || t('Scene presets')}
                <span>
                  {
                    matching.filter((item) => (item.category || '') === value)
                      .length
                  }
                </span>
              </Button>
            ))}
          </div>

          <section aria-label={t('Featured inspiration')}>
            <h2 className='creation-heading'>{t('Featured inspiration')}</h2>
            {featuredItems.length > 0 ? (
              <div className={useBento ? 'creation-bento' : 'creation-grid'}>
                {featuredItems.map((item) => (
                  <PresetCard
                    key={item.id}
                    preset={item}
                    models={models}
                    workspaceBaseUrl={workspaceBaseUrl}
                  />
                ))}
              </div>
            ) : (
              <div className='creation-featured-note'>
                <Layers size={18} aria-hidden='true' />
                <p>{t('Featured presets appear here.')}</p>
              </div>
            )}
          </section>

          <section aria-label={t('Scene presets')}>
            {(!groups.length || (groups.length === 1 && !groups[0])) && (
              <h2 className='creation-heading'>{t('Scene presets')}</h2>
            )}
            {published.isError && (
              <div className='creation-state mb-4'>
                <p>{t(getCreationPresetsErrorMessage(published.error))}</p>
                <Button
                  variant='outline'
                  size='sm'
                  onClick={() => void published.refetch()}
                >
                  {t('Retry')}
                </Button>
              </div>
            )}
            {presets.length > 0 && !groups.length && (
              <EmptyState
                className='creation-state'
                icon={Search}
                title={t('No results found')}
                action={
                  <Button variant='outline' size='sm' onClick={resetFilters}>
                    {t('Clear filters')}
                  </Button>
                }
              />
            )}
            {groups.map((group) => (
              <div key={group} className='creation-category-group'>
                {(group || groups.length > 1) && (
                  <h2 className='creation-heading'>
                    {group || t('Scene presets')}
                  </h2>
                )}
                <div className='creation-grid'>
                  {filtered
                    .filter((item) => (item.category || '') === group)
                    .map((item) => (
                      <PresetCard
                        key={item.id}
                        preset={item}
                        models={models}
                        workspaceBaseUrl={workspaceBaseUrl}
                      />
                    ))}
                </div>
              </div>
            ))}
          </section>
        </div>
      </main>
      <BrandFooter />
    </>
  )
}
