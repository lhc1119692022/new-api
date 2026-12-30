import { afterEach, describe, expect, it, vi } from 'vitest'

import { imageBillingReceipt } from '@/lib/media-receipt'

import { imageDeliveryShortfall } from '../image-requests'

describe('image billing metadata', () => {
  afterEach(() => vi.unstubAllGlobals())

  it.each([202, 429, 200])(
    'never loops or borrows a different receipt on HTTP %i',
    async (status) => {
      const initial = new Response(null, {
        headers: {
          'X-MagiRouter-Image-Id': 'img_a',
          'X-MagiRouter-Group': 'original',
        },
      })
      const send = vi.fn().mockImplementation(
        () =>
          new Response(null, {
            status,
            headers: {
              'X-MagiRouter-Image-Id': 'img_b',
              'X-MagiRouter-Group': 'other',
              'X-MagiRouter-Model': 'image',
              'X-MagiRouter-Quota': '1250',
            },
          })
      )
      vi.stubGlobal('fetch', send)
      expect(await imageBillingReceipt('', initial, 'fixture')).toEqual({
        group: 'original',
      })
      expect(send).toHaveBeenCalledOnce()
    }
  )
})

describe('imageDeliveryShortfall', () => {
  it('uses the completed task receipt even when the form changed during polling', () => {
    const image_delivery = { status: 'partial', requested: 2, delivered: 1 }
    expect(imageDeliveryShortfall({ image_delivery }, 1)).toEqual({
      requested: 2,
      delivered: 1,
    })
  })

  it('uses distinct outputs rather than counting two formats of one image', () => {
    const image_delivery = { status: 'partial', requested: 2, delivered: 1 }
    expect(imageDeliveryShortfall({ image_delivery }, 2, 2)).toEqual({
      requested: 2,
      delivered: 1,
    })
  })

  it('uses the submitted n on older gateways and streams, never the number of child requests', () => {
    expect(imageDeliveryShortfall(undefined, 1, 2)).toEqual({
      requested: 2,
      delivered: 1,
    })
    expect(imageDeliveryShortfall({}, 1, 1)).toBeUndefined()
    expect(imageDeliveryShortfall({}, 4, 1)).toBeUndefined()
    expect(imageDeliveryShortfall({}, 2, 2)).toBeUndefined()
    expect(imageDeliveryShortfall({}, 0, 2)).toBeUndefined()
  })

  it('does not trust inconsistent receipts or invent a request size', () => {
    for (const requested of [1, 2.5, '2', -2, Infinity]) {
      const image_delivery = { status: 'partial', requested, delivered: 1 }
      expect(imageDeliveryShortfall({ image_delivery }, 1)).toBeUndefined()
    }
    const image_delivery = { status: 'partial', requested: 9, delivered: 1 }
    expect(imageDeliveryShortfall({ image_delivery }, 1, 1)).toBeUndefined()
  })
})
