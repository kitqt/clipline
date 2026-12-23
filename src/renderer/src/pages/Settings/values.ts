// What was changed, what the default would be, and how to go back to it.
import { clipQuality, recordingQuality } from '@shared/bitrate'
import { MIB } from '@shared/constants'
import type { SettingsPatch } from '@shared/ipc'
import type { AudioSettings, Hotkeys, MicAudio, Platform, Scene, Settings, SystemAudio, VideoSettings } from '@shared/types'
import { formatSize, keyCaps, lengthInWords, placeNames } from '@/lib/format'
import { sameHotkey } from './accelerator'

export interface Values {
  settings: Settings
  audio: AudioSettings
}

/** Not a choice anyone would want back: where setup stands, this switch itself, and a pause that ends by itself. */
type NotAChoice = 'setupComplete' | 'advanced' | 'confirmDeleteAfter'
type Plain = Omit<Settings, 'hotkeys' | 'video' | NotAChoice>
type Prefixed<P extends string, T> = { [K in keyof T & string as `${P}.${K}`]: T[K] }
/** Every single value a person can change, by the name used in this folder */
export type Chosen = Plain & Prefixed<'hotkeys', Hotkeys> & Prefixed<'video', VideoSettings> & Prefixed<'audio.system', SystemAudio> & Prefixed<'audio.mic', MicAudio>
export type Key = keyof Chosen

export function valueOf<K extends Key>({ settings, audio }: Values, key: K): Chosen[K] {
  return key.split('.').reduce<unknown>((group, name) => (group as Record<string, unknown>)[name], { ...settings, audio }) as Chosen[K]
}

export const isChanged = (now: Values, defaults: Values, key: Key): boolean => JSON.stringify(valueOf(now, key)) !== JSON.stringify(valueOf(defaults, key))

export interface Patch {
  settings: SettingsPatch
  audio: { system: Partial<SystemAudio>; mic: Partial<MicAudio> }
}

/** The changes that bring these values back to their defaults. */
export function resetPatch(keys: Key[], defaults: Values): Patch {
  const patch: Patch = { settings: {}, audio: { system: {}, mic: {} } }
  for (const key of keys) {
    const names = key.split('.')
    const last = names.pop()!
    const target = names.reduce((group, name) => (group[name] ??= {}) as Record<string, unknown>, (names[0] === 'audio' ? patch : patch.settings) as Record<string, unknown>)
    target[last] = structuredClone(valueOf(defaults, key))
  }
  return patch
}

/** A default shortcut may have been given to something else meanwhile. Returns the first one that was, and what uses it now. */
export function findClash(keys: Key[], now: Values, defaults: Values, scenes: Pick<Scene, 'name' | 'hotkey'>[], platform: Platform): { key: Key; usedBy: Key | { scene: string } } | null {
  const hotkeys = Object.keys(now.settings.hotkeys).map((name) => `hotkeys.${name}` as `hotkeys.${keyof Hotkeys}`)
  for (const key of hotkeys.filter((name) => keys.includes(name))) {
    const wanted = valueOf(defaults, key)
    if (!wanted) continue
    const taken = (other: string | null): boolean => !!other && sameHotkey(other, wanted, platform)
    const usedBy = hotkeys.find((name) => !keys.includes(name) && taken(valueOf(now, name)))
    if (usedBy) return { key, usedBy }
    const scene = scenes.find(({ hotkey }) => taken(hotkey))
    if (scene) return { key, usedBy: { scene: scene.name } }
  }
  return null
}

const captured = (settings: Settings): string => {
  const { video, recordingFormat, showCursor, sceneTransition, clipLengthSec, saveFolder } = settings
  return JSON.stringify([clipQuality(settings), recordingQuality(settings), recordingFormat, showCursor, sceneTransition, clipLengthSec, saveFolder, video.encoder, video.effort])
}
export const merge = (settings: Settings, patch: SettingsPatch): Settings =>
  ({ ...settings, ...patch, hotkeys: { ...settings.hotkeys, ...patch.hotkeys }, video: { ...settings.video, ...patch.video } })
/** The recorder has to begin again to work differently, and then forgets what it kept. */
export const restartsRecorder = (settings: Settings, patch: SettingsPatch): boolean => captured(merge(settings, patch)) !== captured(settings)

/* ---------- In words ---------- */

const onOff = (on: boolean): string => (on ? 'On' : 'Off')
const percent = (share: number): string => `${Math.round(share * 100)}%`
export const decibels = (db: number): string => `${db > 0 ? '+' : db < 0 ? '−' : ''}${Math.abs(db)} dB`
export const mbps = (kbps: number): string => `${Number((kbps / 1000).toFixed(1))} Mbps`
export const VIDEO_NAMES = { h264: 'H.264', hevc: 'HEVC', av1: 'AV1' } as const
export const HEIGHT_NAMES = { 720: '720p', 1080: '1080p', 1440: '1440p', 2160: '4K' } as const
const CORNERS = { 'top-left': 'Top left', 'top-right': 'Top right', 'bottom-left': 'Bottom left', 'bottom-right': 'Bottom right' } as const
const LIMITS = { standard: 'Not boosted', level2: 'Level 2', level3: 'Level 3' } as const
export const capital = (word: string): string => word[0]!.toUpperCase() + word.slice(1)
const device = (id: string | null): string => (id === null ? 'Default device' : 'A chosen device')
const quoted = (text: string): string => (text ? `“${text}”` : 'Nothing')

type Say = { [K in Key]: (value: Chosen[K], platform: Platform) => string }
const keysInWords = (keys: string | null, platform: Platform): string => (keys ? keyCaps(keys, platform).join(platform === 'darwin' ? ' ' : ' + ') : 'No shortcut')

const SAY: Say = {
  clipLengthSec: (sec) => lengthInWords(sec * 1000),
  shortClipSec: (sec) => lengthInWords(sec * 1000),
  freshAfterClip: onOff, clippingOnLaunch: onOff, showCursor: onOff,
  sceneTransition: capital,
  qualityMode: (mode) => ({ fit: 'Fits Discord', high: 'Best picture', custom: 'Choose myself' })[mode],
  fps: (fps) => `${fps} fps`,
  'video.height': (height) => HEIGHT_NAMES[height],
  'video.codec': (codec) => VIDEO_NAMES[codec],
  'video.rateControl': (control) => ({ quality: 'Same look throughout', vbr: 'About a set rate', cbr: 'Exactly a set rate' })[control],
  'video.kbps': mbps,
  'video.quality': (level) => `${level} of 100`,
  'video.encoder': (id) => (id === 'auto' ? 'Automatic' : 'A chosen one'),
  'video.effort': (effort) => ({ speed: 'Fastest', balanced: 'Balanced', quality: 'Best picture' })[effort],
  recordingQuality: (quality) => (quality === 'same' ? 'Same as clips' : 'Better picture'),
  recordingFormat: (format) => format.toUpperCase(),
  audioKbps: (kbps) => `${kbps} kbps`,
  separateTracks: onOff,
  saveFolder: (path) => path,
  organise: (how) => ({ none: 'One folder', month: 'By month', app: 'By game or app' })[how],
  fileName: quoted,
  storageLimitGb: (gb) => (gb === null ? 'No limit' : formatSize(gb * 1024 * MIB)),
  deleteAfterDays: (days) => (days === null ? 'Never' : `After ${days} ${days === 1 ? 'day' : 'days'}`),
  deleteForGood: (forGood, platform) => (forGood ? 'Delete for good' : `Move to ${placeNames(platform).trash}`),
  confirmDelete: onOff,
  autoUpload: onOff,
  discordLimit: (limit) => LIMITS[limit],
  uploadMessage: quoted,
  shrinkToFit: onOff,
  playSound: onOff,
  soundVolume: percent,
  showNotifications: onOff,
  overlay: onOff,
  overlayCorner: (corner) => CORNERS[corner],
  'hotkeys.saveClip': keysInWords, 'hotkeys.saveShortClip': keysInWords, 'hotkeys.toggleRecording': keysInWords, 'hotkeys.addMarker': keysInWords,
  'hotkeys.screenshot': keysInWords, 'hotkeys.toggleClipping': keysInWords, 'hotkeys.toggleMic': keysInWords, 'hotkeys.toggleAutoUpload': keysInWords,
  theme: (theme) => (theme === 'system' ? 'Like the computer' : capital(theme)),
  accent: (accent) => accent === 'green' ? 'Original mint' : capital(accent),
  previewOnHover: onOff, pausePreview: onOff, launchAtLogin: onOff, closeToTray: onOff,
  'audio.system.deviceId': device,
  'audio.system.volume': percent,
  'audio.system.muted': (muted) => onOff(!muted),
  'audio.system.apps': (apps) => (apps === null ? 'Everything' : `${apps.length} chosen`),
  'audio.mic.deviceId': device,
  'audio.mic.volume': percent,
  'audio.mic.muted': (muted) => onOff(!muted),
  'audio.mic.noiseSuppression': onOff,
  'audio.mic.leveling': onOff,
  'audio.mic.gainDb': decibels,
  'audio.mic.gateDb': (db) => (db === null ? 'Off' : decibels(db)),
  'audio.mic.delayMs': (ms) => (ms ? `${ms} ms` : 'Off'),
}
export const CORNER_NAMES = CORNERS

export const inWords = <K extends Key>(values: Values, key: K, platform: Platform): string => SAY[key](valueOf(values, key), platform)
