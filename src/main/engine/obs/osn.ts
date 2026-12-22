// The parts of Streamlabs' obs-studio-node ("osn") 0.27.41 that this app uses.
// osn's enums exist only as types, so the numbers behind them are repeated here.

export const BOUNDS_STRETCH = 1
export const BOUNDS_FIT_INSIDE = 2
export const ALIGN_TOP_LEFT = 5
export const ALIGN_CENTRE = 0
export const FADER_LOG = 2
export const STEREO = 2

export interface OsnSignal {
  type: string
  signal: string
  code: number
  error: string
}

export interface OsnListItem {
  name: string
  value: string | number
}

export interface OsnInput {
  muted: boolean
  /** Read only: osn 0.27.41 turns every value set here into 0. Use a fader. */
  readonly volume: number
  /** Is it visible in the scene that is live? */
  readonly showing: boolean
  /** 0 while there is no picture */
  readonly width: number
  readonly height: number
  /** Bit mask of the sound tracks it is heard on */
  audioMixers: number
  /** Moves the sound later */
  syncOffset: { sec: number; nsec: number }
  readonly properties: { get(name: string): { details: { items?: OsnListItem[] } } | undefined }
  /** Changes only the settings named here */
  update(settings: object): void
  /** The first one added is the first to work */
  addFilter(filter: OsnFilter): void
  removeFilter(filter: OsnFilter): void
  release(): void
}

export interface OsnFilter {
  enabled: boolean
  update(settings: object): void
  release(): void
}

/** Shows another source; it is as large as that one. */
export interface OsnTransition {
  set(source: OsnInput): void
  /** Changes over to this source within so many milliseconds */
  start(ms: number, source: OsnInput): void
  clear(): void
  release(): void
}

/** In pixels of the source */
export interface OsnCrop {
  left: number
  top: number
  right: number
  bottom: number
}

export interface OsnTransform {
  pos: { x: number; y: number }
  rot: number
  scale: { x: number; y: number }
  alignment: number
  boundsType: number
  boundsAlignment: number
  bounds: { x: number; y: number }
  cropToBounds: boolean
}

export interface OsnItem {
  readonly id: number
  visible: boolean
  crop: OsnCrop
  transformInfo: OsnTransform
  remove(): void
}

export interface OsnScene {
  readonly source: OsnInput
  add(input: OsnInput, transform: object, video: OsnVideo): OsnItem
  /** Topmost first */
  orderItems(ids: number[]): void
  release(): void
}

export interface OsnVideo {
  video: object
  /** Pictures the encoders were too slow for, and all that were meant for them */
  readonly skippedFrames: number
  readonly encodedFrames: number
}

export interface OsnOutput {
  path: string
  format: string
  fileFormat: string
  overwrite: boolean
  noSpace: boolean
  muxerSettings: string
  prefix: string
  suffix: string
  mixer: number
  video: OsnVideo
  signalHandler: (signal: OsnSignal) => void
  start(): void
  stop(): void
  lastFile(): string
}
export interface OsnRecording extends OsnOutput {
  useStreamEncoders: boolean
  videoEncoder: OsnEncoder
  /** Writes a picture of another size than the canvas gives */
  rescaling: boolean
  outputWidth?: number
  outputHeight?: number
}
export interface OsnReplay extends OsnOutput {
  duration: number
  usesStream: boolean
  recording: OsnRecording
  save(): void
}
export interface OsnEncoder {
  release(): void
}
export interface OsnFader {
  /** How much the sound is multiplied by: 0 is silent, 1 is unchanged */
  mul: number
  attach(input: OsnInput): void
  detach(): void
  destroy(): void
}
export interface OsnMeter {
  attach(input: OsnInput): void
  detach(): void
  destroy(): void
}
export interface OsnLevel {
  sourceName: string
  peak: number[]
}
interface OsnDevice {
  id: string
  description: string
}

export interface Osn {
  NodeObs: {
    IPC: { connect(pipe: string): void; disconnect(): void }
    SetWorkingDirectory(folder: string): void
    OBS_API_initAPI(options: { language: string; appDataPath: string; version: string; crashServerUrl: string }): number
    OBS_settings_getInputAudioDevices(): OsnDevice[]
    OBS_settings_getOutputAudioDevices(): OsnDevice[]
    OBS_settings_getVideoDevices(): OsnDevice[]
    RegisterSourceCallback(listener: (sources: unknown[]) => void): void
    RemoveSourceCallback(): void
    RegisterVolmeterCallback(listener: (levels: OsnLevel[]) => void): void
    RemoveVolmeterCallback(): void
    OBS_content_createDisplay(window: Buffer, key: string, mode: number, renderAtBottom: boolean, video: OsnVideo): void
    OBS_content_setPaddingSize(key: string, size: number): void
    OBS_content_setShouldDrawUI(key: string, draw: boolean): void
    OBS_content_setDrawGuideLines(key: string, draw: boolean): void
    OBS_content_resizeDisplay(key: string, width: number, height: number): void
    OBS_content_moveDisplay(key: string, x: number, y: number): void
    OBS_content_createIOSurface(key: string): number
    OBS_content_destroyDisplay(key: string): void
    /** Puts "Screenshot " in front of the name and never replaces a file */
    OBS_content_takeScreenshot(video: OsnVideo, folder: string, fileFormat: string, noSpace: boolean): Promise<{ path: string }>
    OBS_API_getPerformanceStatistics(): { CPU: number; frameRate: number; memoryUsage: number }
  }
  Global: {
    multipleRendering: boolean
    /** Pictures drawn since the engine began, and those among them that took too long */
    readonly totalFrames: number
    readonly laggedFrames: number
    setOutputSource(channel: number, source: OsnInput | OsnTransition | null): void
  }
  AudioFactory: { audioContext: { sampleRate: number; speakers: number } }
  VideoFactory: { create(): OsnVideo }
  SceneFactory: { create(name: string): OsnScene }
  InputFactory: { types(): string[]; create(type: string, name: string, settings: object): OsnInput; fromName(name: string): OsnInput }
  FilterFactory: { create(type: string, name: string, settings: object): OsnFilter }
  TransitionFactory: { create(type: string, name: string): OsnTransition }
  VideoEncoderFactory: { types(): string[]; create(type: string, name: string, settings: object): OsnEncoder }
  AudioTrackFactory: {
    /** The only rates that work: with any other one the track is missing from the file */
    readonly audioBitrates: number[]
    create(kbps: number, name: string): object
    setAtIndex(track: object, index: number): void
  }
  FaderFactory: { create(kind: number): OsnFader }
  VolmeterFactory: { create(kind: number): OsnMeter }
  AdvancedRecordingFactory: { create(): OsnRecording; destroy(output: OsnRecording): void }
  AdvancedReplayBufferFactory: { create(): OsnReplay; destroy(output: OsnReplay): void }
}
