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
import { handleServerError } from '@/lib/handle-server-error'
import { getServerErrorMessage } from '@/lib/server-error-message'

import {
  clearSecurityGuardCache,
  getSecurityGuardState,
  SECURITY_GUARD_STATE_KEY,
  syncSecurityGuardLexicon,
  testSecurityGuardAI,
  updateSecurityGuardConfig,
} from '../api'
import type {
  SecurityAIReviewConfig,
  SecurityCategoryConfig,
  SecurityCategoryView,
  SecurityGuardConfig,
  SecurityGuardState,
  SecurityGuardTestResult,
  SecurityTaskPolicy,
} from '../types'
import { SecurityAIReviewSection } from './security-ai-review-section'
import { SecurityCategoryDialog } from './security-category-dialog'
import { SecurityPrefilterSection } from './security-prefilter-section'
import { SecurityTaskPolicySection } from './security-task-policy-section'

export function SecurityGuardConsole() {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const [editingCategory, setEditingCategory] =
    useState<SecurityCategoryView | null>(null)
  const [testResult, setTestResult] = useState<SecurityGuardTestResult | null>(
    null
  )

  const stateQuery = useQuery({
    queryKey: SECURITY_GUARD_STATE_KEY,
    queryFn: getSecurityGuardState,
    meta: { errorToast: false },
  })

  const applyState = (next: SecurityGuardState) => {
    queryClient.setQueryData(SECURITY_GUARD_STATE_KEY, next)
  }

  const saveMutation = useMutation({
    mutationFn: (vars: {
      config: SecurityGuardConfig
      autoSyncLexicon?: boolean
      successKey: string
    }) =>
      updateSecurityGuardConfig(vars.config, {
        autoSyncLexicon: vars.autoSyncLexicon,
      }),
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

  const syncMutation = useMutation({
    mutationFn: syncSecurityGuardLexicon,
    onSuccess: (next) => {
      applyState(next)
      toast.success(t('Lexicon synced to AI reviewer'))
    },
    onError: (error) => {
      handleServerError(error, t('Failed to sync lexicon'))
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

  const testMutation = useMutation({
    mutationFn: testSecurityGuardAI,
    onSuccess: (result) => {
      setTestResult(result)
      toast.success(t('AI reviewer connection succeeded'))
    },
    onError: (error) => {
      setTestResult(null)
      handleServerError(error, t('AI reviewer connection failed'))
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

  const handleToggleMaster = (enabled: boolean) => {
    saveMutation.mutate({
      config: { ...config, prefilter: { ...config.prefilter, enabled } },
      successKey: enabled ? 'Prefilter enabled' : 'Prefilter disabled',
    })
  }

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

  const handleSaveTaskPolicies = (taskPolicies: SecurityTaskPolicy[]) => {
    saveMutation.mutate({
      config: { ...config, task_policies: taskPolicies },
      successKey: 'Task type policies saved',
    })
  }

  const handleToggleAI = (enabled: boolean) => {
    saveMutation.mutate({
      config: { ...config, ai_review: { ...config.ai_review, enabled } },
      successKey: enabled ? 'AI review enabled' : 'AI review disabled',
    })
  }

  const handleSaveAI = (aiReview: SecurityAIReviewConfig) => {
    saveMutation.mutate({
      config: { ...config, ai_review: aiReview },
      successKey: 'AI review configuration saved',
    })
  }

  const handleTestAI = (candidate: SecurityAIReviewConfig) => {
    testMutation.mutate({ ...config, ai_review: candidate })
  }

  return (
    <div className='space-y-4'>
      <SecurityPrefilterSection
        enabled={config.prefilter.enabled}
        busy={saveMutation.isPending}
        lexicon={state.lexicon}
        stats={state.stats}
        categories={state.categories}
        onToggleMaster={handleToggleMaster}
        onToggleCategory={handleToggleCategory}
        onManageCategory={setEditingCategory}
      />

      <SecurityTaskPolicySection
        policies={config.task_policies}
        saving={saveMutation.isPending}
        onSave={handleSaveTaskPolicies}
      />

      <SecurityAIReviewSection
        aiConfig={config.ai_review}
        lexicon={state.lexicon}
        lexiconSync={config.lexicon_sync}
        stats={state.stats}
        saving={saveMutation.isPending}
        syncing={syncMutation.isPending}
        clearingCache={clearCacheMutation.isPending}
        testing={testMutation.isPending}
        testResult={testResult}
        onToggleEnabled={handleToggleAI}
        onSaveAI={handleSaveAI}
        onSyncLexicon={() => syncMutation.mutate()}
        onClearCache={() => clearCacheMutation.mutate()}
        onTestAI={handleTestAI}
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
