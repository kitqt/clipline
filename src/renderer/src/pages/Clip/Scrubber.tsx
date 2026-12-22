import { useEffect, useRef, useState, type PointerEvent } from 'react'
import type { Clip } from '@shared/types'
import { timeWithTenths } from '@/lib/words'
import { useFrames, type FrameSource } from './frames'
import { useSize } from './hooks'
import { clamp } from './parts'
import { useVideoTime, type Player } from './usePlayer'

/** How far apart the pictures shown while pointing are */
const PICTURES = 160

/** Where the player is, with the marked moments. Pointing at it shows the picture there. */
export function Scrubber({ clip, player }: { clip: Clip; player: Player }) {
  const { durationMs, markers } = clip
  const [rail, { width }] = useSize<HTMLDivElement>()
  const [pointed, setPointed] = useState<number | null>(null)
  const [needed, setNeeded] = useState(false)
  const frames = useFrames(clip, needed)
  const seconds = useVideoTime(player.ref, (ms) => Math.floor(ms / 1000))

  const msAt = ({ clientX }: PointerEvent): number => {
    const box = rail.current!.getBoundingClientRect()
    return clamp((clientX - box.left) / box.width, 0, 1) * durationMs
  }
  const onMove = (event: PointerEvent): void => {
    const ms = msAt(event)
    setPointed(ms)
    setNeeded(true)
    if (event.currentTarget.hasPointerCapture(event.pointerId)) player.seek(ms)
  }
  const onDown = (event: PointerEvent): void => {
    if (event.button !== 0) return
    event.currentTarget.setPointerCapture(event.pointerId)
    player.seek(msAt(event))
  }
  return (
    <div
      className="clip-scrub" ref={rail} role="slider" tabIndex={0} data-player-keys="" aria-label="Position in the clip" aria-valuemin={0}
      aria-valuemax={Math.round(durationMs / 1000)} aria-valuenow={seconds} aria-valuetext={`${timeWithTenths(seconds * 1000)} of ${timeWithTenths(durationMs)}`}
      onPointerDown={onDown} onPointerMove={onMove} onPointerLeave={() => setPointed(null)}
    >
      <div className="clip-scrub-rail"><Played player={player} durationMs={durationMs} /></div>
      {markers.map((ms) => <span key={ms} className="clip-scrub-mark" style={{ left: `${(ms / durationMs) * 100}%` }} />)}
      <Knob player={player} durationMs={durationMs} />
      {pointed !== null && <Peek at={pointed} x={(pointed / durationMs) * width} width={width} clip={clip} frames={frames} />}
    </div>
  )
}

const share = (ms: number, durationMs: number): number => Math.round(clamp(ms / durationMs, 0, 1) * 4000) / 4000

function Played({ player, durationMs }: { player: Player; durationMs: number }) {
  const at = useVideoTime(player.ref, (ms) => share(ms, durationMs))
  return <div style={{ transform: `scaleX(${at})` }} />
}

function Knob({ player, durationMs }: { player: Player; durationMs: number }) {
  const at = useVideoTime(player.ref, (ms) => share(ms, durationMs))
  return <span className="clip-scrub-knob" style={{ left: `${at * 100}%` }} />
}

const PEEK_WIDTH = 168

function Peek({ at, x, width, clip, frames }: { at: number; x: number; width: number; clip: Clip; frames: FrameSource | null }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const step = clip.durationMs / PICTURES
  const moment = Math.round((Math.floor(at / step) + 0.5) * step)
  const [ready, setReady] = useState(false)
  useEffect(() => {
    if (!frames) return
    const draw = (): void => {
      const picture = frames.get(moment, step * 3)
      if (!picture || !canvas.current) return
      Object.assign(canvas.current, { width: picture.width, height: picture.height })
      canvas.current.getContext('2d')!.drawImage(picture, 0, 0)
      setReady(true)
    }
    draw()
    const stop = frames.watch(draw)
    frames.want([moment])
    return stop
  }, [frames, moment, step])
  const mark = clip.markers.findIndex((ms) => Math.abs(ms - at) < (clip.durationMs / Math.max(1, width)) * 5)
  return (
    <div className="clip-peek" style={{ left: clamp(x, PEEK_WIDTH / 2, width - PEEK_WIDTH / 2) }} aria-hidden="true">
      <canvas ref={canvas} hidden={!ready} />
      <span>{timeWithTenths(at)}{mark >= 0 && `, moment ${mark + 1}`}</span>
    </div>
  )
}
