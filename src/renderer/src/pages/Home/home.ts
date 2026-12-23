// What Home says, worked out from the state of the app. Nothing is drawn here.
import { chooseQuality, clipQuality, estimateBytes, longestClipSec } from '@shared/bitrate'
import { CLIP_LENGTHS_SEC, DISCORD_LIMIT_BYTES, PRIMARY_DISPLAY } from '@shared/constants'
import { canPost } from '@shared/discord'
import { findWindow } from '@shared/scenes'
import type {
  CaptureOptions, DiscordConnection, DisplayOption, EngineStatus, Layer, PermissionKind, Permissions, QualityMode, QuickSource, Scene, Settings, StorageInfo,
  UploadsState, WindowOption,
} from '@shared/types'
import { formatSize, lengthInWords } from '@/lib/format'

/* ---------- The picture ---------- */

/** What stands where the live picture goes. Only 'live' is the picture itself; everything before 'off' means that nothing can be saved */
export type View = 'missing' | 'crashed' | 'no_screen' | 'starting' | 'off' | 'test' | 'empty' | 'hidden' | 'failed' | 'paused' | 'live'

export function viewOf(engine: Pick<EngineStatus, 'state' | 'clipping' | 'recording' | 'isFake'>, { blocked, scene, hidden, failed, away }: {
  /** The app may not see the screen and has nothing else to show */
  blocked: boolean
  scene: Scene | undefined
  /** Switched off by the person, to save power */
  hidden: boolean
  failed: boolean
  /** Another app is in front, and the picture waits meanwhile */
  away: boolean
}): View {
  if (engine.state === 'missing' || engine.state === 'crashed') return engine.state
  if (blocked) return 'no_screen'
  if (engine.state === 'starting') return 'starting'
  if (!engine.clipping && !engine.recording) return 'off'
  if (engine.isFake) return 'test'
  if (scene && !scene.layers.some((layer) => layer.visible)) return 'empty'
  if (hidden) return 'hidden'
  if (failed) return 'failed'
  return away ? 'paused' : 'live'
}

/** "the last 30 seconds", "the last minute", "the last 2 minutes" */
export function lastWords(seconds: number): string {
  if (seconds === 60) return 'the last minute'
  return seconds % 60 ? `the last ${seconds} seconds` : `the last ${seconds / 60} minutes`
}

export interface LayerProblem {
  text: string
  /** The permission that solves it. Null = the scene has to change */
  allow: PermissionKind | null
}

/** Why part of the picture is missing from clips, or null. Without a list of devices nobody can tell, so nothing is said. */
export function layerProblem({ name, source }: Layer, options: CaptureOptions | null, permissions: Permissions | undefined): LayerProblem | null {
  const refused = (kind: PermissionKind): boolean => permissions?.[kind] === 'denied' || permissions?.[kind] === 'not_asked'
  if ((source.kind === 'display' || source.kind === 'window') && refused('screen')) return { text: `${name} is black, because this app may not see your screen yet.`, allow: 'screen' }
  if (source.kind === 'webcam' && refused('camera')) return { text: `${name} is missing, because this app may not use your camera yet.`, allow: 'camera' }
  if (!options) return null
  const gone = (list: { id: string }[], id: string): boolean => !list.some((item) => item.id === id)
  const problem = (why: string): LayerProblem => ({ text: `${name} is missing from your clips. ${why}`, allow: null })
  switch (source.kind) {
    case 'display':
      return source.displayId !== PRIMARY_DISPLAY && gone(options.displays, source.displayId) ? problem('That display is not connected.') : null
    case 'window':
      return !findWindow(options.windows, source.windowId) ? problem('That window is closed.') : null
    case 'webcam':
      return gone(options.cameras, source.deviceId) ? problem('That camera is not connected.') : null
    default:
      return null
  }
}

/* ---------- Source ---------- */

/** Whether clips show this display and nothing else */
export const isShown = (quick: QuickSource | null | undefined, { id, primary }: DisplayOption): boolean =>
  quick?.source.kind === 'display' && (quick.source.displayId === id || (primary && quick.source.displayId === PRIMARY_DISPLAY))

const FIRST_WINDOWS = 6
/** So many windows can be open that the scenes below them would be out of sight. The chosen one is always among the first. */
export const firstWindows = (windows: WindowOption[], chosen?: WindowOption): WindowOption[] =>
  (chosen && windows.indexOf(chosen) >= FIRST_WINDOWS ? [chosen, ...windows] : windows).slice(0, FIRST_WINDOWS)

/* ---------- Length and quality ---------- */

/** What the menu offers: the usual lengths, and the one in use when that is another one */
export const lengthChoices = (current: number): number[] => [...new Set<number>([...CLIP_LENGTHS_SEC, current])].sort((a, b) => a - b)

const qualityFor = ({ clipLengthSec, discordLimit: limit, fps, video, audioKbps, separateTracks }: Settings, mode: QualityMode, seconds = clipLengthSec) =>
  chooseQuality({ mode, clipLengthSec: seconds, limit, fps, video, audioKbps, separateTracks })

const LOOKS = { good: 'Sharp', soft: 'A little soft', poor: 'Blurry' }

/** What a length costs: the look while every clip has to fit Discord, otherwise room on the disk */
export function lengthHint(settings: Settings, seconds: number): string {
  const quality = qualityFor(settings, settings.qualityMode, seconds)
  return settings.qualityMode === 'fit' ? LOOKS[quality.rating] : `About ${formatSize(estimateBytes(quality, seconds))}`
}

/** "About 19 MB, fits Discord" */
export function sizeWords(settings: Settings, mode: QualityMode = settings.qualityMode): { fits: boolean; size: string; text: string } {
  const bytes = estimateBytes(qualityFor(settings, mode), settings.clipLengthSec)
  const fits = bytes <= DISCORD_LIMIT_BYTES[settings.discordLimit]
  const size = `About ${formatSize(bytes)}`
  return { fits, size, text: `${size}, ${fits ? 'fits Discord' : 'too big for Discord'}` }
}

/** What clips of this length will look like and weigh, and what to do when that is not good */
export function describeLength(settings: Settings, seconds: number): { tone: 'good' | 'soft' | 'poor'; text: string } {
  const { fits, text } = sizeWords({ ...settings, clipLengthSec: seconds })
  if (settings.qualityMode !== 'fit') return { tone: fits ? 'good' : 'poor', text: `${text}.` }
  const rate = (length: number) => qualityFor(settings, 'fit', length).rating
  const tone = rate(seconds)
  if (tone === 'good') return { tone, text: `Looks sharp. ${text}.` }
  const sharpest = CLIP_LENGTHS_SEC.filter((length) => rate(length) === 'good').at(-1)
  const advice = sharpest ? ` For a sharp picture, choose ${lengthInWords(sharpest * 1000)}${sharpest === CLIP_LENGTHS_SEC[0] ? '' : ' or less'}.` : ''
  return { tone, text: `Looks ${tone === 'soft' ? 'a little soft' : 'blurry'}, so that it still fits. ${text}.${advice}` }
}

/** Null when this computer can keep clips of this length ready. */
export function memoryWords(settings: Settings, seconds: number, memoryBytes: number): string | null {
  const most = longestClipSec(clipQuality({ ...settings, clipLengthSec: seconds }), memoryBytes)
  if (most >= seconds) return null
  // Whole ten seconds are close enough, and easier to read.
  return `What is kept ready lives in this computer’s memory, which holds about ${lengthInWords(Math.max(5, Math.floor(most / 10) * 10) * 1000)} at this quality. Clips get no longer than that. Choose a lower quality for more.`
}

/* ---------- Uploads ---------- */

/** broken = signing in again helps; blocked = signed in, but new clips have no server to go to. noAutomatic() says why */
export type Posting = 'none' | 'broken' | 'blocked' | 'off' | 'paused' | 'on'

export function postingOf(discord: DiscordConnection | null, settings: Pick<Settings, 'autoUpload'>, uploads: UploadsState): Posting {
  if (!discord) return 'none'
  if (discord.status !== 'ok') return 'broken'
  if (!canPost(discord)) return 'blocked'
  if (!settings.autoUpload) return 'off'
  return uploads.paused ? 'paused' : 'on'
}

/* ---------- Storage ---------- */

export function storageWords({ clipBytes, clipCount, diskFreeBytes }: StorageInfo, limitGb: number | null): { used: string; free: string | null } {
  const clips = clipCount === 1 ? '1 clip' : `${clipCount} clips`
  return {
    used: limitGb !== null ? `${formatSize(clipBytes)} of ${limitGb} GB used by ${clips}` : clipCount ? `${formatSize(clipBytes)} used by ${clips}` : 'No clips yet',
    free: diskFreeBytes === null ? null : `${formatSize(diskFreeBytes)} free`,
  }
}

/* ---------- Recent clips ---------- */

const TILE_MIN = 224
const TILE_GAP = 16

/** The same sum as `repeat(auto-fill, minmax(224px, 1fr))` */
export const columnsIn = (width: number): number => Math.max(1, Math.floor((width + TILE_GAP) / (TILE_MIN + TILE_GAP)))
