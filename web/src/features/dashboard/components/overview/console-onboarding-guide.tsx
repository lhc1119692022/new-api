import type { QueryStatus } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { ArrowUpRight, Check, Copy, Plus, Terminal, Wallet } from 'lucide-react'
import { type ReactNode, useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { ConnectionInstructions } from '@/components/connection-instructions'
import { CopyButton } from '@/components/copy-button'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { resolveApiKeyValue } from '@/features/keys/api'
import {
  CC_SWITCH_CLIENTS,
  type DesktopClient,
} from '@/features/keys/lib/provider-import'
import {
  PROTOCOL_OPTIONS,
  type ProtocolId,
  resolveBaseUrl,
  resolveProtocol,
} from '@/features/magirouter-home/lib/snippets'
import { useCopyToClipboard } from '@/hooks/use-copy-to-clipboard'
import { formatQuota } from '@/lib/format'
import { handleServerError } from '@/lib/handle-server-error'
import { getLobeIcon } from '@/lib/lobe-icon'
import { cn } from '@/lib/utils'
import { useAuthStore } from '@/stores/auth-store'

import { DesktopAppImport } from './desktop-app-import'

const APP_GUIDE_TILES = [
  { name: 'CC Switch', src: '/cc-switch-icon.png' },
  { name: 'Magpie', src: '/magpie-icon.svg' },
  { name: 'Claude Code', icon: 'ClaudeCode.Color' },
  { name: 'Codex', icon: 'Codex.Color' },
  { name: 'WorkBuddy', icon: 'CodeBuddy.Color' },
  { name: '豆包工作', icon: 'Doubao.Color' },
  { name: 'ZCode', icon: 'ZAI' },
  { name: 'Qoder', icon: 'Qoder.Color' },
  { name: 'DeepSeek Harness', icon: 'DeepSeek.Color' },
] as const

type AppName = (typeof APP_GUIDE_TILES)[number]['name']

export interface ConsoleOnboardingGuideProps {
  balance?: number
  currentStep: number
  completedSteps: {
    balance: boolean
    apiKey: boolean
    firstRequest: boolean
  }
  keysStatus: QueryStatus
  onRetryKeys: () => void
  onCreateKey: () => void
  keyId?: number
  keyName: string
  displayKey: string
  apiBaseUrl: string
  supportedModels: ReadonlyMap<string, string>
  modelStatus?: string
  developerCurlPreview: ReactNode
}

function CopyActiveKey(props: { keyId: number }) {
  const { t } = useTranslation()
  const userId = useAuthStore((state) => state.auth.user?.id)
  const [copying, setCopying] = useState(false)
  const { copyToClipboard, copiedText } = useCopyToClipboard()
  const inFlight = useRef(false)

  useEffect(() => {
    return () => {
      inFlight.current = false
    }
  }, [])

  const handleCopy = async () => {
    if (copying || inFlight.current || !userId) return
    inFlight.current = true
    setCopying(true)
    try {
      const key = await resolveApiKeyValue(props.keyId)
      if (
        !inFlight.current ||
        useAuthStore.getState().auth.user?.id !== userId
      ) {
        return
      }
      await copyToClipboard(key)
    } catch (error) {
      if (
        inFlight.current &&
        useAuthStore.getState().auth.user?.id === userId
      ) {
        handleServerError(error, t('Failed to copy to clipboard'))
      }
    } finally {
      if (inFlight.current) {
        inFlight.current = false
        setCopying(false)
      }
    }
  }

  return (
    <Button
      type='button'
      variant='outline'
      size='sm'
      className='el-btn el-btn-sm el-btn-white'
      aria-label={copiedText ? t('Copied') : t('Copy API key')}
      disabled={copying}
      onClick={handleCopy}
    >
      {copiedText ? <Check aria-hidden='true' /> : <Copy aria-hidden='true' />}
      <span>{t('Copy')}</span>
    </Button>
  )
}

function AppInstructions(props: {
  app: AppName
  client: DesktopClient
  protocol?: string
}) {
  const { t } = useTranslation()
  switch (props.app) {
    case 'CC Switch':
      return t(
        'Open CC Switch, select {{client}} and add a provider. Paste the address into {{field}} and the key into API Key.',
        {
          client: props.client.label,
          field: props.client.id === 'codex' ? 'base_url' : 'Base URL',
        }
      )
    case 'Magpie':
      return t(
        'In Magpie, go to Settings → Model Providers → Add Provider. Choose {{protocol}}, paste the address into Base URL and the key into API Key.',
        { protocol: props.protocol }
      )
    case 'Claude Code':
      return t(
        'In CC Switch, add a Claude Code provider. For manual setup, set ANTHROPIC_BASE_URL to the address and ANTHROPIC_AUTH_TOKEN to the key.'
      )
    case 'Codex':
      return t(
        'In CC Switch, add a Codex provider. Paste the address into base_url and the key into API Key. The address already includes /v1.'
      )
    case 'WorkBuddy':
      return t(
        'WorkBuddy China: choose Custom under Settings → Models. Use this /v1 address for Chat Completions with custom protocol off. Enter the model ID and API Key locally.'
      )
    case 'Qoder':
      return t(
        'Qoder CN: under Settings → Models → Add Model → Custom, choose {{protocol}} and use the address above. Select OpenAI Compatible for OpenAI APIs or Anthropic Compatible for Messages.',
        { protocol: props.protocol }
      )
    case 'DeepSeek Harness':
      return t(
        'DeepSeek Harness desktop: open Settings → Models → Add model provider → Custom model API. Use a unique lowercase Provider ID (e.g. magirouter), the address above and at least one authorized model ID. Use one protocol per provider.'
      )
    default:
      return t(
        'Open {{app}} settings and find Custom Model or API Provider. Paste the address into Base URL and the key into API Key.',
        { app: props.app }
      )
  }
}

export function ConsoleOnboardingGuide(props: ConsoleOnboardingGuideProps) {
  const { t } = useTranslation()
  const addressLabel = useId()
  const keyLabel = useId()
  const [selectedApp, setSelectedApp] = useState<AppName | 'curl'>(
    APP_GUIDE_TILES[0].name
  )
  const [preferredClient, setPreferredClient] =
    useState<DesktopClient['id']>('claude')
  const [preferredProtocol, setPreferredProtocol] = useState<ProtocolId>()
  const clients = CC_SWITCH_CLIENTS.filter((entry) =>
    props.supportedModels.has(entry.endpoint)
  )
  const client =
    clients.find((entry) => entry.id === preferredClient) ??
    clients[0] ??
    CC_SWITCH_CLIENTS[0]
  const desktopImport = selectedApp === 'CC Switch' || selectedApp === 'Magpie'
  const chinaClient = selectedApp === 'WorkBuddy' || selectedApp === 'Qoder'
  const harness = selectedApp === 'DeepSeek Harness'
  const activeKeyId = props.keysStatus === 'success' ? props.keyId : undefined
  const protocols = PROTOCOL_OPTIONS.filter((option) => {
    if (activeKeyId && !props.supportedModels.has(option.id)) return false
    if (selectedApp === 'WorkBuddy') return option.value === 'chat'
    if (selectedApp === 'Qoder') return option.value !== 'gemini'
    return true
  })
  const protocol = resolveProtocol(
    protocols,
    harness ? preferredProtocol : undefined
  )
  const needsProtocol = harness || chinaClient || selectedApp === 'Magpie'
  let address = props.apiBaseUrl
  if (needsProtocol) {
    address = protocol ? resolveBaseUrl(props.apiBaseUrl, protocol.value) : ''
  } else if (
    selectedApp === 'Codex' ||
    (selectedApp === 'CC Switch' && client.id === 'codex')
  ) {
    address = resolveBaseUrl(props.apiBaseUrl, 'responses')
  }
  let verification: string
  if (harness) {
    verification = t(
      'Enter the key only in the desktop app. Selecting a model changes the default for new sessions. Confirm before testing; requests may cost money.'
    )
  } else if (chinaClient) {
    verification = t(
      'Enter your key only in the app. Validation and tests may cost money. Confirm before continuing, then select the saved model in chat.'
    )
  } else if (selectedApp === 'CC Switch') {
    verification = t(
      'Save and enable the provider in CC Switch, then send “Hello” in {{client}}. A reply means the connection works.',
      { client: client.label }
    )
  } else {
    verification = t(
      'Save your settings, choose a model in {{app}} and send “Hello”. A reply means the connection works.',
      { app: selectedApp }
    )
  }
  let keyInstruction = t(
    'An API key is your app’s password. Name it, choose smart routing or a billing group if prompted, then click Save changes.'
  )
  if (activeKeyId) {
    keyInstruction = t(
      'Your key is ready. Import it into your app or copy it in step 3. Keep it private.'
    )
  } else if (props.keysStatus === 'pending') {
    keyInstruction = t('Loading')
  } else if (props.keysStatus === 'error') {
    keyInstruction = t('Failed to load API keys')
  }

  return (
    <>
      <ol className='flat-grid grid grid-cols-1 @min-[630px]/overview-main:grid-cols-3'>
        <li
          className='mr-card-paper setup-step-card'
          aria-current={props.currentStep === 1 ? 'step' : undefined}
          data-complete={props.completedSteps.balance}
        >
          <h3 className='onboarding-card-title'>
            <span className='onboarding-step-num' aria-hidden='true'>
              1
            </span>
            {t('Check your balance')}
          </h3>
          <p className='setup-step-desc'>
            {props.balance !== undefined && props.balance > 0
              ? t(
                  'You have a balance, so you can skip this step. Paid models charge by usage.'
                )
              : t(
                  'Paid models use your balance. Top up your wallet before using them.'
                )}
          </p>
          <span className='setup-balance tabular-nums'>
            {props.balance === undefined ? '—' : formatQuota(props.balance)}
          </span>
          <div className='setup-step-actions'>
            <Link
              to='/wallet'
              className={cn(
                'el-btn el-btn-md',
                props.currentStep === 1 ? 'el-btn-primary' : 'el-btn-white'
              )}
            >
              <Wallet className='size-4' aria-hidden='true' />
              {t('Online top-up')}
            </Link>
            <Link to='/pricing' className='setup-guide-link'>
              {t('Browse models & pricing')}
              <ArrowUpRight aria-hidden='true' />
            </Link>
          </div>
        </li>
        <li
          className='mr-card-paper setup-step-card'
          aria-current={props.currentStep === 2 ? 'step' : undefined}
          data-complete={props.completedSteps.apiKey}
        >
          <h3 className='onboarding-card-title'>
            <span className='onboarding-step-num' aria-hidden='true'>
              2
            </span>
            {t('Prepare your API key')}
          </h3>
          <p className='setup-step-desc' role='status'>
            {keyInstruction}
          </p>
          {activeKeyId && (
            <div className='flex items-center gap-2'>
              <span className='shrink-0'>{t('Current key')}</span>
              <span className='truncate font-medium' title={props.keyName}>
                {props.keyName}
              </span>
            </div>
          )}
          <div className='setup-step-actions'>
            {activeKeyId && (
              <Link to='/keys' className='el-btn el-btn-md el-btn-white'>
                {t('Manage Keys')}
              </Link>
            )}
            {props.keysStatus === 'success' && !activeKeyId && (
              <Button
                type='button'
                aria-haspopup='dialog'
                onClick={props.onCreateKey}
                className={cn(
                  'el-btn el-btn-md',
                  props.currentStep === 2 ? 'el-btn-primary' : 'el-btn-white'
                )}
              >
                <Plus className='size-4' aria-hidden='true' />
                <span>{t('Create API Key')}</span>
              </Button>
            )}
            {props.keysStatus === 'error' && (
              <Button variant='outline' size='sm' onClick={props.onRetryKeys}>
                {t('Retry')}
              </Button>
            )}
          </div>
        </li>
        <li
          className='mr-card-paper setup-step-card'
          aria-current={props.currentStep === 3 ? 'step' : undefined}
          data-complete={props.completedSteps.firstRequest}
        >
          <h3 className='onboarding-card-title'>
            <span className='onboarding-step-num' aria-hidden='true'>
              3
            </span>
            {t('Connect your AI apps')}
          </h3>
          <p className='setup-step-desc'>
            {t(
              'Send the instructions to your AI assistant. Enter your API key only on your device, never in chat.'
            )}
          </p>
          <ConnectionInstructions />
          <p className='setup-step-desc'>
            {t('Choose an app below to import or copy these two fields.')}
          </p>
          {harness && protocol && (
            <div
              className='setup-snippet-tabs'
              role='group'
              aria-label={t('API protocol')}
            >
              {protocols.map((option) => (
                <Button
                  key={option.value}
                  type='button'
                  size='xs'
                  variant='ghost'
                  className={cn(
                    'setup-snippet-tab',
                    option === protocol && 'is-active'
                  )}
                  aria-pressed={option === protocol}
                  onClick={() => setPreferredProtocol(option.value)}
                >
                  {option.value === 'gemini' ? 'Gemini API' : option.label}
                </Button>
              ))}
            </div>
          )}
          {address && (
            <div
              className='setup-credential grid items-center'
              role='group'
              aria-labelledby={addressLabel}
            >
              <div className='min-w-0'>
                <span id={addressLabel}>{t('API address (Base URL)')}</span>
                <Textarea
                  readOnly
                  rows={1}
                  className='resize-none wrap-anywhere'
                  aria-label={t('API Base URL')}
                  title={address}
                  value={address}
                  onFocus={(event) => event.currentTarget.select()}
                />
              </div>
              <CopyButton
                value={address}
                aria-label={t('Copy URL')}
                variant='outline'
                size='sm'
                className='el-btn el-btn-sm el-btn-white'
              >
                <span>{t('Copy')}</span>
              </CopyButton>
            </div>
          )}
          <div
            className='setup-credential grid items-center'
            role='group'
            aria-labelledby={keyLabel}
          >
            <div className='min-w-0'>
              <span id={keyLabel}>{t('Secret key (API Key)')}</span>
              {activeKeyId && (
                <Input
                  readOnly
                  aria-label={t('Active API key')}
                  value={props.displayKey}
                />
              )}
              {!activeKeyId && props.keysStatus === 'success' && (
                <p className='setup-step-desc'>
                  {props.completedSteps.apiKey
                    ? t('No API key yet')
                    : t('Complete step 2 to copy your key here.')}
                </p>
              )}
            </div>
            {activeKeyId && (
              <CopyActiveKey key={activeKeyId} keyId={activeKeyId} />
            )}
          </div>
        </li>
      </ol>
      <div className='mt-4 flex flex-wrap items-center justify-between gap-2'>
        <h3 className='setup-guide-title'>
          {t('Choose the app you want to connect')}
        </h3>
        <div className='flex items-center gap-4'>
          <Link to='/docs' className='setup-guide-link'>
            {t('Docs')}
            <ArrowUpRight aria-hidden='true' />
          </Link>
          <Link to='/playground' className='setup-guide-link'>
            {t('Try online')}
            <ArrowUpRight aria-hidden='true' />
          </Link>
        </div>
      </div>
      <div
        className='setup-apps'
        role='group'
        aria-label={t('Choose an AI app to see setup steps')}
      >
        {APP_GUIDE_TILES.map((app) => (
          <Button
            key={app.name}
            size='sm'
            variant='ghost'
            className={
              app.name === 'DeepSeek Harness'
                ? 'h-auto whitespace-normal'
                : undefined
            }
            aria-pressed={selectedApp === app.name}
            onClick={() => setSelectedApp(app.name)}
          >
            <span aria-hidden='true'>
              {'icon' in app ? (
                getLobeIcon(app.icon, 16)
              ) : (
                <img src={app.src} alt='' width={16} height={16} />
              )}
            </span>
            {app.name}
          </Button>
        ))}
        <Button
          size='sm'
          variant='ghost'
          aria-label={t('Developer cURL example')}
          aria-pressed={selectedApp === 'curl'}
          onClick={() => setSelectedApp('curl')}
        >
          <Terminal aria-hidden='true' />
          <span>cURL</span>
        </Button>
      </div>
      {selectedApp === 'curl' ? (
        props.developerCurlPreview
      ) : (
        <div className='setup-app-instructions'>
          {desktopImport && (
            <DesktopAppImport
              key={`${selectedApp}:${activeKeyId}:${props.apiBaseUrl}`}
              app={selectedApp}
              client={client.id}
              onClientChange={setPreferredClient}
              apiBaseUrl={props.apiBaseUrl}
              keyId={activeKeyId}
              keyName={props.keyName}
              displayKey={props.displayKey}
              supportedModels={props.supportedModels}
              modelStatus={props.modelStatus}
            />
          )}
          <div className='setup-step-desc' aria-live='polite'>
            {(!needsProtocol || protocol) && (
              <>
                <p>
                  <AppInstructions
                    app={selectedApp}
                    client={client}
                    protocol={protocol?.label}
                  />
                </p>
                <p>{verification}</p>
              </>
            )}
            {!desktopImport &&
              (props.modelStatus || (needsProtocol && !protocol)) && (
                <p role='status'>
                  {props.modelStatus ||
                    t('No compatible model for {{app}}', { app: selectedApp })}
                </p>
              )}
          </div>
        </div>
      )}
    </>
  )
}
