// Everything that brings files into the library: new captures, edited copies, imports and files found in the clips folder.
import { randomUUID } from 'node:crypto'
import { existsSync, rmSync } from 'node:fs'
import { mkdir, rm, stat, unlink } from 'node:fs/promises'
import { basename, dirname, extname, isAbsolute, join, relative, resolve } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { APP_NAME } from '@shared/constants'
import { AppError } from '@shared/errors'
import type { Clip, ClipKind } from '@shared/types'
import type { Library, Log, MediaTools, SettingsStore } from '../contracts'
import { copyTo, errorCode, exists, isWritable, moveFile, pathKey, sameContent, whenFree } from './files'
import { defaultTitle, fileNameFor, isMonth, kindFromName, MAX_NAME, momentInName, monthOf, safeName } from './names'
import { findVideos, isVideoName } from './scan'
import type { Row, Store } from './store'

export const MAX_TITLE = 120
/** Windows programs often refuse paths of 260 characters or more; this leaves room for what is added to names later. */
const MAX_PATH = 235
const SHORTEST_NAME = 20
/** Cutting less than this off the front is not worth it. */
const CUT_TOLERANCE_MS = 500
/** Something that changed this recently is probably still being written. */
const BUSY_MS = 10_000
/** A file without a known length was never finished, or is a recording that is only written now and then. */
const BUSY_WITHOUT_LENGTH_MS = 2 * 60_000
/** Between two old clips that are looked at again, so that nobody notices. */
const FILL_IN_PAUSE_MS = 100
const NAMES_IN_MESSAGE = 3

type Extra = NonNullable<Parameters<Library['add']>[2]>
export type NewFile = Parameters<Library['create']>[1]

export interface IntakeOptions {
  store: Store
  settings: Pick<SettingsStore, 'get'>
  media: MediaTools
  systemThumbnail?: (file: string, output: string) => Promise<void>
  thumbnailFile: (id: string) => string
  toClip: (row: Row) => Clip
  /** Reads the clip again, tells everyone and returns it */
  announce: (id: string) => Clip
  isClosed: () => boolean
  log: Log
}

export function createIntake({ store, settings, media, systemThumbnail, thumbnailFile, toClip, announce, isClosed, log }: IntakeOptions) {
  /** Files being taken in right now, by the path they had at first. `keep`: must not be lost when the app closes. */
  const entering = new Map<string, { row: Row; keep: boolean; done: Promise<Clip> }>()
  /** Names promised to files that are still being written. */
  const reserved = new Set<string>()
  let importing: Promise<unknown> = Promise.resolve()
  let scanning: Promise<number> | null = null

  /* ---------- Names ---------- */

  const isTaken = (file: string): boolean =>
    // A name still in the library belongs to an older clip, even if its file was deleted outside the app.
    reserved.has(pathKey(file)) || existsSync(file) || store.pathUsed(file)

  /** `own`: the name the file already has counts as free. */
  function freePath(folder: string, name: string, extension: string, own?: string): string {
    for (let copy = 1; ; copy++) {
      const file = join(folder, `${name}${copy > 1 ? ` (${copy})` : ''}${extension}`)
      if (own && pathKey(file) === pathKey(own)) return own
      if (!isTaken(file)) return file
    }
  }

  /** Keeps the name for `write` alone, and leaves nothing half-finished behind. */
  async function writeTo(output: string, write: (output: string) => Promise<void>): Promise<void> {
    reserved.add(pathKey(output))
    try {
      await write(output)
    } catch (error) {
      for (const leftover of [output, `${output}.part`]) {
        await whenFree(() => rm(leftover, { force: true })).catch((stuck: unknown) => log('library', 'could not remove an unfinished file', stuck))
      }
      throw error
    } finally {
      reserved.delete(pathKey(output))
    }
  }

  async function ensureFolder(folder: string): Promise<string> {
    // Windows refuses to "create" the top of a drive, such as D:\, although it is there.
    if (!existsSync(folder)) await mkdir(folder, { recursive: true })
    return folder
  }

  const roomIn = (folder: string): number => Math.min(MAX_NAME, Math.max(SHORTEST_NAME, MAX_PATH - folder.length))

  /* ---------- Looking at a file ---------- */

  const newRow = (filePath: string, kind: ClipKind, { title, app = null, markers = [], sourceClipId }: Extra, createdAt = Date.now()): Row => ({
    id: randomUUID(), kind, title: title?.trim() || defaultTitle({ kind, when: createdAt, app }), filePath, hasThumbnail: 0, createdAt,
    durationMs: 0, sizeBytes: 0, width: 0, height: 0, fps: 0, codec: '', audioTracks: 0, app, markers: JSON.stringify(markers),
    favourite: 0, sourceClipId: sourceClipId ?? null, black: 0, uploadState: 'none', uploadError: null, messageUrl: null, uploadedAt: null,
    serverId: null, serverName: null, addedAt: Date.now(), examined: 0,
  })

  /** Fills in what can be learned from the file. False when it cannot be read as a video or picture. */
  async function examine(row: Row): Promise<boolean> {
    const info = await stat(row.filePath).catch(() => null)
    if (!info?.isFile()) throw new AppError('file_missing', 'The saved file could not be found.')
    row.sizeBytes = info.size
    row.examined = 1
    try {
      const { width, height, durationMs, fps, codec, audioTracks } = await media.probe(row.filePath)
      Object.assign(row, { width, height })
      if (row.kind !== 'screenshot') Object.assign(row, { durationMs: Math.round(durationMs), fps, codec, audioTracks })
    } catch (error) {
      log('library', `could not read ${basename(row.filePath)}`, error)
      return false
    }
    if (!row.hasThumbnail) await makeThumbnail(row)
    return true
  }

  async function makeThumbnail(row: Row): Promise<void> {
    const output = thumbnailFile(row.id)
    try {
      row.black = (await media.thumbnail(row.filePath, output, row.durationMs / 2)).black ? 1 : 0
      row.hasThumbnail = 1
    } catch (error) {
      log('library', `no preview picture for ${basename(row.filePath)}`, error)
      if (!systemThumbnail) return
      // The system can show some kinds of video that our own video tool cannot.
      await systemThumbnail(row.filePath, output)
        .then(() => (row.hasThumbnail = 1))
        .catch((problem: unknown) => log('library', 'the system has no preview picture either', problem))
    }
  }

  function enter(row: Row, keep: boolean, prepare: () => Promise<unknown>): Promise<Clip> {
    const key = pathKey(row.filePath)
    const done = prepare().then(() => {
      // Closing the library has already stored it.
      if (isClosed()) return toClip(row)
      store.insert(row)
      return announce(row.id)
    }).catch((error: unknown) => {
      rmSync(thumbnailFile(row.id), { force: true })
      throw error
    }).finally(() => entering.delete(key))
    entering.set(key, { row, keep, done })
    return done
  }

  /* ---------- New captures ---------- */

  async function add(file: string, kind: ClipKind, extra: Extra = {}): Promise<Clip> {
    const filePath = resolve(file)
    const existing = store.byPath(filePath)
    if (existing) return toClip(existing)
    const busy = entering.get(pathKey(filePath))
    if (busy) return busy.done
    const row = newRow(filePath, kind, extra)
    return enter(row, true, async () => {
      if (extra.lastSec) await keepLast(row, extra.lastSec)
      await putInPlace(row, momentInName(basename(filePath)) ?? row.createdAt)
      // A file that cannot be read is still the person's clip, so it is kept.
      await examine(row)
    })
  }

  /** Cuts away everything before the last seconds. When that fails the person still gets the longer clip. */
  async function keepLast(row: Row, lastSec: number): Promise<void> {
    const longer = row.filePath
    try {
      const { durationMs } = await media.probe(longer)
      const start = durationMs - lastSec * 1000
      if (start < CUT_TOLERANCE_MS) return
      const extension = extname(longer)
      const output = freePath(dirname(longer), `${basename(longer, extension)} (last ${lastSec} s)`, extension)
      let kept = 0
      await writeTo(output, async (path) => {
        await media.trim(longer, path, start, durationMs)
        kept = (await media.probe(path)).durationMs
        if (isClosed()) throw new Error('The library was closed with the longer file in it')
      })
      row.filePath = output
      row.markers = JSON.stringify(shiftMarkers(JSON.parse(row.markers) as number[], durationMs - kept, kept))
    } catch (error) {
      return log('library', `could not shorten ${basename(longer)}`, error)
    }
    await whenFree(() => unlink(longer)).catch((error: unknown) => log('library', `could not remove the longer ${basename(longer)}`, error))
  }

  /** Name and folder as chosen in the settings. A file that cannot be moved stays where it is, which is better than losing it. */
  async function putInPlace(row: Row, when: number): Promise<void> {
    if (isClosed()) return
    const from = row.filePath
    try {
      const { saveFolder, organise, fileName } = settings.get()
      const subfolder = organise === 'month' ? monthOf(when) : organise === 'app' ? safeName(row.app ?? '') : ''
      const folder = await ensureFolder(join(saveFolder, subfolder))
      const name = fileNameFor(fileName, { kind: row.kind, when, app: row.app }, roomIn(folder))
      const to = freePath(folder, name, extname(from).toLowerCase(), from)
      if (to === from) return
      reserved.add(pathKey(to))
      await moveFile(from, to, { onMoved: () => (row.filePath = to), isCancelled: isClosed }).finally(() => reserved.delete(pathKey(to)))
    } catch (error) {
      log('library', `could not move ${basename(from)}; it stays where it is`, error)
    }
  }

  /* ---------- Made from another clip ---------- */

  /** `finish` can still change the new clip before it is stored. */
  async function make(source: Clip, how: NewFile, write: (output: string) => Promise<void>, finish?: (row: Row) => void): Promise<Clip> {
    const folder = [dirname(source.filePath), settings.get().saveFolder].find(isWritable)
    if (!folder) throw new AppError('folder_not_writable', 'The new file cannot be saved in this folder. Choose another folder in Settings.')
    const suffix = ` (${safeName(how.label)})`
    const stem = safeName(basename(source.filePath, extname(source.filePath)), roomIn(folder) - suffix.length)
    const output = freePath(folder, stem + suffix, `.${how.extension.replace(/^\./, '')}`)
    await writeTo(output, write)
    const title = source.title.slice(0, MAX_TITLE - suffix.length) + suffix
    const row = newRow(output, how.kind, { title, sourceClipId: source.id, app: source.app })
    return enter(row, true, async () => {
      await examine(row)
      finish?.(row)
    })
  }

  /* ---------- Files from elsewhere ---------- */

  /** One after the other, because each looks at what the others have added. */
  function importFiles(paths: string[]): Promise<Clip[]> {
    const next = importing.then(() => importAll([...new Set(paths.map((path) => resolve(path)))]))
    importing = next.catch(() => undefined)
    return next
  }

  async function importAll(paths: string[]): Promise<Clip[]> {
    const added: Clip[] = []
    const problems = { unreadable: [] as string[], full: [] as string[], failed: [] as string[] }
    for (const path of paths) {
      if (isClosed()) break
      if (isKnown(path)) continue
      try {
        const clip = await importOne(path)
        if (clip) added.push(clip)
      } catch (error) {
        log('library', `could not import ${basename(path)}`, error)
        const kind = error instanceof AppError ? 'unreadable' : errorCode(error) === 'ENOSPC' ? 'full' : 'failed'
        problems[kind].push(basename(path))
      }
    }
    const { unreadable, full, failed } = problems
    const messages = [
      unreadable.length && `${listNames(unreadable)} could not be added: damaged, or not a video ${APP_NAME} can read.`,
      full.length && `There is not enough free space for ${listNames(full)}. Make some room, then try again.`,
      failed.length && `${listNames(failed)} could not be copied to your clips folder. Check that the file and the folder can be opened, then try again.`,
      added.length && 'Everything else was added.',
    ].filter(Boolean)
    if (messages.length > (added.length ? 1 : 0)) throw new AppError('import_failed', messages.join(' '))
    return added
  }

  /** Null when the same video is already in the library. */
  async function importOne(path: string): Promise<Clip | null> {
    const info = await stat(path)
    const readable = info.isFile() && isVideoName(path) && (await media.probe(path).then(() => true, () => false))
    if (!readable) throw new AppError('unreadable', 'not a video')
    for (const twin of store.bySize(info.size)) if (await sameContent(twin.filePath, path, info.size)) return null

    const { saveFolder, organise } = settings.get()
    const title = basename(path, extname(path)).slice(0, MAX_TITLE)
    if (isInside(saveFolder, path)) return takeIn(newRow(path, 'import', { title }))

    const folder = await ensureFolder(join(saveFolder, organise === 'month' ? monthOf(Date.now()) : ''))
    const output = freePath(folder, safeName(title, roomIn(folder)) || 'Video', extname(path).toLowerCase())
    await writeTo(output, (to) => copyTo(path, to))
    try {
      if (isClosed()) throw new Error('the app was closed')
      return await takeIn(newRow(output, 'import', { title }))
    } catch (error) {
      await rm(output, { force: true })
      throw error
    }
  }

  const takeIn = (row: Row): Promise<Clip> =>
    enter(row, true, async () => {
      if (!(await examine(row))) throw new AppError('unreadable', 'not a video')
    })

  const isKnown = (path: string): boolean =>
    store.pathUsed(path) || reserved.has(pathKey(path)) || entering.has(pathKey(path)) ||
    [...entering.values()].some(({ row }) => pathKey(row.filePath) === pathKey(path))

  /** `rebuilding`: the library was lost, so everything is added again, even what cannot be read or is brand new. */
  async function scan(rebuilding: boolean): Promise<number> {
    const { saveFolder, organise } = settings.get()
    const paths = store.allPaths()
    const known = new Set(paths.map(pathKey))
    const ourFolders = new Set(paths.map((path) => pathKey(dirname(path))))
    const found = await findVideos(saveFolder, (path) => organise === 'app' || isMonth(basename(path)) || ourFolders.has(pathKey(path)))
    let count = 0
    for (const path of found.filter((file) => !known.has(pathKey(file)))) {
      if (isClosed()) break
      const info = await stat(path).catch(() => null)
      if (!info?.size || isKnown(path)) continue
      const quietMs = Math.abs(Date.now() - info.mtimeMs)
      if (!rebuilding && quietMs < BUSY_MS) continue

      const kind = kindFromName(basename(path))
      const folder = dirname(path)
      const app = organise === 'app' && pathKey(folder) !== pathKey(resolve(saveFolder)) && !isMonth(basename(folder)) ? basename(folder) : null
      const title = kind === 'import' ? basename(path, extname(path)).slice(0, MAX_TITLE) : undefined
      const row = newRow(path, kind, { title, app }, Math.round(info.mtimeMs))
      await enter(row, false, async () => {
        const readable = await examine(row)
        if (rebuilding) return
        if (!readable) throw new Error('not readable')
        if (kind !== 'screenshot' && row.durationMs === 0 && quietMs < BUSY_WITHOUT_LENGTH_MS) throw new Error('still being written')
      }).then(() => count++, (error: unknown) => log('library', `did not add ${basename(path)}`, error))
    }
    return count
  }

  function rescan(): Promise<number> {
    scanning ??= scan(false).finally(() => (scanning = null))
    return scanning.catch((error: unknown) => {
      log('library', 'could not look through the clips folder', error)
      throw new AppError('folder_unreadable', 'Your clips folder could not be opened. If it is on another drive, connect that drive and try again.')
    })
  }

  return {
    add,
    make,
    importFiles,
    rescan,
    rebuild: () => scan(true),
    examine,

    /** Clips from older versions of the app, and those saved just before it closed, lack some facts. */
    async fillIn(): Promise<void> {
      for (const id of store.unexamined()) {
        await sleep(FILL_IN_PAUSE_MS)
        const row = isClosed() ? undefined : store.byId(id)
        if (!row || !(await exists(row.filePath))) continue
        await examine(row).catch(() => undefined)
        if (isClosed()) return
        // Deleted or found elsewhere in the meantime.
        if (store.byId(id)?.filePath !== row.filePath) continue
        store.setFacts(row)
        announce(id)
      }
    },

    /** Clips saved just before quitting: keep them with whatever is known so far. */
    storeUnfinished(): void {
      for (const { row, keep } of entering.values()) if (keep) store.insert({ ...row, examined: 0 })
    },
  }
}

/** For the part that starts `byMs` later and is `lengthMs` long. */
export const shiftMarkers = (markers: number[], byMs: number, lengthMs: number): number[] =>
  markers.map((marker) => Math.round(marker - byMs)).filter((marker) => marker >= 0 && marker <= lengthMs)

function isInside(folder: string, path: string): boolean {
  const way = relative(folder, path)
  return !way.startsWith('..') && !isAbsolute(way)
}

/** “a.mp4”, “b.mp4” and 3 more */
function listNames(names: string[]): string {
  const shown = names.slice(0, NAMES_IN_MESSAGE).map((name) => `“${name}”`)
  const more = names.length - shown.length
  if (more) return `${shown.join(', ')} and ${more} more`
  return shown.length > 1 ? `${shown.slice(0, -1).join(', ')} and ${shown.at(-1)}` : shown[0]!
}
