import { describe, expect, it } from 'vitest'

import { toIntlLocale } from '@/i18n/languages'

import {
  formatAxisMoney,
  formatOverviewMoney,
  formatSignedNumber,
} from '../lib/format'

describe('site overview card values', () => {
  it.each(['en', 'zhCN', 'zhTW', 'fr', 'ru', 'ja', 'vi', 'bad_locale!'])(
    'distinguishes the actual amounts from signed money, user and rate changes for %s',
    (language) => {
      const locale = toIntlLocale(language)
      expect(formatOverviewMoney(10.5, '$', locale)).toMatch(/^\$10[.,]50$/)
      expect(formatOverviewMoney(0, '$', locale)).toMatch(/^\$0[.,]00$/)
      expect(formatAxisMoney(0.000002, '$', locale)).toMatch(/^\$0[.,]000002$/)
      expect(formatOverviewMoney(10.5, '$', locale, true)).toMatch(
        /^\+\$10[.,]50$/
      )
      expect(formatOverviewMoney(-2, '$', locale, true)).toMatch(/^-\$2[.,]00$/)
      expect(formatSignedNumber(18, locale)).toBe('+18')
      expect(formatSignedNumber(-2, locale)).toBe('-2')
      expect(formatSignedNumber(0.31, locale)).toMatch(/^\+0[.,]31$/)
      expect(formatSignedNumber(0, locale)).toBe('0')
    }
  )
})
