import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent, type WheelEvent } from 'react'
import type { Clip } from '@shared/types'
import { formatDuration } from '@/lib/format'
import { timeWithTenths } from '@/lib/words'
import type { FrameSource } from './frames'
import { useSize } from './hooks'
import { clamp, lengthMs, snap, type Edge, type Piece } from './parts'
import type { Size } from './shape'
import { useVideoTime, type Player } from './usePlayer'
import { follow, fromFraction, moveBy, ticksOf, toFraction, zoomBy, type View } from './view'
import { wavePath } from './wave'

/** How close to a mark an edge has to come to jump to it, in pixels */
const SNAP_PX = 8
/** Narrower parts have no room for something to grab; zooming in brings it back */
const GRAB_PX = 28

interface Props {
  clip: Clip
  player: Player
  pieces: Piece[]
  /** Index of the piece under the playhead */
  active: number
  frames: FrameSource | null
  peaks: Float32Array | null
  gain: number
  view: View
  onView: (view: View) => void
  onEdge: (part: number, edge: Edge, toMs: number) => void
  onSettle: () => void
}

/** The whole clip from left to right: what is kept, what was taken out, and where the player is. */
export function Timeline({ clip, player, pieces, active, frames, peaks, gain, view, onView, onEdge, onSettle }: Props) {
  const { durationMs, markers } = clip
  const [area, { width }] = useSize<HTMLDivElement>()
  const zoomed = lengthMs(view) < durationMs - 1
  useFollow(player, view, durationMs, onView)

  const msAt = (clientX: number): number => {
    const box = area.current!.getBoundingClientRect()
    return fromFraction((clientX - box.left) / box.width, view)
  }
  const scrub = (event: PointerEvent): void => {
    if (event.type === 'pointerdown') {
      if (event.button !== 0) return
      player.pause()
      event.currentTarget.setPointerCapture(event.pointerId)
    }
    if (event.currentTarget.hasPointerCapture(event.pointerId)) player.seek(msAt(event.clientX))
  }
  const onWheel = (event: WheelEvent): void => {
    if (event.ctrlKey || event.metaKey) onView(zoomBy(view, Math.exp(-event.deltaY * 0.01), msAt(event.clientX), durationMs))
    else if (zoomed) onView(moveBy(view, ((event.deltaX || event.deltaY) / Math.max(1, width)) * lengthMs(view), durationMs))
  }
  const percent = (ms: number): string => `${toFraction(ms, view) * 100}%`
  return (
    <div className="clip-line" onWheel={onWheel}>
      <div className="clip-line-area" ref={area} onPointerDown={scrub} onPointerMove={scrub}>
        <Ruler view={view} width={width} />
        <div className="clip-line-tracks">
          <Filmstrip frames={frames} view={view} width={width} clip={clip} />
          {peaks && width > 0 && (
            <svg className="clip-line-wave" viewBox={`0 0 ${width} 28`} preserveAspectRatio="none" aria-hidden="true">
              <path d={wavePath(peaks, view, width, 28, gain)} />
            </svg>
          )}
          {pieces.map((piece, index) => {
            const span = (lengthMs(piece) / lengthMs(view)) * width
            return (
              <div
                key={index} className="clip-line-piece" data-out={piece.part === null || undefined} data-active={index === active || undefined}
                style={{ left: percent(piece.startMs), width: `${(lengthMs(piece) / lengthMs(view)) * 100}%` }}
              >
                {piece.part === null && span > 64 && <span>Removed</span>}
                {piece.part !== null && span >= GRAB_PX && (['start', 'end'] as const).map((edge) => (
                  <Handle
                    key={edge} edge={edge} at={edge === 'start' ? piece.startMs : piece.endMs} low={edge === 'start' ? (pieces[index - 1]?.startMs ?? 0) : piece.startMs}
                    high={edge === 'start' ? piece.endMs : (pieces[index + 1]?.endMs ?? durationMs)} msAt={msAt} reachMs={(SNAP_PX / Math.max(1, width)) * lengthMs(view)}
                    targets={() => [...markers, player.at()]} onMove={(ms) => onEdge(piece.part!, edge, ms)} onSettle={onSettle}
                  />
                ))}
              </div>
            )
          })}
        </div>
        {markers.map((ms, index) => <span key={ms} className="clip-line-mark" data-tip={`Moment ${index + 1}, ${timeWithTenths(ms)}`} style={{ left: percent(ms) }} />)}
        <Playhead player={player} view={view} />
      </div>
      {zoomed && <Overview view={view} durationMs={durationMs} onView={onView} />}
    </div>
  )
}

/** Turns the page while playing and after a jump, but lets people look around while it stands still. */
function useFollow(player: Player, view: View, durationMs: number, onView: (view: View) => void): void {
  const latest = useRef({ view, onView })
  latest.current = { view, onView }
  useEffect(() => {
    const video = player.ref.current
    if (!video) return
    const run = (): void => {
      const { view: now, onView: show } = latest.current
      const next = follow(now, video.currentTime * 1000, durationMs)
      if (next !== now) show(next)
    }
    const playing = (): void => void (video.paused || run())
    video.addEventListener('seeking', run)
    video.addEventListener('timeupdate', playing)
    return () => {
      video.removeEventListener('seeking', run)
      video.removeEventListener('timeupdate', playing)
    }
  }, [player.ref, durationMs])
}

const LABEL_PX = 68

function Ruler({ view, width }: { view: View; width: number }) {
  const { stepMs, at } = useMemo(() => ticksOf(view, width, LABEL_PX), [view, width])
  if (!width) return <div className="clip-line-ruler" />
  return (
    <div className="clip-line-ruler" aria-hidden="true">
      {at.map((ms) => (
        <span key={ms} style={{ left: `${toFraction(ms, view) * 100}%` }}>{stepMs < 1000 ? timeWithTenths(ms) : formatDuration(ms)}</span>
      ))}
    </div>
  )
}

const FILM_HEIGHT = 48
/** The pictures lie at fixed moments for each zoom level, so moving along the clip reuses them. */
const stepFor = (leastMs: number): number => {
  let step = 100
  while (step < leastMs) step *= Math.SQRT2
  return step
}

function Filmstrip({ frames, view, width, clip }: { frames: FrameSource | null; view: View; width: number; clip: Clip }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const target = canvas.current!
    const scale = devicePixelRatio
    target.width = Math.round(width * scale)
    target.height = Math.round(FILM_HEIGHT * scale)
    if (!frames || !width) return
    const least = FILM_HEIGHT * clamp(clip.width / clip.height, 0.4, 2.4)
    const perPx = lengthMs(view) / width
    const step = stepFor(least * perPx)
    const tiles: { at: number; x: number; right: number }[] = []
    for (let index = Math.floor(view.startMs / step); index * step < view.endMs; index++) {
      const at = Math.round(clamp((index + 0.5) * step, 0, clip.durationMs - 60))
      tiles.push({ at, x: (index * step - view.startMs) / perPx, right: ((index + 1) * step - view.startMs) / perPx })
    }
    const context = target.getContext('2d')!
    const draw = (): void => {
      context.setTransform(scale, 0, 0, scale, 0, 0)
      for (const { at, x, right } of tiles) {
        const picture = frames.get(at, step * 4)
        if (picture) cover(context, picture, { x: Math.round(x), width: Math.round(right) - Math.round(x) })
      }
    }
    draw()
    const stop = frames.watch(draw)
    // While the view is moving, only the last place is worth fetching.
    const timer = setTimeout(() => frames.want(tiles.map(({ at }) => at)), 80)
    return () => {
      stop()
      clearTimeout(timer)
    }
  }, [frames, view, width, clip.width, clip.height, clip.durationMs])
  return <canvas ref={canvas} className="clip-line-film" aria-hidden="true" />
}

function cover(context: CanvasRenderingContext2D, picture: HTMLCanvasElement, { x, width }: { x: number } & Pick<Size, 'width'>): void {
  const scale = Math.max(width / picture.width, FILM_HEIGHT / picture.height)
  const [w, h] = [width / scale, FILM_HEIGHT / scale]
  context.drawImage(picture, (picture.width - w) / 2, (picture.height - h) / 2, w, h, x, 0, width, FILM_HEIGHT)
}

const KEY_STEPS: Record<string, number> = { ArrowLeft: -100, ArrowDown: -100, ArrowRight: 100, ArrowUp: 100, PageDown: -5000, PageUp: 5000 }

function Handle({ edge, at, low, high, msAt, reachMs, targets, onMove, onSettle }: {
  edge: Edge
  at: number
  low: number
  high: number
  msAt: (clientX: number) => number
  reachMs: number
  targets: () => number[]
  onMove: (toMs: number) => void
  onSettle: () => void
}) {
  const [dragging, setDragging] = useState(false)
  /** How far the pointer was from the edge when the drag began, so that it does not jump, and what it can snap to */
  const drag = useRef({ offMs: 0, targets: [] as number[] })
  const onPointerDown = (event: PointerEvent<HTMLDivElement>): void => {
    if (event.button !== 0) return
    event.stopPropagation()
    event.preventDefault()
    event.currentTarget.setPointerCapture(event.pointerId)
    event.currentTarget.focus({ preventScroll: true })
    // The playhead goes along with the edge, so only where it was counts.
    drag.current = { offMs: msAt(event.clientX) - at, targets: targets().filter((ms) => Math.abs(ms - at) > 1) }
    setDragging(true)
  }
  const onPointerMove = (event: PointerEvent<HTMLDivElement>): void => {
    if (!event.currentTarget.hasPointerCapture(event.pointerId)) return
    event.stopPropagation()
    onMove(snap(msAt(event.clientX) - drag.current.offMs, drag.current.targets, reachMs))
  }
  const onUp = (): void => {
    setDragging(false)
    onSettle()
  }
  const onKeyDown = (event: KeyboardEvent): void => {
    const step = KEY_STEPS[event.key]
    const to = event.key === 'Home' ? low : event.key === 'End' ? high : step === undefined ? null : at + step * (event.shiftKey ? 10 : 1)
    if (to === null) return
    event.preventDefault()
    event.stopPropagation()
    onMove(to)
  }
  return (
    <div
      className="clip-line-handle" data-edge={edge} role="slider" tabIndex={0} aria-label={edge === 'start' ? 'Start of this part' : 'End of this part'}
      aria-valuemin={Math.round(low)} aria-valuemax={Math.round(high)} aria-valuenow={Math.round(at)} aria-valuetext={timeWithTenths(at)}
      onPointerDown={onPointerDown} onPointerMove={onPointerMove} onLostPointerCapture={onUp} onKeyDown={onKeyDown} onKeyUp={onSettle}
    >
      {dragging && <span className="clip-line-time">{timeWithTenths(at)}</span>}
    </div>
  )
}

function Playhead({ player, view }: { player: Player; view: View }) {
  const at = useVideoTime(player.ref, (ms) => Math.round(toFraction(ms, view) * 4000) / 4000)
  return at < 0 || at > 1 ? null : <span className="clip-line-playhead" style={{ left: `${at * 100}%` }} />
}

/** The whole clip in small, with the part that is shown. Drag it to move along. */
function Overview({ view, durationMs, onView }: { view: View; durationMs: number; onView: (view: View) => void }) {
  const grab = useRef(0)
  const msAt = (event: PointerEvent): number => {
    const box = event.currentTarget.getBoundingClientRect()
    return ((event.clientX - box.left) / box.width) * durationMs
  }
  const onDown = (event: PointerEvent): void => {
    event.currentTarget.setPointerCapture(event.pointerId)
    const ms = msAt(event)
    const inside = ms >= view.startMs && ms <= view.endMs
    grab.current = inside ? ms - view.startMs : lengthMs(view) / 2
    if (!inside) onView(moveBy(view, ms - grab.current - view.startMs, durationMs))
  }
  const onMove = (event: PointerEvent): void => {
    if (event.currentTarget.hasPointerCapture(event.pointerId)) onView(moveBy(view, msAt(event) - grab.current - view.startMs, durationMs))
  }
  return (
    <div className="clip-line-overview" onPointerDown={onDown} onPointerMove={onMove}>
      <span style={{ left: `${(view.startMs / durationMs) * 100}%`, width: `${(lengthMs(view) / durationMs) * 100}%` }} />
    </div>
  )
}
