import { describe, expect, it } from 'vitest'

import { toIntlLocale } from '@/i18n/languages'

import { formatMargin, formatMoney } from '../lib/format'

describe('profit amounts and margins', () => {
  it.each(['zhCN', 'zhTW', 'en', 'fr', 'ru', 'ja', 'vi', 'invalid_language'])(
    'keeps small costs and signed losses visible in %s',
    (language) => {
      const locale = toIntlLocale(language)
      expect(formatMoney(0.0002, '¥', locale)).toMatch(/^¥0[.,]0002$/)
      expect(formatMoney(-0.003456, '¥', locale, true)).toMatch(
        /^-¥0[.,]003456$/
      )
      expect(formatMoney(0, '¥', locale, true)).toMatch(/^¥0[.,]00$/)
      expect(formatMargin(0, 0, locale)).toBe('—')
      expect(formatMargin(12.68, 0, locale)).toBe('0%')
      expect(formatMargin(12.68, -5.07, locale)).toMatch(/^-5[.,]07%$/)
    }
  )
})
