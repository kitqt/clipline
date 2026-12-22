// Which of the files dropped on the window are clips we already have.
import type { Clip } from '@shared/types'

/** Windows does not care about capitals, and a Mac may spell an accent in another way than we stored it. */
const key = (path: string): string => path.normalize('NFC').toLowerCase()

export function sortDropped(paths: string[], clips: Clip[]): { known: string[]; foreign: string[] } {
  const ids = new Map(clips.map((clip) => [key(clip.filePath), clip.id]))
  const known: string[] = []
  const foreign: string[] = []
  for (const path of paths) {
    const id = ids.get(key(path))
    if (id === undefined) foreign.push(path)
    else known.push(id)
  }
  return { known, foreign }
}
