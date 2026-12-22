// Draws the pictures that give layers round corners: opaque inside, transparent outside.
import { crc32, deflateSync } from 'node:zlib'
import type { LayerEffects, Rect } from '@shared/types'
import type { Size } from './effects'

export type Shape = NonNullable<LayerEffects['shape']>

/** Of the shorter side */
const CORNER = 0.1
/** Larger ones look no better, because the engine stretches the mask smoothly. */
const MAX_SIDE = 1280

/** `area` is the part of the picture that is shown. A circle is as large as fits in its middle. */
export function drawMask(picture: Size, area: Rect, shape: Shape): Buffer {
  const scale = Math.min(1, MAX_SIDE / Math.max(picture.width, picture.height))
  const [width, height] = [picture.width, picture.height].map((side) => Math.max(1, Math.round(side * scale))) as [number, number]
  const short = Math.min(area.width, area.height) * scale
  const [halfWidth, halfHeight] = shape === 'circle' ? [short / 2, short / 2] : [(area.width * scale) / 2, (area.height * scale) / 2]
  const radius = shape === 'circle' ? short / 2 : short * CORNER
  const middle = { x: (area.x + area.width / 2) * scale, y: (area.y + area.height / 2) * scale }

  // One filter byte, then red, green, blue and alpha for every pixel.
  const stride = 1 + width * 4
  const rows = Buffer.alloc(stride * height, 0xff)
  for (let y = 0; y < height; y++) {
    rows[y * stride] = 0
    const dy = Math.abs(y + 0.5 - middle.y) - (halfHeight - radius)
    for (let x = 0; x < width; x++) {
      const dx = Math.abs(x + 0.5 - middle.x) - (halfWidth - radius)
      const outside = Math.hypot(Math.max(dx, 0), Math.max(dy, 0)) + Math.min(Math.max(dx, dy), 0) - radius
      rows[y * stride + 1 + x * 4 + 3] = Math.round(255 * Math.min(1, Math.max(0, 0.5 - outside)))
    }
  }
  return png(width, height, rows)
}

function png(width: number, height: number, rows: Buffer): Buffer {
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width, 0)
  header.writeUInt32BE(height, 4)
  // 8 bits per value, red green blue alpha
  header.set([8, 6], 8)
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header), chunk('IDAT', deflateSync(rows, { level: 1 })), chunk('IEND', Buffer.alloc(0)),
  ])
}

function chunk(type: string, data: Buffer): Buffer {
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data])
  const [length, check] = [Buffer.alloc(4), Buffer.alloc(4)]
  length.writeUInt32BE(data.length)
  check.writeUInt32BE(crc32(body))
  return Buffer.concat([length, body, check])
}
