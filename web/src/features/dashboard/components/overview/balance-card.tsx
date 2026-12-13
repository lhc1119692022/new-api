import { Link } from '@tanstack/react-router'
import { Wallet } from 'lucide-react'
import { useId } from 'react'
import { useTranslation } from 'react-i18next'

import { formatQuota } from '@/lib/format'

interface BalanceCardProps {
  balance?: number
  usage?: number
  loading: boolean
}

export function BalanceCard(props: BalanceCardProps) {
  const { t } = useTranslation()
  const heading = useId()
  let badge: { label: string; tone: string } | undefined
  if (props.balance !== undefined && props.balance <= 0) {
    badge = { label: t('Insufficient balance'), tone: 'is-critical' }
  } else if (props.balance !== undefined && props.usage !== undefined) {
    const days = props.usage > 0 ? props.balance / props.usage : Infinity
    badge =
      days < 3
        ? { label: t('Consider topping up'), tone: 'is-caution' }
        : { label: t('Sufficient balance'), tone: '' }
  }

  return (
    <section
      className='dash-kpi-card dash-balance-card'
      data-kpi='balance'
      aria-labelledby={heading}
    >
      <div className='dash-kpi-top dash-balance-head'>
        <h3 id={heading} className='dash-panel-title'>
          <Wallet aria-hidden='true' />
          {t('Available Balance')}
        </h3>
        <div className='dash-balance-actions'>
          <Link to='/wallet' className='el-btn el-btn-sm el-btn-primary'>
            {t('Top up balance')}
          </Link>
        </div>
      </div>
      <div className='dash-kpi-value-row'>
        <div className='dash-kpi-val dash-balance-amount tabular-nums'>
          {props.balance === undefined ? '—' : formatQuota(props.balance)}
        </div>
        {badge && (
          <span className={`dash-health-badge ${badge.tone}`}>
            <span className='dash-health-dot' aria-hidden='true' />
            {badge.label}
          </span>
        )}
      </div>
      <div className='dash-kpi-foot dash-balance-usage'>
        <span className='dash-balance-usage-label'>{t('Last 24h usage')}</span>
        <span className='dash-balance-usage-val tabular-nums'>
          {props.usage === undefined
            ? t(props.loading ? 'Loading...' : 'Not available')
            : formatQuota(props.usage)}
        </span>
      </div>
    </section>
  )
}
