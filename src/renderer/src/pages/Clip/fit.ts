// How large a cut will be, and whether Discord will take it.
import { KEYFRAME_SEC } from '@shared/bitrate'
import { DISCORD_LIMIT_BYTES } from '@shared/constants'
import { clamp, lengthMs, type Part } from './parts'

interface Source {
  durationMs: number
  sizeBytes: number
}

const SHORTEST_MS = 1000
/** Busy moments take more space than the clip's average, so aim a little under the limit. */
const AIM = 0.95
/** A cut without new compression starts on the keyframe before the chosen start, so it can be this much longer. */
const LEAD_MS = KEYFRAME_SEC * 1000

export function estimateBytes(part: Part, source: Source): number {
  if (!source.durationMs) return source.sizeBytes
  const kept = lengthMs(part) + Math.min(part.startMs, LEAD_MS)
  return Math.round((source.sizeBytes * kept) / source.durationMs)
}

export type Fit = 'fits' | 'close' | 'too_big'

export function fitOf(bytes: number, limitBytes: number): Fit {
  return bytes <= limitBytes * AIM ? 'fits' : bytes <= limitBytes ? 'close' : 'too_big'
}

/** Ends at the end of the clip: people press the shortcut just after the good part. */
export function longestThatFits(source: Source, limitBytes: number): Part {
  const { durationMs, sizeBytes } = source
  if (sizeBytes <= limitBytes * AIM) return { startMs: 0, endMs: durationMs }
  const kept = Math.floor((limitBytes * AIM * durationMs) / sizeBytes) - LEAD_MS
  return { startMs: Math.round(clamp(durationMs - Math.max(kept, SHORTEST_MS), 0, durationMs)), endMs: durationMs }
}

/**
 * The limit to trim to. When Discord refused a file that our table says is fine, the real limit
 * must be below that file's size, so drop to the next one down.
 */
export function trimLimit(sizeBytes: number, refused: boolean, limitBytes: number): number {
  if (!refused || sizeBytes > limitBytes) return limitBytes
  const lower = Object.values(DISCORD_LIMIT_BYTES).filter((limit) => limit < sizeBytes)
  return lower.length ? Math.max(...lower) : sizeBytes / 2
}
