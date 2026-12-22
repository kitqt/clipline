import { useCallback, useEffect, useState, type RefObject } from 'react'

const HIDE_CONTROLS_MS = 2500

/** Full screen, and whether the mouse has been still long enough to hide the controls. */
export function useFullScreen(ref: RefObject<HTMLElement | null>): { full: boolean; idle: boolean; toggle: () => void } {
  const [full, setFull] = useState(false)
  const [idle, setIdle] = useState(false)
  useEffect(() => {
    const sync = (): void => setFull(document.fullscreenElement !== null)
    document.addEventListener('fullscreenchange', sync)
    return () => document.removeEventListener('fullscreenchange', sync)
  }, [])
  useEffect(() => {
    if (!full) return
    let timer = 0
    const wake = (): void => {
      setIdle(false)
      clearTimeout(timer)
      timer = window.setTimeout(() => setIdle(true), HIDE_CONTROLS_MS)
    }
    wake()
    const events = ['mousemove', 'keydown'] as const
    events.forEach((name) => document.addEventListener(name, wake))
    return () => {
      clearTimeout(timer)
      setIdle(false)
      events.forEach((name) => document.removeEventListener(name, wake))
    }
  }, [full])
  const toggle = useCallback(() => void (document.fullscreenElement ? document.exitFullscreen() : ref.current?.requestFullscreen())?.catch(() => undefined), [ref])
  return { full, idle, toggle }
}
