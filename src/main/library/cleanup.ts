// Decides which clips make room for new ones.
import { DAY_MS, MIB } from '@shared/constants'
import { isProtected } from '@shared/clips'
import type { Clip, Settings } from '@shared/types'

export interface Stored {
  clip: Clip
  addedAt: number
}

export const canCleanUp = (clip: Clip): boolean =>
  !isProtected(clip) && !clip.fileMissing && clip.upload.state !== 'uploading' && clip.upload.state !== 'queued'

/** Oldest first. For the size limit recordings go before clips, and the newest file always stays, however large it is. */
export function chooseForCleanUp(stored: Stored[], limits: Pick<Settings, 'storageLimitGb' | 'deleteAfterDays'>, now: number): Clip[] {
  const { storageLimitGb, deleteAfterDays } = limits
  const present = stored.filter(({ clip }) => !clip.fileMissing).sort((a, b) => a.addedAt - b.addedAt)
  const candidates = present.filter(({ clip }) => canCleanUp(clip))
  const chosen = new Set(deleteAfterDays === null ? [] : candidates.filter(({ addedAt }) => addedAt < now - deleteAfterDays * DAY_MS))

  if (storageLimitGb !== null) {
    let excess = present.reduce((sum, entry) => sum + (chosen.has(entry) ? 0 : entry.clip.sizeBytes), 0) - storageLimitGb * 1024 * MIB
    const isRecording = ({ clip }: Stored): boolean => clip.kind === 'recording'
    const order = [...candidates.filter(isRecording), ...candidates.filter((entry) => !isRecording(entry))]
    for (const entry of order) {
      if (excess <= 0) break
      if (chosen.has(entry) || entry === present.at(-1)) continue
      chosen.add(entry)
      excess -= entry.clip.sizeBytes
    }
  }
  return [...chosen].map(({ clip }) => clip)
}
