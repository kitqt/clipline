// All stage arithmetic, in canvas pixels (1920x1080). No DOM, so it can be tested on its own.
import { CANVAS } from '@shared/constants'
import type { Layer, LayerEffects, Rect } from '@shared/types'

export type Handle = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw'
export const HANDLES: Handle[] = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w']

type Axis = 'x' | 'y'
export interface Guide {
  axis: Axis
  at: number
}
export interface Placed {
  rect: Rect
  /** Lines the layer has snapped to */
  guides: Guide[]
}
export interface Point {
  x: number
  y: number
}
export type Crop = NonNullable<LayerEffects['crop']>
interface SnapOptions {
  /** The other visible layers */
  others: Rect[]
  /** How close counts as touching */
  reach: number
}

export const STAGE: Rect = { x: 0, y: 0, ...CANVAS }
export const NO_CROP: Crop = { left: 0, top: 0, right: 0, bottom: 0 }
/** Smaller than this is hard to grab, so only typed numbers can go below it */
export const MIN_SIZE = 40
/** What typed numbers can reach; src/main/scenes/sceneStore.ts refuses less */
export const LEAST_SIZE = 8
/** This share of each direction always stays, however much is cut away */
export const LEAST_LEFT = 0.1
/** This much of a layer always stays on the stage, so it can be grabbed again. */
export const KEEP_VISIBLE = 60

const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value))
const length = (rect: Rect, axis: Axis): number => (axis === 'x' ? rect.width : rect.height)
const roundRect = (rect: Rect): Rect => ({
  x: Math.round(rect.x), y: Math.round(rect.y), width: Math.round(rect.width), height: Math.round(rect.height),
})

/** Shifts a rect that has left the stage just far enough back to stay reachable. */
export function keepOnStage(rect: Rect): Rect {
  const hold = (start: number, size: number, stage: number): number => {
    const keep = Math.min(KEEP_VISIBLE, size)
    return clamp(start, keep - size, stage - keep)
  }
  const { x, y, width, height } = roundRect(rect)
  return { x: hold(x, width, STAGE.width), y: hold(y, height, STAGE.height), width, height }
}

const snapLines = (axis: Axis, others: Rect[]): number[] =>
  [STAGE, ...others].flatMap((rect) => [rect[axis], rect[axis] + length(rect, axis) / 2, rect[axis] + length(rect, axis)])

/** The smallest shift that puts one of the points on a line, or null when none is within reach. */
function nearest(points: number[], lines: number[], reach: number): { shift: number; at: number } | null {
  let best: { shift: number; at: number } | null = null
  for (const point of points) {
    for (const at of lines) {
      const shift = at - point
      if (Math.abs(shift) <= reach && (!best || Math.abs(shift) < Math.abs(best.shift))) best = { shift, at }
    }
  }
  return best
}

export function move(start: Rect, dx: number, dy: number, { others, reach }: SnapOptions): Placed {
  const wanted = { ...start, x: start.x + dx, y: start.y + dy }
  const guides: Guide[] = []
  for (const axis of ['x', 'y'] as const) {
    const from = wanted[axis]
    const size = length(start, axis)
    const snap = nearest([from, from + size / 2, from + size], snapLines(axis, others), reach)
    if (!snap) continue
    wanted[axis] += snap.shift
    guides.push({ axis, at: snap.at })
  }
  return { rect: keepOnStage(wanted), guides }
}

/** Resizes from an edge or corner; the opposite side stays where it is. */
export function resize(
  start: Rect, handle: Handle, dx: number, dy: number, { others, reach, keepRatio }: SnapOptions & { keepRatio: boolean },
): Placed {
  const side = {
    x: handle.includes('e') ? 1 : handle.includes('w') ? -1 : 0,
    y: handle.includes('s') ? 1 : handle.includes('n') ? -1 : 0,
  }
  // A layer that is already smaller than the minimum may stay so, but not shrink further.
  const minWidth = Math.min(MIN_SIZE, start.width)
  const minHeight = Math.min(MIN_SIZE, start.height)
  const edge = (axis: Axis, size: number): number =>
    side[axis] > 0 ? start[axis] + size : start[axis] + length(start, axis) - size
  const snapEdge = (axis: Axis, size: number) =>
    side[axis] === 0 ? null : nearest([edge(axis, size)], snapLines(axis, others), reach)

  let width = start.width + side.x * dx
  let height = start.height + side.y * dy
  if (keepRatio) {
    let scale = Math.max(side.x ? width / start.width : 0, side.y ? height / start.height : 0)
    const snapX = snapEdge('x', start.width * scale)
    const snapY = snapEdge('y', start.height * scale)
    // Only one edge can land exactly on a line while the shape is fixed: the closer one.
    if (snapX && (!snapY || Math.abs(snapX.shift) <= Math.abs(snapY.shift))) scale += (side.x * snapX.shift) / start.width
    else if (snapY) scale += (side.y * snapY.shift) / start.height
    scale = Math.max(scale, minWidth / start.width, minHeight / start.height)
    width = start.width * scale
    height = start.height * scale
  } else {
    width = Math.max(minWidth, width + side.x * (snapEdge('x', width)?.shift ?? 0))
    height = Math.max(minHeight, height + side.y * (snapEdge('y', height)?.shift ?? 0))
  }
  width = Math.round(width)
  height = Math.round(height)

  // An edge that is not being dragged grows evenly on both sides.
  const place = (axis: Axis, size: number): number =>
    side[axis] > 0 ? start[axis]
      : side[axis] < 0 ? start[axis] + length(start, axis) - size
        : start[axis] - (size - length(start, axis)) / 2
  const rect = keepOnStage({ x: place('x', width), y: place('y', height), width, height })
  return { rect, guides: touching(rect, handle, others) }
}

/** The lines that the dragged edges lie on */
function touching(rect: Rect, handle: Handle, others: Rect[]): Guide[] {
  const edges: [Axis, number][] = []
  if (handle.includes('w')) edges.push(['x', rect.x])
  if (handle.includes('e')) edges.push(['x', rect.x + rect.width])
  if (handle.includes('n')) edges.push(['y', rect.y])
  if (handle.includes('s')) edges.push(['y', rect.y + rect.height])
  return edges.flatMap(([axis, edge]) => {
    const line = nearest([edge], snapLines(axis, others), 0.5)
    return line ? [{ axis, at: line.at }] : []
  })
}

export const nudge = (rect: Rect, dx: number, dy: number): Rect => keepOnStage({ ...rect, x: rect.x + dx, y: rect.y + dy })

/** New width, same shape. A layer in a corner stays in that corner. */
export function setWidth(rect: Rect, wanted: number): Rect {
  const width = Math.max(wanted, MIN_SIZE, (MIN_SIZE * rect.width) / rect.height)
  const height = (rect.height / rect.width) * width
  const along = (start: number, before: number, after: number, stage: number): number => {
    const room = stage - before
    return (room === 0 ? 0.5 : clamp(start / room, 0, 1)) * (stage - after)
  }
  return keepOnStage({
    x: along(rect.x, rect.width, width, STAGE.width), y: along(rect.y, rect.height, height, STAGE.height), width, height,
  })
}

/** A typed width or height. The top left corner stays where it is. */
export function setSize(rect: Rect, wanted: { width?: number; height?: number }, keepRatio: boolean): Rect {
  let width = Math.max(LEAST_SIZE, wanted.width ?? rect.width)
  let height = Math.max(LEAST_SIZE, wanted.height ?? rect.height)
  if (keepRatio) {
    const ratio = rect.width / rect.height
    if (wanted.width === undefined) width = height * ratio
    else height = width / ratio
    const grow = Math.max(1, LEAST_SIZE / width, LEAST_SIZE / height)
    width *= grow
    height *= grow
  }
  return keepOnStage({ ...rect, width, height })
}

/** As large as possible with the whole picture still on the stage. `ratio` is width divided by height. */
export const fitStage = (ratio: number): Rect => {
  const scale = Math.min(STAGE.width / ratio, STAGE.height)
  return centred(scale * ratio, scale)
}
/** Just large enough to leave no empty edges; what sticks out is not in the picture. */
export const fillStage = (ratio: number): Rect => {
  const scale = Math.max(STAGE.width / ratio, STAGE.height)
  return centred(scale * ratio, scale)
}

export type Edge = 'left' | 'centre' | 'right' | 'top' | 'middle' | 'bottom'
export function align(rect: Rect, edge: Edge): Rect {
  const x = { left: 0, centre: (STAGE.width - rect.width) / 2, right: STAGE.width - rect.width }
  const y = { top: 0, middle: (STAGE.height - rect.height) / 2, bottom: STAGE.height - rect.height }
  return roundRect({ ...rect, x: edge in x ? x[edge as keyof typeof x] : rect.x, y: edge in y ? y[edge as keyof typeof y] : rect.y })
}

/** Same middle, new size. */
export const resizeAround = (rect: Rect, width: number, height: number): Rect =>
  keepOnStage({ x: rect.x + (rect.width - width) / 2, y: rect.y + (rect.height - height) / 2, width, height })

export const centred = (width: number, height: number): Rect =>
  roundRect({ x: (STAGE.width - width) / 2, y: (STAGE.height - height) / 2, width, height })

export const contains = (rect: Rect, point: Point): boolean =>
  point.x >= rect.x && point.x <= rect.x + rect.width && point.y >= rect.y && point.y <= rect.y + rect.height

export const coversStage = (rect: Rect): boolean =>
  rect.x <= 0 && rect.y <= 0 && rect.x + rect.width >= STAGE.width && rect.y + rect.height >= STAGE.height

/** The layer a click lands on. Locked layers only win when nothing else is there, so a locked frame on top never gets in the way. */
export function layerAt(layers: Layer[], point: Point): Layer | null {
  const hits = layers.filter((layer) => layer.visible && contains(layer.rect, point))
  return hits.find((layer) => !layer.locked) ?? hits[0] ?? null
}

/* ---------- Cropping: what stays of a layer keeps its place and size on the stage ---------- */

/** Where the whole picture would be, had nothing been cut away. */
export function uncropped(rect: Rect, { left, top, right, bottom }: Crop = NO_CROP): Rect {
  const width = rect.width / (1 - left - right)
  const height = rect.height / (1 - top - bottom)
  return { x: rect.x - left * width, y: rect.y - top * height, width, height }
}

export function cropTo(full: Rect, crop: Crop): { rect: Rect; crop: Crop } {
  const exact = (share: number): number => Math.round(share * 10_000) / 10_000
  const near = (share: number): number => exact(clamp(share, 0, 1 - LEAST_LEFT))
  const far = (share: number, taken: number): number => exact(clamp(share, 0, 1 - LEAST_LEFT - taken))
  const left = near(crop.left)
  const top = near(crop.top)
  const right = far(crop.right, left)
  const bottom = far(crop.bottom, top)
  const rect = keepOnStage({
    x: full.x + left * full.width, y: full.y + top * full.height,
    width: Math.max(LEAST_SIZE, (1 - left - right) * full.width), height: Math.max(LEAST_SIZE, (1 - top - bottom) * full.height),
  })
  return { rect, crop: { left, top, right, bottom } }
}

/** Pulls one edge or corner of what is visible, inwards to cut or outwards to bring back. */
export function dragCrop(
  start: Rect, before: Crop, handle: Handle, dx: number, dy: number, { others, reach }: SnapOptions,
): Placed & { crop: Crop } {
  const full = uncropped(start, before)
  const crop = { ...before }
  const pull = (axis: Axis, travel: number, near: 'left' | 'top', far: 'right' | 'bottom', side: number): void => {
    if (!side) return
    const size = length(full, axis)
    const least = Math.min(Math.max(LEAST_LEFT, MIN_SIZE / size), 1 - before[near] - before[far])
    const from = start[axis] + (side > 0 ? length(start, axis) : 0) + travel
    const at = from + (nearest([from], snapLines(axis, others), reach)?.shift ?? 0)
    const [key, other] = side > 0 ? [far, near] : [near, far]
    const share = side > 0 ? 1 - (at - full[axis]) / size : (at - full[axis]) / size
    crop[key] = clamp(share, 0, 1 - least - before[other])
  }
  pull('x', dx, 'left', 'right', handle.includes('e') ? 1 : handle.includes('w') ? -1 : 0)
  pull('y', dy, 'top', 'bottom', handle.includes('s') ? 1 : handle.includes('n') ? -1 : 0)
  const placed = cropTo(full, crop)
  return { ...placed, guides: touching(placed.rect, handle, others) }
}

/** The largest square in the middle, which is what a round picture shows. */
export function squareCrop(full: Rect): Crop {
  const spare = (side: number, other: number): number => Math.max(0, (1 - other / side) / 2)
  const x = spare(full.width, full.height)
  const y = spare(full.height, full.width)
  return cropTo(full, { left: x, right: x, top: y, bottom: y }).crop
}
