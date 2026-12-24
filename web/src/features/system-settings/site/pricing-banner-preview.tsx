import { useTranslation } from 'react-i18next'

import { PricingBanner } from '@/features/pricing/components/pricing-banner'
import type { PricingBannerSlideConfig } from '@/features/pricing/lib/banner-config'
import {
  resolvePricingBannerSlide,
  type PricingBannerVariables,
} from '@/features/pricing/lib/banner-presets'

/** Renders the Model Square banner itself. Omit variables until the catalog loads. */
export function PricingBannerPreview(props: {
  slide: PricingBannerSlideConfig
  variables?: PricingBannerVariables
}) {
  const { t } = useTranslation()
  const slide = props.variables
    ? resolvePricingBannerSlide(props.slide, props.variables, t)
    : props.slide
  return (
    <div inert className='min-w-0 [&>.compact-banner]:mb-0!'>
      <PricingBanner
        slides={[{ ...slide, id: 'preview', onAction: () => undefined }]}
      />
    </div>
  )
}
