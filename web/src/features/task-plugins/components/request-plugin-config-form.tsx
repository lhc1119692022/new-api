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
import { useMutation } from '@tanstack/react-query'
import { RefreshCw, Wand2 } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { Button } from '@/components/ui/button'
import { Combobox } from '@/components/ui/combobox'
import {
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
} from '@/components/ui/field'
import { Spinner } from '@/components/ui/spinner'
import { ParamOverrideEditorDialog } from '@/features/channels/components/dialogs/param-override-editor-dialog'
import { handleServerError } from '@/lib/handle-server-error'
import { resolveLocalizedText } from '@/lib/localized-text'

import { fetchSecurityPluginModels } from '../api'
import {
  requestPluginFieldKind,
  requestPluginFieldVisible,
  type RequestPluginConfigDraft,
  type RequestPluginConfigRow,
  type RequestPluginFieldError,
} from '../lib/request-plugins'
import type {
  RequestPluginConfigField as RequestPluginConfigFieldSchema,
  RequestPluginConfigSchema,
} from '../types'
import { RequestPluginConfigField } from './request-plugin-config-field'
import { RequestPluginConfigModelValues } from './request-plugin-config-model-values'
import { RequestPluginConfigRows } from './request-plugin-config-rows'

function isFetchableModelField(pluginKey: string, fieldName: string) {
  return (
    (pluginKey === 'llm-security-guard' ||
      pluginKey === 'content-moderation') &&
    fieldName === 'model'
  )
}

function PluginModelConfigField(props: {
  id: string
  pluginKey: string
  field: RequestPluginConfigFieldSchema
  draft: RequestPluginConfigDraft
  value: unknown
  required: boolean
  error?: RequestPluginFieldError
  disabled?: boolean
  onChange: (value: string) => void
}) {
  const { t, i18n } = useTranslation()
  const [fetchedModels, setFetchedModels] = useState<string[]>([])
  const title = resolveLocalizedText(props.field.title, i18n.language)
  const label = props.required ? `${title} *` : title
  const description = props.field.description
    ? resolveLocalizedText(props.field.description, i18n.language)
    : ''
  const exampleText =
    props.field.examples && props.field.examples.length > 0
      ? String(props.field.examples[0] ?? '')
      : ''
  const text = typeof props.value === 'string' ? props.value : ''
  const endpoint = typeof props.draft.url === 'string' ? props.draft.url : ''
  const apiKey =
    typeof props.draft.apiKey === 'string' ? props.draft.apiKey : ''
  const protocol =
    typeof props.draft.protocol === 'string' ? props.draft.protocol : 'auto'
  const invalid = Boolean(props.error)

  const fetchMutation = useMutation({
    mutationFn: () =>
      fetchSecurityPluginModels({
        target:
          props.pluginKey === 'content-moderation' ? 'moderation' : 'ai_review',
        protocol:
          props.pluginKey === 'content-moderation' ? undefined : protocol,
        endpoint: endpoint.trim(),
        api_key: apiKey.trim() || undefined,
      }),
    onSuccess: (result) => {
      setFetchedModels(result.models)
      if (result.models.length === 0) {
        toast.info(
          t('No models returned — you can enter the model name manually')
        )
      } else {
        toast.success(
          t('Fetched {{count}} models', { count: result.models.length })
        )
      }
    },
    onError: (error) => {
      handleServerError(
        error,
        t('Failed to fetch models — you can enter the model name manually')
      )
    },
  })

  const options = fetchedModels.map((modelName) => ({
    value: modelName,
    label: modelName,
  }))

  return (
    <Field data-invalid={invalid}>
      <div className='flex flex-wrap items-center justify-between gap-2'>
        <FieldLabel id={`${props.id}-label`} htmlFor={props.id}>
          {label}
        </FieldLabel>
        <Button
          type='button'
          variant='outline'
          size='sm'
          disabled={
            props.disabled || fetchMutation.isPending || !endpoint.trim()
          }
          onClick={() => fetchMutation.mutate()}
        >
          {fetchMutation.isPending ? (
            <Spinner className='size-3.5' />
          ) : (
            <RefreshCw aria-hidden='true' className='size-3.5' />
          )}
          {t('Fetch models')}
        </Button>
      </div>
      {description && <FieldDescription>{description}</FieldDescription>}
      <Combobox
        id={props.id}
        allowCustomValue
        options={options}
        value={text}
        disabled={props.disabled}
        placeholder={exampleText || t('Enter or select a model name')}
        emptyText={t(
          'No models fetched yet — type manually or click Fetch models'
        )}
        aria-invalid={invalid}
        onValueChange={(next) => props.onChange(next ?? '')}
      />
      {exampleText && (
        <FieldDescription>
          {t('Example: {{value}}', { value: exampleText })}
        </FieldDescription>
      )}
      {props.error && (
        <FieldError>{t(props.error.message, props.error.values)}</FieldError>
      )}
    </Field>
  )
}

type RequestPluginConfigFormProps = {
  pluginKey: string
  schema?: RequestPluginConfigSchema
  draft: RequestPluginConfigDraft
  /** Every problem in the draft, keyed as fromRequestPluginConfigDraft does. */
  errors: Record<string, RequestPluginFieldError>
  /** Before a save is tried, only fields already edited show their problem. */
  showAllErrors?: boolean
  disabled?: boolean
  /** The models a value-per-model field offers. */
  models?: string[]
  onChange: (draft: RequestPluginConfigDraft) => void
}

/** The config form of an instance, generated from the plugin's configSchema. */
export function RequestPluginConfigForm(props: RequestPluginConfigFormProps) {
  const { t } = useTranslation()
  const [visualField, setVisualField] = useState<string | null>(null)
  const [touched, setTouched] = useState<ReadonlySet<string>>(new Set())
  const properties = props.schema?.properties ?? {}
  const entries = Object.entries(properties)
  if (entries.length === 0) {
    return (
      <p className='text-muted-foreground text-sm'>
        {t('This plugin has no settings.')}
      </p>
    )
  }
  const required = new Set(props.schema?.required ?? [])
  const errorFor = (path: string) =>
    props.showAllErrors || touched.has(path) ? props.errors[path] : undefined
  const update = (name: string, value: unknown, path = name) => {
    setTouched((current) => new Set(current).add(path))
    props.onChange({ ...props.draft, [name]: value })
  }

  return (
    <div className='divide-y border-y'>
      {entries.map(([name, field]) => {
        // A hidden field keeps its value for when it shows again.
        if (!requestPluginFieldVisible(field, properties, props.draft)) {
          return null
        }
        const id = `request-plugin-config-${name}`
        const kind = requestPluginFieldKind(field)
        if (kind === 'modelValues') {
          return (
            <RequestPluginConfigModelValues
              key={name}
              className='px-4 py-3.5'
              id={id}
              name={name}
              field={field}
              rows={(props.draft[name] as RequestPluginConfigRow[]) ?? []}
              models={props.models}
              disabled={props.disabled}
              errorFor={errorFor}
              onChange={(rows, path) => update(name, rows, path)}
            />
          )
        }
        if (kind === 'rows') {
          return (
            <RequestPluginConfigRows
              key={name}
              className='px-4 py-3.5'
              id={id}
              name={name}
              field={field}
              rows={(props.draft[name] as RequestPluginConfigRow[]) ?? []}
              disabled={props.disabled}
              errorFor={errorFor}
              onChange={(rows, path) => update(name, rows, path)}
            />
          )
        }
        if (isFetchableModelField(props.pluginKey, name)) {
          return (
            <div key={name} className='px-4 py-3.5'>
              <PluginModelConfigField
                id={id}
                pluginKey={props.pluginKey}
                field={field}
                draft={props.draft}
                value={props.draft[name]}
                required={required.has(name)}
                error={errorFor(name)}
                disabled={props.disabled}
                onChange={(value) => update(name, value)}
              />
            </div>
          )
        }
        return (
          <div key={name} className='px-4 py-3.5'>
            <RequestPluginConfigField
              id={id}
              name={name}
              field={field}
              value={props.draft[name]}
              required={required.has(name)}
              error={errorFor(name)}
              disabled={props.disabled}
              onChange={(value) => update(name, value)}
              action={
                props.pluginKey === 'param-override' &&
                name === 'override' && (
                  <Button
                    type='button'
                    variant='outline'
                    size='sm'
                    disabled={props.disabled}
                    onClick={() => setVisualField(name)}
                  >
                    <Wand2 aria-hidden='true' />
                    {t('Visual edit')}
                  </Button>
                )
              }
            />
          </div>
        )
      })}
      {visualField && (
        <ParamOverrideEditorDialog
          open
          value={
            typeof props.draft[visualField] === 'string'
              ? (props.draft[visualField] as string)
              : ''
          }
          onOpenChange={(open) => {
            if (!open) setVisualField(null)
          }}
          onSave={(next) => update(visualField, next)}
        />
      )}
    </div>
  )
}
