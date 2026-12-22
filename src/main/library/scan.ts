// Finds video files in the clips folder that the library does not know yet.
import type { Dirent } from 'node:fs'
import { readdir } from 'node:fs/promises'
import { extname, join } from 'node:path'
import { VIDEO_EXTENSIONS } from '@shared/constants'
import { kindFromName } from './names'

export const isVideoName = (name: string): boolean => (VIDEO_EXTENSIONS as readonly string[]).includes(extname(name).slice(1).toLowerCase())

/** Names starting with a dot include the "._" companions macOS writes on external drives. */
const isWanted = (name: string): boolean =>
  !name.startsWith('.') && (isVideoName(name) || (/\.png$/i.test(name) && kindFromName(name) === 'screenshot'))

/** Looks in the folder itself and in those directly inside it that are ours. Links count as neither files nor folders here. */
export async function findVideos(folder: string, isOurs: (path: string) => boolean): Promise<string[]> {
  const entries = await readdir(folder, { withFileTypes: true })
  const wanted = (inside: string, list: Dirent[]): string[] =>
    list.filter((entry) => entry.isFile() && isWanted(entry.name)).map((entry) => join(inside, entry.name))
  const found = wanted(folder, entries)
  for (const entry of entries) {
    const path = join(folder, entry.name)
    if (entry.isDirectory() && !entry.name.startsWith('.') && isOurs(path)) {
      found.push(...wanted(path, await readdir(path, { withFileTypes: true }).catch(() => [])))
    }
  }
  return found
}
