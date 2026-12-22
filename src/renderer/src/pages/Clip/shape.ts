// Cutting the picture to another shape. Positions are shares of the original picture, 0..1.
import type { Aspect, Edit } from '@shared/types'
import { clamp } from './parts'

export type Crop = NonNullable<Edit['crop']>
export interface Size {
  width: number
  height: number
}
export interface Box extends Size {
  x: number
  y: number
}

const RATIO: Record<Aspect, number> = { '16:9': 16 / 9, '9:16': 9 / 16, '1:1': 1, '4:5': 4 / 5 }
export const ratioOf = (aspect: Aspect): number => RATIO[aspect]
export const WHOLE: Box = { x: 0, y: 0, width: 1, height: 1 }

/** Whether the original already has this shape, give or take a few pixels. */
export const hasShape = ({ width, height }: Size, aspect: Aspect): boolean => Math.abs(width / height / RATIO[aspect] - 1) < 0.01

/** The largest piece of that shape, with its middle as close to the chosen point as the picture allows. */
export function cropBox(source: Size, crop: Crop | null): Box {
  if (!crop) return WHOLE
  const share = RATIO[crop.aspect] / (source.width / source.height)
  const width = Math.min(1, share)
  const height = Math.min(1, 1 / share)
  return { x: clamp(crop.x - width / 2, 0, 1 - width), y: clamp(crop.y - height / 2, 0, 1 - height), width, height }
}

/** The crop after its frame was dragged by a share of the picture. It never stores a point the frame cannot reach. */
export function moveCrop(source: Size, crop: Crop, dx: number, dy: number): Crop {
  const from = cropBox(source, crop)
  const { x, y, width, height } = cropBox(source, { ...crop, x: from.x + from.width / 2 + dx, y: from.y + from.height / 2 + dy })
  return { ...crop, x: x + width / 2, y: y + height / 2 }
}

/** Video needs even numbers. */
const even = (value: number): number => Math.max(2, Math.round(value / 2) * 2)

/** How large the finished picture is. */
export function outputSize(source: Size, crop: Crop | null, maxHeight: number | null): Size {
  const box = cropBox(source, crop)
  const [width, height] = [source.width * box.width, source.height * box.height]
  const scale = maxHeight ? Math.min(1, maxHeight / height) : 1
  return { width: even(width * scale), height: even(height * scale) }
}

/** The largest box of a shape inside another, in the middle. */
export function fitInside(ratio: number, room: Size): Box {
  const width = Math.min(room.width, room.height * ratio)
  const height = width / ratio
  return { x: (room.width - width) / 2, y: (room.height - height) / 2, width, height }
}
