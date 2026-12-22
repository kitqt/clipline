// Makes new files from clips: cuts, speed, shape, text, size limits, GIF, MP3, joining, still pictures.
// The original files are only ever read.
import { rmSync } from 'node:fs'
import { mkdtemp, rename, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { extname, join, resolve } from 'node:path'
import { canEditPicture } from '@shared/clips'
import { AppError } from '@shared/errors'
import type { Clip, Edit, ExportOptions, JobProgress } from '@shared/types'
import type { Editor, Log, MediaInfo, MediaTools } from '../contracts'
import { Emitter } from '../emitter'
import {
  checkEdit, checkOptions, comfortableKbps, cropArea, fitInto, inputFile, letterbox, MAX_OPENINGS, mp3Kbps, pictureFilters, resize, saneFps, smallerGif, soundFilters,
  timeline, tracksOf, type Fit, type Shape, type Source, type Timeline, type Track,
} from './editPlan'
import { cancelled, cannotEdit, cannotRead, createRunner, explain, type Run } from './editRun'
import { whenFree } from './files'
import { parseMediaInfo } from './media'

const MAX_RUNNING = 2
const PROGRESS_EVERY_MS = 100
const FRAME_TIMEOUT_MS = 20_000

/**
 * The processor, also on the Mac. Measured with 30 s of 1080p60 on an M4, Apple's encoder took longer (11 s against 7 s), needed five
 * times the space for the same look, and missed size limits by up to double.
 */
const H264 = ['-c:v', 'libx264', '-preset', 'veryfast', '-profile:v', 'high']
/** Looks like the original. */
const QUALITY = ['-crf', '20']
/** Seconds that may be larger than `maxrate` allows, so that sudden movement stays sharp */
const BURST_SEC = 2
/** Other kinds of video say more with the same number of bits. */
const H264_SHARE: Record<string, number> = { h264: 1, hevc: 1.5, av1: 1.7, vp9: 1.5 }
const SIZE_ATTEMPTS = 3
const GIF = { height: 480, fps: 15, /** Players show anything faster in slow motion */ maxFps: 50, attempts: 7 }

/** What a job works with. Relative names in `run` are in `folder`, which is deleted afterwards. */
interface Job {
  signal: AbortSignal
  folder: string
  /** The unfinished result, next to where it will be */
  partial: string
  run(name: string, args: string[], onTime?: (seconds: number) => void): Promise<void>
  /** The next step, which takes this share of the work that is left. Returns what to call with 0..1 */
  step(share: number): (part: number) => void
}

type Options = Omit<ExportOptions, 'to'>

interface Film {
  sources: Source[]
  /** Pictures per second on the way; `shape.fps` is that of the result */
  fps: number
  speed: number
  area: ReturnType<typeof cropArea>
  shape: Shape
  overlay: boolean
  /** Null = no sound at all */
  tracks: Track[] | null
  /** What the original uses */
  sourceKbps: number
}

export function createEditor({ ffmpegPath, media, log }: { ffmpegPath: string; media: MediaTools; log: Log }): Editor {
  const run = createRunner({ ffmpegPath, log })
  const progress = new Emitter<[JobProgress]>()
  const jobs = new Map<string, { stop: AbortController; files: string[] }>()
  const closing = new AbortController()
  const waiting: (() => void)[] = []
  let running = 0

  /** Resolves when it is this job's turn. */
  async function turn(signal: AbortSignal): Promise<void> {
    if (signal.aborted) throw cancelled()
    if (running < MAX_RUNNING) return void running++
    await new Promise<void>((go, stop) => {
      const start = (): void => {
        signal.removeEventListener('abort', leave)
        go()
      }
      const leave = (): void => {
        waiting.splice(waiting.indexOf(start), 1)
        stop(cancelled())
      }
      signal.addEventListener('abort', leave, { once: true })
      waiting.push(start)
    })
  }
  function next(): void {
    const start = waiting.shift()
    if (start) start()
    else running--
  }

  /** `prepare` checks everything at once. What it returns runs when it is its turn, and the file gets its name only when it is complete. */
  async function job(jobId: string, sources: Clip[], output: string, prepare: (signal: AbortSignal) => Promise<(job: Job) => Promise<void>>): Promise<void> {
    if (closing.signal.aborted) throw cancelled()
    if (jobs.has(jobId)) throw new AppError('already_running', 'This is already being made. Wait until it is finished.')
    const stop = new AbortController()
    const { signal } = stop
    const partial = `${resolve(output)}.part`
    const files = [partial]
    jobs.set(jobId, { stop, files })
    try {
      for (const { filePath } of sources) await refuseSameFile(filePath, output)
      const work = await prepare(signal)
      await turn(signal)
      try {
        const folder = await mkdtemp(join(tmpdir(), 'clipline-edit-'))
        files.push(folder)
        const show = meter((value) => progress.emit({ jobId, progress: value }))
        let done = 0
        await work({
          signal, folder, partial,
          run: async (name, args, onTime) => void (await run({ name, args, signal, cwd: folder, onTime })),
          step: (share) => {
            const from = done
            done += (1 - done) * share
            const size = done - from
            return (part) => show(from + size * Math.min(1, part))
          },
        })
        if (signal.aborted) throw cancelled()
        await whenFree(() => rename(partial, output))
        show(1)
      } finally {
        next()
      }
    } catch (error) {
      throw signal.aborted ? cancelled() : explain(error)
    } finally {
      jobs.delete(jobId)
      for (const file of files) await remove(file)
    }
  }

  async function prepareExport(clip: Clip, edit: Edit, options: Options, signal: AbortSignal): Promise<(job: Job) => Promise<void>> {
    checkOptions(options)
    const info = await describe(run, clip, signal)
    const { parts, speed, volumes, crop, overlay } = checkEdit(edit, info.durationMs)
    const { format, maxBytes } = options
    const mixed = tracksOf(clip.kind, info.mono, volumes)
    const tracks = mixed.length ? mixed : null
    if (format === 'mp3' && !tracks) throw new AppError('no_sound', 'This clip has no sound, so there is nothing to save.')

    const area = cropArea(info, crop)
    const cut = { ...(area ?? info), fps: saneFps(info.fps) }
    const shape = resize(cut, (options.maxHeight ?? Infinity) / cut.height, options.fps ?? Infinity)
    const film: Film = {
      sources: [{ file: clip.filePath, parts, tracks: mixed, picture: info.colours }],
      fps: cut.fps, speed, area, shape, overlay: !!overlay, tracks, sourceKbps: kbpsOf(info),
    }

    const smaller = shape.fps < cut.fps || (options.maxHeight ?? Infinity) < cut.height
    const soundChanged = mixed.some(({ index, volume }) => index > 0 || volume !== 1)
    const untouched = parts.length === 1 && speed === 1 && !area && !overlay && !smaller && !soundChanged
    const [first] = parts
    const expected = (info.bytes * (first!.endMs - first!.startMs)) / info.durationMs
    const copy = format === 'mp4' && untouched && expected <= (maxBytes ?? Infinity)
    const editable = canEditPicture({ codec: info.codec, kind: clip.kind })
    if (!editable && !copy && format !== 'mp3') throw cannotEdit()

    return async (work) => {
      if (overlay) await writeFile(join(work.folder, 'overlay.png'), overlay)
      if (format === 'mp3') return makeMp3(work, film, maxBytes)
      if (format === 'gif') return makeGif(work, film, options)
      if (copy) {
        if (await copyPart(work, clip.filePath, first!.startMs, first!.endMs, maxBytes)) return
        if (!editable) throw new AppError('trim_failed', 'The clip could not be cut. Check that your disk has free space, then try again.')
      }
      await makeMp4(work, film, maxBytes)
    }
  }

  async function prepareCombine(clips: Clip[], signal: AbortSignal): Promise<(job: Job) => Promise<void>> {
    if (clips.length < 2) throw new AppError('invalid_edit', 'Choose at least two clips to join.')
    if (clips.length > MAX_OPENINGS) throw new AppError('invalid_edit', `Join at most ${MAX_OPENINGS} clips at once.`)
    const infos: Info[] = []
    for (const clip of clips) {
      const info = await describe(run, clip, signal)
      if (!canEditPicture({ codec: info.codec, kind: clip.kind })) throw cannotEdit(`“${clip.title}”`)
      infos.push(info)
    }
    const largest = infos.reduce((best, info) => (info.width * info.height > best.width * best.height ? info : best))
    const shape = resize({ ...largest, fps: Math.max(...infos.map(({ fps }) => saneFps(fps))) }, 1, 60)
    const sources = infos.map((info, index): Source => ({
      file: clips[index]!.filePath,
      parts: [{ startMs: 0, endMs: info.durationMs }],
      tracks: tracksOf(clips[index]!.kind, info.mono, []),
      picture: `${info.colours},${letterbox(info, shape)}`,
    }))
    const film: Film = {
      sources, fps: shape.fps, speed: 1, area: null, shape, overlay: false,
      tracks: sources.find(({ tracks }) => tracks.length)?.tracks ?? null,
      sourceKbps: Math.max(...infos.map(kbpsOf)),
    }
    return (work) => makeMp4(work, film, null)
  }

  async function saveFrame(clip: Clip, atMs: number, output: string): Promise<void> {
    if (!Number.isFinite(atMs)) throw new AppError('invalid_edit', 'Choose a moment inside the clip.')
    const signal = AbortSignal.any([closing.signal, AbortSignal.timeout(FRAME_TIMEOUT_MS)])
    const target = resolve(output)
    const partial = `${target}.part`
    const format = extname(target).toLowerCase() === '.png' ? ['-c:v', 'png'] : ['-c:v', 'mjpeg', '-pix_fmt', 'yuvj420p', '-q:v', '2']
    try {
      await refuseSameFile(clip.filePath, target)
      const { durationMs, fps, codec, colours } = await describe(run, clip, signal)
      if (!canEditPicture({ codec, kind: clip.kind })) throw cannotEdit()
      // ffmpeg gives the first picture after a moment, but on screen is the last one before it. Sound often runs on a little after the last picture.
      for (const back of [1, 2, 3, 6, 30, 120]) {
        const from = Math.max(0, Math.min(atMs, durationMs) - (back * 1000) / saneFps(fps) + 0.6)
        await run({
          name: 'picture', signal, mayBeEmpty: true,
          args: [
            '-ss', (from / 1000).toFixed(6), ...inputFile(resolve(clip.filePath)), '-map', '0:V:0', '-vf', colours, '-frames:v', '1',
            ...format, '-f', 'image2', '-update', '1', '-y', `file:${partial}`,
          ],
        })
        if (await sizeOf(partial)) return await whenFree(() => rename(partial, target))
      }
      throw cannotRead()
    } catch (error) {
      throw signal.aborted && !closing.signal.aborted ? cannotRead() : explain(error)
    } finally {
      await remove(partial)
    }
  }

  /** Copies the part without changing anything in it. False when the result cannot be used. */
  async function copyPart({ signal, partial }: Job, file: string, startMs: number, endMs: number, maxBytes: number | null): Promise<boolean> {
    // It cannot be interrupted, so when the job is cancelled it finishes unseen and its file is deleted then.
    const copying = media.trim(file, partial, startMs, endMs)
    copying.finally(() => signal.aborted && remove(partial)).catch(() => undefined)
    try {
      await Promise.race([copying, new Promise((_, stop) => signal.addEventListener('abort', () => stop(cancelled()), { once: true }))])
    } catch (error) {
      if (signal.aborted) throw error
      // For example a kind of sound that MP4 files cannot hold. Making it anew works, or finds the real reason.
      log('editor', 'cannot copy, so making it anew', error)
      return false
    }
    return maxBytes === null || (await stat(partial)).size <= maxBytes
  }

  return {
    export: (jobId, clip, edit, options, output) => job(jobId, [clip], output, (signal) => prepareExport(clip, edit, options, signal)),
    shrink: (jobId, clip, maxBytes, output) => job(jobId, [clip], output, async (signal) => {
      const whole = { parts: [{ startMs: 0, endMs: (await describe(run, clip, signal)).durationMs }], speed: 1, volumes: [], crop: null, overlay: null }
      return prepareExport(clip, whole, { format: 'mp4', maxBytes, maxHeight: null, fps: null }, signal)
    }),
    combine: (jobId, clips, output) => job(jobId, clips, output, (signal) => prepareCombine(clips, signal)),
    frame: saveFrame,
    cancel: (jobId) => jobs.get(jobId)?.stop.abort(),
    onProgress: progress.on,
    dispose: () => {
      closing.abort()
      for (const { stop, files } of jobs.values()) {
        stop.abort()
        // The app may be gone before the job itself gets to this. On Windows a file is only free once its program has ended.
        for (const file of files) {
          try {
            rmSync(file, { force: true, recursive: true, maxRetries: 5, retryDelay: 50 })
          } catch (error) {
            log('editor', 'an unfinished file stayed behind', error)
          }
        }
      }
    },
  }
}

/* ---------- Making files ---------- */

/** Everything in front of the encoder settings: files, filters and which results to use. */
async function compose(work: Job, { sources, fps, speed, area, shape, overlay, tracks }: Film, name: string, want: { picture?: Shape; sound?: boolean }): Promise<{ args: string[]; seconds: number }> {
  const line: Timeline = timeline(sources.map((source) => ({ ...source, file: resolve(source.file) })), fps, { picture: !!want.picture, sound: !!want.sound })
  const seconds = line.seconds / speed
  const withOverlay = overlay && !!want.picture
  const filters = [
    ...line.filters,
    ...(want.picture ? pictureFilters({ speed, area, shape: want.picture ?? shape, overlay: withOverlay ? line.count : null }) : []),
    ...(want.sound ? soundFilters(speed, tracks ?? [], seconds) : []),
  ]
  // In a file, because Windows limits how long a command can be.
  await writeFile(join(work.folder, `${name}.txt`), filters.join(';\n'))
  return {
    seconds,
    args: [
      ...line.inputs, ...(withOverlay ? ['-i', 'overlay.png'] : []), '-filter_complex_script', `${name}.txt`,
      ...(want.picture ? ['-map', '[picture]'] : []), ...(want.sound ? ['-map', '[out]'] : []), '-map_chapters', '-1',
    ],
  }
}

const toFile = ({ partial }: Job, format: string): string[] => ['-f', format, '-y', `file:${partial}`]
const tooLong = (): AppError => new AppError('too_long', 'This is too long to look good at that size. Make it shorter or choose a larger size.')

async function makeMp4(work: Job, plan: Film, maxBytes: number | null): Promise<void> {
  const { shape, speed, tracks, sourceKbps } = plan
  const both = await compose(work, plan, 'full', { picture: shape, sound: !!tracks })
  const { seconds } = both
  const encode = ({ fps }: Shape, audioKbps: number): string[] => [
    // A clip can only be cut without loss where a full picture is stored, so there is one every second.
    ...H264, '-g', String(Math.round(fps)), '-fps_mode', 'passthrough',
    ...(tracks ? ['-c:a', 'aac', '-b:a', `${audioKbps}k`] : []), '-movflags', '+faststart', ...toFile(work, 'mp4'),
  ]

  // No larger than the original, second for second, unless that was made for a much calmer picture.
  const most = Math.round(Math.max(sourceKbps * Math.max(1, speed), comfortableKbps(shape)))
  const fit = maxBytes === null ? null : fitInto(maxBytes, seconds, shape, !!tracks)
  if (maxBytes !== null && !fit) throw tooLong()
  const roomy = !fit || (fit.width === shape.width && fit.fps === shape.fps && (most * (seconds + BURST_SEC)) / seconds <= fit.videoKbps)
  if (roomy) {
    const show = work.step(maxBytes === null ? 0.99 : 0.9)
    await work.run('export', [...both.args, ...QUALITY, '-maxrate', `${most}k`, '-bufsize', `${most * BURST_SEC}k`, ...encode(shape, 160)], (time) => show(time / seconds))
    if (maxBytes === null || (await sizeOf(work.partial)) <= maxBytes) return
  }
  await fitMp4(work, plan, fit!, maxBytes!, encode)
}

/** Looks at everything once to find out where the bits are needed, then spends exactly as many as there are. */
async function fitMp4(work: Job, plan: Film, fit: Fit, maxBytes: number, encode: (shape: Shape, audioKbps: number) => string[]): Promise<void> {
  const look = await compose(work, plan, 'look', { picture: fit })
  const make = await compose(work, plan, 'make', { picture: fit, sound: !!plan.tracks })
  const rate = (kbps: number, pass: 1 | 2): string[] => ['-b:v', `${kbps}k`, '-pass', String(pass), '-passlogfile', 'pass']
  const looking = work.step(0.45)
  await work.run('first pass', [...look.args, ...H264, '-g', String(Math.round(fit.fps)), '-fps_mode', 'passthrough', ...rate(fit.videoKbps, 1), '-f', 'null', '-'], (time) =>
    looking(time / look.seconds))
  let kbps = fit.videoKbps
  for (let attempt = 1; attempt <= SIZE_ATTEMPTS; attempt++) {
    const making = work.step(0.9)
    await work.run('second pass', [...make.args, ...rate(kbps, 2), ...encode(fit, fit.audioKbps)], (time) => making(time / make.seconds))
    const size = await sizeOf(work.partial)
    if (size <= maxBytes) return
    // All of the excess comes out of the picture, and a little more to be sure.
    kbps = Math.floor(kbps * 0.97 - ((size - maxBytes) * 8) / make.seconds / 1000)
    if (kbps < 50) break
  }
  throw tooLong()
}

/** The expensive part, reading the full-size clip, happens once. Every attempt then starts from a small copy without losses. */
async function makeGif(work: Job, plan: Film, { maxBytes, maxHeight, fps }: { maxBytes: number | null; maxHeight: number | null; fps: number | null }): Promise<void> {
  let shape = resize(plan.shape, (maxHeight ?? GIF.height) / plan.shape.height, Math.min(fps ?? GIF.fps, GIF.maxFps))
  const small = await compose(work, plan, 'small', { picture: shape })
  const reading = work.step(0.6)
  await work.run('small copy', [...small.args, '-c:v', 'libx264rgb', '-preset', 'ultrafast', '-qp', '0', '-f', 'matroska', '-y', 'small.mkv'], (time) => reading(time / small.seconds))

  for (let attempt = 1; attempt <= GIF.attempts; attempt++) {
    const size = `fps=${shape.fps},scale=${shape.width}:${shape.height}:flags=lanczos`
    const colours = work.step(0.1)
    // A few small pictures have the same colours as all of them, and finding the best 256 is slow.
    await work.run('colours', ['-i', 'small.mkv', '-vf', 'fps=5,scale=-2:min(ih\\,240):flags=neighbor,palettegen=stats_mode=diff', '-frames:v', '1', '-update', '1', '-y', 'palette.png'])
    colours(1)
    const making = work.step(0.9)
    const filter = `[0:v]${size}[x];[x][1:v]paletteuse=dither=bayer:bayer_scale=3:diff_mode=rectangle`
    await work.run('GIF', ['-i', 'small.mkv', '-i', 'palette.png', '-lavfi', filter, '-loop', '0', ...toFile(work, 'gif')], (time) => making(time / small.seconds))
    const bytes = await sizeOf(work.partial)
    if (maxBytes === null || bytes <= maxBytes) return
    const smaller = smallerGif(shape, bytes / maxBytes)
    if (!smaller) break
    shape = smaller
  }
  throw tooLong()
}

async function makeMp3(work: Job, plan: Film, maxBytes: number | null): Promise<void> {
  const { args, seconds } = await compose(work, plan, 'sound', { sound: true })
  const kbps = mp3Kbps(maxBytes, seconds)
  if (!kbps) throw new AppError('too_long', 'This is too long to sound good at that size. Make it shorter or choose a larger size.')
  const show = work.step(0.99)
  await work.run('MP3', [...args, '-c:a', 'libmp3lame', '-b:a', `${kbps}k`, ...toFile(work, 'mp3')], (time) => show(time / seconds))
}

/* ---------- Files ---------- */

interface Info extends MediaInfo {
  /** Filter that says which kind of colours these are when the file does not. Players guess like this, but ffmpeg guesses differently */
  colours: string
  /** For each sound track, whether it has a single channel */
  mono: boolean[]
  bytes: number
}

/** What is in the file now, as it looks on screen. */
async function describe(run: Run, { filePath, kind }: Clip, signal: AbortSignal): Promise<Info> {
  if (kind === 'screenshot') throw new AppError('cannot_edit', 'This is a picture, so there is nothing to cut or change here.')
  const found = await stat(filePath).catch(() => null)
  if (!found?.isFile()) throw new AppError('file_missing', 'That file is no longer on this computer.')
  const printed = await run({ name: 'look at the clip', args: inputFile(resolve(filePath)), signal, anyExitCode: true })
  const info = parseMediaInfo(printed)
  if (!info?.durationMs) throw cannotRead()
  const colours = / Video: .*?, yuv\w*(?:\(([^)]*)\))?,/.exec(printed)
  const known = !colours || colours[1]?.split(', ').some((word) => /^(bt|smpte|fcc|ycgco)/.test(word))
  return {
    ...info,
    colours: known ? 'null' : `setparams=colorspace=${Math.min(info.width, info.height) >= 720 ? 'bt709' : 'smpte170m'}`,
    mono: [...printed.matchAll(/^\s*Stream #0:\d+.*: Audio: .*$/gm)].map(([line]) => / Hz, (mono|1 channels)/.test(line)),
    bytes: found.size,
  }
}

const kbpsOf = ({ bytes, durationMs, codec }: Info): number => ((bytes * 8) / durationMs) * (H264_SHARE[codec] ?? 1)

const sizeOf = (file: string): Promise<number> => stat(file).then(({ size }) => size, () => 0)

const remove = (file: string): Promise<void> => whenFree(() => rm(file, { force: true, recursive: true })).catch(() => undefined)

async function refuseSameFile(original: string, output: string): Promise<void> {
  const [a, b] = await Promise.all([original, output].map((file) => stat(file, { bigint: true }).catch(() => null)))
  if (a && b && a.ino === b.ino && a.dev === b.dev) throw new AppError('same_file', 'Choose another name. The original clip is never replaced.')
}

/** Passes progress on at most ten times a second, and never backwards. */
function meter(emit: (value: number) => void): (value: number) => void {
  let shown = -1
  let at = 0
  return (value) => {
    const now = performance.now()
    if (value <= shown || (value < 1 && now - at < PROGRESS_EVERY_MS)) return
    shown = value
    at = now
    emit(value)
  }
}
