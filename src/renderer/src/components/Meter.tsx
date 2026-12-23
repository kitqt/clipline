import { useEffect, useRef } from 'react'
import type { AudioLevels } from '@shared/types'
import { on } from '@/lib/api'
import './Meter.css'

/** How far the bar falls between two updates, so speech can be read instead of flickering */
const FALL = 0.06

/** How loud a channel is right now: green, then yellow from -20 dB, then red from -9 dB. */
export function Meter({ channel }: { channel: keyof AudioLevels }) {
  const cover = useRef<HTMLDivElement>(null)
  const hold = useRef<HTMLDivElement>(null)
  // Levels arrive about ten times a second, so they go straight to the bar without rendering anything.
  useEffect(() => {
    let level = 0
    let peak = 0
    let peakAt = 0
    return on('audio:levels', (levels) => {
      const fill = levels[channel]
      const now = performance.now()
      level = Math.max(fill, level - FALL)
      if (fill >= peak || now - peakAt > 1500) {
        peak = fill
        peakAt = now
      }
      // Fifteen steps a second look smooth enough, and between them nothing has to be drawn.
      if (cover.current) cover.current.style.transform = `scaleX(${1 - level})`
      if (hold.current) hold.current.style.left = `${peak * 100}%`
    })
  }, [channel])
  return (
    <div className="meter" aria-hidden="true">
      <div className="meter-cover" ref={cover} />
      <div className="meter-hold" ref={hold} />
    </div>
  )
}
