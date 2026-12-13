import { ENDPOINT_TYPES } from '@/features/pricing/constants'

export const CC_SWITCH_CLIENTS = [
  { id: 'claude', label: 'Claude Code', endpoint: ENDPOINT_TYPES.ANTHROPIC },
  { id: 'codex', label: 'Codex', endpoint: ENDPOINT_TYPES.OPENAI_RESPONSE },
  { id: 'gemini', label: 'Gemini CLI', endpoint: ENDPOINT_TYPES.GEMINI },
] as const

export type DesktopClient = (typeof CC_SWITCH_CLIENTS)[number]

interface ProviderImport {
  name: string
  serverAddress: string
  apiKey: string
}

interface CCSwitchImport extends ProviderImport {
  app: DesktopClient['id']
  models: Record<string, string>
  enabled?: boolean
}

export function buildCCSwitchURL(options: CCSwitchImport): string {
  const params = new URLSearchParams({
    resource: 'provider',
    app: options.app,
    name: options.name,
    endpoint:
      options.app === 'codex'
        ? `${options.serverAddress}/v1`
        : options.serverAddress,
    apiKey: options.apiKey,
  })
  for (const field of ['model', 'haikuModel', 'sonnetModel', 'opusModel']) {
    const value = options.models[field]
    if (value) params.set(field, value)
  }
  params.set('homepage', options.serverAddress)
  if (options.enabled) params.set('enabled', 'true')
  return `ccswitch://v1/import?${params.toString()}`
}

export function buildMagpieURL(options: ProviderImport): string {
  const params = new URLSearchParams({
    name: options.name,
    chat: `${options.serverAddress}/v1`,
    responses: `${options.serverAddress}/v1`,
    anthropic: options.serverAddress,
    gemini: `${options.serverAddress}/v1beta`,
    key: options.apiKey,
  })
  return `magpie://import?${params.toString()}`
}
