import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AppError } from '@shared/errors'
import type { SettingsPatch } from '@shared/ipc'
import type { Platform } from '@shared/types'
import { createSecretStore } from '../../src/main/system/secrets'
import { createSettingsStore } from '../../src/main/system/settings'

let dir: string
let file: string
const log = vi.fn()

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'clipline-system-'))
  file = join(dir, 'nested', 'data.json')
  log.mockClear()
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const damaged = (text: string): void => {
  file = join(dir, 'data.json')
  writeFileSync(file, text)
}

describe('settings', () => {
  const folder = join(tmpdir(), 'clips')
  const open = (platform: Platform = 'darwin') => createSettingsStore({ file, defaults: { saveFolder: folder, platform }, log })

  it('starts from safe defaults, with auto-upload off', () => {
    expect(open().get()).toEqual(open().defaults())
    expect(open().get()).toMatchObject({
      setupComplete: false, advanced: false, clipLengthSec: 30, qualityMode: 'fit', fps: 60, saveFolder: folder,
      autoUpload: false, shrinkToFit: false, launchAtLogin: false,
      // Nothing is ever deleted unasked.
      confirmDelete: true, confirmDeleteAfter: null, deleteForGood: false, storageLimitGb: null, deleteAfterDays: null,
      hotkeys: { saveClip: 'Control+Command+C', toggleRecording: 'Control+Command+R', toggleAutoUpload: null },
    })
    expect(open('win32').get().hotkeys).toMatchObject({ saveClip: 'Control+F10', toggleRecording: 'Control+F9', toggleAutoUpload: null })
    expect(log).not.toHaveBeenCalled()
  })

  it('starts with Glacier and remembers every named palette and earlier colour after reopening', () => {
    expect(open().get().accent).toBe('glacier')
    for (const accent of ['afterglow', 'apex', 'velvet', 'green', 'blue', 'violet', 'orange', 'pink', 'grey', 'glacier'] as const) {
      open().update({ accent })
      expect(open().get().accent).toBe(accent)
    }
    expect(open().replace({ accent: 'missing' }).accent).toBe('glacier')
  })

  it('keeps changes for next time and merges shortcuts and video one level deep', () => {
    open().update({ clipLengthSec: 45, hotkeys: { toggleAutoUpload: 'F7' }, video: { height: 1440 } })
    const again = open().get()
    expect(again.clipLengthSec).toBe(45)
    expect(again.hotkeys).toMatchObject({ saveClip: 'Control+Command+C', toggleRecording: 'Control+Command+R', toggleAutoUpload: 'F7' })
    expect(again.video).toEqual({ ...open().defaults().video, height: 1440 })
    expect(existsSync(`${file}.tmp`)).toBe(false)
  })

  it('replaces everything at once for a restored copy, keeping defaults for what it cannot use', () => {
    const store = open()
    store.update({ clipLengthSec: 45, theme: 'black' })
    const heard = vi.fn()
    store.onChange(heard)
    const next = store.replace({ clipLengthSec: 60, fps: 'fast', video: { height: 2160, kbps: 1 } })
    expect(next).toEqual({ ...store.defaults(), clipLengthSec: 60, video: { ...store.defaults().video, height: 2160 } })
    expect(heard).toHaveBeenCalledOnce()
    expect(store.replace('nonsense')).toEqual(store.defaults())
  })

  it('reports a change once, with the old and new values, and stays quiet when nothing changed', () => {
    const store = open()
    const heard = vi.fn()
    store.onChange(heard)
    store.update({ fps: 60, hotkeys: {} })
    expect(heard).not.toHaveBeenCalled()
    store.update({ fps: 30 })
    expect(heard).toHaveBeenCalledOnce()
    expect(heard.mock.calls[0]!.map((settings) => settings.fps)).toEqual([30, 60])
  })

  it.each<[string, unknown]>([
    ['too short', { clipLengthSec: 4 }], ['too long', { clipLengthSec: 601 }], ['not whole', { clipLengthSec: 30.5 }],
    ['fps', { fps: 144 }], ['quality', { qualityMode: 'ultra' }], ['limit', { discordLimit: 'toString' }],
    ['folder', { saveFolder: 'clips' }], ['switch', { autoUpload: 'yes' }], ['shortcut', { hotkeys: { saveClip: 5 } }],
    ['file name without a time', { fileName: '{app}' }], ['file name with a slash', { fileName: 'a/{time}' }],
    ['video speed', { video: { kbps: 50 } }], ['no question for a year', { confirmDeleteAfter: Date.now() + 365 * 86_400_000 }],
  ])('refuses an unusable value and changes nothing: %s', (_name, patch) => {
    const store = open()
    const before = store.get()
    expect(() => store.update({ playSound: false, ...(patch as SettingsPatch) })).toThrow(AppError)
    expect(store.get()).toEqual(before)
    expect(existsSync(file)).toBe(false)
  })

  it('loses only the bad fields of a file', () => {
    damaged(JSON.stringify({
      clipLengthSec: '30', fps: 30, qualityMode: null, launchAtLogin: true, later: { version: 9 },
      hotkeys: { saveClip: 7, toggleRecording: null, other: 'x' },
    }))
    expect(open().get()).toMatchObject({
      clipLengthSec: 30, fps: 30, qualityMode: 'fit', launchAtLogin: true,
      hotkeys: { saveClip: 'Control+Command+C', toggleRecording: null, toggleAutoUpload: null },
    })
    expect(open().get()).not.toHaveProperty('later')
  })

  it.each(['{"fps": 30', '', '[]', 'null'])('starts afresh from a damaged file (%j) and keeps a copy', (text) => {
    damaged(text)
    const store = open()
    expect(store.get().fps).toBe(60)
    expect(readFileSync(`${file}.bad`, 'utf8')).toBe(text)
    store.update({ fps: 30 })
    expect(open().get().fps).toBe(30)
  })

  it('cannot be changed through the object it hands out', () => {
    const store = open()
    store.get().hotkeys.saveClip = 'F1'
    expect(store.get().hotkeys.saveClip).toBe('Control+Command+C')
  })

  it('says so when the disk refuses, and keeps the old value', () => {
    writeFileSync(join(dir, 'nested'), 'a file where the folder should be')
    const store = open()
    expect(() => store.update({ fps: 30 })).toThrow(/could not be saved/)
    expect(store.get().fps).toBe(60)
  })
})

describe('secrets', () => {
  /** Reversible stand-in for the keychain */
  const keychain = (available = true) => ({
    isEncryptionAvailable: () => available,
    encryptString: (text: string) => Buffer.from([...text].reverse().join('')),
    decryptString: (bytes: Buffer) => [...bytes.toString()].reverse().join(''),
  })
  const open = (safeStorage = keychain()) => createSecretStore({ file, safeStorage, log })

  it('keeps values encrypted, readable only by their owner', () => {
    open().set('webhook', 'my-secret-token')
    expect(readFileSync(file, 'utf8')).not.toContain('my-secret-token')
    if (process.platform !== 'win32') expect(statSync(file).mode & 0o777).toBe(0o600)
    expect(open().get('webhook')).toBe('my-secret-token')
    expect(open().get('__proto__')).toBeNull()
  })

  it('refuses to store anything without encryption', () => {
    expect(() => open(keychain(false)).set('webhook', 'my-secret-token')).toThrow(AppError)
    expect(existsSync(file)).toBe(false)
  })

  it('treats values it cannot decrypt as missing, without losing the others', () => {
    const store = open()
    store.set('a', '1')
    store.set('b', '2')
    const locked = open({ ...keychain(), decryptString: () => { throw new Error('locked') } })
    expect(locked.get('a')).toBeNull()
    locked.delete('a')
    expect([open().get('a'), open().get('b')]).toEqual([null, '2'])
  })

  it('survives a damaged file and never logs its contents', () => {
    damaged('{"webhook": "c2VjcmV0"')
    const store = open()
    expect(store.get('webhook')).toBeNull()
    expect(existsSync(`${file}.bad`)).toBe(true)
    expect(JSON.stringify(log.mock.calls)).not.toContain('c2VjcmV0')
    store.set('webhook', 'new')
    expect(open().get('webhook')).toBe('new')
  })
})
