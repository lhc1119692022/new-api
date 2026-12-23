import { Link } from '@tanstack/react-router'
import {
  ArrowRight,
  ExternalLink,
  FileText,
  FlaskConical,
  Image as ImageIcon,
  Layers,
  MessageSquare,
  Play,
  Volume2,
} from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { siteMediaUrl } from '@/lib/media-cdn'
import {
  buildWorkspacePresetUrl,
  normalizeWorkspaceAgentRouteBase,
} from '@/lib/workspace-handoff'

import type { StudioWorkspaceToolItem } from '../builtin-presets'
import {
  mediaLabels,
  resolveCreationItemTarget,
  type CreationCatalogItem,
  type StudioMode,
  type useCreationModels,
} from '../presets'
import { SceneArt } from '../scene-art'

const WAVEFORM_BARS = [
  { id: 'b01', height: 28 },
  { id: 'b02', height: 48 },
  { id: 'b03', height: 74 },
  { id: 'b04', height: 56 },
  { id: 'b05', height: 92 },
  { id: 'b06', height: 64 },
  { id: 'b07', height: 86 },
  { id: 'b08', height: 42 },
  { id: 'b09', height: 68 },
  { id: 'b10', height: 100 },
  { id: 'b11', height: 72 },
  { id: 'b12', height: 44 },
  { id: 'b13', height: 78 },
  { id: 'b14', height: 58 },
  { id: 'b15', height: 34 },
  { id: 'b16', height: 52 },
  { id: 'b17', height: 66 },
  { id: 'b18', height: 36 },
] as const

interface CardLaunchState {
  available: boolean
  unavailableText: string
  modelsBadgeLabel: string
  modelsTooltip: string
  workspaceHref?: string
  playgroundSearch?: {
    preset: string
    group: string
    model?: string
  }
}

function resolveCardLaunchState(
  preset: CreationCatalogItem,
  models: ReturnType<typeof useCreationModels>,
  workspaceBaseUrl: string | undefined,
  t: (key: string, options?: Record<string, unknown>) => string
): CardLaunchState {
  const target = resolveCreationItemTarget(preset, models)
  const resolvedModel = target.model ?? preset.model
  const workspaceHref = workspaceBaseUrl
    ? buildWorkspacePresetUrl(workspaceBaseUrl, {
        mode: preset.mode,
        title: preset.title,
        prompt: preset.prompt,
        model: resolvedModel,
        agentId: preset.workspaceAgentId,
        skillId: preset.workspaceSkillId,
        parameters: preset.parameters as Record<string, unknown> | undefined,
      })
    : undefined

  let unavailableText = t('This model is not available for this preset.')
  if (models.loading) unavailableText = t('Loading')
  if (models.error) unavailableText = t('Failed to load models')

  let modelsBadgeLabel = t('Unavailable')
  if (target.supportedCount > 0) {
    modelsBadgeLabel = t('{{count}} models', { count: target.supportedCount })
  } else if (models.loading) {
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

  return {
    available: target.available,
    unavailableText,
    modelsBadgeLabel,
    modelsTooltip,
    workspaceHref,
    playgroundSearch,
  }
}

function ModeBadgeIcon(props: { mode: StudioMode }) {
  switch (props.mode) {
    case 'image':
      return <ImageIcon size={11} aria-hidden='true' />
    case 'video':
      return <Play size={11} aria-hidden='true' />
    case 'chat':
      return <MessageSquare size={11} aria-hidden='true' />
    case 'audio':
      return <Volume2 size={11} aria-hidden='true' />
  }
}

function CardLaunchOverlay(props: {
  title: string
  hasError: boolean
  available: boolean
  unavailable: string
  workspaceHref?: string
  playgroundSearch?: {
    preset: string
    group: string
    model?: string
  }
}) {
  const { t } = useTranslation()
  const canOpenPlayground =
    !props.hasError && props.available && Boolean(props.playgroundSearch)

  return (
    <div className='creation-card-hover-overlay'>
      <div className='creation-hover-pills'>
        {canOpenPlayground && props.playgroundSearch ? (
          <Link
            to='/playground'
            search={props.playgroundSearch}
            className='creation-hover-pill'
            aria-label={`${t('Try in Playground')}: ${props.title}`}
          >
            <FlaskConical size={14} aria-hidden='true' />
            <span>{t('Open in Playground')}</span>
            <ArrowRight size={12} aria-hidden='true' />
          </Link>
        ) : (
          <span
            className='creation-hover-pill is-disabled'
            aria-disabled='true'
            title={props.unavailable}
          >
            <FlaskConical size={14} aria-hidden='true' />
            <span>{t('Open in Playground')}</span>
          </span>
        )}

        {props.workspaceHref ? (
          <a
            href={props.workspaceHref}
            target='_blank'
            rel='noopener noreferrer'
            className='creation-hover-pill'
            aria-label={`${t('Continue in Workspace')}: ${props.title}`}
          >
            <Layers size={14} aria-hidden='true' />
            <span>{t('Open in Workspace')}</span>
            <ExternalLink size={12} aria-hidden='true' />
          </a>
        ) : (
          <span
            className='creation-hover-pill is-disabled'
            aria-disabled='true'
          >
            <Layers size={14} aria-hidden='true' />
            <span>{t('Open in Workspace')}</span>
          </span>
        )}
      </div>
    </div>
  )
}

function CreationToolPreview(props: { tool: CreationCatalogItem }) {
  const { t } = useTranslation()

  if (props.tool.id === 'tool-doc-qa') {
    return (
      <div className='creation-tool-doc-preview' aria-hidden='true'>
        <div className='creation-doc-sheet'>
          <div className='creation-doc-filebar'>
            <span className='creation-doc-file-icon'>
              <FileText size={13} />
            </span>
            <span className='creation-doc-file-name'>Q3_产品评审.pdf</span>
            <span className='creation-doc-file-meta'>24p</span>
          </div>
          <div className='creation-doc-question'>提炼核心瓶颈与行动项</div>
          <div className='creation-doc-answer'>
            <div className='creation-doc-answer-line'>
              <span className='creation-doc-bullet' />
              <span>并发峰值集中在结算链路</span>
              <span className='creation-doc-cite'>P.12</span>
            </div>
            <div className='creation-doc-answer-line'>
              <span className='creation-doc-bullet' />
              <span>建议拆分为异步队列与降级缓存</span>
              <span className='creation-doc-cite'>P.18</span>
            </div>
          </div>
        </div>
      </div>
    )
  }

  if (props.tool.id === 'tool-image-edit') {
    return (
      <div className='creation-tool-split-preview' aria-hidden='true'>
        <div className='creation-split-pane'>
          <img
            src={siteMediaUrl('samples/commerce-skin.webp')}
            alt=''
            loading='lazy'
            decoding='async'
          />
          <span className='creation-preview-chip'>{t('Before')}</span>
        </div>
        <div className='creation-split-pane'>
          <img
            src={siteMediaUrl('tools/viral.webp')}
            alt=''
            loading='lazy'
            decoding='async'
          />
          <span className='creation-preview-chip'>{t('Edited')}</span>
        </div>
      </div>
    )
  }

  if (props.tool.id === 'tool-video-i2v') {
    return (
      <div className='creation-tool-video-preview' aria-hidden='true'>
        <img
          src={siteMediaUrl('showcase/video-poster.webp')}
          alt=''
          className='creation-tool-cover-img'
          loading='lazy'
          decoding='async'
        />
        <span className='creation-video-ref-card'>
          <img
            src={siteMediaUrl('showcase/video-poster.webp')}
            alt=''
            loading='lazy'
            decoding='async'
          />
          <span className='creation-video-ref-label'>{t('First frame')}</span>
        </span>
      </div>
    )
  }

  if (props.tool.id === 'tool-audio-tts') {
    return (
      <div className='creation-tool-audio-preview' aria-hidden='true'>
        <img
          src={siteMediaUrl('showcase/audio-poster.webp')}
          alt=''
          className='creation-tool-cover-img'
          loading='lazy'
          decoding='async'
        />
        <div className='creation-audio-dock'>
          <div className='creation-audio-dock-head'>
            <span className='creation-audio-voice'>
              <Play size={10} />
              Nova · 1.0x
            </span>
            <span className='creation-audio-time'>00:08</span>
          </div>
          <div className='creation-audio-wave'>
            {WAVEFORM_BARS.map((bar) => (
              <span
                key={bar.id}
                className='creation-audio-bar'
                style={{ height: `${bar.height}%` }}
              />
            ))}
          </div>
        </div>
      </div>
    )
  }

  return <SceneArt scene={props.tool} />
}

export function CreationToolCard(props: {
  tool: CreationCatalogItem
  models: ReturnType<typeof useCreationModels>
  workspaceBaseUrl?: string
}) {
  const { t } = useTranslation()
  const tool = props.tool
  const launch = resolveCardLaunchState(
    tool,
    props.models,
    props.workspaceBaseUrl,
    t
  )
  const showUnavailable =
    Boolean(props.models.error) || (!props.models.loading && !launch.available)

  return (
    <article className='creation-tool-card'>
      <div className='creation-tool-media'>
        <CreationToolPreview tool={tool} />
        <CardLaunchOverlay
          title={tool.title}
          hasError={Boolean(props.models.error)}
          available={launch.available}
          unavailable={launch.unavailableText}
          workspaceHref={launch.workspaceHref}
          playgroundSearch={launch.playgroundSearch}
        />
      </div>

      <div className='creation-tool-footer'>
        <div className='creation-tool-title-row'>
          <h3 title={tool.title}>{tool.title}</h3>
          <span className='creation-tool-mode-tag'>
            {t(mediaLabels[tool.mode])}
          </span>
        </div>
        {tool.description && (
          <p className='creation-tool-desc'>{tool.description}</p>
        )}
        {showUnavailable && (
          <span className='creation-card-unavailable'>
            {launch.unavailableText}
          </span>
        )}
      </div>
    </article>
  )
}

export function CreationSceneCard(props: {
  preset: CreationCatalogItem
  models: ReturnType<typeof useCreationModels>
  workspaceBaseUrl?: string
  showTags?: boolean
}) {
  const { t } = useTranslation()
  const preset = props.preset
  const launch = resolveCardLaunchState(
    preset,
    props.models,
    props.workspaceBaseUrl,
    t
  )
  const showUnavailable =
    Boolean(props.models.error) || (!props.models.loading && !launch.available)

  return (
    <article className='creation-scene-card'>
      <div className='creation-scene-media-art'>
        <SceneArt scene={preset} />
      </div>
      <span className='creation-scene-scrim' aria-hidden='true' />

      <div className='creation-scene-top'>
        <span className='creation-scene-badge'>
          <ModeBadgeIcon mode={preset.mode} />
          {t(mediaLabels[preset.mode])}
        </span>
        <span
          className='creation-scene-models-pill'
          title={launch.modelsTooltip}
        >
          {launch.modelsBadgeLabel}
        </span>
      </div>

      <div className='creation-scene-overlay-copy'>
        <h4 title={preset.title}>{preset.title}</h4>
        {preset.description && (
          <p className='creation-scene-desc'>{preset.description}</p>
        )}
        {props.showTags && !!preset.tags?.length && (
          <ul className='creation-scene-tags' aria-label={t('Tags')}>
            {preset.tags.slice(0, 3).map((tag) => (
              <li key={tag}>{tag}</li>
            ))}
          </ul>
        )}
        {showUnavailable && (
          <span className='creation-card-unavailable is-overlay'>
            {launch.unavailableText}
          </span>
        )}
      </div>

      <CardLaunchOverlay
        title={preset.title}
        hasError={Boolean(props.models.error)}
        available={launch.available}
        unavailable={launch.unavailableText}
        workspaceHref={launch.workspaceHref}
        playgroundSearch={launch.playgroundSearch}
      />
    </article>
  )
}

export function StudioWorkspaceToolCard(props: {
  tool: StudioWorkspaceToolItem
  workspaceBaseUrl?: string
}) {
  const { t } = useTranslation()
  const tool = props.tool
  const href = props.workspaceBaseUrl
    ? `${normalizeWorkspaceAgentRouteBase(props.workspaceBaseUrl)}#${tool.workspaceToolPath}`
    : undefined

  return (
    <article className='creation-workspace-tool-card'>
      <div className='creation-workspace-tool-media'>
        <img
          src={tool.cover_url}
          alt={tool.title}
          loading='lazy'
          decoding='async'
          className='creation-tool-cover-img'
        />
        <span className='creation-scene-scrim' aria-hidden='true' />
        <div className='creation-scene-top'>
          <span className='creation-scene-badge'>{tool.badge}</span>
        </div>
        <div className='creation-scene-overlay-copy'>
          <h4 title={tool.title}>{tool.title}</h4>
          <p className='creation-scene-desc'>{tool.description}</p>
        </div>
        <div className='creation-card-hover-overlay'>
          <div className='creation-hover-pills'>
            {href ? (
              <a
                href={href}
                target='_blank'
                rel='noopener noreferrer'
                className='creation-hover-pill'
                aria-label={`${t('Open in Workspace')}: ${tool.title}`}
              >
                <Layers size={14} aria-hidden='true' />
                <span>{t('Open in Workspace')}</span>
                <ExternalLink size={12} aria-hidden='true' />
              </a>
            ) : (
              <span className='creation-hover-pill is-disabled' aria-disabled='true'>
                <Layers size={14} aria-hidden='true' />
                <span>{t('Open in Workspace')}</span>
              </span>
            )}
          </div>
        </div>
      </div>
    </article>
  )
}
