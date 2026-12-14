import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { RefreshCw } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { Button } from '@/components/ui/button'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import { api } from '@/lib/api'
import { requireServerSuccess } from '@/lib/server-error-message'

import { channelsQueryKeys } from '../lib/channel-actions'

interface PriceSyncResult {
  synced_models: number
  synced_channels: number
  total_channels: number
  missing_models: number
  failed_channels: number
  channels: {
    channel_id: number
    channel_name: string
    status: 'synced' | 'partial' | 'unsupported' | 'failed'
    missing: string[]
  }[]
}

export function ChannelPriceSync() {
  const { t } = useTranslation()
  const client = useQueryClient()
  const [open, setOpen] = useState(false)
  const sync = useMutation({
    mutationFn: async () => {
      const response = await api.post<{
        success: boolean
        message: string
        data: PriceSyncResult
      }>('/api/option/profit_analytics/sync_prices', {}, { timeout: 45000 })
      return requireServerSuccess(response.data).data
    },
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: channelsQueryKeys.details() })
      void client.invalidateQueries({ queryKey: ['profit-analytics'] })
      void client.invalidateQueries({ queryKey: ['site-overview'] })
      setOpen(true)
    },
    onError: () => toast.error(t('Failed to sync upstream prices')),
  })
  const result = sync.data
  const review = result?.channels.filter(
    (ch) => ch.missing?.length || ch.status === 'failed'
  )
  return (
    <>
      <Button
        type='button'
        variant='outline'
        size='sm'
        disabled={sync.isPending}
        onClick={() => sync.mutate()}
      >
        <RefreshCw className={sync.isPending ? 'animate-spin' : undefined} />
        {sync.isPending ? t('Syncing prices…') : t('Sync upstream prices')}
      </Button>
      {result && (
        <Sheet open={open} onOpenChange={setOpen}>
          <SheetContent className='w-full overflow-y-auto sm:max-w-lg'>
            <SheetHeader>
              <SheetTitle>{t('Upstream price sync')}</SheetTitle>
              <SheetDescription>
                {t(
                  'Synced {{models}} model prices across {{synced}} of {{total}} enabled channels. Manual rules take priority.',
                  {
                    models: result.synced_models,
                    synced: result.synced_channels,
                    total: result.total_channels,
                  }
                )}
              </SheetDescription>
            </SheetHeader>
            <div className='px-4 pb-6'>
              <p className='text-sm font-medium'>
                {t(
                  '{{missing}} models need prices · {{failed}} channel lookups failed',
                  {
                    missing: result.missing_models,
                    failed: result.failed_channels,
                  }
                )}
              </p>
              {review?.map((channel) => (
                <div
                  key={channel.channel_id}
                  className='mt-3 space-y-1 border-t pt-3'
                >
                  <Link
                    to='/channels'
                    search={{ channel_id: channel.channel_id }}
                    onClick={() => setOpen(false)}
                    className='text-primary text-sm font-medium hover:underline'
                  >
                    {channel.channel_name} #{channel.channel_id}
                  </Link>
                  {channel.status === 'failed' && (
                    <p className='text-destructive text-xs'>
                      {t('Price lookup failed')}
                    </p>
                  )}
                  <p className='text-muted-foreground text-xs leading-5 wrap-anywhere'>
                    {channel.missing?.join(', ')}
                  </p>
                </div>
              ))}
            </div>
          </SheetContent>
        </Sheet>
      )}
    </>
  )
}
