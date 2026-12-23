// Everything that is seen: scenes, layers, their looks, and how one scene changes into another.
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { DisplayOption, LayerSource, Platform, SceneCollection } from '@shared/types'
import type { EngineConfig } from '../../contracts'
import { cropPixels, fitInside, LOOK_FILTERS, lookSettings, needsFilters, NO_CROP, type Size } from './effects'
import { Filters, Memory } from './filters'
import { drawMask } from './mask'
import type { Osn, OsnCrop, OsnInput, OsnItem, OsnListItem, OsnScene, OsnTransition, OsnVideo } from './osn'
import { inputKey, itemKey, keepLayers, planScenes, type Placement, type Step } from './plan'
import { cameraSize, CURSOR_SETTINGS, isAllowed, layerSpec, WINDOWS_GRAPHICS_CAPTURE, type Grants, type SourceSpec } from './sources'

const SCENE_CHANNEL = 0
const FADE_MS = 250
/** The engine tries a display again every 3 s, so by now it had a second chance. */
const PICTURE_LIMIT_MS = 5_000
/** How often the size of a picture is looked up while something about it depends on that */
const SIZE_CHECK_MS = 250

const PLAIN_ITEM = {
  crop: NO_CROP,
  scaleX: 1, scaleY: 1, x: 0, y: 0, rotation: 0,
  visible: false, streamVisible: true, recordingVisible: true,
  scaleFilter: 0, blendingMode: 0, blendingMethod: 0,
}

/**
 * Filters work on a source, and layers share sources. So a layer that needs filters gets a source of its own, which does
 * nothing but show the shared one. A transition that never changes does just that, and always has the right size.
 */
interface Look {
  source: OsnInput
  holder: OsnTransition
  filters: Filters<keyof typeof LOOK_FILTERS>
}

interface ShownInput {
  input: OsnInput
  type: string
}

interface ShownItem {
  item: OsnItem
  input: OsnInput
  place: Placement
  look: Look | null
  /** The last known size of the picture, for as long as something depends on it */
  size: Size | null
  memory: Memory
}

export interface StageOptions {
  osn: Osn
  platform: Platform
  video: OsnVideo
  types: readonly string[]
  log: (message: string, detail?: unknown) => void
  /** Where the masks are kept. It is emptied first */
  maskDir: string
  displays: () => DisplayOption[]
  /** Reads the choices a source offers */
  probe: (type: string, settings: object, names: string[]) => OsnListItem[][]
}

export type StageLook = Pick<EngineConfig, 'showCursor' | 'transition'> & {
  /** Canvas pixels per unit of a layer's place */
  scale: number
}

export class Stage {
  /** What is really in the engine: layers that could not be shown are left out, so they are tried again next time */
  private applied: SceneCollection | null = null
  private readonly inputs = new Map<string, ShownInput>()
  private readonly scenes = new Map<string, OsnScene>()
  private readonly items = new Map<string, ShownItem>()
  /** Displays on Windows that have not given a picture yet */
  private readonly unseen = new Set<OsnInput>()
  private pictureCheck: NodeJS.Timeout | undefined
  private sizeCheck: NodeJS.Timeout | undefined
  private look: StageLook = { showCursor: true, transition: 'cut', scale: 1 }
  private live: OsnScene | null = null
  private fade: OsnTransition | null = null
  /** Off the air. The engine draws whatever is on the air for every picture, and captures displays and windows for it, even when nobody looks */
  private resting = false
  private made = 0

  constructor(private readonly options: StageOptions) {
    rmSync(options.maskDir, { recursive: true, force: true })
    mkdirSync(options.maskDir, { recursive: true })
  }

  /* ---------- Settings ---------- */

  configure(look: StageLook): void {
    const before = this.look
    this.look = look
    if (look.scale !== before.scale) for (const shown of this.items.values()) this.place(shown)
    if (look.showCursor !== before.showCursor) {
      for (const { input, type } of this.inputs.values()) if (CURSOR_SETTINGS[type]) input.update({ [CURSOR_SETTINGS[type]]: look.showCursor })
    }
    if (look.transition !== before.transition && this.live) this.show(this.live, false)
  }

  /** Puts a scene on the air, now or by fading over from the one before. */
  private show(scene: OsnScene, smoothly: boolean): void {
    const { osn } = this.options
    this.live = scene
    if (this.look.transition !== 'fade') {
      this.putOnAir()
      this.fade?.clear()
      this.fade?.release()
      this.fade = null
      return
    }
    if (this.fade && smoothly && !this.resting) return this.fade.start(FADE_MS, scene.source)
    const isNew = !this.fade
    this.fade ??= osn.TransitionFactory.create('fade_transition', `fade ${++this.made}`)
    this.fade.set(scene.source)
    if (isNew) this.putOnAir()
  }

  private putOnAir(): void {
    if (this.resting || !this.live) return
    this.options.osn.Global.setOutputSource(SCENE_CHANNEL, this.look.transition === 'fade' ? this.fade : this.live.source)
  }

  /** Stops drawing and capturing, but keeps everything ready. */
  rest(): void {
    if (this.resting) return
    this.resting = true
    this.stop()
    this.options.osn.Global.setOutputSource(SCENE_CHANNEL, null)
  }

  /** Whether it was resting, so that the captures need a moment before they show something */
  wake(): boolean {
    if (!this.resting) return false
    this.resting = false
    this.putOnAir()
    this.checkPictures()
    this.followSizes()
    return true
  }

  /* ---------- Scenes ---------- */

  apply(collection: SceneCollection, grants: Grants): void {
    const { platform, displays } = this.options
    const primary = remember(() => (grants.screen ? displays().find((display) => display.primary)?.id : null) ?? null)
    const spec = remember((source: LayerSource) => this.usable(layerSpec(source, platform, primary, this.look.showCursor), grants), inputKey)
    const next = keepLayers(collection, ({ source }) => this.inputs.has(inputKey(source)) || spec(source) !== null)
    // A scene that is about to go cannot be faded away from.
    const smoothly = next.scenes.some(({ id }) => id === this.applied?.activeSceneId)
    for (const step of planScenes(this.applied, next)) this.run(step, (source) => spec(source)!, smoothly)
    this.applied = keepLayers(next, (layer, sceneId) => this.items.has(itemKey(sceneId, layer)))
    this.checkPictures()
    this.followSizes()
  }

  /** After displays were connected, removed or woken up, their capture has to begin again. */
  refreshDisplays(collection: SceneCollection, grants: Grants): void {
    this.apply(keepLayers(collection, ({ source }) => source.kind !== 'display'), grants)
    this.apply(collection, grants)
  }

  stop(): void {
    clearTimeout(this.pictureCheck)
    clearInterval(this.sizeCheck)
  }

  /**
   * Windows can refuse the engine's usual way of copying a display, for one when four programs already do it. The engine
   * would try again for ever and record black, so capture such a display the other way.
   */
  private checkPictures(): void {
    clearTimeout(this.pictureCheck)
    if (!this.unseen.size || this.resting) return
    this.pictureCheck = setTimeout(() => {
      try {
        for (const input of this.unseen) {
          if (!input.showing) continue
          this.unseen.delete(input)
          if (input.width) continue
          this.options.log('A display gave no picture, so it is captured the other way')
          input.update({ method: WINDOWS_GRAPHICS_CAPTURE })
        }
      } catch (error) {
        this.options.log('The displays could not be checked', error)
      }
    }, PICTURE_LIMIT_MS)
  }

  /** The engine quietly accepts source types it does not have, so check first. */
  private usable(spec: SourceSpec | null, grants: Grants): SourceSpec | null {
    return spec && this.options.types.includes(spec.type) && isAllowed(spec, grants) ? spec : null
  }

  /** Safe to repeat: after a failure half way, the next attempt runs some steps again. */
  private run(step: Step, specOf: (source: LayerSource) => SourceSpec, smoothly: boolean): void {
    const { osn, video } = this.options
    switch (step.do) {
      case 'createInput':
        if (!this.inputs.has(step.input)) this.addInput(step.input, specOf(step.source))
        return
      case 'createScene':
        if (!this.scenes.has(step.scene)) this.scenes.set(step.scene, osn.SceneFactory.create(`scene ${++this.made}`))
        return
      case 'addItem': {
        const input = this.inputs.get(step.input)?.input
        if (!input || this.items.has(step.item)) return
        const look = needsFilters(step.place.effects) ? this.createLook(input) : null
        const item = this.scenes.get(step.scene)!.add(look?.source ?? input, { name: step.item, ...PLAIN_ITEM }, video)
        const shown: ShownItem = { item, input, look, place: step.place, size: null, memory: new Memory({ crop: NO_CROP }) }
        this.items.set(step.item, shown)
        this.place(shown)
        return
      }
      case 'placeItem': {
        const shown = this.items.get(step.item)
        if (!shown) return
        shown.place = step.place
        this.place(shown)
        return
      }
      case 'orderItems':
        this.scenes.get(step.scene)?.orderItems(step.items.flatMap((item) => this.items.get(item)?.item.id ?? []))
        return
      case 'showItem': {
        const shown = this.items.get(step.item)
        if (shown) shown.item.visible = step.visible
        return
      }
      case 'activateScene':
        this.show(this.scenes.get(step.scene)!, smoothly)
        return
      case 'removeItem':
        this.removeItem(step.item)
        return
      case 'removeScene':
        this.scenes.get(step.scene)?.release()
        this.scenes.delete(step.scene)
        return
      case 'removeInput': {
        const input = this.inputs.get(step.input)?.input
        if (!input) return
        this.unseen.delete(input)
        input.release()
        this.inputs.delete(step.input)
      }
    }
  }

  private removeItem(key: string): void {
    const shown = this.items.get(key)
    if (!shown) return
    this.items.delete(key)
    shown.item.remove()
    if (!shown.look) return
    shown.look.filters.release()
    shown.look.holder.clear()
    shown.look.holder.release()
  }

  /** One broken camera must not take the whole scene down. */
  private addInput(key: string, spec: SourceSpec): void {
    const { osn, log } = this.options
    try {
      const size = spec.type === 'dshow_input' ? this.readCameraSize(spec) : {}
      const input = osn.InputFactory.create(spec.type, `layer ${++this.made}`, { ...spec.settings, ...size })
      if (spec.type === 'monitor_capture') this.unseen.add(input)
      // Sound comes only from the sound sources; screens and cameras would add it a second time.
      input.muted = true
      this.inputs.set(key, { input, type: spec.type })
    } catch (error) {
      log(`A ${spec.type} layer could not be shown`, error)
    }
  }

  /** Read before the camera is opened, because changing its size later means opening it a second time. */
  private readCameraSize({ type, settings }: SourceSpec): Record<string, unknown> {
    try {
      return cameraSize(this.options.probe(type, { ...settings, active: false }, ['resolution'])[0]!)
    } catch (error) {
      this.options.log('The sizes of a camera could not be read', error)
      return {}
    }
  }

  /* ---------- Looks ---------- */

  private createLook(input: OsnInput): Look | null {
    const { osn, log } = this.options
    try {
      const name = `look ${++this.made}`
      const holder = osn.TransitionFactory.create('cut_transition', name)
      holder.set(input)
      const source = osn.InputFactory.fromName(name)
      return { source, holder, filters: new Filters(osn, source, name, LOOK_FILTERS) }
    } catch (error) {
      log('A layer is shown without its look', error)
      return null
    }
  }

  /** Brings one layer in line with its place and effects, touching only what changed. */
  private place(shown: ShownItem): void {
    const { item, look, memory, place: { rect, effects, stretch } } = shown
    const sized = needsSize(shown.place)
    if (sized) shown.size = stretch ? rect : (sizeOf(shown.input) ?? shown.size)
    const { size } = shown
    // One colour looks the same however much of it is cut away.
    const crop = sized && size && !stretch ? cropPixels(size, effects.crop) : NO_CROP
    memory.set('crop', crop, (value) => (item.crop = value))
    if (look) {
      const { chromaKey, colorKey, color } = lookSettings(effects)
      look.filters.set('chromaKey', chromaKey)
      look.filters.set('colorKey', colorKey)
      look.filters.set('color', color)
      look.filters.set('mask', effects.shape && size ? this.maskSettings(size, crop, effects.shape) : null)
    }
    // Last, and out of sight until the size is known, so that what was cut away or rounded off never shows.
    const transform = fitInside(rect, { scale: this.look.scale, mirror: effects.mirror, stretch, parked: sized && !size })
    memory.set('transform', transform, (value) => (item.transformInfo = value))
  }

  private maskSettings(size: Size, crop: OsnCrop, shape: 'rounded' | 'circle'): object {
    const area = { x: crop.left, y: crop.top, width: size.width - crop.left - crop.right, height: size.height - crop.top - crop.bottom }
    const name = createHash('sha1').update(JSON.stringify([size, area, shape])).digest('hex').slice(0, 16)
    const file = join(this.options.maskDir, `${name}.png`)
    if (!existsSync(file)) writeFileSync(file, drawMask(size, area, shape))
    return { type: 'mask_alpha_filter.effect', image_path: file, stretch: true }
  }

  /** Sources tell their size only once they have a picture, and a window can change it at any time. */
  private followSizes(): void {
    clearInterval(this.sizeCheck)
    if (this.resting) return
    const watched = [...this.items.values()].filter(({ place }) => needsSize(place) && !place.stretch)
    if (!watched.length) return
    this.sizeCheck = setInterval(() => {
      try {
        for (const shown of watched) this.place(shown)
      } catch (error) {
        clearInterval(this.sizeCheck)
        this.options.log('The sizes of the layers could not be followed', error)
      }
    }, SIZE_CHECK_MS)
  }
}

const needsSize = ({ effects }: Placement): boolean => !!effects.crop || !!effects.shape

function sizeOf({ width, height }: OsnInput): Size | null {
  return width && height ? { width, height } : null
}

/** Calls the function once per different argument. */
function remember<A extends unknown[], R>(compute: (...args: A) => R, keyOf: (...args: A) => string = () => ''): (...args: A) => R {
  const known = new Map<string, R>()
  return (...args) => {
    const key = keyOf(...args)
    if (!known.has(key)) known.set(key, compute(...args))
    return known.get(key)!
  }
}
