// The arithmetic of cutting: which parts of a clip are kept, and what that means for playing it.
// Parts are in the order of the clip, never overlap, and there is always at least one.
export interface Part {
  startMs: number
  endMs: number
}
/** A stretch of the clip, kept or taken out. Together the pieces cover all of it. */
export interface Piece extends Part {
  /** Its place among the kept parts; null when it was taken out */
  part: number | null
}

/** Shorter than this nobody can see or grab */
export const MIN_PART_MS = 200

export const clamp = (value: number, low: number, high: number): number => Math.min(Math.max(value, low), Math.max(low, high))
export const lengthMs = ({ startMs, endMs }: Part): number => endMs - startMs
export const keptMs = (parts: Part[]): number => parts.reduce((sum, part) => sum + lengthMs(part), 0)

export function piecesOf(parts: Part[], durationMs: number): Piece[] {
  const pieces: Piece[] = []
  let at = 0
  parts.forEach((part, index) => {
    if (part.startMs > at) pieces.push({ startMs: at, endMs: part.startMs, part: null })
    pieces.push({ ...part, part: index })
    at = part.endMs
  })
  if (at < durationMs) pieces.push({ startMs: at, endMs: durationMs, part: null })
  return pieces
}

/** Which piece this moment belongs to. Where two meet it is the later one. */
export function pieceAt(pieces: Piece[], ms: number): number {
  const index = pieces.findLastIndex((piece) => piece.startMs <= ms)
  return Math.max(0, index)
}

/** The same parts when the moment was taken out or is too close to an edge. */
export function splitAt(parts: Part[], ms: number): Part[] {
  const at = Math.round(ms)
  const index = parts.findIndex((part) => at >= part.startMs + MIN_PART_MS && at <= part.endMs - MIN_PART_MS)
  const part = parts[index]
  return part ? parts.toSpliced(index, 1, { startMs: part.startMs, endMs: at }, { startMs: at, endMs: part.endMs }) : parts
}

export const removePart = (parts: Part[], index: number): Part[] => (parts.length > 1 ? parts.toSpliced(index, 1) : parts)

/** Brings back what was taken out between two parts, or before the first or after the last one. */
export const restore = (parts: Part[], { startMs, endMs }: Part): Part[] => [...parts, { startMs, endMs }].sort((a, b) => a.startMs - b.startMs)

export type Edge = 'start' | 'end'

/** Moves one edge as far as the neighbouring part, the clip and the shortest length allow. */
export function moveEdge(parts: Part[], index: number, edge: Edge, toMs: number, durationMs: number): Part[] {
  const part = parts[index]!
  const least = Math.min(MIN_PART_MS, lengthMs(part))
  const moved = edge === 'start'
    ? { ...part, startMs: Math.round(clamp(toMs, parts[index - 1]?.endMs ?? 0, part.endMs - least)) }
    : { ...part, endMs: Math.round(clamp(toMs, part.startMs + least, parts[index + 1]?.startMs ?? durationMs)) }
  return parts.with(index, moved)
}

/** The nearest target within reach, or the moment itself. */
export function snap(ms: number, targets: number[], reachMs: number): number {
  const nearest = targets.reduce((best, target) => (Math.abs(target - ms) < Math.abs(best - ms) ? target : best), Infinity)
  return Math.abs(nearest - ms) <= reachMs ? nearest : ms
}

/** Parts that touch become one, because nothing was taken out between them. */
export function joined(parts: Part[]): Part[] {
  const result: Part[] = []
  for (const { startMs, endMs } of parts) {
    const last = result.at(-1)
    if (last?.endMs === startMs) last.endMs = endMs
    else result.push({ startMs, endMs })
  }
  return result
}

/** How much of the finished clip has played when the original is at this moment, before any change of speed. */
export const playedAt = (parts: Part[], sourceMs: number): number =>
  parts.reduce((sum, { startMs, endMs }) => sum + clamp(sourceMs - startMs, 0, endMs - startMs), 0)

/** The other way round: the moment in the original for a moment in the finished clip. */
export function sourceAt(parts: Part[], playedMs: number): number {
  let left = Math.max(0, playedMs)
  for (const part of parts) {
    if (left < lengthMs(part)) return part.startMs + left
    left -= lengthMs(part)
  }
  return parts.at(-1)!.endMs
}

/** A player that is a hair before the end of a part has finished it. */
const DONE_MS = 12

/** Where playing goes on from here: this moment, the start of the next part, or null after the last one. */
export function playableFrom(parts: Part[], ms: number): number | null {
  const part = parts.find(({ endMs }) => ms < endMs - DONE_MS)
  return part ? Math.max(part.startMs, ms) : null
}
