// The part of a scene that setup changes: its bottom capture layer, which is what clips show.
import { CANVAS, PRIMARY_DISPLAY } from '@shared/constants'
import type { Layer, LayerSource, SceneCollection } from '@shared/types'

export type CaptureSource = Extract<LayerSource, { kind: 'display' | 'window' | 'game' }>

export const MAIN_DISPLAY: CaptureSource = { kind: 'display', displayId: PRIMARY_DISPLAY }

const captures = (layer: Layer): boolean => ['display', 'window', 'game'].includes(layer.source.kind)

/** Layers are listed top first, so the last match is the bottom one. */
export function captureSource({ scenes, activeSceneId }: SceneCollection): CaptureSource | null {
  const layer = scenes.find((scene) => scene.id === activeSceneId)?.layers.findLast(captures)
  return layer ? (layer.source as CaptureSource) : null
}

export function withCaptureSource(collection: SceneCollection, source: CaptureSource, name: string): SceneCollection {
  return {
    ...collection,
    scenes: collection.scenes.map((scene) => {
      if (scene.id !== collection.activeSceneId) return scene
      const at = scene.layers.findLastIndex(captures)
      if (at < 0) {
        const layer: Layer = { id: crypto.randomUUID(), name, source, rect: { x: 0, y: 0, ...CANVAS }, visible: true, locked: true }
        return { ...scene, layers: [...scene.layers, layer] }
      }
      return { ...scene, layers: scene.layers.map((layer, i) => (i === at ? { ...layer, name, source, visible: true } : layer)) }
    }),
  }
}
