import { describe, expect, it } from 'vitest'
import type { SceneCollection } from '@shared/types'
import { needsFnKey, readHotkey, sameHotkey, type HotkeyReading, type KeyLayout, type KeyPress } from '@/pages/Settings/accelerator'
import { captureSource, MAIN_DISPLAY, withCaptureSource } from '@/pages/Setup/captureLayer'

const press = (code: string, keyCode: number, held = ''): KeyPress => ({
  code, keyCode, ctrlKey: held.includes('ctrl'), altKey: held.includes('alt'), shiftKey: held.includes('shift'),
  metaKey: held.includes('meta'), altGraph: held.includes('graph'),
})
const accelerator = (reading: HotkeyReading) => (reading.state === 'done' ? reading.accelerator : reading.state)
const reason = (reading: HotkeyReading) => (reading.state === 'refused' ? reading.reason : reading.state)

const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'
const layout = (letters: string, extra: Record<string, string> = {}): KeyLayout =>
  new Map([...[...LETTERS].map((name, i) => [`Key${name}`, letters[i]!] as const), ...Object.entries(extra)])
const FRENCH = layout('qbcdefghijkl,nop' + 'arstuvzxyw', { Digit2: 'é', Semicolon: 'm', Comma: ';' })
const GERMAN = layout('abcdefghijklmnopqrstuvwxzy', { Semicolon: 'ö', Slash: '-' })
const RUSSIAN = layout('фисвуапршолдьтщзйкыегмцчня')

describe('reading a shortcut', () => {
  it('writes modifiers in each system’s order', () => {
    expect(accelerator(readHotkey(press('KeyK', 75, 'ctrl alt shift meta'), 'darwin', null))).toBe('Control+Alt+Shift+Command+K')
    expect(accelerator(readHotkey(press('KeyK', 75, 'ctrl alt shift'), 'win32', null))).toBe('Control+Alt+Shift+K')
    expect(accelerator(readHotkey(press('F10', 121, 'alt'), 'win32', null))).toBe('Alt+F10')
  })

  it('waits while only modifiers are held', () => {
    expect(readHotkey(press('AltLeft', 18, 'alt'), 'darwin', null)).toEqual({ state: 'waiting', held: 'Alt' })
    expect(readHotkey(press('ShiftRight', 16, 'ctrl shift'), 'win32', null)).toEqual({ state: 'waiting', held: 'Control+Shift' })
  })

  it('names letters by what the key types, not where it sits', () => {
    // The key at the US "Q" position types A in France.
    expect(accelerator(readHotkey(press('KeyQ', 65, 'alt'), 'darwin', FRENCH))).toBe('Alt+A')
    expect(accelerator(readHotkey(press('KeyQ', 65, 'alt'), 'win32', FRENCH))).toBe('Alt+A')
    expect(accelerator(readHotkey(press('Semicolon', 77, 'alt'), 'darwin', FRENCH))).toBe('Alt+M')
    expect(accelerator(readHotkey(press('Semicolon', 77, 'alt'), 'win32', FRENCH))).toBe('Alt+M')
    expect(accelerator(readHotkey(press('KeyY', 90, 'alt'), 'darwin', GERMAN))).toBe('Alt+Z')
  })

  it('ignores what Option turns the character into', () => {
    // Option+L types @ in Germany; only the plain letter counts.
    expect(accelerator(readHotkey(press('KeyL', 50, 'alt'), 'darwin', GERMAN))).toBe('Alt+L')
  })

  it('uses the US letter on layouts without Latin letters', () => {
    expect(accelerator(readHotkey(press('KeyS', 83, 'alt'), 'darwin', RUSSIAN))).toBe('Alt+S')
    expect(accelerator(readHotkey(press('KeyS', 83, 'alt'), 'win32', RUSSIAN))).toBe('Alt+S')
  })

  it('takes the digit row on Windows but not where macOS would bind the number pad instead', () => {
    expect(accelerator(readHotkey(press('Digit2', 50, 'alt'), 'win32', FRENCH))).toBe('Alt+2')
    expect(accelerator(readHotkey(press('Digit2', 50, 'alt'), 'darwin', FRENCH))).toBe('refused')
    expect(accelerator(readHotkey(press('Digit2', 50, 'alt'), 'darwin', null))).toBe('Alt+2')
  })

  it('accepts punctuation only when the name matches the key', () => {
    expect(accelerator(readHotkey(press('Slash', 189, 'alt'), 'win32', GERMAN))).toBe('Alt+-')
    expect(accelerator(readHotkey(press('Slash', 189, 'alt'), 'darwin', GERMAN))).toBe('Alt+-')
    expect(accelerator(readHotkey(press('Semicolon', 192, 'alt'), 'win32', GERMAN))).toBe('refused')
    expect(accelerator(readHotkey(press('Semicolon', 186, 'alt'), 'darwin', GERMAN))).toBe('refused')
  })

  it('knows the other keys', () => {
    expect(accelerator(readHotkey(press('ArrowUp', 38, 'ctrl'), 'win32', null))).toBe('Control+Up')
    expect(accelerator(readHotkey(press('Space', 32, 'alt shift'), 'darwin', null))).toBe('Alt+Shift+Space')
    expect(accelerator(readHotkey(press('Numpad5', 101, 'ctrl'), 'win32', null))).toBe('Control+num5')
    expect(accelerator(readHotkey(press('Numpad5', 101, 'ctrl'), 'darwin', null))).toBe('refused')
    expect(accelerator(readHotkey(press('F24', 135), 'win32', null))).toBe('F24')
    expect(accelerator(readHotkey(press('F24', 135), 'darwin', null))).toBe('refused')
    expect(accelerator(readHotkey(press('AudioVolumeUp', 175, 'alt'), 'win32', null))).toBe('refused')
  })

  it('refuses modifiers Windows would drop', () => {
    expect(reason(readHotkey(press('KeyK', 75, 'meta'), 'win32', null))).toMatch(/Windows key/)
    expect(reason(readHotkey(press('KeyE', 69, 'graph'), 'win32', null))).toMatch(/AltGr/)
  })
})

describe('comparing shortcuts', () => {
  it('sees through different spellings', () => {
    expect(sameHotkey('CommandOrControl+Shift+S', 'Shift+Command+S', 'darwin')).toBe(true)
    expect(sameHotkey('CommandOrControl+Shift+S', 'Control+Shift+S', 'win32')).toBe(true)
    expect(sameHotkey('CommandOrControl+Shift+S', 'Control+Shift+S', 'darwin')).toBe(false)
    expect(sameHotkey('Alt+F9', 'Alt+F10', 'darwin')).toBe(false)
  })

  it('mentions fn only for F1 to F12 on a Mac', () => {
    expect(needsFnKey('Alt+F10', 'darwin')).toBe(true)
    expect(needsFnKey('Alt+F13', 'darwin')).toBe(false)
    expect(needsFnKey('Alt+F', 'darwin')).toBe(false)
    expect(needsFnKey('Alt+F10', 'win32')).toBe(false)
  })
})

describe('choosing what clips show', () => {
  const rect = { x: 0, y: 0, width: 1920, height: 1080 }
  const layer = (id: string, source: SceneCollection['scenes'][0]['layers'][0]['source']) => ({ id, name: id, source, rect, visible: true, locked: false })
  const collection: SceneCollection = {
    activeSceneId: 'b',
    scenes: [
      { id: 'a', name: 'A', hotkey: null, layers: [layer('a1', MAIN_DISPLAY)] },
      { id: 'b', name: 'B', hotkey: null, layers: [layer('top', { kind: 'window', windowId: 'w' }), layer('cam', { kind: 'webcam', deviceId: 'c' }), layer('bottom', MAIN_DISPLAY)] },
    ],
  }
  it('changes only the bottom capture layer of the active scene', () => {
    const next = withCaptureSource(collection, { kind: 'game', windowId: null }, 'Game')
    expect(captureSource(next)).toEqual({ kind: 'game', windowId: null })
    expect(next.scenes[0]).toBe(collection.scenes[0])
    expect(next.scenes[1]!.layers.map((l) => l.source.kind)).toEqual(['window', 'webcam', 'game'])
  })
  it('adds a layer at the bottom when the scene captures nothing', () => {
    const bare: SceneCollection = { activeSceneId: 'b', scenes: [{ ...collection.scenes[1]!, layers: [collection.scenes[1]!.layers[1]!] }] }
    expect(captureSource(bare)).toBeNull()
    const next = withCaptureSource(bare, MAIN_DISPLAY, 'Main display')
    expect(next.scenes[0]!.layers.map((l) => l.source.kind)).toEqual(['webcam', 'display'])
  })
})
