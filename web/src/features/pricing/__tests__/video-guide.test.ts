import type { TFunction } from 'i18next'
import { describe, expect, it } from 'vitest'

import { buildVideoGuide } from '../lib/video-guide'
import type { PricingModel } from '../types'

const t = ((key: string) => key) as TFunction

describe('flat video API guide', () => {
  it.each([
    ['frames', 2],
    ['reference', 3],
  ] as const)(
    'uses inline PNG images for a Vertex %s-only guide',
    (mode, count) => {
      const model = {
        model_name: 'gemini-omni-1.2-flash',
        model_contract: {
          version: 'v1',
          variants: [
            {
              category: 'video',
              protocol: 'video-api',
              group: 'default',
              endpoints: ['openai-video'],
              video_profile: 'inline-frame-audio',
              capabilities: { modes: [mode], max_images: 4, durations: [8] },
            },
          ],
        },
      } as PricingModel
      const images = buildVideoGuide(model, t).payload.images as string[]
      expect(images).toHaveLength(count)
      for (const image of images) {
        expect(image).toMatch(/^data:image\/(?:png|jpeg);base64,/)
      }
    }
  )

  it('shows a real source for Omni editing instead of generation controls', () => {
    const guide = buildVideoGuide('gemini-omni-1.2-edit', t)
    expect(guide.payload.reference_videos).toEqual([
      'https://example.com/source.mp4',
    ])
    expect(guide.payload.prompt).toBeTruthy()
    expect(guide.payload).not.toHaveProperty('duration')
    expect(guide.rows.map(([key]) => key)).toContain('reference_videos')
    expect(guide.rows.map(([key]) => key)).not.toContain('video_url')
  })

  it.each([
    ['frames', 2],
    ['image', 1],
  ] as const)(
    'uses the correct action and frame count in Vidu %s examples',
    (mode, count) => {
      const model = {
        model_name: 'viduq2-pro-fast',
        model_contract: {
          version: 'v1',
          variants: [
            {
              category: 'video',
              protocol: 'video-api',
              group: 'default',
              endpoints: ['openai-video'],
              video_profile: 'action-images',
              capabilities: {
                modes: [mode],
                max_images: 2,
                resolutions: ['720p'],
              },
            },
          ],
        },
      } as PricingModel
      const guide = buildVideoGuide(model, t)
      expect(guide.payload.images).toHaveLength(count)
      expect(guide.payload.metadata).toMatchObject({
        action: count === 2 ? 'first_tail_to_video' : 'image_to_video',
      })
      if (count === 2) {
        expect(guide.rows).toContainEqual(['images', '2 URL', 'i2v'])
      }
    }
  )

  it.each([
    ['seedance-2-6-flash-特惠', 'Per second'],
    ['seedance-2-0-mini-特惠', 'Free'],
    ['seedance-2-5-flash-特惠', 'Free'],
  ])(
    'documents the reference charge for %s without old tier rules or duration hints',
    (model, charge) => {
      const guide = buildVideoGuide(model, t)
      expect(guide.notes).toContain(
        'Use public HTTPS URLs for all reference media.'
      )
      expect(guide.notes).toContain(`reference_videos: ${charge}`)
      expect(guide.notes.join(' ')).not.toContain('with-reference tier')
      expect(guide.rows.map(([key]) => key)).not.toContain(
        'reference_video_durations'
      )
      if (model === 'seedance-2-6-flash-特惠') {
        expect(guide.notes).toContain('Total reference video duration: ≤ 30 s')
        expect(guide.notes).toContain('Image: ≤ 30 MB')
        expect(guide.notes).toContain('Video: ≤ 200 MB')
      } else {
        expect(guide.notes.join(' ')).not.toContain(
          'Total reference video duration'
        )
      }
    }
  )

  it('distinguishes metered low tiers from the inclusive Flash tier', () => {
    const guide = buildVideoGuide('seedance-2-6-flash', t)
    expect(guide.notes.join(' ')).toContain('480p and 720p')
    expect(buildVideoGuide('seedance-2-6', t).notes.join(' ')).not.toContain(
      '480p'
    )
    expect(guide.notes.join(' ')).toContain('with-reference tier')
    expect(guide.rows.map(([key]) => key)).toContain(
      'reference_video_durations'
    )
  })
})
