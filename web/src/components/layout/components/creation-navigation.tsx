import { useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import { useStatus } from '@/hooks/use-status'
import { cn } from '@/lib/utils'
import {
  resolveCanvasDestination,
  resolveWorkspaceDestination,
  type WorkspaceHandoffTarget,
} from '@/lib/workspace-handoff'

import { creationIcons } from '../config/creation-icons'
import type { TopNavLink } from '../types'
import { HeaderNavLink } from './header-nav-link'

export function CreationNavigation({
  link,
  pricingLink,
  mobile,
  active,
  glow,
  onNavigate,
}: {
  link: TopNavLink
  pricingLink?: TopNavLink
  mobile?: boolean
  active?: boolean
  glow?: boolean
  onNavigate?: () => void
}) {
  const { t } = useTranslation()
  const { status } = useStatus()
  const showGlow = Boolean(glow && !mobile && !link.disabled)
  const toNavLink = (
    target: WorkspaceHandoffTarget | undefined
  ): TopNavLink | undefined => {
    if (!target) return undefined
    return {
      ...link,
      href: target.href,
      requiresAuth: target.requiresAuth ? link.requiresAuth : false,
      external: target.external,
    }
  }
  const [open, setOpen] = useState(false)
  const wrap = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const closeTimerRef = useRef<number | undefined>(undefined)
  const openedByHoverRef = useRef(false)
  const hoverOpenedAtRef = useRef(0)
  const panelId = useId()
  const clearCloseTimer = () => {
    if (closeTimerRef.current !== undefined) {
      window.clearTimeout(closeTimerRef.current)
      closeTimerRef.current = undefined
    }
  }
  useEffect(() => () => clearCloseTimer(), [])
  useEffect(() => {
    if (!open) return
    const outside = (event: PointerEvent) => {
      if (
        event.target instanceof Node &&
        !wrap.current?.contains(event.target)
      ) {
        clearCloseTimer()
        openedByHoverRef.current = false
        setOpen(false)
      }
    }
    document.addEventListener('pointerdown', outside)
    return () => document.removeEventListener('pointerdown', outside)
  }, [open])
  const navigate = () => {
    clearCloseTimer()
    openedByHoverRef.current = false
    setOpen(false)
    onNavigate?.()
  }
  const options = [
    {
      id: 'workspace',
      title: t('Workspace'),
      description: t('Chat, product art & short dramas'),
      link: toNavLink(resolveWorkspaceDestination(status)),
    },
    {
      id: 'canvas',
      title: t('Canvas'),
      description: t('Link media and models in a flow'),
      link: toNavLink(resolveCanvasDestination(status)),
    },
    {
      id: 'center',
      title: t('AI Creation Center'),
      description: t('Start with a scene preset'),
      link,
    },
    ...(pricingLink
      ? [
          {
            id: 'models' as const,
            title: t('All creative models'),
            description: t('Start from scratch with a model'),
            link: pricingLink,
          },
        ]
      : []),
  ] as const
  return (
    <div
      ref={wrap}
      data-open={open || undefined}
      className={cn(
        'nav-dropdown-wrap creation-nav',
        mobile && 'creation-nav-mobile'
      )}
      onPointerEnter={(event) => {
        if (mobile || event.pointerType !== 'mouse' || link.disabled) return
        clearCloseTimer()
        if (!open) {
          openedByHoverRef.current = true
          hoverOpenedAtRef.current = Date.now()
          setOpen(true)
        }
      }}
      onPointerLeave={(event) => {
        if (mobile || event.pointerType !== 'mouse') return
        clearCloseTimer()
        closeTimerRef.current = window.setTimeout(() => {
          if (!panelRef.current?.contains(document.activeElement)) {
            openedByHoverRef.current = false
            setOpen(false)
          }
        }, 140)
      }}
      onKeyDown={(event) => {
        if (open && event.key === 'Escape') {
          event.preventDefault()
          event.stopPropagation()
          clearCloseTimer()
          openedByHoverRef.current = false
          setOpen(false)
          trigger.current?.focus()
        }
      }}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) {
          clearCloseTimer()
          openedByHoverRef.current = false
          setOpen(false)
        }
      }}
    >
      <Button
        ref={trigger}
        type='button'
        variant='ghost'
        data-creation-glow={showGlow ? 'true' : undefined}
        className={cn(
          'nav-link-item creation-nav-trigger',
          showGlow && 'creation-nav-glow',
          (active || open) && 'is-active'
        )}
        aria-current={active ? 'location' : undefined}
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        disabled={link.disabled}
        onClick={(event) => {
          clearCloseTimer()
          if (
            !mobile &&
            event.detail > 0 &&
            open &&
            openedByHoverRef.current &&
            Date.now() - hoverOpenedAtRef.current < 300
          ) {
            openedByHoverRef.current = false
            return
          }
          openedByHoverRef.current = false
          setOpen((previous) => !previous)
        }}
      >
        <span>{link.title}</span>
        <svg
          width='12'
          height='12'
          viewBox='0 0 24 24'
          fill='none'
          stroke='currentColor'
          strokeWidth='2'
          strokeLinecap='round'
          strokeLinejoin='round'
          aria-hidden='true'
          className={cn(
            'transition-transform duration-150',
            open && 'rotate-180'
          )}
        >
          <path d='m6 9 6 6 6-6' />
        </svg>
      </Button>
      {open && (
        <div
          ref={panelRef}
          id={panelId}
          role='group'
          aria-label={t('AI Studio menu')}
          className='nav-dropdown-panel'
        >
          {options.map((option) => {
            const Icon = creationIcons[option.id]
            const body = (
              <>
                <span className='dropdown-icon'>
                  <Icon width={30} height={30} />
                </span>
                <span>
                  <span className='dropdown-title-row'>
                    <span className='dropdown-title'>{option.title}</span>
                    {!option.link && (
                      <span className='dropdown-soon-badge'>
                        {t('Under construction')}
                      </span>
                    )}
                  </span>
                  <span className='dropdown-desc block'>
                    {option.description}
                  </span>
                </span>
              </>
            )
            return option.link ? (
              <HeaderNavLink
                key={option.id}
                link={{ ...option.link, title: option.title }}
                search={
                  option.id === 'models' ? { task: 'creative' } : undefined
                }
                className='dropdown-item'
                onNavigate={navigate}
              >
                {body}
              </HeaderNavLink>
            ) : (
              <button
                key={option.id}
                type='button'
                disabled
                className='dropdown-item is-disabled-item'
              >
                {body}
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}
