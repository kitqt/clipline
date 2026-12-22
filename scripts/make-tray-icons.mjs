// Draws the tray icons into resources/tray. Run again after changing anything here:
//   node scripts/make-tray-icons.mjs
//
// The mark is a short strip of film with one frame cut out and lifted. The lifted frame shows the state:
// hollow = idle, solid = clipping, disc = recording. An arrow in the corner means auto-upload is on.
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { crc32, deflateSync } from 'node:zlib'

const STATES = ['idle', 'clipping', 'recording']

/** macOS colours template images itself; only their opacity counts. */
const TEMPLATE = { film: '#000000', idle: '#000000', clipping: '#000000', edge: '#000000', recording: '#000000', upload: '#000000' }
/** Every shape's outer colour has at least 3:1 contrast on both the light and the dark Windows taskbar. */
const COLOUR = { film: '#728b96', idle: '#728b96', clipping: '#f5c04a', edge: '#b97a10', recording: '#e2503a', upload: '#2f9c69' }

/* ---------- Drawing ---------- */

const SAMPLES = 8

/** A square image that shapes are painted onto. A shape says whether a point (in pixels) is inside it. */
function createCanvas(size) {
  const pixels = new Float64Array(size * size * 4) // colour already multiplied by opacity
  const paint = (inside, hex) => {
    const colour = hex && [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255)
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        let hits = 0
        for (let sy = 0; sy < SAMPLES; sy++) {
          for (let sx = 0; sx < SAMPLES; sx++) {
            if (inside(x + (sx + 0.5) / SAMPLES, y + (sy + 0.5) / SAMPLES)) hits++
          }
        }
        if (!hits) continue
        const cover = hits / SAMPLES ** 2
        const at = (y * size + x) * 4
        for (let i = 0; i < 4; i++) {
          const added = colour ? (i < 3 ? colour[i] : 1) * cover : 0
          pixels[at + i] = pixels[at + i] * (1 - cover) + added
        }
      }
    }
  }
  return {
    fill: (shape, hex) => paint(shape, hex),
    erase: (shape) => paint(shape, null),
    rgba() {
      const bytes = Buffer.alloc(size * size * 4)
      for (let at = 0; at < pixels.length; at += 4) {
        const alpha = pixels[at + 3]
        for (let i = 0; i < 3; i++) bytes[at + i] = alpha ? Math.round((pixels[at + i] / alpha) * 255) : 0
        bytes[at + 3] = Math.round(alpha * 255)
      }
      return bytes
    },
  }
}

const rect = (left, top, right, bottom) => (x, y) => x >= left && x <= right && y >= top && y <= bottom
const disc = (cx, cy, radius) => (x, y) => (x - cx) ** 2 + (y - cy) ** 2 <= radius ** 2

/** Coordinates are on a 16 x 16 grid; edges are moved to whole pixels so small sizes stay sharp. */
export function drawIcon(size, state, upload, colours) {
  const canvas = createCanvas(size)
  const scale = size / 16
  const px = (units) => Math.round(units * scale)
  const line = Math.max(1, Math.round(0.9 * scale))
  /** Film has a row of small holes just inside both long edges */
  const punch = (columns, top, bottom) => {
    for (const x of columns) {
      canvas.erase(rect(px(x), top + line, px(x + 1), top + line * 2))
      canvas.erase(rect(px(x), bottom - line * 2, px(x + 1), bottom - line))
    }
  }

  // The strip, with a gap where one frame was cut out
  const [stripTop, stripBottom] = [px(6), px(15)]
  canvas.fill(rect(px(0), stripTop, px(4), stripBottom), colours.film)
  canvas.fill(rect(px(11), stripTop, px(15), stripBottom), colours.film)
  punch([0, 2, 12, 14], stripTop, stripBottom)

  // The lifted frame
  const [left, top, right, bottom] = [px(5), px(1), px(10), px(10)]
  const inner = rect(left + line, top + line, right - line, bottom - line)
  if (state === 'recording') {
    const [middle, radius] = [(left + right) / 2, 3.1 * scale]
    canvas.erase(disc(middle, top + radius, radius + scale)) // keeps it clear of the strip
    canvas.fill(disc(middle, top + radius, radius), colours.recording)
  } else if (state === 'clipping') {
    canvas.fill(rect(left, top, right, bottom), colours.edge)
    canvas.fill(inner, colours.clipping)
    punch([6, 8], top, bottom)
  } else {
    canvas.fill(rect(left, top, right, bottom), colours.idle)
    canvas.erase(inner)
  }

  if (upload) drawArrow(canvas, px(11), size, px(5), scale < 2, colours.upload)
  return canvas.rgba()
}

/** An arrow pointing up, from the top edge. Small ones are drawn in whole pixel steps to stay sharp. */
function drawArrow(canvas, left, right, bottom, stepped, colour) {
  const width = right - left
  const middle = (left + right) / 2
  const tip = width % 2 ? 0.5 : 1
  const head = Math.ceil(width / 2)
  const stem = width % 2 ? Math.round(width / 6 - 0.5) + 0.5 : Math.round(width / 6) // half its width, on whole pixels
  canvas.fill((x, y) => y <= head && Math.abs(x - middle) <= (stepped ? Math.floor(y) + tip : y), colour)
  canvas.fill(rect(middle - stem, head, middle + stem, bottom), colour)
}

/* ---------- File formats ---------- */

export function encodePng(size, rgba) {
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type, 'latin1'), data])
    const out = Buffer.alloc(body.length + 8)
    out.writeUInt32BE(data.length, 0)
    body.copy(out, 4)
    out.writeUInt32BE(crc32(body), body.length + 4)
    return out
  }
  const header = Buffer.alloc(13)
  header.writeUInt32BE(size, 0)
  header.writeUInt32BE(size, 4)
  header.set([8, 6], 8) // 8 bits per channel, RGBA
  const rows = Buffer.alloc((size * 4 + 1) * size)
  for (let y = 0; y < size; y++) rgba.copy(rows, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4)
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  return Buffer.concat([signature, chunk('IHDR', header), chunk('IDAT', deflateSync(rows, { level: 9 })), chunk('IEND', Buffer.alloc(0))])
}

/** Uncompressed 32-bit entries, which every version of Windows reads at every size. */
function encodeIco(images) {
  const entries = images.map(({ size, rgba }) => {
    const header = Buffer.alloc(40)
    header.writeUInt32LE(40, 0)
    header.writeInt32LE(size, 4)
    header.writeInt32LE(size * 2, 8) // colour rows plus mask rows
    header.writeUInt16LE(1, 12)
    header.writeUInt16LE(32, 14)
    const colour = Buffer.alloc(size * size * 4)
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const from = (y * size + x) * 4
        const [r, g, b, a] = rgba.subarray(from, from + 4)
        colour.set([b, g, r, a], ((size - 1 - y) * size + x) * 4)
      }
    }
    const mask = Buffer.alloc(Math.ceil(size / 32) * 4 * size) // unused when there is an alpha channel
    return { size, data: Buffer.concat([header, colour, mask]) }
  })
  const directory = Buffer.alloc(6 + entries.length * 16)
  directory.writeUInt16LE(1, 2)
  directory.writeUInt16LE(entries.length, 4)
  let offset = directory.length
  entries.forEach(({ size, data }, index) => {
    const at = 6 + index * 16
    directory.set([size, size, 0, 0], at)
    directory.writeUInt16LE(1, at + 4)
    directory.writeUInt16LE(32, at + 6)
    directory.writeUInt32LE(data.length, at + 8)
    directory.writeUInt32LE(offset, at + 12)
    offset += data.length
  })
  return Buffer.concat([directory, ...entries.map((entry) => entry.data)])
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const folder = join(import.meta.dirname, '../resources/tray')
  rmSync(folder, { recursive: true, force: true })
  mkdirSync(folder, { recursive: true })
  for (const state of STATES) {
    for (const upload of [false, true]) {
      const name = `${state}${upload ? '-upload' : ''}`
      const png = (size, colours) => encodePng(size, drawIcon(size, state, upload, colours))
      writeFileSync(join(folder, `${name}Template.png`), png(16, TEMPLATE))
      writeFileSync(join(folder, `${name}Template@2x.png`), png(32, TEMPLATE))
      const sizes = [16, 20, 24, 32, 48]
      writeFileSync(join(folder, `${name}.ico`), encodeIco(sizes.map((size) => ({ size, rgba: drawIcon(size, state, upload, COLOUR) }))))
    }
  }
  console.log(`wrote ${STATES.length * 2} icons to ${folder}`)
}

export { COLOUR, STATES, TEMPLATE }
