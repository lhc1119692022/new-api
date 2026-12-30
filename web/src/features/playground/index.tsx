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
import { Link } from '@tanstack/react-router'
import { KeyRound, Plus, XIcon } from 'lucide-react'
import {
  lazy,
  Suspense,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import {
  supportsStudioTask,
  type CreationPreset,
} from '@/features/creation/presets'
import { usePricingData } from '@/features/pricing/hooks'
import { getModelPlaygroundModes } from '@/features/pricing/lib/filters'
import type { PricingModel } from '@/features/pricing/types'
import {
  scopeModelContract,
  supportsSpeechTask,
  withGroupContract,
} from '@/lib/model-contract'
import {
  getConfiguredModelCategories,
  getConfiguredTaskCapabilities,
  getModelCategories,
} from '@/lib/model-task-capabilities'
import { ROLE } from '@/lib/roles'
import {
  getServerErrorMessage,
  translateServerText,
} from '@/lib/server-error-message'
import { useAuthStore } from '@/stores/auth-store'

import { PlaygroundChat } from './components/chat/playground-chat'
import { PlaygroundChatTopbar } from './components/chat/playground-chat-topbar'
import { PlaygroundCodeDrawer } from './components/chat/playground-code-drawer'
import { PlaygroundInput } from './components/input/playground-input'
import { PlaygroundParameterContent } from './components/input/playground-parameter-panel'
import {
  MultimodalStudio,
  type MultimodalMode,
} from './components/multimodal-studio'
import {
  PlaygroundBilling,
  PlaygroundKeyGuide,
} from './components/playground-billing'
import { PlaygroundPriceQuote } from './components/playground-price-quote'
import { SavePresetAction } from './components/save-preset-action'
import { SavedImageTasks } from './components/saved-image-tasks'
import { StudioDiscovery } from './components/studio-discovery'
import {
  useChatHandler,
  usePlaygroundConversation,
  usePlaygroundOptions,
  usePlaygroundState,
} from './hooks'
import { usePlaygroundKeySelection } from './hooks/use-playground-key-selection'
import {
  resolveEffectiveGroups,
  resolveQuoteGroup,
} from './lib/default-billing-key'
import { previewChatAttachments } from './lib/input/input-tool-utils'
import { resolveChatControls } from './lib/parameters/playground-parameters'
import { contextWindowTag } from './lib/streaming/chat-context'
import {
  buildChatCompletionPayload,
  getChatParameterOverrides,
} from './lib/streaming/payload-builder'
import {
  buildProtocolRequestBody,
  getProtocolEndpointPath,
  getProtocolPreviewHeaders,
  resolveContractChat,
} from './lib/streaming/protocol'
import type { PlaygroundSearch } from './lib/workspace-search'
import type { MessageAttachment, ModelOption } from './types'

import './studio-document.css'

type StudioTab = 'chat' | MultimodalMode

const PlaygroundModelDetails = lazy(async () => ({
  default: (await import('./components/playground-model-details'))
    .PlaygroundModelDetails,
}))

const ApiKeysMutateDrawer = lazy(async () => ({
  default: (await import('@/features/keys/components/api-keys-mutate-drawer'))
    .ApiKeysMutateDrawer,
}))

export function Playground(props: {
  initialMode?: StudioTab
  initialModel?: string
  initialGroup?: string
  editPreset?: boolean
  preset?: CreationPreset
}) {
  const { t } = useTranslation()
  const canSavePresets = useAuthStore(
    (state) => state.auth.user?.role === ROLE.SUPER_ADMIN
  )
  const userGroup = useAuthStore((state) => state.auth.user?.group || '')
  const owner = useAuthStore((state) => state.auth.user?.id)
  const [selectedTab, setActiveTab] = useState<StudioTab | null>(
    props.initialMode ?? null
  )
  const [requestedModel, setRequestedModel] = useState(props.initialModel)
  const [mediaDrafts, setMediaDrafts] = useState<
    Partial<Record<MultimodalMode, string>>
  >({})
  const [mediaRunning, setMediaRunning] = useState(false)
  const [parametersOpen, setParametersOpen] = useState(false)
  const parametersId = useId()
  const parameterButton = useRef<HTMLButtonElement>(null)
  const keyTriggerRef = useRef<HTMLButtonElement>(null)
  const [keyPickerOpen, setKeyPickerOpen] = useState(false)
  const [createKeyOpen, setCreateKeyOpen] = useState(false)
  const [createKeyMounted, setCreateKeyMounted] = useState(false)
  const closeParameters = () => {
    setParametersOpen(false)
    parameterButton.current?.focus()
  }
  const focusKeyPicker = () => {
    keyTriggerRef.current?.scrollIntoView?.({
      block: 'nearest',
      behavior: 'smooth',
    })
    keyTriggerRef.current?.focus()
    setKeyPickerOpen(true)
  }
  const openCreateKeyDrawer = () => {
    setKeyPickerOpen(false)
    setCreateKeyMounted(true)
    setCreateKeyOpen(true)
  }
  const [detailsModel, setDetailsModel] = useState('')
  const [codeOpen, setCodeOpen] = useState(false)
  const [draftAttachments, setDraftAttachments] = useState<MessageAttachment[]>(
    []
  )
  const [draft, setDraft] = useState(
    props.preset?.mode === 'chat' ? props.preset.prompt : ''
  )

  const {
    config,
    messages,
    isLoadingMessages,
    updateMessages,
    updateConfig,
    updateParameterEnabled,
    resetParameterOverrides,
    clearMessages,
  } = usePlaygroundState(props.preset, props.initialGroup)

  const activeTab = selectedTab ?? (messages.length > 0 ? 'chat' : 'video')
  const catalog = usePricingData()
  const autoSelectEnabled = !(canSavePresets && props.editPreset === true)
  const {
    keys: billingKeys,
    id: billingKeyId,
    isAutoSelected,
    select: selectKey,
    selectCreated: selectCreatedKey,
  } = usePlaygroundKeySelection({
    autoSelect: {
      enabled: autoSelectEnabled,
      ready: catalog.modelsReady || Boolean(catalog.error),
      userGroup: userGroup || 'default',
      activeMode: activeTab,
      requestedModel,
      requestedGroup: props.initialGroup,
      catalogModels: catalog.models,
      autoGroups: catalog.autoGroups,
    },
  })
  const selectedKey = billingKeys.eligible.find(
    (key) => key.id === billingKeyId
  )
  const editingPreset =
    canSavePresets && props.editPreset === true && billingKeyId === null
  const authoringGroup =
    canSavePresets && billingKeyId === null && (editingPreset || requestedModel)
      ? (props.initialGroup ?? '')
      : undefined
  const {
    scope,
    authorModels,
    groups,
    isLoadingModels,
    modelsError,
    retryModels,
  } = usePlaygroundOptions({ selectedKey, authoringGroup })
  const activeGroup = scope?.group ?? authoringGroup
  const initialMediaGroup =
    isAutoSelected &&
    activeTab !== 'chat' &&
    requestedModel &&
    requestedModel === props.initialModel &&
    props.initialGroup !== 'auto' &&
    props.initialGroup !== 'all'
      ? props.initialGroup
      : undefined
  const catalogByName = useMemo(() => {
    // 分组目录只补充展示元数据；执行列表仍从当前密钥的 scope.models 逐项筛选。
    const listed = new Map<string, PricingModel>(
      catalog.models.map((model) => [model.model_name, model])
    )
    for (const model of catalog.modelsByGroup.get(activeGroup ?? '') ?? []) {
      listed.set(model.model_name, model)
    }
    return listed
  }, [catalog.models, catalog.modelsByGroup, activeGroup])
  const { executionModels, authoringModels } = useMemo(() => {
    const matchesMode = (option: ModelOption) => {
      const model = catalogByName.get(option.value)
      if (model?.model_contract || option.modelContract) {
        if (model?.model_contract?.variants.length === 0) return false
        const category = activeTab === 'chat' ? 'text' : activeTab
        return (
          !!model &&
          !!option.modelContract?.variants.some(
            (item) =>
              item.category === category &&
              (category !== 'audio' || supportsSpeechTask(item))
          )
        )
      }
      if (activeTab === 'chat') {
        return Boolean(model && getModelCategories(model).includes('text'))
      }
      if (
        model &&
        (model.supported_endpoint_types?.length ||
          model.input_modalities?.length ||
          model.output_modalities?.length ||
          getConfiguredModelCategories(model.tags) !== undefined ||
          getConfiguredTaskCapabilities(model.tags) !== undefined)
      ) {
        return getModelPlaygroundModes(model).includes(activeTab)
      }
      return option.value === requestedModel
    }
    // 价格页指定的是初始媒体请求的目标，不是额外的密钥授权。Auto 必须用密钥
    // 返回的变体标识锁定组，版本仍是该密钥的完整版本；手动换密钥或模型后解除。
    const executionModels = (scope?.models ?? []).flatMap((option) => {
      if (!matchesMode(option)) return []
      if (
        !initialMediaGroup ||
        option.value !== requestedModel ||
        scope?.group === initialMediaGroup
      ) {
        return [option]
      }
      if (scope?.group !== 'auto') return []
      const contract = scopeModelContract(
        option.modelContract,
        initialMediaGroup
      )
      if (!contract?.version) return []
      const variants = contract.variants.filter((variant) => variant.variant_id)
      if (!variants.some((variant) => variant.category === activeTab)) return []
      return [{ ...option, modelContract: { ...contract, variants } }]
    })
    return {
      executionModels,
      authoringModels: (authorModels ?? []).filter(matchesMode),
    }
  }, [
    scope,
    authorModels,
    catalogByName,
    activeTab,
    requestedModel,
    initialMediaGroup,
  ])
  const executionModel = requestedModel
    ? executionModels.find((option) => option.value === requestedModel)
    : executionModels[0]
  const authoringModel = requestedModel
    ? authoringModels.find((option) => option.value === requestedModel)
    : authoringModels[0]
  const selectedModel = executionModel ?? authoringModel
  const selectableModels = editingPreset ? authoringModels : executionModels
  const activeModel = selectedModel?.value ?? ''
  // 目录版本可能包含其他组，提交只携带当前密钥作用域对应的版本。
  const contractVersion = executionModel?.modelContract?.variants.length
    ? executionModel.modelContract.version
    : undefined
  const metadata = useMemo(() => {
    const model = catalogByName.get(activeModel)
    if (!model) return undefined
    const contract = selectedModel?.modelContract
    if (!contract?.variants.length) return withGroupContract(model, activeGroup)
    let variants = contract.variants
    if (activeGroup === 'auto' && selectedKey && !selectedKey.routePolicy) {
      const groups = resolveEffectiveGroups(
        selectedKey,
        activeGroup,
        catalog.autoGroups
      )
      const order = new Map(groups.map((name, i) => [name, i]))
      variants = [...variants].sort(
        (a, b) =>
          (order.get(a.group) ?? groups.length) -
          (order.get(b.group) ?? groups.length)
      )
    }
    return withGroupContract(
      { ...model, model_contract: { ...contract, variants } },
      activeGroup
    )
  }, [
    activeGroup,
    activeModel,
    catalogByName,
    selectedModel,
    selectedKey,
    catalog.autoGroups,
  ])
  const canGenerate = !!scope && !!executionModel && !!selectedKey
  const sessionKey = JSON.stringify([activeTab, billingKeyId, activeModel])
  const activeImageSession =
    activeTab === 'image' && canGenerate && metadata ? sessionKey : null
  const profile = selectedModel?.chatControls
  useEffect(() => {
    if (activeTab === 'chat' && activeModel && activeModel !== config.model) {
      updateConfig('model', activeModel)
    }
  }, [activeModel, activeTab, config.model, updateConfig])
  const selectBillingKey = (id: number | null) => {
    if (billingKeyId !== null && billingKeyId !== id) {
      if (!isAutoSelected) {
        resetParameterOverrides()
      } else if (config.web_search) {
        updateConfig('web_search', false)
      }
    }
    setDetailsModel('')
    setCodeOpen(false)
    selectKey(id)
  }
  const handleKeyCreated = (createdId?: number) => {
    const previousKeyId = billingKeyId
    const previousWasAuto = isAutoSelected
    void selectCreatedKey(createdId).then((selectedId) => {
      if (selectedId === null) return
      if (previousKeyId !== null && previousKeyId !== selectedId) {
        if (!previousWasAuto) {
          resetParameterOverrides()
        } else if (config.web_search) {
          updateConfig('web_search', false)
        }
      }
      setDetailsModel('')
      setCodeOpen(false)
    })
  }
  const chat = useMemo(
    () =>
      resolveContractChat(
        config.protocol,
        activeModel,
        metadata?.supported_endpoint_types,
        metadata?.model_contract,
        profile
      ),
    [activeModel, config.protocol, metadata, profile]
  )
  const controls = useMemo(
    () =>
      resolveChatControls(
        {
          ...config,
          protocol: chat.protocol,
          model: activeModel,
          group: scope?.group ?? '',
          contextLength:
            metadata?.context_length && metadata.context_length > 0
              ? metadata.context_length
              : contextWindowTag(metadata?.tags)?.tokens,
        },
        config.model === activeModel ? chat.controls : undefined
      ),
    [config, activeModel, chat, scope?.group, metadata]
  )
  const chatReady =
    activeTab === 'chat' && canGenerate && config.model === activeModel
  const acceptsAttachments = chatReady
  const resolvedProtocol = chat.resolved
  const { sendChat, stopGeneration, isGenerating } = useChatHandler({
    config: controls.config,
    billingKeyId: chatReady ? scope?.keyId : null,
    acceptsAttachments,
    protocol: resolvedProtocol,
    contractVersion,
    onMessageUpdate: updateMessages,
  })

  const {
    editingMessageKey,
    sessionAttachments,
    handleSendMessage,
    handleRegenerateMessage,
    handleEditMessage,
    handleEditOpenChange,
    applyEdit,
    handleDeleteMessage,
    clearSessionAttachments,
  } = usePlaygroundConversation({
    messages,
    updateMessages,
    sendChat,
  })

  const handleClearMessages = () => {
    if (isGenerating) stopGeneration()
    setActiveTab('chat')
    handleEditOpenChange(false)
    clearSessionAttachments()
    clearMessages()
  }

  const selectModel = (value: string) => {
    if (!selectableModels.some((option) => option.value === value)) return
    setRequestedModel(value)
    if (activeTab === 'chat') updateConfig('model', value)
  }

  const requestPayload = useMemo(() => {
    const body = buildChatCompletionPayload(
      messages,
      { ...controls.config, protocol: resolvedProtocol },
      draft,
      acceptsAttachments && draftAttachments.length
        ? previewChatAttachments(draftAttachments)
        : undefined,
      sessionAttachments
    )
    delete body.group
    return buildProtocolRequestBody(resolvedProtocol, body)
  }, [
    messages,
    controls,
    draft,
    acceptsAttachments,
    draftAttachments,
    sessionAttachments,
    resolvedProtocol,
  ])
  const requestPreviewPath = useMemo(
    () =>
      getProtocolEndpointPath(
        resolvedProtocol,
        activeModel,
        controls.config.stream
      ),
    [resolvedProtocol, activeModel, controls.config.stream]
  )
  const requestPreviewHeaders = useMemo(
    () => ({
      ...getProtocolPreviewHeaders(resolvedProtocol),
      ...(contractVersion && { 'X-Magi-Contract-Version': contractVersion }),
    }),
    [resolvedProtocol, contractVersion]
  )

  let modelHint = executionModels.length
    ? t('Select model')
    : t('No models available')
  if (requestedModel) {
    modelHint = t('Requested model is unavailable in this group: {{model}}', {
      model: requestedModel,
    })
  }
  const studioTabs: { id: StudioTab; label: string }[] = [
    { id: 'chat', label: t('Text Chat') },
    { id: 'image', label: t('Image Generation') },
    { id: 'video', label: t('Video Generation') },
    { id: 'audio', label: t('Audio Generation') },
  ]

  const returnSearch: PlaygroundSearch =
    props.preset?.mode === activeTab && props.preset.model === requestedModel
      ? { preset: props.preset.id, group: props.initialGroup }
      : {
          mode: activeTab,
          model: requestedModel,
          group: props.initialGroup,
          editPreset: canSavePresets && props.editPreset ? true : undefined,
        }
  const superadminAuthoringChat =
    canSavePresets &&
    !billingKeys.loading &&
    Boolean(activeModel) &&
    (editingPreset || (!!props.preset && !selectedKey))
  const showChatComposer = chatReady || superadminAuthoringChat
  const mediaNeedsKeySelection =
    activeTab !== 'chat' &&
    !selectedKey &&
    billingKeys.eligible.length > 0 &&
    !billingKeys.loading &&
    !billingKeys.error
  const mediaKeyGuide =
    activeTab !== 'chat' &&
    !selectedKey &&
    billingKeys.eligible.length === 0 &&
    !billingKeys.loading &&
    !billingKeys.error ? (
      <PlaygroundKeyGuide hasKeys={false} />
    ) : null
  const mediaStatusNotice =
    activeTab !== 'chat' &&
    !isLoadingModels &&
    !catalog.isLoading &&
    scope &&
    !activeModel ? (
      <div role='status' className='pg-media-status-notice'>
        <p className='pg-media-status-notice-text'>{modelHint}</p>
        <button
          type='button'
          className='el-btn el-btn-xs el-btn-white'
          onClick={openCreateKeyDrawer}
        >
          <Plus size={12} aria-hidden='true' />
          <span>{t('Create an API key')}</span>
        </button>
      </div>
    ) : undefined
  const quoteGroup = resolveQuoteGroup(
    scope?.group ?? '',
    metadata,
    selectedKey,
    catalog.autoGroups,
    groups
  )
  const chatPriceQuote =
    chatReady && scope && activeModel ? (
      <PlaygroundPriceQuote
        compact
        group={quoteGroup}
        groups={groups}
        model={metadata}
        requestBody={requestPayload}
      />
    ) : undefined
  const mediaPriceQuote = (
    requestBody: Record<string, unknown> | undefined,
    model?: PricingModel,
    imageRequests?: readonly object[]
  ) =>
    activeTab !== 'chat' && scope && model ? (
      <PlaygroundPriceQuote
        minimal
        group={quoteGroup}
        mode={activeTab}
        groups={groups}
        model={model}
        requestBody={requestBody}
        imageRequests={imageRequests}
      />
    ) : undefined
  const loadingWorkspace = isLoadingMessages && !selectedTab
  const renderBilling = (actions?: ReactNode) => (
    <PlaygroundBilling
      layout={activeTab === 'chat' ? 'chat' : 'media'}
      actions={actions}
      keyTriggerRef={keyTriggerRef}
      keyPickerOpen={keyPickerOpen}
      onKeyPickerOpenChange={setKeyPickerOpen}
      onCreateKey={openCreateKeyDrawer}
      selection={billingKeyId}
      pendingSelection={
        isAutoSelected && !!selectedKey && !scope && isLoadingModels
      }
      onSelect={selectBillingKey}
      keys={billingKeys}
      disabled={isGenerating || mediaRunning}
      group={scope?.group ?? ''}
      models={selectableModels}
      editingPreset={editingPreset}
      model={metadata}
      modelId={scope || editingPreset ? activeModel : ''}
      pendingModel={scope || editingPreset ? undefined : requestedModel}
      returnSearch={returnSearch}
      onSelectModel={selectModel}
      loadingModels={isLoadingModels || catalog.isLoading}
      modelsError={modelsError}
      retryModels={() => void retryModels()}
      onDetails={() => setDetailsModel(activeModel)}
    />
  )

  const renderChatGate = () => {
    const compactClass =
      messages.length > 0 ? 'pg-chat-gate is-compact' : 'pg-chat-gate'
    if (billingKeys.loading) {
      return (
        <div className={compactClass} role='status'>
          <p className='pg-chat-gate-text'>{t('Loading')}</p>
        </div>
      )
    }
    if (billingKeys.error) {
      return (
        <div className={compactClass} role='status'>
          <span className='pg-chat-gate-icon' aria-hidden='true'>
            <KeyRound size={18} />
          </span>
          <p className='pg-chat-gate-text'>{t('Failed to load API keys')}</p>
          <div className='pg-chat-gate-actions'>
            <button
              type='button'
              className='el-btn el-btn-md el-btn-primary'
              onClick={() => void billingKeys.retry()}
            >
              {t('Retry')}
            </button>
          </div>
        </div>
      )
    }
    if (billingKeys.eligible.length === 0) {
      return (
        <div className={compactClass} role='status'>
          <span className='pg-chat-gate-icon' aria-hidden='true'>
            <KeyRound size={18} />
          </span>
          {requestedModel && (
            <div className='pg-chat-gate-badges'>
              <span className='pg-chat-gate-badge'>
                {t('Target model')} · {requestedModel}
              </span>
            </div>
          )}
          <p className='pg-chat-gate-text'>
            {t(
              'No usable API key yet. Create your first API key to start chatting.'
            )}
          </p>
          <div className='pg-chat-gate-actions'>
            <Link
              to='/keys'
              search={{ action: 'create', playground: returnSearch }}
              className='el-btn el-btn-md el-btn-primary'
            >
              {t('Create an API key')}
            </Link>
          </div>
        </div>
      )
    }
    if (billingKeyId !== null && !selectedKey) {
      return (
        <div className={compactClass} role='status'>
          <span className='pg-chat-gate-icon' aria-hidden='true'>
            <KeyRound size={18} />
          </span>
          <p className='pg-chat-gate-text'>
            {t('Selected key is unavailable')}
          </p>
          <div className='pg-chat-gate-actions'>
            <button
              type='button'
              className='el-btn el-btn-md el-btn-primary'
              onClick={focusKeyPicker}
            >
              {t('Select an API key')}
            </button>
            <Link
              to='/keys'
              search={{ action: 'create', playground: returnSearch }}
              className='el-btn el-btn-md el-btn-white'
            >
              {t('Create an API key')}
            </Link>
          </div>
        </div>
      )
    }
    if (!selectedKey) {
      return (
        <div className={compactClass} role='status'>
          <span className='pg-chat-gate-icon' aria-hidden='true'>
            <KeyRound size={18} />
          </span>
          {requestedModel && (
            <div className='pg-chat-gate-badges'>
              <span className='pg-chat-gate-badge'>
                {t('Target model')} · {requestedModel}
              </span>
            </div>
          )}
          <p className='pg-chat-gate-text'>
            {t(
              'Select an API key to load available models and start chatting.'
            )}
          </p>
          <div className='pg-chat-gate-keys'>
            {billingKeys.eligible.slice(0, 4).map((key) => {
              const keyName = key.name || `#${key.id}`
              const keyGroup = key.group || userGroup
              return (
                <button
                  key={key.id}
                  type='button'
                  className='pg-chat-gate-key-btn'
                  onClick={() => selectBillingKey(key.id)}
                >
                  <span className='pg-key-option-name'>{keyName}</span>
                  {keyGroup && (
                    <span className='pg-key-option-group'>{keyGroup}</span>
                  )}
                </button>
              )
            })}
          </div>
          <div className='pg-chat-gate-actions'>
            {billingKeys.eligible.length > 4 && (
              <button
                type='button'
                className='el-btn el-btn-sm el-btn-primary'
                onClick={focusKeyPicker}
              >
                {t('Select an API key')}
              </button>
            )}
            <button
              type='button'
              className='el-btn el-btn-sm el-btn-white'
              onClick={openCreateKeyDrawer}
            >
              <Plus size={13} aria-hidden='true' />
              <span>{t('Create an API key')}</span>
            </button>
            <Link to='/keys' className='el-btn el-btn-sm el-btn-white'>
              {t('Manage API keys')}
            </Link>
          </div>
        </div>
      )
    }
    if (modelsError) {
      const rawModelsError = getServerErrorMessage(modelsError, '').trim()
      const translatedModelsError = rawModelsError
        ? translateServerText(t, rawModelsError)
        : ''
      const modelsErrorDetail =
        translatedModelsError &&
        translatedModelsError !== t('Failed to load models')
          ? translatedModelsError
          : ''
      return (
        <div className={compactClass} role='status'>
          <span className='pg-chat-gate-icon' aria-hidden='true'>
            <KeyRound size={18} />
          </span>
          <p className='pg-chat-gate-text'>{t('Failed to load models')}</p>
          {modelsErrorDetail && (
            <p className='pg-chat-gate-subtext'>{modelsErrorDetail}</p>
          )}
          <div className='pg-chat-gate-actions'>
            <button
              type='button'
              className='el-btn el-btn-md el-btn-primary'
              onClick={() => void retryModels()}
            >
              {t('Retry')}
            </button>
            <button
              type='button'
              className='el-btn el-btn-md el-btn-white'
              onClick={() => selectBillingKey(null)}
            >
              {t('Clear selection')}
            </button>
          </div>
        </div>
      )
    }
    if (!scope || isLoadingModels || catalog.isLoading) {
      return (
        <div className={compactClass} role='status'>
          <p className='pg-chat-gate-text'>{t('Loading')}</p>
        </div>
      )
    }
    if (catalog.error && !catalog.models.length) {
      return (
        <div className={compactClass} role='status'>
          <span className='pg-chat-gate-icon' aria-hidden='true'>
            <KeyRound size={18} />
          </span>
          <p className='pg-chat-gate-text'>{t('Failed to load models')}</p>
          <div className='pg-chat-gate-actions'>
            <button
              type='button'
              className='el-btn el-btn-md el-btn-primary'
              onClick={() => void catalog.refetch()}
            >
              {t('Retry')}
            </button>
          </div>
        </div>
      )
    }
    if (!executionModel) {
      const selectedKeyName = selectedKey.name || `#${selectedKey.id}`
      const firstModel = executionModels[0]?.value
      const requestedModelAllowedByKey =
        Boolean(requestedModel) &&
        scope.models.some((option) => option.value === requestedModel)
      return (
        <div className={compactClass} role='status'>
          <span className='pg-chat-gate-icon' aria-hidden='true'>
            <KeyRound size={18} />
          </span>
          <div className='pg-chat-gate-badges'>
            <span className='pg-chat-gate-badge'>
              {selectedKeyName} · {scope.group}
            </span>
            {requestedModel && (
              <span className='pg-chat-gate-badge'>
                {t('Target model')} · {requestedModel}
              </span>
            )}
          </div>
          {requestedModel && firstModel ? (
            <>
              <p className='pg-chat-gate-text'>
                {requestedModelAllowedByKey
                  ? t(
                      'Model {{model}} does not support reasoning generation and cannot be used in Text Chat.',
                      {
                        model: requestedModel,
                        interpolation: { escapeValue: false },
                      }
                    )
                  : t(
                      'Selected key ({{key}}) does not support model {{model}}.',
                      {
                        key: selectedKeyName,
                        model: requestedModel,
                        interpolation: { escapeValue: false },
                      }
                    )}
              </p>
              {!requestedModelAllowedByKey && (
                <p className='pg-chat-gate-subtext'>
                  {t(
                    'Requested model is unavailable in this group: {{model}}',
                    {
                      model: requestedModel,
                      interpolation: { escapeValue: false },
                    }
                  )}
                </p>
              )}
              <div className='pg-chat-gate-actions'>
                <button
                  type='button'
                  className='el-btn el-btn-md el-btn-primary'
                  onClick={() => selectModel(firstModel)}
                >
                  {t('Switch to {{model}}', {
                    model: firstModel,
                    interpolation: { escapeValue: false },
                  })}
                </button>
                {billingKeys.eligible.length > 1 && (
                  <button
                    type='button'
                    className='el-btn el-btn-md el-btn-white'
                    onClick={focusKeyPicker}
                  >
                    {t('Switch API key')}
                  </button>
                )}
                <Link
                  to='/keys'
                  search={{ action: 'create', playground: returnSearch }}
                  className='el-btn el-btn-md el-btn-white'
                >
                  {t('Create an API key')}
                </Link>
              </div>
            </>
          ) : (
            <>
              <p className='pg-chat-gate-text'>
                {t(
                  'Selected key ({{key}}) has no available models for {{mode}}.',
                  {
                    key: selectedKeyName,
                    mode: t('Text Chat'),
                    interpolation: { escapeValue: false },
                  }
                )}
              </p>
              {requestedModel && (
                <p className='pg-chat-gate-subtext'>
                  {requestedModelAllowedByKey
                    ? t(
                        'Model {{model}} does not support reasoning generation and cannot be used in Text Chat.',
                        {
                          model: requestedModel,
                          interpolation: { escapeValue: false },
                        }
                      )
                    : t(
                        'Requested model is unavailable in this group: {{model}}',
                        {
                          model: requestedModel,
                          interpolation: { escapeValue: false },
                        }
                      )}
                </p>
              )}
              <div className='pg-chat-gate-actions'>
                {billingKeys.eligible.length > 1 && (
                  <button
                    type='button'
                    className='el-btn el-btn-md el-btn-primary'
                    onClick={focusKeyPicker}
                  >
                    {t('Switch API key')}
                  </button>
                )}
                <Link
                  to='/keys'
                  search={{ action: 'create', playground: returnSearch }}
                  className={
                    billingKeys.eligible.length > 1
                      ? 'el-btn el-btn-md el-btn-white'
                      : 'el-btn el-btn-md el-btn-primary'
                  }
                >
                  {t('Create an API key')}
                </Link>
                <Link to='/pricing' className='el-btn el-btn-md el-btn-white'>
                  {t('Model Square')}
                </Link>
              </div>
            </>
          )}
        </div>
      )
    }
    return (
      <div className={compactClass} role='status'>
        <p className='pg-chat-gate-text'>{t('Loading')}</p>
      </div>
    )
  }

  return (
    <div className='console-page-inner pg-document'>
      <header className='pg-document-heading'>
        <div className='pg-document-crumb'>
          <Link to='/create'>{t('AI Creation Center')}</Link>
          <span aria-hidden='true'>/</span>
          <span lang='en'>Playground</span>
          {props.preset && (
            <span className='el-pill'>{props.preset.title}</span>
          )}
        </div>
        <div className='pg-head-row'>
          <div className='pg-title-group'>
            <h1 className='pg-title' lang='en'>
              Playground
            </h1>
          </div>
          <div className='pg-head-right'>
            <div
              className='theme-switch'
              role='group'
              aria-label={t('Mode')}
              style={{ width: 'auto', padding: '3px' }}
            >
              {studioTabs.map((tab) => {
                const active = activeTab === tab.id
                return (
                  <button
                    key={tab.id}
                    type='button'
                    aria-pressed={active}
                    disabled={isGenerating || mediaRunning}
                    onClick={() => {
                      if (activeTab === tab.id) return
                      setActiveTab(tab.id)
                      setParametersOpen(false)
                      setRequestedModel(undefined)
                      setDetailsModel('')
                      setCodeOpen(false)
                      setMediaRunning(false)
                    }}
                    className={
                      active
                        ? 'el-btn el-btn-xs el-btn-primary'
                        : 'el-btn el-btn-xs el-btn-ghost'
                    }
                  >
                    {tab.label}
                  </button>
                )
              })}
            </div>
            <Link to='/pricing' className='el-btn el-btn-sm el-btn-white'>
              {t('Model Square')} →
            </Link>
          </div>
        </div>
      </header>

      {owner && (
        <SavedImageTasks
          key={`${owner}:${activeImageSession ?? ''}`}
          owner={owner}
          activeSession={activeImageSession}
          eligibleKeys={billingKeys.eligible}
          loadingKeys={billingKeys.loading}
          busy={isGenerating || mediaRunning || isLoadingModels}
          onRestore={(model, keyId) => {
            setActiveTab('image')
            setParametersOpen(false)
            setRequestedModel(model)
            selectBillingKey(keyId)
          }}
        />
      )}
      {loadingWorkspace && <p role='status'>{t('Loading')}</p>}
      {!loadingWorkspace &&
        (activeTab === 'chat' ? (
          <div className='pg-chat-shell'>
            <PlaygroundChatTopbar
              renderBilling={renderBilling}
              presetAction={
                canSavePresets && (
                  <SavePresetAction
                    className='pg-topbar-btn'
                    available={
                      !!metadata &&
                      config.model === activeModel &&
                      supportsStudioTask(metadata, 'chat')
                    }
                    capture={() => ({
                      mode: 'chat',
                      model: activeModel,
                      prompt: draft,
                      parameters: getChatParameterOverrides(controls.config),
                    })}
                  />
                )
              }
              modelValue={activeModel}
              hasMessages={messages.length > 0}
              onClearMessages={handleClearMessages}
              parametersOpen={parametersOpen}
              parametersId={parametersId}
              parameterButton={parameterButton}
              onToggleParameters={() => setParametersOpen((prev) => !prev)}
              codeOpen={codeOpen}
              onToggleCode={() => setCodeOpen((prev) => !prev)}
            />
            {parametersOpen && (
              <aside
                id={parametersId}
                className='pg-chat-parameters'
                aria-labelledby={`${parametersId}-title`}
                onKeyDown={(event) => {
                  if (event.key === 'Escape') {
                    event.stopPropagation()
                    closeParameters()
                  }
                }}
              >
                <div className='pg-chat-parameters-heading'>
                  <h2 id={`${parametersId}-title`}>{t('Parameters')}</h2>
                  <Button
                    type='button'
                    size='icon-sm'
                    variant='ghost'
                    aria-label={t('Close')}
                    onClick={closeParameters}
                  >
                    <XIcon aria-hidden='true' />
                  </Button>
                </div>
                <PlaygroundParameterContent
                  config={controls.config}
                  resolvedProtocol={resolvedProtocol}
                  protocols={chat.protocols}
                  disabled={
                    isGenerating || !activeModel || activeModel !== config.model
                  }
                  onProtocolChange={(protocol) =>
                    updateConfig('protocol', protocol)
                  }
                  onConfigChange={updateConfig}
                  onParameterEnabledChange={updateParameterEnabled}
                />
              </aside>
            )}
            <div className='pg-chat-conversation'>
              <PlaygroundCodeDrawer
                open={codeOpen && !!activeModel && activeModel === config.model}
                payload={requestPayload}
                requestPath={requestPreviewPath}
                previewHeaders={requestPreviewHeaders}
              />
              <PlaygroundChat
                messages={messages}
                isLoadingMessages={isLoadingMessages}
                onRegenerateMessage={
                  chatReady ? handleRegenerateMessage : undefined
                }
                onEditMessage={handleEditMessage}
                onDeleteMessage={handleDeleteMessage}
                isGenerating={isGenerating}
                editingKey={editingMessageKey}
                onCancelEdit={handleEditOpenChange}
                onSaveEdit={(newContent) => applyEdit(newContent, false)}
                onSaveEditAndSubmit={
                  !chatReady
                    ? undefined
                    : (newContent) => applyEdit(newContent, true)
                }
              />

              {showChatComposer ? (
                <div className='pg-chat-composer-wrap'>
                  {superadminAuthoringChat && !chatReady && (
                    <div className='pg-preset-authoring-banner' role='status'>
                      <span>
                        {t(
                          'Preset editing mode · Select an API key to send live test requests.'
                        )}
                      </span>
                    </div>
                  )}
                  <PlaygroundInput
                    key={String(billingKeyId ?? 'none')}
                    acceptsAttachments={acceptsAttachments}
                    onAttachmentsChange={setDraftAttachments}
                    canSubmit={chatReady}
                    priceQuote={chatPriceQuote}
                    reasoning={{
                      choices: controls.efforts,
                      defaultValue: controls.defaultEffort,
                      value: controls.config.reasoning_effort,
                      onChange: (value) =>
                        updateConfig('reasoning_effort', value),
                    }}
                    webSearch={{
                      supported: controls.webSearchSupported,
                      enabled: controls.config.web_search,
                      onChange: (enabled) =>
                        updateConfig('web_search', enabled),
                    }}
                    disabled={isGenerating}
                    showWelcome={!isLoadingMessages && !messages.length}
                    draft={{ value: draft, onChange: setDraft }}
                    groups={groups}
                    groupValue={scope?.group ?? ''}
                    isGenerating={isGenerating}
                    isModelLoading={isLoadingModels}
                    modelValue={activeModel}
                    models={executionModels}
                    onModelChange={selectModel}
                    onStop={stopGeneration}
                    onSubmit={(text, attachments) => {
                      if (chatReady) handleSendMessage(text, attachments)
                    }}
                    showModelSelector={executionModels.length > 0}
                  />
                </div>
              ) : (
                renderChatGate()
              )}
            </div>
          </div>
        ) : (
          <MultimodalStudio
            sessionKey={sessionKey}
            contractVersion={contractVersion}
            busy={mediaRunning}
            canSavePresets={canSavePresets}
            mode={activeTab}
            currentModel={metadata}
            group={initialMediaGroup ?? activeGroup}
            draft={
              mediaDrafts[activeTab] ??
              (props.preset?.mode === activeTab ? props.preset.prompt : '')
            }
            onDraftChange={(value) =>
              setMediaDrafts((old) => ({ ...old, [activeTab]: value }))
            }
            billing={renderBilling()}
            keyGuide={mediaKeyGuide}
            needsKeySelection={mediaNeedsKeySelection}
            onOpenKeyPicker={focusKeyPicker}
            priceQuote={mediaPriceQuote}
            statusNotice={mediaStatusNotice}
            preset={
              props.preset?.mode === activeTab &&
              props.preset.model === activeModel
                ? props.preset
                : undefined
            }
            billingKeyId={canGenerate ? (scope?.keyId ?? null) : null}
            concurrency={scope?.concurrency}
            onRunningChange={setMediaRunning}
          />
        ))}
      <StudioDiscovery
        mode={activeTab}
        group={scope?.group ?? ''}
        billingKey={selectedKey}
        groups={groups}
        currentModel={scope ? activeModel : ''}
        allowed={executionModels}
        loadingModels={isLoadingModels}
        modelsError={modelsError}
        retryModels={retryModels}
        busy={isGenerating || mediaRunning}
        currentPresetId={props.preset?.id}
        onSelectModel={selectModel}
      />
      {detailsModel && detailsModel === activeModel && metadata && (
        <Suspense fallback={<p role='status'>{t('Loading')}</p>}>
          <PlaygroundModelDetails
            catalog={catalog}
            model={metadata}
            chatParameters={
              activeTab === 'chat' && detailsModel === config.model
                ? controls.parameterInfo
                : undefined
            }
            onClose={() => setDetailsModel('')}
          />
        </Suspense>
      )}
      {createKeyMounted && (
        <Suspense fallback={null}>
          <ApiKeysMutateDrawer
            open={createKeyOpen}
            singleCreate
            onCreated={handleKeyCreated}
            onOpenChange={(nextOpen) => setCreateKeyOpen(nextOpen)}
          />
        </Suspense>
      )}
    </div>
  )
}
