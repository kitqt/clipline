import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react'
import type { Clip } from '@shared/types'
import { mediaUrl } from '@/lib/api'
import type { Draft } from './draft'
import { useSize } from './hooks'
import { cropBox, fitInside, moveCrop, WHOLE, type Crop, type Size } from './shape'
import { drawTexts, layoutText, measureWith, type TextBox } from './text'
import type { Player } from './usePlayer'

const ARROWS: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }

/** The picture as it will be: cut to its shape and with the text on it. While the shape is being chosen, all of the original shows. */
export function EditStage({ clip, player, draft, choosingShape, selectedText, onToggle, onCrop, onText, onSelectText, onRemoveText, onSettle, children }: {
  clip: Clip
  player: Player
  draft: Draft
  choosingShape: boolean
  selectedText: number | null
  onToggle: () => void
  onCrop: (crop: Crop) => void
  onText: (text: TextBox) => void
  onSelectText: (id: number) => void
  onRemoveText: (id: number) => void
  onSettle: () => void
  children?: ReactNode
}) {
  const [room, size] = useSize<HTMLDivElement>()
  const cut = cropBox(clip, draft.crop)
  const shown = choosingShape ? WHOLE : cut
  const frame = fitInside((clip.width * shown.width) / (clip.height * shown.height), size)
  /** The original at the size at which the part that shows fills the frame */
  const picture = { width: frame.width / shown.width, height: frame.height / shown.height }
  const result: Size = { width: picture.width * cut.width, height: picture.height * cut.height }
  const place = choosingShape ? { left: cut.x * picture.width, top: cut.y * picture.height } : { left: 0, top: 0 }
  return (
    <div className="clip-screen" ref={room}>
      <div className="clip-frame" style={{ left: frame.x, top: frame.y, width: frame.width, height: frame.height }}>
        <video
          ref={player.ref} src={mediaUrl('video', clip.id)} playsInline preload="auto" onClick={onToggle}
          style={{ width: picture.width, height: picture.height, left: -shown.x * picture.width, top: -shown.y * picture.height }}
        />
        {choosingShape && draft.crop && <CropFrame clip={clip} crop={draft.crop} picture={picture} style={{ ...place, ...result }} onCrop={onCrop} onSettle={onSettle} />}
        <Texts
          texts={draft.texts} picture={result} place={place} fixed={choosingShape} selected={selectedText}
          onText={onText} onSelect={onSelectText} onRemove={onRemoveText} onSettle={onSettle}
        />
      </div>
      {children}
    </div>
  )
}

/** Follows the pointer from where it was pressed, in pixels. */
function useDrag(onMove: (dx: number, dy: number, first: boolean) => void, onEnd: () => void) {
  const from = useRef<{ x: number; y: number } | null>(null)
  return {
    onPointerDown: (event: PointerEvent<HTMLElement>): void => {
      if (event.button !== 0) return
      event.preventDefault()
      event.currentTarget.setPointerCapture(event.pointerId)
      event.currentTarget.focus({ preventScroll: true })
      from.current = { x: event.clientX, y: event.clientY }
      onMove(0, 0, true)
    },
    onPointerMove: (event: PointerEvent<HTMLElement>): void => {
      if (from.current) onMove(event.clientX - from.current.x, event.clientY - from.current.y, false)
    },
    onLostPointerCapture: (): void => {
      from.current = null
      onEnd()
    },
  }
}

function CropFrame({ clip, crop, picture, style, onCrop, onSettle }: {
  clip: Clip
  crop: Crop
  picture: Size
  style: { left: number; top: number } & Size
  onCrop: (crop: Crop) => void
  onSettle: () => void
}) {
  const start = useRef(crop)
  const drag = useDrag((dx, dy, first) => {
    if (first) start.current = crop
    else onCrop(moveCrop(clip, start.current, dx / picture.width, dy / picture.height))
  }, onSettle)
  const onKeyDown = (event: KeyboardEvent): void => {
    const arrow = ARROWS[event.key]
    if (!arrow) return
    event.preventDefault()
    event.stopPropagation()
    const step = event.shiftKey ? 0.05 : 0.01
    onCrop(moveCrop(clip, crop, arrow[0] * step, arrow[1] * step))
  }
  return <div className="clip-crop" style={style} tabIndex={0} role="group" aria-label="What stays in the picture. Move it with the arrow keys" {...drag} onKeyDown={onKeyDown} onKeyUp={onSettle} />
}

function Texts({ texts, picture, place, fixed, selected, onText, onSelect, onRemove, onSettle }: {
  texts: TextBox[]
  picture: Size
  place: { left: number; top: number }
  /** Shown, but not to be moved right now */
  fixed: boolean
  selected: number | null
  onText: (text: TextBox) => void
  onSelect: (id: number) => void
  onRemove: (id: number) => void
  onSettle: () => void
}) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const [measure, setMeasure] = useState<ReturnType<typeof measureWith> | null>(null)
  const [guide, setGuide] = useState({ x: false, y: false })
  const [fontReady, setFontReady] = useState(false)
  const { width, height } = picture
  const any = texts.length > 0
  useEffect(() => {
    if (!any) return
    setMeasure(() => measureWith(document.createElement('canvas').getContext('2d')!))
    void document.fonts.load('700 40px "Inter Variable"').then(() => setFontReady(true))
  }, [any])
  useEffect(() => {
    const target = canvas.current
    if (!target || width < 1) return
    const scale = devicePixelRatio
    Object.assign(target, { width: Math.round(width * scale), height: Math.round(height * scale) })
    const context = target.getContext('2d')!
    context.scale(scale, scale)
    drawTexts(context, texts, { width, height })
  }, [texts, width, height, fontReady])
  if (!any) return null
  return (
    <div className="clip-texts" style={{ ...place, width, height }}>
      <canvas ref={canvas} aria-hidden="true" />
      {!fixed && measure && texts.map((text) => (
        <TextHandle
          key={text.id} text={text} picture={picture} measure={measure} selected={text.id === selected}
          onText={onText} onSelect={onSelect} onRemove={onRemove} onSettle={onSettle} onGuide={setGuide}
        />
      ))}
      {guide.x && <span className="clip-guide" data-axis="x" />}
      {guide.y && <span className="clip-guide" data-axis="y" />}
    </div>
  )
}

/** This close to the middle, text jumps to it */
const CENTER_PX = 6

function TextHandle({ text, picture, measure, selected, onText, onSelect, onRemove, onSettle, onGuide }: {
  text: TextBox
  picture: Size
  measure: ReturnType<typeof measureWith>
  selected: boolean
  onText: (text: TextBox) => void
  onSelect: (id: number) => void
  onRemove: (id: number) => void
  onSettle: () => void
  onGuide: (guide: { x: boolean; y: boolean }) => void
}) {
  const box = layoutText(text, picture, measure)
  const start = useRef({ x: 0, y: 0 })
  /** Stores where the box really ends up, so that dragging back from an edge answers at once. */
  const moveTo = (x: number, y: number): void => {
    const moved = layoutText({ ...text, x, y }, picture, measure)
    onText({ ...text, x: (moved.x + moved.width / 2) / picture.width, y: (moved.y + moved.height / 2) / picture.height })
  }
  const drag = useDrag((dx, dy, first) => {
    if (first) {
      start.current = { x: box.x + box.width / 2, y: box.y + box.height / 2 }
      return onSelect(text.id)
    }
    const [x, y] = [start.current.x + dx, start.current.y + dy]
    const guide = { x: Math.abs(x - picture.width / 2) < CENTER_PX, y: Math.abs(y - picture.height / 2) < CENTER_PX }
    onGuide(guide)
    moveTo(guide.x ? 0.5 : x / picture.width, guide.y ? 0.5 : y / picture.height)
  }, () => {
    onGuide({ x: false, y: false })
    onSettle()
  })
  const onKeyDown = (event: KeyboardEvent): void => {
    const arrow = ARROWS[event.key]
    const remove = event.key === 'Delete' || event.key === 'Backspace'
    if (!arrow && !remove) return
    event.preventDefault()
    event.stopPropagation()
    if (remove) return onRemove(text.id)
    const step = event.shiftKey ? 0.05 : 0.01
    moveTo(text.x + arrow![0] * step, text.y + arrow![1] * step)
  }
  return (
    <div
      className="clip-text" role="button" tabIndex={0} aria-label={`Text “${text.words}”. Move it with the arrow keys`} aria-pressed={selected}
      style={{ left: box.x, top: box.y, width: box.width, height: box.height }} {...drag} onFocus={() => onSelect(text.id)} onKeyDown={onKeyDown} onKeyUp={onSettle}
    />
  )
}
