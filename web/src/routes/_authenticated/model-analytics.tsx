import { createFileRoute } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'

import { SectionPageLayout } from '@/components/layout/components/section-page-layout'
import { DashboardSectionNavigation } from '@/features/dashboard/components/dashboard-section-navigation'
import ModelAnalytics from '@/features/dashboard/components/models/model-analytics'

export const Route = createFileRoute('/_authenticated/model-analytics')({
  component: ModelAnalyticsPage,
})

function ModelAnalyticsPage() {
  const { t } = useTranslation()
  return (
    <SectionPageLayout scrollWithDocument>
      <SectionPageLayout.Title>
        {t('Model Call Analytics')}
      </SectionPageLayout.Title>
      <SectionPageLayout.Actions>
        <DashboardSectionNavigation />
      </SectionPageLayout.Actions>
      <SectionPageLayout.Content>
        <ModelAnalytics />
      </SectionPageLayout.Content>
    </SectionPageLayout>
  )
}
