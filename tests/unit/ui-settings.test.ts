import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { DAY_MS, MIB } from '@shared/constants'
import { defaultAudio, defaultSettings } from '@shared/defaults'
import type { Clip, Platform } from '@shared/types'
import { ENTRIES, search, SECTIONS, type About } from '@/pages/Settings/catalog'
import { diskShares, wouldDelete } from '@/pages/Settings/cleanup'
import { readNumber } from '@/pages/Settings/numbers'
import { sizesOf } from '@/pages/Settings/picture'
import { fileNameExample, insertToken, messageExample, patternProblem, subfolderExample } from '@/pages/Settings/tokens'
import { findClash, inWords, isChanged, resetPatch, restartsRecorder, type Key, type Values } from '@/pages/Settings/values'
import { chooseForCleanUp } from '../../src/main/library/cleanup'
import { fileNameFor } from '../../src/main/library/names'
import { createSettingsStore } from '../../src/main/system/settings'

const values = (platform: Platform = 'win32'): Values => ({ settings: defaultSettings(platform, '/clips'), audio: defaultAudio() })
const about: About = { name: 'Clipline', platform: 'win32', discordConfigured: true }
const NOW = new Date(2026, 11, 22, 14, 5, 9).getTime()

describe('the list of settings', () => {
  it('reaches every value a person can change, each one once', () => {
    const { settings, audio } = values()
    const { hotkeys, video, ...plain } = settings
    const all = [
      ...Object.keys(plain).filter((key) => !['setupComplete', 'advanced', 'confirmDeleteAfter'].includes(key)),
      ...Object.keys(hotkeys).map((key) => `hotkeys.${key}`), ...Object.keys(video).map((key) => `video.${key}`),
      ...Object.keys(audio.system).map((key) => `audio.system.${key}`), ...Object.keys(audio.mic).map((key) => `audio.mic.${key}`),
    ]
    expect(ENTRIES.flatMap(({ keys = [] }) => [...keys]).sort()).toEqual(all.sort())
  })

  it('has the sections other pages ask for, and no id twice', () => {
    expect(SECTIONS.map(({ id }) => id)).toEqual(['clips', 'quality', 'sound', 'shortcuts', 'storage', 'discord', 'notices', 'app'])
    expect(new Set(ENTRIES.map(({ id }) => id)).size).toBe(ENTRIES.length)
  })
})

describe('searching settings', () => {
  const ids = (query: string, where = about) => search(query, where).flatMap(({ entries }) => entries.map(({ id }) => id))
  const first = (query: string) => search(query, about)[0]?.section

  it('knows everyday words', () => {
    expect(first('mic')).toBe('sound')
    expect(ids('mic')).toContain('keyMic')
    expect(ids('fps')).toContain('fps')
    expect(first('discord')).toBe('discord')
    for (const query of ['bot', 'server', 'sign in', 'sign out', 'clips channel']) {
      expect(first(query)).toBe('discord')
      expect(ids(query)).toContain('connection')
    }
    expect(ids('trash')).toContain('deleteForGood')
    for (const spelling of ['colour', 'color']) expect(ids(spelling)).toContain('accent')
    expect(ids('overlay')).toEqual(expect.arrayContaining(['overlay', 'overlayCorner']))
  })
  it('finds advanced ones and those for a picture set by hand', () => {
    expect(ids('noise gate')).toEqual(['gate'])
    expect(ids('codec')).toEqual(['codec'])
    expect(ids('mkv')).toEqual(['recordingFormat'])
  })
  it('takes whole questions, and needs every word that matters', () => {
    expect(ids('How do I change the colour?')).toContain('accent')
    expect(ids('mic volume')).toContain('mic')
    expect(ids('mic volume')).not.toContain('theme')
    expect(ids('  ')).toEqual([])
    expect(ids('xyzzy')).toEqual([])
  })
  it('leaves out what does not exist here', () => {
    expect(ids('speakers')).toContain('systemDevice')
    expect(ids('speakers', { ...about, platform: 'darwin' })).not.toContain('systemDevice')
    expect(ids('upload', { ...about, discordConfigured: false })).not.toContain('autoUpload')
  })
})

describe('changed values', () => {
  it('sees a change and takes only that one back', () => {
    const now = values()
    now.settings.video.kbps = 8000
    now.settings.theme = 'light'
    now.audio.mic.gateDb = -40
    const keys = ENTRIES.flatMap(({ keys = [] }) => [...keys]).filter((key) => isChanged(now, values(), key))
    expect(keys.sort()).toEqual(['audio.mic.gateDb', 'theme', 'video.kbps'])
    expect(resetPatch(keys, values())).toEqual({
      settings: { video: { kbps: 20_000 }, theme: 'dark' }, audio: { system: {}, mic: { gateDb: null } },
    })
  })

  it('names defaults the way people say them', () => {
    const say = (key: Key, platform: Platform = 'win32') => inWords(values(platform), key, platform)
    expect(say('clipLengthSec')).toBe('30 seconds')
    expect(say('hotkeys.saveClip')).toBe('Ctrl + F10')
    expect(say('hotkeys.screenshot')).toBe('No shortcut')
    expect(say('deleteForGood')).toBe('Move to Recycle Bin')
    expect(say('deleteForGood', 'darwin')).toBe('Move to Trash')
    expect(say('audio.system.muted')).toBe('On')
    for (const { keys = [] } of ENTRIES) for (const key of keys) expect(say(key)).toMatch(/\S/)
  })

  it('does not give a default shortcut back while something else uses it', () => {
    const now = values()
    now.settings.hotkeys = { ...now.settings.hotkeys, saveClip: 'Alt+C', screenshot: 'Ctrl+F10' }
    expect(findClash(['hotkeys.saveClip'], now, values(), [], 'win32')).toEqual({ key: 'hotkeys.saveClip', usedBy: 'hotkeys.screenshot' })
    // Both go back together, so nothing is in the way.
    expect(findClash(['hotkeys.saveClip', 'hotkeys.screenshot'], now, values(), [], 'win32')).toBeNull()
    now.settings.hotkeys.screenshot = null
    expect(findClash(['hotkeys.saveClip'], now, values(), [{ name: 'Break', hotkey: 'Control+F10' }], 'win32')).toEqual({ key: 'hotkeys.saveClip', usedBy: { scene: 'Break' } })
  })

  it('knows which changes make the recorder begin again', () => {
    const { settings } = values()
    expect(restartsRecorder(settings, { clipLengthSec: 60 })).toBe(true)
    expect(restartsRecorder(settings, { discordLimit: 'level2' })).toBe(true)
    expect(restartsRecorder({ ...settings, qualityMode: 'high' }, { discordLimit: 'level2' })).toBe(false)
    expect(restartsRecorder(settings, { video: { kbps: 9000 } })).toBe(false)
    expect(restartsRecorder(settings, { video: { effort: 'speed' } })).toBe(true)
    expect(restartsRecorder(settings, { theme: 'light', autoUpload: true })).toBe(false)
  })
})

describe('sizes', () => {
  it('are honest about each choice', () => {
    const { settings } = values()
    expect(sizesOf('fit', settings)).toEqual({ clip: '19 MB', hour: '8.4 GB' })
    expect(sizesOf('fit', { ...settings, recordingQuality: 'same' }).hour).toBe('2.1 GB')
    expect(sizesOf('high', settings).clip).toBe('75 MB')
    expect(sizesOf('custom', { ...settings, video: { ...settings.video, kbps: 10_000 } }).clip).toBe('38 MB')
  })
})

describe('file name examples', () => {
  it('are what the library really writes', () => {
    const patterns = [
      '{type} {date} {time}', '{app} - {date} {time}', '{type} ({app}) {time}', '{time} [{app}]', '{date}_{app}_{time}', '{app}{time}', '  .{time}. ', 'con.{time}', 'con',
      '{app}', '{foo} {time}', `${'long '.repeat(30)}{time}`, 'é{app}ü {time}',
    ]
    for (const pattern of patterns) {
      for (const app of [null, 'Hades', 'Tom: "Clancy"/2?', 'ゲーム'.repeat(30), '...']) {
        expect(fileNameExample(pattern, NOW, app), `${pattern} with ${app}`).toBe(fileNameFor(pattern, { kind: 'clip', when: NOW, app }))
      }
    }
  })
  it('lose the separator together with an unknown game', () => {
    expect(fileNameExample('{app} - {date} {time}', NOW, 'Hades')).toBe('Hades - 2026-12-22 14-05-09')
    expect(fileNameExample('{app} - {date} {time}', NOW, null)).toBe('2026-12-22 14-05-09')
    expect(subfolderExample('month', NOW, null)).toBe('2026-12')
    expect(subfolderExample('app', NOW, 'Hades')).toBe('Hades')
    expect(subfolderExample('app', NOW, null)).toBe('')
  })
  it('refuse exactly the patterns that cannot be saved', () => {
    const store = createSettingsStore({ file: '/nowhere/settings.json', defaults: { saveFolder: '/clips', platform: 'win32' }, log: () => undefined })
    const refused = (fileName: string): boolean => {
      try {
        store.update({ fileName })
      } catch (error) {
        return (error as { code?: string }).code === 'invalid_setting'
      }
      return false
    }
    for (const pattern of ['{time}', '{date}', '', '{time}/{date}', '{time}?', 'a:{time}', `{time}${'x'.repeat(120)}`, '{app} {time}']) {
      expect(patternProblem(pattern) !== null, pattern).toBe(refused(pattern))
    }
  })
  it('put a token at the caret with room around it', () => {
    expect(insertToken('Clip{time}', '{app}', 4, 4)).toEqual({ text: 'Clip {app} {time}', caret: 11 })
    expect(insertToken('', '{app}', 0, 0)).toEqual({ text: '{app}', caret: 5 })
    expect(insertToken('a  b', '{app}', 2, 2)).toEqual({ text: 'a {app} b', caret: 7 })
  })
  it('fill in a message', () => {
    expect(messageExample('{title}\n{app}, {length}, {date}', { title: 'Win', app: 'Hades', createdAt: NOW, durationMs: 30_000 })).toBe('Win\nHades, 0:30, 22 Dec 2026')
  })
})

describe('what limits would delete', () => {
  const GB = 1024 * MIB
  const clip = (id: string, days: number, gb: number, extra: Partial<Clip> = {}): Clip => ({
    id, kind: 'clip', title: id, filePath: id, hasThumbnail: true, createdAt: NOW - days * DAY_MS, durationMs: 1, sizeBytes: gb * GB, width: 0, height: 0, fps: 60, codec: 'h264',
    audioTracks: 1, app: null, markers: [], collectionIds: [], favourite: false, sourceClipId: null, fileMissing: false, black: false,
    upload: { state: 'none', progress: 0, error: null, messageUrl: null, uploadedAt: null, server: null }, ...extra,
  })
  const clips = [
    clip('new', 0, 2), clip('week', 7, 2), clip('starred', 90, 4, { favourite: true }), clip('kept', 90, 1, { collectionIds: ['c'] }), clip('old', 60, 1),
    clip('film', 5, 3, { kind: 'recording' }), clip('gone', 99, 9, { fileMissing: true }), clip('waiting', 80, 1, { upload: { ...clip('x', 0, 0).upload, state: 'queued' } }),
  ]
  it('never counts favourites, collections, missing files or what is being uploaded', () => {
    expect(wouldDelete(clips, { storageLimitGb: null, deleteAfterDays: 30 }, NOW)).toEqual({ count: 1, bytes: GB })
    expect(wouldDelete(clips, { storageLimitGb: 1, deleteAfterDays: null }, NOW)).toEqual({ count: 3, bytes: 6 * GB })
    expect(wouldDelete(clips, { storageLimitGb: null, deleteAfterDays: null }, NOW)).toEqual({ count: 0, bytes: 0 })
  })
  it('agrees with the library', () => {
    const stored = clips.map((item) => ({ clip: item, addedAt: item.createdAt }))
    for (const storageLimitGb of [null, 1, 6, 9, 11, 13, 50]) {
      for (const deleteAfterDays of [null, 1, 6, 30, 365]) {
        const limits = { storageLimitGb, deleteAfterDays }
        expect(wouldDelete(clips, limits, NOW).count, JSON.stringify(limits)).toBe(chooseForCleanUp(stored, limits, NOW).length)
      }
    }
  })
  it('draws the disk as shares of one whole', () => {
    const shares = diskShares({ clipBytes: 10, protectedBytes: 4, diskFreeBytes: 500, diskTotalBytes: 1000 })
    expect(shares.kept + shares.clips + shares.other + shares.free).toBeCloseTo(1)
    expect(diskShares({ clipBytes: 1, protectedBytes: 0, diskFreeBytes: 1e9, diskTotalBytes: 2e9 })).toMatchObject({ kept: 0, clips: 0.004 })
  })
})

describe('numbers typed by hand', () => {
  const read = (text: string, digits = 0) => readNumber(text, { min: 5, max: 600, unit: 'seconds', digits })
  it('are read the way people write them', () => {
    expect(read('20')).toEqual({ value: 20 })
    expect(read(' 20 seconds')).toEqual({ value: 20 })
    expect(read('7,5', 1)).toEqual({ value: 7.5 })
    expect(readNumber('1,500', { min: 1, max: 2000, unit: 'GB' })).toEqual({ value: 1500 })
  })
  it('get a friendly answer when they cannot be used', () => {
    for (const text of ['2', '-5', '601', '']) expect(read(text), text).toEqual({ problem: 'Choose between 5 and 600 seconds.' })
    expect(read('abc')).toEqual({ problem: 'Type a number.' })
    expect(read('1.2.3')).toEqual({ problem: 'Type a number.' })
  })
})

describe('the pictures of the themes', () => {
  const css = (path: string): string => readFileSync(new URL(`../../src/renderer/src/${path}`, import.meta.url), 'utf8')
  const rules = (text: string, selector: string): Record<string, string> => {
    const start = text.indexOf(`${selector} {`)
    if (start < 0) return {}
    return Object.fromEntries([...text.slice(start, text.indexOf('\n}', start)).matchAll(/(--[\w-]+): ([^;]+);/g)].map(([, name, value]) => [name, value]))
  }
  it('show the real colours', () => {
    const tokens = css('styles/tokens.css')
    const look = css('pages/Settings/look.css')
    const real = { frame: 'frame-fill', window: 'window', surface: 'surface', line: 'line', ink: 'ink', soft: 'ink-soft', accent: 'accent' }
    const base = rules(tokens, ':root')
    const compare = (selector: string, group: Record<string, string>): void => {
      const drawn = rules(look, selector)
      expect(Object.keys(drawn).length, selector).toBeGreaterThan(0)
      for (const [name, value] of Object.entries(drawn)) expect(value, `${selector} ${name}`).toBe({ ...base, ...group }[`--${real[name.replace('--look-', '') as keyof typeof real]}`])
    }
    for (const theme of ['dark', 'black', 'light']) compare(`[data-look='${theme}']`, rules(tokens, `:root[data-theme='${theme}']`))
    for (const accent of ['blue', 'violet', 'green', 'orange', 'pink', 'grey']) compare(`[data-look-accent='${accent}']`, rules(tokens, `:root[data-accent='${accent}']`))
  })
})
