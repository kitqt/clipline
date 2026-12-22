// Remembers which files are gone, because asking the disk about every clip each time the library is shown takes far too long.
import { existsSync } from 'node:fs'
import { readdir } from 'node:fs/promises'
import { basename, dirname } from 'node:path'
import { exists } from './files'

const SWEEP_AGAIN_MS = 1000

interface File {
  id: string
  filePath: string
}

export interface PresenceOptions {
  files: () => File[]
  /** A file went away or came back */
  onChange: (file: File) => void
}

export function createPresence({ files, onChange }: PresenceOptions) {
  const missing = new Set<string>()
  let sweeping: Promise<void> | null = null
  let sweptAt = -Infinity

  /** True when this is news. */
  function note(id: string, gone: boolean): boolean {
    if (gone === missing.has(id)) return false
    if (gone) missing.add(id)
    else missing.delete(id)
    return true
  }

  /** Reads each folder once and asks about single files only when they are not listed there. */
  async function sweep(): Promise<void> {
    const folders = new Map<string, File[]>()
    for (const file of files()) {
      const folder = dirname(file.filePath)
      const inside = folders.get(folder)
      if (inside) inside.push(file)
      else folders.set(folder, [file])
    }
    for (const [folder, inside] of folders) {
      const names = new Set(await readdir(folder).catch(() => []))
      for (const file of inside) {
        const gone = !names.has(basename(file.filePath)) && !(await exists(file.filePath))
        if (gone !== missing.has(file.id)) onChange(file)
      }
    }
  }

  return {
    isMissing: (id: string): boolean => missing.has(id),
    /** Asks the disk about one file, right now. True when the answer is news */
    look: ({ id, filePath }: File): boolean => note(id, !existsSync(filePath)),
    forget: (id: string): void => void missing.delete(id),
    /** Looks at all files without holding up the app. */
    refresh(): Promise<void> {
      sweeping ??= sweep().finally(() => {
        sweeping = null
        sweptAt = performance.now()
      })
      return sweeping
    },
    /** The same, unless that has only just been done. */
    refreshSoon(): void {
      if (!sweeping && performance.now() - sweptAt > SWEEP_AGAIN_MS) void this.refresh()
    },
  }
}
