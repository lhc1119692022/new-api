import { Link } from '@tanstack/react-router'
import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { Button } from '@/components/ui/button'

import type { BillingKeySummary } from '../hooks/use-billing-keys'
import {
  listPendingImageTasks,
  loadPendingImageTasks,
  savePendingImageTasks,
} from '../lib/storage/storage'

export function ImageTaskReceipt(props: {
  taskId: string
  children: ReactNode
  onRemove: () => void
}) {
  const { t } = useTranslation()
  const [confirm, setConfirm] = useState(false)
  return (
    <div className='flex min-w-0 flex-wrap items-center gap-2 text-sm'>
      <span className='break-all' role='status'>
        {t('Task ID:')} {props.taskId}
      </span>
      {props.children}
      <Link
        to='/usage-logs/$section'
        params={{ section: 'task' }}
        search={{ filter: props.taskId }}
      >
        {t('Task logs')}
      </Link>
      <Button
        type='button'
        size='sm'
        variant='ghost'
        onClick={() => setConfirm(true)}
      >
        {t('Remove local record')}
      </Button>
      <ConfirmDialog
        open={confirm}
        onOpenChange={setConfirm}
        title={t('Remove local record')}
        desc={
          <div className='grid gap-2'>
            <span className='break-all'>
              {t('Task ID:')} {props.taskId}
            </span>
            <span>
              {t(
                'Removing this record from this tab does not cancel the server task or reverse any charges.'
              )}
            </span>
          </div>
        }
        confirmText={t('Remove')}
        destructive
        handleConfirm={() => {
          setConfirm(false)
          props.onRemove()
        }}
      />
    </div>
  )
}

export function SavedImageTasks(props: {
  owner: number
  activeSession: string | null
  eligibleKeys: BillingKeySummary[]
  loadingKeys: boolean
  busy: boolean
  onRestore: (model: string, keyId: number) => void
}) {
  const { t } = useTranslation()
  // The workspace remounts this list when the account or active image session
  // changes. The active receipt is managed by the generation panel itself.
  const [receipts, setReceipts] = useState(() =>
    listPendingImageTasks(props.owner, props.activeSession)
  )
  if (!receipts.length) return null
  return (
    <section
      className='flat-section grid min-w-0 gap-2'
      aria-label={t('Saved image tasks')}
    >
      <h2 className='text-sm font-medium'>{t('Saved image tasks')}</h2>
      <div className='grid max-h-52 gap-2 overflow-auto'>
        {receipts.map((item) => {
          const key = props.eligibleKeys.find(
            (candidate) => candidate.id === item.keyId
          )
          const keyLabel = props.loadingKeys
            ? t('Loading')
            : t('Selected key is unavailable')
          return (
            <div
              key={`${item.key}:${item.taskId}`}
              className='grid min-w-0 gap-1'
            >
              <span className='text-muted-foreground text-sm break-all'>
                {item.model} · {key?.name || `#${item.keyId}`}{' '}
                {!key && keyLabel}
              </span>
              <ImageTaskReceipt
                taskId={item.taskId}
                onRemove={() => {
                  savePendingImageTasks(
                    item.key,
                    loadPendingImageTasks(item.key).filter(
                      (task) => task.taskId !== item.taskId
                    )
                  )
                  setReceipts((old) =>
                    old.filter((receipt) => receipt !== item)
                  )
                }}
              >
                <Button
                  type='button'
                  size='sm'
                  variant='outline'
                  disabled={!key || props.busy}
                  onClick={() => props.onRestore(item.model, item.keyId)}
                >
                  {t('Restore task')}
                </Button>
              </ImageTaskReceipt>
            </div>
          )
        })}
      </div>
    </section>
  )
}
