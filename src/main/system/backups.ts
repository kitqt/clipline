// Dated copies of the app's own small files, one file per copy. Only the files named here are ever read: never the secrets.
import { copyFileSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { AppError } from '@shared/errors'
import type { SettingsBackup } from '@shared/types'
import type { Backups, Log } from '../contracts'

const HOUR_MS = 60 * 60 * 1000
const KEEP_NEWEST = 20
const KEEP_DAYS = 30
/** The time in UTC, with "-" because Windows allows no ":" in names. Nothing else is accepted as an id. */
const ID = /^(\d{4}-\d\d-\d\dT\d\d)-(\d\d)-(\d\d\.\d{3}Z)$/

export function createBackups(options: {
  dir: string
  /** Absolute paths of settings.json and scenes.json */
  files: string[]
  log: Log
  now?: () => number
}): Backups {
  const { dir, files, log, now = Date.now } = options
  let timer: NodeJS.Timeout | undefined

  const pathOf = (id: string): string => join(dir, `${id}.json`)
  const list = (): SettingsBackup[] => {
    try {
      return readdirSync(dir)
        .filter((name) => name.endsWith('.json'))
        .map((name) => name.slice(0, -'.json'.length))
        .map((id) => ({ id, createdAt: Date.parse(id.replace(ID, '$1:$2:$3')) }))
        .filter(({ id, createdAt }) => ID.test(id) && !Number.isNaN(createdAt))
        .sort((a, b) => b.createdAt - a.createdAt)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') log('backups', 'could not read the folder', error)
      return []
    }
  }

  /** Null when there is nothing worth keeping. One damaged file spoils the copy, or bad copies would push out the good ones. */
  const collect = (): Record<string, unknown> | null => {
    const contents: Record<string, unknown> = {}
    for (const file of files) {
      try {
        const value: unknown = JSON.parse(readFileSync(file, 'utf8'))
        if (!isObject(value)) throw new Error('not a JSON object')
        contents[basename(file)] = value
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') continue
        log('backups', `made no copy, because ${basename(file)} cannot be read`)
        return null
      }
    }
    return Object.keys(contents).length ? contents : null
  }

  const copy = (): void => {
    clearTimeout(timer)
    timer = undefined
    const contents = collect()
    if (!contents) return
    const id = new Date(now()).toISOString().replaceAll(':', '-')
    mkdirSync(dir, { recursive: true })
    const temporary = join(dir, 'unfinished.tmp')
    writeFileSync(temporary, JSON.stringify(contents, null, 2), { flush: true })
    try {
      renameSync(temporary, pathOf(id))
    } catch {
      // Windows refuses while a virus scanner has the file open.
      copyFileSync(temporary, pathOf(id))
      rmSync(temporary, { force: true })
    }
    prune()
  }

  const prune = (): void => {
    const oldest = now() - KEEP_DAYS * 24 * HOUR_MS
    const days = new Set<string>()
    list().forEach(({ id, createdAt }, index) => {
      const day = new Date(createdAt).toDateString()
      const newestOfDay = !days.has(day)
      days.add(day)
      if (index < KEEP_NEWEST || (newestOfDay && createdAt >= oldest)) return
      try {
        rmSync(pathOf(id), { force: true })
      } catch (error) {
        log('backups', 'could not remove an old copy', error)
      }
    })
  }

  const touched = (): void => {
    if (timer) return
    const age = now() - (list()[0]?.createdAt ?? 0)
    const quietly = (): void => {
      try {
        copy()
      } catch (error) {
        timer = undefined
        log('backups', 'could not make a copy', error)
      }
    }
    // A copy from the future means that the clock was set back.
    if (age < 0 || age >= HOUR_MS) quietly()
    // Later, or the last change of the hour would never be copied.
    else timer = setTimeout(quietly, HOUR_MS - age).unref()
  }

  /** The app was closed before the last changes were copied. */
  const missed = (): boolean => {
    const newest = list()[0]?.createdAt ?? 0
    return files.some((file) => (statSync(file, { throwIfNoEntry: false })?.mtimeMs ?? 0) > newest)
  }
  try {
    if (missed()) touched()
  } catch (error) {
    log('backups', 'could not look for missed changes', error)
  }

  return {
    list,
    touched,
    make() {
      try {
        copy()
      } catch (error) {
        log('backups', 'could not make a copy', error)
        throw new AppError('backup_failed', 'A safety copy of your settings could not be made, so nothing was changed. Check that your disk is not full, then try again.')
      }
    },
    read(id) {
      if (!ID.test(id) || !list().some((backup) => backup.id === id)) {
        throw new AppError('backup_missing', 'That copy is no longer there. Choose a different one.')
      }
      try {
        const value: unknown = JSON.parse(readFileSync(pathOf(id), 'utf8'))
        if (isObject(value)) return value
      } catch (error) {
        log('backups', 'could not read a copy', error)
      }
      throw new AppError('backup_damaged', 'That copy is damaged and cannot be used. Choose a different one.')
    },
  }
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)
