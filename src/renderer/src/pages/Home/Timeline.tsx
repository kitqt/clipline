import { useEffect, useRef, useState } from 'react'
import { ClockCounterClockwise } from '@phosphor-icons/react'
import { useApp } from '@/lib/store'

const ANSWER_MS = 2000

/** What "Save clip" would keep at this moment, and an answer when a clip is saved, also by shortcut. */
export function Timeline() {
  const { engine, settings, clips } = useApp()
  const { clipLengthSec: lengthSec } = settings
  const startedAt = engine.clipping ? engine.bufferStartedAt : null
  const heldSec = useHeld(lengthSec, startedAt)
  const saved = useSaved(clips.find((clip) => clip.kind === 'clip')?.id)
  const whole = Math.floor(heldSec)
  const words = startedAt === null ? 'Off' : saved.fresh ? 'Clip saved' : whole === lengthSec ? `${whole}s ready` : `${whole}s of ${lengthSec}s ready`
  return (
    <div className="home-time" role="img" aria-label={`Replay buffer, ${words}`} data-off={!startedAt || undefined}>
      <ClockCounterClockwise size={18} />
      Replay buffer
      <div className="buffer-ribbon">
        <div style={{width: `${heldSec / lengthSec * 100}%`}} />
      </div>
      <strong role="status">{words}</strong>
    </div>
  )
}

/** The clip saved while this page is open, and whether that was a moment ago. */
function useSaved(newest: string | undefined): { id: string | null; fresh: boolean } {
  const first = useRef(newest)
  const [fresh, setFresh] = useState(false)
  const id = newest && newest !== first.current ? newest : null
  useEffect(() => {
    if (!id) return
    setFresh(true)
    const timer = setTimeout(() => setFresh(false), ANSWER_MS)
    return () => clearTimeout(timer)
  }, [id])
  return { id, fresh }
}

/** Seconds held so far. Counts only while there is something left to fill. */
function useHeld(lengthSec: number, startedAt: number | null): number {
  const [counted, setNow] = useState(Date.now)
  // The last count can be from before this buffer began.
  const now = Math.max(counted, startedAt ?? 0)
  const filling = startedAt !== null && now - startedAt < lengthSec * 1000
  useEffect(() => {
    if (startedAt === null || !filling) return
    // Once a second and on the second. Drawn more smoothly, this bar alone would keep the graphics card awake for minutes.
    const timer = setTimeout(() => setNow(Date.now()), 1000 - ((Date.now() - startedAt) % 1000))
    return () => clearTimeout(timer)
  }, [startedAt, filling, now])
  return startedAt === null ? 0 : Math.min(lengthSec, Math.max(0, (now - startedAt) / 1000))
}
