// What the editor is asked for, turned into exact sizes, rates and ffmpeg filters. Nothing here touches a file.
// Everything from the interface is checked here and only numbers from it ever reach a filter.
import { trackNames } from '@shared/clips'
import { AppError } from '@shared/errors'
import type { Aspect, Clip, Edit, ExportOptions, Rect } from '@shared/types'

export interface Part {
  startMs: number
  endMs: number
}
export interface Shape {
  width: number
  height: number
  fps: number
}
export interface Track {
  index: number
  volume: number
  /** Has a single channel */
  mono: boolean
}
export interface CheckedEdit extends Omit<Edit, 'overlay'> {
  /** The PNG file */
  overlay: Buffer | null
}

const MIN_PART_MS = 100
const MAX_PARTS = 500
/** The player and ffmpeg do not agree to the last picture about where a clip ends. */
const END_TOLERANCE_MS = 250
const MAX_OVERLAY_BYTES = 20 * 1024 * 1024
const MAX_OVERLAY_PIXELS = 64_000_000
const PNG_PREFIX = 'data:image/png;base64,'
const PNG_START = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

const RATIO: Record<Aspect, number> = { '16:9': 16 / 9, '9:16': 9 / 16, '1:1': 1, '4:5': 4 / 5 }

const invalid = (message: string): AppError => new AppError('invalid_edit', message)
const within = (value: unknown, low: number, high: number): value is number => typeof value === 'number' && value >= low && value <= high

/* ---------- Checking ---------- */

export function checkEdit(edit: Edit, durationMs: number): CheckedEdit {
  const { speed, volumes, crop } = edit
  if (!within(speed, 0.25, 4)) throw invalid('Choose a speed between 0.25 and 4.')
  if (!Array.isArray(volumes) || !volumes.every((volume) => within(volume, 0, 2))) throw invalid('Set the volume to between 0 and 200%.')
  if (crop && !(Object.hasOwn(RATIO, crop.aspect) && within(crop.x, 0, 1) && within(crop.y, 0, 1))) {
    throw invalid('That shape cannot be used. Choose another one.')
  }
  return { parts: checkParts(edit.parts, durationMs), speed, volumes, crop, overlay: edit.overlay === null ? null : readOverlay(edit.overlay) }
}

function checkParts(parts: Part[], durationMs: number): Part[] {
  if (!Array.isArray(parts) || !parts.length) throw invalid('Choose at least one part to keep.')
  if (parts.length > MAX_PARTS) throw invalid(`Use at most ${MAX_PARTS} parts.`)
  const joined: Part[] = []
  for (const { startMs, endMs } of parts) {
    if (!within(startMs, 0, durationMs) || !within(endMs, startMs, durationMs + END_TOLERANCE_MS)) throw invalid('Choose parts that are inside the clip.')
    const end = Math.min(endMs, durationMs)
    if (end - startMs < MIN_PART_MS) throw invalid('Each part has to be at least 0.1 seconds long.')
    const last = joined.at(-1)
    // Splitting a clip without removing anything changes nothing.
    if (last && last.endMs === startMs) last.endMs = end
    else joined.push({ startMs, endMs: end })
  }
  return joined
}

function readOverlay(url: unknown): Buffer {
  if (typeof url !== 'string' || !url.startsWith(PNG_PREFIX)) throw invalid('The text could not be added. Remove it and add it again.')
  if (url.length > (MAX_OVERLAY_BYTES * 4) / 3 + PNG_PREFIX.length) throw invalid('The text is too large to add. Remove some of it.')
  const png = Buffer.from(url.slice(PNG_PREFIX.length), 'base64')
  const isPng = png.length > 33 && png.subarray(0, 8).equals(PNG_START) && png.toString('latin1', 12, 16) === 'IHDR'
  const pixels = isPng ? png.readUInt32BE(16) * png.readUInt32BE(20) : 0
  if (!pixels || pixels > MAX_OVERLAY_PIXELS) throw invalid('The text could not be added. Remove it and add it again.')
  return png
}

export function checkOptions({ format, maxBytes, maxHeight, fps }: Omit<ExportOptions, 'to'>): void {
  const usable =
    ['mp4', 'gif', 'mp3'].includes(format) &&
    (maxBytes === null || within(maxBytes, 1, Number.MAX_SAFE_INTEGER)) &&
    (maxHeight === null || within(maxHeight, 100, 10_000)) &&
    (fps === null || [15, 30, 60].includes(fps))
  if (!usable) throw invalid('Those export settings cannot be used. Choose others and try again.')
}

/* ---------- Picture ---------- */

/** H.264 needs even sizes. */
const even = (value: number): number => Math.max(2, 2 * Math.round(value / 2))

/** What a file says is an average like 59.97, or nonsense like 1000 when its timing is uneven. */
export function saneFps(fps: number): number {
  if (!(fps >= 1 && fps <= 240)) return 60
  const whole = Math.round(fps)
  const usual = [whole, (whole * 1000) / 1001].sort((a, b) => Math.abs(a - fps) - Math.abs(b - fps))[0]!
  return Math.abs(usual - fps) < fps * 0.002 ? usual : fps
}

/** What to cut out of the picture; null when it already has that shape. */
export function cropArea({ width, height }: Pick<Shape, 'width' | 'height'>, crop: Edit['crop']): Rect | null {
  if (!crop) return null
  const ratio = RATIO[crop.aspect]
  const area = { width: Math.min(width, even(height * ratio)), height: Math.min(height, even(width / ratio)) }
  if (width - area.width < 2 && height - area.height < 2) return null
  const place = (size: number, full: number, middle: number): number => Math.round(Math.min(full - size, Math.max(0, middle * full - size / 2)))
  return { ...area, x: place(area.width, width, crop.x), y: place(area.height, height, crop.y) }
}

export function resize({ width, height, fps }: Shape, scale: number, maxFps = Infinity): Shape {
  return { width: even(width * Math.min(1, scale)), height: even(height * Math.min(1, scale)), fps: Math.min(fps, maxFps) }
}

/** The volume of each track that ends up in the result. See `Edit.volumes` */
export function tracksOf(kind: Clip['kind'], mono: boolean[], volumes: number[]): Track[] {
  const tracks = trackNames({ kind, audioTracks: mono.length }).map((_, index) => ({ index, volume: volumes[index] ?? 1, mono: mono[index]! }))
  const apart = tracks.slice(1)
  return apart.some(({ volume }) => volume !== 1) ? apart : tracks.slice(0, 1)
}

/* ---------- Size ---------- */

export interface Fit extends Shape {
  videoKbps: number
  audioKbps: number
}

/** Below this, 480 lines at 30 pictures a second fall apart. */
const FLOOR_KBPS = 300
/** From here on people do not notice the compression much. Full HD at 60 needs about 4 Mbps, as in shared/bitrate.ts. */
const COMFORTABLE = 2.4
/** x264 comes very close to what it is asked for. */
const FILL = 0.975
/** Lines and pictures per second to try, best first. */
const LADDER = [[Infinity, Infinity], [Infinity, 60], [1440, 60], [1080, 60], [720, 60], [720, 30], [480, 30]] as const

/** Larger pictures need more, but less than in proportion. */
const floorKbps = ({ width, height, fps }: Shape): number => FLOOR_KBPS * ((width * height * fps) / (854 * 480 * 30)) ** 0.75
export const comfortableKbps = (shape: Shape): number => floorKbps(shape) * COMFORTABLE

/** Sound gives way first when there is little room. */
const soundKbps = (total: number): number => (total >= 3000 ? 160 : total >= 1500 ? 128 : total >= 700 ? 96 : 64)

/** The largest picture that looks good in this many bytes; null when not even the smallest looks acceptable. */
export function fitInto(maxBytes: number, seconds: number, shape: Shape, hasSound: boolean): Fit | null {
  const total = ((maxBytes - 4096) * 8 * FILL) / seconds / 1000
  const audioKbps = hasSound ? soundKbps(total) : 0
  const sizes = LADDER.map(([lines, fps]) => {
    const size = resize(shape, Math.sqrt((lines * lines * 16) / 9 / (shape.width * shape.height)), fps)
    // The file's own index grows with every picture.
    return { ...size, audioKbps, videoKbps: Math.floor(total - audioKbps - 3 - size.fps * 0.1) }
  })
  const smallest = sizes.at(-1)!
  return sizes.find((size) => size.videoKbps >= comfortableKbps(size)) ?? (smallest.videoKbps >= floorKbps(smallest) ? smallest : null)
}

const MP3_KBPS = [192, 160, 128, 96, 64, 48, 32]
export function mp3Kbps(maxBytes: number | null, seconds: number): number | null {
  return MP3_KBPS.find((kbps) => maxBytes === null || kbps * 125 * (seconds + 0.2) + 4096 <= maxBytes) ?? null
}

const SMALLEST_GIF = { pixels: 240 * 135, fps: 8 }
/** The next size to try when a GIF came out `ratio` times too large; null when it is already as small as is useful. */
export function smallerGif(shape: Shape, ratio: number): Shape | null {
  const pixels = shape.width * shape.height
  if (pixels <= SMALLEST_GIF.pixels * 1.05 && shape.fps <= SMALLEST_GIF.fps) return null
  const goal = 0.9 / ratio
  const fps = Math.min(shape.fps, Math.max(SMALLEST_GIF.fps, Math.round(shape.fps * Math.sqrt(goal))))
  const area = Math.max(Math.min(1, SMALLEST_GIF.pixels / pixels), (goal * shape.fps) / fps)
  return resize(shape, Math.sqrt(area), fps)
}

/* ---------- Filters ---------- */

export interface Source {
  file: string
  parts: Part[]
  /** Empty = silence */
  tracks: Track[]
  /** Filters for the picture before anything else happens to it */
  picture: string
}

export interface Timeline {
  /** Arguments that open the files */
  inputs: string[]
  /** How many files that opens, so also the number of the next one */
  count: number
  /** Ends in [joined] for the picture and [sound] for the sound */
  filters: string[]
  seconds: number
}

/** Every opening of a file costs memory, up to 150 MB for Full HD. */
const COMFORTABLE_OPENINGS = 8
export const MAX_OPENINGS = 40
/** Reading on through a short gap is quicker than opening the file again. */
const GAPS_MS = [5_000, 60_000, Infinity]
/** Read a little more on both sides, because what is needed is cut out exactly afterwards. */
const MARGIN_MS = 200

const seconds = (ms: number): string => (ms / 1000).toFixed(6)

/** Neighbouring parts in their original order are read in one go. Never the other way round: ffmpeg would keep everything in between in memory. */
function groups(parts: Part[], gapMs: number): Part[][] {
  const result: Part[][] = []
  for (const part of parts) {
    const gap = part.startMs - (result.at(-1)?.at(-1)?.endMs ?? Infinity)
    if (gap >= 0 && gap <= gapMs) result.at(-1)!.push(part)
    else result.push([part])
  }
  return result
}

/** Puts all parts one after the other. Each is an exact number of pictures long and its sound equally so, so they never drift apart. */
export function timeline(sources: Source[], fps: number, want: { picture: boolean; sound: boolean }): Timeline {
  const cut = (gap: number) => sources.flatMap((source) => groups(source.parts, gap).map((parts) => ({ ...source, parts })))
  const openings = GAPS_MS.map(cut).find((list, index) => list.length <= COMFORTABLE_OPENINGS || index === GAPS_MS.length - 1)!
  if (openings.length > MAX_OPENINGS) throw invalid('Those are too many parts in a mixed order. Use fewer, or keep more of them in their original order.')
  const threads = openings.length > 12 ? ['-threads', '1'] : openings.length > 4 ? ['-threads', '2'] : []

  const inputs: string[] = []
  const filters: string[] = []
  const joined: string[] = []
  let frames = 0
  for (const [input, { file, parts, tracks, picture }] of openings.entries()) {
    const from = Math.max(0, parts[0]!.startMs - MARGIN_MS)
    const length = parts.at(-1)!.endMs + MARGIN_MS - from
    inputs.push(...threads, '-ss', seconds(from), '-t', seconds(length), ...inputFile(file))
    const names = (kind: string): string => parts.map((_, index) => `[${kind}${input}_${index}]`).join('')
    if (want.picture) filters.push(`[${input}:V:0]${picture},split=${parts.length}${names('p')}`)
    if (want.sound) filters.push(...soundOf(input, tracks, length), `[m${input}]asplit=${parts.length}${names('q')}`)

    for (const [index, { startMs, endMs }] of parts.entries()) {
      const name = `${input}_${index}`
      const count = Math.max(1, Math.round(((endMs - startMs) * fps) / 1000))
      const start = (startMs - from) / 1000
      const half = 0.5 / fps
      frames += count
      if (want.picture) {
        // Begins with the picture nearest to the start, and shows it from the very beginning.
        filters.push(
          `[p${name}]trim=start=${(start - half).toFixed(6)}:end=${(start - half + count / fps).toFixed(6)},` +
            `setpts='PTS-if(lt(abs(STARTT-${start.toFixed(6)}),${(2 * half).toFixed(6)}),STARTPTS,${start.toFixed(6)}/TB)',` +
            `fps=${fps}:start_time=0,trim=end_frame=${count}[v${name}]`,
        )
      }
      if (want.sound) {
        const exactly = (count / fps).toFixed(6)
        filters.push(`[q${name}]atrim=start=${start.toFixed(6)}:duration=${exactly},asetpts=PTS-STARTPTS,apad=whole_dur=${exactly},atrim=end=${exactly}[a${name}]`)
      }
      joined.push(`${want.picture ? `[v${name}]` : ''}${want.sound ? `[a${name}]` : ''}`)
    }
  }
  filters.push(`${joined.join('')}concat=n=${joined.length}:v=${Number(want.picture)}:a=${Number(want.sound)}${want.picture ? '[joined]' : ''}${want.sound ? '[sound]' : ''}`)
  return { inputs, count: openings.length, filters, seconds: frames / fps }
}

/** One stereo track without gaps, called [m<input>]. */
function soundOf(input: number, tracks: Track[], lengthMs: number): string[] {
  if (!tracks.length) return [`anullsrc=r=48000:cl=stereo,atrim=end=${seconds(lengthMs)}[m${input}]`]
  const chains = tracks.map(
    // Left to itself, ffmpeg makes a single channel quieter when it becomes two.
    ({ index, volume, mono }) =>
      `[${input}:a:${index}]aresample=48000:async=1:first_pts=0${mono ? ',pan=stereo|c0=c0|c1=c0' : ''},aformat=sample_fmts=fltp:channel_layouts=stereo,volume=${volume.toFixed(3)}`,
  )
  if (chains.length === 1) return [`${chains[0]}[m${input}]`]
  return [
    ...chains.map((chain, index) => `${chain}[t${input}_${index}]`),
    `${chains.map((_, index) => `[t${input}_${index}]`).join('')}amix=inputs=${chains.length}:normalize=0[m${input}]`,
  ]
}

/** From [joined] to [picture]. `overlay` is the number of the input with the text */
export function pictureFilters({ speed, area, shape, overlay }: { speed: number; area: Rect | null; shape: Shape; overlay: number | null }): string[] {
  const { width, height, fps } = shape
  const steps = [
    ...(speed === 1 ? [] : [`setpts=PTS/${speed.toFixed(4)}`]),
    ...(area ? [`crop=${area.width}:${area.height}:${area.x}:${area.y}`] : []),
    `fps=${fps}`,
    `scale=${width}:${height}:flags=bicubic`,
    'setsar=1',
  ].join(',')
  if (overlay === null) return [`[joined]${steps},format=yuv420p[picture]`]
  return [
    `[joined]${steps}[base]`,
    `[${overlay}:v]scale=${width}:${height}:flags=lanczos:out_color_matrix=bt709:out_range=tv,format=yuva420p[text]`,
    '[base][text]overlay=format=yuv420,format=yuv420p[picture]',
  ]
}

/** From [sound] to [out], exactly `length` seconds long. The pitch stays as it is. */
export function soundFilters(speed: number, tracks: Track[], length: number): string[] {
  // Making it louder, or adding two tracks up, can go beyond the loudest possible sound.
  const loud = tracks.length > 1 || tracks.some(({ volume }) => volume > 1)
  const steps = [
    ...tempo(speed).map((step) => `atempo=${step.toFixed(6)}`),
    ...(loud ? ['alimiter=limit=0.95:level=0:latency=1'] : []),
    `apad=whole_dur=${length.toFixed(6)}`,
    `atrim=end=${length.toFixed(6)}`,
  ]
  return [`[sound]${steps.join(',')}[out]`]
}

/** Beyond double and half speed the filter leaves out sound or refuses, so it is used several times. */
function tempo(speed: number): number[] {
  if (speed === 1) return []
  if (speed > 2) return [2, ...tempo(speed / 2)]
  if (speed < 0.5) return [0.5, ...tempo(speed / 0.5)]
  return [speed]
}

/** Brings a clip to this size with black bars where its shape differs. */
export function letterbox({ width, height }: Pick<Shape, 'width' | 'height'>, into: Shape): string {
  const scale = Math.min(into.width / width, into.height / height)
  const [w, h] = [Math.min(into.width, even(width * scale)), Math.min(into.height, even(height * scale))]
  return `scale=${w}:${h}:flags=bicubic,pad=${into.width}:${into.height}:${(into.width - w) / 2}:${(into.height - h) / 2},setsar=1,format=yuv420p`
}

/** The whitelist stops a playlist disguised as a video from opening other files or web addresses; the prefix keeps odd names from being read as options. */
export const inputFile = (path: string): string[] => ['-protocol_whitelist', 'file', '-i', `file:${path}`]
