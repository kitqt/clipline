// Opens the library's database, brings it up to the current layout and sets damaged files aside.
import { existsSync, mkdirSync, renameSync, rmSync } from 'node:fs'
import { dirname } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { AppError } from '@shared/errors'
import type { Log } from '../contracts'

/** Each entry moves the database up one version. Only ever add to the end. */
const MIGRATIONS = [
  `CREATE TABLE clips (
     id TEXT PRIMARY KEY,
     kind TEXT NOT NULL,
     title TEXT NOT NULL,
     filePath TEXT NOT NULL UNIQUE,
     hasThumbnail INTEGER NOT NULL,
     createdAt INTEGER NOT NULL,
     durationMs INTEGER NOT NULL,
     sizeBytes INTEGER NOT NULL,
     width INTEGER NOT NULL,
     height INTEGER NOT NULL,
     favourite INTEGER NOT NULL,
     sourceClipId TEXT,
     uploadState TEXT NOT NULL,
     uploadError TEXT,
     messageUrl TEXT,
     uploadedAt INTEGER
   ) STRICT;
   CREATE INDEX clips_newest ON clips (createdAt);`,

  // examined = 0: the file still has to be looked at. trashId is set between deleting a clip and its file leaving the disk.
  `ALTER TABLE clips ADD COLUMN fps REAL NOT NULL DEFAULT 0;
   ALTER TABLE clips ADD COLUMN codec TEXT NOT NULL DEFAULT '';
   ALTER TABLE clips ADD COLUMN audioTracks INTEGER NOT NULL DEFAULT 0;
   ALTER TABLE clips ADD COLUMN app TEXT;
   ALTER TABLE clips ADD COLUMN markers TEXT NOT NULL DEFAULT '[]';
   ALTER TABLE clips ADD COLUMN black INTEGER NOT NULL DEFAULT 0;
   ALTER TABLE clips ADD COLUMN addedAt INTEGER NOT NULL DEFAULT 0;
   ALTER TABLE clips ADD COLUMN examined INTEGER NOT NULL DEFAULT 0;
   ALTER TABLE clips ADD COLUMN trashId TEXT;
   UPDATE clips SET addedAt = createdAt;
   CREATE TABLE collections (
     id TEXT PRIMARY KEY,
     name TEXT NOT NULL,
     createdAt INTEGER NOT NULL
   ) STRICT;
   CREATE TABLE collectionClips (
     clipId TEXT NOT NULL REFERENCES clips (id) ON DELETE CASCADE,
     collectionId TEXT NOT NULL REFERENCES collections (id) ON DELETE CASCADE,
     PRIMARY KEY (clipId, collectionId)
   ) STRICT, WITHOUT ROWID;
   CREATE INDEX collectionClips_collection ON collectionClips (collectionId);`,

  // Which Discord server a clip goes to or was posted in. Both are null for clips from before.
  `ALTER TABLE clips ADD COLUMN serverId TEXT;
   ALTER TABLE clips ADD COLUMN serverName TEXT;`,
]

const SQLITE_CORRUPT = 11
const SQLITE_NOTADB = 26

/** `damaged` is true when the old file had to be set aside, so the library starts empty and should be rebuilt. */
export function openDatabase(file: string, log: Log): { db: DatabaseSync; damaged: boolean } {
  mkdirSync(dirname(file), { recursive: true })
  try {
    return { db: open(file), damaged: false }
  } catch (error) {
    // Anything else (a locked file, a full disk) is not a reason to give up on the user's library.
    if (!isDamage(error)) throw error
    log('library', 'The library file is damaged; setting it aside and starting again', error)
    setAside(file)
    return { db: open(file), damaged: true }
  }
}

function open(file: string): DatabaseSync {
  const db = new DatabaseSync(file, { timeout: 2000 })
  try {
    db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL;')
    const check = db.prepare('PRAGMA quick_check(1)').get() as { quick_check: string }
    if (check.quick_check !== 'ok') throw Object.assign(new Error(check.quick_check), { errcode: SQLITE_CORRUPT })
    migrate(db)
    return db
  } catch (error) {
    db.close()
    throw error
  }
}

function migrate(db: DatabaseSync): void {
  const { user_version: version } = db.prepare('PRAGMA user_version').get() as { user_version: number }
  if (version > MIGRATIONS.length) {
    throw new AppError('library_too_new', 'Your clip library was made by a newer version of this app. Update the app to open it.')
  }
  for (let next = version; next < MIGRATIONS.length; next++) {
    inTransaction(db, () => db.exec(`${MIGRATIONS[next]} PRAGMA user_version = ${next + 1};`))
  }
}

/** All of it or nothing. */
export function inTransaction(db: DatabaseSync, action: () => void): void {
  db.exec('BEGIN')
  try {
    action()
    db.exec('COMMIT')
  } catch (error) {
    if (db.isTransaction) db.exec('ROLLBACK')
    throw error
  }
}

/** The low byte of an extended SQLite code is the basic one. */
function isDamage(error: unknown): boolean {
  const code = Number((error as { errcode?: number }).errcode) & 0xff
  return code === SQLITE_CORRUPT || code === SQLITE_NOTADB
}

/** The write-ahead log must move too: SQLite would otherwise apply it to the new file. */
function setAside(file: string): void {
  for (const suffix of ['', '-wal']) {
    rmSync(`${file}.bad${suffix}`, { force: true })
    if (existsSync(file + suffix)) renameSync(file + suffix, `${file}.bad${suffix}`)
  }
  rmSync(`${file}-shm`, { force: true })
}
