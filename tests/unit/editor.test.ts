import { execFileSync, spawnSync } from 'node:child_process'
import { deflateSync } from 'node:zlib'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import ffmpegStatic from 'ffmpeg-static'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import type { Clip, Edit, ExportOptions } from '@shared/types'
import type { Editor } from '../../src/main/contracts'
import { createEditor } from '../../src/main/library/editor'
import { createMediaTools } from '../../src/main/library/media'

const tested = ffmpegStatic as unknown as string
const bundled = join(import.meta.dirname, '../../vendor/engine', `${process.platform}-${process.arch}`, 'obs-studio-node', ...(process.platform === 'darwin' ? ['Frameworks', 'ffmpeg'] : ['ffmpeg.exe']))
const programs = [{ name: 'ffmpeg-static', ffmpegPath: tested }, ...(existsSync(bundled) ? [{ name: 'the bundled ffmpeg', ffmpegPath: bundled }] : [])]

const log = vi.fn()
let dir: string
const at = (name: string): string => join(dir, name)
const make = (...args: string[]): Buffer => execFileSync(tested, ['-v', 'error', '-nostdin', '-y', ...args], { maxBuffer: 1e9 })
const encode = ['-c:v', 'libx264', '-preset', 'ultrafast', '-g', '30', '-pix_fmt', 'yuv420p', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-color_range', 'tv']

/* ---------- Looking at results ---------- */

/** The folder has a % in its name, which stands for a number when ffmpeg opens pictures. */
const open = (file: string): string[] => [...(/\.(png|jpg)$/.test(file) ? ['-pattern_type', 'none'] : []), '-i', file]
const printed = (file: string): string => spawnSync(tested, ['-hide_banner', ...open(file)], { encoding: 'utf8' }).stderr
function look(file: string) {
  const text = printed(file)
  const [, h, m, s] = /Duration: (\d+):(\d+):([\d.]+)/.exec(text) ?? []
  const [, width, height] = /Video: .*?, (\d+)x(\d+)[ ,]/.exec(text) ?? []
  return {
    text,
    seconds: Number(h) * 3600 + Number(m) * 60 + Number(s),
    width: Number(width), height: Number(height),
    fps: Number(/, ([\d.]+) fps/.exec(text)?.[1]),
    sounds: text.match(/: Audio: /g)?.length ?? 0,
  }
}
/** Colour of one point, 0..1 from the left and top. */
function pixel(file: string, second: number, x = 0.5, y = 0.5): [number, number, number] {
  return [...make('-ss', String(second), ...open(file), '-frames:v', '1', '-vf', `crop=2:2:x=iw*${x}-1:y=ih*${y}-1`, '-pix_fmt', 'rgb24', '-f', 'rawvideo', '-').subarray(0, 3)] as [number, number, number]
}
const COLOURS = { red: [255, 0, 0], lime: [0, 255, 0], blue: [0, 0, 255], white: [255, 255, 255], yellow: [255, 255, 0], black: [0, 0, 0], magenta: [255, 0, 255] } as const
type Colour = keyof typeof COLOURS
/** The nearest of the colours above. */
function colour(file: string, second: number, x?: number, y?: number): Colour {
  const seen = pixel(file, second, x, y)
  const distance = (name: Colour): number => COLOURS[name].reduce<number>((sum, value, index) => sum + Math.abs(value - seen[index]!), 0)
  const nearest = (Object.keys(COLOURS) as Colour[]).sort((a, b) => distance(a) - distance(b))[0]!
  expect(distance(nearest), `${file} at ${second}: ${seen}`).toBeLessThan(90)
  return nearest
}
/** Loudness of one tone in dB. */
function tone(file: string, hertz: number, from = 0, length = 100): number {
  const { stderr } = spawnSync(tested, ['-hide_banner', '-ss', String(from), '-t', String(length), '-i', file, '-af', `bandpass=f=${hertz}:width_type=h:w=40,bandpass=f=${hertz}:width_type=h:w=40,volumedetect`, '-vn', '-f', 'null', '-'], { encoding: 'utf8' })
  return Number(/mean_volume: (-?[\d.]+|-inf) dB/.exec(stderr)?.[1]?.replace('-inf', '-99'))
}
const size = (file: string): number => statSync(file).size

/** A see-through picture with a filled box in its top left quarter. */
function overlayPng(): string {
  make('-f', 'lavfi', '-i', 'color=0x00000000:s=400x400,format=rgba', '-f', 'lavfi', '-i', 'color=magenta:s=200x200,format=rgba', '-filter_complex', '[0][1]overlay=format=rgb', '-frames:v', '1', at('overlay.png'))
  return `data:image/png;base64,${readFileSync(at('overlay.png')).toString('base64')}`
}

/* ---------- Clips ---------- */

function clipOf(name: string, more: Partial<Clip> = {}): Clip {
  const info = existsSync(at(name)) ? look(at(name)) : { seconds: 6, width: 0, height: 0, fps: 0, sounds: 0 }
  return {
    id: name, kind: 'clip', title: name, filePath: at(name), hasThumbnail: false, createdAt: 0, durationMs: Math.round(info.seconds * 1000),
    sizeBytes: 0, width: info.width, height: info.height, fps: info.fps, codec: 'h264', audioTracks: info.sounds, app: null, markers: [], collectionIds: [],
    favourite: false, sourceClipId: null, fileMissing: false, black: false,
    upload: { state: 'none', progress: 0, error: null, messageUrl: null, uploadedAt: null, server: null }, ...more,
  }
}
const same: Edit = { parts: [{ startMs: 0, endMs: 6000 }], speed: 1, volumes: [], crop: null, overlay: null }
const mp4: Omit<ExportOptions, 'to'> = { format: 'mp4', maxBytes: null, maxHeight: null, fps: null }
const parts = (...list: [number, number][]): Edit['parts'] => list.map(([startMs, endMs]) => ({ startMs, endMs }))

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), `clipline editor, it's [100%] `))
  mkdirSync(at('out'))
  mkdirSync(at('temp'))
  for (const name of ['TMPDIR', 'TEMP', 'TMP']) vi.stubEnv(name, at('temp'))
  // One colour a second; every sound track has its own tone.
  const seconds = ['red', 'lime', 'blue', 'white', 'yellow', 'black']
  make(
    ...seconds.flatMap((name) => ['-f', 'lavfi', '-i', `color=${name}:s=640x360:r=30:d=1`]),
    ...[1000, 300, 3000].flatMap((hertz) => ['-f', 'lavfi', '-i', `sine=f=${hertz}:r=48000:d=6`]),
    '-filter_complex', `${seconds.map((_, index) => `[${index}]`).join('')}concat=n=6[v]`, '-map', '[v]', '-map', '6', '-map', '7', '-map', '8',
    ...encode, '-c:a', 'aac', at('colours.mp4'),
  )
  make('-f', 'lavfi', '-i', 'color=red:s=640x360:r=30:d=2', '-f', 'lavfi', '-i', 'color=blue:s=320x360:r=30:d=2', '-filter_complex', '[0][1]overlay=x=320', ...encode, at('halves.mp4'))
  // Hard to compress, with sound.
  make('-f', 'lavfi', '-i', 'testsrc2=s=1280x720:r=60:d=6', '-f', 'lavfi', '-i', 'anoisesrc=r=48000:d=6:a=0.2', '-vf', 'noise=alls=25:allf=t', ...encode, '-crf', '20', '-c:a', 'aac', at('busy.mp4'))
  make('-f', 'lavfi', '-i', 'color=lime:s=360x640:r=60:d=2', '-f', 'lavfi', '-i', 'sine=f=300:r=44100:d=2', ...encode, '-ac', '1', '-c:a', 'aac', at('upright.mp4'))
  make('-f', 'lavfi', '-i', 'color=white:s=320x180:r=30:d=2', '-c:v', 'libx265', '-x265-params', 'log-level=error', '-pix_fmt', 'yuv420p', at('hevc.mp4'))
  // Every picture is a little brighter than the one before.
  make('-f', 'lavfi', '-i', 'color=black:s=320x180:r=30:d=2', '-vf', `geq=lum='16+N*3':cb=128:cr=128`, ...encode, '-crf', '5', at('counting.mp4'))
  // As phones and other recorders write them: lying down, or without saying which kind of colours they use.
  make('-display_rotation', '90', '-i', at('halves.mp4'), '-c', 'copy', at('turned.mp4'))
  make('-f', 'lavfi', '-i', 'color=0xC83218:s=1280x720:r=30:d=1', '-vf', 'scale=out_color_matrix=bt709,format=yuv420p,setparams=colorspace=unknown', '-c:v', 'libx264', '-crf', '1', at('untold.mp4'))
  writeFileSync(at('broken.mp4'), 'this is not a video')
}, 60_000)
afterAll(() => {
  vi.unstubAllEnvs()
  rmSync(dir, { recursive: true, force: true })
})

describe.each(programs)('with $name', ({ ffmpegPath }) => {
  let number = 0
  const editors: Editor[] = []
  const create = (path = ffmpegPath): Editor => {
    const editor = createEditor({ ffmpegPath: path, media: createMediaTools({ ffmpegPath: path, log }), log })
    editors.push(editor)
    return editor
  }
  const editor = create()
  const result = (extension = 'mp4'): string => at(`out/${ffmpegPath === tested ? 'a' : 'b'}${number++}.${extension}`)
  async function exported(clip: Clip, edit: Partial<Edit>, options: Partial<typeof mp4> = {}): Promise<string> {
    const output = result(options.format)
    await editor.export(output, clip, { ...same, parts: parts([0, clip.durationMs]), ...edit }, { ...mp4, ...options }, output)
    return output
  }
  const failure = (work: Promise<unknown>): Promise<{ code?: string; message: string }> => work.then(() => ({ message: 'it worked' }), (error: Error) => error)
  const unfinished = (): string[] => [...readdirSync(at('out')).filter((name) => name.endsWith('.part')), ...readdirSync(at('temp'))]
  afterEach(() => {
    log.mockClear()
    expect(unfinished()).toEqual([])
  })

  it('cuts out the middle and changes the order, with the sound in step', async () => {
    const file = await exported(clipOf('colours.mp4'), { parts: parts([4000, 5000], [0, 1500], [2500, 3000]) })
    const { seconds, width, height, sounds, text } = look(file)
    expect(seconds).toBeCloseTo(3, 1)
    expect([width, height, sounds]).toEqual([640, 360, 1])
    expect(text).toMatch(/h264 \(High\).*yuv420p/)
    expect(text).toMatch(/aac.*48000 Hz, stereo/)
    expect([0.05, 0.95, 1.05, 1.95, 2.05, 2.45, 2.55, 2.95].map((second) => colour(file, second))).toEqual(['yellow', 'yellow', 'red', 'red', 'lime', 'lime', 'blue', 'blue'])
    // The index comes first, so that it plays while it loads.
    const bytes = readFileSync(file)
    expect(bytes.indexOf('moov')).toBeLessThan(bytes.indexOf('mdat'))
  })

  it('keeps many short parts exactly as long as asked', async () => {
    const file = await exported(clipOf('colours.mp4'), { parts: Array.from({ length: 40 }, (_, index) => ({ startMs: index * 145, endMs: index * 145 + 100 })) })
    expect(look(file).seconds).toBeCloseTo(4, 1)
    const mixed = await exported(clipOf('colours.mp4'), { parts: Array.from({ length: 20 }, (_, index) => ({ startMs: 5700 - index * 290, endMs: 5900 - index * 290 })) })
    expect(look(mixed).seconds).toBeCloseTo(4, 1)
    expect(colour(mixed, 0.1)).toBe('black')
    expect(colour(mixed, 3.9)).toBe('red')
  })

  it.each([0.25, 0.5, 1.5, 4])('plays at speed %d with the same pitch', async (speed) => {
    const file = await exported(clipOf('colours.mp4'), { speed })
    expect(Math.abs(look(file).seconds - 6 / speed)).toBeLessThan(0.1)
    expect(colour(file, 2.5 / speed)).toBe('blue')
    expect(colour(file, 4.5 / speed)).toBe('yellow')
    expect(look(file).fps).toBe(30)
    expect(tone(file, 1000)).toBeGreaterThan(-30)
    expect(tone(file, 1000 * speed)).toBeLessThan(speed === 1 ? 0 : -40)
  })

  it('uses the mix unless another track was changed', async () => {
    const clip = clipOf('colours.mp4')
    const original = await exported(clip, { volumes: [1, 1, 1], speed: 2 })
    expect(tone(original, 1000)).toBeGreaterThan(-30)
    expect(tone(original, 300)).toBeLessThan(-50)

    const louder = await exported(clip, { volumes: [2, 1, 1] })
    expect(tone(louder, 1000) - tone(at('colours.mp4'), 1000)).toBeCloseTo(6, 0)

    const noMic = await exported(clip, { volumes: [1, 0.5, 0] })
    expect(tone(noMic, 1000)).toBeLessThan(-50)
    expect(tone(noMic, 3000)).toBeLessThan(-50)
    expect(tone(noMic, 300) - tone(original, 1000)).toBeCloseTo(-6, 0)
    expect(look(noMic).sounds).toBe(1)

    // Nobody knows what the tracks of a file from elsewhere hold.
    const imported = await exported({ ...clip, kind: 'import' }, { volumes: [0.5] })
    expect(tone(imported, 1000)).toBeGreaterThan(-40)
    const silent = await exported(clip, { volumes: [0, 1, 1] })
    expect(look(silent).sounds).toBe(1)
    expect(tone(silent, 1000)).toBeLessThan(-80)
  })

  it.each([['9:16', 202, 360], ['1:1', 360, 360], ['4:5', 288, 360]] as const)('cuts to %s around the chosen point', async (aspect, width, height) => {
    const left = await exported(clipOf('halves.mp4'), { crop: { aspect, x: 0.1, y: 0.5 } })
    expect(look(left)).toMatchObject({ width, height, sounds: 0 })
    expect([colour(left, 1, 0.02), colour(left, 1, 0.98)]).toEqual(['red', aspect === '1:1' ? 'blue' : 'red'])
    const middle = await exported(clipOf('halves.mp4'), { crop: { aspect, x: 0.5, y: 0 } })
    expect([colour(middle, 1, 0.1), colour(middle, 1, 0.9)]).toEqual(['red', 'blue'])
  })

  it('lays the text over the finished picture', async () => {
    const file = await exported(clipOf('halves.mp4'), { overlay: overlayPng(), crop: { aspect: '1:1', x: 1, y: 0.5 } })
    expect(look(file)).toMatchObject({ width: 360, height: 360 })
    expect([colour(file, 0, 0.1, 0.1), colour(file, 1.9, 0.45, 0.45), colour(file, 1.9, 0.55, 0.45), colour(file, 1.9, 0.45, 0.55)]).toEqual(['magenta', 'magenta', 'blue', 'blue'])
  })

  it('understands clips that were filmed upright', async () => {
    const file = await exported(clipOf('turned.mp4'), { crop: { aspect: '1:1', x: 0.5, y: 0 } })
    expect(look(file)).toMatchObject({ width: 360, height: 360 })
    expect(new Set([colour(file, 1, 0.1, 0.1), colour(file, 1, 0.9, 0.1), colour(file, 1, 0.5, 0.95)])).toEqual(new Set(['red', 'blue']))
  })

  it('keeps the colours when the file does not say how they are stored', async () => {
    const stored = (file: string): string => make('-i', file, '-frames:v', '1', '-vf', 'crop=2:2:iw-10:ih-10', '-pix_fmt', 'yuv420p', '-f', 'rawvideo', '-').toString('hex')
    const file = await exported(clipOf('untold.mp4'), { overlay: overlayPng() })
    expect(stored(file)).toBe(stored(at('untold.mp4')))
    const picture = result('png')
    await editor.frame(clipOf('untold.mp4'), 500, picture)
    // What is stored (83, 101, 194), read as HD video. Read as older video, red would be 183.
    pixel(picture, 0).forEach((value, index) => expect(Math.abs(value - [196, 49, 21][index]!)).toBeLessThan(4))
  })

  it('makes the picture and the number of pictures smaller', async () => {
    const file = await exported(clipOf('busy.mp4'), { parts: parts([0, 1000]) }, { maxHeight: 360, fps: 30 })
    expect(look(file)).toMatchObject({ width: 640, height: 360, fps: 30 })
    // Never larger than the original.
    expect(look(await exported(clipOf('halves.mp4'), { speed: 2 }, { maxHeight: 1080, fps: 60 }))).toMatchObject({ width: 640, height: 360, fps: 30 })
  })

  it('only copies when nothing but the length changes', async () => {
    const file = await exported(clipOf('colours.mp4'), { parts: parts([1000, 2000], [2000, 3000]), volumes: [1, 1, 1], crop: { aspect: '16:9', x: 0, y: 0 } }, { maxHeight: 1080, fps: 60, maxBytes: 5e6 })
    expect(look(file)).toMatchObject({ sounds: 3, width: 640 })
    expect(look(file).seconds).toBeCloseTo(2, 1)
    expect([colour(file, 0.1), colour(file, 1.9)]).toEqual(['lime', 'blue'])
  })

  it.each([2_600_000, 900_000, 300_000])('stays under %d bytes and close to it', async (maxBytes) => {
    const file = await exported(clipOf('busy.mp4'), {}, { maxBytes })
    expect(size(file)).toBeLessThanOrEqual(maxBytes)
    expect(size(file)).toBeGreaterThan(maxBytes * 0.7)
    expect(look(file).seconds).toBeCloseTo(6, 1)
    expect(look(file).height).toBe(maxBytes > 2e6 ? 720 : maxBytes > 5e5 ? 480 : 480)
  })

  it('shrinks a whole clip, or says that it cannot', async () => {
    const output = result()
    await editor.shrink('s', clipOf('busy.mp4'), 1_500_000, output)
    expect(size(output)).toBeLessThanOrEqual(1_500_000)
    expect(look(output)).toMatchObject({ sounds: 1 })
    expect(await failure(editor.shrink('s', clipOf('busy.mp4'), 150_000, result()))).toMatchObject({ code: 'too_long' })
  })

  it('makes GIFs, as small as asked', async () => {
    const file = await exported(clipOf('colours.mp4'), { overlay: overlayPng() }, { format: 'gif' })
    expect(readFileSync(file).toString('latin1', 0, 6)).toBe('GIF89a')
    expect(look(file)).toMatchObject({ width: 640, height: 360 })
    expect(look(file).seconds).toBeCloseTo(6, 0)
    expect([colour(file, 2.5, 0.8, 0.8), colour(file, 2.5, 0.1, 0.1)]).toEqual(['blue', 'magenta'])

    const free = await exported(clipOf('busy.mp4'), { parts: parts([0, 2000]) }, { format: 'gif' })
    expect(look(free)).toMatchObject({ width: 854, height: 480 })
    expect(look(free).fps).toBeCloseTo(15, 0)
    const small = await exported(clipOf('busy.mp4'), { parts: parts([0, 2000]) }, { format: 'gif', maxBytes: Math.round(size(free) / 3) })
    expect(size(small)).toBeLessThanOrEqual(size(free) / 3)
    expect(look(small).height).toBeLessThan(480)
    expect(await failure(exported(clipOf('busy.mp4'), {}, { format: 'gif', maxBytes: 20_000 }))).toMatchObject({ code: 'too_long' })
  })

  it('saves only the sound', async () => {
    const file = await exported(clipOf('colours.mp4'), { parts: parts([0, 1000], [3000, 5000]), speed: 1.5 }, { format: 'mp3', maxBytes: 30_000 })
    expect(look(file).text).toMatch(/Input #0, mp3[\s\S]*Audio: mp3/)
    expect(look(file).seconds).toBeCloseTo(2, 0)
    expect(size(file)).toBeLessThanOrEqual(30_000)
    expect(tone(file, 1000)).toBeGreaterThan(-30)
    expect(await failure(exported(clipOf('halves.mp4'), {}, { format: 'mp3' }))).toMatchObject({ code: 'no_sound' })
  })

  it('joins clips of every size, with and without sound', async () => {
    const output = result()
    await editor.combine('c', [clipOf('halves.mp4'), clipOf('upright.mp4'), clipOf('colours.mp4', { kind: 'import' })], output)
    const { seconds, width, height, fps, sounds } = look(output)
    expect({ width, height, fps, sounds }).toEqual({ width: 640, height: 360, fps: 60, sounds: 1 })
    expect(seconds).toBeCloseTo(10, 1)
    expect([colour(output, 1, 0.1), colour(output, 3, 0.5), colour(output, 3, 0.1), colour(output, 4.5), colour(output, 6.5)]).toEqual(['red', 'lime', 'black', 'red', 'blue'])
    expect(tone(output, 300, 0, 1.8)).toBeLessThan(-60)
    // One channel becomes two of the same loudness.
    expect(tone(output, 300, 2.1, 1.8)).toBeGreaterThan(-25)
    expect(tone(output, 1000, 4.2, 5)).toBeGreaterThan(-25)

    const quiet = result()
    await editor.combine('c', [clipOf('halves.mp4'), clipOf('counting.mp4')], quiet)
    expect(look(quiet).sounds).toBe(0)
    expect(await failure(editor.combine('c', [clipOf('halves.mp4')], quiet))).toMatchObject({ code: 'invalid_edit' })
  })

  it('saves the picture that is on screen at that moment', async () => {
    const clip = clipOf('counting.mp4')
    const all = make('-i', clip.filePath, '-vf', 'crop=2:2', '-pix_fmt', 'rgb24', '-f', 'rawvideo', '-')
    const levels = Array.from({ length: 60 }, (_, index) => all[index * 12]!)
    expect(new Set(levels).size).toBe(60)
    for (const [ms, picture] of [[0, 0], [1000, 30], [1032, 30], [1034, 31], [1999, 59], [2000, 59], [9000, 59]] as const) {
      const file = result('png')
      await editor.frame(clip, ms, file)
      expect(look(file)).toMatchObject({ width: 320, height: 180 })
      expect(levels.indexOf(pixel(file, 0)[0]), `at ${ms}`).toBe(picture)
    }
    const jpeg = result('jpg')
    await editor.frame(clip, 1000, jpeg)
    expect(readFileSync(jpeg).subarray(0, 2).toString('hex')).toBe('ffd8')
    expect(await failure(editor.frame(clip, NaN, jpeg))).toMatchObject({ code: 'invalid_edit' })
  })

  it('can only shorten HEVC', async () => {
    const clip = clipOf('hevc.mp4', { codec: 'hevc' })
    const refused = { code: 'cannot_edit', message: expect.stringContaining('H.264') }
    expect(await failure(exported(clip, { speed: 2 }))).toMatchObject(refused)
    expect(await failure(exported(clip, {}, { format: 'gif' }))).toMatchObject(refused)
    expect(await failure(exported(clip, {}, { maxBytes: 500 }))).toMatchObject(refused)
    expect(await failure(editor.combine('h', [clipOf('halves.mp4'), clip], result()))).toMatchObject({ code: 'cannot_edit', message: expect.stringContaining('hevc.mp4') })
    expect(await failure(editor.frame(clip, 0, result('png')))).toMatchObject(refused)
    expect(look(await exported(clip, { parts: parts([0, 1000]) })).text).toMatch(/Video: hevc/)
  })

  it('reports progress that only ever grows', async () => {
    const seen: number[] = []
    const stop = editor.onProgress(({ jobId, progress }) => jobId === 'p' && seen.push(progress))
    await editor.export('p', clipOf('busy.mp4'), same, { ...mp4, maxBytes: 1_500_000 }, result())
    stop()
    expect(seen.length).toBeGreaterThan(3)
    expect(seen).toEqual([...seen].sort((a, b) => a - b))
    expect(seen.at(-1)).toBe(1)
    expect(Math.min(...seen)).toBeGreaterThanOrEqual(0)
  })

  it('stops at once when cancelled, also while waiting', async () => {
    const own = create()
    const outputs = [result(), result(), result()]
    const begun = new Set<string>()
    own.onProgress(({ jobId }) => begun.add(jobId))
    const slow = { ...same, speed: 0.25 }
    const jobs = outputs.map((output) => failure(own.export(output, clipOf('busy.mp4'), slow, mp4, output)))
    expect(await failure(own.export(outputs[0]!, clipOf('busy.mp4'), slow, mp4, result()))).toMatchObject({ code: 'already_running' })
    await vi.waitFor(() => expect(begun.size).toBe(2), 10_000)
    const [first, second] = [...begun] as [string, string]
    const third = outputs.find((output) => !begun.has(output))!
    const cancelled = (output: string) => expect(jobs[outputs.indexOf(output)]).resolves.toMatchObject({ code: 'cancelled' })
    own.cancel(third)
    await cancelled(third)
    own.cancel(first)
    await cancelled(first)
    own.dispose()
    expect(unfinished()).toEqual([])
    await cancelled(second)
    expect(outputs.some(existsSync)).toBe(false)
    own.cancel('nothing like that')
    expect(await failure(own.export('late', clipOf('busy.mp4'), slow, mp4, result()))).toMatchObject({ code: 'cancelled' })
  })

  it('cancels a copy too', async () => {
    let finish = (): void => undefined
    let written = false
    const trim = async (_: string, output: string): Promise<void> => {
      await new Promise<void>((resolve) => (finish = resolve))
      writeFileSync(output, 'late')
      written = true
    }
    const own = createEditor({ ffmpegPath, media: { ...createMediaTools({ ffmpegPath, log }), trim }, log })
    const output = result()
    const job = failure(own.export('t', clipOf('halves.mp4'), { ...same, parts: parts([0, 2000]) }, mp4, output))
    await new Promise((resolve) => setTimeout(resolve, 500))
    own.cancel('t')
    expect(await job).toMatchObject({ code: 'cancelled' })
    finish()
    await vi.waitFor(() => expect(written && !existsSync(`${output}.part`)).toBe(true))
    expect(existsSync(output)).toBe(false)
  })

  it('explains what is wrong with files', async () => {
    const clip = clipOf('halves.mp4')
    expect(await failure(exported(clipOf('missing.mp4'), {}))).toMatchObject({ code: 'file_missing' })
    expect(await failure(exported(clipOf('broken.mp4', { durationMs: 1000 }), {}))).toMatchObject({ code: 'cannot_read' })
    expect(await failure(editor.frame(clipOf('broken.mp4'), 0, result('png')))).toMatchObject({ code: 'cannot_read' })
    expect(await failure(editor.export('n', clip, { ...same, parts: parts([0, 1000]), speed: 2 }, mp4, at('no such folder/x.mp4')))).toMatchObject({ code: 'folder_not_writable' })
    expect(await failure(editor.export('n', clip, { ...same, parts: parts([0, 1000]) }, mp4, clip.filePath))).toMatchObject({ code: 'same_file' })
    expect(await failure(create(at('no-such-program')).export('n', clip, same, mp4, result()))).toMatchObject({ code: 'edit_failed' })
    expect(await failure(editor.export('n', clipOf('halves.mp4', { kind: 'screenshot' }), same, mp4, result()))).toMatchObject({ code: 'cannot_edit' })
  })

  it('never touches the original and replaces what was at the chosen place', async () => {
    copyFileSync(at('halves.mp4'), at('keep.mp4'))
    const output = result()
    writeFileSync(output, 'older file')
    await editor.export('r', clipOf('keep.mp4'), { ...same, parts: parts([0, 2000]), speed: 2 }, mp4, output)
    expect(look(output).seconds).toBeCloseTo(1, 1)
    expect(readFileSync(at('keep.mp4')).equals(readFileSync(at('halves.mp4')))).toBe(true)
  })
})

/** Only as much of a PNG as is needed to claim a size. */
function hugePng(): string {
  const header = Buffer.from('89504e470d0a1a0a0000000d49484452000186a0000186a00806000000', 'hex')
  return `data:image/png;base64,${Buffer.concat([header, deflateSync(Buffer.alloc(100))]).toString('base64')}`
}

describe('what the interface sends', () => {
  const text = (value: string): string => `data:image/png;base64,${Buffer.from(value).toString('base64')}`
  const wrong: [string, Partial<Record<keyof Edit, unknown>>][] = [
    ['no parts', { parts: [] }],
    ['a part outside the clip', { parts: parts([0, 2600]) }],
    ['a part before the clip', { parts: parts([-1, 1000]) }],
    ['a part that ends before it starts', { parts: parts([1000, 500]) }],
    ['a part that is too short', { parts: parts([0, 99]) }],
    ['something that is not a number', { parts: parts([0, NaN]) }],
    ['text instead of a number', { parts: [{ startMs: '0;movie=/etc/passwd', endMs: 1000 }] }],
    ['an impossible speed', { speed: 0 }],
    ['an endless speed', { speed: Infinity }],
    ['a filter as speed', { speed: '1,movie=x' }],
    ['a volume above 200%', { volumes: [2.1] }],
    ['an unknown shape', { crop: { aspect: 'constructor', x: 0, y: 0 } }],
    ['a place outside the picture', { crop: { aspect: '1:1', x: 2, y: 0 } }],
    ['a picture that is not a PNG', { overlay: text('<svg/> and something longer than the shortest PNG there is') }],
    ['a web address as text', { overlay: 'https://example.com/x.png' }],
    ['text as large as a house', { overlay: hugePng() }],
    ['text of too many bytes', { overlay: `data:image/png;base64,${'A'.repeat(28_000_000)}` }],
  ]
  it.each(wrong)('refuses %s', async (_, edit) => {
    const editor = createEditor({ ffmpegPath: tested, media: createMediaTools({ ffmpegPath: tested, log }), log })
    await expect(editor.export('w', clipOf('halves.mp4'), { ...same, parts: parts([0, 1000]), ...edit } as Edit, mp4, at('out/wrong.mp4'))).rejects.toMatchObject({ code: 'invalid_edit' })
    expect(existsSync(at('out/wrong.mp4'))).toBe(false)
  })

  it('refuses unknown settings', async () => {
    const editor = createEditor({ ffmpegPath: tested, media: createMediaTools({ ffmpegPath: tested, log }), log })
    for (const options of [{ format: 'exe' }, { maxBytes: -1 }, { maxHeight: 0 }, { fps: 7 }]) {
      await expect(editor.export('w', clipOf('halves.mp4'), same, { ...mp4, ...options } as typeof mp4, at('out/wrong.mp4'))).rejects.toMatchObject({ code: 'invalid_edit' })
    }
  })
})
