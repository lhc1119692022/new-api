/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.

For commercial licensing, please contact support@quantumnous.com
*/
import { useQuery } from '@tanstack/react-query'
import { ChevronDown, PanelRightClose, PanelRightOpen } from 'lucide-react'
import {
  lazy,
  Suspense,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { SectionPageLayout } from '@/components/layout'
import { Button } from '@/components/ui/button'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible'
import { isPublishableApiUrl } from '@/features/dashboard/lib/api-info'
import { fetchTokenKey, getApiKey, getApiKeys } from '@/features/keys/api'
import { API_KEY_STATUS } from '@/features/keys/constants'
import type { ApiKey } from '@/features/keys/types'
import {
  modelProtocols,
  PROTOCOL_OPTIONS,
  type ProtocolId,
  resolveApiRoot,
  resolveProtocol,
} from '@/features/magirouter-home/lib/snippets'
import { getPlaygroundKeyScope } from '@/features/playground/api'
import { ENDPOINT_TYPES } from '@/features/pricing/constants'
import { usePricingData } from '@/features/pricing/hooks/use-pricing-data'
import { useCopyToClipboard } from '@/hooks/use-copy-to-clipboard'
import { useStatus } from '@/hooks/use-status'
import { getSelf, getUserModels } from '@/lib/api'
import { handleServerError } from '@/lib/handle-server-error'
import { scopeModelContract } from '@/lib/model-contract'
import { requireServerSuccess } from '@/lib/server-error-message'
import { cn } from '@/lib/utils'
import { type AuthUser, useAuthStore } from '@/stores/auth-store'

import '@/styles/dashboard-overview.css'

import {
  useApiInfo,
  useDashboardContentVisibility,
} from '../../hooks/use-status-data'
import { AnnouncementsPanel } from './announcements-panel'
import { ConsoleOnboardingGuide } from './console-onboarding-guide'
import { FAQPanel } from './faq-panel'
import { GroupStatusPanel } from './group-status-panel'
import { RouteLinesPanel } from './route-lines-panel'
import { SummaryCards } from './summary-cards'
import { ReportingPeriod, UsageTrendPanel } from './usage-trend-panel'
import { useOverviewReport } from './use-overview-report'

const ApiKeysMutateDrawer = lazy(async () => ({
  default: (await import('@/features/keys/components/api-keys-mutate-drawer'))
    .ApiKeysMutateDrawer,
}))

const SETUP_GUIDE_VISIBILITY_STORAGE_KEY =
  'dashboard_overview_setup_guide_expanded'

const REQUEST_PROTOCOLS = PROTOCOL_OPTIONS.filter(
  (option) => option.value !== 'gemini'
).sort(
  (a, b) => Number(a.value === 'anthropic') - Number(b.value === 'anthropic')
)

type RequestProtocol = (typeof REQUEST_PROTOCOLS)[number]

interface RequestExample {
  protocol: RequestProtocol
  endpoint: string
  apiBaseUrl: string
  model: string
  modelStatus: string
  keyName: string
  keyId?: number
  displayKey: string
  ready: boolean
}

function hasSuccessfulRequest(user: AuthUser | null): boolean {
  // Older account snapshots only include the historical request count.
  return user?.has_successful_request ?? Number(user?.request_count ?? 0) > 0
}

function getSavedSetupGuideExpanded(): boolean {
  return (
    typeof window === 'undefined' ||
    window.localStorage.getItem(SETUP_GUIDE_VISIBILITY_STORAGE_KEY) !==
      'collapsed'
  )
}

function saveSetupGuideExpanded(expanded: boolean): void {
  if (typeof window === 'undefined') return
  window.localStorage.setItem(
    SETUP_GUIDE_VISIBILITY_STORAGE_KEY,
    expanded ? 'expanded' : 'collapsed'
  )
}

function getPreferredKey(keys: ApiKey[]): ApiKey | null {
  const now = Math.floor(Date.now() / 1000)
  return (
    keys.find(
      (item) =>
        item.status === API_KEY_STATUS.ENABLED &&
        (item.expired_time == null ||
          item.expired_time === -1 ||
          item.expired_time >= now) &&
        (item.unlimited_quota !== false || item.remain_quota > 0)
    ) ?? null
  )
}

function formatDisplayKey(key?: string): string {
  if (!key || key.length <= 14) return 'sk-…'
  return `${key.slice(0, 7)}…${key.slice(-4)}`
}

function buildCurlCommand(args: {
  protocol: RequestProtocol
  endpoint: string
  apiKey: string
  model: string
}): string {
  const anthropic = args.protocol.id === ENDPOINT_TYPES.ANTHROPIC
  const input = 'Say hello in one sentence.'
  const body =
    args.protocol.id === ENDPOINT_TYPES.OPENAI_RESPONSE
      ? { model: args.model, input }
      : {
          model: args.model,
          ...(anthropic && { max_tokens: 128 }),
          messages: [{ role: 'user', content: input }],
        }
  const quote = (value: string) => `'${value.replaceAll("'", "'\\''")}'`
  return [
    `curl ${quote(args.endpoint)} \\`,
    '  -H "Content-Type: application/json" \\',
    `  -H ${quote(anthropic ? `x-api-key: ${args.apiKey}` : `Authorization: Bearer ${args.apiKey}`)} \\`,
    ...(anthropic ? ['  -H "anthropic-version: 2023-06-01" \\'] : []),
    `  -d ${quote(JSON.stringify(body))}`,
  ].join('\n')
}

function RequestCopyAction(props: {
  example: RequestExample
  expanded?: boolean
  onCreateKey?: () => void
}) {
  const { t } = useTranslation()
  const userId = useAuthStore((state) => state.auth.user?.id)
  const [isCopying, setIsCopying] = useState(false)
  const { copyToClipboard } = useCopyToClipboard({ notify: false })
  const inFlight = useRef(false)

  useEffect(() => {
    return () => {
      inFlight.current = false
    }
  }, [])

  const handleCopyRequest = async () => {
    if (
      !props.example.ready ||
      !props.example.keyId ||
      isCopying ||
      inFlight.current ||
      !userId
    ) {
      return
    }

    inFlight.current = true
    setIsCopying(true)
    try {
      const result = await fetchTokenKey(props.example.keyId)
      if (
        !inFlight.current ||
        useAuthStore.getState().auth.user?.id !== userId
      ) {
        return
      }
      const key = result.success && result.data?.key ? result.data.key : ''
      if (!key) {
        handleServerError(result, t('Failed to copy to clipboard'))
        return
      }

      const realCurl = buildCurlCommand({
        protocol: props.example.protocol,
        endpoint: props.example.endpoint,
        apiKey: `sk-${key}`,
        model: props.example.model,
      })
      const copied = await copyToClipboard(realCurl)
      if (
        !inFlight.current ||
        useAuthStore.getState().auth.user?.id !== userId
      ) {
        return
      }
      if (copied) {
        toast.success(t('Copied to clipboard'))
      } else {
        toast.error(t('Failed to copy to clipboard'))
      }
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
        setIsCopying(false)
      }
    }
  }

  if (!props.example.ready) {
    if (props.example.keyId) {
      return (
        <span className='text-muted-foreground text-xs' role='status'>
          {props.example.modelStatus}
        </span>
      )
    }
    return (
      <Button
        type='button'
        aria-haspopup='dialog'
        className='el-btn el-btn-xs el-btn-white'
        onClick={props.onCreateKey}
      >
        {t('Create API Key')}
      </Button>
    )
  }
  const label = props.expanded ? t('Copy cURL') : t('Copy first request')
  return (
    <Button
      type='button'
      className='el-btn el-btn-xs el-btn-white'
      disabled={isCopying}
      onClick={handleCopyRequest}
    >
      {isCopying ? t('Loading') : label}
    </Button>
  )
}

function RequestPreview(props: {
  example: RequestExample
  supported: Set<string>
  onProtocolChange: (protocol: RequestProtocol) => void
}) {
  const { t } = useTranslation()
  const previewCurl = buildCurlCommand({
    protocol: props.example.protocol,
    endpoint: props.example.endpoint,
    apiKey: props.example.displayKey,
    model: props.example.model,
  })

  return (
    <div className='setup-snippet-box'>
      <div className='setup-snippet-head'>
        <div
          className='setup-snippet-tabs'
          role='group'
          aria-label={t('First API request')}
        >
          {REQUEST_PROTOCOLS.map((option) => (
            <Button
              key={option.id}
              type='button'
              variant='ghost'
              size='xs'
              className={cn(
                'setup-snippet-tab',
                props.example.model &&
                  option.id === props.example.protocol.id &&
                  'is-active'
              )}
              aria-pressed={
                Boolean(props.example.model) &&
                option.id === props.example.protocol.id
              }
              disabled={!props.supported.has(option.id)}
              onClick={() => props.onProtocolChange(option)}
            >
              {option.shortLabel}
            </Button>
          ))}
        </div>
        {props.example.ready && (
          <RequestCopyAction example={props.example} expanded />
        )}
      </div>

      {props.example.model ? (
        <pre className='setup-snippet-pre'>
          <code>{previewCurl}</code>
        </pre>
      ) : (
        <p className='setup-snippet-pre'>{props.example.modelStatus}</p>
      )}

      <div className='setup-snippet-foot'>
        <span className='truncate'>
          {props.example.keyId
            ? props.example.keyName
            : t('Create an API key to unlock the real request')}
        </span>
        {props.example.model && (
          <span className='tabular-nums'>
            {props.example.protocol.endpoint}
          </span>
        )}
      </div>
    </div>
  )
}

export function OverviewDashboard() {
  const user = useAuthStore((state) => state.auth.user)
  return <UserOverview key={user?.id} user={user} />
}

function UserOverview({ user }: { user: AuthUser | null }) {
  const { t } = useTranslation()
  const setupGuideId = useId()
  const resourcesId = useId()
  const [resourcesExpanded, setResourcesExpanded] = useState(true)
  const setupGuideToggleRef = useRef<HTMLButtonElement>(null)
  const [createKeyOpen, setCreateKeyOpen] = useState<boolean | null>(null)
  const [createdKeyId, setCreatedKeyId] = useState<number>()
  const { items: apiInfoItems, enabled: showRoutes } = useApiInfo()
  const { status } = useStatus()
  const {
    quickstart: showQuickstart,
    report: showReport,
    distributions: showDistributions,
    announcements: showAnnouncementsPanel,
    faq: showFAQPanel,
    uptimeKuma: showUptimePanel,
  } = useDashboardContentVisibility()
  const report = useOverviewReport()
  const showResources =
    showRoutes || showUptimePanel || showAnnouncementsPanel || showFAQPanel
  const [pendingGuideExpanded, setPendingGuideExpanded] = useState(
    getSavedSetupGuideExpanded
  )
  const [completedGuideExpanded, setCompletedGuideExpanded] = useState(false)

  const alreadySucceeded = hasSuccessfulRequest(user)
  const firstRequestQuery = useQuery({
    queryKey: ['dashboard', 'overview', 'first-request', user?.id],
    enabled: (query) =>
      showQuickstart &&
      Boolean(user?.id) &&
      !alreadySucceeded &&
      query.state.data !== true,
    queryFn: async () => {
      const profile: AuthUser | undefined = requireServerSuccess(
        await getSelf()
      ).data
      return Boolean(
        profile && profile.id === user?.id && hasSuccessfulRequest(profile)
      )
    },
    refetchOnMount: 'always',
    refetchOnWindowFocus: 'always',
    refetchInterval: 60_000,
    meta: { errorToast: false },
  })

  const apiKeysQuery = useQuery({
    queryKey: ['dashboard', 'overview', 'api-keys', user?.id, createdKeyId],
    enabled: Boolean(user?.id),
    refetchOnMount: 'always',
    queryFn: async ({ signal }) => {
      const { data } = requireServerSuccess(
        await getApiKeys({ p: 1, size: 10 }, signal)
      )
      if (!data || !Array.isArray(data.items)) {
        throw new Error('Failed to load API keys')
      }
      let candidates = data.items
      if (createdKeyId) {
        signal.throwIfAborted()
        const created =
          data.items.find((item) => item.id === createdKeyId) ??
          requireServerSuccess(await getApiKey(createdKeyId)).data
        if (created?.id !== createdKeyId) {
          throw new Error('Failed to load API keys')
        }
        candidates = [created]
      }
      return { total: data.total, preferredKey: getPreferredKey(candidates) }
    },
    staleTime: 60 * 1000,
  })

  const preferredKey = apiKeysQuery.data?.preferredKey
  const modelsQuery = useQuery({
    enabled: showQuickstart && apiKeysQuery.isSuccess && Boolean(user?.id),
    queryKey: [
      'dashboard',
      'overview',
      'user-models',
      user?.id,
      preferredKey?.id,
      preferredKey?.group,
    ],
    queryFn: async ({ signal }) => {
      if (preferredKey) {
        const scope = await getPlaygroundKeyScope(
          preferredKey.id,
          preferredKey.group || undefined,
          signal
        )
        return { models: scope.models, group: scope.group }
      }
      const result = requireServerSuccess(await getUserModels())
      return {
        models: (result.data ?? []).map((value) => ({
          value,
          modelContract: undefined,
        })),
        group: undefined,
      }
    },
    staleTime: preferredKey ? 0 : 5 * 60 * 1000,
  })

  const catalog = usePricingData(
    showQuickstart && Boolean(modelsQuery.data?.models.length)
  )
  const [requestedProtocol, setRequestedProtocol] = useState<ProtocolId>()
  const supportedModels = useMemo(() => {
    const permitted = new Map(
      modelsQuery.data?.models.map((model) => [
        model.value,
        model.modelContract,
      ])
    )
    const matches = new Map<string, string>()
    for (const model of catalog.models) {
      if (!permitted.has(model.model_name)) continue
      const contract =
        permitted.get(model.model_name) ??
        scopeModelContract(model.model_contract, modelsQuery.data?.group)
      const protocols = modelProtocols(contract, model.supported_endpoint_types)
      for (const option of protocols) {
        if (!matches.has(option.id)) matches.set(option.id, model.model_name)
      }
    }
    return matches
  }, [catalog.models, modelsQuery.data])
  const protocol =
    resolveProtocol(
      REQUEST_PROTOCOLS.filter((option) => supportedModels.has(option.id)),
      requestedProtocol
    ) ?? REQUEST_PROTOCOLS[0]
  const selectedModel = supportedModels.get(protocol.id) ?? ''
  let modelStatus = t('No available models')
  if (modelsQuery.isPending || catalog.isLoading) modelStatus = t('Loading')
  if (modelsQuery.isError || catalog.error) {
    modelStatus = t('Failed to load models')
  }

  const hasFirstRequest = alreadySucceeded || firstRequestQuery.data === true
  const completedSteps = {
    balance:
      hasFirstRequest ||
      Number(user?.quota) > 0 ||
      Number(user?.used_quota) > 0,
    apiKey: hasFirstRequest || Boolean(preferredKey),
    firstRequest: hasFirstRequest,
  }
  const setupSteps = [
    { label: t('Balance'), complete: completedSteps.balance },
    { label: t('API Key'), complete: completedSteps.apiKey },
    { label: t('First API request'), complete: completedSteps.firstRequest },
  ]
  const completedStepCount = setupSteps.filter((step) => step.complete).length
  const totalStepCount = setupSteps.length

  const requestExample = useMemo<RequestExample>(() => {
    const serverAddress = status?.server_address
    const published = apiInfoItems[0]?.url
    const fallback =
      typeof serverAddress === 'string' && isPublishableApiUrl(serverAddress)
        ? serverAddress
        : window.location.origin
    const root = resolveApiRoot(published || fallback)
    const apiBaseUrl = root
    const endpoint = `${root}${protocol.path}`
    const model = selectedModel
    const keyName = preferredKey?.name ?? t('No API key yet')
    const ready = Boolean(preferredKey?.id && model)

    return {
      protocol,
      endpoint,
      apiBaseUrl,
      model,
      modelStatus,
      keyName,
      keyId: preferredKey?.id,
      displayKey: preferredKey
        ? formatDisplayKey(`sk-${preferredKey.key}`)
        : 'sk-...',
      ready,
    }
  }, [
    apiInfoItems,
    status?.server_address,
    modelStatus,
    preferredKey,
    protocol,
    selectedModel,
    t,
  ])

  const setupComplete = completedStepCount === totalStepCount
  const setupStatusReady =
    setupComplete || (apiKeysQuery.isSuccess && Boolean(user))
  const setupGuideExpanded = setupComplete
    ? completedGuideExpanded
    : pendingGuideExpanded

  const handleSetupGuideToggle = () => {
    const nextExpanded = !setupGuideExpanded
    if (setupComplete) {
      setCompletedGuideExpanded(nextExpanded)
    } else {
      setPendingGuideExpanded(nextExpanded)
      saveSetupGuideExpanded(nextExpanded)
    }
    if (!nextExpanded) {
      setupGuideToggleRef.current?.focus({ preventScroll: true })
    }
  }

  const handleCreateKey = () => {
    if (showQuickstart && !setupGuideExpanded) handleSetupGuideToggle()
    setCreateKeyOpen(true)
  }

  const handleKeyCreated = (createdId?: number) => {
    if (!user?.id || useAuthStore.getState().auth.user?.id !== user.id) return
    if (createdId && Number.isSafeInteger(createdId) && createdId > 0) {
      setCreatedKeyId(createdId)
    } else {
      void apiKeysQuery.refetch()
    }
  }

  return (
    <SectionPageLayout documentWorkspace>
      <div className='dashboard-overview'>
        <Collapsible
          open={resourcesExpanded}
          onOpenChange={setResourcesExpanded}
          className={cn('overview-workspace', showResources && 'has-resources')}
        >
          <div className='console-page-inner console-document-content'>
            <div className='overview-main'>
              <div className='console-head-bar overview-main-heading'>
                <h1 className='console-h1'>{t('Console')}</h1>
                {showResources && (
                  <CollapsibleTrigger
                    aria-controls={resourcesId}
                    render={
                      <Button
                        variant='ghost'
                        size='sm'
                        className='overview-resources-toggle'
                      />
                    }
                  >
                    {resourcesExpanded ? (
                      <PanelRightClose aria-hidden='true' />
                    ) : (
                      <PanelRightOpen aria-hidden='true' />
                    )}
                    {resourcesExpanded
                      ? t('Hide information panel')
                      : t('Show information panel')}
                  </CollapsibleTrigger>
                )}
              </div>
              {showQuickstart && (
                <section
                  className={cn(
                    'setup-guide-card',
                    !setupGuideExpanded && 'is-collapsed'
                  )}
                  aria-label={t('Quickstart')}
                >
                  <div className='setup-guide-top'>
                    <div className='setup-guide-title-row'>
                      <h2 className='setup-guide-title'>{t('Quickstart')}</h2>
                      {setupStatusReady && (
                        <span
                          className={cn(
                            'setup-progress-pill tabular-nums',
                            setupComplete && 'is-done'
                          )}
                          title={setupSteps
                            .map((step) => step.label)
                            .join(' → ')}
                        >
                          <span className='setup-step-track' aria-hidden='true'>
                            {setupSteps.map(({ label, complete }) => (
                              <span key={label} data-complete={complete} />
                            ))}
                          </span>
                          {t('Setup progress: {{completed}}/{{total}}', {
                            completed: completedStepCount,
                            total: totalStepCount,
                          })}
                        </span>
                      )}
                    </div>
                    <div className='setup-guide-actions'>
                      {!setupGuideExpanded && apiKeysQuery.isSuccess && (
                        <RequestCopyAction
                          example={requestExample}
                          onCreateKey={handleCreateKey}
                        />
                      )}
                      <Button
                        ref={setupGuideToggleRef}
                        type='button'
                        variant='ghost'
                        size='sm'
                        className='setup-guide-toggle'
                        aria-expanded={setupGuideExpanded}
                        aria-controls={setupGuideId}
                        aria-label={
                          setupGuideExpanded
                            ? t('Hide setup guide')
                            : t('Show setup guide')
                        }
                        onClick={handleSetupGuideToggle}
                      >
                        {setupGuideExpanded ? t('Collapse') : t('Expand')}
                        <ChevronDown aria-hidden='true' />
                      </Button>
                    </div>
                  </div>
                  <div id={setupGuideId} hidden={!setupGuideExpanded}>
                    {setupGuideExpanded && (
                      <ConsoleOnboardingGuide
                        balance={user?.quota}
                        currentStep={
                          setupSteps.findIndex((step) => !step.complete) + 1
                        }
                        completedSteps={completedSteps}
                        keysStatus={apiKeysQuery.status}
                        onCreateKey={handleCreateKey}
                        onRetryKeys={() => void apiKeysQuery.refetch()}
                        keyId={requestExample.keyId}
                        keyName={requestExample.keyName}
                        displayKey={requestExample.displayKey}
                        apiBaseUrl={requestExample.apiBaseUrl}
                        supportedModels={supportedModels}
                        modelStatus={
                          !requestExample.model &&
                          !supportedModels.has(ENDPOINT_TYPES.GEMINI) &&
                          requestExample.keyId
                            ? requestExample.modelStatus
                            : undefined
                        }
                        developerCurlPreview={
                          <RequestPreview
                            example={requestExample}
                            supported={new Set(supportedModels.keys())}
                            onProtocolChange={(option) =>
                              setRequestedProtocol(option.value)
                            }
                          />
                        }
                      />
                    )}
                  </div>
                </section>
              )}
              <SummaryCards
                keyCount={apiKeysQuery.data?.total}
                onCreateKey={handleCreateKey}
                report={report}
                controls={showReport && <ReportingPeriod report={report} />}
              />
              {showReport && (
                <UsageTrendPanel
                  report={report}
                  showDistributions={showDistributions}
                />
              )}
            </div>
          </div>
          {showResources && (
            <CollapsibleContent
              id={resourcesId}
              keepMounted
              render={
                <aside
                  className='overview-resources'
                  aria-label={t('Information panel')}
                />
              }
            >
              {showRoutes && <RouteLinesPanel compact />}
              {showUptimePanel && <GroupStatusPanel compact />}
              {showAnnouncementsPanel && <AnnouncementsPanel />}
              {showFAQPanel && <FAQPanel />}
            </CollapsibleContent>
          )}
        </Collapsible>
        {createKeyOpen !== null && (
          <Suspense fallback={null}>
            <ApiKeysMutateDrawer
              open={createKeyOpen}
              singleCreate
              onCreated={handleKeyCreated}
              onOpenChange={setCreateKeyOpen}
            />
          </Suspense>
        )}
      </div>
    </SectionPageLayout>
  )
}
