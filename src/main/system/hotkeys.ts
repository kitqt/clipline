// Shortcuts that work in every app, including inside games.
import type { Hotkeys, Platform } from '@shared/types'
import type { HotkeyAction, HotkeyService, Log } from '../contracts'
import { Emitter } from '../emitter'

/**
 * Electron cannot tell a held key from a new press, and on Windows a held shortcut fires again and again:
 * first after about half a second, then every few hundredths. Each repeat restarts this wait.
 */
const REPEAT_MS = 650

type Modifier = 'command' | 'control' | 'alt' | 'shift'

const MODIFIERS: Record<string, Modifier | 'main'> = {
  command: 'command', cmd: 'command', super: 'command', meta: 'command',
  control: 'control', ctrl: 'control',
  commandorcontrol: 'main', cmdorctrl: 'main',
  alt: 'alt', option: 'alt', shift: 'shift',
}
const SAME_KEY: Record<string, string> = { enter: 'return', esc: 'escape' }
const FUNCTION_KEY = /^f([1-9]|1\d|2[0-4])$/
const MEDIA_KEY = /^media(nexttrack|previoustrack|stop|playpause)$/
const OTHER_KEY =
  /^([!-*,-~]|plus|space|tab|capslock|numlock|scrolllock|backspace|delete|insert|return|up|down|left|right|home|end|pageup|pagedown|escape|volume(up|down|mute)|printscreen|num(\d|dec|add|sub|mult|div))$/

/** Registering these would take them away from every other app, so nobody means to choose them. */
const EVERYDAY = { mac: 'acfhmnopqrstvwxz', other: 'acfnopqrstvwxyz' }
const SYSTEM = {
  mac: [
    'command+tab', 'command+space', 'command+`', 'command+,', 'command+alt+escape', 'command+control+q', 'command+shift+q',
    'command+control+f', 'command+control+space', 'command+shift+3', 'command+shift+4', 'command+shift+5',
    'control+up', 'control+down', 'control+left', 'control+right',
  ],
  other: ['alt+f4', 'alt+tab', 'alt+escape', 'alt+space', 'control+escape', 'control+shift+escape', 'control+alt+delete'],
}

const PURPOSE: Record<keyof Hotkeys, string> = {
  saveClip: 'to save a clip',
  saveShortClip: 'to save a short clip',
  toggleRecording: 'to start and stop recording',
  addMarker: 'to mark a moment',
  screenshot: 'to take a screenshot',
  toggleClipping: 'to turn clipping on and off',
  toggleMic: 'to mute and unmute your microphone',
  toggleAutoUpload: 'to turn auto-upload on and off',
}

interface Active {
  accelerator: string
  action: HotkeyAction
}

export function createHotkeyService(options: {
  globalShortcut: Pick<Electron.GlobalShortcut, 'register' | 'unregister'>
  log: Log
  platform?: Platform
}): HotkeyService {
  const { globalShortcut, log, platform = process.platform as Platform } = options
  const pressed = new Emitter<[HotkeyAction]>()
  const active = new Map<string, Active>()
  const lastPress = new Map<string, number>()

  const press = (id: string): void => {
    const now = performance.now()
    const before = lastPress.get(id)
    lastPress.set(id, now)
    if (before !== undefined && now - before < REPEAT_MS) return
    const item = active.get(id)
    if (item) pressed.emit(item.action)
  }
  const register = (accelerator: string, onPress: () => void): boolean => {
    try {
      return globalShortcut.register(accelerator, onPress)
    } catch (error) {
      log('hotkeys', `could not register ${accelerator}`, error)
      return false
    }
  }
  const release = (id: string): void => {
    const item = active.get(id)
    if (item) globalShortcut.unregister(item.accelerator)
    active.delete(id)
    lastPress.delete(id)
  }

  return {
    apply(bindings) {
      const wanted = new Map<string, Active>()
      const refused = new Set<Active>()
      for (const binding of bindings) {
        const { id, problem } = read(binding.accelerator, platform)
        if (problem || wanted.has(id)) refused.add(binding)
        else wanted.set(id, binding)
      }
      for (const id of [...active.keys()]) if (!wanted.has(id)) release(id)
      for (const [id, binding] of wanted) {
        if (active.has(id)) active.get(id)!.action = binding.action
        else if (register(binding.accelerator, () => press(id))) active.set(id, { ...binding })
        else refused.add(binding)
      }
      return bindings.filter((binding) => refused.has(binding))
    },
    check(accelerator) {
      const { id, problem } = read(accelerator, platform)
      if (problem) return { ok: false, reason: problem }
      const own = active.get(id)
      if (own) {
        const purpose = typeof own.action === 'string' ? PURPOSE[own.action] : 'to switch scenes'
        return { ok: false, reason: `You already use this shortcut ${purpose}. Choose a different one.` }
      }
      if (!register(accelerator, () => undefined)) {
        return { ok: false, reason: 'Another app or your computer is already using this shortcut. Choose a different one.' }
      }
      globalShortcut.unregister(accelerator)
      return { ok: true, reason: null }
    },
    onPressed: pressed.on,
    dispose() {
      for (const id of [...active.keys()]) release(id)
    },
  }
}

/** One spelling per key combination, so "Ctrl+Shift+S" and "Shift+Control+s" count as the same. */
function read(accelerator: string, platform: Platform): { id: string; problem: string | null } {
  const mac = platform === 'darwin'
  const modifiers = new Set<Modifier>()
  const keys: string[] = []
  for (const part of accelerator.toLowerCase().split('+').map((text) => text.trim())) {
    const modifier = MODIFIERS[part]
    if (modifier) modifiers.add(modifier === 'main' ? (mac ? 'command' : 'control') : modifier)
    else keys.push(SAME_KEY[part] ?? part)
  }
  const [key = ''] = keys
  const held = (['command', 'control', 'alt', 'shift'] as const).filter((name) => modifiers.has(name))
  const id = [...held, key].join('+')
  return { id, problem: findProblem(id, key, held, keys.length, mac) }
}

function findProblem(id: string, key: string, held: Modifier[], keyCount: number, mac: boolean): string | null {
  const worksAlone = FUNCTION_KEY.test(key) || MEDIA_KEY.test(key)
  if (keyCount !== 1 || !(worksAlone || OTHER_KEY.test(key))) {
    return `That cannot be used as a shortcut. Hold ${mac ? 'Command or Control' : 'Ctrl or Alt'} and press one other key.`
  }
  // Electron silently drops the Windows key, which would leave the bare letter registered everywhere.
  if (!mac && held.includes('command')) return 'Shortcuts with the Windows key cannot be used. Try Ctrl or Alt instead.'
  if (!worksAlone && held.every((name) => name === 'shift')) {
    const reason = held.length ? 'Shift on its own is used for typing.' : 'On its own, this key is needed for typing.'
    return `${reason} Hold ${mac ? 'Command or Control' : 'Ctrl or Alt'} as well.`
  }
  const everyday = held.length === 1 && held[0] === (mac ? 'command' : 'control') && EVERYDAY[mac ? 'mac' : 'other'].includes(key)
  if (everyday) return 'Other apps need this shortcut for everyday things like copying and saving. Choose a different one.'
  if (SYSTEM[mac ? 'mac' : 'other'].includes(id)) return 'Your computer uses this shortcut itself. Choose a different one.'
  return null
}
