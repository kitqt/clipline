// Moving, copying and comparing files, with what Windows and other drives need.
import { randomUUID } from 'node:crypto'
import { closeSync, existsSync, openSync, renameSync, rmSync, unlinkSync } from 'node:fs'
import { access, constants, copyFile, open, rename, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'

const LOCKED = ['EBUSY', 'EPERM', 'EACCES']
/** Three seconds in all */
const LOCKED_WAITS_MS = [50, 100, 200, 400, 800, 1600]
const SAMPLE_BYTES = 64 * 1024

export const errorCode = (error: unknown): string => (error as NodeJS.ErrnoException | null)?.code ?? ''

/** On Windows a virus scanner may hold on to a new file for a moment, and it cannot be renamed or deleted until then. */
export async function whenFree<T>(action: () => Promise<T>): Promise<T> {
  for (const wait of LOCKED_WAITS_MS) {
    try {
      return await action()
    } catch (error) {
      if (!LOCKED.includes(errorCode(error))) throw error
    }
    await sleep(wait)
  }
  return action()
}

export const exists = (path: string): Promise<boolean> => access(path).then(() => true, () => false)

interface Move {
  /** Called in the same breath as the move, so that the new place can be remembered before anything else happens */
  onMoved: () => void
  /** Asked again after every wait */
  isCancelled: () => boolean
}

/** Never replaces a file. To another drive it copies, and removes the original only when the copy is complete. */
export async function moveFile(from: string, to: string, { onMoved, isCancelled }: Move): Promise<void> {
  try {
    await whenFree(async () => {
      if (isCancelled()) return
      if (existsSync(to)) throw new Error('There is already a file with this name')
      renameSync(from, to)
      onMoved()
    })
  } catch (error) {
    if (errorCode(error) !== 'EXDEV') throw error
    await copyTo(from, to)
    try {
      await whenFree(async () => {
        if (isCancelled()) throw new Error('Cancelled')
        unlinkSync(from)
        onMoved()
      })
    } catch (stuck) {
      await rm(to, { force: true })
      throw stuck
    }
  }
}

/** The copy gets its name only when it is complete. */
export async function copyTo(from: string, to: string): Promise<void> {
  const partial = `${to}.part`
  try {
    await copyFile(from, partial, constants.COPYFILE_FICLONE)
    await whenFree(() => rename(partial, to))
  } catch (error) {
    await rm(partial, { force: true }).catch(() => undefined)
    throw error
  }
}

/** For telling two paths apart: a Mac may hand back accents in another form, and case does not count on either system. */
export const pathKey = (path: string): string => path.normalize('NFC').toLowerCase()

/** Permission flags are unreliable on Windows, so try it. */
export function isWritable(folder: string): boolean {
  const file = join(folder, `.${randomUUID()}.tmp`)
  try {
    closeSync(openSync(file, 'wx'))
    rmSync(file)
    return true
  } catch {
    return false
  }
}

/** True when another program has the file open in a way that stops us from changing it. */
export async function isLocked(path: string): Promise<boolean> {
  try {
    await (await open(path, 'r+')).close()
    return false
  } catch {
    return true
  }
}

/** For files of the same size: comparing both ends is enough for videos, whose index lies at one of them. */
export async function sameContent(one: string, other: string, size: number): Promise<boolean> {
  const [first, second] = await Promise.all([one, other].map((path) => ends(path, size).catch(() => null)))
  return !!first && !!second && first.equals(second)
}

async function ends(path: string, size: number): Promise<Buffer> {
  const file = await open(path)
  try {
    const sample = Buffer.alloc(SAMPLE_BYTES * 2)
    await file.read(sample, 0, SAMPLE_BYTES, 0)
    await file.read(sample, SAMPLE_BYTES, SAMPLE_BYTES, Math.max(0, size - SAMPLE_BYTES))
    return sample
  } finally {
    await file.close()
  }
}
