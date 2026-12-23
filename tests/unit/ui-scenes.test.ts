import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CaptureOptions, Layer, LayerEffects, LayerSource, Rect, SceneCollection } from '@shared/types'
import { previewArea } from '@/lib/preview'
import { SceneEditor, type SceneTransport } from '@/pages/Scenes/editor'
import {
  align, centred, cropTo, dragCrop, fillStage, fitStage, HANDLES, KEEP_VISIBLE, keepOnStage, layerAt, LEAST_SIZE, MIN_SIZE, move, NO_CROP, nudge, resize,
  setSize, setWidth, STAGE, uncropped,
} from '@/pages/Scenes/geometry'
import {
  activeScene, addLayer, addScene, changeEffects, changeText, cropLayer, duplicateScene, effectGroups, homeRect, moveLayer, moveScene, pasteLayer, placeLayer,
  removeLayer, removeScene, shapeLayer, shapeRatio, sourceProblem, uniqueName, updateLayer, updateScene, type MeasureText, type Starter,
} from '@/pages/Scenes/model'
import { inDecibels, soundSummary, toggleApp } from '@/pages/Scenes/sound'
import { toLoudness } from '../../src/main/engine/obs/levels'
import { createSceneStore } from '../../src/main/scenes/sceneStore'

// It looks for the window as soon as it is loaded, and there is none here.
vi.mock('@/lib/api', () => ({ call: vi.fn(), on: vi.fn() }))

const rect = (x: number, y: number, width: number, height: number): Rect => ({ x, y, width, height })
const layer = (id: string, extra: Partial<Layer> = {}): Layer => ({
  id, name: id, source: { kind: 'webcam', deviceId: 'cam' }, rect: rect(100, 100, 480, 270), visible: true, locked: false, ...extra,
})
const screen = (id: string): Layer => layer(id, { source: { kind: 'display', displayId: 'primary' }, rect: STAGE, locked: true })
const two = (): SceneCollection => ({
  activeSceneId: 'a',
  scenes: [
    { id: 'a', name: 'Main', hotkey: 'Alt+1', layers: [layer('cam'), screen('full')] },
    { id: 'b', name: 'Break', hotkey: null, layers: [] },
  ],
})
const options: CaptureOptions = {
  displays: [{ id: 'd1', name: 'Built-in', width: 2560, height: 1664, primary: true }],
  windows: [{ id: 'w1', title: 'general', app: 'Discord' }],
  cameras: [{ id: 'cam', name: 'FaceTime' }], microphones: [], audioOutputs: [], audioApps: [{ id: 'app.discord', name: 'Discord' }],
  encoders: [], gameCapture: false, systemAudio: true,
}
const measure: MeasureText = (text, size) => ({ width: text.length * size * 0.5, height: size * 1.2 })
const free = { others: [], reach: 0 }

describe('moving a layer', () => {
  it('snaps its edges and middle to the stage and reports the lines', () => {
    const start = rect(100, 100, 400, 200)
    expect(move(start, -94, 0, { others: [], reach: 10 })).toEqual({ rect: rect(0, 100, 400, 200), guides: [{ axis: 'x', at: 0 }] })
    expect(move(start, 655, 345, { others: [], reach: 10 })).toEqual({
      rect: rect(760, 440, 400, 200), guides: [{ axis: 'x', at: 960 }, { axis: 'y', at: 540 }],
    })
  })
  it('snaps to other layers, choosing the closest line', () => {
    const placed = move(rect(0, 300, 100, 100), 503, 0, { others: [rect(600, 700, 50, 50)], reach: 12 })
    expect(placed.rect.x).toBe(500) // its right edge meets the other layer's left edge
    expect(placed.guides).toEqual([{ axis: 'x', at: 600 }])
  })
  it('does not snap when out of reach', () => {
    expect(move(rect(100, 100, 400, 200), 33, 44, { others: [], reach: 10 })).toEqual({ rect: rect(133, 144, 400, 200), guides: [] })
  })
  it('can never be lost off the stage, in any direction', () => {
    for (const [dx, dy] of [[9999, 0], [-9999, 0], [0, 9999], [0, -9999], [9999, -9999]] as const) {
      const { x, y, width, height } = move(rect(100, 100, 400, 200), dx, dy, free).rect
      expect(Math.min(x + width, STAGE.width) - Math.max(x, 0)).toBeGreaterThanOrEqual(KEEP_VISIBLE)
      expect(Math.min(y + height, STAGE.height) - Math.max(y, 0)).toBeGreaterThanOrEqual(KEEP_VISIBLE)
    }
  })
  it('nudges by whole steps and stops at the limit', () => {
    expect(nudge(rect(10, 10, 100, 100), 1, -10)).toEqual(rect(11, 0, 100, 100))
    expect(keepOnStage(rect(5000, 0, 20, 20)).x).toBe(1900) // smaller than the reachable strip: stays whole
  })
})

describe('resizing a layer', () => {
  const start = rect(400, 300, 480, 270)
  it('keeps the shape and the opposite corner', () => {
    const { rect: r } = resize(start, 'nw', -160, -10, { ...free, keepRatio: true })
    expect(r).toEqual(rect(240, 210, 640, 360))
  })
  it('keeps the shape from an edge by growing evenly on the other axis', () => {
    expect(resize(start, 'e', 160, 0, { ...free, keepRatio: true }).rect).toEqual(rect(400, 255, 640, 360))
  })
  it('changes the shape when asked, one side at a time', () => {
    expect(resize(start, 'e', 50, 99, { ...free, keepRatio: false }).rect).toEqual(rect(400, 300, 530, 270))
    expect(resize(start, 'nw', 80, 70, { ...free, keepRatio: false }).rect).toEqual(rect(480, 370, 400, 200))
  })
  it('snaps an edge to a line without changing the shape', () => {
    const { rect: r, guides } = resize(start, 'se', 75, 42, { others: [], reach: 10, keepRatio: true })
    expect(r.x + r.width).toBe(960)
    expect(r.width / r.height).toBeCloseTo(16 / 9, 2)
    expect(guides).toEqual([{ axis: 'x', at: 960 }])
  })
  it('never gets smaller than the minimum or turns inside out, from any handle', () => {
    for (const handle of HANDLES) {
      const dx = handle.includes('w') ? 5000 : -5000
      const dy = handle.includes('n') ? 5000 : -5000
      for (const keepRatio of [true, false]) {
        const r = resize(start, handle, dx, dy, { ...free, keepRatio }).rect
        expect(Math.min(r.width, r.height)).toBeGreaterThanOrEqual(MIN_SIZE)
        if (keepRatio) expect(r.width / r.height).toBeCloseTo(16 / 9, 1)
      }
    }
  })
  it('leaves a layer that is already tiny alone', () => {
    expect(resize(rect(100, 100, 200, 20), 'se', 0, 0, { ...free, keepRatio: true }).rect).toEqual(rect(100, 100, 200, 20))
  })
  it('keeps a corner layer in its corner when the size slider moves', () => {
    const corner = rect(1440, 810, 480, 270)
    expect(setWidth(corner, 960)).toEqual(rect(960, 540, 960, 540))
    expect(setWidth(rect(0, 0, 1920, 1080), 960)).toEqual(rect(480, 270, 960, 540))
  })
  it('does not let the size slider flatten a thin layer to nothing', () => {
    expect(setWidth(rect(0, 0, 1000, 100), 96)).toEqual(rect(0, 0, 400, 40))
  })
})

describe('exact sizes and places', () => {
  const start = rect(100, 200, 480, 270)
  it('changes one side by number, and the other with it only when they are linked', () => {
    expect(setSize(start, { width: 960 }, true)).toEqual(rect(100, 200, 960, 540))
    expect(setSize(start, { height: 540 }, true)).toEqual(rect(100, 200, 960, 540))
    expect(setSize(start, { width: 960 }, false)).toEqual(rect(100, 200, 960, 270))
  })
  it('never types a layer smaller than can be saved, and keeps its shape while stopping there', () => {
    const tiny = setSize(rect(0, 0, 1000, 100), { width: 8 }, true)
    expect(tiny).toEqual(rect(0, 0, 80, LEAST_SIZE))
    expect(setSize(start, { width: 0, height: -5 }, false)).toMatchObject({ width: LEAST_SIZE, height: LEAST_SIZE })
  })
  it('fits all of a picture on the stage or fills the stage with it', () => {
    expect(fitStage(4 / 3)).toEqual(rect(240, 0, 1440, 1080))
    expect(fillStage(4 / 3)).toEqual(rect(0, -180, 1920, 1440))
    expect(fitStage(16 / 9)).toEqual(STAGE)
    expect(fillStage(16 / 9)).toEqual(STAGE)
  })
  it('moves to every edge without touching the other direction', () => {
    expect(align(start, 'right')).toEqual(rect(1440, 200, 480, 270))
    expect(align(start, 'bottom')).toEqual(rect(100, 810, 480, 270))
    expect(align(align(start, 'centre'), 'middle')).toEqual(centred(480, 270))
  })
})

describe('cropping', () => {
  const start = rect(400, 300, 480, 270)
  it('cuts like scissors: what stays does not move, and everything can be brought back', () => {
    const { rect: cut, crop } = dragCrop(start, NO_CROP, 'w', 120, 50, free)
    expect(cut).toEqual(rect(520, 300, 360, 270))
    expect(crop).toEqual({ left: 0.25, top: 0, right: 0, bottom: 0 })
    expect(uncropped(cut, crop)).toEqual(start)
    expect(dragCrop(cut, crop, 'w', -9999, 0, free)).toMatchObject({ rect: start, crop: NO_CROP })
  })
  it('cuts two sides from a corner and snaps to lines', () => {
    const { rect: cut, guides } = dragCrop(rect(900, 500, 400, 400), NO_CROP, 'nw', 55, 38, { others: [], reach: 10 })
    expect(cut).toEqual(rect(960, 540, 340, 360))
    expect(guides).toEqual([{ axis: 'x', at: 960 }, { axis: 'y', at: 540 }])
  })
  it('always leaves something, from any handle and after any cut before', () => {
    for (const handle of HANDLES) {
      for (const before of [NO_CROP, { left: 0.45, top: 0.45, right: 0.45, bottom: 0.45 }]) {
        const from = cropTo(start, before)
        const { rect: cut, crop } = dragCrop(from.rect, from.crop, handle, handle.includes('w') ? 5000 : -5000, handle.includes('n') ? 5000 : -5000, free)
        expect(Math.min(cut.width, cut.height)).toBeGreaterThanOrEqual(LEAST_SIZE)
        expect(crop.left + crop.right).toBeLessThanOrEqual(0.9001)
        expect(crop.top + crop.bottom).toBeLessThanOrEqual(0.9001)
      }
    }
  })
})

describe('clicking the stage', () => {
  const inside = { x: 200, y: 200 }
  it('picks the front layer, but looks past locked and hidden ones', () => {
    const back = layer('back')
    expect(layerAt([layer('front'), back], inside)?.id).toBe('front')
    expect(layerAt([layer('frame', { locked: true }), back], inside)?.id).toBe('back')
    expect(layerAt([layer('hidden', { visible: false }), back], inside)?.id).toBe('back')
    expect(layerAt([layer('only', { locked: true })], inside)?.id).toBe('only')
    expect(layerAt([back], { x: 5, y: 5 })).toBeNull()
  })
})

describe('where the live picture goes', () => {
  const view = rect(208, 0, 752, 620)
  it('uses the stage area while all of it is on screen', () => {
    expect(previewArea(rect(232.4, 120.6, 476, 267.75), view)).toEqual(rect(232, 121, 476, 268))
  })
  it('gives no area when part is scrolled away or it has no size', () => {
    expect(previewArea(rect(232, -40, 476, 268), view)).toBeNull()
    expect(previewArea(rect(232, 500, 476, 268), view)).toBeNull()
    expect(previewArea(rect(232, 100, 0, 0), view)).toBeNull()
  })
})

describe('scenes', () => {
  const start = (starter: Starter, from = two(), known: CaptureOptions | null = options) => activeScene(addScene(from, starter, known, measure))
  const kinds = (starter: Starter, known?: CaptureOptions | null) => start(starter, two(), known).layers.map((item) => item.source.kind)
  it('adds a scene that goes live with the screen already in it', () => {
    const next = addScene(two(), { kind: 'screen' }, options, measure)
    expect(next.scenes).toHaveLength(3)
    expect(activeScene(next)).toMatchObject({
      name: 'Scene 3', hotkey: null, layers: [{ source: { kind: 'display', displayId: 'primary' }, rect: STAGE, locked: true }],
    })
  })
  it('has starting points for a game, a window, a break and nothing at all', () => {
    expect(kinds({ kind: 'game' })).toEqual(['webcam', 'display'])
    expect(kinds({ kind: 'game' }, { ...options, gameCapture: true, cameras: [] })).toEqual(['display'])
    expect(kinds({ kind: 'game' }, null)).toEqual(['display'])
    expect(start({ kind: 'window', windowId: 'w1' })).toMatchObject({ name: 'Discord', layers: [{ rect: STAGE, locked: true }] })
    expect(kinds({ kind: 'break' })).toEqual(['text', 'color'])
    expect(kinds({ kind: 'empty' })).toEqual([])
  })
  it('never gives two scenes the same name', () => {
    let all = addScene(two(), { kind: 'break' }, options, measure)
    all = addScene(updateScene(all, 'b', { name: 'Scene 4' }), { kind: 'break' }, options, measure)
    all = addScene(all, { kind: 'empty' }, options, measure)
    expect(all.scenes.map((scene) => scene.name)).toEqual(['Main', 'Scene 4', 'Be right back', 'Be right back 2', 'Scene 5'])
  })
  it('changes the order without switching scene', () => {
    expect(moveScene(two(), 'b', 0)).toMatchObject({ activeSceneId: 'a', scenes: [{ id: 'b' }, { id: 'a' }] })
    const same = two()
    expect(moveScene(same, 'a', -1)).toBe(same)
  })
  it('duplicates with new ids and without the shortcut', () => {
    const next = duplicateScene(two(), 'a')
    const copy = activeScene(next)
    expect(next.scenes.map((scene) => scene.name)).toEqual(['Main', 'Main copy', 'Break'])
    expect(copy.hotkey).toBeNull()
    expect(copy.layers.map((item) => item.name)).toEqual(['cam', 'full'])
    expect(new Set(next.scenes.flatMap((scene) => scene.layers.map((item) => item.id))).size).toBe(4)
  })
  it('makes the neighbour live when the live scene is removed, and never removes the last one', () => {
    const one = removeScene(two(), 'a')
    expect(one).toMatchObject({ activeSceneId: 'b', scenes: [{ id: 'b' }] })
    expect(removeScene(one, 'b')).toBe(one)
    expect(removeScene(two(), 'b').activeSceneId).toBe('a')
  })
})

describe('layers', () => {
  const add = (source: LayerSource, collection = two(), sceneId = 'a') => {
    const result = addLayer(collection, sceneId, source, options, measure)
    const layers = result.collection.scenes.find((scene) => scene.id === sceneId)!.layers
    return { layers, added: layers.find((item) => item.id === result.layerId)! }
  }
  it('puts a webcam bottom right at a quarter width, on top', () => {
    const { layers, added } = add({ kind: 'webcam', deviceId: 'cam' })
    expect(added).toMatchObject({ name: 'Webcam', rect: rect(1400, 770, 480, 270) })
    expect(layers[0]).toBe(added)
  })
  it('puts a screen or window behind small layers but in front of a full background', () => {
    const { layers, added } = add({ kind: 'window', windowId: 'w1' })
    expect(layers.map((item) => item.name)).toEqual(['cam', 'Discord', 'full'])
    expect(added.rect).toEqual(centred(1440, 810))
    expect(add({ kind: 'display', displayId: 'primary' }, two(), 'b').layers).toHaveLength(1)
  })
  it('names an image after its file on both systems and centres text', () => {
    expect(add({ kind: 'image', path: 'C:\\Pictures\\team logo.png' }).added.name).toBe('team logo')
    expect(add({ kind: 'image', path: '/Users/me/frame.v2.png' }).added.name).toBe('frame.v2')
    expect(add({ kind: 'text', text: 'Hi', color: '#FFFFFF', fontSize: 100 }).added.rect).toEqual(rect(910, 480, 100, 120))
  })
  it('uses a plain area as background, but never hides what already fills the stage', () => {
    const source: LayerSource = { kind: 'color', color: '#112233' }
    expect(add(source, two(), 'b').added.rect).toEqual(STAGE)
    const { layers, added } = add(source)
    expect(added.rect).toEqual(centred(640, 360))
    expect(layers.map((item) => item.name)).toEqual(['cam', 'Colour', 'full'])
  })
  it('pastes a copy aside of the original, and in place in another scene', () => {
    const [cam, full] = two().scenes[0]!.layers as [Layer, Layer]
    const same = pasteLayer(two(), 'a', cam)
    expect(same.collection.scenes[0]!.layers.map(({ name, rect: { x, y } }) => [name, x, y])).toEqual([['cam 2', 140, 140], ['cam', 100, 100], ['full', 0, 0]])
    expect(same.collection.scenes[0]!.layers[0]!.id).toBe(same.layerId)
    expect(pasteLayer(two(), 'b', cam).collection.scenes[1]!.layers).toMatchObject([{ name: 'cam', rect: cam.rect }])
    expect(pasteLayer(two(), 'a', full).collection.scenes[0]!.layers[1]!.rect).toEqual(STAGE)
  })
  it('knows where a layer started, cropped or not', () => {
    const cam = layer('cam', { effects: { crop: { left: 0.5, top: 0, right: 0, bottom: 0 } } })
    expect(homeRect(layer('cam'), [], measure)).toEqual(rect(1400, 770, 480, 270))
    expect(homeRect(cam, [], measure)).toEqual(rect(1640, 770, 240, 270))
  })
  it('gives repeated layers different names', () => {
    expect(uniqueName('Webcam', ['Webcam', 'Webcam 2'])).toBe('Webcam 3')
  })
  it('reorders within bounds', () => {
    const ids = (collection: SceneCollection) => collection.scenes[0]!.layers.map((item) => item.id)
    expect(ids(moveLayer(two(), 'a', 'full', 0))).toEqual(['full', 'cam'])
    expect(ids(moveLayer(two(), 'a', 'cam', 99))).toEqual(['full', 'cam'])
    expect(ids(moveLayer(two(), 'a', 'gone', 0))).toEqual(['cam', 'full'])
  })
  it('keeps a text box around its words, and scales the letters with the box', () => {
    const text = layer('t', { source: { kind: 'text', text: 'Hi', color: '#FFFFFF', fontSize: 100 }, rect: rect(910, 480, 100, 120) })
    expect(changeText(text, { kind: 'text', text: 'Hello', color: '#FFFFFF', fontSize: 100 }, measure).rect).toEqual(rect(835, 480, 250, 120))
    expect(placeLayer(text, rect(910, 480, 200, 240)).source).toMatchObject({ fontSize: 200 })
    expect(placeLayer(text, rect(0, 0, 100, 120))).toEqual({ rect: rect(0, 0, 100, 120) })
  })
  it('explains layers whose device or window has gone', () => {
    expect(sourceProblem({ kind: 'webcam', deviceId: 'old' }, options)).toMatch(/not connected/)
    expect(sourceProblem({ kind: 'window', windowId: 'w9' }, options)).toMatch(/closed/)
    expect(sourceProblem({ kind: 'display', displayId: 'd9' }, options)).toMatch(/not connected/)
    // On Windows the title is part of the id, and it changes with every page or song.
    const windows = [{ id: 'New page:Chrome:chrome.exe', title: 'New page', app: 'chrome' }]
    expect(sourceProblem({ kind: 'window', windowId: 'Old page:Chrome:chrome.exe' }, { ...options, windows })).toBeNull()
    expect(sourceProblem({ kind: 'window', windowId: 'Old page:Chrome:firefox.exe' }, { ...options, windows })).toMatch(/closed/)
    expect(sourceProblem({ kind: 'game', windowId: null }, options)).toMatch(/Windows/)
    expect(sourceProblem({ kind: 'game', windowId: null }, { ...options, gameCapture: true })).toBeNull()
    expect(sourceProblem({ kind: 'display', displayId: 'primary' }, { ...options, displays: [] })).toBeNull()
    expect(sourceProblem({ kind: 'webcam', deviceId: 'old' }, null)).toBeNull() // cannot tell yet
  })
})

describe('effects', () => {
  it('forgets everything that changes nothing', () => {
    expect(changeEffects(undefined, { crop: NO_CROP, mirror: false, opacity: 1, brightness: 0 })).toBeUndefined()
    expect(changeEffects({ mirror: true, opacity: 0.5 }, { opacity: undefined })).toEqual({ mirror: true })
    expect(changeEffects({ shape: 'circle' }, { contrast: 0.25 })).toEqual({ shape: 'circle', contrast: 0.25 })
  })
  it('crops by number without moving what stays, and puts it back', () => {
    const cut = { ...layer('cam'), ...cropLayer(layer('cam'), { ...NO_CROP, right: 0.25 }) }
    expect(cut).toMatchObject({ rect: rect(100, 100, 360, 270), effects: { crop: { right: 0.25 } } })
    expect(cropLayer(cut, NO_CROP)).toEqual({ rect: rect(100, 100, 480, 270), effects: undefined })
  })
  it('makes a circle as wide as it is high, undoes that with the circle, and leaves other crops alone', () => {
    const round = { ...layer('cam'), ...shapeLayer(layer('cam'), 'circle') }
    expect(round.rect).toEqual(rect(205, 100, 270, 270))
    expect(shapeLayer(round, undefined)).toEqual({ rect: rect(100, 100, 480, 270), effects: undefined })
    const cut = layer('cam', { effects: { crop: { ...NO_CROP, top: 0.1 } } })
    expect(shapeLayer(cut, 'circle')).toEqual({ effects: { crop: { ...NO_CROP, top: 0.1 }, shape: 'circle' } })
  })
  it('knows the real proportions of a display, also when cropped', () => {
    expect(shapeRatio(screen('s'), options)).toBeCloseTo(2560 / 1664)
    expect(shapeRatio({ ...screen('s'), effects: { crop: { ...NO_CROP, left: 0.5 } } }, options)).toBeCloseTo(1280 / 1664)
    expect(shapeRatio(screen('s'), null)).toBeCloseTo(16 / 9)
  })
  it('offers only what makes a difference', () => {
    expect(effectGroups({ kind: 'webcam', deviceId: 'cam' })).toEqual(['crop', 'look', 'removeColor', 'colors'])
    expect(effectGroups({ kind: 'text', text: '', color: '#FFFFFF', fontSize: 20 })).toEqual(['look'])
  })
})

describe('what is saved', () => {
  const folder = mkdtempSync(join(tmpdir(), 'clipline-scenes-'))
  afterEach(() => rmSync(folder, { recursive: true, force: true }))
  it('is always accepted by the scene store, whatever people pull at', () => {
    const store = createSceneStore({ file: join(folder, 'scenes.json'), platform: 'win32', log: () => undefined })
    const save = (patch: Partial<Layer>): void => void expect(() => store.save(updateLayer(two(), 'a', 'cam', patch))).not.toThrow()
    const extremes: LayerEffects[] = [
      { crop: { left: 5, top: -1, right: 0.9, bottom: 0.95 } }, { crop: { left: 0.45, top: 0.3333, right: 0.45, bottom: 0.6 } }, { opacity: -3 }, { opacity: NaN },
      { brightness: 9, contrast: -9, saturation: NaN }, { removeColor: { color: 'green', strength: 1 } }, { removeColor: { color: '#00b140', strength: 7 } },
    ]
    for (const patch of extremes) save({ effects: changeEffects(undefined, patch) })
    for (const start of [rect(100, 100, 480, 270), rect(0, 0, 8, 8), STAGE]) {
      for (const handle of HANDLES) {
        for (const [dx, dy] of [[-4000, -4000], [4000, 4000]] as const) {
          save(cropLayer(layer('cam', { rect: start }), dragCrop(start, NO_CROP, handle, dx, dy, free).crop))
          save({ rect: resize(start, handle, dx, dy, { ...free, keepRatio: true }).rect })
        }
      }
      save({ rect: setSize(start, { height: 0 }, true) })
    }
    for (const kind of ['screen', 'game', 'break', 'empty'] as const) expect(() => store.save(addScene(two(), { kind }, options, measure))).not.toThrow()
  })
})

describe('sound', () => {
  it('says how loud the slider really makes it', () => {
    for (const volume of [0.1, 0.5, 0.8]) expect(inDecibels(volume)).toBe(`−${Math.abs(20 * Math.log10(toLoudness(volume))).toFixed(1)} dB`)
    expect(inDecibels(1)).toBe('0.0 dB')
    expect(inDecibels(0)).toBe('−∞ dB')
  })
  it('names the programs that are heard, also one that is closed now', () => {
    expect(soundSummary(null, options)).toBe('Everything it plays')
    expect(soundSummary([], options)).toBe('No program chosen')
    expect(soundSummary(['app.discord', 'old.exe'], options)).toBe('Only Discord and old.exe')
    expect(soundSummary(['a', 'b', 'c'], null)).toBe('Only 3 programs')
    expect(toggleApp(toggleApp(['a'], 'b', true), 'a', false)).toEqual(['b'])
  })
})

describe('SceneEditor', () => {
  const setup = (transport: Partial<SceneTransport> = {}) => {
    const save = vi.fn(transport.save ?? (async (collection: SceneCollection) => collection))
    const activate = vi.fn(transport.activate ?? (async (id: string) => ({ ...two(), activeSceneId: id })))
    const editor = new SceneEditor(two(), { save, activate })
    const rename = (name: string, tag: string | null = null, id = editor.getState().collection.activeSceneId): void =>
      editor.change((all) => updateScene(all, id, { name }), tag)
    const names = (): string[] => editor.getState().collection.scenes.map((scene) => scene.name)
    return { editor, save, activate, rename, names }
  }
  beforeEach(() => void vi.useFakeTimers())
  afterEach(() => void vi.useRealTimers())

  it('saves the latest state once per pause, and keeps saving while changes go on', () => {
    const { save, rename } = setup()
    rename('A')
    rename('B')
    expect(save).not.toHaveBeenCalled()
    vi.advanceTimersByTime(150)
    expect(save).toHaveBeenCalledTimes(1)
    expect(save.mock.calls[0]![0].scenes[0]!.name).toBe('B')
    for (let i = 0; i < 10; i++) {
      rename(`C${i}`)
      vi.advanceTimersByTime(50)
    }
    expect(save.mock.calls.length).toBeGreaterThanOrEqual(3)
  })

  it('saves at once when the page is left, and only when something is waiting', () => {
    const { editor, save, rename } = setup()
    editor.flush()
    expect(save).not.toHaveBeenCalled()
    rename('A')
    editor.flush()
    vi.advanceTimersByTime(1000)
    expect(save).toHaveBeenCalledTimes(1)
  })

  it('tries a failed save again with the next one', async () => {
    let fail = true
    const { editor, save, rename } = setup({ save: async (collection) => (fail ? undefined : collection) })
    rename('A')
    await vi.advanceTimersByTimeAsync(150)
    fail = false
    editor.flush()
    await vi.advanceTimersByTimeAsync(0)
    editor.flush()
    expect(save).toHaveBeenCalledTimes(2)
    expect(save.mock.calls[1]![0].scenes[0]!.name).toBe('A')
  })

  it('undoes and redoes, joining quick edits of the same thing', () => {
    const { editor, rename, names } = setup()
    rename('M', 'name')
    rename('Mo', 'name')
    vi.advanceTimersByTime(2000)
    rename('Moo', 'name')
    editor.undo()
    expect(names()[0]).toBe('Mo')
    editor.undo()
    expect(names()[0]).toBe('Main')
    expect(editor.getState()).toMatchObject({ canUndo: false, canRedo: true })
    editor.undo()
    editor.redo()
    editor.redo()
    expect(names()[0]).toBe('Moo')
    expect(editor.getState()).toMatchObject({ canUndo: true, canRedo: false })
  })

  it('forgets redo after a new change, and ignores changes that change nothing', () => {
    const { editor, rename, save } = setup()
    rename('Main')
    vi.advanceTimersByTime(500)
    expect(editor.getState().canUndo).toBe(false)
    expect(save).not.toHaveBeenCalled()
    rename('A')
    editor.undo()
    rename('B')
    expect(editor.getState()).toMatchObject({ canUndo: true, canRedo: false })
  })

  it('goes back to the scene an undone change was made in', () => {
    const { editor, names } = setup()
    editor.change((all) => updateLayer(all, 'a', 'cam', { visible: false }))
    editor.activate('b')
    editor.undo()
    expect(editor.getState().collection.activeSceneId).toBe('a')
    editor.change((all) => removeLayer(all, 'a', 'cam'))
    editor.undo()
    expect(activeScene(editor.getState().collection).layers).toHaveLength(2)
    expect(names()).toEqual(['Main', 'Break'])
  })

  it('switches scene with activate, or together with edits that are still waiting', () => {
    const { editor, save, activate, rename } = setup()
    editor.activate('b')
    expect(activate).toHaveBeenCalledWith('b')
    editor.activate('b')
    editor.activate('nope')
    expect(activate).toHaveBeenCalledTimes(1)
    rename('Pause')
    editor.activate('a')
    expect(activate).toHaveBeenCalledTimes(1)
    expect(save.mock.calls[0]![0]).toMatchObject({ activeSceneId: 'a', scenes: [{ name: 'Main' }, { name: 'Pause' }] })
  })

  it('ignores echoes of its own changes but follows a scene switched by its shortcut', async () => {
    const { editor, save, rename, names } = setup()
    const before = editor.getState().collection
    rename('Edited')
    editor.receive(before) // late echo of an older save
    expect(names()[0]).toBe('Edited')
    editor.receive({ ...before, activeSceneId: 'b' })
    expect(editor.getState().collection.activeSceneId).toBe('b')
    expect(names()[0]).toBe('Edited')
    await vi.advanceTimersByTimeAsync(150)
    expect(save.mock.calls[0]![0]).toMatchObject({ activeSceneId: 'b', scenes: [{ name: 'Edited' }, {}] })
  })

  it('makes a scene live again when something else was picked on the Capture page', () => {
    const { editor, save, activate, rename } = setup()
    const quick = { name: 'Chat', source: { kind: 'window', windowId: 'w1' } } as const
    const live = () => editor.getState().collection
    editor.receive({ ...live(), quick })
    expect(live().quick).toEqual(quick)
    // Editing a scene is not choosing it.
    rename('Edited')
    editor.undo()
    editor.redo()
    editor.flush()
    expect(save.mock.calls.at(-1)![0]).toMatchObject({ quick, scenes: [{ name: 'Edited' }, {}] })
    editor.activate('a')
    expect(activate).toHaveBeenCalledWith('a')
    expect(live()).toMatchObject({ activeSceneId: 'a', quick: null })
    // A new scene is there to be used.
    editor.receive({ ...live(), quick })
    editor.change((all) => addScene(all, { kind: 'empty' }, options, measure))
    expect(live().quick).toBeUndefined()
  })

  it('does not bounce back when quick switches echo late', async () => {
    const answers: (() => void)[] = []
    const { editor } = setup({ activate: (id) => new Promise((done) => answers.push(() => done({ ...two(), activeSceneId: id }))) })
    editor.activate('b')
    editor.activate('a')
    editor.receive({ ...two(), activeSceneId: 'b' })
    expect(editor.getState().collection.activeSceneId).toBe('a')
    answers.forEach((answer) => answer())
    await vi.advanceTimersByTimeAsync(0)
    editor.receive({ ...two(), activeSceneId: 'b' }) // now it can only be the shortcut
    expect(editor.getState().collection.activeSceneId).toBe('b')
  })

  it('keeps history when the page opens again, unless the scenes were changed elsewhere', async () => {
    const { editor, rename, names } = setup()
    rename('A')
    editor.load(two()) // an answer older than the unsaved edit
    expect(names()[0]).toBe('A')
    await vi.advanceTimersByTimeAsync(150)
    editor.load({ ...editor.getState().collection, activeSceneId: 'b' })
    expect(editor.getState()).toMatchObject({ canUndo: true, collection: { activeSceneId: 'b' } })
    editor.load(two())
    expect(editor.getState().canUndo).toBe(false)
    expect(names()[0]).toBe('Main')
  })
})
