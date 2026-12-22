import * as fs from 'node:fs'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { copyTo, moveFile, sameContent } from '../../src/main/library/files'
import { INFO, setUp } from './library-setup'

vi.mock('node:fs', async (original) => {
  const real = await original<typeof fs>()
  return { ...real, existsSync: vi.fn(real.existsSync), renameSync: vi.fn(real.renameSync), unlinkSync: vi.fn(real.unlinkSync) }
})

const test = setUp()
const { add, media, titles, video } = test
const MINUTE = 60_000
const failWith = (code: string) => () => {
  throw Object.assign(new Error(code), { code })
}

describe('moving', () => {
  const options = { onMoved: vi.fn(), isCancelled: () => false }

  it('copies to another drive and then removes the original', async () => {
    vi.mocked(fs.renameSync).mockImplementationOnce(failWith('EXDEV'))
    const [from, to] = [video('a.mp4'), join(test.saveFolder, 'b.mp4')]
    await moveFile(from, to, options)
    expect(readdirSync(test.saveFolder)).toEqual(['b.mp4'])
    expect(options.onMoved).toHaveBeenCalledTimes(1)
  })

  it('waits for a locked file, never replaces one, and does not leave two copies', async () => {
    vi.mocked(fs.renameSync).mockImplementationOnce(failWith('EBUSY'))
    const [from, to] = [video('a.mp4'), join(test.saveFolder, 'b.mp4')]
    await moveFile(from, to, options)
    await expect(moveFile(video('c.mp4', undefined, 'other'), to, options)).rejects.toThrow('already a file')
    expect(readFileSync(to, 'utf8')).toBe('video')

    vi.mocked(fs.renameSync).mockImplementationOnce(failWith('EXDEV'))
    vi.mocked(fs.unlinkSync).mockImplementationOnce(failWith('EROFS'))
    await expect(moveFile(join(test.saveFolder, 'c.mp4'), join(test.saveFolder, 'd.mp4'), options)).rejects.toThrow('EROFS')
    expect(readdirSync(test.saveFolder).sort()).toEqual(['b.mp4', 'c.mp4'])
  })

  it('leaves no half copy', async () => {
    await expect(copyTo(join(test.dir, 'ghost.mp4'), join(test.saveFolder, 'x.mp4'))).rejects.toThrow('ENOENT')
    expect(readdirSync(test.saveFolder)).toEqual([])
  })

  it('compares both ends of files', async () => {
    const long = 'x'.repeat(300_000)
    const [one, same, other] = [video('1', undefined, long), video('2', undefined, long), video('3', undefined, `${long.slice(1)}y`)]
    expect(await sameContent(one, same, long.length)).toBe(true)
    expect(await sameContent(one, other, long.length)).toBe(false)
    expect(await sameContent(one, 'ghost', long.length)).toBe(false)
  })
})

it('shows the library without asking the disk about each clip', async () => {
  for (const name of ['1.mp4', '2.mp4', '3.mp4']) await add(name)
  vi.mocked(existsSync).mockClear()
  expect(test.library.list({})).toHaveLength(3)
  expect(existsSync).not.toHaveBeenCalled()
})

describe('importing', () => {
  it('copies videos into the clips folder under their own name', async () => {
    const [source, clash] = [video('Holiday 2019.MOV', test.dir, 'holiday'), video('Clash.mp4', test.dir, 'new')]
    video('Clash.mp4', undefined, 'old')
    const added = await test.library.import([source, clash])
    expect(added).toMatchObject([
      { kind: 'import', title: 'Holiday 2019', filePath: join(test.saveFolder, 'Holiday 2019.mov'), app: null, codec: 'h264' },
      { kind: 'import', title: 'Clash', filePath: join(test.saveFolder, 'Clash (2).mp4') },
    ])
    expect(readFileSync(source, 'utf8')).toBe('holiday')
    expect(readFileSync(join(test.saveFolder, 'Clash.mp4'), 'utf8')).toBe('old')
    expect(readdirSync(test.saveFolder)).toHaveLength(3)
  })

  it('skips what is already there, wherever it was added from', async () => {
    const source = video('a.mp4', test.dir, 'holiday')
    expect(await test.library.import([source, source])).toHaveLength(1)
    const renamed = video('b.mp4', test.dir, 'holiday')
    expect(await test.library.import([source, renamed, test.library.list({})[0]!.filePath])).toEqual([])
    expect(readdirSync(test.saveFolder)).toEqual(['a.mp4'])
  })

  it('does not copy what already lies in the clips folder', async () => {
    const inside = video('a.mp4')
    expect(await test.library.import([inside])).toMatchObject([{ filePath: inside }])
    expect(readdirSync(test.saveFolder)).toEqual(['a.mp4'])
  })

  it('names the files it could not read and still adds the others', async () => {
    const broken = video('broken.mp4', test.dir, 'broken')
    media.probe.mockImplementation(async (file) => (file === broken ? Promise.reject(new Error('no video found')) : INFO))
    mkdirSync(join(test.dir, 'folder.mp4'))
    const paths = [broken, video('notes.txt', test.dir), video('fine.mp4', test.dir), join(test.dir, 'folder.mp4'), join(test.dir, 'ghost.mp4')]
    await expect(test.library.import(paths)).rejects.toMatchObject({
      code: 'import_failed',
      message: '“broken.mp4”, “notes.txt” and “folder.mp4” could not be added: damaged, or not a video Clipline can read. ' +
        '“ghost.mp4” could not be copied to your clips folder. Check that the file and the folder can be opened, then try again. Everything else was added.',
    })
    expect(titles()).toEqual(['fine'])
    expect(readdirSync(test.saveFolder)).toEqual(['fine.mp4'])
  })
})

describe('looking through the clips folder', () => {
  it('adds the videos that are not in the library yet, from our own folders too', async () => {
    const known = await add('1.mp4')
    test.set({ organise: 'app' })
    const inApp = await test.library.add(video('2.mp4'), 'clip', { app: 'Hades' })
    test.set({ organise: 'none' })
    for (const folder of ['Hades', 'Family', '2026-11', '.hidden', join('Hades', 'deep')]) mkdirSync(join(test.saveFolder, folder), { recursive: true })
    const old = (name: string, folder = ''): string => video(name, join(test.saveFolder, folder), name, MINUTE)
    old('Clip 2026-12-01 10-00-00.mkv')
    old('from a phone.MOV')
    old('in hades.webm', 'Hades')
    old('november.m4v', '2026-11')
    old('private.mp4', 'Family')
    old('hidden.mp4', '.hidden')
    old('deep.mp4', join('Hades', 'deep'))
    old('song.mp3')
    old('empty.mp4')
    writeFileSync(join(test.saveFolder, 'empty.mp4'), '')
    video('being copied.mp4')
    if (process.platform !== 'win32') symlinkSync(join(test.saveFolder, 'Family'), join(test.saveFolder, '2026-10'))
    if (process.platform !== 'win32') symlinkSync(join(test.saveFolder, 'Family', 'private.mp4'), join(test.saveFolder, 'link.mp4'))

    expect(await Promise.all([test.library.rescan(), test.library.rescan()])).toEqual([4, 4])
    const found = test.library.list({}).filter(({ id }) => id !== known.id && id !== inApp.id)
    expect(found.map(({ title, kind }) => `${kind} ${title}`).sort()).toEqual([
      expect.stringMatching(/^clip Clip \d/), 'import from a phone', 'import in hades', 'import november',
    ])
    expect(await test.library.rescan()).toBe(0)
  })

  it('takes the folder for the program when clips are sorted that way', async () => {
    test.set({ organise: 'app' })
    mkdirSync(join(test.saveFolder, 'Hades II'))
    video('Clip 2026-12-01 10-00-00.mp4', join(test.saveFolder, 'Hades II'), 'x', MINUTE)
    expect(await test.library.rescan()).toBe(1)
    expect(test.library.list({})[0]).toMatchObject({ app: 'Hades II', title: expect.stringMatching(/^Hades II, /) })
  })

  it('leaves out what cannot be read or has no end yet', async () => {
    video('recording now.mkv', undefined, 'x', MINUTE)
    media.probe.mockResolvedValueOnce({ ...INFO, durationMs: 0 })
    expect(await test.library.rescan()).toBe(0)
    media.probe.mockRejectedValueOnce(new Error('no index'))
    expect(await test.library.rescan()).toBe(0)
    expect(readdirSync(test.thumbnailDir())).toEqual([])
    // The app was killed while recording: there will never be an end, but it can be watched.
    rmSync(join(test.saveFolder, 'recording now.mkv'))
    video('Recording from yesterday.mkv', undefined, 'x', 10 * MINUTE)
    media.probe.mockResolvedValueOnce({ ...INFO, durationMs: 0 })
    expect(await test.library.rescan()).toBe(1)
  })

  it('explains when the folder is not there', async () => {
    test.set({ saveFolder: join(test.dir, 'unplugged') })
    await expect(test.library.rescan()).rejects.toMatchObject({ name: 'AppError', code: 'folder_unreadable' })
  })
})

describe('finding a missing file again', () => {
  it('connects the clip to its new place and keeps the rest', async () => {
    const clip = await add('a.mp4', 'Goal')
    test.library.setFavourite(clip.id, true)
    rmSync(clip.filePath)
    const moved = video('elsewhere.mkv', test.dir, 'moved')
    media.probe.mockResolvedValueOnce({ ...INFO, codec: 'av1' })
    expect(await test.library.relocate(clip.id, moved)).toMatchObject({
      id: clip.id, title: 'Goal', favourite: true, filePath: moved, fileMissing: false, codec: 'av1', hasThumbnail: true, createdAt: clip.createdAt,
    })
    expect(existsSync(moved)).toBe(true)
  })

  it('refuses files that are not videos, not there, or belong to another clip', async () => {
    const [clip, other] = [await add('a.mp4'), await add('b.mp4')]
    const relocating = (path: string) => expect(test.library.relocate(clip.id, path)).rejects
    await relocating(other.filePath).toMatchObject({ code: 'already_in_library' })
    await relocating(video('notes.txt', test.dir)).toMatchObject({ code: 'unreadable' })
    await relocating(join(test.dir, 'ghost.mp4')).toMatchObject({ code: 'file_missing' })
    media.probe.mockRejectedValueOnce(new Error('no video found'))
    await relocating(video('broken.mp4', test.dir)).toMatchObject({ code: 'unreadable' })
    expect(test.library.get(clip.id)).toEqual(clip)
  })
})
