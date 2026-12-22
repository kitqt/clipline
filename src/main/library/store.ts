// Every question the library asks its database.
import type { DatabaseSync } from 'node:sqlite'
import type { Clip, ClipQuery, ClipUpload, Collection } from '@shared/types'
import { inTransaction } from './db'

/** One line of the clips table. */
export type Row = Omit<Clip, 'hasThumbnail' | 'favourite' | 'black' | 'markers' | 'collectionIds' | 'upload' | 'fileMissing'> & {
  hasThumbnail: 0 | 1
  favourite: 0 | 1
  black: 0 | 1
  /** JSON */
  markers: string
  uploadState: ClipUpload['state']
  uploadError: ClipUpload['error']
  messageUrl: string | null
  uploadedAt: number | null
  serverId: string | null
  serverName: string | null
  /** When it joined the library. Clean-up counts from here, so an old video does not vanish right after it was added */
  addedAt: number
  /** 0 = the file still has to be looked at */
  examined: 0 | 1
}
/** As read back, with the ids of its collections separated by commas. */
export type StoredRow = Row & { inCollections: string | null }

const COLUMNS = [
  'id', 'kind', 'title', 'filePath', 'hasThumbnail', 'createdAt', 'durationMs', 'sizeBytes', 'width', 'height', 'fps', 'codec', 'audioTracks',
  'app', 'markers', 'favourite', 'sourceClipId', 'black', 'uploadState', 'uploadError', 'messageUrl', 'uploadedAt', 'serverId', 'serverName',
  'addedAt', 'examined',
] as const satisfies (keyof Row)[]
/** What is learned from the file itself. */
const FACTS = ['filePath', 'hasThumbnail', 'durationMs', 'sizeBytes', 'width', 'height', 'fps', 'codec', 'audioTracks', 'black', 'examined'] as const satisfies (keyof Row)[]

const SELECT = `SELECT ${COLUMNS.join(', ')},
  (SELECT group_concat(collectionId) FROM collectionClips WHERE clipId = clips.id) AS inCollections FROM clips`

export type Store = ReturnType<typeof createStore>

/** Clips waiting to leave the disk are invisible here, except where it says otherwise. */
export function createStore(db: DatabaseSync) {
  db.function('fold', { deterministic: true }, (text) => fold(String(text)))
  const sql = {
    insert: db.prepare(`INSERT INTO clips (${COLUMNS.join(', ')}) VALUES (${COLUMNS.map((name) => `:${name}`).join(', ')})`),
    byId: db.prepare(`${SELECT} WHERE id = ? AND trashId IS NULL`),
    byPath: db.prepare(`${SELECT} WHERE filePath = ? AND trashId IS NULL`),
    bySize: db.prepare(`${SELECT} WHERE sizeBytes = ? AND trashId IS NULL`),
    list: db.prepare(`${SELECT}
      WHERE trashId IS NULL
        AND (:search = '' OR instr(fold(title), :search) > 0 OR instr(fold(coalesce(app, '')), :search) > 0)
        AND CASE :filter
          WHEN 'favourites' THEN favourite = 1
          WHEN 'not_uploaded' THEN kind IN ('clip', 'trim') AND uploadState IN ('none', 'failed')
          WHEN 'too_big' THEN uploadState = 'too_big'
          WHEN 'recordings' THEN kind = 'recording'
          ELSE 1 END
      ORDER BY createdAt DESC, rowid DESC`),
    files: db.prepare('SELECT id, filePath FROM clips WHERE trashId IS NULL'),
    // Any letter case, because the disks of both systems treat "clip.mp4" and "Clip.mp4" as the same file.
    pathUsed: db.prepare('SELECT 1 FROM clips WHERE filePath = ? COLLATE NOCASE LIMIT 1'),
    allPaths: db.prepare('SELECT filePath FROM clips'),
    unexamined: db.prepare('SELECT id FROM clips WHERE examined = 0 AND trashId IS NULL ORDER BY createdAt DESC'),
    setTitle: db.prepare('UPDATE clips SET title = ? WHERE id = ?'),
    setFavourite: db.prepare('UPDATE clips SET favourite = ? WHERE id = ?'),
    setMarkers: db.prepare('UPDATE clips SET markers = ? WHERE id = ?'),
    setUpload: db.prepare('UPDATE clips SET uploadState = ?, uploadError = ?, messageUrl = ?, uploadedAt = ?, serverId = ?, serverName = ? WHERE id = ?'),
    setFacts: db.prepare(`UPDATE clips SET ${FACTS.map((name) => `${name} = :${name}`).join(', ')} WHERE id = :id`),
    remove: db.prepare('DELETE FROM clips WHERE id = ?'),

    toTrash: db.prepare('UPDATE clips SET trashId = ? WHERE id = ?'),
    inTrash: db.prepare(`${SELECT} WHERE trashId = ?`),
    trashIds: db.prepare('SELECT DISTINCT trashId FROM clips WHERE trashId IS NOT NULL'),
    // An upload that deleting has cut short begins again.
    fromTrash: db.prepare(`UPDATE clips SET trashId = NULL, uploadState = iif(uploadState = 'uploading', 'queued', uploadState) WHERE id = ?`),

    collections: db.prepare('SELECT * FROM collections ORDER BY createdAt, rowid'),
    addCollection: db.prepare('INSERT INTO collections (id, name, createdAt) VALUES (?, ?, ?)'),
    renameCollection: db.prepare('UPDATE collections SET name = ? WHERE id = ?'),
    removeCollection: db.prepare('DELETE FROM collections WHERE id = ?'),
    collected: db.prepare('SELECT clipId FROM collectionClips WHERE collectionId = ?'),
    putIn: db.prepare('INSERT OR IGNORE INTO collectionClips (clipId, collectionId) VALUES (?, ?)'),
    takeOut: db.prepare('DELETE FROM collectionClips WHERE clipId = ? AND collectionId = ?'),
  }
  const pick = <Key extends keyof Row>(row: Row, keys: readonly Key[]) => Object.fromEntries(keys.map((key) => [key, row[key]]))
  const rows = (found: unknown): StoredRow[] => found as StoredRow[]

  return {
    insert: (row: Row): void => void sql.insert.run(pick(row, COLUMNS)),
    byId: (id: string) => sql.byId.get(id) as StoredRow | undefined,
    byPath: (path: string) => sql.byPath.get(path) as StoredRow | undefined,
    bySize: (bytes: number) => rows(sql.bySize.all(bytes)),
    list: ({ search = '', filter = 'all' }: ClipQuery) => rows(sql.list.all({ search: fold(search.trim()), filter })),
    files: () => sql.files.all() as Pick<Row, 'id' | 'filePath'>[],
    /** Also counts clips whose file was deleted outside the app, and those on their way to the Trash. */
    pathUsed: (path: string) => sql.pathUsed.get(path) !== undefined,
    allPaths: () => sql.allPaths.all().map((row) => row['filePath'] as string),
    unexamined: () => sql.unexamined.all().map((row) => row['id'] as string),

    setTitle: (id: string, title: string): void => void sql.setTitle.run(title, id),
    setFavourite: (id: string, favourite: boolean): void => void sql.setFavourite.run(favourite ? 1 : 0, id),
    setMarkers: (id: string, markers: number[]): void => void sql.setMarkers.run(JSON.stringify(markers), id),
    setUpload: (id: string, { state, error, messageUrl, uploadedAt, server }: ClipUpload): void =>
      void sql.setUpload.run(state, error, messageUrl, uploadedAt, server?.id ?? null, server?.name ?? null, id),
    setFacts: (row: Row): void => void sql.setFacts.run(pick(row, [...FACTS, 'id'])),
    remove: (id: string): void => void sql.remove.run(id),

    toTrash: (ids: string[], undoId: string) => inTransaction(db, () => ids.forEach((id) => sql.toTrash.run(undoId, id))),
    inTrash: (undoId: string) => rows(sql.inTrash.all(undoId)),
    trashIds: () => sql.trashIds.all().map((row) => row['trashId'] as string),
    fromTrash: (ids: string[]) => inTransaction(db, () => ids.forEach((id) => sql.fromTrash.run(id))),

    collections: () => sql.collections.all().map((row) => ({ ...row }) as unknown as Collection),
    addCollection: ({ id, name, createdAt }: Collection): void => void sql.addCollection.run(id, name, createdAt),
    renameCollection: (id: string, name: string): void => void sql.renameCollection.run(name, id),
    /** Ids of the clips that were in it. */
    removeCollection(id: string): string[] {
      const clipIds = sql.collected.all(id).map((row) => row['clipId'] as string)
      sql.removeCollection.run(id)
      return clipIds
    },
    /** Ids of the clips for which this changed something. */
    putInCollection(id: string, clipIds: string[], included: boolean): string[] {
      const statement = included ? sql.putIn : sql.takeOut
      let changed: string[] = []
      inTransaction(db, () => (changed = clipIds.filter((clipId) => sql.byId.get(clipId) && statement.run(clipId, id).changes > 0)))
      return changed
    },
  }
}

/** Ignores case and accents, so "epico" finds "Épico". */
const fold = (text: string): string => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
