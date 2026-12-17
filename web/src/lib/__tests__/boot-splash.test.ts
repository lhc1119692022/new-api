import { afterEach, describe, expect, it, vi } from 'vitest'

import { dismissBootSplash } from '../boot-splash'

describe('dismissBootSplash', () => {
  afterEach(() => {
    document.body.innerHTML = ''
    vi.restoreAllMocks()
    vi.useRealTimers()
  })

  it('removes splash immediately when reduced motion is preferred', () => {
    vi.spyOn(window, 'matchMedia').mockReturnValue({
      matches: true,
    } as MediaQueryList)
    const splash = document.createElement('div')
    splash.id = 'app-boot-splash'
    document.body.appendChild(splash)

    dismissBootSplash()
    expect(document.querySelector('#app-boot-splash')).toBeNull()
  })

  it('fades out and removes splash on transitionend or fallback timeout, and is idempotent', () => {
    vi.useFakeTimers()
    vi.spyOn(window, 'matchMedia').mockReturnValue({
      matches: false,
    } as MediaQueryList)
    const splash = document.createElement('div')
    splash.id = 'app-boot-splash'
    document.body.appendChild(splash)

    dismissBootSplash()
    expect(splash.dataset.dismissing).toBe('true')
    dismissBootSplash()
    expect(document.querySelector('#app-boot-splash')).toBe(splash)

    vi.advanceTimersByTime(280)
    expect(document.querySelector('#app-boot-splash')).toBeNull()
  })

  it('removes splash when transitionend fires before fallback timeout', () => {
    vi.useFakeTimers()
    vi.spyOn(window, 'matchMedia').mockReturnValue({
      matches: false,
    } as MediaQueryList)
    const splash = document.createElement('div')
    splash.id = 'app-boot-splash'
    document.body.appendChild(splash)

    dismissBootSplash()
    splash.dispatchEvent(new Event('transitionend'))
    expect(document.querySelector('#app-boot-splash')).toBeNull()
  })
})
