import { skipToken, useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'

import { ErrorState } from '@/components/error-state'
import { Playground } from '@/features/playground'
import { getUserModels } from '@/features/playground/api'
import { useAuthStore } from '@/stores/auth-store'

import { BUILTIN_CREATION_PRESETS } from './builtin-presets'
import {
  getCreationPresetsErrorMessage,
  getPresetGroups,
  resolveCreationItemTarget,
  stripCatalogItemToPreset,
  useCreationModels,
  useCreationPresets,
} from './presets'

export function PresetWorkspace(props: {
  id: string
  group?: string
  model?: string
}) {
  const { t } = useTranslation()
  const user = useAuthStore((state) => state.auth.user?.id)
  const published = useCreationPresets()
  const adminPreset = published.data?.find((item) => item.id === props.id)
  const builtinPreset = adminPreset
    ? undefined
    : BUILTIN_CREATION_PRESETS.find((item) => item.id === props.id)
  const activeItem = adminPreset ?? builtinPreset
  const models = useCreationModels(!!activeItem)

  let preset = adminPreset
  let groups = adminPreset ? getPresetGroups(adminPreset, models) : []

  if (!adminPreset && builtinPreset && !models.loading && !models.error) {
    if (props.model) {
      const requested = stripCatalogItemToPreset(builtinPreset, props.model)
      const requestedGroups = getPresetGroups(requested, models)
      if (requestedGroups.length > 0) {
        preset = requested
        groups = requestedGroups
      }
    }
    if (!preset) {
      const target = resolveCreationItemTarget(builtinPreset, models)
      if (target.available && target.model) {
        preset = stripCatalogItemToPreset(builtinPreset, target.model)
        groups = getPresetGroups(preset, models)
      }
    }
  }

  const group = props.group
    ? groups.find((name) => name === props.group)
    : groups[0]
  const permitted = useQuery({
    queryKey: ['playground-models', user, group],
    staleTime: 0,
    refetchOnMount: 'always',
    queryFn: group ? () => getUserModels(group) : skipToken,
  })
  if (
    published.isLoading ||
    models.loading ||
    permitted.isLoading ||
    (group && !permitted.isFetchedAfterMount && permitted.isFetching)
  ) {
    return <p role='status'>{t('Loading')}</p>
  }
  if (
    (published.isError && !builtinPreset) ||
    models.error ||
    !activeItem ||
    !preset ||
    permitted.isError ||
    !group ||
    !permitted.data?.some((model) => model.value === preset.model)
  ) {
    let reason = t('This model is not available for this preset.')
    if (!activeItem) reason = t('This preset is no longer published.')
    if (models.error || permitted.isError) reason = t('Failed to load models')
    if (published.isError && !builtinPreset) {
      reason = t(getCreationPresetsErrorMessage(published.error))
    }
    return (
      <ErrorState
        title={reason}
        action={<Link to='/create'>{t('AI Creation Center')}</Link>}
      />
    )
  }
  return (
    <Playground
      key={JSON.stringify([preset, group])}
      initialMode={preset.mode}
      initialModel={preset.model}
      initialGroup={group}
      preset={preset}
    />
  )
}
