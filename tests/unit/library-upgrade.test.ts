import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { expect, it, vi } from 'vitest'
import { INFO, setUp } from './library-setup'

const test = setUp()

/** Exactly what version 0.1.0 of the app made. */
const VERSION_1 = `CREATE TABLE clips (
     id TEXT PRIMARY KEY, kind TEXT NOT NULL, title TEXT NOT NULL, filePath TEXT NOT NULL UNIQUE, hasThumbnail INTEGER NOT NULL,
     createdAt INTEGER NOT NULL, durationMs INTEGER NOT NULL, sizeBytes INTEGER NOT NULL, width INTEGER NOT NULL, height INTEGER NOT NULL,
     favourite INTEGER NOT NULL, sourceClipId TEXT, uploadState TEXT NOT NULL, uploadError TEXT, messageUrl TEXT, uploadedAt INTEGER
   ) STRICT;
   CREATE INDEX clips_newest ON clips (createdAt);
   PRAGMA user_version = 1;`

async function openVersion1(): Promise<void> {
  await test.library.close()
  rmSync(dirname(test.dbFile()), { recursive: true })
  mkdirSync(test.thumbnailDir(), { recursive: true })
  const db = new DatabaseSync(test.dbFile())
  db.exec(`PRAGMA journal_mode = WAL; ${VERSION_1}`)
  const insert = db.prepare('INSERT INTO clips VALUES (?, ?, ?, ?, ?, ?, 30000, 5, 1920, 1080, ?, ?, ?, ?, ?, ?)')
  insert.run('one', 'clip', 'Épico', test.video('one.mp4'), 1, 1000, 1, null, 'uploaded', null, 'https://discord.com/channels/1/2/3', 5)
  insert.run('two', 'trim', 'Cut', test.video('two.mp4'), 0, 2000, 0, 'one', 'failed', 'offline', null, null)
  insert.run('gone', 'recording', 'Gone', join(test.saveFolder, 'gone.mp4'), 1, 3000, 0, null, 'none', null, null, null)
  db.close()
  writeFileSync(join(test.thumbnailDir(), 'one.jpg'), 'old picture')
  test.open()
}

it('keeps every clip of a library from the first version', async () => {
  await openVersion1()
  expect(test.library.list({}).map(({ id, kind }) => `${id} ${kind}`)).toEqual(['gone recording', 'two trim', 'one clip'])
  expect(test.library.get('one')).toEqual({
    id: 'one', kind: 'clip', title: 'Épico', filePath: join(test.saveFolder, 'one.mp4'), hasThumbnail: true, createdAt: 1000, durationMs: 30_000,
    sizeBytes: 5, width: 1920, height: 1080, fps: 0, codec: '', audioTracks: 0, app: null, markers: [], collectionIds: [], favourite: true,
    sourceClipId: null, upload: { state: 'uploaded', progress: 0, error: null, messageUrl: 'https://discord.com/channels/1/2/3', uploadedAt: 5, server: null },
    fileMissing: false, black: false,
  })
})

it('then learns what it does not know about them, one after the other and only once', async () => {
  let running = 0
  let most = 0
  test.media.probe.mockImplementation(async () => {
    most = Math.max(most, ++running)
    await new Promise((done) => setTimeout(done, 10))
    running--
    return { ...INFO, codec: 'hevc', audioTracks: 3 }
  })
  await openVersion1()
  const news = vi.fn()
  test.library.onUpserted(news)
  test.library.rename('one', 'Renamed meanwhile')
  await vi.waitFor(() => expect(test.library.get('one')).toMatchObject({ fps: 60, codec: 'hevc', audioTracks: 3, title: 'Renamed meanwhile', favourite: true }))
  expect(test.library.get('two')).toMatchObject({ fps: 60, hasThumbnail: true, sourceClipId: 'one', upload: { state: 'failed', error: 'offline' } })
  expect(news).toHaveBeenCalledWith(expect.objectContaining({ id: 'two', codec: 'hevc' }))
  expect(most).toBe(1)
  // Its picture was fine, and a file that is not there cannot be looked at.
  expect(test.media.thumbnail).toHaveBeenCalledTimes(1)
  expect(test.media.probe).toHaveBeenCalledTimes(2)

  await test.library.close()
  test.open()
  await new Promise((done) => setTimeout(done, 300))
  expect(test.media.probe).toHaveBeenCalledTimes(2)
})
