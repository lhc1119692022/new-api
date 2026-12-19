import { useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import { isStandaloneAppRedirect } from '@/features/auth/lib/auth-redirect'
import { useStatus } from '@/hooks/use-status'
import { parseHeaderNavModulesFromStatus } from '@/lib/nav-modules'
import { cn } from '@/lib/utils'
import { resolveWorkspaceDestination } from '@/lib/workspace-handoff'

import type { TopNavLink } from '../types'
import { HeaderNavLink } from './header-nav-link'

const creativeIcons = {
  center: (
    <path d='m12 3-1.9 5.8a2 2 0 0 1-1.3 1.3L3 12l5.8 1.9a2 2 0 0 1 1.3 1.3L12 21l1.9-5.8a2 2 0 0 1 1.3-1.3L21 12l-5.8-1.9a2 2 0 0 1-1.3-1.3L12 3Z' />
  ),
  canvas: (
    <>
      <rect x='3' y='3' width='7' height='7' rx='1.5' />
      <rect x='14' y='14' width='7' height='7' rx='1.5' />
      <path d='M10 6.5h4.5A2.5 2.5 0 0 1 17 9v5' />
    </>
  ),
  workspace: (
    <>
      <rect x='3' y='4' width='18' height='16' rx='2.5' />
      <path d='M3 10h18M9 10v10' />
    </>
  ),
  models: (
    <>
      {[
        [3, 3],
        [14, 3],
        [14, 14],
        [3, 14],
      ].map(([left, top]) => (
        <rect
          key={`${left}:${top}`}
          x={left}
          y={top}
          width='7'
          height='7'
          rx='1'
        />
      ))}
    </>
  ),
}

export function CreationNavigation({
  link,
  pricingLink,
  mobile,
  active,
  onNavigate,
}: {
  link: TopNavLink
  pricingLink?: TopNavLink
  mobile?: boolean
  active?: boolean
  onNavigate?: () => void
}) {
  const { t } = useTranslation()
  const { status } = useStatus()
  const { canvasUrl } = parseHeaderNavModulesFromStatus(status ?? null)
  const localSnapshot =
    /-local-\d{8}-\d{6}$/.test(status?.version ?? '') &&
    (window.location.origin === 'http://127.0.0.1:18081' ||
      window.location.origin === 'http://127.0.0.1:33232')
  const destination = (
    href: string | undefined,
    previewPort: 5173 | 5174
  ): TopNavLink | undefined => {
    if (localSnapshot) {
      return {
        ...link,
        href: `http://127.0.0.1:${previewPort}/`,
        requiresAuth: false,
        external: true,
      }
    }
    if (!href) return undefined
    const standalone = isStandaloneAppRedirect(href)
    return {
      ...link,
      href,
      requiresAuth: standalone ? false : link.requiresAuth,
      external: href.startsWith('https://') || standalone,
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
      link: (() => {
        const target = resolveWorkspaceDestination(status)
        if (!target) return undefined
        return {
          ...link,
          href: target.href,
          requiresAuth: target.requiresAuth ? link.requiresAuth : false,
          external: target.external,
        }
      })(),
    },
    {
      id: 'canvas',
      title: t('Canvas'),
      description: t('Link media and models in a flow'),
      link: destination(canvasUrl, 5173),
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
        className={cn(
          'nav-link-item creation-nav-trigger',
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
            const body = (
              <>
                <span className='dropdown-icon'>
                  <svg
                    width='15'
                    height='15'
                    viewBox='0 0 24 24'
                    fill='none'
                    stroke='currentColor'
                    strokeWidth='1.8'
                    strokeLinecap='round'
                    strokeLinejoin='round'
                    aria-hidden='true'
                  >
                    {creativeIcons[option.id]}
                  </svg>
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
