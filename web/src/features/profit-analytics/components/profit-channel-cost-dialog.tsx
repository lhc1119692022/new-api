import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { ArrowUpRight } from 'lucide-react'
import {
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { Dialog } from '@/components/dialog'
import { ErrorState } from '@/components/error-state'
import { LoadingState } from '@/components/loading-state'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { getChannel, getGroups, updateChannel } from '@/features/channels/api'
import { ChannelCosts } from '@/features/channels/components/drawers/channel-costs'
import {
  MAX_UPSTREAM_GROUP_RATIO,
  parseModelsString,
} from '@/features/channels/lib'
import { channelsQueryKeys } from '@/features/channels/lib/channel-actions'
import {
  channelCostPayload,
  usesChannelRatio,
  validChannelCostRule,
} from '@/features/channels/lib/channel-cost'
import type { Channel, ChannelProfitCost } from '@/features/channels/types'
import { handleServerError } from '@/lib/handle-server-error'
import { requireServerSuccess } from '@/lib/server-error-message'

import { formatEditableDecimal } from '../lib/cost-calc'

export interface ProfitChannelCostTarget {
  id: number
  name?: string
  pendingModels?: string[]
}

interface ProfitChannelCostDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  channelId: number | null
  channelName?: string
  pendingModels?: string[]
  onSaved?: () => void
}

function parseSettingsRecord(raw?: string | null): Record<string, unknown> {
  if (!raw?.trim()) return {}
  try {
    const parsed = JSON.parse(raw)
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {}
  } catch {
    return {}
  }
}

export function ProfitChannelCostDialog(props: ProfitChannelCostDialogProps) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const formId = useId()
  const ratioInputId = useId()
  const syncedIdRef = useRef<number | null>(null)

  const channelQuery = useQuery({
    queryKey: channelsQueryKeys.detail(props.channelId ?? 0),
    queryFn: async () =>
      requireServerSuccess(await getChannel(props.channelId ?? 0)),
    enabled: props.open && props.channelId !== null && props.channelId > 0,
    refetchOnWindowFocus: false,
    retry: false,
  })
  const groupsQuery = useQuery({
    queryKey: ['channels', 'groups'],
    queryFn: async () => requireServerSuccess(await getGroups()),
    enabled: props.open,
    staleTime: 5 * 60 * 1000,
    retry: false,
  })

  const channel = channelQuery.data?.data
  const [ratioInput, setRatioInput] = useState('')
  const [draft, setDraft] = useState<ChannelProfitCost | undefined>(undefined)
  const [ratioError, setRatioError] = useState<string | undefined>(undefined)
  const [showErrors, setShowErrors] = useState(false)

  useEffect(() => {
    if (!props.open) {
      syncedIdRef.current = null
      return
    }
    if (!channel || syncedIdRef.current === channel.id) return
    syncedIdRef.current = channel.id
    const settings = parseSettingsRecord(channel.setting)
    const rawRatio = settings.upstream_group_ratio
    setRatioInput(
      typeof rawRatio === 'number' && Number.isFinite(rawRatio)
        ? formatEditableDecimal(rawRatio)
        : ''
    )
    setDraft(
      channel.profit_cost
        ? {
            default_rule: { ...channel.profit_cost.default_rule },
            overrides: [...channel.profit_cost.overrides],
          }
        : undefined
    )
    setRatioError(undefined)
    setShowErrors(false)
  }, [props.open, channel])

  const saveMutation = useMutation({
    mutationFn: async (input: { id: number; payload: Partial<Channel> }) =>
      requireServerSuccess(await updateChannel(input.id, input.payload)),
    onSuccess: async (_data, variables) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['profit-analytics'] }),
        queryClient.invalidateQueries({ queryKey: ['site-overview'] }),
        queryClient.invalidateQueries({
          queryKey: channelsQueryKeys.detail(variables.id),
        }),
        queryClient.invalidateQueries({ queryKey: channelsQueryKeys.lists() }),
      ])
      toast.success(t('Channel cost configuration updated'))
      props.onSaved?.()
      props.onOpenChange(false)
    },
    onError: (error) => {
      handleServerError(error)
    },
  })

  const trimmedRatio = ratioInput.trim()
  const numericRatio = Number(trimmedRatio)
  const parsedRatio =
    trimmedRatio !== '' &&
    Number.isFinite(numericRatio) &&
    numericRatio >= 0 &&
    numericRatio <= MAX_UPSTREAM_GROUP_RATIO
      ? numericRatio
      : undefined

  const channelGroups = (channel?.group ?? '')
    .split(',')
    .map((group) => group.trim())
    .filter(Boolean)

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!channel || saveMutation.isPending) return

    const settings = parseSettingsRecord(channel.setting)
    const savedRatio =
      typeof settings.upstream_group_ratio === 'number' &&
      Number.isFinite(settings.upstream_group_ratio)
        ? settings.upstream_group_ratio
        : undefined
    const activeRule = draft?.default_rule ?? channel.profit_cost?.default_rule
    const activeOverrides =
      draft?.overrides ?? channel.profit_cost?.overrides ?? []

    if (trimmedRatio !== '' && parsedRatio === undefined) {
      setRatioError(
        t('Upstream group ratio must be a number between 0 and 10000')
      )
      return
    }
    if (
      trimmedRatio === '' &&
      usesChannelRatio(activeRule, true) &&
      !settings.task_plugin_key &&
      (savedRatio !== undefined || activeOverrides.length === 0)
    ) {
      setRatioError(t('Upstream group ratio is required'))
      return
    }
    setRatioError(undefined)

    const validCost =
      !draft ||
      (validChannelCostRule(draft.default_rule, true) &&
        draft.overrides.every((item) => validChannelCostRule(item)))
    if (!validCost) {
      setShowErrors(true)
      return
    }

    const ratioChanged = parsedRatio !== savedRatio
    let nextSetting: string | undefined
    if (ratioChanged) {
      const nextSettings = { ...settings }
      if (parsedRatio !== undefined) {
        nextSettings.upstream_group_ratio = parsedRatio
      } else {
        delete nextSettings.upstream_group_ratio
      }
      delete nextSettings.upstream_group_name
      nextSetting = JSON.stringify(nextSettings)
    }

    const profitCost = channelCostPayload(draft, channel.profit_cost)
    if (nextSetting === undefined && !profitCost) {
      props.onOpenChange(false)
      return
    }

    const payload: Partial<Channel> = {
      type: channel.type,
    }
    if (channel.base_url) payload.base_url = channel.base_url
    if (channel.other) payload.other = channel.other
    if (channel.settings && channel.settings !== '{}') {
      payload.settings = channel.settings
    }
    if (nextSetting !== undefined) payload.setting = nextSetting
    if (profitCost) payload.profit_cost = profitCost

    saveMutation.mutate({ id: channel.id, payload })
  }

  const title =
    channel?.name ||
    props.channelName ||
    (props.channelId ? `#${props.channelId}` : t('Edit cost'))

  let dialogBody: ReactNode
  if (channelQuery.isLoading) {
    dialogBody = <LoadingState />
  } else if (channelQuery.isError || !channel) {
    dialogBody = (
      <ErrorState
        title={t('Failed to load channel configuration')}
        onRetry={() => void channelQuery.refetch()}
      />
    )
  } else {
    dialogBody = (
      <form id={formId} className='space-y-4' onSubmit={handleSubmit}>
        <div className='space-y-1.5'>
          <Label htmlFor={ratioInputId}>{t('Upstream Group Ratio')}</Label>
          <Input
            id={ratioInputId}
            type='number'
            min={0}
            max={MAX_UPSTREAM_GROUP_RATIO}
            step='any'
            className='max-w-xs'
            placeholder={t('Required, e.g. 1 or 0.7')}
            disabled={saveMutation.isPending}
            aria-invalid={Boolean(ratioError)}
            value={ratioInput}
            onChange={(event) => {
              setRatioInput(event.target.value)
              if (ratioError) setRatioError(undefined)
            }}
          />
          <p className='text-muted-foreground text-xs'>
            {t('Applies only to token and ratio-based costs.')}
          </p>
          {ratioError && (
            <p className='text-destructive text-xs'>{ratioError}</p>
          )}
        </div>
        <ChannelCosts
          key={channel.id}
          channelId={channel.id}
          saved={channel.profit_cost}
          sourceChanged={
            parsedRatio !==
            parseSettingsRecord(channel.setting).upstream_group_ratio
          }
          draft={draft}
          models={parseModelsString(channel.models ?? '')}
          prioritizedModels={props.pendingModels}
          groups={channelGroups.length ? channelGroups : ['default']}
          sellingRatios={groupsQuery.data?.group_ratio}
          channelRatio={parsedRatio}
          showErrors={showErrors}
          disabled={saveMutation.isPending}
          onChange={(next) => {
            setDraft(next)
            if (ratioError) setRatioError(undefined)
          }}
        />
      </form>
    )
  }

  return (
    <Dialog
      open={props.open}
      onOpenChange={(open) => {
        if (!open && saveMutation.isPending) return
        props.onOpenChange(open)
      }}
      contentClassName='sm:max-w-2xl'
      title={title}
      description={
        <span className='flex flex-wrap items-center justify-between gap-2'>
          <span>
            {props.channelId != null ? `#${props.channelId}` : ''}
            {channel?.group ? ` · ${channel.group}` : ''}
          </span>
          {props.channelId != null && (
            <Link
              to='/channels'
              search={{ channel_id: props.channelId }}
              className='text-primary inline-flex items-center gap-1 text-xs font-medium hover:underline'
            >
              {t('Open full channel settings')}
              <ArrowUpRight className='size-3.5' aria-hidden='true' />
            </Link>
          )}
        </span>
      }
      footer={
        <>
          <Button
            type='button'
            variant='outline'
            onClick={() => props.onOpenChange(false)}
            disabled={saveMutation.isPending}
          >
            {t('Cancel')}
          </Button>
          <Button
            type='submit'
            form={formId}
            disabled={saveMutation.isPending || !channel}
          >
            {saveMutation.isPending ? t('Saving...') : t('Save settings')}
          </Button>
        </>
      }
    >
      {dialogBody}
    </Dialog>
  )
}
