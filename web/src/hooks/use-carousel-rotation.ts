import { useEffect, useState, type FocusEvent, type PointerEvent } from 'react'

export function useCarouselRotation(
  count: number,
  intervalSeconds: number,
  enabled: boolean
) {
  // A manual selection restarts the interval even when reselecting the current slide.
  const [selection, setSelection] = useState({ index: 0 })
  const [hovered, setHovered] = useState(false)
  const [keyboardFocus, setKeyboardFocus] = useState(false)
  const [hidden, setHidden] = useState(false)
  const paused = hovered || keyboardFocus || hidden
  const index = selection.index < count ? selection.index : 0

  useEffect(() => {
    const update = () => setHidden(document.visibilityState === 'hidden')
    update()
    document.addEventListener('visibilitychange', update)
    return () => document.removeEventListener('visibilitychange', update)
  }, [])

  useEffect(() => {
    if (!enabled || count < 2 || paused) return
    const timer = window.setTimeout(() => {
      setSelection({ index: (index + 1) % count })
    }, intervalSeconds * 1000)
    return () => window.clearTimeout(timer)
  }, [count, enabled, index, intervalSeconds, paused, selection])

  return {
    index,
    paused,
    select: (index: number) => setSelection({ index }),
    handlers: {
      onPointerEnter: (event: PointerEvent<HTMLDivElement>) => {
        if (event.pointerType !== 'touch') setHovered(true)
      },
      onPointerLeave: () => setHovered(false),
      onFocus: (event: FocusEvent<HTMLDivElement>) => {
        setKeyboardFocus(event.target.matches(':focus-visible'))
      },
      onBlur: (event: FocusEvent<HTMLDivElement>) => {
        if (!event.currentTarget.contains(event.relatedTarget)) {
          setKeyboardFocus(false)
        }
      },
    },
  }
}
