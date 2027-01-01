import { useQuery } from '@tanstack/react-query'
import { Search } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { z } from 'zod'

import { EmptyState } from '@/components/empty-state'
import { Button } from '@/components/ui/button'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { api } from '@/lib/api'
import { siteMediaUrl } from '@/lib/media-cdn'
import {
  matchesSkill,
  rankSkills,
  skillCategory,
  skillPageVisible,
  visibleSkillCategories,
  type SkillCategory,
  type SkillSort,
} from '@/lib/skill-catalog'
import { useSkillRanking } from '@/lib/skill-ranking'
import { buildWorkspacePresetUrl } from '@/lib/workspace-handoff'

import { STUDIO_WORKSPACE_TOOLS } from '../builtin-presets'

import '@/lib/skill-tags.css'

const catalog = z.object({
  skills: z.array(
    z.object({
      id: z.string().min(1),
      name: z.string(),
      description: z.string(),
      category: z.string(),
      legacyCategory: z.string().optional(),
      tags: z.array(z.string()).optional(),
      toolRoute: z.string().optional(),
      pageContexts: z.array(z.string()).optional(),
      subModes: z.array(z.string()).optional(),
      executionMode: z.string().optional(),
      visibility: z.string().optional(),
      createdAt: z.number().optional(),
      releaseRevision: z.number().optional(),
    })
  ),
})

function SkillCover(props: { id: string; toolRoute?: string }) {
  const [unavailable, setUnavailable] = useState(false)
  const url = siteMediaUrl(
    `skill-covers/skills/${encodeURIComponent(props.id)}.webp`
  )
  const alternate = STUDIO_WORKSPACE_TOOLS.find(
    (tool) => props.toolRoute && tool.workspaceToolPath === props.toolRoute
  )?.cover_url
  // Some migrated tools have a dedicated tool cover, but no second Skill image.
  const src = unavailable ? undefined : alternate || url
  if (!src) return null
  return (
    <img
      src={src}
      alt=''
      loading='lazy'
      decoding='async'
      className='creation-tool-cover-img'
      onError={() => setUnavailable(true)}
    />
  )
}

export function SkillCatalog(props: {
  search: string
  workspaceBaseUrl?: string
  clearSearch: () => void
}) {
  const { t } = useTranslation()
  const [category, setCategory] = useState<SkillCategory | null>(null)
  const [sort, setSort] = useState<SkillSort>('recommended')
  const { stats, record } = useSkillRanking(true)
  const skills = useQuery({
    queryKey: ['creation-public-skills'],
    meta: { errorToast: false, redirectOnInternalServerError: false },
    queryFn: async ({ signal }) => {
      // Query owns cancellation. A remount must never reuse the aborted request.
      const response = await api.get('/api/agent/catalog', {
        signal,
        disableDuplicate: true,
        headers: { Accept: 'application/json; profile="skill-catalog-v2"' },
      })
      return catalog
        .parse(response.data)
        .skills.filter(
          (item) =>
            item.visibility !== 'custom' &&
            item.executionMode !== 'blackbox' &&
            skillPageVisible(item, 'studio_agent', 'auto')
        )
    },
  })
  const labels: Record<SkillCategory, string> = {
    brand: t('Brand'),
    commerce: t('E-commerce'),
    storyboard: t('Short dramas'),
    visual: t('Video'),
    prompt: t('Prompts'),
    workflow: t('Orchestration'),
    custom: t('Custom'),
  }
  const choices: { value: SkillSort; label: string }[] = [
    { value: 'recommended', label: t('Recommended') },
    { value: 'mine', label: t('My frequent skills') },
    { value: 'hot', label: t('Trending skills') },
    { value: 'newest', label: t('Newest skills') },
  ]
  if (skills.isPending) return <p role='status'>{t('Loading skills')}</p>
  if (skills.isError) {
    return (
      <div className='creation-state'>
        <p>{t('Skills are currently unavailable.')}</p>
        <Button variant='outline' onClick={() => void skills.refetch()}>
          {t('Retry')}
        </Button>
      </div>
    )
  }
  const available = visibleSkillCategories(skills.data)
  const active = category && available.includes(category) ? category : null
  const rows = rankSkills(
    skills.data.filter((item) => {
      const key = skillCategory(item)
      if (active && key !== active) return false
      return (
        matchesSkill(item, props.search) ||
        labels[key].toLowerCase().includes(props.search)
      )
    }),
    sort,
    stats
  )

  return (
    <>
      <div className='creation-scene-toolbar'>
        <div
          className='creation-category-tabs'
          role='group'
          aria-label={t('Skill category')}
        >
          <Button
            type='button'
            variant='ghost'
            aria-pressed={!active}
            onClick={() => setCategory(null)}
          >
            {t('All')}
          </Button>
          {available.map((key) => (
            <Button
              type='button'
              variant='ghost'
              key={key}
              aria-pressed={key === active}
              onClick={() => setCategory(key)}
            >
              {labels[key]}
            </Button>
          ))}
        </div>
        <Select
          items={choices}
          value={sort}
          onValueChange={(value) => {
            if (value) setSort(value)
          }}
        >
          <SelectTrigger aria-label={t('Sort skills')}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent align='end'>
            {choices.map((choice) => (
              <SelectItem key={choice.value} value={choice.value}>
                {choice.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      {!rows.length && (
        <EmptyState
          className='creation-state'
          icon={Search}
          title={t('No matching skills')}
          action={
            <Button
              variant='outline'
              onClick={() => {
                setSort('recommended')
                setCategory(null)
                props.clearSearch()
              }}
            >
              {t('Clear filters')}
            </Button>
          }
        />
      )}
      <div className='creation-grid'>
        {rows.map((skill) => {
          const key = skillCategory(skill)
          const href =
            props.workspaceBaseUrl &&
            buildWorkspacePresetUrl(props.workspaceBaseUrl, {
              mode: 'chat',
              title: skill.name,
              prompt: '',
              skillId: skill.id,
            })
          return (
            <article
              className='creation-scene-card creation-skill-card'
              key={skill.id}
            >
              <div className='creation-scene-media-art'>
                <SkillCover id={skill.id} toolRoute={skill.toolRoute} />
              </div>
              <span className='creation-scene-scrim' aria-hidden='true' />
              <div className='creation-scene-top'>
                <span className='skill-cat-tag' data-cat={key}>
                  {labels[key]}
                </span>
              </div>
              <div className='creation-scene-overlay-copy'>
                <h4>{skill.name}</h4>
                <p className='creation-scene-desc'>{skill.description}</p>
                {!href && <span>{t('Unavailable')}</span>}
              </div>
              {href && (
                <a
                  className='creation-skill-launch'
                  href={href}
                  target='_blank'
                  rel='noopener noreferrer'
                  aria-label={`${t('Use skill')}: ${skill.name}`}
                  onClick={() => record(skill.id)}
                />
              )}
            </article>
          )
        })}
      </div>
    </>
  )
}
