import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createSceneStore } from '../../src/main/scenes/sceneStore'
import { defaultAudio } from '@shared/defaults'
import type { AudioSettings, Layer, Platform, QuickSource, SceneCollection } from '@shared/types'

let folder: string
let file: string
const log = vi.fn()
const open = (platform: Platform = 'win32') => createSceneStore({ file, platform, log })
const code = (expected: string) => expect.objectContaining({ name: 'AppError', code: expected })

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'clipline-scenes-'))
  file = join(folder, 'data', 'scenes.json')
})
afterEach(() => rmSync(folder, { recursive: true, force: true }))

const layer = (id: string, changes: Partial<Layer> = {}): Layer => ({
  id, name: `Layer ${id}`, source: { kind: 'text', text: 'Hi', color: '#fff', fontSize: 40 },
  rect: { x: -20, y: 0, width: 200, height: 100 }, visible: true, locked: false, ...changes,
})
const two = (): SceneCollection => ({
  activeSceneId: 'b',
  scenes: [
    { id: 'a', name: 'First', hotkey: null, layers: [layer('1')] },
    { id: 'b', name: 'Second', hotkey: 'Alt+F8', layers: [layer('2'), layer('3')] },
  ],
})

describe('first run', () => {
  it('starts with one scene that shows the whole main display', () => {
    const { scenes, activeSceneId } = open().get()
    expect(scenes).toHaveLength(1)
    expect(scenes[0]).toMatchObject({
      id: activeSceneId, name: 'Main',
      layers: [{ source: { kind: 'display', displayId: 'primary' }, rect: { x: 0, y: 0, width: 1920, height: 1080 }, visible: true }],
    })
  })

  it('keeps that scene the next time', () => {
    const first = open()
    expect(open().get()).toEqual(first.get())
    expect(open().getAudio()).toEqual(first.getAudio())
  })
})

describe('saving', () => {
  it('remembers scenes, the active scene and sound', () => {
    const store = open()
    expect(store.save(two())).toEqual(two())
    expect(store.activate('a').activeSceneId).toBe('a')
    const { system, mic } = defaultAudio()
    const audio: AudioSettings = { system: { ...system, deviceId: 'x', volume: 0.5, apps: ['game'] }, mic: { ...mic, muted: true, gateDb: -40 } }
    expect(store.setAudio(audio)).toEqual(audio)
    const reopened = open()
    expect(reopened.get()).toEqual({ ...two(), activeSceneId: 'a', quick: null })
    expect(reopened.getAudio()).toEqual(audio)
    expect(readdirSync(join(folder, 'data'))).toEqual(['scenes.json'])
  })

  it('fills in what files from older versions miss', () => {
    mkdirSync(join(folder, 'data'))
    writeFileSync(file, JSON.stringify({ scenes: two(), audio: { system: { deviceId: 'x', volume: 0.5, muted: false }, mic: { deviceId: null, volume: 1, muted: true } } }))
    const store = open()
    expect(store.get()).toEqual(two())
    expect(store.getAudio()).toMatchObject({ system: { deviceId: 'x', volume: 0.5, apps: null }, mic: { muted: true, noiseSuppression: true, gainDb: 0 } })
  })

  it('takes over a restored copy, or changes nothing when it cannot be used', () => {
    const store = open()
    store.replace({ scenes: two(), audio: defaultAudio() })
    expect(store.get()).toEqual({ ...two(), quick: null })
    expect(() => store.replace({ scenes: { scenes: [], activeSceneId: 'a' }, audio: defaultAudio() })).toThrow(code('invalid_scenes'))
    expect(() => store.replace(null)).toThrow(code('invalid_scenes'))
    expect(store.get()).toEqual({ ...two(), quick: null })
  })

  it('refuses effects and sound settings that make no sense', () => {
    const store = open()
    const withEffects = (effects: Layer['effects']): SceneCollection => ({ activeSceneId: 'a', scenes: [{ id: 'a', name: 'One', hotkey: null, layers: [layer('1', { effects })] }] })
    expect(store.save(withEffects({ crop: { left: 0.2, top: 0, right: 0, bottom: 0 }, opacity: 0.5, shape: 'circle' })).scenes[0]!.layers[0]!.effects).toMatchObject({ opacity: 0.5 })
    for (const bad of [{ opacity: 2 }, { crop: { left: 0.6, top: 0, right: 0.6, bottom: 0 } }, { removeColor: { color: 'green', strength: 1 } }]) {
      expect(() => store.save(withEffects(bad))).toThrow(code('invalid_scenes'))
    }
    const { system, mic } = defaultAudio()
    for (const bad of [{ gainDb: 90 }, { gateDb: 0 }, { delayMs: -1 }]) expect(() => store.setAudio({ system, mic: { ...mic, ...bad } })).toThrow(code('invalid_audio'))
  })

  it('is not affected by later changes to what it was given or gave out', () => {
    const store = open()
    const given = two()
    store.save(given).scenes.pop()
    given.scenes.pop()
    store.get().scenes.pop()
    expect(store.get()).toEqual(two())
  })

  const window: QuickSource = { name: 'Chat', source: { kind: 'window', windowId: 'Chat:Main:chat.exe' } }
  it('shows a screen or window beside the scenes until one of them is chosen again', () => {
    const store = open()
    store.save(two())
    expect(store.showSource(window)).toEqual({ ...two(), quick: window })
    expect(open().get().quick).toEqual(window)
    expect(store.activate('b')).toEqual({ ...two(), quick: null })
    for (const source of [{ kind: 'window', windowId: '' }, { kind: 'webcam', deviceId: 'x' }, undefined]) {
      expect(() => store.showSource({ name: 'x', source } as never)).toThrow(code('invalid_scenes'))
    }
  })

  it('forgets a window after a restart on macOS, where its number can belong to another one by then', () => {
    const store = open('darwin')
    store.save(two())
    store.showSource(window)
    expect(open('darwin').get()).toEqual({ ...two(), quick: null })
    const display: QuickSource = { name: 'Whole screen', source: { kind: 'display', displayId: 'primary' } }
    store.showSource(display)
    expect(open('darwin').get().quick).toEqual(display)
    store.replace({ scenes: { ...two(), quick: display }, audio: defaultAudio() })
    expect(store.get().quick).toBeNull()
  })

  const broken: [string, (collection: SceneCollection) => void][] = [
    ['no scenes', (c) => void (c.scenes = [])],
    ['an active scene that does not exist', (c) => void (c.activeSceneId = 'gone')],
    ['two scenes with one id', (c) => void (c.scenes[0]!.id = 'b')],
    ['two layers with one id in different scenes', (c) => void (c.scenes[0]!.layers[0]!.id = '2')],
    ['an empty id', (c) => void (c.scenes[0]!.layers[0]!.id = '')],
    ['a position that is not a number', (c) => void (c.scenes[0]!.layers[0]!.rect.x = NaN)],
    ['an endless width', (c) => void (c.scenes[0]!.layers[0]!.rect.width = Infinity)],
    ['a layer too small to grab', (c) => void (c.scenes[0]!.layers[0]!.rect.height = 7.9)],
  ]
  it.each(broken)('refuses %s and keeps what it had', (_, spoil) => {
    const store = open()
    store.save(two())
    const collection = two()
    spoil(collection)
    expect(() => store.save(collection)).toThrow(code('invalid_scenes'))
    expect(store.get()).toEqual(two())
    expect(open().get()).toEqual(two())
  })

  it('refuses unknown scenes and impossible volumes', () => {
    const store = open()
    expect(() => store.activate('gone')).toThrow(code('scene_not_found'))
    for (const volume of [-0.1, 1.1, NaN]) {
      const audio = store.getAudio()
      audio.mic.volume = volume
      expect(() => store.setAudio(audio)).toThrow(code('invalid_audio'))
    }
  })

  it('says so when the disk refuses, and keeps what it had', () => {
    const store = open()
    const before = store.get()
    rmSync(join(folder, 'data'), { recursive: true })
    writeFileSync(join(folder, 'data'), 'a file where the folder should be')
    expect(() => store.save(two())).toThrow(code('save_failed'))
    expect(store.get()).toEqual(before)
  })
})

describe('damaged files', () => {
  const damage: [string, string][] = [
    ['half-written', '{"scenes":{"activeSceneId":"a","scen'],
    ['empty', ''],
    ['null', 'null'],
    ['a scene without layers', JSON.stringify({ scenes: { activeSceneId: 'a', scenes: [{ id: 'a' }] } })],
    ['an unknown layer kind', JSON.stringify({ scenes: { activeSceneId: 'a', scenes: [{ id: 'a', layers: [layer('1', { source: { kind: 'hologram' } as never })] }] } })],
  ]
  it.each(damage)('starts again and keeps a copy: %s', (_, text) => {
    mkdirSync(join(folder, 'data'))
    writeFileSync(file, text)
    const store = open()
    expect(store.get().scenes[0]!.name).toBe('Main')
    expect(readFileSync(`${file}.bad`, 'utf8')).toBe(text)
    expect(log).toHaveBeenCalled()
    expect(open().get()).toEqual(store.get())
  })

  it('leaves a file it cannot read alone', () => {
    mkdirSync(file, { recursive: true })
    expect(open().get().scenes).toHaveLength(1)
    expect(existsSync(`${file}.bad`)).toBe(false)
  })
})
