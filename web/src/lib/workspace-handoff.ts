import { isStandaloneAppRedirect } from '@/features/auth/lib/auth-redirect'
import { parseHeaderNavModulesFromStatus } from '@/lib/nav-modules'
import type { StatusData } from '@/lib/status-query'

export interface WorkspaceHandoffTarget {
  href: string
  external: boolean
  requiresAuth: boolean
}

function isLocalSnapshotOrigin(status: StatusData | null | undefined): boolean {
  return (
    /-local-\d{8}-\d{6}$/.test(String(status?.version ?? '')) &&
    typeof window !== 'undefined' &&
    (window.location.origin === 'http://127.0.0.1:18081' ||
      window.location.origin === 'http://127.0.0.1:33232')
  )
}

export function resolveWorkspaceDestination(
  status: StatusData | null | undefined
): WorkspaceHandoffTarget | undefined {
  if (isLocalSnapshotOrigin(status)) {
    return {
      href: 'http://127.0.0.1:5174/',
      external: true,
      requiresAuth: false,
    }
  }
  const { workspaceUrl } = parseHeaderNavModulesFromStatus(status ?? null)
  if (!workspaceUrl) return undefined
  const standalone = isStandaloneAppRedirect(workspaceUrl)
  return {
    href: workspaceUrl,
    external: workspaceUrl.startsWith('https://') || standalone,
    requiresAuth: !standalone,
  }
}

export function resolveCanvasDestination(
  status: StatusData | null | undefined
): WorkspaceHandoffTarget | undefined {
  if (isLocalSnapshotOrigin(status)) {
    return {
      href: 'http://127.0.0.1:5173/',
      external: true,
      requiresAuth: false,
    }
  }
  const { canvasUrl } = parseHeaderNavModulesFromStatus(status ?? null)
  if (!canvasUrl) return undefined
  const standalone = isStandaloneAppRedirect(canvasUrl)
  return {
    href: canvasUrl,
    external: canvasUrl.startsWith('https://') || standalone,
    requiresAuth: !standalone,
  }
}

export function resolveWorkspaceBaseUrl(
  status: StatusData | null | undefined
): string | undefined {
  return resolveWorkspaceDestination(status)?.href
}

export function normalizeWorkspaceAgentRouteBase(baseUrl: string): string {
  const clean = baseUrl.split('#')[0].trim()
  if (!clean) return '/'
  if (clean.endsWith('/')) return clean
  if (/\.[a-z0-9]{1,8}$/i.test(clean)) return clean
  return `${clean}/`
}

export interface WorkspacePresetLaunchInput {
  mode: 'chat' | 'image' | 'video' | 'audio'
  title: string
  prompt: string
  model?: string
  workspaceToolPath?: string
  agentId?: string
  skillId?: string
  parameters?: Record<string, unknown>
}

export function buildWorkspacePresetUrl(
  baseUrl: string,
  item: WorkspacePresetLaunchInput
): string {
  const normalizedBase = normalizeWorkspaceAgentRouteBase(baseUrl)
  if (item.workspaceToolPath?.startsWith('/')) {
    return `${normalizedBase}#${item.workspaceToolPath}`
  }
  const params = new URLSearchParams()
  params.set('mode', item.mode === 'chat' ? 'auto' : item.mode)
  if (item.agentId?.trim() && item.agentId.trim() !== 'general') {
    params.set('agentId', item.agentId.trim())
  }
  if (item.skillId?.trim()) {
    params.set('skillId', item.skillId.trim())
  }
  if (item.title.trim()) {
    params.set('title', item.title.trim().slice(0, 120))
  }
  const prompt = item.prompt.trim().slice(0, 3500)
  if (prompt) {
    params.set('prompt', prompt)
  }
  if (item.model?.trim()) {
    params.set('model', item.model.trim())
  }
  const rawParams = item.parameters ?? {}
  if (typeof rawParams.aspectRatio === 'string' && rawParams.aspectRatio) {
    params.set('aspectRatio', rawParams.aspectRatio)
  }
  if (typeof rawParams.resolution === 'string' && rawParams.resolution) {
    params.set('resolution', rawParams.resolution.toLowerCase())
  }
  if (typeof rawParams.duration === 'number' && rawParams.duration > 0) {
    params.set('durationSec', String(rawParams.duration))
  }
  if (typeof rawParams.voice === 'string' && rawParams.voice) {
    params.set('voice', rawParams.voice)
  }
  if (typeof rawParams.audioFormat === 'string' && rawParams.audioFormat) {
    params.set('audioFormat', rawParams.audioFormat)
  }
  if (typeof rawParams.speed === 'number') {
    params.set('speed', String(rawParams.speed))
  }
  if (
    typeof rawParams.instructions === 'string' &&
    rawParams.instructions.trim()
  ) {
    params.set('voiceInstructions', rawParams.instructions.trim().slice(0, 500))
  }
  return `${normalizedBase}#/agent?${params.toString()}`
}
