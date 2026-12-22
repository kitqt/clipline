// Words on the picture. The preview and the finished clip are drawn by the same code, so they look the same.
import { clamp } from './parts'
import type { Box, Size } from './shape'

export interface TextBox {
  id: number
  words: string
  /** Height of the letters as a share of the shorter side of the picture */
  size: number
  /** One of TEXT_COLORS */
  color: string
  /** Where the middle of the box lies, 0..1 */
  x: number
  y: number
  /** A dark plate behind the words */
  plate: boolean
}

/** Part of the clip, not of the app, so these are the same in every theme. */
export const TEXT_COLORS = [
  { value: '#ffffff', label: 'White' }, { value: '#111114', label: 'Black' }, { value: '#ffd84d', label: 'Yellow' },
  { value: '#ff6b5e', label: 'Red' }, { value: '#5fd38a', label: 'Green' }, { value: '#6fb1ff', label: 'Blue' },
] as const
export const TEXT_SIZE = { min: 0.04, max: 0.3, start: 0.1 } as const
export const MAX_TEXTS = 6

const PLATE = 'rgb(0 0 0 / 0.68)'
const LINE = 1.2
/** Widest a line may get before it wraps, as a share of the picture */
const WIDEST = 0.92

const fontOf = (px: number): string => `700 ${px}px "Inter Variable", system-ui, sans-serif`

export const NEW_WORDS = 'Your text'
export const newText = (id: number): TextBox => ({ id, words: NEW_WORDS, size: TEXT_SIZE.start, color: TEXT_COLORS[0].value, x: 0.5, y: 0.85, plate: false })

export interface TextLayout extends Box {
  lines: string[]
  /** Font size and the space around the words, in pixels */
  px: number
  pad: number
}

/** Where everything goes on a picture of this size. `measure` gives the width of a line at a font size. */
export function layoutText(text: TextBox, picture: Size, measure: (line: string, px: number) => number): TextLayout {
  const px = text.size * Math.min(picture.width, picture.height)
  const pad = px * 0.3
  const lines = text.words.split('\n').flatMap((line) => wrap(line, picture.width * WIDEST - pad * 2, (part) => measure(part, px)))
  const width = Math.max(px, ...lines.map((line) => measure(line, px))) + pad * 2
  const height = lines.length * px * LINE + pad
  // The whole box stays on the picture as long as it fits there.
  const place = (middle: number, size: number, room: number): number => (size >= room ? (room - size) / 2 : clamp(middle * room - size / 2, 0, room - size))
  return { x: place(text.x, width, picture.width), y: place(text.y, height, picture.height), width, height, lines, px, pad }
}

function wrap(line: string, room: number, measure: (part: string) => number): string[] {
  const lines: string[] = []
  let current = ''
  for (const word of line.split(/\s+/)) {
    const longer = current ? `${current} ${word}` : word
    if (current && measure(longer) > room) {
      lines.push(current)
      current = word
    } else current = longer
  }
  return [...lines, current]
}

export function measureWith(context: CanvasRenderingContext2D): (line: string, px: number) => number {
  return (line, px) => {
    context.font = fontOf(px)
    return context.measureText(line).width
  }
}

export function drawTexts(context: CanvasRenderingContext2D, texts: TextBox[], picture: Size): void {
  context.clearRect(0, 0, picture.width, picture.height)
  for (const text of texts) {
    if (!text.words.trim()) continue
    const { x, y, width, height, lines, px, pad } = layoutText(text, picture, measureWith(context))
    context.save()
    if (text.plate) {
      context.fillStyle = PLATE
      context.beginPath()
      context.roundRect(x, y, width, height, px * 0.18)
      context.fill()
    } else {
      // Keeps the words readable over bright and busy pictures.
      context.shadowColor = text.color === '#111114' ? 'rgb(255 255 255 / 0.55)' : 'rgb(0 0 0 / 0.7)'
      context.shadowBlur = px * 0.16
    }
    context.font = fontOf(px)
    context.textAlign = 'center'
    context.textBaseline = 'middle'
    context.fillStyle = text.color
    lines.forEach((line, index) => context.fillText(line, x + width / 2, y + pad / 2 + (index + 0.53) * px * LINE))
    context.restore()
  }
}

/** The words as a see-through PNG of exactly the finished picture's size; null without any. */
export async function renderOverlay(texts: TextBox[], picture: Size): Promise<string | null> {
  if (!texts.some(({ words }) => words.trim())) return null
  await document.fonts.load(fontOf(40))
  const canvas = Object.assign(document.createElement('canvas'), picture)
  drawTexts(canvas.getContext('2d')!, texts, picture)
  return canvas.toDataURL('image/png')
}
