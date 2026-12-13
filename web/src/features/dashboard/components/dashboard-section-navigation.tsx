import { Link } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'

import './dashboard-section-navigation.css'

export function DashboardSectionNavigation() {
  const { t } = useTranslation()
  return (
    <nav
      className='dashboard-view-tabs console-subtabs'
      aria-label={t('Model Call Analytics')}
    >
      <Link
        to='/model-analytics'
        className='console-subtab-btn'
        activeProps={{ className: 'is-active' }}
      >
        {t('Overview')}
      </Link>
      <Link
        to='/dashboard/$section'
        params={{ section: 'flow' }}
        className='console-subtab-btn'
        activeProps={{ className: 'is-active' }}
      >
        {t('Flow')}
      </Link>
    </nav>
  )
}
