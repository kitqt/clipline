// Translates the app's layers and sound settings into the engine's source types, and the engine's lists back. Pure.
// Names and settings come from Streamlabs' OBS fork 32.1.1sl33, which renames some macOS sources.
import type { DeviceOption, DisplayOption, LayerSource, Platform, WindowOption } from '@shared/types'
import { PRIMARY_DISPLAY } from '@shared/constants'
import type { OsnListItem } from './osn'

export interface SourceSpec {
  type: string
  settings: Record<string, unknown>
}

/** What the person has allowed this app to see and hear */
export interface Grants {
  screen: boolean
  microphone: boolean
  camera: boolean
}

export type SoundKind = 'system' | 'mic'

export const MAC_SCREEN = 'mac_screen_capture'
export const MAC_SYSTEM_SOUND = 'sck_audio_capture'
export const WINDOWS_APP_SOUND = 'wasapi_process_output_capture'
const MAC_DISPLAY = 0
const MAC_WINDOW = 1
/** What sck_audio_capture records */
const MAC_ALL_SOUND = 0
const MAC_APP_SOUND = 1
/** When a window's title changes, keep following the same program. */
const MATCH_PROGRAM = 2
/**
 * Windows' newer way of capturing a display or a window. For windows the engine would use it only with programs it knows
 * and read the others in an old way that gives a black picture for games and everything else drawn by the graphics card.
 */
export const WINDOWS_GRAPHICS_CAPTURE = 2

/**
 * The interface measures text in the browser's sans-serif font, which is this one on each system. On Windows a font's
 * size is the height of its whole line instead of its letters, which for Arial is 1.117 times as much.
 */
const fontOf = (size: number, platform: Platform): object => ({
  ...(platform === 'darwin' ? { face: 'Helvetica', size: Math.round(size) } : { face: 'Arial', size: Math.round(size * 1.117) }),
  style: 'Regular', flags: 0,
})

/** "#RRGGBB" to the engine's 0xBBGGRR. Anything else becomes white. */
export function toEngineColor(color: string): number {
  const match = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(color)
  return match ? parseInt(`${match[3]}${match[2]}${match[1]}`, 16) : 0xffffff
}

/** The setting that shows or hides the mouse pointer, per source type */
export const CURSOR_SETTINGS: Record<string, string> = {
  [MAC_SCREEN]: 'show_cursor', monitor_capture: 'capture_cursor', window_capture: 'cursor', game_capture: 'capture_cursor',
}

/** Null when this computer has no way to show the source. */
export function layerSpec(source: LayerSource, platform: Platform, primaryDisplay: () => string | null, showCursor = true): SourceSpec | null {
  const mac = platform === 'darwin'
  switch (source.kind) {
    case 'display': {
      const display = source.displayId === PRIMARY_DISPLAY ? primaryDisplay() : source.displayId
      if (!display) return null
      return mac
        ? { type: MAC_SCREEN, settings: { type: MAC_DISPLAY, display_uuid: display, show_cursor: showCursor } }
        : { type: 'monitor_capture', settings: { monitor_id: display, capture_cursor: showCursor } }
    }
    case 'window':
      return mac
        ? { type: MAC_SCREEN, settings: { type: MAC_WINDOW, window: Number(source.windowId), show_cursor: showCursor } }
        : {
            type: 'window_capture',
            settings: { window: source.windowId, priority: MATCH_PROGRAM, method: WINDOWS_GRAPHICS_CAPTURE, cursor: showCursor, capture_audio: false },
          }
    case 'game':
      if (mac) return null
      return {
        type: 'game_capture',
        settings: {
          ...(source.windowId ? { capture_mode: 'window', window: source.windowId } : { capture_mode: 'any_fullscreen' }),
          priority: MATCH_PROGRAM, capture_cursor: showCursor, capture_audio: false,
        },
      }
    case 'webcam':
      return mac
        ? { type: 'macos_avcapture', settings: { device: source.deviceId, use_preset: true, enable_audio: false } }
        : { type: 'dshow_input', settings: { video_device_id: source.deviceId } }
    case 'image':
      return { type: 'image_source', settings: { file: source.path } }
    case 'text': {
      const font = fontOf(source.fontSize, platform)
      const color = toEngineColor(source.color)
      const opaque = 0xff000000 + color
      return mac
        ? { type: 'text_ft2_source_v2', settings: { text: source.text, font, color1: opaque, color2: opaque } }
        : { type: 'text_gdiplus_v3', settings: { text: source.text, font, color, opacity: 100 } }
    }
    case 'color':
      return { type: 'color_source_v3', settings: { color: 0xff000000 + toEngineColor(source.color) } }
  }
}

export function soundSpec(kind: SoundKind, deviceId: string | null, platform: Platform): SourceSpec {
  const settings = { device_id: deviceId ?? 'default' }
  if (kind === 'mic') return { type: platform === 'darwin' ? 'coreaudio_input_capture' : 'wasapi_input_capture', settings }
  return platform === 'darwin' ? { type: MAC_SYSTEM_SOUND, settings: { type: MAC_ALL_SOUND } } : { type: 'wasapi_output_capture', settings }
}

/** `app` is an id from parseAudioApps. */
export const appSoundSpec = (app: string, platform: Platform): SourceSpec =>
  platform === 'darwin'
    ? { type: MAC_SYSTEM_SOUND, settings: { type: MAC_APP_SOUND, application: app } }
    // Neither the title nor the kind of window matters, so the program is also found again after a restart.
    : { type: WINDOWS_APP_SOUND, settings: { window: `::${app}`, priority: MATCH_PROGRAM } }

/** Opening a source without permission makes macOS ask at a random moment, or gives a black picture. */
export function isAllowed(spec: SourceSpec, grants: Grants): boolean {
  switch (spec.type) {
    case MAC_SCREEN:
    case MAC_SYSTEM_SOUND: return grants.screen
    case 'macos_avcapture':
    case 'dshow_input': return grants.camera
    case 'coreaudio_input_capture':
    case 'wasapi_input_capture': return grants.microphone
    default: return true
  }
}

/** "Built-in Display: 1512x982 @ 0,0", the same on both systems. The main display is always at 0,0. */
export function parseDisplays(items: OsnListItem[]): DisplayOption[] {
  return items.flatMap(({ name, value }) => {
    const match = /^(.*): (\d+)x(\d+) @ (-?\d+),(-?\d+)/.exec(name)
    if (!match || !value) return []
    const [, label, width, height, x, y] = match
    // Windows has no name for a laptop's own screen, and the engine calls some others "[OBS: Unknown]".
    return [{ id: String(value), name: label && label !== '[OBS: Unknown]' ? label : 'Display', width: Number(width), height: Number(height), primary: x === '0' && y === '0' }]
  })
}

/**
 * "[Safari] Start page" on macOS, "[chrome.exe]: Start page" on Windows. There, windows of one program with the same title
 * also have the same id, and the engine takes the first of them.
 */
export function parseWindows(items: OsnListItem[]): WindowOption[] {
  const windows = new Map<string, WindowOption>()
  for (const { name, value } of items) {
    const match = /^\[(.+?)\]:? (.+)$/s.exec(name)
    const id = String(value)
    if (match && value && !windows.has(id)) windows.set(id, { id, app: match[1]!.replace(/\.exe$/i, ''), title: match[2]! })
  }
  return [...windows.values()]
}

/**
 * Programs whose sound can be recorded on its own. macOS lists them itself; on Windows they come from the list of windows,
 * where an id is "title:class:program".
 */
export function parseAudioApps(items: OsnListItem[], platform: Platform): DeviceOption[] {
  const apps = new Map<string, string>()
  for (const { name, value } of items) {
    const id = platform === 'darwin' ? String(value) : (String(value).split(':')[2] ?? '')
    const label = platform === 'darwin' ? name : (/^\[(.+?)\]/.exec(name)?.[1] ?? '').replace(/\.exe$/i, '')
    if (id.trim() && label.trim() && !apps.has(id)) apps.set(id, label)
  }
  return [...apps].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name))
}

/** The default device is left out: the app offers that choice itself. */
export function parseDevices(devices: { id: string; description: string }[]): DeviceOption[] {
  return devices.filter(({ id }) => id && id !== 'default').map(({ id, description }) => ({ id, name: description }))
}

/** On Windows the engine lists a camera as "name:path", yet expects these signs inside a name or path to be written differently. */
export function parseCameras(devices: { id: string; description: string }[], platform: Platform): DeviceOption[] {
  if (platform === 'darwin') return parseDevices(devices)
  const encode = (text: string): string => text.replaceAll('#', '#22').replaceAll(':', '#3A')
  return parseDevices(devices.map(({ id, description }) => ({ id: `${encode(description)}:${encode(id.slice(description.length + 1))}`, description })))
}

/**
 * Left alone, many cameras on Windows start with a small and nearly square picture; macOS asks for a wide one by itself.
 * So ask for the largest wide size up to 1280 x 720, which is plenty for a layer. Without a good one the camera decides.
 */
export function cameraSize(sizes: OsnListItem[]): Record<string, unknown> {
  const wide = sizes.flatMap(({ value }) => {
    const [width = 0, height = 0] = String(value).split('x').map(Number)
    return width * 9 === height * 16 && width >= 640 && width <= 1280 ? [width] : []
  })
  const width = Math.max(0, ...wide)
  return width ? { res_type: 1, resolution: `${width}x${(width * 9) / 16}` } : {}
}
