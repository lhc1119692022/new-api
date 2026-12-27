import type { TFunction } from 'i18next'
import { describe, expect, it } from 'vitest'

import { buildVideoGuide } from '../lib/video-guide'

const t = ((key: string) => key) as TFunction

describe('flat video API guide', () => {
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
