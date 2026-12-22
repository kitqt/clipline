// Turns the engine's decibel readings into steady 0..1 levels for the meters.
import type { AudioLevels } from '@shared/types'
import type { OsnLevel } from './osn'
import type { SoundKind } from './sources'

const QUIETEST_DB = -60
/** About 15 a second */
const INTERVAL_MS = 66

export const toLevel = (db: number): number => (Number.isFinite(db) ? Math.min(1, Math.max(0, 1 - db / QUIETEST_DB)) : 0)

/** The usual fader curve: half way sounds about half as loud. */
export const toLoudness = (volume: number): number => Math.min(1, Math.max(0, volume)) ** 3

export function createLevelReader(options: {
  kindOf: (sourceName: string) => SoundKind | undefined
  emit: (levels: AudioLevels) => void
  now: () => number
}): (readings: OsnLevel[]) => void {
  const { kindOf, emit, now } = options
  let loudest: AudioLevels = { system: 0, mic: 0 }
  let sent: AudioLevels | null = null
  let sentAt = -Infinity

  return (readings) => {
    for (const { sourceName, peak } of readings) {
      const kind = kindOf(sourceName)
      if (kind) loudest[kind] = Math.max(loudest[kind], toLevel(Math.max(...peak)))
    }
    if (now() - sentAt < INTERVAL_MS) return
    if (sent?.system !== loudest.system || sent.mic !== loudest.mic) emit(loudest)
    sent = loudest
    sentAt = now()
    loudest = { system: 0, mic: 0 }
  }
}
