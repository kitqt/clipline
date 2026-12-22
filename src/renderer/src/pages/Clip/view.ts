// The stretch of a clip that a timeline shows, and how it is zoomed and moved.
import { clamp, lengthMs, type Part } from './parts'

export type View = Part

/** Nobody needs to see less than this at once */
export const MIN_VIEW_MS = 1000

/** Position on the timeline, 0..1, for the part of the clip it currently shows. */
export const toFraction = (ms: number, view: View): number => (ms - view.startMs) / Math.max(1, lengthMs(view))
export const fromFraction = (fraction: number, view: View): number => view.startMs + clamp(fraction, 0, 1) * lengthMs(view)

/** A view of this length that begins as close to `startMs` as the clip allows. */
function viewFrom(startMs: number, spanMs: number, durationMs: number): View {
  const span = clamp(spanMs, Math.min(MIN_VIEW_MS, durationMs), durationMs)
  const start = clamp(startMs, 0, durationMs - span)
  return { startMs: start, endMs: start + span }
}

/** Above 1 shows more detail. The moment at `aroundMs` stays where it is on the screen. */
export function zoomBy(view: View, factor: number, aroundMs: number, durationMs: number): View {
  const span = clamp(lengthMs(view) / factor, Math.min(MIN_VIEW_MS, durationMs), durationMs)
  return viewFrom(aroundMs - toFraction(aroundMs, view) * span, span, durationMs)
}

export const moveBy = (view: View, ms: number, durationMs: number): View => viewFrom(view.startMs + ms, lengthMs(view), durationMs)

/** Turns the page when a moment has left the view; the same view otherwise. */
export function follow(view: View, ms: number, durationMs: number): View {
  if (ms >= view.startMs && ms <= view.endMs) return view
  return viewFrom(ms - lengthMs(view) * 0.1, lengthMs(view), durationMs)
}

/** With as much again around it, for fine work on one part of a long recording. */
export function viewAround(part: Part, durationMs: number): View {
  const margin = Math.max(lengthMs(part) / 2, 2000)
  return { startMs: Math.max(0, part.startMs - margin), endMs: Math.min(durationMs, part.endMs + margin) }
}

const STEPS_MS = [100, 200, 500, 1000, 2000, 5000, 10_000, 15_000, 30_000, 60_000, 120_000, 300_000, 600_000, 1_800_000]
const HOUR_MS = 3_600_000

/** The round moments to write on a timeline this wide, `leastPx` or more apart. */
export function ticksOf(view: View, widthPx: number, leastPx: number): { stepMs: number; at: number[] } {
  const leastMs = (leastPx / Math.max(1, widthPx)) * lengthMs(view)
  const stepMs = STEPS_MS.find((step) => step >= leastMs) ?? Math.ceil(leastMs / HOUR_MS) * HOUR_MS
  const at: number[] = []
  for (let ms = Math.ceil(view.startMs / stepMs) * stepMs; ms <= view.endMs; ms += stepMs) at.push(ms)
  return { stepMs, at }
}
