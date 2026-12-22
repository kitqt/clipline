import { existsSync, rmSync, writeFileSync } from 'node:fs'
import { statfs } from 'node:fs/promises'
import { describe, expect, it, vi } from 'vitest'
import { DAY_MS, MIB } from '@shared/constants'
import type { Clip, ClipKind, UploadState } from '@shared/types'
import { chooseForCleanUp, type Stored } from '../../src/main/library/cleanup'
import { setUp } from './library-setup'

const GB = 1024 * MIB
const now = 1000 * DAY_MS

/** Added `days` ago, this many GB large. */
function stored(id: string, days: number, gb: number, extra: Partial<Clip> & { state?: UploadState } = {}): Stored {
  const { state = 'none', ...rest } = extra
  const clip = { id, kind: 'clip' as ClipKind, sizeBytes: gb * GB, favourite: false, collectionIds: [], fileMissing: false, upload: { state }, ...rest }
  return { clip: clip as unknown as Clip, addedAt: now - days * DAY_MS }
}
const chosen = (clips: Stored[], limits: { storageLimitGb?: number; deleteAfterDays?: number }): string[] =>
  chooseForCleanUp(clips, { storageLimitGb: null, deleteAfterDays: null, ...limits }, now).map((clip) => clip.id)

describe('what is chosen', () => {
  const untouchable = [
    stored('favourite', 90, 5, { favourite: true }), stored('collected', 90, 5, { collectionIds: ['x'] }), stored('uploading', 90, 5, { state: 'uploading' }),
    stored('queued', 90, 5, { state: 'queued' }), stored('missing', 90, 5, { fileMissing: true }),
  ]

  it('is nothing without limits', () => {
    expect(chosen([stored('old', 900, 900)], {})).toEqual([])
  })

  it('is what is too old, but never what is protected, being posted or not there', () => {
    expect(chosen([...untouchable, stored('old', 31, 1), stored('exactly', 30, 1), stored('new', 1, 1)], { deleteAfterDays: 30 })).toEqual(['old'])
  })

  it('is just enough to stay under the size limit: recordings first, then clips, oldest first', () => {
    const clips = [
      stored('clip 5', 5, 2), stored('clip 9', 9, 2), stored('recording 2', 2, 2, { kind: 'recording' }), stored('recording 7', 7, 2, { kind: 'recording' }),
      stored('new', 0, 2),
    ]
    expect(chosen(clips, { storageLimitGb: 10 })).toEqual([])
    expect(chosen(clips, { storageLimitGb: 9 })).toEqual(['recording 7'])
    expect(chosen(clips, { storageLimitGb: 5 })).toEqual(['recording 7', 'recording 2', 'clip 9'])
    // Protected clips count towards the size, but files that are not there do not.
    expect(chosen([...untouchable, ...clips], { storageLimitGb: 27 })).toEqual(['recording 7', 'recording 2'])
  })

  it('counts what goes because of its age before looking at the size', () => {
    expect(chosen([stored('old', 40, 4), stored('young', 3, 4), stored('new', 0, 4)], { deleteAfterDays: 30, storageLimitGb: 8 })).toEqual(['old'])
  })

  it('is never the newest file only because it is large', () => {
    expect(chosen([stored('clip', 3, 1), stored('long recording', 0, 50, { kind: 'recording' })], { storageLimitGb: 10 })).toEqual(['clip'])
  })
})

describe('cleaning up', () => {
  const test = setUp()

  it('moves old clips to the Trash and tells everyone', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() - 40 * DAY_MS })
    const [old, kept] = [await test.add('1.mp4'), await test.add('2.mp4')]
    test.library.setFavourite(kept.id, true)
    vi.useRealTimers()
    await test.add('3.mp4')
    const gone = vi.fn()
    test.library.onRemoved(gone)
    expect(await test.library.cleanUp()).toBe(0)
    test.set({ deleteAfterDays: 30 })
    expect(await Promise.all([test.library.cleanUp(), test.library.cleanUp()])).toEqual([1, 1])
    expect(test.trashItem).toHaveBeenCalledExactlyOnceWith(old.filePath)
    expect(gone).toHaveBeenCalledExactlyOnceWith(old.id)
    expect(test.library.list({})).toHaveLength(2)
    expect(existsSync(`${test.thumbnailDir()}/${old.id}.jpg`)).toBe(false)
  })

  it('does not take an old video away right after it was added', async () => {
    test.video('old.mp4', undefined, 'old', 500 * DAY_MS)
    expect(await test.library.rescan()).toBe(1)
    test.set({ deleteAfterDays: 30 })
    expect(await test.library.cleanUp()).toBe(0)
  })

  it('keeps clips it cannot delete and mentions it only once', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() - 40 * DAY_MS })
    for (const name of ['1.mp4', '2.mp4']) await test.add(name)
    vi.useRealTimers()
    test.set({ deleteAfterDays: 30 })
    test.trashItem.mockRejectedValue(new Error('no Trash here'))
    expect([await test.library.cleanUp(), await test.library.cleanUp()]).toEqual([0, 0])
    expect(test.library.list({})).toHaveLength(2)
    expect(test.onProblem).toHaveBeenCalledTimes(1)
  })

  it('tells how much room is used and left', async () => {
    const [one, two, three] = [await test.add('1.mp4'), await test.add('2.mp4'), await test.add('3.mp4')]
    test.library.setFavourite(one.id, true)
    writeFileSync(three.filePath, 'grown')
    rmSync(two.filePath)
    const disk = await statfs(test.saveFolder)
    const info = await test.library.storage()
    expect(info).toMatchObject({ folder: test.saveFolder, clipBytes: 10, clipCount: 2, protectedBytes: 5, diskTotalBytes: disk.blocks * disk.bsize })
    expect(info.diskFreeBytes).toBeGreaterThan(0)
    test.set({ saveFolder: `${test.dir}/unplugged` })
    expect(await test.library.storage()).toMatchObject({ diskFreeBytes: null, diskTotalBytes: null })
  })
})
