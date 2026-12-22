import { execFileSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import ffmpegStatic from 'ffmpeg-static'
import { describe, expect, it, vi } from 'vitest'
import { createMediaTools } from '../../src/main/library/media'
import { INFO, setUp } from './library-setup'

const test = setUp()
const { add, log, media, set, thumbnailDir, titles, video } = test
const at = (date: Date) => vi.useFakeTimers({ toFake: ['Date'], now: date })

describe('adding', () => {
  it('stores what it learns and names the clip after the local time', async () => {
    at(new Date(2026, 11, 21, 14, 31, 5))
    const seen = vi.fn()
    test.library.onUpserted(seen)
    const clip = await add('a.mp4')
    expect(clip).toEqual({
      id: clip.id, kind: 'clip', title: 'Clip 21 Dec, 14:31', filePath: join(test.saveFolder, 'Clip 2026-12-21 14-31-05.mp4'), hasThumbnail: true,
      createdAt: Date.now(), durationMs: 30_000, sizeBytes: 5, width: 1920, height: 1080, fps: 60, codec: 'h264', audioTracks: 1, app: null,
      markers: [], collectionIds: [], favourite: false, sourceClipId: null, fileMissing: false, black: false,
      upload: { state: 'none', progress: 0, error: null, messageUrl: null, uploadedAt: null, server: null },
    })
    expect(existsSync(clip.filePath)).toBe(true)
    expect(seen).toHaveBeenCalledExactlyOnceWith(clip)
    expect(test.library.list({})).toEqual([clip])
    expect(test.library.thumbnailPath(clip.id)).toBe(join(thumbnailDir(), `${clip.id}.jpg`))
  })

  it('uses the name of the program for every kind when it is known', async () => {
    at(new Date(2026, 11, 21, 14, 31, 5))
    set({ organise: 'app', fileName: '{app} {type} {time}' })
    const files = { clip: 'a.mp4', recording: 'b.mkv', screenshot: 'c.png' } as const
    for (const [kind, name] of Object.entries(files) as [keyof typeof files, string][]) {
      const saved = await test.library.add(video(name), kind, { app: 'Half-Life: Alyx' })
      expect(saved).toMatchObject({ kind, app: 'Half-Life: Alyx', title: 'Half-Life: Alyx, 21 Dec 14:31' })
    }
    expect(readdirSync(join(test.saveFolder, 'Half-Life Alyx')).sort()).toEqual([
      'Half-Life Alyx Clip 14-31-05.mp4', 'Half-Life Alyx Recording 14-31-05.mkv', 'Half-Life Alyx Screenshot 14-31-05.png',
    ])
    // Without a program there is no folder to put it in.
    expect((await add('d.mp4')).filePath).toBe(join(test.saveFolder, 'Clip 14-31-05.mp4'))
  })

  it('sorts into months and never overwrites anything', async () => {
    at(new Date(2026, 1, 3, 4, 5, 6))
    set({ organise: 'month' })
    const folder = join(test.saveFolder, '2026-02')
    mkdirSync(folder)
    video('Clip 2026-02-03 04-05-06.mp4', folder, 'something else')
    const saved = await Promise.all([add('a.mp4'), add('b.mp4'), add('c.mp4')])
    expect(saved.map((clip) => clip.filePath)).toEqual([2, 3, 4].map((copy) => join(folder, `Clip 2026-02-03 04-05-06 (${copy}).mp4`)))
    expect(readFileSync(join(folder, 'Clip 2026-02-03 04-05-06.mp4'), 'utf8')).toBe('something else')
    // A deleted file does not free its name while the clip is still in the library.
    rmSync(saved[0]!.filePath)
    expect((await add('d.mp4')).filePath).toBe(join(folder, 'Clip 2026-02-03 04-05-06 (5).mp4'))
  })

  it('keeps the name the engine gave when it is already right', async () => {
    for (const name of ['Clip 2026-12-21 15-08-37.mp4', 'Clip 2026-12-21 15-08-37 (2).mp4']) {
      expect((await add(name)).filePath).toBe(join(test.saveFolder, name))
    }
  })

  it('keeps a clip where it is when it cannot be moved', async () => {
    set({ organise: 'month' })
    // A file sits where the folder should be.
    writeFileSync(join(test.saveFolder, `${new Date().toISOString().slice(0, 7)}`), '')
    const clip = await add('a.mp4')
    expect(clip).toMatchObject({ filePath: join(test.saveFolder, 'a.mp4'), hasThumbnail: true })
    expect(existsSync(clip.filePath)).toBe(true)
    expect(log).toHaveBeenCalledWith('library', expect.stringContaining('could not move'), expect.anything())
  })

  it('returns the same clip when a file is added twice, even at the same moment', async () => {
    const file = video('a.mp4')
    const [first, second] = await Promise.all([test.library.add(file, 'clip'), test.library.add(file, 'clip')])
    const third = await test.library.add(join(test.saveFolder, 'x', '..', first.filePath.slice(test.saveFolder.length)), 'clip')
    expect([second.id, third.id]).toEqual([first.id, first.id])
    expect(test.library.list({})).toHaveLength(1)
  })

  it('keeps the clip when the thumbnail or the whole inspection fails', async () => {
    media.thumbnail.mockRejectedValueOnce(new Error('no picture'))
    const noPicture = await add('a.mp4')
    expect(noPicture).toMatchObject({ hasThumbnail: false, durationMs: 30_000 })
    expect(test.library.thumbnailPath(noPicture.id)).toBeNull()

    media.probe.mockRejectedValueOnce(new Error('unreadable'))
    expect(await add('b.mp4')).toMatchObject({ hasThumbnail: false, durationMs: 0, width: 0, codec: '', sizeBytes: 5 })
    expect(log).toHaveBeenCalledTimes(2)
  })

  it('asks the system for a picture when our own tool cannot make one', async () => {
    await test.library.close()
    const systemThumbnail = vi.fn(async (_file: string, output: string) => writeFileSync(output, 'jpeg'))
    test.open({ systemThumbnail })
    await add('a.mp4')
    expect(systemThumbnail).not.toHaveBeenCalled()
    media.thumbnail.mockRejectedValue(new Error('no HEVC'))
    const clip = await add('b.mp4')
    expect(clip).toMatchObject({ hasThumbnail: true, black: false })
    expect(systemThumbnail).toHaveBeenCalledExactlyOnceWith(clip.filePath, test.library.thumbnailPath(clip.id))
    systemThumbnail.mockRejectedValueOnce(new Error('neither'))
    expect(await add('c.mp4')).toMatchObject({ hasThumbnail: false })
  })

  it('remembers that a clip is black', async () => {
    media.thumbnail.mockResolvedValueOnce({ black: true })
    expect((await add('a.mp4')).black).toBe(true)
  })

  it('treats a screenshot as a picture without length, speed or sound', async () => {
    media.probe.mockResolvedValueOnce({ ...INFO, durationMs: 0, fps: 25, codec: 'png', audioTracks: 0 })
    const shot = await test.library.add(video('x.png'), 'screenshot')
    expect(shot).toMatchObject({ width: 1920, height: 1080, durationMs: 0, fps: 0, codec: '', audioTracks: 0, hasThumbnail: true })
    expect(shot.title).toMatch(/^Screenshot \d/)
    expect(shot.filePath).toMatch(/Screenshot [\d-]+ [\d-]+\.png$/)
  })

  it('refuses a file that is not there', async () => {
    await expect(test.library.add(join(test.saveFolder, 'ghost.mp4'), 'clip')).rejects.toMatchObject({ code: 'file_missing' })
    expect(test.library.list({})).toEqual([])
  })

  it('does not lose a clip that is still being inspected when the app quits', async () => {
    let finish = (): void => undefined
    media.probe.mockReturnValueOnce(new Promise((done) => (finish = () => done(INFO))))
    const adding = test.library.add(video('late.mp4'), 'clip', { title: 'Late', markers: [5] })
    await vi.waitFor(() => expect(media.probe).toHaveBeenCalled())
    await test.library.close()
    finish()
    await adding
    test.open()
    expect(test.library.list({})).toMatchObject([{ title: 'Late', markers: [5], fileMissing: false, durationMs: 0 }])
    // What was not known yet is found out now.
    await vi.waitFor(() => expect(test.library.list({})).toMatchObject([{ durationMs: 30_000, hasThumbnail: true }]))
  })
})

describe('keeping only the last seconds', () => {
  it('cuts first, then removes the longer file, and moves the markers along', async () => {
    media.probe.mockResolvedValueOnce({ ...INFO, durationMs: 60_000 }).mockResolvedValue({ ...INFO, durationMs: 15_500 })
    media.trim.mockImplementation(async (from, output) => {
      expect(existsSync(from)).toBe(true)
      writeFileSync(output, 'short')
    })
    const clip = await test.library.add(video('Clip 2026-12-21 15-08-37.mp4'), 'clip', { lastSec: 15, markers: [1000, 50_000] })
    expect(media.trim).toHaveBeenCalledExactlyOnceWith(join(test.saveFolder, 'Clip 2026-12-21 15-08-37.mp4'), expect.any(String), 45_000, 60_000)
    expect(clip).toMatchObject({ durationMs: 15_500, sizeBytes: 5, markers: [5500], filePath: join(test.saveFolder, 'Clip 2026-12-21 15-08-37.mp4') })
    expect(readdirSync(test.saveFolder)).toEqual(['Clip 2026-12-21 15-08-37.mp4'])
    expect(readFileSync(clip.filePath, 'utf8')).toBe('short')
  })

  it('keeps the whole clip when it is short enough or cannot be cut', async () => {
    expect(await test.library.add(video('a.mp4'), 'clip', { lastSec: 30 })).toMatchObject({ durationMs: 30_000 })
    expect(media.trim).not.toHaveBeenCalled()
    media.trim.mockRejectedValueOnce(new Error('disk full'))
    const whole = await test.library.add(video('b.mp4', undefined, 'whole clip'), 'clip', { lastSec: 15 })
    expect(readFileSync(whole.filePath, 'utf8')).toBe('whole clip')
    // Cut, but the result turns out to be unusable.
    media.probe.mockResolvedValueOnce(INFO).mockRejectedValueOnce(new Error('no video found'))
    const other = await test.library.add(video('c.mp4', undefined, 'whole clip'), 'clip', { lastSec: 15 })
    expect(readFileSync(other.filePath, 'utf8')).toBe('whole clip')
    expect(readdirSync(test.saveFolder)).toHaveLength(3)
  })

  it('loses nothing when the app closes in the middle of cutting', async () => {
    let finish = (): void => undefined
    media.trim.mockImplementation((_from, output) => new Promise((done) => (finish = () => done(writeFileSync(output, 'short')))))
    const file = video('a.mp4', undefined, 'whole clip')
    const adding = test.library.add(file, 'clip', { lastSec: 15 })
    await vi.waitFor(() => expect(media.trim).toHaveBeenCalled())
    await test.library.close()
    finish()
    await adding
    expect(readdirSync(test.saveFolder)).toEqual(['a.mp4'])
    test.open()
    expect(test.library.list({})).toMatchObject([{ filePath: file, fileMissing: false }])
  })
})

describe('listing', () => {
  it('is newest first and survives a restart', async () => {
    for (const name of ['one', 'two', 'three']) await add(`${name}.mp4`, name)
    await test.library.close()
    test.open()
    expect(titles()).toEqual(['three', 'two', 'one'])
  })

  it('searches titles and programs without caring about case, accents or special characters', async () => {
    await add('a.mp4', 'Épico 100% win')
    await add('b.mp4', 'Boss_fight')
    await add('c.mp4', 'Boss fight 1000')
    await test.library.add(video('d.mp4'), 'clip', { title: 'First try', app: 'Hollow Knight' })
    expect(titles({ search: ' ÉPICO ' })).toEqual(['Épico 100% win'])
    expect(titles({ search: 'epico' })).toEqual(['Épico 100% win'])
    expect(titles({ search: '100%' })).toEqual(['Épico 100% win'])
    expect(titles({ search: 's_f' })).toEqual(['Boss_fight'])
    expect(titles({ search: 'BOSS' })).toHaveLength(2)
    expect(titles({ search: 'hollow' })).toEqual(['First try'])
    expect(titles({ search: "'; DROP TABLE clips" })).toEqual([])
  })

  it('filters', async () => {
    const [none, failed, big, done] = [await add('1.mp4', 'none'), await add('2.mp4', 'failed'), await add('3.mp4', 'big'), await add('4.mp4', 'done')]
    await test.library.add(video('5.mp4'), 'recording', { title: 'recording' })
    await test.library.add(video('6.mp4'), 'trim', { title: 'trim', sourceClipId: none.id })
    await test.library.add(video('7.png'), 'screenshot', { title: 'screenshot' })
    test.library.setUpload(failed.id, { state: 'failed', error: 'rejected' })
    test.library.setUpload(big.id, { state: 'too_big' })
    test.library.setUpload(done.id, { state: 'uploaded' })
    test.library.setFavourite(done.id, true)
    expect(titles({ filter: 'not_uploaded' })).toEqual(['trim', 'failed', 'none'])
    expect(titles({ filter: 'too_big' })).toEqual(['big'])
    expect(titles({ filter: 'recordings' })).toEqual(['recording'])
    expect(titles({ filter: 'favourites' })).toEqual(['done'])
    expect(titles({ filter: 'all' })).toHaveLength(7)
    expect(titles({ filter: 'not_uploaded', search: 'NON' })).toEqual(['none'])
  })

  it('notices files that are deleted outside the app, and files that come back', async () => {
    const clip = await add('a.mp4')
    await add('b.mp4')
    const news = vi.fn()
    test.library.onUpserted(news)
    const missing = () => test.library.list({}).map((item) => item.fileMissing)
    rmSync(clip.filePath)
    await vi.waitFor(() => expect(missing()).toEqual([false, true]), { timeout: 4000 })
    expect(news).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ id: clip.id, fileMissing: true }))
    // Asking for one clip always looks at the disk.
    writeFileSync(clip.filePath, 'back')
    expect(test.library.get(clip.id)?.fileMissing).toBe(false)
    expect(news).toHaveBeenCalledTimes(2)
    expect(missing()).toEqual([false, false])
  })
})

describe('changing', () => {
  it('renames the title only', async () => {
    const clip = await add('a.mp4')
    expect(test.library.rename(clip.id, '  Best shot ')).toMatchObject({ title: 'Best shot', filePath: clip.filePath })
    expect(test.library.rename(clip.id, 'x'.repeat(120)).title).toHaveLength(120)
    for (const title of ['', '   ', 'x'.repeat(121)]) {
      expect(() => test.library.rename(clip.id, title)).toThrow(expect.objectContaining({ code: 'invalid_title' }))
    }
    expect(() => test.library.rename('nope', 'x')).toThrow(expect.objectContaining({ code: 'not_found' }))
    expect(existsSync(clip.filePath)).toBe(true)
  })

  it('keeps markers in order and inside the clip', async () => {
    const clip = await test.library.add(video('a.mp4'), 'recording', { markers: [1000, 2000] })
    expect(clip.markers).toEqual([1000, 2000])
    expect(test.library.setMarkers(clip.id, [9000.4, 30, 9000, -1, 40_000, NaN]).markers).toEqual([30, 9000])
    await test.library.close()
    test.open()
    expect(test.library.get(clip.id)?.markers).toEqual([30, 9000])
  })

  it('keeps upload progress in memory and upload results on disk', async () => {
    const clip = await add('a.mp4')
    test.library.setUpload(clip.id, { state: 'uploading', progress: 0 })
    const server = { id: '1', name: 'Friday Night Squad' }
    expect(test.library.setUpload(clip.id, { server }).upload).toMatchObject({ state: 'uploading', server })
    const other = new DatabaseSync(test.dbFile())
    const changes = (): unknown => other.prepare('PRAGMA data_version').get()
    const before = changes()
    expect(test.library.setUpload(clip.id, { progress: 0.4 }).upload).toMatchObject({ state: 'uploading', progress: 0.4 })
    expect(test.library.list({})[0]!.upload.progress).toBe(0.4)
    expect(changes()).toEqual(before)

    const link = 'https://discord.com/channels/1/2/3'
    const uploaded = test.library.setUpload(clip.id, { state: 'uploaded', messageUrl: link, uploadedAt: 5 })
    expect(uploaded.upload).toEqual({ state: 'uploaded', progress: 0, error: null, messageUrl: link, uploadedAt: 5, server })
    expect(changes()).not.toEqual(before)
    other.close()
    await test.library.close()
    test.open()
    expect(test.library.get(clip.id)?.upload).toEqual(uploaded.upload)
    expect(test.library.setUpload(clip.id, { server: null }).upload.server).toBeNull()
  })
})

describe('making new files from a clip', () => {
  it('picks a free name next to the source and tells where the new clip came from', async () => {
    const source = await test.library.add(video('a.mp4'), 'clip', { title: 'Goal', app: 'Hades' })
    const name = source.filePath.slice(0, -4)
    video(`${name} (edited).mp4`, '')
    const how = { kind: 'trim', label: 'edited', extension: 'mp4' } as const
    const write = async (output: string): Promise<void> => writeFileSync(output, 'new')
    const made = await Promise.all([test.library.create(source, how, write), test.library.create(source, how, write)])
    expect(made.map((clip) => clip.filePath)).toEqual([`${name} (edited) (2).mp4`, `${name} (edited) (3).mp4`])
    expect(made[0]).toMatchObject({ kind: 'trim', title: 'Goal (edited)', sourceClipId: source.id, app: 'Hades', sizeBytes: 3 })

    const picture = await test.library.create(source, { kind: 'screenshot', label: 'picture', extension: '.png' }, write)
    expect(picture).toMatchObject({ kind: 'screenshot', filePath: `${name} (picture).png`, durationMs: 0, codec: '' })
  })

  it('leaves nothing behind when it fails, and passes on why', async () => {
    const source = await add('a.mp4')
    const before = readdirSync(test.saveFolder)
    const failing = test.library.create(source, { kind: 'trim', label: 'edited', extension: 'mp4' }, async (output) => {
      writeFileSync(output, 'half')
      writeFileSync(`${output}.part`, 'half')
      throw new Error('cancelled')
    })
    await expect(failing).rejects.toThrow('cancelled')
    expect(readdirSync(test.saveFolder)).toEqual(before)
    expect(test.library.list({})).toHaveLength(1)
  })
})

describe('trim', () => {
  it('adds a new clip next to the original with the markers of that part', async () => {
    const clip = await test.library.add(video('a.mp4'), 'recording', { title: 'Goal', markers: [500, 3000, 9000] })
    media.probe.mockResolvedValueOnce({ ...INFO, durationMs: 4500 })
    const cut = await test.library.trim(clip.id, 1000, 5000)
    expect(cut).toMatchObject({ kind: 'trim', title: 'Goal (trimmed)', sourceClipId: clip.id, filePath: clip.filePath.replace('.mp4', ' (trimmed).mp4') })
    // It began half a second early, on a keyframe.
    expect(cut.markers).toEqual([0, 2500])
    await test.library.trim(clip.id, 2000, 30_100)
    expect(media.trim).toHaveBeenLastCalledWith(clip.filePath, clip.filePath.replace('.mp4', ' (trimmed) (2).mp4'), 2000, 30_000)
  })

  it('turns our own MKV recordings into MP4 and leaves imported kinds alone', async () => {
    const recording = await test.library.add(video('a.mkv'), 'recording')
    expect((await test.library.trim(recording.id, 0, 5000)).filePath).toMatch(/ \(trimmed\)\.mp4$/)
    const [imported] = await test.library.import([video('holiday.webm', test.dir, 'holiday')])
    expect((await test.library.trim(imported!.id, 0, 5000)).filePath).toMatch(/holiday \(trimmed\)\.webm$/)
  })

  it('keeps titles within the limit', async () => {
    const clip = await add('a.mp4', 'x'.repeat(120))
    const { title } = await test.library.trim(clip.id, 0, 5000)
    expect(title).toHaveLength(120)
    expect(title.endsWith(' (trimmed)')).toBe(true)
  })

  it('refuses ranges that are too short or outside the clip', async () => {
    const clip = await add('a.mp4')
    for (const [start, end] of [[0, 999], [5000, 4000], [-1, 5000], [0, 31_000], [29_500, 30_200], [NaN, 5000], [0, Infinity]] as const) {
      await expect(test.library.trim(clip.id, start, end)).rejects.toMatchObject({ code: 'invalid_range' })
    }
    expect(media.trim).not.toHaveBeenCalled()
  })

  it('explains a failure and adds nothing', async () => {
    const clip = await add('a.mp4')
    media.trim.mockRejectedValueOnce(new Error('exit code 1'))
    await expect(test.library.trim(clip.id, 0, 5000)).rejects.toMatchObject({ name: 'AppError', code: 'trim_failed' })
    rmSync(clip.filePath)
    await expect(test.library.trim(clip.id, 0, 5000)).rejects.toMatchObject({ code: 'file_missing' })
    expect(test.library.list({})).toHaveLength(1)
  })

  it.skipIf(process.platform === 'win32')('uses the save folder when the original folder cannot be written to', async () => {
    const clip = await add('Clip 2026-12-21 15-08-37.mp4')
    const newFolder = join(test.dir, 'new')
    mkdirSync(newFolder)
    set({ saveFolder: newFolder })
    chmodSync(test.saveFolder, 0o555)
    try {
      expect((await test.library.trim(clip.id, 0, 5000)).filePath).toBe(join(newFolder, 'Clip 2026-12-21 15-08-37 (trimmed).mp4'))
      chmodSync(newFolder, 0o555)
      await expect(test.library.trim(clip.id, 0, 5000)).rejects.toMatchObject({ code: 'folder_not_writable' })
    } finally {
      for (const folder of [newFolder, test.saveFolder]) chmodSync(folder, 0o755)
    }
  })
})

describe('a damaged library file', () => {
  /** Resolves once this many clips have been put back. */
  const rebuilt = (count: number) => vi.waitFor(() => expect(test.library.list({})).toHaveLength(count))

  it('is set aside, and what is in the save folder is listed again', async () => {
    await add('Clip 1.mp4')
    await test.library.close()
    writeFileSync(test.dbFile(), 'garbage '.repeat(2000))
    for (const name of readdirSync(test.saveFolder)) rmSync(join(test.saveFolder, name))
    for (const name of ['Clip 1.mp4', 'Recording 2.mp4', 'Clip 1 (trim).mp4', 'Screenshot 3.png', 'holiday.mov', '._Clip 1.mp4', 'notes.txt', 'cover.png']) video(name)
    for (const folder of ['other', '2026-11']) {
      mkdirSync(join(test.saveFolder, folder))
      video(`inside ${folder}.mp4`, join(test.saveFolder, folder))
    }
    utimesSync(join(test.saveFolder, 'Clip 1.mp4'), new Date(2026, 0, 2, 3, 4), new Date(2026, 0, 2, 3, 4))

    test.open()
    await rebuilt(6)
    expect(existsSync(`${test.dbFile()}.bad`)).toBe(true)
    expect(Object.fromEntries(test.library.list({}).map((clip) => [clip.filePath.slice(test.saveFolder.length + 1).replace('\\', '/'), clip.kind]))).toEqual({
      'Clip 1.mp4': 'clip', 'Recording 2.mp4': 'recording', 'Clip 1 (trim).mp4': 'trim', 'Screenshot 3.png': 'screenshot', 'holiday.mov': 'import',
      '2026-11/inside 2026-11.mp4': 'import',
    })
    expect(test.library.list({}).at(-1)).toMatchObject({ kind: 'clip', title: 'Clip 2 Jan, 03:04', hasThumbnail: true })

    await test.library.close()
    test.open()
    expect(test.library.list({})).toHaveLength(6)
  })

  it('is noticed when only the inside is damaged', async () => {
    for (let index = 0; index < 40; index++) await add(`${index}.mp4`, 'x'.repeat(100))
    await test.library.close()
    const bytes = readFileSync(test.dbFile())
    bytes.fill(0xff, 4096 * 2, 4096 * 4)
    writeFileSync(test.dbFile(), bytes)
    test.open()
    await rebuilt(40)
    expect(existsSync(`${test.dbFile()}.bad`)).toBe(true)
  })

  it('is not confused with one from a newer version', async () => {
    await test.library.close()
    const db = new DatabaseSync(test.dbFile())
    db.exec('PRAGMA user_version = 99')
    db.close()
    expect(() => test.open()).toThrow(expect.objectContaining({ code: 'library_too_new' }))
    expect(existsSync(`${test.dbFile()}.bad`)).toBe(false)
  })
})

it('does not import other videos on first use', async () => {
  await test.library.close()
  rmSync(join(test.dir, 'data'), { recursive: true })
  video('holiday.mp4')
  test.open()
  await new Promise((done) => setTimeout(done, 20))
  expect(test.library.list({})).toEqual([])
})

it('works end to end with the real ffmpeg', async () => {
  const ffmpeg = ffmpegStatic as unknown as string
  const make = (name: string, ...args: string[]): string => {
    execFileSync(ffmpeg, ['-v', 'error', ...args, join(test.saveFolder, name)])
    return join(test.saveFolder, name)
  }
  const recorded = ['-f', 'lavfi', '-i', 'testsrc2=s=320x180:r=30', '-f', 'lavfi', '-i', 'sine', '-t', '8', '-c:v', 'libx264', '-preset', 'ultrafast', '-g', '30', '-pix_fmt', 'yuv420p', '-c:a', 'aac']
  await test.library.close()
  test.open({ media: createMediaTools({ ffmpegPath: process.env['CLIPLINE_TEST_FFMPEG'] ?? ffmpeg, log }) })

  const clip = await test.library.add(make('Clip 2026-12-21 15-08-37.mp4', ...recorded), 'clip', { lastSec: 4 })
  expect(clip).toMatchObject({ width: 320, height: 180, fps: 30, codec: 'h264', audioTracks: 1, hasThumbnail: true, black: false })
  expect(Math.abs(clip.durationMs - 4000)).toBeLessThan(150)
  const cut = await test.library.trim(clip.id, 1000, 3000)
  expect(Math.abs(cut.durationMs - 2000)).toBeLessThan(150)
  expect(cut.hasThumbnail && existsSync(test.library.thumbnailPath(cut.id)!)).toBe(true)

  const recording = await test.library.add(make('Recording 2026-12-21 16-00-00.mkv', ...recorded), 'recording')
  expect(Math.abs((await test.library.trim(recording.id, 1100, 3000)).durationMs - 2000)).toBeLessThan(150)
  const shot = await test.library.add(make('Screenshot 2026-12-21 17-00-00.png', '-f', 'lavfi', '-i', 'color=black:s=640x360', '-frames:v', '1'), 'screenshot')
  expect(shot).toMatchObject({ width: 640, height: 360, durationMs: 0, fps: 0, codec: '', hasThumbnail: true, black: true })
  expect(readdirSync(test.saveFolder).sort()).toEqual([
    'Clip 2026-12-21 15-08-37 (trimmed).mp4', 'Clip 2026-12-21 15-08-37.mp4',
    'Recording 2026-12-21 16-00-00 (trimmed).mp4', 'Recording 2026-12-21 16-00-00.mkv', 'Screenshot 2026-12-21 17-00-00.png',
  ])
})
