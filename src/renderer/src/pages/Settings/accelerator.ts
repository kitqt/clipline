// Turns key presses into Electron accelerators such as "Alt+F10".
//
// Electron names letters, digits and punctuation by what the key types on the current layout, on both
// macOS and Windows, not by where the key sits. KeyboardEvent.code gives the position, so for those keys
// it has to go through the layout: on a French keyboard the key at "KeyQ" types A and must become "A".
import type { Platform } from '@shared/types'

/** What each key types with nothing held, by KeyboardEvent.code (navigator.keyboard.getLayoutMap()). */
export type KeyLayout = ReadonlyMap<string, string>

export interface KeyPress {
  code: string
  /** On Windows this is the virtual key that a shortcut is registered with */
  keyCode: number
  ctrlKey: boolean
  altKey: boolean
  shiftKey: boolean
  metaKey: boolean
  /** The AltGr key is held */
  altGraph: boolean
}

export type HotkeyReading =
  | { state: 'waiting'; held: string } // only modifier keys so far
  | { state: 'done'; accelerator: string }
  | { state: 'refused'; reason: string }

const MODIFIER = /^(Control|Shift|Alt|Meta|OS)(Left|Right)?$|^(CapsLock|Fn|FnLock)$/
const NAMED: Record<string, string> = {
  Space: 'Space', Enter: 'Return', Tab: 'Tab', Backspace: 'Backspace', Delete: 'Delete', Insert: 'Insert',
  ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right',
  Home: 'Home', End: 'End', PageUp: 'PageUp', PageDown: 'PageDown',
}
const NUMPAD: Record<string, string> = {
  NumpadAdd: 'numadd', NumpadSubtract: 'numsub', NumpadMultiply: 'nummult', NumpadDivide: 'numdiv',
}
const US_PUNCTUATION: Record<string, string> = {
  Minus: '-', Equal: '=', BracketLeft: '[', BracketRight: ']', Backslash: '\\', Semicolon: ';', Quote: "'",
  Backquote: '`', Comma: ',', Period: '.', Slash: '/',
}
/** The character Electron uses for each Windows punctuation key code. */
const WINDOWS_PUNCTUATION: Record<number, string> = {
  186: ';', 187: '=', 188: ',', 189: '-', 190: '.', 191: '/', 192: '`', 219: '[', 220: '\\', 221: ']', 222: "'",
}

/** Whether the result is a sensible choice, and free to use, is for the main process to say (hotkeys:check). */
export function readHotkey(press: KeyPress, platform: Platform, layout: KeyLayout | null): HotkeyReading {
  const mac = platform === 'darwin'
  const held = heldModifiers(press, mac)
  if (MODIFIER.test(press.code)) return { state: 'waiting', held: held.join('+') }
  // Windows drops the Windows key when registering, which would leave the plain key taken everywhere.
  if (!mac && press.metaKey) return refuse('The Windows key can’t be part of a shortcut. Try Ctrl, Alt or Shift.')
  if (!mac && press.altGraph) return refuse('AltGr can’t be part of a shortcut. Use the Alt key on the left.')

  const key = functionKey(press.code, mac) ?? NAMED[press.code] ?? numpadKey(press, mac) ?? typedKey(press, mac, layout)
  if (!key) return refuse('That key can’t be used. Try a letter or one of the F keys.')
  return { state: 'done', accelerator: [...held, key].join('+') }
}

/** The modifiers held right now, in the order each system writes them. */
export function heldModifiers(press: Pick<KeyPress, 'ctrlKey' | 'altKey' | 'shiftKey' | 'metaKey'>, mac: boolean): string[] {
  return [press.ctrlKey && 'Control', press.altKey && 'Alt', press.shiftKey && 'Shift', mac && press.metaKey && 'Command'].filter(
    (name): name is string => !!name,
  )
}

function refuse(reason: string): HotkeyReading {
  return { state: 'refused', reason }
}

function functionKey(code: string, mac: boolean): string | null {
  const number = Number(/^F(\d{1,2})$/.exec(code)?.[1])
  return number >= 1 && number <= (mac ? 20 : 24) ? code : null
}

/** macOS registers number pad digits as the ones above the letters, so they are only offered on Windows. */
function numpadKey({ code, keyCode }: KeyPress, mac: boolean): string | null {
  if (mac) return null
  return keyCode >= 96 && keyCode <= 105 ? `num${keyCode - 96}` : (NUMPAD[code] ?? null)
}

function typedKey({ code, keyCode }: KeyPress, mac: boolean, layout: KeyLayout | null): string | null {
  const us = /^(?:Key|Digit)(.)$/.exec(code)?.[1] ?? US_PUNCTUATION[code]
  if (!us) return null
  const char = (layout?.get(code) ?? us).toUpperCase()
  if (!mac) {
    if ((keyCode >= 48 && keyCode <= 57) || (keyCode >= 65 && keyCode <= 90)) return String.fromCharCode(keyCode)
    // Elsewhere the same key code types something else, and the shortcut would be shown wrongly.
    return WINDOWS_PUNCTUATION[keyCode] === char ? char : null
  }
  if (/^[A-Z0-9]$/.test(char) || Object.values(US_PUNCTUATION).includes(char)) return char
  // Cyrillic, Greek and so on: when no key types the letter, macOS uses its place on a US keyboard.
  const elsewhere = [...(layout?.values() ?? [])].some((value) => value.toUpperCase() === us)
  return /^[A-Z]$/.test(us) && !elsewhere ? us : null
}

/** Do two accelerators mean the same keys, however they are written? */
export function sameHotkey(a: string, b: string, platform: Platform): boolean {
  const names: Record<string, string> = {
    commandorcontrol: platform === 'darwin' ? 'command' : 'control',
    cmdorctrl: platform === 'darwin' ? 'command' : 'control',
    cmd: 'command', super: 'command', meta: 'command', ctrl: 'control', option: 'alt', enter: 'return',
  }
  const plain = (keys: string): string =>
    keys.toLowerCase().split('+').map((key) => names[key] ?? key).sort().join('+')
  return plain(a) === plain(b)
}

/** Apple keyboards use F1 to F12 for brightness and sound unless fn is held too. */
export function needsFnKey(accelerator: string, platform: Platform): boolean {
  return platform === 'darwin' && /(^|\+)F([1-9]|1[0-2])$/.test(accelerator)
}
