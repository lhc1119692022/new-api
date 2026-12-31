/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.

For commercial licensing, please contact support@quantumnous.com
*/
import { globSync, readFileSync } from 'node:fs'

import { expect, test } from 'vitest'

// jsdom doesn't hit-test. A press must not move the release point outside
// the target or replace a transform used to centre the control.
function pressTransforms(rules: CSSRuleList): string[] {
  const violations: string[] = []
  for (const rule of rules) {
    if (rule instanceof CSSStyleRule && rule.selectorText.includes(':active')) {
      const { transform, scale, translate } = rule.style
      if (transform || scale || translate) violations.push(rule.cssText)
    }
    if (rule instanceof CSSGroupingRule) {
      violations.push(...pressTransforms(rule.cssRules))
    }
  }
  return violations
}

test('pressing a target does not move or scale it in global or feature styles', () => {
  for (const file of globSync('src/**/*.css')) {
    const css = readFileSync(file, 'utf8')
    if (!css.includes(':active')) continue
    const sheet = new CSSStyleSheet()
    sheet.replaceSync(css)
    expect.soft(pressTransforms(sheet.cssRules), file).toEqual([])
  }
})

test('pressing a target does not move or scale it via Tailwind or Motion', () => {
  const utility =
    /(?<![\w-])(?:(?:group|peer)-)?active(?:\]|\/[\w-]+)?:[^\s'"`]*?(?:scale|translate|transform)[-:]/
  const motion =
    /\bwhileTap\s*=\s*\{\s*\{[^}]*\b(?:scale[XY]?|x|y|translate[XY]?|transform)\s*:/
  const files = globSync('src/**/*.{js,jsx,ts,tsx}', {
    exclude: ['**/__tests__/**', '**/*.test.*', '**/*.spec.*', '**/*.gen.ts'],
  })
  const violations = files.filter((file) => {
    const source = readFileSync(file, 'utf8')
    return utility.test(source) || motion.test(source)
  })
  expect(violations).toEqual([])
})
