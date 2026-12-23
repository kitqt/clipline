// The choices people make in Settings, kept in one JSON file.
import { copyFileSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, isAbsolute } from 'node:path'
import { DAY_MS, DISCORD_LIMIT_BYTES, MAX_CLIP_SEC, MIN_CLIP_SEC, VIDEO_KBPS } from '@shared/constants'
import { defaultSettings } from '@shared/defaults'
import { AppError } from '@shared/errors'
import type { SettingsPatch } from '@shared/ipc'
import type { Hotkeys, Platform, Settings, VideoSettings } from '@shared/types'
import type { Log, SettingsStore } from '../contracts'
import { Emitter } from '../emitter'

type Loose = Record<string, unknown>
type Check = (value: unknown) => boolean

const isBoolean: Check = (value) => typeof value === 'boolean'
const isOneOf = (...allowed: unknown[]): Check => (value) => allowed.includes(value)
const isNumber = (min: number, max: number): Check => (value) => typeof value === 'number' && value >= min && value <= max
const isWhole = (min: number, max: number): Check => (value) => Number.isInteger(value) && isNumber(min, max)(value)
const orNull = (check: Check): Check => (value) => value === null || check(value)
const isText = (max: number): Check => (value) => typeof value === 'string' && value.length <= max
const isObject = (value: unknown): value is Loose => typeof value === 'object' && value !== null && !Array.isArray(value)
const isHotkey: Check = (value) => value === null || (isText(100)(value) && value !== '')

const VALID: Record<Exclude<keyof Settings, 'hotkeys' | 'video'>, Check> = {
  setupComplete: isBoolean,
  advanced: isBoolean,
  clipLengthSec: isWhole(MIN_CLIP_SEC, MAX_CLIP_SEC),
  shortClipSec: isWhole(MIN_CLIP_SEC, MAX_CLIP_SEC),
  freshAfterClip: isBoolean,
  clippingOnLaunch: isBoolean,
  showCursor: isBoolean,
  sceneTransition: isOneOf('cut', 'fade'),
  qualityMode: isOneOf('fit', 'high', 'custom'),
  fps: isOneOf(30, 60, 120),
  recordingQuality: isOneOf('same', 'high'),
  recordingFormat: isOneOf('mp4', 'mkv'),
  audioKbps: isOneOf(96, 128, 160, 192, 256, 320),
  separateTracks: isBoolean,
  saveFolder: (value) => typeof value === 'string' && isAbsolute(value),
  organise: isOneOf('none', 'month', 'app'),
  // Without the time, two clips of one day would want the same name.
  fileName: (value) => isText(120)(value) && String(value).includes('{time}') && !/[\\/:*?"<>|]/.test(String(value)),
  storageLimitGb: orNull(isNumber(1, 100_000)),
  deleteAfterDays: orNull(isWhole(1, 3650)),
  deleteForGood: isBoolean,
  confirmDelete: isBoolean,
  confirmDeleteAfter: orNull((value) => isNumber(0, Date.now() + DAY_MS + 60_000)(value)),
  autoUpload: isBoolean,
  discordLimit: isOneOf(...Object.keys(DISCORD_LIMIT_BYTES)),
  uploadMessage: isText(500),
  shrinkToFit: isBoolean,
  playSound: isBoolean,
  soundVolume: isNumber(0, 1),
  showNotifications: isBoolean,
  overlay: isBoolean,
  overlayCorner: isOneOf('top-left', 'top-right', 'bottom-left', 'bottom-right'),
  theme: isOneOf('dark', 'black', 'light', 'system'),
  accent: isOneOf('glacier', 'afterglow', 'apex', 'velvet', 'blue', 'violet', 'green', 'orange', 'pink', 'grey'),
  previewOnHover: isBoolean,
  pausePreview: isBoolean,
  launchAtLogin: isBoolean,
  closeToTray: isBoolean,
}
/** Settings that are small groups: a change may name only some of their values. */
const GROUPS: { hotkeys: Record<keyof Hotkeys, Check>; video: Record<keyof VideoSettings, Check> } = {
  hotkeys: {
    saveClip: isHotkey, saveShortClip: isHotkey, toggleRecording: isHotkey, addMarker: isHotkey, screenshot: isHotkey,
    toggleClipping: isHotkey, toggleMic: isHotkey, toggleAutoUpload: isHotkey,
  },
  video: {
    height: isOneOf(720, 1080, 1440, 2160),
    codec: isOneOf('h264', 'hevc', 'av1'),
    rateControl: isOneOf('quality', 'vbr', 'cbr'),
    kbps: isWhole(VIDEO_KBPS.min, VIDEO_KBPS.max),
    quality: isWhole(1, 100),
    encoder: (value) => isText(200)(value) && value !== '',
    effort: isOneOf('speed', 'balanced', 'quality'),
  },
}
const PLAIN_KEYS = Object.keys(VALID) as (keyof typeof VALID)[]
const GROUP_KEYS = Object.keys(GROUPS) as (keyof typeof GROUPS)[]

const ADVICE: Partial<Record<keyof Settings, string>> = {
  clipLengthSec: `Clips can be from ${MIN_CLIP_SEC} seconds to ${MAX_CLIP_SEC / 60} minutes long. Choose a length in between.`,
  shortClipSec: `Clips can be from ${MIN_CLIP_SEC} seconds to ${MAX_CLIP_SEC / 60} minutes long. Choose a length in between.`,
  saveFolder: 'That folder cannot be used. Choose a different one for your clips.',
  fileName: 'File names need {time} so that no two are the same, and cannot contain \\ / : * ? " < > |',
  video: `Choose between ${VIDEO_KBPS.min / 1000} and ${VIDEO_KBPS.max / 1000} Mbps.`,
  uploadMessage: 'That message is too long. Keep it under 500 characters.',
  storageLimitGb: 'Choose a limit of at least 1 GB.',
  deleteAfterDays: 'Choose at least 1 day.',
  hotkeys: 'That shortcut cannot be used. Choose a different one.',
}

export function createSettingsStore(options: {
  file: string
  defaults: { saveFolder: string; platform: Platform }
  log: Log
}): SettingsStore {
  const { file, defaults, log } = options
  const changed = new Emitter<[Settings, Settings]>()
  const fresh = (): Settings => defaultSettings(defaults.platform, defaults.saveFolder)
  let current = load(file, fresh(), log)

  function store(next: Settings): Settings {
    if (JSON.stringify(next) === JSON.stringify(current)) return structuredClone(current)
    try {
      writeAtomically(file, JSON.stringify(next, null, 2))
    } catch (error) {
      log('settings', 'could not save', error)
      throw new AppError('save_failed', 'Your settings could not be saved. Check that your disk is not full, then try again.')
    }
    const previous = current
    current = next
    changed.emit(structuredClone(next), structuredClone(previous))
    return structuredClone(next)
  }

  return {
    get: () => structuredClone(current),
    defaults: fresh,
    update: (patch) => store(merge(current, patch)),
    replace: (settings) => store(pick(settings, fresh(), log)),
    onChange: changed.on,
  }
}

/** Copies the known, changed fields of the patch, or throws without changing anything. */
function merge(current: Settings, patch: SettingsPatch): Settings {
  const refuse = (key: keyof Settings): never => {
    throw new AppError('invalid_setting', ADVICE[key] ?? 'That setting could not be changed. Restart the app and try again.')
  }
  const next: Loose = structuredClone(current) as unknown as Loose
  for (const key of PLAIN_KEYS) {
    if (patch[key] === undefined) continue
    if (!VALID[key](patch[key])) refuse(key)
    next[key] = patch[key]
  }
  for (const group of GROUP_KEYS) {
    const changes: unknown = patch[group]
    if (changes === undefined) continue
    if (!isObject(changes)) return refuse(group)
    for (const [key, valid] of Object.entries(GROUPS[group])) {
      if (changes[key] === undefined) continue
      if (!valid(changes[key])) refuse(group)
      ;(next[group] as Loose)[key] = changes[key]
    }
  }
  return next as unknown as Settings
}

function load(file: string, defaults: Settings, log: Log): Settings {
  let saved: unknown
  try {
    saved = JSON.parse(readFileSync(file, 'utf8'))
    if (!isObject(saved)) throw new Error('not a JSON object')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
      log('settings', 'file was damaged, starting from the defaults', error)
      keepBadCopy(file)
    }
    return defaults
  }
  return pick(saved, defaults, log)
}

/** One unusable value costs only that value, never the rest. */
function pick(saved: unknown, defaults: Settings, log: Log): Settings {
  const result = structuredClone(defaults) as unknown as Loose
  if (!isObject(saved)) return defaults
  const take = (source: Loose, target: Loose, key: string, valid: Check): void => {
    if (!(key in source)) return
    if (valid(source[key])) target[key] = source[key]
    else log('settings', `ignored an unusable value for ${key}`)
  }
  for (const key of PLAIN_KEYS) take(saved, result, key, VALID[key])
  for (const group of GROUP_KEYS) {
    const values = saved[group]
    if (isObject(values)) for (const [key, valid] of Object.entries(GROUPS[group])) take(values, result[group] as Loose, key, valid)
  }
  return result as unknown as Settings
}

function keepBadCopy(file: string): void {
  try {
    copyFileSync(file, `${file}.bad`)
  } catch {
    // Only a courtesy for finding out what went wrong.
  }
}

function writeAtomically(file: string, text: string): void {
  const temporary = `${file}.tmp`
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(temporary, text, { flush: true })
  try {
    renameSync(temporary, file)
  } catch {
    // Windows refuses while a virus scanner or backup has the file open.
    copyFileSync(temporary, file)
    rmSync(temporary, { force: true })
  }
}
