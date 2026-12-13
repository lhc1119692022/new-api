import { readFileSync } from 'node:fs'

import { afterEach, beforeEach, expect, test } from 'vitest'

import { CHART_COLORS, getChartSeriesColor } from '../colors'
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

test('the preset preview, SVG and canvas charts share the vivid series order', () => {
  const theme = getComputedStyle(document.documentElement)
  const colors = Array.from({ length: 5 }, (_, index) =>
    theme
      .getPropertyValue(`--chart-series-${index + 1}`)
      .trim()
      .toUpperCase()
  )
  expect(colors).toEqual([
    '#FF4B12',
    '#8D4BFF',
    '#009F79',
    '#FF337D',
    '#0789FC',
  ])
  expect(
    THEME_PRESETS.find((preset) => preset.value === 'default')?.swatches
  ).toEqual(colors)
  expect(colors).toEqual(CHART_COLORS.slice(0, 5))
})

test.each([
  { mode: 'light', surface: '#F5F3F1' },
  { mode: 'dark', surface: '#1C1917' },
])(
  '$mode mode keeps chart marks and colored labels readable on cards',
  ({ mode, surface }) => {
    document.documentElement.classList.toggle('dark', mode === 'dark')
    const theme = getComputedStyle(document.documentElement)
    for (const color of CHART_COLORS) {
      expect(contrast(color, surface), color).toBeGreaterThanOrEqual(3)
    }
    for (let index = 1; index <= 5; index++) {
      const mark = theme.getPropertyValue(`--chart-series-${index}`).trim()
      expect(contrast(mark, surface), mark).toBeGreaterThanOrEqual(3)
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
      expect(contrast(hex, surface), hex).toBeGreaterThanOrEqual(3)
    }
    return hex
  })
  expect(new Set(colors).size).toBe(colors.length)
})
