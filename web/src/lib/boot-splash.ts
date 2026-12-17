const BOOT_SPLASH_SELECTOR = '#app-boot-splash'
const FADE_FALLBACK_MS = 280

export function dismissBootSplash(): void {
  if (typeof document === 'undefined') return
  const splash = document.querySelector<HTMLElement>(BOOT_SPLASH_SELECTOR)
  if (!splash || splash.dataset.dismissing === 'true') return

  const reducedMotion =
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches

  if (reducedMotion) {
    splash.remove()
    return
  }

  splash.dataset.dismissing = 'true'
  let done = false
  const finish = () => {
    if (done) return
    done = true
    splash.removeEventListener('transitionend', finish)
    splash.remove()
  }
  splash.addEventListener('transitionend', finish)
  window.setTimeout(finish, FADE_FALLBACK_MS)
}
