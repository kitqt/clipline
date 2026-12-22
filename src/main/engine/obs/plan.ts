// Works out the smallest set of steps that turns one scene collection into another. Pure, so it can be tested alone.
import type { Layer, LayerEffects, LayerSource, Rect, Scene, SceneCollection } from '@shared/types'
import { needsFilters } from './effects'

export interface Placement {
  rect: Rect
  effects: LayerEffects
  /** Fills the box instead of keeping its proportions */
  stretch: boolean
}

export type Step =
  | { do: 'createInput'; input: string; source: LayerSource }
  | { do: 'createScene'; scene: string }
  /** The new item is hidden and lands on top, so it must be ordered before it is shown */
  | { do: 'addItem'; scene: string; item: string; input: string; place: Placement }
  | { do: 'placeItem'; item: string; place: Placement }
  /** Topmost first; names every item in the scene */
  | { do: 'orderItems'; scene: string; items: string[] }
  | { do: 'showItem'; item: string; visible: boolean }
  | { do: 'removeItem'; item: string }
  | { do: 'activateScene'; scene: string }
  | { do: 'removeScene'; scene: string }
  | { do: 'removeInput'; input: string }

/** Layers that show the same thing share one input: a camera, for one, can be opened only once. */
export const inputKey = (source: LayerSource): string => JSON.stringify(Object.entries(source).sort(([a], [b]) => (a < b ? -1 : 1)))

/**
 * A layer that shows something else becomes a new item, so the old one can stay until the new one is ready. The same goes
 * for one that begins or stops to need filters, because those are not on the shared input but on a source of its own.
 */
export const itemKey = (sceneId: string, { id, source, effects }: Layer): string =>
  `${sceneId} ${id} ${inputKey(source)}${needsFilters(effects) ? ' filtered' : ''}`

const placementOf = ({ source, rect, effects = {} }: Layer): Placement => ({ rect, effects, stretch: source.kind === 'color' })
const samePlace = (a: Layer, b: Layer): boolean => JSON.stringify(placementOf(a)) === JSON.stringify(placementOf(b))

const inputsOf = (collection: SceneCollection | null): Map<string, LayerSource> =>
  new Map(collection?.scenes.flatMap((scene) => scene.layers).map((layer) => [inputKey(layer.source), layer.source]))

const sameList = (a: string[], b: string[]): boolean => a.length === b.length && a.every((value, index) => value === b[index])

export function keepLayers(collection: SceneCollection, keep: (layer: Layer, sceneId: string) => boolean): SceneCollection {
  return { ...collection, scenes: collection.scenes.map((scene) => ({ ...scene, layers: scene.layers.filter((layer) => keep(layer, scene.id)) })) }
}

export function planScenes(previous: SceneCollection | null, next: SceneCollection): Step[] {
  const oldInputs = inputsOf(previous)
  const newInputs = inputsOf(next)
  const oldScenes = new Map(previous?.scenes.map((scene) => [scene.id, scene]))
  const steps: Step[] = []

  for (const [input, source] of newInputs) if (!oldInputs.has(input)) steps.push({ do: 'createInput', input, source })
  for (const scene of next.scenes) {
    const old = oldScenes.get(scene.id)
    if (!old) steps.push({ do: 'createScene', scene: scene.id })
    steps.push(...planLayers(scene, old?.layers ?? []))
    oldScenes.delete(scene.id)
  }
  if (previous?.activeSceneId !== next.activeSceneId) steps.push({ do: 'activateScene', scene: next.activeSceneId })
  for (const scene of oldScenes.values()) {
    steps.push(...scene.layers.map((layer): Step => ({ do: 'removeItem', item: itemKey(scene.id, layer) })), { do: 'removeScene', scene: scene.id })
  }
  for (const input of oldInputs.keys()) if (!newInputs.has(input)) steps.push({ do: 'removeInput', input })
  return steps
}

function planLayers({ id: scene, layers }: Scene, before: Layer[]): Step[] {
  const old = new Map(before.map((layer) => [itemKey(scene, layer), layer]))
  const wanted = layers.map((layer) => itemKey(scene, layer))
  const leaving = [...old.keys()].filter((item) => !wanted.includes(item))
  const added: Step[] = []
  const placed: Step[] = []
  const shown: Step[] = []
  const order = [...old.keys()]

  for (const layer of layers) {
    const item = itemKey(scene, layer)
    const existing = old.get(item)
    if (!existing) {
      added.push({ do: 'addItem', scene, item, input: inputKey(layer.source), place: placementOf(layer) })
      order.unshift(item)
    } else if (!samePlace(existing, layer)) {
      placed.push({ do: 'placeItem', item, place: placementOf(layer) })
    }
    if ((existing?.visible ?? false) !== layer.visible) shown.push({ do: 'showItem', item, visible: layer.visible })
  }
  const items = [...wanted, ...leaving]
  return [
    ...added,
    ...placed,
    ...(sameList(order, items) ? [] : [{ do: 'orderItems', scene, items } satisfies Step]),
    ...shown,
    ...leaving.map((item): Step => ({ do: 'removeItem', item })),
  ]
}
