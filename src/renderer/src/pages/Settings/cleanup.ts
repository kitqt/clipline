// Which clips the limits would delete if they were applied now. The real choice is made in src/main/library/cleanup.ts.
import { isProtected } from '@shared/clips'
import { DAY_MS, MIB } from '@shared/constants'
import type { Clip, Settings } from '@shared/types'

export type Limits = Pick<Settings, 'storageLimitGb' | 'deleteAfterDays'>

/** Imported videos count from when they were added, which only the library knows, so for them this is a guess. */
export function wouldDelete(clips: Clip[], { storageLimitGb, deleteAfterDays }: Limits, now: number): { count: number; bytes: number } {
  const present = clips.filter((clip) => !clip.fileMissing).sort((a, b) => a.createdAt - b.createdAt)
  const free = present.filter((clip) => !isProtected(clip) && clip.upload.state !== 'uploading' && clip.upload.state !== 'queued')
  const chosen = new Set(deleteAfterDays === null ? [] : free.filter((clip) => clip.createdAt < now - deleteAfterDays * DAY_MS))
  if (storageLimitGb !== null) {
    let excess = sizeOf(present.filter((clip) => !chosen.has(clip))) - storageLimitGb * 1024 * MIB
    const newest = present.at(-1)
    for (const clip of [...free.filter(({ kind }) => kind === 'recording'), ...free.filter(({ kind }) => kind !== 'recording')]) {
      if (excess <= 0) break
      if (chosen.has(clip) || clip === newest) continue
      chosen.add(clip)
      excess -= clip.sizeBytes
    }
  }
  return { count: chosen.size, bytes: sizeOf([...chosen]) }
}

export const sizeOf = (clips: Clip[]): number => clips.reduce((sum, clip) => sum + clip.sizeBytes, 0)

/** Shares of the whole disk, 0..1. What little there is stays visible. */
export function diskShares(info: { clipBytes: number; protectedBytes: number; diskFreeBytes: number; diskTotalBytes: number }): Record<'kept' | 'clips' | 'other' | 'free', number> {
  const { clipBytes, protectedBytes, diskFreeBytes: free, diskTotalBytes: total } = info
  const LEAST = 0.004
  const share = (bytes: number): number => (bytes > 0 ? Math.max(LEAST, bytes / total) : 0)
  const kept = share(protectedBytes)
  const clips = share(clipBytes - protectedBytes)
  const other = share(total - free - clipBytes)
  return { kept, clips, other, free: Math.max(0, 1 - kept - clips - other) }
}
