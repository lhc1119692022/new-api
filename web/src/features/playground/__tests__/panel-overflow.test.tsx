import { readFileSync } from 'node:fs'

import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { ImageParameterControls } from '../components/image-parameter-controls'
import {
  createDefaultImageParams,
  resolveImageModelProfile,
} from '../lib/image-model-params'

const css = readFileSync('src/features/playground/studio-document.css', 'utf8')
let styles: HTMLStyleElement

function renderControls(model: string) {
  const profile = resolveImageModelProfile(model)
  render(
    <div className='pg-document'>
      <div className='pg-config-panel'>
        <div className='pg-panel-scroll'>
          <ImageParameterControls
            profile={profile}
            params={createDefaultImageParams(profile)}
            referenceCount={0}
            onChange={vi.fn()}
          />
        </div>
      </div>
    </div>
  )
}

/** Declarations of the rule whose selector is exactly `selector`. */
function declarations(selector: string): CSSStyleDeclaration | undefined {
  return [...(styles.sheet?.cssRules ?? [])]
    .filter((rule): rule is CSSStyleRule => 'selectorText' in rule)
    .find((rule) => rule.selectorText === selector)?.style
}

beforeEach(() => {
  styles = document.createElement('style')
  styles.textContent = css
  document.head.append(styles)
})

afterEach(() => {
  cleanup()
  styles.remove()
})

describe('Playground settings panel overflow', () => {
  it('keeps the switch hit area inside the scroll area when a model offers switches', () => {
    renderControls('seedream-5.5')

    const toggle = screen.getByRole('switch', { name: 'Layer decomposition' })
    expect(toggle.matches(".pg-panel-scroll [data-slot='switch']")).toBe(true)
    expect(
      declarations(
        ".pg-panel-scroll [data-slot='switch']::after"
      )?.getPropertyValue('inset-inline-end')
    ).toMatch(/^0(px)?$/)
  })

  it('moves the size mode switch to its own line instead of breaking its labels when the row is too narrow', () => {
    renderControls('seedream-5.5')

    const group = screen.getByRole('group', { name: 'Size mode' })
    const row = group.closest('.pg-field-head')
    expect(row).not.toBeNull()
    expect(getComputedStyle(row as Element).flexWrap).toBe('wrap')
    expect(
      getComputedStyle(screen.getByRole('button', { name: 'Custom pixels' }))
        .whiteSpace
    ).toBe('nowrap')
  })

  it('wraps the resolved size below the aspect ratio when both do not fit', () => {
    renderControls('seedream-5.5')

    const badge = screen.getByTestId('pg-resolved-pixel-size')
    expect(getComputedStyle(badge.parentElement as Element).flexWrap).toBe(
      'wrap'
    )
    expect(
      getComputedStyle(screen.getByRole('combobox', { name: 'Aspect ratio' }))
        .flexBasis
    ).toBe('150px')
  })

  it('lets the audio time move below the waveform when both do not fit', () => {
    render(
      <div className='pg-document'>
        <div className='pg-audio-wave-row' data-testid='row'>
          <div className='pg-audio-wave' data-testid='wave' />
          <span className='pg-audio-time'>00:00 / 00:03</span>
        </div>
      </div>
    )

    expect(getComputedStyle(screen.getByTestId('row')).flexWrap).toBe('wrap')
    expect(getComputedStyle(screen.getByTestId('wave')).flexBasis).toBe('110px')
  })

  it.each([
    'pg-billing-status',
    'pg-media-status-notice-text',
    'pg-field-error',
    'pg-field-hint',
    'pg-stage-message',
    'pg-chat-gate-text',
    'pg-chat-gate-subtext',
  ])('breaks long unbroken server text in %s', (className) => {
    render(
      <div className='pg-document'>
        <p className={className}>{`https://example.com/${'a'.repeat(200)}`}</p>
      </div>
    )

    expect(
      getComputedStyle(screen.getByText(/example\.com/)).overflowWrap
    ).toBe('anywhere')
  })
})
