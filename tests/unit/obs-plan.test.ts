import { describe, expect, it } from 'vitest'
import type { Layer, LayerEffects, LayerSource, SceneCollection } from '@shared/types'
import { inputKey, itemKey, planScenes, type Placement, type Step } from '../../src/main/engine/obs/plan'

const rect = { x: 0, y: 0, width: 100, height: 50 }
const cam: LayerSource = { kind: 'webcam', deviceId: 'c1' }
const picture = (path: string): LayerSource => ({ kind: 'image', path })
const layer = (id: string, source: LayerSource, extra: Partial<Layer> = {}): Layer =>
  ({ id, name: id, source, rect, visible: true, locked: false, ...extra })
const collection = (scenes: Record<string, Layer[]>, activeSceneId = Object.keys(scenes)[0]!): SceneCollection => ({
  activeSceneId,
  scenes: Object.entries(scenes).map(([id, layers]) => ({ id, name: id, hotkey: null, layers })),
})
const kinds = (steps: Step[]): string[] => steps.map((step) => step.do)

/** Carries the steps out on a simple model of the engine and refuses impossible ones. */
class Model {
  inputs = new Set<string>()
  scenes = new Map<string, { item: string; input: string; visible: boolean }[]>()
  places = new Map<string, Placement>()
  active = ''
  private sceneOf(item: string) {
    const found = [...this.scenes.values()].find((items) => items.some((entry) => entry.item === item))
    if (!found) throw new Error(`no item ${item}`)
    return found
  }
  run(steps: Step[]): void {
    for (const step of steps) {
      if (step.do === 'createInput') this.inputs.add(step.input)
      else if (step.do === 'createScene') this.scenes.set(step.scene, [])
      else if (step.do === 'addItem') {
        if (!this.inputs.has(step.input)) throw new Error('missing input')
        this.scenes.get(step.scene)!.unshift({ item: step.item, input: step.input, visible: false })
        this.places.set(step.item, step.place)
      } else if (step.do === 'placeItem') this.places.set(step.item, step.place)
      else if (step.do === 'orderItems') {
        const items = this.scenes.get(step.scene)!
        if (items.length !== step.items.length) throw new Error('every item must be named')
        items.sort((a, b) => step.items.indexOf(a.item) - step.items.indexOf(b.item))
      } else if (step.do === 'showItem') this.sceneOf(step.item).find((entry) => entry.item === step.item)!.visible = step.visible
      else if (step.do === 'removeItem') {
        const items = this.sceneOf(step.item)
        items.splice(items.findIndex((entry) => entry.item === step.item), 1)
      } else if (step.do === 'activateScene') {
        if (!this.scenes.has(step.scene)) throw new Error('missing scene')
        this.active = step.scene
      } else if (step.do === 'removeScene') {
        if (this.active === step.scene) throw new Error('scene is on screen')
        this.scenes.delete(step.scene)
      } else {
        if ([...this.scenes.values()].flat().some((entry) => entry.input === step.input)) throw new Error('input in use')
        this.inputs.delete(step.input)
      }
    }
  }
}
const expectMatches = (model: Model, wanted: SceneCollection): void => {
  expect(model.active).toBe(wanted.activeSceneId)
  expect([...model.scenes.keys()].sort()).toEqual(wanted.scenes.map((scene) => scene.id).sort())
  for (const scene of wanted.scenes) {
    expect(model.scenes.get(scene.id)!.map(({ item, visible }) => [item, visible])).toEqual(scene.layers.map((entry) => [itemKey(scene.id, entry), entry.visible]))
    for (const entry of scene.layers) expect(model.places.get(itemKey(scene.id, entry))).toMatchObject({ rect: entry.rect, effects: entry.effects ?? {} })
  }
  expect([...model.inputs].sort()).toEqual([...new Set(wanted.scenes.flatMap((scene) => scene.layers.map((entry) => inputKey(entry.source))))].sort())
}

describe('planning scene changes', () => {
  it('does nothing when nothing changed, whatever was renamed or locked', () => {
    const before = collection({ a: [layer('1', cam)] })
    const after = collection({ a: [layer('1', cam, { name: 'Face', locked: true })] })
    expect(planScenes(before, after)).toEqual([])
  })

  it('opens a camera once, however many layers show it', () => {
    const steps = planScenes(null, collection({ a: [layer('1', cam)], b: [layer('2', { deviceId: 'c1', kind: 'webcam' })] }))
    expect(steps.filter((step) => step.do === 'createInput')).toHaveLength(1)
    expect(steps.filter((step) => step.do === 'addItem')).toHaveLength(2)
  })

  it('only moves a layer that was moved', () => {
    const moved = { ...rect, x: 40 }
    const after = collection({ a: [layer('1', cam, { rect: moved })] })
    expect(planScenes(collection({ a: [layer('1', cam)] }), after)).toEqual([{ do: 'placeItem', item: itemKey('a', after.scenes[0]!.layers[0]!), place: { rect: moved, effects: {}, stretch: false } }])
  })

  it('changes a look in place, and swaps the layer only when it begins to need filters', () => {
    const steps = (before: LayerEffects, after: LayerEffects) =>
      kinds(planScenes(collection({ a: [layer('1', cam, { effects: before })] }), collection({ a: [layer('1', cam, { effects: after })] })))
    expect(steps({}, { mirror: true, crop: { left: 0.1, top: 0, right: 0, bottom: 0 } })).toEqual(['placeItem'])
    expect(steps({ opacity: 0.5 }, { opacity: 0.6, shape: 'circle' })).toEqual(['placeItem'])
    expect(steps({}, { opacity: 0.5 })).toEqual(['addItem', 'showItem', 'removeItem'])
    expect(steps({ opacity: 0.5 }, { opacity: 0.5 })).toEqual([])
  })

  it('only switches when another scene was chosen', () => {
    const scenes = { a: [layer('1', cam)], b: [] }
    expect(planScenes(collection(scenes, 'a'), collection(scenes, 'b'))).toEqual([{ do: 'activateScene', scene: 'b' }])
  })

  it('orders new layers before showing them', () => {
    const steps = kinds(planScenes(null, collection({ a: [layer('top', cam), layer('bottom', picture('x'))] })))
    expect(steps.indexOf('orderItems')).toBeLessThan(steps.indexOf('showItem'))
  })

  it('shows the replacement before removing what it replaces', () => {
    const steps = kinds(planScenes(collection({ a: [layer('1', picture('x'))] }), collection({ a: [layer('1', picture('y'))] })))
    expect(steps).toEqual(['createInput', 'addItem', 'showItem', 'removeItem', 'removeInput'])
  })

  it('leaves the old scene before deleting it', () => {
    const steps = kinds(planScenes(collection({ a: [layer('1', cam)], b: [] }, 'a'), collection({ b: [] })))
    expect(steps).toEqual(['activateScene', 'removeItem', 'removeScene', 'removeInput'])
  })

  it('reaches the wanted result from any earlier one', () => {
    let seed = 7
    const random = (limit: number): number => (seed = (seed * 48271) % 2147483647) % limit
    const sources = [cam, picture('x'), picture('y'), { kind: 'display', displayId: 'primary' } as const]
    const randomCollection = (): SceneCollection => {
      const names = ['a', 'b', 'c'].filter((_, index) => index === 0 || random(2) === 1).sort(() => random(3) - 1)
      const layers = (): Layer[] =>
        ['1', '2', '3', '4'].filter(() => random(3) > 0).sort(() => random(3) - 1)
          .map((id) => layer(id, sources[random(4)]!, { visible: random(2) === 1, rect: { ...rect, x: random(3) }, effects: [{}, { mirror: true }, { opacity: 0.5 }][random(3)]! }))
      return collection(Object.fromEntries(names.map((name) => [name, layers()])), names[random(names.length)])
    }
    const model = new Model()
    let previous: SceneCollection | null = null
    for (let round = 0; round < 300; round++) {
      const next = randomCollection()
      model.run(planScenes(previous, next))
      expectMatches(model, next)
      previous = next
    }
  })
})
