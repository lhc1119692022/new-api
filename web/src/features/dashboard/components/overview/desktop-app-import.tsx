import { Zap } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import { isPublishableApiUrl } from '@/features/dashboard/lib/api-info'
import { resolveApiKeyValue } from '@/features/keys/api'
import {
  buildCCSwitchURL,
  buildMagpieURL,
  CC_SWITCH_CLIENTS,
  type DesktopClient,
  magpieProtocols,
} from '@/features/keys/lib/provider-import'
import { resolveBaseUrl } from '@/features/magirouter-home/lib/snippets'
import { resolveSystemName } from '@/lib/constants'
import { handleServerError } from '@/lib/handle-server-error'
import { useAuthStore } from '@/stores/auth-store'
import { useSystemConfigStore } from '@/stores/system-config-store'

interface DesktopAppImportProps {
  app: 'CC Switch' | 'Magpie'
  client: DesktopClient['id']
  onClientChange: (client: DesktopClient['id']) => void
  apiBaseUrl: string
  keyId?: number
  keyName: string
  displayKey: string
  supportedModels: ReadonlyMap<string, string>
  modelStatus?: string
}

export function DesktopAppImport(props: DesktopAppImportProps) {
  const { t } = useTranslation()
  const userId = useAuthStore((state) => state.auth.user?.id)
  const systemName = useSystemConfigStore((state) => state.config.systemName)
  const [confirmationOwner, setConfirmationOwner] = useState<number>()
  const [opening, setOpening] = useState(false)
  const [notice, setNotice] = useState<'sent' | 'failed'>()
  const inFlight = useRef(false)
  const clients = CC_SWITCH_CLIENTS.filter((entry) =>
    props.supportedModels.has(entry.endpoint)
  )
  const selected = clients.find((entry) => entry.id === props.client)
  const model = selected ? props.supportedModels.get(selected.endpoint) : ''
  const isCCSwitch = props.app === 'CC Switch'
  const protocols = isCCSwitch ? [] : magpieProtocols(props.supportedModels)
  const compatible = isCCSwitch ? Boolean(model) : protocols.length > 0
  const secure =
    window.isSecureContext !== false &&
    /^https:\/\//i.test(props.apiBaseUrl) &&
    !/[,\s]|%2c/i.test(props.apiBaseUrl) &&
    isPublishableApiUrl(props.apiBaseUrl)
  const ready = Boolean(userId && props.keyId && secure && compatible)
  const app = props.app
  const title = t('Import into {{app}}', { app })
  let hint = ''
  if (!props.keyId) hint = t('Create in step 2 first')
  else if (!compatible) {
    hint = props.modelStatus || t('No compatible model for {{app}}', { app })
  } else if (!secure) {
    hint = t('Use an HTTPS address for desktop import.')
  } else if (notice === 'sent') {
    hint = t(
      'Confirm the import in {{app}}. If it did not open, follow the manual steps.',
      { app }
    )
  } else if (notice === 'failed') {
    hint = t(
      'Could not open {{app}}. Open the app and enter the two fields manually.',
      { app }
    )
  }

  useEffect(() => {
    return () => {
      inFlight.current = false
    }
  }, [])

  const handleConfirm = async () => {
    if (
      !ready ||
      !props.keyId ||
      confirmationOwner !== userId ||
      inFlight.current
    ) {
      return
    }
    inFlight.current = true
    setOpening(true)
    let apiKey: string
    try {
      apiKey = await resolveApiKeyValue(props.keyId)
    } catch (error) {
      if (inFlight.current) {
        inFlight.current = false
        handleServerError(error, t('Failed to load API keys'))
      }
      return
    } finally {
      setOpening(false)
    }
    if (!inFlight.current) return
    inFlight.current = false
    if (useAuthStore.getState().auth.user?.id !== userId) return
    const provider = {
      name: resolveSystemName(systemName),
      serverAddress: props.apiBaseUrl,
      apiKey,
    }
    try {
      const link = isCCSwitch
        ? buildCCSwitchURL({
            ...provider,
            app: props.client,
            models: { model: model ?? '' },
          })
        : buildMagpieURL(provider, protocols)
      window.open(link, '_self', 'noopener,noreferrer')
      setNotice('sent')
    } catch {
      setNotice('failed')
    }
    setConfirmationOwner(undefined)
  }

  return (
    <div className='setup-import'>
      <Button
        type='button'
        className='el-btn el-btn-md el-btn-primary'
        aria-haspopup='dialog'
        disabled={!ready || opening}
        onClick={() => {
          setNotice(undefined)
          setConfirmationOwner(userId)
        }}
      >
        <Zap aria-hidden='true' />
        <span>{title}</span>
      </Button>
      {hint && <p role='status'>{hint}</p>}
      <ConfirmDialog
        open={ready && confirmationOwner === userId}
        onOpenChange={(open) => {
          if (!open && !opening) setConfirmationOwner(undefined)
        }}
        title={title}
        desc={t(
          'This sends the full API key to {{app}} on this device. The system may record the app link containing the key. Only continue if you trust this device and the installed app.',
          { app }
        )}
        confirmText={t('Open {{app}}', { app })}
        handleConfirm={handleConfirm}
        disabled={!ready}
        isLoading={opening}
      >
        {isCCSwitch && (
          <RadioGroup
            aria-label={t('Application')}
            className='flex flex-wrap gap-4'
            disabled={opening}
            value={props.client}
            onValueChange={(value) => {
              const option = clients.find((entry) => entry.id === value)
              if (option) props.onClientChange(option.id)
            }}
          >
            {clients.map((option) => (
              <Label key={option.id} className='cursor-pointer gap-2'>
                <RadioGroupItem value={option.id} />
                {option.label}
              </Label>
            ))}
          </RadioGroup>
        )}
        <dl className='grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 text-sm wrap-anywhere'>
          {isCCSwitch ? (
            <>
              <dt className='text-muted-foreground'>{t('API Base URL')}</dt>
              <dd dir='ltr'>
                {props.client === 'codex'
                  ? resolveBaseUrl(props.apiBaseUrl, 'responses')
                  : props.apiBaseUrl}
              </dd>
            </>
          ) : (
            protocols.map((option) => (
              <div key={option.id} className='contents'>
                <dt className='text-muted-foreground'>{option.label}</dt>
                <dd dir='ltr'>
                  {resolveBaseUrl(props.apiBaseUrl, option.value)}
                </dd>
              </div>
            ))
          )}
          <dt className='text-muted-foreground'>{t('Current key')}</dt>
          <dd>
            {props.keyName} · {props.displayKey}
          </dd>
          {isCCSwitch && (
            <>
              <dt className='text-muted-foreground'>{t('Primary Model')}</dt>
              <dd>{model}</dd>
            </>
          )}
        </dl>
      </ConfirmDialog>
    </div>
  )
}
