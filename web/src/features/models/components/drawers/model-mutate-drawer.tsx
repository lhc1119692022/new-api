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
import { zodResolver } from '@hookform/resolvers/zod'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Plus } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useForm } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { ConfirmDialog } from '@/components/confirm-dialog'
import {
  SideDrawerSection,
  sideDrawerContentClassName,
  sideDrawerFooterClassName,
  sideDrawerFormClassName,
  sideDrawerHeaderClassName,
  sideDrawerSwitchItemClassName,
} from '@/components/drawer-layout'
import { ErrorState } from '@/components/error-state'
import { LoadingState } from '@/components/loading-state'
import { LobeIconField } from '@/components/lobe-icon-field'
import { TagInput } from '@/components/tag-input'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Combobox } from '@/components/ui/combobox'
import {
  Form,
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@/components/ui/form'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import { Switch } from '@/components/ui/switch'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Textarea } from '@/components/ui/textarea'
import {
  getModelPricing,
  invalidateModelPricing,
  saveModelPricing,
  useCanEditModelPricing,
  useModelPricing,
} from '@/features/model-pricing/api'
import { ModelPricingPanel } from '@/features/model-pricing/model-pricing-panel'
import { extractCopyableModelPricing } from '@/features/model-pricing/pricing'
import { getLobeIcon } from '@/lib/lobe-icon'
import { resolveModelProvider } from '@/lib/model-provider'
import {
  requireServerSuccess,
  createServerError,
  getServerErrorMessage,
} from '@/lib/server-error-message'
import { invalidatePublishedStatusQueries } from '@/lib/status-query'

import {
  createModel,
  createVendor,
  updateModel,
  getModel,
  getVendors,
} from '../../api'
import { getNameRuleOptions } from '../../constants'
import { modelsQueryKeys, vendorsQueryKeys } from '../../lib'
import {
  buildDuplicateModelName,
  modelFormSchema,
  MODEL_FORM_DEFAULT_VALUES,
  transformModelToDuplicateDefaults,
  transformModelToFormDefaults,
  transformFormDataToModelPayload,
  type ModelFormValues,
} from '../../lib/model-form'
import type { Model, Vendor } from '../../types'
import { invalidateVendorData } from '../../vendor-api'
import { QuickVendorCreateDialog } from '../dialogs/quick-vendor-create-dialog'
import { ModelConnections } from '../model-connections'
import { ModelEndpointsEditor } from '../model-endpoints-editor'
import { ModelTaskCapabilityField } from '../model-task-capability-field'
import { ModelVideoConstraintsField } from '../model-video-constraints-field'

export function ModelMutateDrawer(props: {
  open: boolean
  onOpenChange: (open: boolean) => void
  currentRow?: Model | null
  initialSection?: 'metadata' | 'pricing'
  mode?: 'default' | 'duplicate'
}) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const canEditPricing = useCanEditModelPricing()
  const [createdModel, setCreatedModel] = useState<{
    source: Model | null | undefined
    model: Model
  } | null>(null)
  const createdModelForSource =
    createdModel && createdModel.source === props.currentRow
      ? createdModel.model
      : null
  const isDuplicating =
    props.mode === 'duplicate' &&
    Boolean(props.currentRow) &&
    !createdModelForSource
  const sourceRow = isDuplicating ? props.currentRow : null
  let currentRow: Model | null | undefined = props.currentRow
  if (createdModelForSource) {
    currentRow = createdModelForSource
  } else if (isDuplicating) {
    currentRow = null
  }
  const isEditing = Boolean(currentRow?.id)
  const hasModelName = Boolean(currentRow?.model_name)
  const detailId = currentRow?.id ?? sourceRow?.id ?? 0
  const isLoadingDetail = isEditing || (isDuplicating && Boolean(sourceRow?.id))
  const [section, setSection] = useState<string>(
    props.initialSection ?? 'metadata'
  )
  const [pricingName, setPricingName] = useState('')
  const [pricingVisited, setPricingVisited] = useState(
    props.initialSection === 'pricing'
  )
  const [pricingDirty, setPricingDirty] = useState(false)
  const [pendingPricingName, setPendingPricingName] = useState<string | null>(
    null
  )
  const [copyPricing, setCopyPricing] = useState(true)
  const [closeConfirm, setCloseConfirm] = useState(false)
  const [vendorDialogOpen, setVendorDialogOpen] = useState(false)
  const loadedKey = useRef('')
  const form = useForm({
    resolver: zodResolver(modelFormSchema),
    defaultValues: MODEL_FORM_DEFAULT_VALUES,
  })
  const vendorsQuery = useQuery({
    queryKey: vendorsQueryKeys.list(),
    queryFn: async () =>
      requireServerSuccess(await getVendors({ page_size: 1000 })),
    enabled: props.open,
  })
  const vendors = vendorsQuery.data?.data?.items ?? []
  const selectedVendor = vendors.find(
    (vendor) => vendor.id === form.watch('vendor_id')
  )
  const watchedModelName = form.watch('model_name')
  const watchedNameRule = form.watch('name_rule')
  const suggestedProvider = watchedModelName
    ? resolveModelProvider(watchedModelName)
    : null
  const matchingSavedVendor = suggestedProvider
    ? vendors.find(
        (vendor) =>
          vendor.name.trim().toLowerCase() ===
          suggestedProvider.name.trim().toLowerCase()
      )
    : undefined
  const quickCreateVendor = useMutation({
    mutationFn: async (preset: { name: string; icon: string }) => {
      const response = await createVendor({
        name: preset.name,
        icon: preset.icon,
      })
      if (!response.success || !response.data) {
        throw createServerError(response, t('Operation failed'))
      }
      return response.data
    },
    onSuccess: async (vendor) => {
      await invalidateVendorData(queryClient)
      form.setValue('vendor_id', vendor.id, { shouldDirty: true })
      toast.success(t('Vendor created successfully'))
    },
    onError: (error) => {
      toast.error(getServerErrorMessage(error, t('Operation failed')))
    },
  })
  const modelQuery = useQuery({
    queryKey: modelsQueryKeys.detail(detailId),
    queryFn: async () => {
      if (!detailId) throw new Error(t('Model ID is required'))
      const response = await getModel(detailId)
      if (!response.success || !response.data) {
        throw createServerError(response, t('Failed to load model'))
      }
      return response.data
    },
    enabled: props.open && isLoadingDetail,
  })
  const savedModel = isDuplicating ? null : (modelQuery.data ?? currentRow)
  const sourceDetail =
    isDuplicating && sourceRow?.id ? modelQuery.data : sourceRow
  const canCopySourcePricing =
    isDuplicating &&
    canEditPricing &&
    Boolean(sourceRow?.model_name) &&
    (sourceDetail?.name_rule ?? sourceRow?.name_rule ?? 0) === 0
  const sourcePricingQuery = useModelPricing(
    sourceRow?.model_name ? [sourceRow.model_name] : [],
    props.open && canCopySourcePricing
  )
  const sourcePricingEntry = sourcePricingQuery.data?.entries.find(
    (item) => item.model_name === sourceRow?.model_name
  )
  const copyablePricing = useMemo(
    () =>
      sourcePricingEntry
        ? extractCopyableModelPricing(sourcePricingEntry)
        : null,
    [sourcePricingEntry]
  )

  useEffect(() => {
    if (!props.open) return
    const nextSection =
      props.mode === 'duplicate'
        ? 'metadata'
        : (props.initialSection ?? 'metadata')
    setSection(nextSection)
    setPricingVisited(nextSection === 'pricing')
    setPricingName('')
    setPricingDirty(false)
    setPendingPricingName(null)
    setCopyPricing(true)
    setCloseConfirm(false)
    setVendorDialogOpen(false)
  }, [
    props.open,
    props.mode,
    props.initialSection,
    props.currentRow?.id,
    props.currentRow?.model_name,
  ])

  useEffect(() => {
    if (!props.open) {
      form.reset(MODEL_FORM_DEFAULT_VALUES)
      setCreatedModel(null)
      loadedKey.current = ''
      return
    }
    let key = `channel:${currentRow?.model_name ?? ''}`
    if (isDuplicating) {
      key = `duplicate:${sourceRow?.id ?? 0}:${sourceRow?.model_name ?? ''}`
    } else if (currentRow?.id) {
      key = `metadata:${currentRow.id}`
    }
    if (loadedKey.current === key || (isLoadingDetail && !modelQuery.data)) {
      return
    }
    if (isDuplicating) {
      form.reset(
        sourceRow?.id && modelQuery.data
          ? transformModelToDuplicateDefaults(modelQuery.data)
          : {
              ...MODEL_FORM_DEFAULT_VALUES,
              model_name: buildDuplicateModelName(sourceRow?.model_name ?? ''),
            }
      )
    } else {
      form.reset(
        isEditing && modelQuery.data
          ? transformModelToFormDefaults(modelQuery.data)
          : {
              ...MODEL_FORM_DEFAULT_VALUES,
              model_name: currentRow?.model_name ?? '',
            }
      )
    }
    loadedKey.current = key
  }, [
    props.open,
    isDuplicating,
    sourceRow,
    currentRow,
    isEditing,
    isLoadingDetail,
    modelQuery.data,
    form,
  ])

  const save = useMutation({
    meta: { errorToast: false },
    onMutate: () => form.clearErrors('root.server'),
    mutationFn: async ({
      values,
      openPricingAfter = false,
    }: {
      values: ModelFormValues
      openPricingAfter?: boolean
    }) => {
      if (pricingDirty && values.model_name !== currentRow?.model_name) {
        throw new Error(
          t('Save or discard pricing changes before renaming metadata.')
        )
      }
      const payload = transformFormDataToModelPayload(values)
      const response =
        isDuplicating || !currentRow?.id
          ? await createModel({ ...payload, id: undefined })
          : await updateModel({ ...payload, id: currentRow.id })
      if (!response.success) {
        throw createServerError(response, t('Operation failed'))
      }
      const createdModelName =
        response.data?.model_name || payload.model_name || ''
      const shouldCopyPricing =
        isDuplicating &&
        canCopySourcePricing &&
        copyPricing &&
        values.name_rule === 0 &&
        copyablePricing !== null &&
        Boolean(createdModelName)
      let pricingCopied = false
      let pricingError: unknown = null
      if (shouldCopyPricing && copyablePricing) {
        try {
          const targetSnapshot = await getModelPricing([createdModelName])
          const targetEntry = targetSnapshot.entries.find(
            (item) => item.model_name === createdModelName
          )
          await saveModelPricing([
            {
              model_name: createdModelName,
              expected_version:
                targetEntry?.version ?? targetSnapshot.empty_version,
              pricing: copyablePricing,
            },
          ])
          pricingCopied = true
        } catch (error) {
          pricingError = error
        }
      }
      return {
        response,
        wasDuplicate: isDuplicating,
        openPricingAfter,
        pricingCopied,
        pricingError,
      }
    },
    onSuccess: async ({
      response,
      wasDuplicate,
      openPricingAfter,
      pricingCopied,
      pricingError,
    }) => {
      form.reset(
        response.data
          ? transformModelToFormDefaults(response.data)
          : form.getValues()
      )
      if (response.data?.id) {
        loadedKey.current = `metadata:${response.data.id}`
        if (wasDuplicate || !currentRow?.id) {
          setCreatedModel({ source: props.currentRow, model: response.data })
        }
        queryClient.setQueryData(
          modelsQueryKeys.detail(response.data.id),
          response.data
        )
      }
      const invalidations: Promise<unknown>[] = [
        queryClient.invalidateQueries({ queryKey: modelsQueryKeys.all }),
        queryClient.invalidateQueries({ queryKey: ['pricing'] }),
        queryClient.invalidateQueries({ queryKey: vendorsQueryKeys.all }),
        queryClient.invalidateQueries({ queryKey: ['channel_models'] }),
      ]
      if (pricingCopied) {
        invalidations.push(invalidateModelPricing(queryClient))
      }
      await Promise.all(invalidations)
      invalidatePublishedStatusQueries(queryClient)
      if (wasDuplicate) {
        if (pricingError) {
          toast.error(
            t(
              'Model metadata was created, but copying pricing failed: {{error}}',
              {
                error: getServerErrorMessage(
                  pricingError,
                  t('Operation failed')
                ),
              }
            )
          )
          if (response.data?.id) {
            setSection('pricing')
            setPricingVisited(true)
            return
          }
          props.onOpenChange(false)
          return
        }
        toast.success(
          pricingCopied
            ? t('Model copy created with pricing')
            : t('Model copy created')
        )
        if (openPricingAfter && response.data?.id) {
          setSection('pricing')
          setPricingVisited(true)
          return
        }
        props.onOpenChange(false)
        return
      }
      toast.success(t('Model metadata saved'))
      if (!pricingDirty) props.onOpenChange(false)
    },
    onError: (error) => {
      form.setError('root.server', {
        message: getServerErrorMessage(error, t('Operation failed')),
      })
    },
  })
  const isSubmitting = save.isPending
  const waitingForSourcePricing =
    isDuplicating &&
    canCopySourcePricing &&
    copyPricing &&
    watchedNameRule === 0 &&
    sourcePricingQuery.isPending
  const canSubmit =
    !isSubmitting &&
    !modelQuery.isError &&
    !(isLoadingDetail && modelQuery.isPending) &&
    !waitingForSourcePricing
  const submitForm = (openPricingAfter: boolean) =>
    form.handleSubmit((values) => save.mutate({ values, openPricingAfter }))
  const metadataDirty = form.formState.isDirty
  let drawerTitle = t('Create Model')
  if (isDuplicating) {
    drawerTitle = t('Create Model Copy')
  } else if (hasModelName && currentRow?.model_name) {
    drawerTitle = currentRow.model_name
  }
  let submitButtonLabel = t('Save metadata')
  if (isSubmitting) {
    submitButtonLabel = t('Saving...')
  } else if (isDuplicating) {
    submitButtonLabel = t('Create Copy')
  }
  let pricingCopyContent = (
    <p className='text-muted-foreground text-sm'>
      {t('Source model has no configured or built-in pricing to copy.')}
    </p>
  )
  if (sourcePricingQuery.isPending) {
    pricingCopyContent = (
      <p className='text-muted-foreground text-sm'>
        {t('Loading source pricing...')}
      </p>
    )
  } else if (sourcePricingQuery.isError) {
    pricingCopyContent = (
      <Alert variant='destructive'>
        <AlertDescription className='flex flex-wrap items-center justify-between gap-2'>
          <span>
            {t('Failed to load source pricing')}:{' '}
            {getServerErrorMessage(
              sourcePricingQuery.error,
              t('Failed to load model pricing')
            )}
          </span>
          <Button
            type='button'
            variant='outline'
            size='sm'
            onClick={() => void sourcePricingQuery.refetch()}
          >
            {t('Retry')}
          </Button>
        </AlertDescription>
      </Alert>
    )
  } else if (copyablePricing) {
    pricingCopyContent = (
      <div className={sideDrawerSwitchItemClassName()}>
        <div className='flex flex-col gap-0.5'>
          <Label
            htmlFor='copy-pricing-switch'
            className='text-base font-medium'
          >
            {t('Copy pricing configuration')}
          </Label>
          <p className='text-muted-foreground text-sm'>
            {watchedNameRule !== 0
              ? t(
                  'Only exact model names support pricing. Matching rules will copy metadata only.'
                )
              : t(
                  'Copy pricing from {{model}} to the new model after saving metadata.',
                  { model: sourceRow?.model_name ?? '' }
                )}
          </p>
        </div>
        <Switch
          id='copy-pricing-switch'
          checked={copyPricing && watchedNameRule === 0}
          disabled={watchedNameRule !== 0}
          onCheckedChange={setCopyPricing}
        />
      </div>
    )
  }
  const close = (open: boolean) => {
    if (!open && isSubmitting) return
    if (!open && (metadataDirty || pricingDirty)) {
      setCloseConfirm(true)
      return
    }
    props.onOpenChange(open)
  }

  return (
    <>
      <Sheet open={props.open} onOpenChange={close}>
        <SheetContent
          className={sideDrawerContentClassName('sm:max-w-[1280px]')}
        >
          <SheetHeader className={sideDrawerHeaderClassName()}>
            <SheetTitle className='pr-6 break-all'>{drawerTitle}</SheetTitle>
            <SheetDescription>
              {isDuplicating
                ? t(
                    'Create a new model based on {{model}}. Adjust the model name and details before saving.',
                    { model: sourceRow?.model_name ?? '' }
                  )
                : t(
                    'Manage metadata, pricing, and channel connections. Each section saves separately.'
                  )}
            </SheetDescription>
          </SheetHeader>
          <Tabs
            value={section}
            onValueChange={(value) => {
              setSection(value)
              if (value === 'pricing') setPricingVisited(true)
            }}
            className='shrink-0 px-4'
          >
            <TabsList className='grid w-full grid-cols-3 group-data-horizontal/tabs:h-auto'>
              <TabsTrigger
                value='metadata'
                className='h-auto min-w-0 whitespace-normal'
              >
                {t('Model metadata')}
              </TabsTrigger>
              <TabsTrigger
                value='pricing'
                disabled={!hasModelName}
                className='h-auto min-w-0 whitespace-normal'
              >
                {t('Pricing')}
              </TabsTrigger>
              <TabsTrigger
                value='connections'
                disabled={!hasModelName}
                className='h-auto min-w-0 whitespace-normal'
              >
                {t('Channels and groups')}
              </TabsTrigger>
            </TabsList>
          </Tabs>
          {props.open && section === 'metadata' && (
            <>
              {modelQuery.isError ? (
                <ErrorState
                  description={modelQuery.error.message}
                  onRetry={() => void modelQuery.refetch()}
                />
              ) : null}
              {isLoadingDetail && modelQuery.isPending && <LoadingState />}
              {!modelQuery.isError &&
                !(isLoadingDetail && modelQuery.isPending) && (
                  <Form {...form}>
                    <form
                      id='model-form'
                      onSubmit={submitForm(false)}
                      className={sideDrawerFormClassName()}
                    >
                      {canCopySourcePricing && (
                        <SideDrawerSection>
                          <h3 className='text-sm font-semibold'>
                            {t('Pricing Copy')}
                          </h3>
                          {pricingCopyContent}
                        </SideDrawerSection>
                      )}

                      {/* Basic Information */}
                      <SideDrawerSection>
                        <h3 className='text-sm font-semibold'>
                          {t('Basic Information')}
                        </h3>

                        <FormField
                          control={form.control}
                          name='model_name'
                          render={({ field }) => (
                            <FormItem>
                              <FormLabel required>{t('Model Name')}</FormLabel>
                              <FormControl>
                                <Input
                                  placeholder={t('gpt-4, claude-3-opus, etc.')}
                                  {...field}
                                />
                              </FormControl>
                              <FormDescription>
                                {t('The unique identifier for this model')}
                                {isEditing &&
                                  form.watch('model_name') !==
                                    currentRow?.model_name && (
                                    <span className='text-warning mt-1 block'>
                                      {t(
                                        'Renaming metadata does not rename channel models or move pricing. Existing prices stay with the original model name.'
                                      )}
                                    </span>
                                  )}
                              </FormDescription>
                              <FormMessage />
                            </FormItem>
                          )}
                        />

                        <FormField
                          control={form.control}
                          name='capability_categories'
                          render={({ field }) => (
                            <ModelTaskCapabilityField
                              value={field.value}
                              onChange={(categories) =>
                                form.setValue(
                                  'capability_categories',
                                  categories,
                                  { shouldDirty: true }
                                )
                              }
                            />
                          )}
                        />

                        <FormField
                          control={form.control}
                          name='video_constraints'
                          render={({ field }) => (
                            <FormItem>
                              <ModelVideoConstraintsField
                                value={field.value}
                                onChange={(constraints) =>
                                  form.setValue(
                                    'video_constraints',
                                    constraints,
                                    {
                                      shouldDirty: true,
                                      shouldValidate:
                                        form.formState.isSubmitted,
                                    }
                                  )
                                }
                              />
                              <FormMessage />
                            </FormItem>
                          )}
                        />

                        <FormField
                          control={form.control}
                          name='description'
                          render={({ field }) => (
                            <FormItem>
                              <FormLabel>{t('Description')}</FormLabel>
                              <FormControl>
                                <Textarea
                                  placeholder={t('Describe this model...')}
                                  rows={3}
                                  {...field}
                                />
                              </FormControl>
                              <FormMessage />
                            </FormItem>
                          )}
                        />

                        <FormField
                          control={form.control}
                          name='icon'
                          render={({ field }) => (
                            <FormItem>
                              <FormLabel>{t('Icon')}</FormLabel>
                              <FormControl>
                                <LobeIconField
                                  key={`${isDuplicating ? `dup-${sourceRow?.id ?? sourceRow?.model_name ?? ''}` : (currentRow?.id ?? 'new')}-${props.open}`}
                                  value={field.value ?? ''}
                                  onChange={field.onChange}
                                  allowInheritance
                                  inheritedIcon={selectedVendor?.icon}
                                  inheritedName={selectedVendor?.name}
                                />
                              </FormControl>
                              <FormMessage />
                            </FormItem>
                          )}
                        />

                        <FormField
                          control={form.control}
                          name='vendor_id'
                          render={({ field }) => (
                            <FormItem>
                              <div className='flex items-center justify-between gap-2'>
                                <FormLabel>{t('Vendor')}</FormLabel>
                                <Button
                                  type='button'
                                  variant='ghost'
                                  size='sm'
                                  className='h-7 px-2 text-xs'
                                  onClick={() => setVendorDialogOpen(true)}
                                >
                                  <Plus className='mr-1 size-3.5' />
                                  {t('Add Vendor')}
                                </Button>
                              </div>
                              <FormControl>
                                <Combobox
                                  options={vendors.map((vendor) => ({
                                    value: String(vendor.id),
                                    label: vendor.name,
                                    icon: vendor.icon
                                      ? getLobeIcon(vendor.icon, 16)
                                      : undefined,
                                  }))}
                                  onValueChange={(value) =>
                                    field.onChange(
                                      value ? Number.parseInt(value) : 0
                                    )
                                  }
                                  value={
                                    field.value ? String(field.value) : null
                                  }
                                  showSelectedIcon
                                  className='w-full'
                                  placeholder={t('Select vendor')}
                                />
                              </FormControl>
                              {!field.value && suggestedProvider && (
                                <div className='flex flex-wrap items-center gap-2 pt-1 text-xs'>
                                  <span className='text-muted-foreground inline-flex items-center gap-1.5'>
                                    {getLobeIcon(suggestedProvider.icon, 14)}
                                    {t('Detected vendor: {{vendor}}', {
                                      vendor: suggestedProvider.name,
                                    })}
                                  </span>
                                  {matchingSavedVendor ? (
                                    <Button
                                      type='button'
                                      variant='outline'
                                      size='sm'
                                      className='h-6 px-2 text-xs'
                                      onClick={() =>
                                        form.setValue(
                                          'vendor_id',
                                          matchingSavedVendor.id,
                                          { shouldDirty: true }
                                        )
                                      }
                                    >
                                      {t('Use {{vendor}}', {
                                        vendor: matchingSavedVendor.name,
                                      })}
                                    </Button>
                                  ) : (
                                    <Button
                                      type='button'
                                      variant='outline'
                                      size='sm'
                                      className='h-6 px-2 text-xs'
                                      disabled={quickCreateVendor.isPending}
                                      onClick={() =>
                                        quickCreateVendor.mutate({
                                          name: suggestedProvider.name,
                                          icon: suggestedProvider.icon,
                                        })
                                      }
                                    >
                                      {t('Create & select {{vendor}}', {
                                        vendor: suggestedProvider.name,
                                      })}
                                    </Button>
                                  )}
                                </div>
                              )}
                              <FormMessage />
                            </FormItem>
                          )}
                        />

                        <FormField
                          control={form.control}
                          name='tags'
                          render={({ field }) => (
                            <FormItem>
                              <FormLabel>{t('Tags')}</FormLabel>
                              <FormControl>
                                <TagInput
                                  value={field.value || []}
                                  onChange={field.onChange}
                                  placeholder={t('Add tags...')}
                                />
                              </FormControl>
                              <FormDescription>
                                {t('Press Enter or comma to add tags')}
                              </FormDescription>
                              <FormMessage />
                            </FormItem>
                          )}
                        />
                      </SideDrawerSection>

                      {/* Matching Configuration */}
                      <SideDrawerSection>
                        <h3 className='text-sm font-semibold'>
                          {t('Matching Rules')}
                        </h3>

                        <FormField
                          control={form.control}
                          name='name_rule'
                          render={({ field }) => (
                            <FormItem>
                              <FormLabel>{t('Name Rule')}</FormLabel>
                              <FormControl>
                                <RadioGroup
                                  onValueChange={(value) =>
                                    field.onChange(Number.parseInt(value))
                                  }
                                  value={String(field.value)}
                                  className='grid grid-cols-2 gap-4'
                                >
                                  {getNameRuleOptions(t).map((option) => (
                                    <div
                                      key={option.value}
                                      className='flex items-center space-x-2'
                                    >
                                      <RadioGroupItem
                                        value={String(option.value)}
                                        id={`rule-${option.value}`}
                                      />
                                      <Label
                                        htmlFor={`rule-${option.value}`}
                                        className='cursor-pointer font-normal'
                                      >
                                        {option.label}
                                      </Label>
                                    </div>
                                  ))}
                                </RadioGroup>
                              </FormControl>
                              <FormDescription>
                                {t(
                                  'Matching rules apply to metadata. Pricing is configured for each concrete model.'
                                )}
                              </FormDescription>
                              <FormMessage />
                            </FormItem>
                          )}
                        />
                      </SideDrawerSection>

                      {/* Endpoints Configuration */}
                      <SideDrawerSection>
                        <h3 className='text-sm font-semibold'>
                          {t('Endpoints')}
                        </h3>

                        <FormField
                          control={form.control}
                          name='endpoints'
                          render={({ field }) => (
                            <FormItem>
                              <FormLabel>
                                {t('Endpoint Configuration')}
                              </FormLabel>
                              <FormControl>
                                <ModelEndpointsEditor
                                  value={field.value || ''}
                                  onChange={field.onChange}
                                />
                              </FormControl>
                              <FormDescription>
                                {t(
                                  'Define API endpoints for this model (JSON format)'
                                )}
                              </FormDescription>
                              <FormMessage />
                            </FormItem>
                          )}
                        />
                      </SideDrawerSection>

                      {/* Status & Sync */}
                      <SideDrawerSection>
                        <h3 className='text-sm font-semibold'>
                          {t('Status & Sync')}
                        </h3>

                        <FormField
                          control={form.control}
                          name='status'
                          render={({ field }) => (
                            <FormItem
                              className={sideDrawerSwitchItemClassName()}
                            >
                              <div className='flex flex-col gap-0.5'>
                                <FormLabel className='text-base'>
                                  {t('Model square visibility')}
                                </FormLabel>
                                <FormDescription>
                                  {t(
                                    'Allow listing when a channel is available and the user has group access. This does not change API access.'
                                  )}
                                </FormDescription>
                              </div>
                              <FormControl>
                                <Switch
                                  checked={field.value}
                                  onCheckedChange={field.onChange}
                                />
                              </FormControl>
                            </FormItem>
                          )}
                        />

                        <FormField
                          control={form.control}
                          name='sync_official'
                          render={({ field }) => (
                            <FormItem
                              className={sideDrawerSwitchItemClassName()}
                            >
                              <div className='flex flex-col gap-0.5'>
                                <FormLabel className='text-base'>
                                  {t('Allow metadata sync')}
                                </FormLabel>
                                <FormDescription>
                                  {t(
                                    'Allows selected fields to be overwritten after a sync preview. No automatic synchronization.'
                                  )}
                                </FormDescription>
                              </div>
                              <FormControl>
                                <Switch
                                  checked={field.value}
                                  onCheckedChange={field.onChange}
                                />
                              </FormControl>
                            </FormItem>
                          )}
                        />

                        <FormField
                          control={form.control}
                          name='image_delivery_mode'
                          render={({ field }) => {
                            const deliveryModeOptions = [
                              {
                                value: 'auto',
                                label: t('Auto (model default)'),
                              },
                              {
                                value: 'sync',
                                label: t('Standard sync (non-stream)'),
                              },
                              {
                                value: 'async',
                                label: t('Async task (submit & poll)'),
                              },
                              {
                                value: 'stream',
                                label: t('Stream keepalive'),
                              },
                            ]
                            return (
                              <FormItem className='flat-section space-y-2'>
                                <FormLabel className='text-base'>
                                  {t(
                                    'Image delivery mode (Playground & Canvas)'
                                  )}
                                </FormLabel>
                                <FormControl>
                                  <Select
                                    value={field.value || 'auto'}
                                    onValueChange={(value) =>
                                      field.onChange(
                                        value === 'auto' || !value ? '' : value
                                      )
                                    }
                                    items={deliveryModeOptions}
                                  >
                                    <SelectTrigger
                                      className='w-full'
                                      aria-label={t(
                                        'Image delivery mode (Playground & Canvas)'
                                      )}
                                    >
                                      <SelectValue />
                                    </SelectTrigger>
                                    <SelectContent>
                                      {deliveryModeOptions.map((item) => (
                                        <SelectItem
                                          key={item.value}
                                          value={item.value}
                                        >
                                          {item.label}
                                        </SelectItem>
                                      ))}
                                    </SelectContent>
                                  </Select>
                                </FormControl>
                                <FormDescription>
                                  {t(
                                    'Controls the default mode in Playground and Canvas and shows a recommendation to users. Does not restrict external API requests.'
                                  )}
                                </FormDescription>
                                <FormMessage />
                              </FormItem>
                            )
                          }}
                        />
                      </SideDrawerSection>
                    </form>
                  </Form>
                )}
              <SheetFooter className={sideDrawerFooterClassName('flex-wrap')}>
                {form.formState.errors.root?.server?.message && (
                  <Alert
                    variant='destructive'
                    className='col-span-2 basis-full'
                  >
                    <AlertDescription className='break-words'>
                      {form.formState.errors.root.server.message}
                    </AlertDescription>
                  </Alert>
                )}
                <Button
                  variant='outline'
                  onClick={() => close(false)}
                  disabled={isSubmitting}
                >
                  {t('Close')}
                </Button>
                {isDuplicating && canEditPricing && watchedNameRule === 0 && (
                  <Button
                    type='button'
                    variant='outline'
                    onClick={submitForm(true)}
                    disabled={!canSubmit}
                  >
                    {t('Create & Edit Pricing')}
                  </Button>
                )}
                <Button
                  form='model-form'
                  type='submit'
                  className={
                    isDuplicating && canEditPricing && watchedNameRule === 0
                      ? 'col-span-2 sm:col-span-1'
                      : undefined
                  }
                  disabled={!canSubmit}
                >
                  {submitButtonLabel}
                </Button>
              </SheetFooter>
            </>
          )}
          {props.open && pricingVisited && savedModel && (
            <div
              className={
                section === 'pricing'
                  ? 'flex min-h-0 flex-1 flex-col'
                  : 'hidden'
              }
            >
              {savedModel.name_rule !== 0 && (
                <div className='space-y-2 p-4'>
                  <p className='text-muted-foreground text-sm'>
                    {t(
                      'Select a concrete model to configure pricing. Metadata matching does not propagate prices.'
                    )}
                  </p>
                  <Combobox
                    value={pricingName}
                    onValueChange={(value) => {
                      if (pricingDirty) {
                        setPendingPricingName(value ?? '')
                        setCloseConfirm(true)
                      } else {
                        setPricingName(value ?? '')
                      }
                    }}
                    options={(savedModel.matched_models ?? []).map((name) => ({
                      value: name,
                      label: name,
                    }))}
                    aria-label={t('Select model')}
                    className='w-full'
                    placeholder={t('Select model')}
                  />
                </div>
              )}
              {(savedModel.name_rule === 0 || pricingName) && (
                <ModelPricingPanel
                  onDirtyChange={setPricingDirty}
                  key={
                    savedModel.name_rule === 0
                      ? savedModel.model_name
                      : pricingName
                  }
                  modelName={
                    savedModel.name_rule === 0
                      ? savedModel.model_name
                      : pricingName
                  }
                />
              )}
            </div>
          )}
          {props.open && section === 'connections' && savedModel && (
            <ModelConnections model={savedModel} />
          )}
        </SheetContent>
      </Sheet>
      <ConfirmDialog
        open={closeConfirm}
        onOpenChange={setCloseConfirm}
        title={t('Discard unsaved changes?')}
        desc={t('Your changes have not been saved.')}
        confirmText={t('Discard changes')}
        handleConfirm={() => {
          setCloseConfirm(false)
          if (pendingPricingName !== null) {
            setPricingName(pendingPricingName)
            setPendingPricingName(null)
            setPricingDirty(false)
          } else {
            props.onOpenChange(false)
          }
        }}
      />
      <QuickVendorCreateDialog
        open={vendorDialogOpen}
        onOpenChange={setVendorDialogOpen}
        initialValues={
          !matchingSavedVendor && suggestedProvider
            ? {
                name: suggestedProvider.name,
                icon: suggestedProvider.icon,
              }
            : null
        }
        onSaved={(vendor: Vendor) => {
          form.setValue('vendor_id', vendor.id, { shouldDirty: true })
        }}
      />
    </>
  )
}
