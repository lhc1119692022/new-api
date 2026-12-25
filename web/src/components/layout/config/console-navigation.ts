import type { TFunction } from 'i18next'
import {
  CreditCard,
  MessagesSquare,
  PlugZap,
  ServerCog,
  ShieldAlert,
  Ticket,
  Workflow,
} from 'lucide-react'

import type {
  NavGroup,
  NavLink,
  SidebarBadges,
} from '@/components/layout/types'
import { ROLE } from '@/lib/roles'
import type { StatusData } from '@/lib/status-query'
import {
  resolveCanvasDestination,
  resolveWorkspaceDestination,
} from '@/lib/workspace-handoff'

import { sidebarIcons } from './sidebar-icons'

export function buildConsoleNavigation(
  t: TFunction,
  role: number,
  badges: SidebarBadges = {},
  status?: StatusData | null
): NavGroup[] {
  const signedIn = role >= ROLE.USER
  const admin = role >= ROLE.ADMIN
  const root = role >= ROLE.SUPER_ADMIN
  const workspaceTarget = resolveWorkspaceDestination(status)
  const canvasTarget = resolveCanvasDestination(status)
  const entry = (
    sidebarKey: Exclude<keyof typeof sidebarIcons, 'home' | 'console'>,
    title: string,
    url: NavLink['url'],
    props: Partial<NavLink> = {}
  ): NavLink => ({
    sidebarKey,
    title,
    url,
    icon: sidebarIcons[sidebarKey],
    ...props,
  })
  return [
    {
      id: 'shell',
      title: '',
      items: [
        {
          sidebarKey: 'home-console',
          title: signedIn ? t('Console') : t('Platform home'),
          url: signedIn ? '/dashboard/overview' : '/',
          icon: signedIn ? sidebarIcons.console : sidebarIcons.home,
        },
        ...(signedIn
          ? [
              entry(
                'model-analytics',
                t('Model Call Analytics'),
                '/model-analytics',
                { activeUrls: ['/dashboard/flow', '/dashboard/users'] }
              ),
            ]
          : []),
        ...(admin
          ? [
              entry('site-overview', t('Site Overview'), '/site-overview'),
              entry(
                'admin-upstream-balance',
                t('Upstream Balance'),
                '/upstream-balance'
              ),
              entry('admin-profit', t('Profit Analysis'), '/profit-analytics'),
              entry(
                'admin-media-traffic',
                t('Storage & Traffic'),
                '/media-traffic'
              ),
            ]
          : []),
        ...(!signedIn ? [entry('models', t('Model Square'), '/pricing')] : []),
      ],
    },
    ...(signedIn
      ? [
          {
            id: 'creation',
            title: t('AI Studio'),
            items: [
              workspaceTarget
                ? entry(
                    'creation-workspace',
                    t('Workspace'),
                    workspaceTarget.href,
                    {
                      external: workspaceTarget.external,
                      requiresAuth: false,
                    }
                  )
                : {
                    sidebarKey: 'creation-workspace',
                    title: t('Workspace'),
                    icon: sidebarIcons['creation-workspace'],
                    disabled: true as const,
                    hint: t('Under construction'),
                  },
              canvasTarget
                ? entry('creation-canvas', t('Canvas'), canvasTarget.href, {
                    external: canvasTarget.external,
                    requiresAuth: false,
                  })
                : {
                    sidebarKey: 'creation-canvas',
                    title: t('Canvas'),
                    icon: sidebarIcons['creation-canvas'],
                    disabled: true as const,
                    hint: t('Under construction'),
                  },
              entry('creation-center', t('AI Creation Center'), '/create'),
              entry('models', t('Model Square'), '/pricing'),
            ],
          },
          {
            id: 'config',
            title: t('Configuration'),
            items: [
              entry('keys', t('API Keys'), '/keys'),
              entry('channels', t('Channel status'), '/channel-status'),
            ],
          },
          {
            id: 'general',
            title: t('Account area'),
            items: [
              entry('llm-logs', t('LLM Logs'), '/usage-logs/common'),
              entry('task-logs', t('Task Logs'), '/usage-logs/task', {
                activeUrls: ['/usage-logs/drawing'],
                configUrls: ['/usage-logs/task', '/usage-logs/drawing'],
              }),
              entry('audit', t('Audit Logs'), '/usage-logs/audit'),
              entry('billing', t('Top up & billing'), '/wallet'),
              ...(admin
                ? [
                    {
                      sidebarKey: 'activity',
                      title: t('Activity · unavailable'),
                      disabled: true as const,
                      icon: sidebarIcons.activity,
                    },
                  ]
                : []),
            ],
          },
        ]
      : []),
    {
      id: 'personal',
      title: t('Settings'),
      items: [
        ...(signedIn
          ? [
              entry(
                'account',
                t('Account', { context: 'sidebar' }),
                '/profile'
              ),
              entry('security', t('Security'), '/security'),
              entry('support', t('Support'), '/about', {
                hash: 'timeline-notice-section',
              }),
            ]
          : []),
        entry('docs', t('Developer documentation'), '/docs'),
      ],
    },
    ...(admin
      ? [
          {
            id: 'admin',
            title: t('Admin', { context: 'sidebar' }),
            items: [
              ...(role === ROLE.SUPER_ADMIN
                ? [
                    entry(
                      'admin-group-pricing',
                      t('Group Pricing'),
                      '/group-pricing',
                      { configUrls: [] }
                    ),
                  ]
                : []),
              entry('admin-channels', t('Channel management'), '/channels'),
              entry('admin-users', t('Users & billing'), '/users'),
              entry(
                'admin-models-sort',
                t('Model management'),
                '/models/metadata',
                { hint: t('Sort') }
              ),
              entry(
                'admin-ops',
                t('Models & operations'),
                '/models/deployments'
              ),
              ...(root
                ? [
                    entry(
                      'admin-settings',
                      t('System Settings'),
                      '/system-settings/site',
                      {
                        activeUrls: ['/system-settings'],
                        badge: badges.modelPricing,
                      }
                    ),
                  ]
                : []),
            ],
          },
        ]
      : []),
    ...(signedIn
      ? [
          {
            id: 'more',
            title: t('More tools'),
            items: [
              {
                title: t('External chat'),
                type: 'chat-presets' as const,
                icon: MessagesSquare,
              },
              ...(admin
                ? [
                    {
                      title: t('Redemption Codes'),
                      url: '/redemption-codes',
                      icon: Ticket,
                    },
                    {
                      title: t('Subscriptions'),
                      url: '/subscriptions',
                      icon: CreditCard,
                    },
                    {
                      title: t('Violation Audit'),
                      url: '/violation-audit',
                      icon: ShieldAlert,
                    },
                  ]
                : []),
              ...(root
                ? [
                    {
                      title: t('System Info'),
                      url: '/system-info',
                      icon: ServerCog,
                    },
                    {
                      title: t('Plugins'),
                      url: '/task-plugins',
                      icon: PlugZap,
                    },
                    {
                      title: t('Request processing'),
                      url: '/request-processing',
                      icon: Workflow,
                    },
                  ]
                : []),
            ],
          },
        ]
      : []),
  ]
}
