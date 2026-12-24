import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'

import { Dialog } from '@/components/dialog'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import type { PricingBannerSlideConfig } from '@/features/pricing/lib/banner-config'
import {
  getPricingBannerTemplates,
  type PricingBannerVariables,
} from '@/features/pricing/lib/banner-presets'

import { PricingBannerPreview } from './pricing-banner-preview'

export function PricingBannerTemplateDialog(props: {
  open: boolean
  variables?: PricingBannerVariables
  onOpenChange: (open: boolean) => void
  onSelect: (slide: PricingBannerSlideConfig) => void
}) {
  const { t } = useTranslation()
  const templates = useMemo(() => getPricingBannerTemplates(t), [t])
  return (
    <Dialog
      open={props.open}
      onOpenChange={props.onOpenChange}
      title={t('Choose a banner template')}
      description={t(
        'The template is added to the end of the list. You can edit everything before saving.'
      )}
      contentClassName='sm:max-w-4xl'
    >
      <ul className='grid gap-5'>
        {templates.map((template) => {
          const name = t(template.nameKey)
          return (
            <li key={template.id} className='grid min-w-0 gap-2'>
              <div className='flex items-center justify-between gap-3'>
                <div className='flex min-w-0 items-center gap-2'>
                  <span className='text-sm font-medium'>{name}</span>
                  {template.builtIn && (
                    <Badge variant='secondary'>{t('Built-in')}</Badge>
                  )}
                </div>
                <Button
                  type='button'
                  variant='outline'
                  size='sm'
                  aria-label={t('Use template: {{name}}', { name })}
                  onClick={() => props.onSelect(template.slide)}
                >
                  {t('Use template')}
                </Button>
              </div>
              <PricingBannerPreview
                slide={template.slide}
                variables={props.variables}
              />
            </li>
          )
        })}
      </ul>
    </Dialog>
  )
}
