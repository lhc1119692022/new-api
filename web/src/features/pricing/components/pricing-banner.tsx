import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import { DEFAULT_SHOWCASE_CAROUSEL } from '@/features/magirouter-home/lib/showcase-config'
import { useCarouselRotation } from '@/hooks/use-carousel-rotation'
import { useMediaQuery } from '@/hooks/use-media-query'

import {
  resolveShowcaseMediaKind,
  type PricingBannerSlideConfig,
} from '../lib/banner-config'

type BannerSlide = PricingBannerSlideConfig & {
  id: string
  onAction: () => void
}

export function PricingBanner(props: { slides: BannerSlide[] }) {
  const { t } = useTranslation()
  const reducedMotion = useMediaQuery('(prefers-reduced-motion: reduce)')
  const rotation = useCarouselRotation(
    props.slides.length,
    DEFAULT_SHOWCASE_CAROUSEL.interval_seconds,
    !reducedMotion
  )
  const [failedMedia, setFailedMedia] = useState<string>()
  const current = props.slides[rotation.index]
  if (!current) return null
  const mediaUrl =
    current.media_url === failedMedia ? undefined : current.media_url
  const mediaKind = resolveShowcaseMediaKind(mediaUrl, current.media_type)

  return (
    <div
      className='compact-banner'
      data-media={mediaKind}
      {...rotation.handlers}
    >
      {mediaKind && mediaUrl && (
        <div className='compact-banner-media-layer' aria-hidden='true'>
          {mediaKind === 'video' ? (
            <video
              key={mediaUrl}
              className='compact-banner-media-bg'
              src={mediaUrl}
              poster={current.poster_url}
              autoPlay
              muted
              loop
              playsInline
              onError={() => setFailedMedia(mediaUrl)}
            />
          ) : (
            <img
              key={mediaUrl}
              className='compact-banner-media-bg'
              src={mediaUrl}
              alt=''
              onError={() => setFailedMedia(mediaUrl)}
            />
          )}
          <div className='compact-banner-scrim' />
        </div>
      )}
      {/* Reserve the tallest copy's space, but load media only for the visible slide. */}
      {props.slides.map((slide, index) => (
        <div
          key={slide.id}
          className='compact-banner-slide'
          aria-hidden={index !== rotation.index}
          inert={index !== rotation.index}
        >
          <div className='compact-banner-copy'>
            <h2 className='compact-banner-title'>{slide.title}</h2>
            {slide.subtitle && (
              <p className='compact-banner-sub'>{slide.subtitle}</p>
            )}
          </div>
          {slide.cta_label && (
            <Button
              type='button'
              variant='ghost'
              className='el-btn el-btn-white el-btn-md compact-banner-cta'
              onClick={slide.onAction}
            >
              {slide.cta_label}
            </Button>
          )}
        </div>
      ))}
      {props.slides.length > 1 && (
        <div
          className='compact-banner-dots'
          role='group'
          aria-label={t('Model Square Banner')}
        >
          {props.slides.map((slide, index) => (
            <Button
              key={slide.id}
              type='button'
              variant='ghost'
              size='icon-xs'
              className='banner-dot'
              aria-pressed={index === rotation.index}
              aria-label={t('Slide {{index}}', { index: index + 1 })}
              onClick={() => rotation.select(index)}
            />
          ))}
        </div>
      )}
    </div>
  )
}
