// The person's clips: a database with what is known about them, next to the files themselves.
import { randomUUID } from 'node:crypto'
import { mkdirSync, rmSync } from 'node:fs'
import { statfs, unlink } from 'node:fs/promises'
import { basename, extname, join, resolve } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { isProtected } from '@shared/clips'
import { AppError } from '@shared/errors'
import type { Clip, ClipUpload, Collection, StorageInfo } from '@shared/types'
import type { Library, Log, MediaTools, SettingsStore } from '../contracts'
import { Emitter } from '../emitter'
import { canCleanUp, chooseForCleanUp } from './cleanup'
import { openDatabase } from './db'
import { exists, isLocked, whenFree } from './files'
import { createIntake, MAX_TITLE, shiftMarkers } from './intake'
import { createPresence } from './presence'
import { isVideoName } from './scan'
import { createStore, type Row, type StoredRow } from './store'
import { adviceFor, createTrash } from './trash'

const MAX_COLLECTION_NAME = 60
const MIN_TRIM_MS = 1000
/** Players report a clip's length slightly differently from ffmpeg. */
const END_TOLERANCE_MS = 250
/** Closing the app does not wait longer than this for deleted files; the rest follows at the next start. */
const CLOSE_WAIT_MS = 5000

export interface LibraryOptions {
  dbFile: string
  thumbnailDir: string
  settings: Pick<SettingsStore, 'get'>
  media: MediaTools
  trashItem: (path: string) => Promise<void>
  deleteFile?: (path: string) => Promise<void>
  /** Makes a JPEG when ffmpeg cannot read the picture, e.g. HEVC */
  systemThumbnail?: (file: string, output: string) => Promise<void>
  /** Something went wrong after the person had already moved on, e.g. a deleted file that turned out to be locked */
  onProblem?: (message: string) => void
  log: Log
}

export function createLibrary(options: LibraryOptions): Library & { close(): Promise<void> } {
  const { dbFile, thumbnailDir, settings, media, trashItem, deleteFile = unlink, systemThumbnail, onProblem = () => undefined, log } = options
  const { db, damaged } = openDatabase(dbFile, log)
  mkdirSync(thumbnailDir, { recursive: true })
  const store = createStore(db)

  const upserted = new Emitter<[Clip]>()
  const removed = new Emitter<[string]>()
  const collectionsChanged = new Emitter<[Collection[]]>()
  /** Upload progress changes many times a second and means nothing after a restart, so it never reaches the disk. */
  const progress = new Map<string, number>()
  let closing: Promise<void> | null = null
  let cleaning: Promise<number> | null = null
  let toldAboutCleanUp = false

  const thumbnailFile = (id: string): string => join(thumbnailDir, `${id}.jpg`)
  const presence = createPresence({
    files: () => (closing ? [] : store.files()),
    onChange: ({ id, filePath }) => {
      const row = closing ? undefined : store.byId(id)
      if (row?.filePath === filePath) checkFile(row)
    },
  })

  /* ---------- Reading ---------- */

  function toClip(row: Row | StoredRow): Clip {
    const { id } = row
    const collections = 'inCollections' in row ? row.inCollections : null
    return {
      id, kind: row.kind, title: row.title, filePath: row.filePath, hasThumbnail: row.hasThumbnail === 1, createdAt: row.createdAt,
      durationMs: row.durationMs, sizeBytes: row.sizeBytes, width: row.width, height: row.height, fps: row.fps, codec: row.codec,
      audioTracks: row.audioTracks, app: row.app, markers: row.markers === '[]' ? [] : (JSON.parse(row.markers) as number[]),
      collectionIds: collections ? collections.split(',') : [], favourite: row.favourite === 1, sourceClipId: row.sourceClipId,
      upload: {
        state: row.uploadState, progress: progress.get(id) ?? 0, error: row.uploadError, messageUrl: row.messageUrl, uploadedAt: row.uploadedAt,
        server: row.serverId === null ? null : { id: row.serverId, name: row.serverName ?? '' },
      },
      fileMissing: presence.isMissing(id), black: row.black === 1,
    }
  }

  function need(id: string): StoredRow {
    const row = store.byId(id)
    if (!row) throw new AppError('not_found', 'That clip is no longer in your library.')
    return row
  }

  function announce(id: string): Clip {
    const clip = toClip(need(id))
    upserted.emit(clip)
    return clip
  }

  /** Asks the disk, and tells everyone when the file went away or came back. */
  function checkFile(row: StoredRow): Clip {
    const isNews = presence.look(row)
    const clip = toClip(row)
    if (isNews) upserted.emit(clip)
    return clip
  }

  const intake = createIntake({
    store, settings, media, systemThumbnail, thumbnailFile, toClip, announce, log,
    isClosed: () => closing !== null,
  })

  /* ---------- Changing ---------- */

  /** Changes only the title shown in the library, never the file name: the file may be open, uploading or shared. */
  function rename(id: string, title: string): Clip {
    need(id)
    const next = title.trim()
    if (!next || next.length > MAX_TITLE) {
      throw new AppError('invalid_title', `Give the clip a name of 1 to ${MAX_TITLE} characters.`)
    }
    store.setTitle(id, next)
    return announce(id)
  }

  function setMarkers(id: string, markers: number[]): Clip {
    const length = need(id).durationMs || Infinity
    const usable = markers.filter((marker) => Number.isFinite(marker) && marker >= 0 && marker <= length).map(Math.round)
    store.setMarkers(id, [...new Set(usable)].sort((a, b) => a - b))
    return announce(id)
  }

  function setUpload(id: string, patch: Partial<ClipUpload>): Clip {
    const { upload: before } = toClip(need(id))
    const next = { ...before, ...patch }
    if (patch.progress !== undefined) progress.set(id, patch.progress)
    else if (next.state !== before.state) progress.delete(id)
    const stored = ({ progress: _, ...rest }: ClipUpload): string => JSON.stringify(rest)
    if (stored(next) !== stored(before)) store.setUpload(id, next)
    return announce(id)
  }

  async function trim(id: string, startMs: number, endMs: number): Promise<Clip> {
    const clip = checkFile(need(id))
    if (clip.fileMissing) throw new AppError('file_missing', 'The original file is no longer on this computer, so it cannot be trimmed.')
    // The length is 0 when the file could not be read while adding it.
    const length = clip.durationMs || Infinity
    const end = Math.min(endMs, length)
    if (!(startMs >= 0 && endMs <= length + END_TOLERANCE_MS && Number.isFinite(end))) {
      throw new AppError('invalid_range', 'Choose a part that is inside the clip.')
    }
    if (end - startMs < MIN_TRIM_MS) throw new AppError('invalid_range', 'Choose at least 1 second to keep.')

    // What we record ourselves always fits in an MP4, which Discord and phones can play.
    const extension = clip.kind === 'import' ? extname(clip.filePath) : '.mp4'
    const write = (output: string): Promise<void> =>
      media.trim(clip.filePath, output, startMs, end).catch((error: unknown) => {
        log('library', `could not trim ${basename(clip.filePath)}`, error)
        throw new AppError('trim_failed', 'The clip could not be trimmed. Check that your disk has free space, then try again.')
      })
    return intake.make(clip, { kind: 'trim', label: 'trimmed', extension }, write, (row) => {
      // The cut may begin a little earlier than asked, so its real start follows from its length.
      row.markers = JSON.stringify(shiftMarkers(clip.markers, end - row.durationMs, row.durationMs))
    })
  }

  async function relocate(id: string, file: string): Promise<Clip> {
    const before = need(id)
    const filePath = resolve(file)
    if (filePath === before.filePath) return checkFile(before)
    if (store.pathUsed(filePath)) throw new AppError('already_in_library', 'That file already belongs to another clip in your library. Choose a different one.')
    const row = { ...before, filePath, hasThumbnail: 0 as const }
    const readable = (before.kind === 'screenshot' || isVideoName(filePath)) && (await intake.examine(row))
    if (!readable) throw new AppError('unreadable', `“${basename(filePath)}” is damaged or not a video. Choose a different file.`)
    need(id)
    store.setFacts(row)
    presence.forget(id)
    return announce(id)
  }

  /* ---------- Deleting ---------- */

  const isForGood = (): boolean => settings.get().deleteForGood

  /** Nothing to do when the file is already gone. */
  async function discard(filePath: string): Promise<void> {
    if (!(await exists(filePath))) return
    if (isForGood()) await whenFree(() => deleteFile(filePath))
    else await trashItem(filePath)
  }

  function forget(id: string): void {
    progress.delete(id)
    presence.forget(id)
    try {
      rmSync(thumbnailFile(id), { force: true })
    } catch (error) {
      log('library', 'could not remove a thumbnail', error)
    }
  }

  const trash = createTrash({
    store, isForGood, discard, onErased: forget, onReturned: (ids) => ids.forEach(announce), onProblem, log,
  })

  async function cleanUp(): Promise<number> {
    const limits = settings.get()
    if (limits.storageLimitGb === null && limits.deleteAfterDays === null) return 0
    await presence.refresh()
    if (closing) return 0
    const stored = store.list({}).map((row) => ({ clip: toClip(row), addedAt: row.addedAt }))
    let count = 0
    for (const { id, title } of chooseForCleanUp(stored, limits, Date.now())) {
      // It may have become a favourite, or its drive may be gone, while the others were being deleted.
      const row = closing ? undefined : store.byId(id)
      if (!row || !canCleanUp(checkFile(row))) continue
      try {
        await discard(row.filePath)
      } catch (error) {
        log('library', `could not clean up ${basename(row.filePath)}`, error)
        if (!toldAboutCleanUp && !(await isLocked(row.filePath))) {
          toldAboutCleanUp = true
          onProblem(`The old clip “${title}” could not be deleted. ${adviceFor(isForGood())}`)
        }
        continue
      }
      if (closing) break
      store.remove(id)
      forget(id)
      removed.emit(id)
      count++
    }
    return count
  }

  async function storage(): Promise<StorageInfo> {
    await presence.refresh()
    const { saveFolder: folder } = settings.get()
    const clips = store.list({}).map(toClip).filter((clip) => !clip.fileMissing)
    const bytes = (list: Clip[]): number => list.reduce((sum, clip) => sum + clip.sizeBytes, 0)
    const disk = await statfs(folder).catch(() => null)
    return {
      folder, clipBytes: bytes(clips), clipCount: clips.length, protectedBytes: bytes(clips.filter(isProtected)),
      diskFreeBytes: disk && disk.bavail * disk.bsize, diskTotalBytes: disk && disk.blocks * disk.bsize,
    }
  }

  /* ---------- Collections ---------- */

  function needCollection(id: string): Collection {
    const collection = store.collections().find((item) => item.id === id)
    if (!collection) throw new AppError('not_found', 'That collection no longer exists.')
    return collection
  }

  function usableName(name: string, ownId?: string): string {
    const next = name.trim().replace(/\s+/g, ' ')
    if (!next || next.length > MAX_COLLECTION_NAME) {
      throw new AppError('invalid_name', `Give the collection a name of 1 to ${MAX_COLLECTION_NAME} characters.`)
    }
    const same = (other: string): boolean => other.normalize('NFC').toLowerCase() === next.normalize('NFC').toLowerCase()
    if (store.collections().some((item) => item.id !== ownId && same(item.name))) {
      throw new AppError('name_taken', `You already have a collection called “${next}”. Choose another name.`)
    }
    return next
  }

  const announceCollections = (): void => collectionsChanged.emit(store.collections())

  /* ---------- Opening and closing ---------- */

  async function shutDown(): Promise<void> {
    intake.storeUnfinished()
    if (trash.isWaiting()) await Promise.race([trash.close(), sleep(CLOSE_WAIT_MS)])
    db.close()
  }

  const inBackground = (what: string, work: Promise<unknown>): void =>
    void work.catch((error: unknown) => log('library', `could not ${what}`, error))
  if (damaged) inBackground('rebuild', intake.rebuild())
  inBackground('finish deleting', trash.resume())
  inBackground('look for missing files', presence.refresh())
  inBackground('look at older clips again', intake.fillIn())

  return {
    add: intake.add,
    create: (source, how, make) => intake.make(source, how, make),
    get(id) {
      const row = store.byId(id)
      return row ? checkFile(row) : null
    },
    list(query) {
      presence.refreshSoon()
      return store.list(query).map(toClip)
    },
    rename,
    setFavourite(id, favourite) {
      need(id)
      store.setFavourite(id, favourite)
      return announce(id)
    },
    setMarkers,
    setUpload,
    async trash(ids) {
      const known = [...new Set(ids)].filter((id) => store.byId(id))
      if (!known.length) throw new AppError('not_found', 'That clip is no longer in your library.')
      const undoId = trash.put(known)
      for (const id of known) {
        progress.delete(id)
        removed.emit(id)
      }
      return undoId
    },
    undoTrash: async (undoId) => trash.undo(undoId),
    collections: store.collections,
    createCollection(name) {
      const collection = { id: randomUUID(), name: usableName(name), createdAt: Date.now() }
      store.addCollection(collection)
      announceCollections()
      return collection
    },
    renameCollection(id, name) {
      const collection = { ...needCollection(id), name: usableName(name, id) }
      store.renameCollection(id, collection.name)
      announceCollections()
      return collection
    },
    removeCollection(id) {
      needCollection(id)
      const clipIds = store.removeCollection(id)
      announceCollections()
      for (const clipId of clipIds) if (store.byId(clipId)) announce(clipId)
    },
    putInCollection(id, clipIds, included) {
      needCollection(id)
      store.putInCollection(id, clipIds, included).forEach(announce)
    },
    onCollections: collectionsChanged.on,
    storage,
    cleanUp: () => (cleaning ??= cleanUp().finally(() => (cleaning = null))),
    import: intake.importFiles,
    rescan: intake.rescan,
    relocate,
    trim,
    thumbnailPath: (id) => (store.byId(id)?.hasThumbnail ? thumbnailFile(id) : null),
    onUpserted: upserted.on,
    onRemoved: removed.on,
    /** Await it to have deleted files moved to the Trash before the app ends; otherwise that happens at the next start. */
    close: () => (closing ??= shutDown()),
  }
}
