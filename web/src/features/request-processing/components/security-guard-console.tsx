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
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { ErrorState } from '@/components/error-state'
import { LoadingState } from '@/components/loading-state'
import type { RequestPluginInstance } from '@/features/task-plugins/types'
import { handleServerError } from '@/lib/handle-server-error'
import { getServerErrorMessage } from '@/lib/server-error-message'

import {
  clearSecurityGuardCache,
  getSecurityGuardState,
  SECURITY_GUARD_STATE_KEY,
  updateSecurityGuardConfig,
} from '../api'
import type {
  SecurityCategoryConfig,
  SecurityCategoryView,
  SecurityGuardConfig,
  SecurityGuardState,
} from '../types'
import { SecurityCategoryDialog } from './security-category-dialog'
import { SecurityPipelineMonitorSection } from './security-pipeline-monitor-section'
import { SecurityPrefilterSection } from './security-prefilter-section'

type SecurityGuardConsoleProps = {
  instances: RequestPluginInstance[]
  pipelineBusy: boolean
  onToggleInstance: (instance: RequestPluginInstance, enabled: boolean) => void
  onEditInstance: (instance: RequestPluginInstance) => void
  onConfigureInPipeline: () => void
}

export function SecurityGuardConsole(props: SecurityGuardConsoleProps) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const [editingCategory, setEditingCategory] =
    useState<SecurityCategoryView | null>(null)

  const stateQuery = useQuery({
    queryKey: SECURITY_GUARD_STATE_KEY,
    queryFn: getSecurityGuardState,
    meta: { errorToast: false },
  })

  const applyState = (next: SecurityGuardState) => {
    queryClient.setQueryData(SECURITY_GUARD_STATE_KEY, next)
  }

  const saveMutation = useMutation({
    mutationFn: (vars: { config: SecurityGuardConfig; successKey: string }) =>
      updateSecurityGuardConfig(vars.config, { autoSyncLexicon: true }),
    onSuccess: (next, vars) => {
      applyState(next)
      setEditingCategory(null)
      toast.success(t(vars.successKey))
      void queryClient.invalidateQueries({
        queryKey: ['security-guard-category-words'],
      })
    },
    onError: (error) => {
      handleServerError(error, t('Failed to save security guard settings'))
    },
  })

  const clearCacheMutation = useMutation({
    mutationFn: clearSecurityGuardCache,
    onSuccess: (result) => {
      toast.success(
        t('Cleared {{count}} cached review entries', { count: result.cleared })
      )
      void queryClient.invalidateQueries({ queryKey: SECURITY_GUARD_STATE_KEY })
    },
    onError: (error) => {
      handleServerError(error, t('Failed to clear result cache'))
    },
  })

  if (stateQuery.isPending) return <LoadingState />
  if (stateQuery.isError) {
    return (
      <ErrorState
        description={getServerErrorMessage(stateQuery.error)}
        onRetry={() => void stateQuery.refetch()}
      />
    )
  }

  const state = stateQuery.data
  const config = state.config

  const handleToggleCategory = (categoryId: string, enabled: boolean) => {
    saveMutation.mutate({
      config: {
        ...config,
        prefilter: {
          ...config.prefilter,
          categories: config.prefilter.categories.map((cat) =>
            cat.id === categoryId ? { ...cat, enabled } : cat
          ),
        },
      },
      successKey: 'Category settings updated',
    })
  }

  const handleSaveCategory = (updated: SecurityCategoryConfig) => {
    saveMutation.mutate({
      config: {
        ...config,
        prefilter: {
          ...config.prefilter,
          categories: config.prefilter.categories.map((cat) =>
            cat.id === updated.id ? updated : cat
          ),
        },
      },
      successKey: 'Category lexicon saved',
    })
  }

  return (
    <div className='space-y-4'>
      <SecurityPrefilterSection
        instances={props.instances}
        pipelineBusy={props.pipelineBusy}
        busy={saveMutation.isPending}
        lexicon={state.lexicon}
        stats={state.stats}
        categories={state.categories}
        onToggleInstance={props.onToggleInstance}
        onEditInstance={props.onEditInstance}
        onOpenPipeline={props.onConfigureInPipeline}
        onToggleCategory={handleToggleCategory}
        onManageCategory={setEditingCategory}
      />

      <SecurityPipelineMonitorSection
        instances={props.instances}
        lexicon={state.lexicon}
        stats={state.stats}
        clearingCache={clearCacheMutation.isPending}
        onClearCache={() => clearCacheMutation.mutate()}
        onEditInstance={props.onEditInstance}
        onConfigureInPipeline={props.onConfigureInPipeline}
      />

      <SecurityCategoryDialog
        category={editingCategory}
        saving={saveMutation.isPending}
        onOpenChange={(open) => {
          if (!open) setEditingCategory(null)
        }}
        onSave={handleSaveCategory}
      />
    </div>
  )
}
