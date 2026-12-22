// What the look of a layer means for the engine. Pure.
import type { LayerEffects, Rect } from '@shared/types'
import { ALIGN_CENTRE, ALIGN_TOP_LEFT, BOUNDS_FIT_INSIDE, BOUNDS_STRETCH, type OsnCrop, type OsnTransform } from './osn'
import { toEngineColor } from './sources'

export interface Size {
  width: number
  height: number
}

export const NO_CROP: OsnCrop = { left: 0, top: 0, right: 0, bottom: 0 }
/** At least this much of a picture stays, whatever is cut away */
const MIN_PIXELS = 2
/** Far outside the picture, yet still "shown", because many sources only start working then */
const PARKED = -100_000

/**
 * The engine fits the picture inside the box on every frame, keeping its proportions. So it does not matter that
 * sources report no size at first, or that a window changes size later.
 */
export function fitInside({ x, y, width, height }: Rect, options: { scale?: number; mirror?: boolean; stretch?: boolean; parked?: boolean } = {}): OsnTransform {
  const { scale = 1, mirror, stretch, parked } = options
  return {
    pos: { x: parked ? PARKED : x * scale, y: y * scale }, rot: 0, scale: { x: mirror ? -1 : 1, y: 1 }, alignment: ALIGN_TOP_LEFT,
    boundsType: stretch ? BOUNDS_STRETCH : BOUNDS_FIT_INSIDE, boundsAlignment: ALIGN_CENTRE,
    bounds: { x: width * scale, y: height * scale }, cropToBounds: false,
  }
}

/** The engine cuts whole pixels away, the app thinks in shares. */
export function cropPixels({ width, height }: Size, crop: OsnCrop = NO_CROP): OsnCrop {
  const cut = (near: number, far: number, length: number): [number, number] => {
    const first = Math.min(Math.round(near * length), length - MIN_PIXELS)
    return [first, Math.max(0, Math.min(Math.round(far * length), length - MIN_PIXELS - first))]
  }
  const [left, right] = cut(crop.left, crop.right, width)
  const [top, bottom] = cut(crop.top, crop.bottom, height)
  return { left, top, right, bottom }
}

/** In the order they work in: the colour has to go before the picture changes. */
export const LOOK_FILTERS = {
  chromaKey: 'chroma_key_filter_v2',
  colorKey: 'color_key_filter_v2',
  // The older version, because the newer one counts in light instead of in what the eye sees: a little more is far too much.
  color: 'color_filter',
  mask: 'mask_filter_v2',
} as const

/** Cropping and mirroring need no filter. */
export const needsFilters = ({ opacity = 1, shape, removeColor, brightness, contrast, saturation }: LayerEffects = {}): boolean =>
  opacity < 1 || !!shape || !!removeColor || !!brightness || !!contrast || !!saturation

/** Settings per filter; null = switched off. The mask is separate because it needs a picture. */
export function lookSettings({ opacity = 1, removeColor, brightness = 0, contrast = 0, saturation = 0 }: LayerEffects): Record<'chromaKey' | 'colorKey' | 'color', object | null> {
  const chroma = removeColor ? chromaOf(removeColor.color) : 0
  const key = removeColor && {
    key_color_type: 'custom', key_color: toEngineColor(removeColor.color), ...(chroma < MIN_CHROMA ? greyKey(removeColor.strength) : chromaKey(removeColor.strength, chroma)),
  }
  return {
    chromaKey: key && chroma >= MIN_CHROMA ? key : null,
    colorKey: key && chroma < MIN_CHROMA ? key : null,
    color: opacity < 1 || brightness || contrast || saturation ? { opacity: Math.round(opacity * 100), brightness, contrast, saturation } : null,
  }
}

/** Below this a colour is nearly grey, and looking only at the tint would remove every other grey as well. */
const MIN_CHROMA = 0.08

/** How far a colour is from grey, measured like the engine's filter does */
function chromaOf(color: string): number {
  const bgr = toEngineColor(color)
  const [red, green, blue] = [bgr & 0xff, (bgr >> 8) & 0xff, bgr >> 16].map((value) => value / 255) as [number, number, number]
  return Math.hypot(-0.100644 * red - 0.338572 * green + 0.439216 * blue, 0.439216 * red - 0.398942 * green - 0.040274 * blue)
}

const thousandths = (value: number): number => Math.max(1, Math.round(value * 1000))
/** Even at full strength greys stay, so faces and white shirts do not disappear with a pale green wall. */
const chromaKey = (strength: number, chroma: number): object =>
  ({ similarity: thousandths(chroma * (0.15 + 0.7 * strength)), smoothness: thousandths(Math.min(0.08, chroma * 0.15)), spill: 100 })
const greyKey = (strength: number): object => ({ similarity: thousandths(0.02 + 0.5 * strength), smoothness: 50 })
