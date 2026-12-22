import type { PermissionState, Scene } from './types'

/** True when a clip would be nothing but black: everything visible in the scene comes from a screen the app may not see. */
export function wouldBeBlack(scene: Scene | undefined, screen: PermissionState): boolean {
  if (!scene || screen === 'granted' || screen === 'not_needed') return false
  const visible = scene.layers.filter((layer) => layer.visible)
  return visible.length > 0 && visible.every(({ source }) => source.kind === 'display' || source.kind === 'window')
}
