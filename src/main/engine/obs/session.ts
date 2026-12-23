// Everything the app does with osn. Runs in its own process (see host.ts), because every call here blocks.
import { basename, join } from 'node:path'
import { totalmem } from 'node:os'
import { setTimeout as sleep } from 'node:timers/promises'
import type { AudioLevels, AudioSettings, CaptureOptions, DeviceOption, DisplayOption, EngineStats, Platform, Rect, SceneCollection } from '@shared/types'
import { CANVAS } from '@shared/constants'
import type { EngineConfig } from '../../contracts'
import { encoderOptions } from './encoders'
import { createLevelReader } from './levels'
import { STEREO, type Osn, type OsnListItem, type OsnVideo } from './osn'
import { FILE_TIME } from './outputs'
import { Recorder, usableFolder } from './recorder'
import { Sounds } from './sounds'
import { MAC_SCREEN, MAC_SYSTEM_SOUND, parseAudioApps, parseCameras, parseDevices, parseDisplays, parseWindows, WINDOWS_APP_SOUND, type Grants } from './sources'
import { Stage } from './stage'

const PREVIEW = 'preview'
/** Long enough for "off and on again", and for moving the live picture, without closing every capture in between */
const REST_AFTER_MS = 5_000
/** Captures need a moment to begin again. Without it, clips and recordings would begin with a black picture. */
const WAKE_MS = 300
/** The smallest output that every graphics card accepts */
const SPARE = { baseWidth: 64, baseHeight: 64, outputWidth: 64, outputHeight: 64 }

/** The size everything is drawn in, as a multiple of the canvas that layers are placed on. Never below the largest file, so nothing is enlarged. */
const canvasScale = ({ quality, recordingQuality }: EngineConfig): number =>
  Math.max(1, ...[quality, recordingQuality ?? quality].map(({ height }) => height / CANVAS.height))

function videoSettings({ quality: { width, height, fps } }: EngineConfig, scale: number): object {
  return {
    fpsNum: fps, fpsDen: 1,
    baseWidth: CANVAS.width * scale, baseHeight: CANVAS.height * scale, outputWidth: width, outputHeight: height,
    // NV12, BT.709, limited range, bilinear scaling, fractional frame rate: what every player expects.
    outputFormat: 2, colorspace: 2, range: 1, scaleType: 3, fpsType: 2,
  }
}

export interface PreviewRequest {
  /** Native window handle; only Windows needs it */
  window: Uint8Array
  /** In the engine's units: real pixels on Windows, points on macOS */
  area: Rect
}

/** Counted since the engine began */
interface Pictures {
  drawn: number
  drawnLate: number
  encoded: number
  skipped: number
}

export interface SessionOptions {
  osn: Osn
  platform: Platform
  /** For files the session needs itself */
  dataDir: string
  log: (message: string, detail?: unknown) => void
  onLevels: (levels: AudioLevels) => void
  /** An output stopped although nobody asked it to */
  onFailure: (reason: string) => void
  now?: () => number
  /** Of this computer, in bytes */
  memory?: number
}

export class Session {
  private readonly osn: Osn
  private readonly platform: Platform
  private readonly log: SessionOptions['log']
  private readonly types: string[]
  /**
   * Streamlabs' engine draws the first of its outputs twice, once for a view that nobody can use. So the first one is
   * tiny and empty, and the real one is drawn once.
   */
  private readonly spare: OsnVideo
  private readonly video: OsnVideo
  private readonly recorder: Recorder
  private readonly stage: Stage
  private readonly sounds: Sounds

  private config: EngineConfig | null = null
  private previewArea: string | null = null
  /** The counts when clipping or recording began */
  private begun: Pictures | null = null
  private made = 0
  /** How many are waiting for a picture right now */
  private waiting = 0
  private restTimer: NodeJS.Timeout | undefined

  /** Expects osn to be connected and initialised. */
  constructor({ osn, platform, dataDir, log, onLevels, onFailure, now = Date.now, memory = totalmem() }: SessionOptions) {
    this.osn = osn
    this.platform = platform
    this.log = log
    this.types = osn.InputFactory.types()
    osn.AudioFactory.audioContext = { sampleRate: 48_000, speakers: STEREO }
    osn.Global.multipleRendering = false
    this.spare = osn.VideoFactory.create()
    this.video = osn.VideoFactory.create()
    this.recorder = new Recorder({ osn, video: this.video, log, onFailure, now, memory })
    this.stage = new Stage({
      osn, platform, log, video: this.video, types: this.types, maskDir: join(dataDir, 'masks'),
      displays: () => this.listScreens().displays,
      probe: (type, settings, names) => this.probe(type, settings, names),
    })
    this.sounds = new Sounds({ osn, platform, log, types: this.types })
    // The meters are read by the loop that this first callback starts.
    osn.NodeObs.RegisterSourceCallback(() => undefined)
    osn.NodeObs.RegisterVolmeterCallback(createLevelReader({ kindOf: (name) => this.sounds.kindOf(name), emit: onLevels, now }))
  }

  /* ---------- Settings and files ---------- */

  /** `window` is the native handle of one of the app's windows; only Windows needs it. */
  start(config: EngineConfig, grants: Grants, window: Uint8Array | null = null): { encoder: string } {
    const result = this.configure(config)
    if (window) this.joinWindow(window)
    this.applyScenes(config.scenes, grants)
    this.applyAudio(config.audio, grants)
    this.restSoon()
    return result
  }

  /**
   * The engine's program never tells Windows that it understands display scaling. Until it does, Windows refuses it the
   * usual way of copying a display, so clips would be black, and gives it scaled-down sizes and positions. Windows
   * corrects this for good when a window of the engine is put inside one of ours, as the live picture is. So do that
   * once, unseen, before anything is captured.
   */
  private joinWindow(window: Uint8Array): void {
    try {
      this.osn.NodeObs.OBS_content_createDisplay(Buffer.from(window), PREVIEW, 0, false, this.video)
      this.osn.NodeObs.OBS_content_destroyDisplay(PREVIEW)
    } catch (error) {
      this.log('The engine could not join the window', error)
    }
  }

  configure(config: EngineConfig): { encoder: string } {
    const scale = canvasScale(config)
    this.recorder.destroy()
    const settings = videoSettings(config, scale)
    this.spare.video = { ...settings, ...SPARE }
    this.video.video = settings
    this.config = config
    this.recorder.configure(config)
    this.stage.configure({ scale, showCursor: config.showCursor, transition: config.transition })
    return { encoder: this.recorder.encoder }
  }

  async startBuffer(): Promise<{ encoder: string }> {
    return this.withPicture(async () => {
      this.countFromNow()
      await this.recorder.startBuffer()
      return { encoder: this.recorder.encoder }
    })
  }

  async stopBuffer(): Promise<void> {
    await this.recorder.stopBuffer()
    this.restSoon()
  }

  saveBuffer(): Promise<string> {
    return this.recorder.saveBuffer()
  }

  startRecording(): Promise<void> {
    return this.withPicture(() => {
      this.countFromNow()
      return this.recorder.startRecording()
    })
  }

  stopRecording(): Promise<string> {
    return this.recorder.stopRecording().finally(() => this.restSoon())
  }

  async screenshot(): Promise<string> {
    const { saveFolder } = this.config!
    const { path } = await this.withPicture(() =>
      this.osn.NodeObs.OBS_content_takeScreenshot(this.video, usableFolder(saveFolder), FILE_TIME, false))
    // The engine was given the folder's real location; answer with the one the person chose.
    return join(saveFolder, basename(path))
  }

  /* ---------- Resting while nobody needs the picture ---------- */

  private async withPicture<T>(task: () => Promise<T>): Promise<T> {
    this.waiting++
    try {
      if (this.stage.wake()) await sleep(WAKE_MS)
      return await task()
    } finally {
      this.waiting--
      this.restSoon()
    }
  }

  private restSoon(): void {
    clearTimeout(this.restTimer)
    this.restTimer = setTimeout(() => {
      if (this.waiting || this.recorder.active || this.previewArea) return
      try {
        this.stage.rest()
      } catch (error) {
        this.log('The engine could not rest', error)
      }
    }, REST_AFTER_MS)
  }

  /* ---------- Numbers ---------- */

  stats(): Omit<EngineStats, 'diskFreeBytes'> {
    const { CPU, frameRate, memoryUsage } = this.osn.NodeObs.OBS_API_getPerformanceStatistics()
    const now = this.countPictures()
    const since = (this.recorder.active && this.begun) || now
    const lost = (missing: 'drawnLate' | 'skipped', all: 'drawn' | 'encoded'): number => {
      const total = now[all] - since[all]
      return total > 0 ? Math.min(100, Math.max(0, ((now[missing] - since[missing]) / total) * 100)) : 0
    }
    return {
      fps: frameRate, cpuPercent: Math.min(100, Math.max(0, CPU)), memoryMb: memoryUsage,
      renderLostPercent: lost('drawnLate', 'drawn'), encodeLostPercent: lost('skipped', 'encoded'),
    }
  }

  private countPictures(): Pictures {
    const { totalFrames, laggedFrames } = this.osn.Global
    const { encodedFrames, skippedFrames } = this.video
    return { drawn: totalFrames, drawnLate: laggedFrames, encoded: encodedFrames, skipped: skippedFrames }
  }

  private countFromNow(): void {
    if (!this.recorder.active) this.begun = this.countPictures()
  }

  /* ---------- Picture and sound ---------- */

  applyScenes(collection: SceneCollection, grants: Grants): void {
    this.stage.apply(collection, grants)
  }

  applyAudio(audio: AudioSettings, grants: Grants): void {
    this.sounds.apply(audio, grants)
  }

  /** After displays were connected, removed or woken up, their capture has to begin again. */
  refreshScreens(collection: SceneCollection, audio: AudioSettings, grants: Grants): void {
    this.stage.refreshDisplays(collection, grants)
    if (this.platform !== 'darwin') return
    // macOS records the sound of the computer and of programs through the main display.
    this.sounds.forget(audio, ({ type }) => type === MAC_SYSTEM_SOUND)
    this.applyAudio(audio, grants)
  }

  /** macOS records only what a program plays that ran when its capture began, so begin again after it was opened. */
  refreshAppSound(app: string, audio: AudioSettings, grants: Grants): void {
    this.sounds.forget(audio, ({ settings }) => settings['application'] === app)
    this.applyAudio(audio, grants)
  }

  /* ---------- Lists ---------- */

  captureOptions(grants: Grants): CaptureOptions {
    const { NodeObs } = this.osn
    const { displays, windows, audioApps } = grants.screen ? this.listScreens() : { displays: [], windows: [], audioApps: [] }
    return {
      displays,
      windows,
      cameras: this.list(() => parseCameras(NodeObs.OBS_settings_getVideoDevices(), this.platform)),
      microphones: this.list(() => parseDevices(NodeObs.OBS_settings_getInputAudioDevices())),
      audioOutputs: this.list(() => parseDevices(NodeObs.OBS_settings_getOutputAudioDevices())),
      audioApps,
      encoders: encoderOptions(this.osn.VideoEncoderFactory.types()),
      gameCapture: this.types.includes('game_capture'),
      systemAudio: this.types.includes(this.platform === 'darwin' ? MAC_SYSTEM_SOUND : 'wasapi_output_capture'),
    }
  }

  private listScreens(): { displays: DisplayOption[]; windows: CaptureOptions['windows']; audioApps: DeviceOption[] } {
    if (this.platform === 'darwin') {
      // A window capture without a window knows every display, window and program but captures nothing.
      const [displays, windows, apps] = this.probe(MAC_SCREEN, { type: 1, window: 0 }, ['display_uuid', 'window', 'application'])
      return {
        displays: parseDisplays(displays!), windows: parseWindows(windows!),
        audioApps: this.types.includes(MAC_SYSTEM_SOUND) ? parseAudioApps(apps!, this.platform) : [],
      }
    }
    const [windows] = this.probe('window_capture', { window: '' }, ['window'])
    return {
      displays: parseDisplays(this.probe('monitor_capture', { monitor_id: 'DUMMY' }, ['monitor_id'])[0]!),
      windows: parseWindows(windows!),
      audioApps: this.types.includes(WINDOWS_APP_SOUND) ? parseAudioApps(windows!, this.platform) : [],
    }
  }

  /** Reads the choices a source offers, using a short-lived one. */
  private probe(type: string, settings: object, names: string[]): OsnListItem[][] {
    if (!this.types.includes(type)) return names.map(() => [])
    const input = this.osn.InputFactory.create(type, `list ${++this.made}`, settings)
    try {
      const { properties } = input
      return names.map((name) => properties.get(name)?.details.items ?? [])
    } finally {
      input.release()
    }
  }

  private list<T>(read: () => T[]): T[] {
    try {
      return read()
    } catch (error) {
      this.log('A device list could not be read', error)
      return []
    }
  }

  /* ---------- Preview ---------- */

  /** Returns the shared surface to draw from on macOS when it is new, otherwise null. */
  showPreview({ window, area: { x, y, width, height } }: PreviewRequest): number | null {
    const { NodeObs } = this.osn
    this.stage.wake()
    if (!this.previewArea) {
      NodeObs.OBS_content_createDisplay(Buffer.from(window), PREVIEW, 0, false, this.video)
      NodeObs.OBS_content_setPaddingSize(PREVIEW, 0)
      NodeObs.OBS_content_setShouldDrawUI(PREVIEW, false)
      NodeObs.OBS_content_setDrawGuideLines(PREVIEW, false)
    }
    const size = `${width}x${height}`
    const resized = this.previewArea !== size
    this.previewArea = size
    // On Windows the size also makes the picture appear, so it has to be in its place by then.
    if (this.platform !== 'darwin') NodeObs.OBS_content_moveDisplay(PREVIEW, x, y)
    if (resized) NodeObs.OBS_content_resizeDisplay(PREVIEW, width, height)
    return resized && this.platform === 'darwin' ? NodeObs.OBS_content_createIOSurface(PREVIEW) : null
  }

  hidePreview(): void {
    if (!this.previewArea) return
    this.previewArea = null
    this.osn.NodeObs.OBS_content_destroyDisplay(PREVIEW)
    this.restSoon()
  }

  /* ---------- Ending ---------- */

  /** Any call answers this: it only fails to return when the engine no longer listens. */
  ping(): void {
    void this.osn.Global.multipleRendering
  }

  /** Finishes the files. Scenes and sources end with the engine itself. */
  async stop(): Promise<void> {
    this.stage.stop()
    await this.recorder.stop()
    this.hidePreview()
    clearTimeout(this.restTimer)
    this.osn.NodeObs.RemoveVolmeterCallback()
    this.osn.NodeObs.RemoveSourceCallback()
    this.recorder.destroy()
    this.osn.NodeObs.IPC.disconnect()
  }
}
