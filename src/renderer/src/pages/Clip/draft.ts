// What the editor remembers about a clip, and how that becomes a job for the main process.
import { trackNames } from '@shared/clips'
import type { Clip, Edit, ExportFormat, ExportOptions } from '@shared/types'
import { estimateBytes } from './fit'
import { joined, keptMs, type Part } from './parts'
import { hasShape, outputSize, type Crop, type Size } from './shape'
import type { TextBox } from './text'

export interface Draft {
  parts: Part[]
  /** 0.25..4 */
  speed: number
  /** One value per sound track, 0..2 */
  volumes: number[]
  crop: Crop | null
  texts: TextBox[]
}

export const newDraft = ({ durationMs, audioTracks }: Clip): Draft => ({
  parts: [{ startMs: 0, endMs: durationMs }], speed: 1, volumes: Array.from({ length: audioTracks }, () => 1), crop: null, texts: [],
})

export const isSame = (a: Draft, b: Draft): boolean => JSON.stringify(a) === JSON.stringify(b)
export const finishedMs = ({ parts, speed }: Pick<Draft, 'parts' | 'speed'>): number => keptMs(parts) / speed

/** Only the ends were moved, so the file can be cut without compressing it again. */
export const isPlainCut = ({ parts, speed, volumes, crop, texts }: Draft): boolean =>
  joined(parts).length === 1 && speed === 1 && volumes.every((volume) => volume === 1) && !crop && !texts.some(({ words }) => words.trim())

/** Whether the volume of the computer and of the microphone can be set apart. */
export const hasSeparateSound = (clip: Clip): boolean => trackNames(clip).length === 3

/**
 * The player only plays the first track, which holds everything mixed. With separate volumes it can only follow
 * the louder one; the finished clip has the real mix.
 */
export function heardVolume(clip: Clip, volumes: number[]): number {
  return hasSeparateSound(clip) ? Math.max(...volumes.slice(1)) : (volumes[0] ?? 1)
}

export function buildEdit({ parts, speed, volumes, crop }: Draft, overlay: string | null): Edit {
  return { parts: joined(parts), speed, volumes, crop, overlay }
}

/* ---------- Saving ---------- */

export type SizeChoice = 'original' | 'discord' | number
export interface SaveChoices {
  format: ExportFormat
  /** For videos: a number is the most megabytes it may take */
  size: SizeChoice
  maxHeight: number | null
  fps: ExportOptions['fps']
}

const MIB = 1024 * 1024
export const SMALLER_MB = [50, 25, 10, 5]
export const HEIGHTS = [1440, 1080, 720, 480]
export const GIF_HEIGHTS = [720, 480, 360, 240]

export const maxBytesOf = ({ format, size }: SaveChoices, discordLimit: number): number | null =>
  format !== 'mp4' || size === 'original' ? null : size === 'discord' ? discordLimit : size * MIB

/** Only a video can be a clip in the library; everything else asks where to put the file. */
export function exportOptions(choices: SaveChoices, to: ExportOptions['to'], discordLimit: number): ExportOptions {
  const { format, maxHeight, fps } = choices
  if (format === 'mp3') return { format, maxBytes: null, maxHeight: null, fps: null, to: 'file' }
  return { format, maxBytes: maxBytesOf(choices, discordLimit), maxHeight, fps, to: format === 'mp4' ? to : 'file' }
}

const MP3_BYTES_PER_SEC = 24_000
/** GIFs barely compress; this is what game pictures come to on average */
const GIF_BYTES_PER_PIXEL = 0.35
/** Larger pictures need more data, but not in proportion */
const DETAIL = 0.75
/** What the largest size is aimed at, so that it is never exceeded */
const FILL = 0.95

/** Expected size of the finished file. A rough guess for anything but a plain cut. */
export function expectedBytes(clip: Clip, draft: Draft, choices: SaveChoices, discordLimit: number): number {
  const seconds = finishedMs(draft) / 1000
  const { width, height } = outputSize(clip, draft.crop, choices.format === 'mp3' ? null : choices.maxHeight)
  if (choices.format === 'mp3') return Math.round(seconds * MP3_BYTES_PER_SEC)
  if (choices.format === 'gif') return Math.round(width * height * (choices.fps ?? 15) * seconds * GIF_BYTES_PER_PIXEL)
  const most = maxBytesOf(choices, discordLimit) ?? Infinity
  const untouched = isPlainCut(draft) && !choices.maxHeight && !choices.fps
  const plain = estimateBytes(joined(draft.parts)[0]!, clip)
  if (untouched && plain <= most) return plain
  const share = ((width * height) / Math.max(1, clip.width * clip.height)) ** DETAIL
  const motion = choices.fps && clip.fps ? Math.min(1, choices.fps / clip.fps) ** DETAIL : 1
  return Math.round(Math.min((clip.sizeBytes / Math.max(1, clip.durationMs / 1000)) * seconds * share * motion, most * FILL))
}

/** Below this the picture of a normal game is a blur */
const SOFT_BITS_PER_PIXEL = 0.02

/** A size limit this tight for this length costs a visible part of the quality. */
export function looksSoft(clip: Clip, draft: Draft, choices: SaveChoices, discordLimit: number): boolean {
  const most = maxBytesOf(choices, discordLimit)
  if (!most) return false
  const bytes = expectedBytes(clip, draft, choices, discordLimit)
  if (bytes < Math.round(most * FILL)) return false
  const { width, height } = outputSize(clip, draft.crop, choices.maxHeight)
  const bits = (bytes * 8) / Math.max(1, finishedMs(draft) / 1000)
  return bits / (width * height * Math.min(choices.fps ?? 60, clip.fps || 60)) < SOFT_BITS_PER_PIXEL
}

export const shapesFor = (size: Size): NonNullable<Crop>['aspect'][] => (['16:9', '9:16', '1:1', '4:5'] as const).filter((aspect) => !hasShape(size, aspect))
