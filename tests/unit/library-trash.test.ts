import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { UNDO_MS } from '@shared/constants'
import { setUp } from './library-setup'

const test = setUp()
const { add, onProblem, titles, trashItem } = test
/** Only the ten seconds are faked: moving files still takes real time. */
const fakeTimers = () => vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
const timeIsUp = async (): Promise<void> => {
  vi.advanceTimersByTime(UNDO_MS)
  vi.useRealTimers()
}
/** Opens the library as after a crash: without the old one having been closed. */
const crashAndReopen = () => {
  const crashed = test.library
  test.open()
  return crashed
}

describe('deleting', () => {
  it('takes clips out at once and moves their files when the time to undo is over', async () => {
    fakeTimers()
    const [one, two, three] = [await add('1.mp4', 'one'), await add('2.mp4', 'two'), await add('3.mp4', 'three')]
    const gone = vi.fn()
    test.library.onRemoved(gone)
    await test.library.trash([one.id, two.id, two.id, 'no such clip'])
    expect(gone.mock.calls).toEqual([[one.id], [two.id]])
    expect(titles()).toEqual(['three'])
    expect([test.library.get(one.id), test.library.thumbnailPath(one.id)]).toEqual([null, null])
    expect(() => test.library.rename(one.id, 'x')).toThrow(expect.objectContaining({ code: 'not_found' }))
    vi.advanceTimersByTime(UNDO_MS - 1)
    expect(trashItem).not.toHaveBeenCalled()

    await timeIsUp()
    await vi.waitFor(() => expect(readdirSync(test.thumbnailDir())).toEqual([`${three.id}.jpg`]))
    expect(trashItem.mock.calls).toEqual([[one.filePath], [two.filePath]])
    expect(onProblem).not.toHaveBeenCalled()
    await expect(test.library.trash([one.id])).rejects.toMatchObject({ code: 'not_found' })
  })

  it('deletes for good only when asked to', async () => {
    await test.library.close()
    const deleteFile = vi.fn(async (path: string) => rmSync(path))
    test.open({ deleteFile })
    test.set({ deleteForGood: true })
    fakeTimers()
    const clip = await add('1.mp4')
    await test.library.trash([clip.id])
    await timeIsUp()
    await vi.waitFor(() => expect(deleteFile).toHaveBeenCalledExactlyOnceWith(clip.filePath))
    expect(trashItem).not.toHaveBeenCalled()
  })

  it('just removes the entry when the file is already gone', async () => {
    fakeTimers()
    const clip = await add('1.mp4')
    rmSync(clip.filePath)
    await test.library.trash([clip.id])
    await timeIsUp()
    await vi.waitFor(() => expect(readdirSync(test.thumbnailDir())).toEqual([]))
    expect(trashItem).not.toHaveBeenCalled()
    expect(onProblem).not.toHaveBeenCalled()
  })
})

describe('undo', () => {
  it('brings everything back as it was', async () => {
    fakeTimers()
    const [one, two] = [await test.library.add(test.video('1.mp4'), 'recording', { app: 'Hades', markers: [5] }), await add('2.mp4')]
    const collection = test.library.createCollection('Best')
    test.library.putInCollection(collection.id, [one.id], true)
    test.library.setFavourite(one.id, true)
    const before = test.library.setUpload(one.id, { state: 'uploaded', messageUrl: 'https://discord.com/channels/1/2/3', uploadedAt: 5 })
    test.library.setUpload(two.id, { state: 'uploading', progress: 0.5 })

    const undoId = await test.library.trash([one.id, two.id])
    const back = vi.fn()
    test.library.onUpserted(back)
    vi.advanceTimersByTime(UNDO_MS - 1)
    await test.library.undoTrash(undoId)
    expect(back.mock.calls.map(([clip]) => clip.id).sort()).toEqual([one.id, two.id].sort())
    expect(test.library.get(one.id)).toEqual(before)
    expect(existsSync(test.library.thumbnailPath(one.id)!)).toBe(true)
    // The upload was stopped when the clip was deleted, so it has to start again.
    expect(test.library.get(two.id)!.upload).toMatchObject({ state: 'queued', progress: 0 })

    vi.advanceTimersByTime(UNDO_MS * 2)
    expect(trashItem).not.toHaveBeenCalled()
    await expect(test.library.undoTrash(undoId)).rejects.toMatchObject({ code: 'too_late' })
  })

  it('is refused once the files are on their way', async () => {
    fakeTimers()
    let finish = (): void => undefined
    trashItem.mockImplementation((path) => new Promise((done) => (finish = () => done(rmSync(path)))))
    const clip = await add('1.mp4')
    const undoId = await test.library.trash([clip.id])
    await timeIsUp()
    await expect(test.library.undoTrash(undoId)).rejects.toMatchObject({ code: 'too_late' })
    await vi.waitFor(() => expect(trashItem).toHaveBeenCalled())
    finish()
    await expect(test.library.undoTrash('nonsense')).rejects.toMatchObject({ code: 'too_late' })
  })
})

describe('a file that cannot be moved', () => {
  it('comes back with an explanation, while the others are deleted', async () => {
    const [stuck, fine] = [await add('1.mp4', 'Goal'), await add('2.mp4', 'fine')]
    const collection = test.library.createCollection('Best')
    test.library.putInCollection(collection.id, [stuck.id], true)
    trashItem.mockImplementation(async (path) => {
      if (path === stuck.filePath) throw new Error('no Recycle Bin on this drive')
      rmSync(path)
    })
    fakeTimers()
    const undoId = await test.library.trash([stuck.id, fine.id])
    const back = vi.fn()
    test.library.onUpserted(back)
    await timeIsUp()
    await vi.waitFor(() => expect(onProblem).toHaveBeenCalled())
    expect(back).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ id: stuck.id, collectionIds: [collection.id], hasThumbnail: true }))
    expect(titles()).toEqual(['Goal'])
    expect(onProblem.mock.calls[0]![0]).toMatch(/^“Goal” could not be deleted, so it is back in your library\. Its drive may not have a .+ delete files for good instead\.$/)
    await expect(test.library.undoTrash(undoId)).rejects.toMatchObject({ code: 'too_late' })
  })

  it('is said to be in use when it is', async () => {
    const clips = [await add('1.mp4'), await add('2.mp4')]
    for (const clip of clips) {
      // A folder can be opened for writing as little as a locked file on Windows.
      rmSync(clip.filePath)
      mkdirSync(clip.filePath)
    }
    trashItem.mockRejectedValue(new Error('EBUSY'))
    fakeTimers()
    await test.library.trash(clips.map((clip) => clip.id))
    await timeIsUp()
    await vi.waitFor(() => expect(onProblem).toHaveBeenCalledExactlyOnceWith(
      '2 clips could not be deleted, so they are back in your library. Close any other app that has them open, then try again.',
    ))
  })
})

describe('closing', () => {
  it('moves what is waiting before the app ends', async () => {
    const clip = await add('1.mp4')
    await test.library.trash([clip.id])
    await test.library.close()
    expect(trashItem).toHaveBeenCalledExactlyOnceWith(clip.filePath)
    test.open()
    expect(titles()).toEqual([])
    expect(trashItem).toHaveBeenCalledTimes(1)
  })

  it('tries again at the next start when that fails, and only then gives the clip back', async () => {
    const clip = await add('1.mp4', 'Goal')
    trashItem.mockRejectedValue(new Error('locked'))
    await test.library.trash([clip.id])
    await test.library.close()
    expect(onProblem).not.toHaveBeenCalled()
    test.open()
    expect(titles()).toEqual([])
    await vi.waitFor(() => expect(onProblem).toHaveBeenCalledTimes(1))
    expect(titles()).toEqual(['Goal'])
    expect(trashItem).toHaveBeenCalledTimes(2)
  })

  it('finishes at the next start when the app was killed in between', async () => {
    const clip = await add('1.mp4')
    await add('2.mp4', 'kept')
    await test.library.trash([clip.id])
    const crashed = crashAndReopen()
    expect(titles()).toEqual(['kept'])
    await vi.waitFor(() => expect(existsSync(clip.filePath)).toBe(false))
    await vi.waitFor(() => expect(readdirSync(test.thumbnailDir())).toHaveLength(1))
    await crashed.close()
  })

  it('does not let a slow Trash keep the app from closing', async () => {
    const clip = await add('1.mp4')
    await test.library.trash([clip.id])
    trashItem.mockReturnValue(new Promise(() => undefined))
    fakeTimers()
    const closing = test.library.close()
    vi.advanceTimersByTime(5000)
    vi.useRealTimers()
    await closing
    trashItem.mockImplementation(async (path) => rmSync(path))
    test.open()
    await vi.waitFor(() => expect(existsSync(clip.filePath)).toBe(false))
  })
})

it('is not found again by a rescan while it waits, and its name stays taken', async () => {
  const clip = await add('Clip 2026-12-21 15-08-37.mp4')
  await test.library.trash([clip.id])
  test.video('new.mp4', undefined, 'new', 60_000)
  expect(await test.library.rescan()).toBe(1)
  expect(titles()).toEqual(['new'])
  test.set({ fileName: '{type} 2026-12-21 15-08-37' })
  const next = await test.library.add(test.video('other.mp4', undefined, 'other'), 'clip')
  expect(next.filePath).toBe(join(test.saveFolder, 'Clip 2026-12-21 15-08-37 (2).mp4'))
  expect(readFileSync(clip.filePath, 'utf8')).toBe('video')
})
