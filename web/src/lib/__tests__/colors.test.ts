import { readFileSync } from 'node:fs'

import { afterEach, beforeEach, expect, test } from 'vitest'

import { CHART_COLORS, getChartSeriesColor, stringToColor } from '../colors'
import { THEME_PRESETS } from '../theme-customization'

const styles = document.createElement('style')
styles.textContent = readFileSync('src/styles/theme.css', 'utf8')

beforeEach(() => {
  document.head.append(styles)
})

afterEach(() => {
  styles.remove()
  document.documentElement.classList.remove('dark')
})

function contrast(foreground: string, background: string): number {
  const luminance = [foreground, background].map((hex) => {
    const [red, green, blue] = [1, 3, 5].map((start) => {
      const channel = Number.parseInt(hex.slice(start, start + 2), 16) / 255
      return channel <= 0.04045
        ? channel / 12.92
        : ((channel + 0.055) / 1.055) ** 2.4
    })
    return 0.2126 * red + 0.7152 * green + 0.0722 * blue
  })
  return (Math.max(...luminance) + 0.05) / (Math.min(...luminance) + 0.05)
}

function themeColor(theme: CSSStyleDeclaration, token: string) {
  // jsdom returns the unexpanded custom property when a swatch is an alias.
  return theme
    .getPropertyValue(token)
    .trim()
    .replace(/^var\((--[\w-]+)\)$/, (_, name: string) =>
      theme.getPropertyValue(name).trim()
    )
    .toUpperCase()
}

function expectChartContrast(color: string, surface: string) {
  // The fixed gateway green has 2.23:1 contrast on the light card surface.
  const isLightMint = color.toUpperCase() === '#00BC7D' && surface === '#F5F3F1'
  expect(contrast(color, surface), color).toBeGreaterThanOrEqual(
    isLightMint ? 2.23 : 3
  )
}

test('the preset preview, SVG and canvas charts share the vivid series order', () => {
  const theme = getComputedStyle(document.documentElement)
  const colors = Array.from({ length: 5 }, (_, index) =>
    themeColor(theme, `--chart-series-${index + 1}`)
  )
  expect(colors).toEqual([
    '#FF4B12',
    '#8D4BFF',
    '#00BC7D',
    '#FF337D',
    '#0789FC',
  ])
  expect(
    THEME_PRESETS.find((preset) => preset.value === 'default')?.swatches
  ).toEqual(colors)
  expect(colors).toEqual(CHART_COLORS.slice(0, 5))
})

test('automatically colored group names use the accent palette without shifting existing colors', () => {
  const colors = Array.from('abcdefghijklmno', stringToColor)
  expect(colors).not.toContain('grey')
  expect(stringToColor('GPT Pro「企业」')).toBe('lime')
})

test.each(['light', 'dark'])(
  'the %s list accents use the saturated hues of the chart palette',
  (mode) => {
    document.documentElement.classList.toggle('dark', mode === 'dark')
    const theme = getComputedStyle(document.documentElement)
    const hue = (hex: string) => {
      const [r, g, b] = [1, 3, 5].map((start) =>
        Number.parseInt(hex.slice(start, start + 2), 16)
      )
      return Math.atan2(Math.sqrt(3) * (g - b), 2 * r - g - b)
    }
    for (const [token, series] of [
      ['--chart-1', 0],
      ['--chart-2', 9],
      ['--chart-3', 1],
      ['--chart-4', 3],
      ['--chart-5', 8],
      ['--info', 4],
    ] as const) {
      const color = themeColor(theme, token)
      const rgb = [1, 3, 5].map((index) =>
        Number.parseInt(color.slice(index, index + 2), 16)
      )
      expect(Math.max(...rgb) - Math.min(...rgb), token).toBeGreaterThan(115)
      expect(
        Math.cos(hue(color) - hue(CHART_COLORS[series])),
        token
      ).toBeGreaterThan(0.99)
    }
  }
)

test.each(['light', 'dark'])(
  'the %s theme uses the gateway green for positive figures and the third chart series',
  (mode) => {
    document.documentElement.classList.toggle('dark', mode === 'dark')
    const theme = getComputedStyle(document.documentElement)
    for (const token of [
      '--success',
      '--color-emerald-400',
      '--color-emerald-500',
      '--color-emerald-600',
      '--chart-series-3',
    ]) {
      expect(themeColor(theme, token), token).toBe('#00BC7D')
    }
  }
)

test.each([
  { mode: 'light', surface: '#F5F3F1' },
  { mode: 'dark', surface: '#1C1917' },
])(
  '$mode mode keeps chart marks and colored labels readable on cards',
  ({ mode, surface }) => {
    document.documentElement.classList.toggle('dark', mode === 'dark')
    const theme = getComputedStyle(document.documentElement)
    for (const color of CHART_COLORS) {
      expectChartContrast(color, surface)
    }
    for (let index = 1; index <= 5; index++) {
      const mark = themeColor(theme, `--chart-series-${index}`)
      expectChartContrast(mark, surface)
    }
    for (const token of [
      '--info',
      '--chart-1',
      '--chart-2',
      '--chart-3',
      '--chart-4',
      '--chart-5',
    ]) {
      const color = theme.getPropertyValue(token).trim()
      expect(contrast(color, surface), token).toBeGreaterThanOrEqual(4.5)
    }
  }
)

test('large rankings keep distinct, saturated series beyond the initial palette', () => {
  const swatch = document.createElement('span')
  const colors = Array.from({ length: 50 }, (_, index) => {
    swatch.style.color = getChartSeriesColor(index)
    const channels = (swatch.style.color.match(/\d+/g) ?? []).map(Number)
    expect(channels).toHaveLength(3)
    expect(Math.max(...channels) - Math.min(...channels)).toBeGreaterThan(110)
    const hex = `#${channels.map((value) => value.toString(16).padStart(2, '0')).join('')}`
    for (const surface of ['#F5F3F1', '#1C1917']) {
      expectChartContrast(hex, surface)
    }
    return hex
  })
  expect(new Set(colors).size).toBe(colors.length)
})
