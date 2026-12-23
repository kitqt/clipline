import { useImperativeHandle, useRef, type CSSProperties, type MouseEvent, type PointerEvent, type ReactNode, type Ref } from 'react'
import { LockSimple, Warning } from '@phosphor-icons/react'
import { CANVAS } from '@shared/constants'
import type { CaptureOptions, Layer, Rect } from '@shared/types'
import { useAway } from '@/lib/away'
import { usePreview } from '@/lib/preview'
import { contains, dragCrop, HANDLES, layerAt, move, NO_CROP, resize, uncropped, type Guide, type Handle, type Point } from './geometry'
import { LINE_HEIGHT } from './hooks'
import { KIND_ICONS } from './icons'
import { changeEffects, imageName, placeLayer, sourceProblem } from './model'

/** Screen pixels the pointer must travel before a click becomes a drag */
const DRAG_START = 3
/** Screen pixels within which edges snap */
const SNAP_REACH = 8

interface Press {
  startX: number
  startY: number
  layer: Layer
  handle: Handle | null
  /** The layer was selected before this press, so a plain click may pick what lies above it */
  wasSelected: boolean
}

/** What a layer looks like while it is being dragged. Nothing is saved until it is let go. */
export interface Drag {
  id: string
  patch: Partial<Layer>
  guides: Guide[]
}

const percent = (value: number, of: number): string => `${(value / of) * 100}%`
const box = (rect: Rect): CSSProperties => ({
  left: percent(rect.x, CANVAS.width), top: percent(rect.y, CANVAS.height),
  width: percent(rect.width, CANVAS.width), height: percent(rect.height, CANVAS.height),
})

/**
 * The 16:9 stage. It always draws the layers as labelled boxes with handles. While `picture` is true the engine
 * draws the live picture on top of all that; the pointer still reaches this element, and the picture steps
 * aside during a drag so that the handles and guide lines can be seen. The marks along the edges lie outside
 * the picture, so they show where the selected layer is at any time.
 */
export function Stage({ layers, selected, options, picture, cropping, linked, drag, children, onDrag, onSelect, onDrop, onMenu, onPictureFail, ref }: {
  /** With what is being dragged already in its new place */
  layers: Layer[]
  selected: Layer | null
  options: CaptureOptions | null
  picture: boolean
  /** Handles cut parts away instead of changing the size */
  cropping: boolean
  /** Sizes keep their proportions, unless Shift is held */
  linked: boolean
  drag: Drag | null
  /** Shown in the middle when there is nothing to draw */
  children: ReactNode
  onDrag: (drag: Drag | null) => void
  onSelect: (layerId: string | null) => void
  onDrop: (drag: Drag) => void
  onMenu: (event: MouseEvent) => void
  onPictureFail: () => void
  ref: Ref<{ cancelDrag: () => boolean; element: HTMLElement | null }>
}) {
  const stage = useRef<HTMLDivElement>(null)
  const press = useRef<Press | null>(null)
  const away = useAway()
  const shownLayers = layers.filter((layer) => layer.visible)
  usePreview(stage, picture && !away && !drag && shownLayers.length > 0, onPictureFail)

  const stop = (): void => {
    press.current = null
    onDrag(null)
  }
  useImperativeHandle(ref, () => ({
    cancelDrag: () => {
      if (!press.current) return false
      stop()
      return true
    },
    get element() {
      return stage.current
    },
  }))

  const canvasPerPixel = (): number => CANVAS.width / stage.current!.getBoundingClientRect().width
  const toCanvas = (event: MouseEvent): Point => {
    const { left, top } = stage.current!.getBoundingClientRect()
    return { x: (event.clientX - left) * canvasPerPixel(), y: (event.clientY - top) * canvasPerPixel() }
  }

  const onPointerDown = (event: PointerEvent<HTMLDivElement>): void => {
    if (event.button !== 0 || (event.target as HTMLElement).closest('button')) return
    const point = toCanvas(event)
    const handle = ((event.target as HTMLElement).dataset['handle'] ?? null) as Handle | null
    // Keep hold of the selected layer even when another one lies over it.
    const keep = selected?.visible && !selected.locked && (handle || contains(selected.rect, point)) ? selected : null
    const layer = keep ?? layerAt(layers, point)
    if (layer?.id !== selected?.id) onSelect(layer?.id ?? null)
    if (!layer) return
    press.current = { startX: event.clientX, startY: event.clientY, layer, handle, wasSelected: keep !== null }
    event.currentTarget.setPointerCapture(event.pointerId)
  }

  const onPointerMove = (event: PointerEvent): void => {
    const current = press.current
    if (!current || current.layer.locked) return
    const { layer, handle } = current
    const travelX = event.clientX - current.startX
    const travelY = event.clientY - current.startY
    if (!drag && Math.hypot(travelX, travelY) < DRAG_START) return
    const scale = canvasPerPixel()
    const [dx, dy] = [travelX * scale, travelY * scale]
    const snap = { others: shownLayers.filter((other) => other.id !== layer.id).map((other) => other.rect), reach: event.altKey ? 0 : SNAP_REACH * scale }
    if (handle && cropping) {
      const { rect, crop, guides } = dragCrop(layer.rect, layer.effects?.crop ?? NO_CROP, handle, dx, dy, snap)
      return onDrag({ id: layer.id, patch: { rect, effects: changeEffects(layer.effects, { crop }) }, guides })
    }
    const { rect, guides } = handle ? resize(layer.rect, handle, dx, dy, { ...snap, keepRatio: keepsRatio(layer, linked, event.shiftKey) }) : move(layer.rect, dx, dy, snap)
    onDrag({ id: layer.id, patch: placeLayer(layer, rect), guides })
  }

  const onPointerUp = (event: PointerEvent): void => {
    const current = press.current
    // A shortcut can switch the scene in the middle of a drag; then there is nothing left to drop.
    if (drag && layers.some((layer) => layer.id === drag.id)) onDrop(drag)
    else if (current?.wasSelected && !current.handle) onSelect(layerAt(layers, toCanvas(event))?.id ?? null)
    stop()
  }

  const onContextMenu = (event: MouseEvent): void => {
    if (event.target instanceof HTMLButtonElement) return
    const point = toCanvas(event)
    if (!selected || !contains(selected.rect, point)) onSelect(layerAt(layers, point)?.id ?? null)
    stop()
    onMenu(event)
  }

  const editable = selected?.visible && !selected.locked
  return (
    <div className="scenes-stage-fit">
      <div
        ref={stage} className="scenes-stage" tabIndex={0} role="application" data-dragging={drag !== null}
        aria-label="Stage. Arrow keys move the selected layer, Shift with an arrow key moves it further, Delete removes it."
        onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={stop} onContextMenu={onContextMenu}
      >
        <div className="scenes-stage-art">
          {shownLayers.toReversed().map((layer) => <LayerArt key={layer.id} layer={layer} problem={sourceProblem(layer.source, options)} />)}
        </div>
        {shownLayers.length === 0 && <div className="scenes-stage-empty">{children}</div>}
        {drag?.guides.map((guide) => <GuideLine key={`${guide.axis}${guide.at}`} guide={guide} />)}
        {selected && (
          <>
            <Mark axis="x" from={selected.rect.x} size={selected.rect.width} of={CANVAS.width} />
            <Mark axis="y" from={selected.rect.y} size={selected.rect.height} of={CANVAS.height} />
            <div className="scenes-stage-over">
              {cropping && editable && <div className="scenes-stage-full" style={box(uncropped(selected.rect, selected.effects?.crop))} />}
              <div className="scenes-stage-select" style={box(selected.rect)} data-hidden={!selected.visible} data-editable={editable} data-cropping={cropping}>
                {selected.locked && <span className="scenes-stage-lock"><LockSimple size={13} weight="fill" /></span>}
                {editable && HANDLES.map((handle) => <span key={handle} data-handle={handle} />)}
              </div>
              {drag && <SizeTag rect={selected.rect} />}
            </div>
          </>
        )}
      </div>
    </div>
  )
}

/** Letters cannot be stretched, and a plain area has no proportions worth keeping. */
function keepsRatio({ source: { kind } }: Layer, linked: boolean, shift: boolean): boolean {
  return kind === 'text' || (kind === 'color' ? shift : linked !== shift)
}

/** The stretch of the stage's edge that a layer takes up */
function Mark({ axis, from, size, of }: { axis: 'x' | 'y'; from: number; size: number; of: number }) {
  const start = Math.max(0, from)
  const length = Math.min(of, from + size) - start
  return <div className="scenes-stage-mark" data-axis={axis} style={axis === 'x' ? { left: percent(start, of), width: percent(length, of) } : { top: percent(start, of), height: percent(length, of) }} />
}

const TAG_ROOM = 100
function SizeTag({ rect }: { rect: Rect }) {
  const bottom = rect.y + rect.height
  const side = bottom < CANVAS.height - TAG_ROOM ? 'below' : rect.y > TAG_ROOM ? 'above' : 'inside'
  const at = { below: bottom, above: rect.y, inside: CANVAS.height }[side]
  return (
    <div className="scenes-stage-tag" data-side={side} style={{ left: `clamp(72px, ${percent(rect.x + rect.width / 2, CANVAS.width)}, 100% - 72px)`, top: percent(at, CANVAS.height) }}>
      {rect.width} × {rect.height}<span>{rect.x}, {rect.y}</span>
    </div>
  )
}

function GuideLine({ guide }: { guide: Guide }) {
  const style = guide.axis === 'x' ? { left: percent(guide.at, CANVAS.width) } : { top: percent(guide.at, CANVAS.height) }
  return <div className="scenes-stage-guide" data-axis={guide.axis} style={style} />
}

function LayerArt({ layer, problem }: { layer: Layer; problem: string | null }) {
  const { source, rect, effects } = layer
  const look = { ...box(rect), opacity: effects?.opacity, '--round': Math.min(rect.width, rect.height) / 10 } as CSSProperties
  if (source.kind === 'text') {
    const style = { ...look, color: source.color, '--font': source.fontSize, lineHeight: LINE_HEIGHT, scale: effects?.mirror ? '-1 1' : undefined }
    return <div className="scenes-art scenes-art-text" style={style as CSSProperties}>{source.text}</div>
  }
  if (source.kind === 'color') return <div className="scenes-art" data-kind="color" data-shape={effects?.shape} style={{ ...look, background: source.color }} />
  const Icon = problem ? Warning : KIND_ICONS[source.kind]
  return (
    <div className="scenes-art" data-kind={source.kind} data-shape={effects?.shape} data-problem={problem !== null || undefined} style={look}>
      <span className="scenes-art-label">
        <Icon weight={source.kind === 'webcam' && !problem ? 'fill' : 'regular'} />
        <span>{source.kind === 'image' ? imageName(source.path) : layer.name}</span>
      </span>
    </div>
  )
}
