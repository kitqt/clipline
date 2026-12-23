// What ends up in clips: one of the person's scenes, or a screen or window picked on the Capture page. The pick lives
// beside the scenes, so that a quick change of mind never touches anything that was built with care.
import { CANVAS } from './constants'
import type { QuickSource, Scene, SceneCollection, WindowOption } from './types'

/** No scene can have this id: those are random. */
const QUICK_ID = 'quick'

const quickScene = ({ name, source }: QuickSource): Scene => ({
  id: QUICK_ID, name, hotkey: null,
  layers: [{ id: QUICK_ID, name, source, rect: { x: 0, y: 0, ...CANVAS }, visible: true, locked: true }],
})

/** The scene in clips right now. */
export const shownScene = ({ scenes, activeSceneId, quick }: SceneCollection): Scene | undefined =>
  quick ? quickScene(quick) : scenes.find(({ id }) => id === activeSceneId)

/** The same for the recorder, which only knows scenes. */
export const forRecorder = ({ scenes, activeSceneId, quick }: SceneCollection): SceneCollection =>
  quick ? { scenes: [...scenes, quickScene(quick)], activeSceneId: QUICK_ID } : { scenes, activeSceneId }

/**
 * The open window that a saved id stands for. On Windows an id is "title:kind:program", and when the title has changed the
 * recorder goes on with the same program, so that is not a closed window. The parts themselves never contain a colon.
 */
export function findWindow(windows: WindowOption[], id: string): WindowOption | undefined {
  const [, , program] = id.split(':')
  return windows.find((window) => window.id === id) ?? (program ? windows.find((window) => window.id.split(':')[2] === program) : undefined)
}
