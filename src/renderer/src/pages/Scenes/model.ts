// Changes to scenes and layers as plain functions: collection in, new collection out.
import { PRIMARY_DISPLAY } from '@shared/constants'
import { findWindow } from '@shared/scenes'
import type { CaptureOptions, Layer, LayerEffects, LayerKind, LayerSource, Rect, Scene, SceneCollection, WindowOption } from '@shared/types'
import { centred, coversStage, cropTo, keepOnStage, NO_CROP, resizeAround, squareCrop, STAGE, uncropped, type Crop } from './geometry'

/** Size of a piece of text at its font size, in canvas pixels */
export type MeasureText = (text: string, fontSize: number) => { width: number; height: number }
export type TextSource = Extract<LayerSource, { kind: 'text' }>

export const KIND_LABELS: Record<LayerKind, string> = {
  display: 'Screen', window: 'Window', game: 'Game', webcam: 'Webcam', image: 'Image', text: 'Text', color: 'Colour',
}
export const MIN_FONT = 16
export const MAX_FONT = 400

const newId = (): string => crypto.randomUUID()

export function uniqueName(wanted: string, taken: string[]): string {
  if (!taken.includes(wanted)) return wanted
  for (let n = 2; ; n++) if (!taken.includes(`${wanted} ${n}`)) return `${wanted} ${n}`
}

/* ---------- Scenes ---------- */

export const activeScene = (collection: SceneCollection): Scene =>
  collection.scenes.find((scene) => scene.id === collection.activeSceneId) ?? collection.scenes[0]!

export const updateScene = (collection: SceneCollection, sceneId: string, patch: Partial<Omit<Scene, 'id'>>): SceneCollection => ({
  ...collection,
  scenes: collection.scenes.map((scene) => (scene.id === sceneId ? { ...scene, ...patch } : scene)),
})

/** What a new scene can start with */
export type Starter = { kind: 'screen' | 'game' | 'break' | 'empty' } | { kind: 'window'; windowId: string }

function starterSources(starter: Starter, options: CaptureOptions | null): LayerSource[] {
  const screen: LayerSource = { kind: 'display', displayId: PRIMARY_DISPLAY }
  switch (starter.kind) {
    case 'screen': return [screen]
    case 'window': return [{ kind: 'window', windowId: starter.windowId }]
    case 'game': {
      const camera = options?.cameras[0]
      // Not a "game" layer, which reaches into the game: that is for people who know why they want it.
      return [screen, ...(camera ? [{ kind: 'webcam', deviceId: camera.id } as const] : [])]
    }
    case 'break': return [{ kind: 'color', color: '#16161A' }, { kind: 'text', text: 'Be right back', color: '#FFFFFF', fontSize: 140 }]
    case 'empty': return []
  }
}

function starterName(starter: Starter, options: CaptureOptions | null, taken: string[]): string {
  switch (starter.kind) {
    case 'game': return uniqueName('Game and webcam', taken)
    case 'break': return uniqueName('Be right back', taken)
    case 'window': return uniqueName(startingName(starter, options), taken)
    default: {
      let number = taken.length + 1
      while (taken.includes(`Scene ${number}`)) number++
      return `Scene ${number}`
    }
  }
}

/** The first layer of a starting point fills the stage and is locked, so that nobody drags it away by accident. */
export function addScene(collection: SceneCollection, starter: Starter, options: CaptureOptions | null, measure: MeasureText): SceneCollection {
  const layers = starterSources(starter, options).reduce<Layer[]>((below, source, index) => {
    const layer = createLayer(source, options, measure, below)
    return [index === 0 ? { ...layer, rect: STAGE, locked: true } : layer, ...below]
  }, [])
  const scene: Scene = { id: newId(), name: starterName(starter, options, collection.scenes.map((other) => other.name)), hotkey: null, layers }
  return { scenes: [...collection.scenes, scene], activeSceneId: scene.id }
}

export function duplicateScene(collection: SceneCollection, sceneId: string): SceneCollection {
  const index = collection.scenes.findIndex((scene) => scene.id === sceneId)
  const original = collection.scenes[index]
  if (!original) return collection
  const copy: Scene = {
    id: newId(),
    name: uniqueName(`${original.name} copy`, collection.scenes.map((scene) => scene.name)),
    hotkey: null, // a shortcut can only belong to one scene
    layers: original.layers.map((layer) => ({ ...layer, id: newId() })),
  }
  return { scenes: collection.scenes.toSpliced(index + 1, 0, copy), activeSceneId: copy.id }
}

/** The last scene stays. Removing the live scene makes its neighbour live. */
export function removeScene(collection: SceneCollection, sceneId: string): SceneCollection {
  const index = collection.scenes.findIndex((scene) => scene.id === sceneId)
  if (index < 0 || collection.scenes.length === 1) return collection
  const scenes = collection.scenes.toSpliced(index, 1)
  const next = scenes[Math.min(index, scenes.length - 1)]!
  return { ...collection, scenes, activeSceneId: collection.activeSceneId === sceneId ? next.id : collection.activeSceneId }
}

export function moveScene(collection: SceneCollection, sceneId: string, to: number): SceneCollection {
  const scenes = moved(collection.scenes, sceneId, to)
  return scenes === collection.scenes ? collection : { ...collection, scenes }
}

function moved<T extends { id: string }>(items: T[], id: string, to: number): T[] {
  const from = items.findIndex((item) => item.id === id)
  const target = Math.max(0, Math.min(items.length - 1, to))
  return from < 0 || target === from ? items : items.toSpliced(from, 1).toSpliced(target, 0, items[from]!)
}

/* ---------- Layers ---------- */

const withLayers = (collection: SceneCollection, sceneId: string, change: (layers: Layer[]) => Layer[]): SceneCollection => ({
  ...collection,
  scenes: collection.scenes.map((scene) => (scene.id === sceneId ? { ...scene, layers: change(scene.layers) } : scene)),
})

export const updateLayer = (collection: SceneCollection, sceneId: string, layerId: string, patch: Partial<Omit<Layer, 'id'>>): SceneCollection =>
  withLayers(collection, sceneId, (layers) => layers.map((layer) => (layer.id === layerId ? { ...layer, ...patch } : layer)))

export const removeLayer = (collection: SceneCollection, sceneId: string, layerId: string): SceneCollection =>
  withLayers(collection, sceneId, (layers) => layers.filter((layer) => layer.id !== layerId))

export const moveLayer = (collection: SceneCollection, sceneId: string, layerId: string, to: number): SceneCollection =>
  withLayers(collection, sceneId, (layers) => moved(layers, layerId, to))

/** Windows only knows an app by its file, such as "javaw". There the title nearly always says which app it is. */
export const appName = ({ id, app, title }: WindowOption): string => (/\.exe$/i.test(id) && title) || app
/** "Safari: Start page" */
export function windowLabel(window: WindowOption): string {
  const app = appName(window)
  return window.title && window.title !== app ? `${app}: ${window.title}` : app
}

const fileName = (path: string): string => path.split(/[\\/]/).at(-1) ?? path
export const imageName = (path: string): string => fileName(path).replace(/\.[^.]+$/, '') || 'Image'

function startingName(source: LayerSource, options: CaptureOptions | null): string {
  switch (source.kind) {
    case 'display': return 'Whole screen'
    case 'window': {
      const window = options?.windows.find(({ id }) => id === source.windowId)
      return window ? appName(window) || 'Window' : 'Window'
    }
    case 'image': return imageName(source.path)
    default: return KIND_LABELS[source.kind]
  }
}

const WEBCAM_WIDTH = STAGE.width / 4
const WEBCAM_HEIGHT = STAGE.height / 4
const MARGIN = 40

function startingRect(source: LayerSource, measure: MeasureText, others: Layer[]): Rect {
  switch (source.kind) {
    case 'display':
    case 'game': return STAGE
    // A background, unless there is one already: then it would hide everything people want in their clips.
    case 'color': return others.some((layer) => layer.visible && coversStage(layer.rect)) ? centred(640, 360) : STAGE
    case 'window': return centred(1440, 810)
    case 'webcam':
      return { x: STAGE.width - WEBCAM_WIDTH - MARGIN, y: STAGE.height - WEBCAM_HEIGHT - MARGIN, width: WEBCAM_WIDTH, height: WEBCAM_HEIGHT }
    case 'image': return centred(640, 360)
    case 'text': {
      const { width, height } = measure(source.text, source.fontSize)
      return centred(width, height)
    }
  }
}

/** Big pictures go behind the small layers but in front of whatever already fills the stage; the rest goes on top. */
function startingIndex(layers: Layer[], kind: LayerKind): number {
  if (!['display', 'game', 'window', 'color'].includes(kind)) return 0
  const backdrop = layers.findIndex((layer) => coversStage(layer.rect))
  return backdrop < 0 ? layers.length : backdrop
}

const createLayer = (source: LayerSource, options: CaptureOptions | null, measure: MeasureText, others: Layer[]): Layer => ({
  id: newId(),
  name: uniqueName(startingName(source, options), others.map((other) => other.name)),
  source,
  rect: startingRect(source, measure, others),
  visible: true,
  locked: false,
})

/** Where the layer would be had it just been added, for "reset" */
export function homeRect(layer: Layer, others: Layer[], measure: MeasureText): Rect {
  const rect = startingRect(layer.source, measure, others)
  return layer.effects?.crop ? cropTo(rect, layer.effects.crop).rect : rect
}

const layersOf = (collection: SceneCollection, sceneId: string): Layer[] => collection.scenes.find((scene) => scene.id === sceneId)?.layers ?? []

export function addLayer(
  collection: SceneCollection, sceneId: string, source: LayerSource, options: CaptureOptions | null, measure: MeasureText,
): { collection: SceneCollection; layerId: string } {
  const layers = layersOf(collection, sceneId)
  const layer = createLayer(source, options, measure, layers)
  const index = startingIndex(layers, source.kind)
  return { collection: withLayers(collection, sceneId, (all) => all.toSpliced(index, 0, layer)), layerId: layer.id }
}

const SHIFT = 40
/** Puts a copy of a layer into a scene: right above the original if that is there, a little aside so that both can be seen. */
export function pasteLayer(collection: SceneCollection, sceneId: string, original: Layer): { collection: SceneCollection; layerId: string } {
  const layers = layersOf(collection, sceneId)
  const beside = layers.findIndex((layer) => layer.id === original.id)
  const hides = !coversStage(original.rect) && layers.some(({ rect }) => rect.x === original.rect.x && rect.y === original.rect.y)
  const { rect } = original
  const layer: Layer = {
    ...original, id: newId(), name: uniqueName(original.name, layers.map((other) => other.name)),
    rect: hides ? keepOnStage({ ...rect, x: rect.x + SHIFT, y: rect.y + SHIFT }) : rect,
  }
  const index = beside < 0 ? startingIndex(layers, original.source.kind) : beside
  return { collection: withLayers(collection, sceneId, (all) => all.toSpliced(index, 0, layer)), layerId: layer.id }
}

/* ---------- Effects ---------- */

export type EffectGroup = 'crop' | 'look' | 'removeColor' | 'colors'
/** Which effects make a difference to what a layer shows */
export function effectGroups({ kind }: LayerSource): EffectGroup[] {
  if (kind === 'text') return ['look']
  return kind === 'color' ? ['look'] : ['crop', 'look', 'removeColor', 'colors']
}
/** What "reset" takes back in each group */
export const GROUP_KEYS: Record<EffectGroup, (keyof LayerEffects)[]> = {
  crop: ['crop'], look: ['shape', 'opacity', 'mirror'], removeColor: ['removeColor'], colors: ['brightness', 'contrast', 'saturation'],
}
export const isChanged = (effects: LayerEffects | undefined, group: EffectGroup): boolean => GROUP_KEYS[group].some((key) => effects?.[key] !== undefined)

const within = (value: number, min: number, max: number): number => (Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : 0)

/** Leaves out whatever changes nothing, and never lets through what src/main/scenes/sceneStore.ts refuses. */
export function changeEffects(effects: LayerEffects | undefined, patch: LayerEffects): LayerEffects | undefined {
  const { crop, mirror, opacity = 1, shape, removeColor, ...rest } = { ...effects, ...patch }
  const next: LayerEffects = {}
  if (crop && Object.values(crop).some((side) => side > 0)) next.crop = cropTo(STAGE, crop).crop
  if (mirror) next.mirror = true
  if (opacity < 1) next.opacity = within(opacity, 0, 1)
  if (shape) next.shape = shape
  if (removeColor && /^#[0-9a-f]{6}$/i.test(removeColor.color)) next.removeColor = { ...removeColor, strength: within(removeColor.strength, 0, 1) }
  for (const key of ['brightness', 'contrast', 'saturation'] as const) {
    const value = within(rest[key] ?? 0, -1, 1)
    if (value) next[key] = value
  }
  return Object.keys(next).length ? next : undefined
}

/** What is left of a cropped layer stays where it was, as if cut with scissors. */
export function cropLayer(layer: Layer, wanted: Crop): Partial<Layer> {
  const { rect, crop } = cropTo(uncropped(layer.rect, layer.effects?.crop), wanted)
  return { rect, effects: changeEffects(layer.effects, { crop }) }
}

const sameCrop = (a: Crop, b: Crop): boolean => JSON.stringify(a) === JSON.stringify(b)

/** A circle only shows the middle of a wide picture. Cutting off the sides as well lets it go all the way into a corner. */
export function shapeLayer(layer: Layer, shape: LayerEffects['shape']): Partial<Layer> {
  const crop = layer.effects?.crop ?? NO_CROP
  const square = squareCrop(uncropped(layer.rect, crop))
  const cut = shape === 'circle' ? sameCrop(crop, NO_CROP) && square : layer.effects?.shape === 'circle' && sameCrop(crop, square) && NO_CROP
  const patch = cut ? cropLayer(layer, cut) : { effects: layer.effects }
  return { ...patch, effects: changeEffects(patch.effects, { shape }) }
}

/** Width divided by height of what the layer shows. Only displays tell their size; the others fill their box. */
export function shapeRatio({ source, rect, effects }: Layer, options: CaptureOptions | null): number {
  if (source.kind === 'color') return STAGE.width / STAGE.height
  const display = source.kind === 'display' && options?.displays.find(({ id, primary }) => (source.displayId === PRIMARY_DISPLAY ? primary : id === source.displayId))
  if (!display || !display.width || !display.height) return rect.width / rect.height
  const { left, top, right, bottom } = effects?.crop ?? NO_CROP
  return (display.width * (1 - left - right)) / (display.height * (1 - top - bottom))
}

/* ---------- Text ---------- */

/** A text layer's box always hugs its words, so new words or a new size also change the box. */
export function changeText(layer: Layer, source: TextSource, measure: MeasureText): Partial<Layer> {
  const { width, height } = measure(source.text, source.fontSize)
  return { source, rect: resizeAround(layer.rect, width, height) }
}

/** What dragging a layer to a new size changes: for text that is the letters too. */
export function placeLayer(layer: Layer, rect: Rect): Partial<Layer> {
  if (layer.source.kind !== 'text' || rect.width === layer.rect.width) return { rect }
  const fontSize = Math.round(layer.source.fontSize * (rect.width / layer.rect.width))
  return { rect, source: { ...layer.source, fontSize: Math.max(MIN_FONT, Math.min(MAX_FONT, fontSize)) } }
}

/* ---------- What a layer shows ---------- */

/** Why this layer is blank right now, in words, or null. Unknown options mean we cannot tell, so say nothing. */
export function sourceProblem(source: LayerSource, options: CaptureOptions | null): string | null {
  if (!options) return null
  const has = (list: { id: string }[], id: string): boolean => list.some((item) => item.id === id)
  switch (source.kind) {
    case 'display':
      return source.displayId === PRIMARY_DISPLAY || has(options.displays, source.displayId)
        ? null : 'That display is not connected. Connect it or choose another.'
    case 'window':
      return findWindow(options.windows, source.windowId) ? null : 'That window is closed. Open it and choose it again, or choose another.'
    case 'game':
      if (!options.gameCapture) return 'Game layers only work on Windows. Use a screen or window layer here.'
      return source.windowId === null || findWindow(options.windows, source.windowId) ? null : 'That game is closed. Open it and choose it again, or choose another.'
    case 'webcam':
      return has(options.cameras, source.deviceId) ? null : 'That camera is not connected. Plug it in or choose another.'
    default:
      return null
  }
}
