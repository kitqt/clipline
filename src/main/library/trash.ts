// Deleting with time to change your mind: clips leave the library at once and their files UNDO_MS later.
// What is waiting is kept in the database, so nothing is forgotten when the app closes or is killed in between.
import { randomUUID } from 'node:crypto'
import { basename } from 'node:path'
import { UNDO_MS } from '@shared/constants'
import { AppError } from '@shared/errors'
import type { Log } from '../contracts'
import { isLocked } from './files'
import type { Row, Store } from './store'

const BIN = process.platform === 'win32' ? 'Recycle Bin' : 'Trash'

export interface TrashOptions {
  store: Store
  /** Files do not go to the Trash */
  isForGood: () => boolean
  /** Takes the file off the disk. Throws when that is impossible */
  discard: (filePath: string) => Promise<void>
  /** The clip is gone for good */
  onErased: (id: string) => void
  /** These clips are in the library again */
  onReturned: (ids: string[]) => void
  onProblem: (message: string) => void
  log: Log
}

export function createTrash({ store, isForGood, discard, onErased, onReturned, onProblem, log }: TrashOptions) {
  /** Only these can still be undone. */
  const timers = new Map<string, NodeJS.Timeout>()
  const emptying = new Map<string, Promise<void>>()
  let closing = false

  function giveBack(rows: Row[]): void {
    const ids = rows.map((row) => row.id)
    store.fromTrash(ids)
    onReturned(ids)
  }

  function empty(undoId: string): Promise<void> {
    clearTimeout(timers.get(undoId))
    timers.delete(undoId)
    const running = emptying.get(undoId) ?? discardAll(undoId).finally(() => emptying.delete(undoId))
    emptying.set(undoId, running)
    return running
  }

  async function discardAll(undoId: string): Promise<void> {
    const stuck: Row[] = []
    for (const row of store.inTrash(undoId)) {
      try {
        await discard(row.filePath)
        store.remove(row.id)
        onErased(row.id)
      } catch (error) {
        log('library', `could not delete ${basename(row.filePath)}`, error)
        stuck.push(row)
      }
    }
    // While closing there is nobody to tell, so those are tried again at the next start.
    if (!stuck.length || closing) return
    const locked = (await Promise.all(stuck.map((row) => isLocked(row.filePath)))).includes(true)
    if (closing) return
    giveBack(stuck)
    const [what, them] = stuck.length === 1 ? [`“${stuck[0]!.title}” could not be deleted, so it is`, 'it'] : [`${stuck.length} clips could not be deleted, so they are`, 'them']
    onProblem(`${what} back in your library. ${locked ? `Close any other app that has ${them} open, then try again.` : adviceFor(isForGood())}`)
  }

  const emptyAll = (): Promise<unknown> => Promise.all(store.trashIds().map(empty))

  return {
    put(ids: string[]): string {
      const undoId = randomUUID()
      store.toTrash(ids, undoId)
      timers.set(undoId, setTimeout(() => {
        empty(undoId).catch((error: unknown) => log('library', 'could not finish deleting', error))
      }, UNDO_MS))
      return undoId
    },
    undo(undoId: string): void {
      if (!timers.has(undoId)) {
        throw new AppError('too_late', `It is too late to undo this. ${isForGood() ? 'The files are already gone.' : `Look for the files in the ${BIN}.`}`)
      }
      clearTimeout(timers.get(undoId))
      timers.delete(undoId)
      giveBack(store.inTrash(undoId))
    },
    isWaiting: (): boolean => store.trashIds().length > 0,
    /** What an earlier run could not finish. */
    resume: emptyAll,
    close(): Promise<unknown> {
      closing = true
      return emptyAll()
    },
  }
}

/** For a file that no other program holds on to, and that still cannot be deleted. */
export const adviceFor = (forGood: boolean): string =>
  forGood
    ? 'Check that you are allowed to delete files in that folder.'
    : `Its drive may not have a ${BIN}. In Settings you can choose to delete files for good instead.`
