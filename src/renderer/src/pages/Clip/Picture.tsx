import { useEffect, useRef, useState, type PointerEvent, type WheelEvent } from 'react'
import { CornersOut, MagnifyingGlassMinus, MagnifyingGlassPlus } from '@phosphor-icons/react'
import type { Clip } from '@shared/types'
import { Button, IconButton } from '@/components/ui'
import { mediaUrl } from '@/lib/api'
import { useKeys, useSize } from './hooks'
import { clamp } from './parts'
import { fitInside } from './shape'

const MOST = 8

/** A screenshot: fits the page at first, and can be zoomed and moved. */
export function Picture({ clip }: { clip: Clip }) {
  const [room, size] = useSize<HTMLDivElement>()
  /** Null = as large as fits. Otherwise the scale, and how far the middle is from the middle of the room */
  const [zoomed, setZoomed] = useState<{ scale: number; x: number; y: number } | null>(null)
  const [source, setSource] = useState(mediaUrl('video', clip.id))
  const fit = Math.min(1, fitInside(clip.width / clip.height, size).width / clip.width) || 1
  const { scale, x, y } = zoomed ?? { scale: fit, x: 0, y: 0 }
  const drag = useRef<{ x: number; y: number } | null>(null)

  const place = (next: number, nx: number, ny: number): void => {
    if (next <= fit) return setZoomed(null)
    const reach = (picture: number, space: number): number => Math.max(0, (picture * next - space) / 2)
    const [rx, ry] = [reach(clip.width, size.width), reach(clip.height, size.height)]
    setZoomed({ scale: next, x: clamp(nx, -rx, rx), y: clamp(ny, -ry, ry) })
  }
  /** What is under this point, measured from the middle of the room, stays there. */
  const zoom = (factor: number, px = 0, py = 0): void => {
    const next = clamp(scale * factor, fit, MOST)
    place(next, px - ((px - x) * next) / scale, py - ((py - y) * next) / scale)
  }
  const pointOf = (event: { clientX: number; clientY: number }): [number, number] => {
    const box = room.current!.getBoundingClientRect()
    return [event.clientX - box.left - box.width / 2, event.clientY - box.top - box.height / 2]
  }
  const onWheel = (event: WheelEvent): void => {
    if (event.ctrlKey || event.metaKey || !zoomed) zoom(Math.exp(-event.deltaY * (event.ctrlKey ? 0.01 : 0.002)), ...pointOf(event))
    else place(scale, x - event.deltaX, y - event.deltaY)
  }
  const onMove = (event: PointerEvent): void => {
    if (!drag.current) return
    place(scale, event.clientX - drag.current.x, event.clientY - drag.current.y)
  }
  useKeys({ '+': () => zoom(1.25), '=': () => zoom(1.25), '-': () => zoom(0.8), '0': () => setZoomed(null) })
  // A window that became larger may hold the whole picture again.
  useEffect(() => setZoomed((now) => (now && now.scale <= fit ? null : now)), [fit])

  return (
    <>
      <div
        className="clip-screen" ref={room} data-zoomed={zoomed ? '' : undefined} onWheel={onWheel}
        onDoubleClick={(event) => (zoomed ? setZoomed(null) : zoom(1 / scale, ...pointOf(event)))}
        onPointerDown={(event) => {
          if (event.button !== 0 || !zoomed) return
          event.currentTarget.setPointerCapture(event.pointerId)
          drag.current = { x: event.clientX - x, y: event.clientY - y }
        }}
        onPointerMove={onMove} onPointerUp={() => (drag.current = null)} onPointerCancel={() => (drag.current = null)}
      >
        <img
          className="clip-picture-large" src={source} alt={clip.title} draggable={false} onError={() => setSource(mediaUrl('thumb', clip.id))}
          style={{ width: clip.width * scale, height: clip.height * scale, transform: `translate(calc(-50% + ${x}px), calc(-50% + ${y}px))` }}
        />
      </div>
      <div className="clip-controls">
        <div className="clip-buttons">
          <span className="clip-time">{clip.width} × {clip.height}</span>
          <span className="clip-bar-space" />
          <IconButton label="Zoom out" icon={<MagnifyingGlassMinus />} disabled={!zoomed} onClick={() => zoom(0.8)} />
          <span className="clip-percent">{Math.round(scale * 100)}%</span>
          <IconButton label="Zoom in" icon={<MagnifyingGlassPlus />} disabled={scale >= MOST} onClick={() => zoom(1.25)} />
          <Button tone="quiet" disabled={Math.abs(scale - 1) < 0.001} onClick={() => place(1, 0, 0)}>Full size</Button>
          <Button tone="quiet" icon={<CornersOut />} disabled={!zoomed} onClick={() => setZoomed(null)}>Fit</Button>
        </div>
      </div>
    </>
  )
}
