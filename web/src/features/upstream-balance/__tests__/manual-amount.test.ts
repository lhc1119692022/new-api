import { describe, expect, it } from 'vitest'

import { toIntlLocale } from '@/i18n/languages'

import { formatCNY } from '../lib/format'

describe('manual balance precision', () => {
  it.each([
    ['zhCN', '¥0.000002'],
    ['zhTW', '¥0.000002'],
    ['en', '¥0.000002'],
    ['fr', '¥0,000002'],
    ['ru', '¥0,000002'],
    ['ja', '¥0.000002'],
    ['vi', '¥0,000002'],
  ])(
    'shows a small credit in %s without rounding it to zero',
    (language, amount) => {
      expect(formatCNY(0.000002, toIntlLocale(language), 6)).toBe(amount)
    }
  )

  it('keeps cents by default and falls back to the runtime locale for an invalid language', () => {
    const locale = toIntlLocale('!invalid')
    expect(formatCNY(12.345, 'en')).toBe('¥12.35')
    expect(formatCNY(1, 'en', 6)).toBe('¥1.00')
    expect(formatCNY(-0.0123456, locale, 6)).toMatch(/^-¥0.012346$/)
    expect(formatCNY(undefined, locale, 6)).toBe('-')
  })
})
