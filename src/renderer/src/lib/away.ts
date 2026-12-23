// Whether the person is busy in another app, usually their game.
import { useEffect, useState } from 'react'
import { useApp } from './store'

/** Looking something up elsewhere for a moment should not make the picture come and go. */
const AWAY_MS = 5_000

/** True once another app has been in front for a while, unless the person wants the live picture to go on. */
export function useAway(): boolean {
  const { pausePreview } = useApp().settings
  const [away, setAway] = useState(false)
  useEffect(() => {
    if (!pausePreview) return
    let timer: ReturnType<typeof setTimeout> | undefined
    const leave = (): void => {
      clearTimeout(timer)
      timer = setTimeout(() => setAway(true), AWAY_MS)
    }
    const comeBack = (): void => {
      clearTimeout(timer)
      setAway(false)
    }
    if (!document.hasFocus()) leave()
    window.addEventListener('blur', leave)
    window.addEventListener('focus', comeBack)
    return () => {
      comeBack()
      window.removeEventListener('blur', leave)
      window.removeEventListener('focus', comeBack)
    }
  }, [pausePreview])
  return away
}
