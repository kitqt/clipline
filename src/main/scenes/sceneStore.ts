import { randomUUID } from 'node:crypto'
import { copyFileSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import type { Log, SceneStore } from '../contracts'
import type { AudioChannel, AudioSettings, Layer, LayerEffects, LayerKind, Platform, QuickSource, Rect, SceneCollection } from '@shared/types'
import { CANVAS, PRIMARY_DISPLAY } from '@shared/constants'
import { defaultAudio } from '@shared/defaults'
import { AppError } from '@shared/errors'

interface Saved {
  scenes: SceneCollection
  audio: AudioSettings
}

const MIN_SIZE = 8
const LAYER_KINDS: readonly LayerKind[] = ['display', 'window', 'game', 'webcam', 'image', 'text', 'color']

function firstRun(): Saved {
  const id = randomUUID()
  const screen: Layer = {
    id: randomUUID(),
    name: 'Whole screen',
    source: { kind: 'display', displayId: PRIMARY_DISPLAY },
    rect: { x: 0, y: 0, ...CANVAS },
    visible: true,
    locked: true,
  }
  return {
    scenes: { activeSceneId: id, scenes: [{ id, name: 'Main', hotkey: null, layers: [screen] }] },
    audio: defaultAudio(),
  }
}

function invalid(message: string): never {
  throw new AppError('invalid_scenes', message)
}

function checkUnique(ids: string[], message: string): void {
  if (ids.some((id) => typeof id !== 'string' || !id) || new Set(ids).size !== ids.length) invalid(message)
}

function checkRect({ x, y, width, height }: Rect, name: string): void {
  if (![x, y, width, height].every(Number.isFinite)) invalid(`"${name}" has no valid position or size. Remove it and add it again.`)
  if (width < MIN_SIZE || height < MIN_SIZE) invalid(`"${name}" is too small. Make it at least ${MIN_SIZE} pixels wide and tall.`)
}

const between = (value: unknown, min: number, max: number): boolean => value === undefined || (typeof value === 'number' && value >= min && value <= max)

function checkEffects({ crop, opacity, shape, removeColor, brightness, contrast, saturation }: LayerEffects, name: string): void {
  const sides = crop ? [crop.left, crop.top, crop.right, crop.bottom] : []
  const good =
    sides.every((side) => side !== undefined && between(side, 0, 0.9)) &&
    (!crop || (crop.left + crop.right <= 0.95 && crop.top + crop.bottom <= 0.95)) &&
    between(opacity, 0, 1) && [brightness, contrast, saturation].every((value) => between(value, -1, 1)) &&
    (shape === undefined || shape === 'rounded' || shape === 'circle') &&
    (!removeColor || (/^#[0-9a-f]{6}$/i.test(removeColor.color) && between(removeColor.strength, 0, 1)))
  if (!good) invalid(`The effects of "${name}" cannot be used. Reset them and try again.`)
}

function checkQuick({ name, source }: QuickSource): void {
  const id = source?.kind === 'display' ? source.displayId : source?.kind === 'window' ? source.windowId : null
  if (typeof name !== 'string' || typeof id !== 'string' || !id) invalid('That screen or window cannot be used. Choose another one.')
}

function checkScenes({ scenes, activeSceneId, quick }: SceneCollection): void {
  if (quick) checkQuick(quick)

  if (!scenes.length) invalid('Keep at least one scene. Add another one before deleting this.')
  checkUnique(scenes.map((scene) => scene.id), 'Two scenes are copies with the same identity. Delete one and add it again.')
  if (!scenes.some((scene) => scene.id === activeSceneId)) invalid('The selected scene no longer exists. Pick another scene.')
  const layers = scenes.flatMap((scene) => scene.layers)
  checkUnique(layers.map((layer) => layer.id), 'Two layers are copies with the same identity. Delete one and add it again.')
  for (const { name, rect, source, effects } of layers) {
    if (!LAYER_KINDS.includes(source.kind)) invalid(`"${name}" is of a kind this version does not know. Remove it and add it again.`)
    checkRect(rect, name)
    if (effects) checkEffects(effects, name)
  }
}

function checkAudio({ system, mic }: AudioSettings): void {
  const valid = ({ volume }: AudioChannel): boolean => Number.isFinite(volume) && volume >= 0 && volume <= 1
  if (!valid(system) || !valid(mic)) throw new AppError('invalid_audio', 'Set the volume to between 0 and 100%.')
  const { gainDb, gateDb, delayMs } = mic
  const voice = between(gainDb, -20, 30) && (gateDb === null || between(gateDb, -70, -20)) && between(delayMs, 0, 1000)
  const apps = system.apps === null || (Array.isArray(system.apps) && system.apps.every((id) => typeof id === 'string'))
  if (!voice || !apps) throw new AppError('invalid_audio', 'Those sound settings cannot be used. Reset them and try again.')
}

/** Files from older versions miss the newer values. Checks the result. */
function read(value: unknown): Saved {
  const { scenes, audio } = value as Saved
  const fresh = defaultAudio()
  const complete = { system: { ...fresh.system, ...audio.system }, mic: { ...fresh.mic, ...audio.mic } }
  checkScenes(scenes)
  checkAudio(complete)
  return { scenes, audio: complete }
}

function writeAtomically(file: string, text: string): void {
  const temporary = `${file}.tmp`
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(temporary, text, { flush: true })
  try {
    renameSync(temporary, file)
  } catch {
    // Windows refuses to replace a file that a virus scanner or backup has open.
    copyFileSync(temporary, file)
    rmSync(temporary, { force: true })
  }
}

export function createSceneStore(options: { file: string; platform: Platform; log: Log }): SceneStore {
  const { file, platform, log } = options
  let saved = load()

  function load(): Saved {
    let text: string
    try {
      text = readFileSync(file, 'utf8')
    } catch (error) {
      const fresh = firstRun()
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') tryToWrite(fresh)
      else log('scenes', 'The scenes file could not be read', error)
      return fresh
    }
    try {
      const { scenes, audio } = read(JSON.parse(text))
      // macOS numbers its windows anew each time, so by now the number may belong to something that should stay private.
      const outdated = platform === 'darwin' && scenes.quick?.source.kind === 'window'
      return { scenes: outdated ? { ...scenes, quick: null } : scenes, audio }
    } catch (error) {
      log('scenes', 'The scenes file is damaged; keeping a copy and starting again', error)
      return replaceDamaged()
    }
  }

  function replaceDamaged(): Saved {
    const fresh = firstRun()
    try {
      copyFileSync(file, `${file}.bad`)
      tryToWrite(fresh)
    } catch (error) {
      // Without a copy, leave the damaged file alone until something new is saved.
      log('scenes', 'The damaged scenes file could not be copied', error)
    }
    return fresh
  }

  function tryToWrite(next: Saved): void {
    try {
      writeAtomically(file, JSON.stringify(next, null, 2))
    } catch (error) {
      log('scenes', 'The first scene could not be written', error)
    }
  }

  function store(patch: Partial<Saved>): void {
    const next = structuredClone({ ...saved, ...patch })
    try {
      writeAtomically(file, JSON.stringify(next, null, 2))
    } catch (error) {
      log('scenes', 'The scenes file could not be written', error)
      throw new AppError('save_failed', 'Your changes could not be saved. Check that your disk has free space, then try again.')
    }
    saved = next
  }

  const get = (): SceneCollection => structuredClone(saved.scenes)
  const getAudio = (): AudioSettings => structuredClone(saved.audio)

  function save(collection: SceneCollection): SceneCollection {
    checkScenes(collection)
    store({ scenes: collection })
    return get()
  }

  return {
    get,
    save,
    activate(sceneId) {
      if (!saved.scenes.scenes.some((scene) => scene.id === sceneId)) {
        throw new AppError('scene_not_found', 'That scene no longer exists. Pick another scene.')
      }
      return save({ ...saved.scenes, activeSceneId: sceneId, quick: null })
    },
    showSource: (quick) => save({ ...saved.scenes, quick }),
    getAudio,
    setAudio(audio) {
      checkAudio(audio)
      store({ audio })
      return getAudio()
    },
    replace(value) {
      let next: Saved
      try {
        next = read(value)
      } catch (error) {
        log('scenes', 'These scenes cannot be used', error)
        throw new AppError('invalid_scenes', 'The scenes in that file cannot be used.')
      }
      // Picked for the moment, and perhaps on another computer.
      store({ ...next, scenes: { ...next.scenes, quick: null } })
    },
  }
}
