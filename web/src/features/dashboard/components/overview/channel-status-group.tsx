import { Layers } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { getGroupStatusBadgeMeta } from '@/features/dashboard/lib/channel-status-order'
import type {
  GroupChannelHealthStatus,
  GroupChannelStatusItem,
} from '@/features/dashboard/types'

export function HealthPill({ status }: { status: GroupChannelHealthStatus }) {
  const { t } = useTranslation()
  const meta = getGroupStatusBadgeMeta(status)
  return (
    <span className='channel-status-pill' data-tone={meta.tone}>
      <span aria-hidden='true' className='dash-gs-dot' />
      {t(meta.label)}
    </span>
  )
}

export function GroupName({ item }: { item: GroupChannelStatusItem }) {
  const { t } = useTranslation()
  return (
    <span className='gm-title-row'>
      <span
        className='gm-group-name'
        title={
          item.description ? `${item.group} · ${item.description}` : item.group
        }
      >
        {item.group}
      </span>
      <span
        className='gm-count'
        title={t('{{count}} models', { count: item.enabled_models })}
      >
        <Layers className='size-3' aria-hidden='true' />
        {item.enabled_models}
      </span>
      <span className='gm-ratio' title={t('Ratio')}>
        {item.is_auto ? t('Auto') : `${Number(item.ratio.toFixed(2))}×`}
      </span>
    </span>
  )
}
