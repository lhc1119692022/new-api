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
import { Search } from 'lucide-react'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Dialog } from '@/components/dialog'
import { ErrorState } from '@/components/error-state'
import { LoadingState } from '@/components/loading-state'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Field,
  FieldDescription,
  FieldLabel,
} from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Spinner } from '@/components/ui/spinner'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Textarea } from '@/components/ui/textarea'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { toIntlLocale } from '@/i18n/languages'
import { formatNumber } from '@/lib/format'

import { getSecurityCategoryWords } from '../api'
import type {
  SecurityCategoryAction,
  SecurityCategoryConfig,
  SecurityCategoryView,
  SecurityTaskType,
} from '../types'

const TASK_OPTIONS: Array<{ value: SecurityTaskType; labelKey: string }> = [
  { value: 'image', labelKey: 'Image' },
  { value: 'video', labelKey: 'Video' },
  { value: 'text', labelKey: 'Text' },
  { value: 'audio', labelKey: 'Audio' },
]

type SecurityCategoryDialogProps = {
  category: SecurityCategoryView | null
  saving: boolean
  onOpenChange: (open: boolean) => void
  onSave: (updated: SecurityCategoryConfig) => void
}

export function SecurityCategoryDialog(props: SecurityCategoryDialogProps) {
  const { t, i18n } = useTranslation()
  const isZh = (i18n.resolvedLanguage || i18n.language).startsWith('zh')
  const category = props.category
  const title = category
    ? t('Manage category: {{name}}', {
        name: isZh ? category.name : category.name_en,
      })
    : ''
  let description: string | undefined
  if (category) {
    description = isZh ? category.description : category.description_en
  }

  return (
    <Dialog
      open={category !== null}
      onOpenChange={(open) => {
        if (!props.saving) props.onOpenChange(open)
      }}
      title={title}
      description={description}
      contentClassName='sm:max-w-3xl'
    >
      {category && (
        <CategoryDialogBody
          key={category.id}
          category={category}
          saving={props.saving}
          onCancel={() => props.onOpenChange(false)}
          onSave={props.onSave}
        />
      )}
    </Dialog>
  )
}

function CategoryDialogBody(props: {
  category: SecurityCategoryView
  saving: boolean
  onCancel: () => void
  onSave: (updated: SecurityCategoryConfig) => void
}) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const wordsQuery = useQuery({
    queryKey: ['security-guard-category-words', props.category.id],
    queryFn: () => getSecurityCategoryWords(props.category.id),
  })

  const [action, setAction] = useState<SecurityCategoryAction>(
    props.category.action
  )
  const [taskTypes, setTaskTypes] = useState<SecurityTaskType[]>(
    props.category.task_types
  )
  const [customDraft, setCustomDraft] = useState<string | null>(null)
  const [disabledSet, setDisabledSet] = useState<Set<string> | null>(null)
  const [search, setSearch] = useState('')

  const data = wordsQuery.data
  const effectiveCustomText =
    customDraft ?? (data?.custom_words ?? []).join('\n')
  const effectiveDisabled = useMemo(() => {
    if (disabledSet !== null) return disabledSet
    return new Set(
      (data?.disabled_builtin_words ?? []).map((w) => w.toLowerCase())
    )
  }, [disabledSet, data?.disabled_builtin_words])

  const filteredBuiltin = useMemo(() => {
    const words = data?.builtin_words ?? []
    const needle = search.trim().toLowerCase()
    if (!needle) return words
    return words.filter((w) => w.toLowerCase().includes(needle))
  }, [data?.builtin_words, search])

  const toggleBuiltinWord = (word: string, enabled: boolean) => {
    const key = word.toLowerCase()
    const next = new Set(effectiveDisabled)
    if (enabled) next.delete(key)
    else next.add(key)
    setDisabledSet(next)
  }

  const handleSave = () => {
    const customWords = effectiveCustomText
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean)
    const disabledBuiltinWords = (data?.builtin_words ?? []).filter((w) =>
      effectiveDisabled.has(w.toLowerCase())
    )
    props.onSave({
      id: props.category.id,
      enabled: props.category.enabled,
      action,
      task_types: taskTypes,
      custom_words: customWords,
      disabled_builtin_words: disabledBuiltinWords,
    })
  }

  if (wordsQuery.isPending) return <LoadingState />
  if (wordsQuery.isError) {
    return (
      <ErrorState
        description={t('Failed to load category lexicon')}
        onRetry={() => void wordsQuery.refetch()}
      />
    )
  }

  return (
    <div className='space-y-5'>
      <div className='grid grid-cols-1 gap-4 sm:grid-cols-2'>
        <Field>
          <FieldLabel htmlFor='sg-cat-action'>{t('Match action')}</FieldLabel>
          <Select
            value={action}
            disabled={props.saving}
            items={[
              { value: 'block', label: t('Direct block (zero cost)') },
              { value: 'ai_trigger', label: t('Trigger AI review only') },
            ]}
            onValueChange={(value) => {
              if (value === 'block' || value === 'ai_trigger') setAction(value)
            }}
          >
            <SelectTrigger id='sg-cat-action' className='w-full'>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value='block'>
                {t('Direct block (zero cost)')}
              </SelectItem>
              <SelectItem value='ai_trigger'>
                {t('Trigger AI review only')}
              </SelectItem>
            </SelectContent>
          </Select>
          <FieldDescription>
            {t(
              'Direct block stops matching requests immediately; AI trigger sends them to Layer 2 for contextual review.'
            )}
          </FieldDescription>
        </Field>

        <Field>
          <FieldLabel>{t('Applicable task types')}</FieldLabel>
          <ToggleGroup
            multiple
            value={taskTypes}
            disabled={props.saving}
            variant='outline'
            spacing={2}
            className='flex flex-wrap gap-2'
            onValueChange={(next) => setTaskTypes(next as SecurityTaskType[])}
          >
            {TASK_OPTIONS.map((opt) => (
              <ToggleGroupItem
                key={opt.value}
                value={opt.value}
                size='sm'
                className='data-pressed:border-primary/40 data-pressed:bg-primary/10 data-pressed:text-primary rounded-full px-3'
              >
                {t(opt.labelKey)}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
          <FieldDescription>
            {t(
              'Keep political, celebrity and IP strict for image/video while relaxing text chat.'
            )}
          </FieldDescription>
        </Field>
      </div>

      <Tabs defaultValue='custom'>
        <TabsList>
          <TabsTrigger value='custom'>
            {t('Custom terms')} (
            {formatNumber(
              effectiveCustomText
                .split('\n')
                .map((l) => l.trim())
                .filter(Boolean).length,
              locale
            )}
            )
          </TabsTrigger>
          <TabsTrigger value='builtin'>
            {t('Built-in lexicon')} (
            {formatNumber(
              (data?.builtin_words.length ?? 0) - effectiveDisabled.size,
              locale
            )}{' '}
            / {formatNumber(data?.builtin_words.length ?? 0, locale)})
          </TabsTrigger>
        </TabsList>

        <TabsContent value='custom' className='space-y-2 pt-2'>
          <Field>
            <FieldLabel htmlFor='sg-cat-custom'>
              {t('One term per line')}
            </FieldLabel>
            <Textarea
              id='sg-cat-custom'
              rows={8}
              value={effectiveCustomText}
              disabled={props.saving}
              placeholder={t('Add site-specific terms, one per line...')}
              className='font-mono text-xs'
              onChange={(event) => setCustomDraft(event.target.value)}
            />
            <FieldDescription>
              {t(
                'Custom terms are stored separately from the built-in lexicon and persist across upgrades.'
              )}
            </FieldDescription>
          </Field>
        </TabsContent>

        <TabsContent value='builtin' className='space-y-3 pt-2'>
          <div className='relative'>
            <Search
              aria-hidden='true'
              className='text-muted-foreground absolute top-1/2 left-2.5 size-4 -translate-y-1/2'
            />
            <Input
              value={search}
              placeholder={t('Filter built-in terms...')}
              className='pl-8'
              onChange={(event) => setSearch(event.target.value)}
            />
          </div>
          <div className='max-h-72 overflow-y-auto rounded-lg border p-3'>
            <div className='grid grid-cols-1 gap-2 sm:grid-cols-2 md:grid-cols-3'>
              {filteredBuiltin.map((word) => {
                const enabled = !effectiveDisabled.has(word.toLowerCase())
                return (
                  <label
                    key={word}
                    className='hover:bg-muted/60 flex cursor-pointer items-center gap-2 rounded-md px-2 py-1 text-xs'
                  >
                    <Checkbox
                      checked={enabled}
                      disabled={props.saving}
                      onCheckedChange={(checked) =>
                        toggleBuiltinWord(word, checked === true)
                      }
                    />
                    <span
                      className={
                        enabled ? 'truncate' : 'text-muted-foreground truncate line-through'
                      }
                    >
                      {word}
                    </span>
                  </label>
                )
              })}
            </div>
            {filteredBuiltin.length === 0 && (
              <p className='text-muted-foreground py-6 text-center text-xs'>
                {t('No matching terms found')}
              </p>
            )}
          </div>
        </TabsContent>
      </Tabs>

      <div className='flex items-center justify-between gap-2 border-t pt-3'>
        <Badge variant='outline' className='font-mono text-[11px]'>
          {props.category.code}
        </Badge>
        <div className='flex gap-2'>
          <Button
            type='button'
            variant='outline'
            disabled={props.saving}
            onClick={props.onCancel}
          >
            {t('Cancel')}
          </Button>
          <Button type='button' disabled={props.saving} onClick={handleSave}>
            {props.saving && <Spinner aria-hidden='true' />}
            {t('Save category')}
          </Button>
        </div>
      </div>
    </div>
  )
}
