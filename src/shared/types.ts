// Data shapes shared by the main process and the interface. Times are ms since epoch
// unless the name ends in Ms/Sec for a duration.

export type Platform = 'darwin' | 'win32' | 'linux'

/* ---------- Clips ---------- */

/**
 * clip = saved by shortcut; recording = manual start/stop; trim = anything made in the editor; import = added from
 * elsewhere; screenshot = a still picture. Only clips are ever uploaded automatically.
 */
export type ClipKind = 'clip' | 'recording' | 'trim' | 'import' | 'screenshot'

export type UploadState = 'none' | 'queued' | 'uploading' | 'uploaded' | 'too_big' | 'failed'

export type UploadErrorCode =
  | 'not_connected' // nobody is signed in to Discord
  | 'revoked' // the Discord sign-in no longer works; signing in again helps
  | 'no_channel' // that server has no working clips channel, so an admin there has to choose one
  | 'not_allowed' // that server does not let this person post: they left, or are blocked or timed out
  | 'offline' // no internet; retries by itself
  | 'rate_limited' // Discord asked us to wait; retries by itself
  | 'file_missing' // the clip file is gone from disk
  | 'rejected' // Discord refused for another reason

export interface ClipUpload {
  state: UploadState
  /** 0..1, only meaningful while uploading */
  progress: number
  error: UploadErrorCode | null
  /** Link to the Discord message, once uploaded */
  messageUrl: string | null
  uploadedAt: number | null
  /** The server it is going to or was posted in last. Null before that, and for clips posted by versions before 0.4.0 */
  server: { id: string; name: string } | null
}

export interface Clip {
  id: string
  kind: ClipKind
  title: string
  filePath: string
  hasThumbnail: boolean
  createdAt: number
  durationMs: number
  sizeBytes: number
  width: number
  height: number
  /** Pictures per second; 0 when unknown and for screenshots */
  fps: number
  /** "h264", "hevc", "av1", ...; empty when unknown and for screenshots */
  codec: string
  /** Sound tracks in the file. With several, the first holds everything mixed; see `trackNames` in shared/clips.ts */
  audioTracks: number
  /** The program that was in front, for example "Hades"; null when unknown */
  app: string | null
  /** Moments marked during a recording, in ms from its start, ascending */
  markers: number[]
  collectionIds: string[]
  favourite: boolean
  /** Set on trims */
  sourceClipId: string | null
  upload: ClipUpload
  /** True when the file was deleted or moved outside the app */
  fileMissing: boolean
  /** Nothing but black was found in it, so something went wrong while capturing */
  black: boolean
}

/** A named group of clips. A clip can be in several, and deleting a collection never deletes clips. */
export interface Collection {
  id: string
  name: string
  createdAt: number
}

export interface StorageInfo {
  folder: string
  /** Everything in the library that is still on this computer */
  clipBytes: number
  clipCount: number
  /** What clean-up may never touch: favourites and clips in a collection */
  protectedBytes: number
  /** Null when the drive cannot be read, for example because it is unplugged */
  diskFreeBytes: number | null
  diskTotalBytes: number | null
}

/* ---------- Editing ---------- */

export type Aspect = '16:9' | '9:16' | '1:1' | '4:5'

/** What the editor does to a clip. The original file is never changed. */
export interface Edit {
  /** What to keep, in playing order, at least one part */
  parts: { startMs: number; endMs: number }[]
  /** 0.25..4; the sound keeps its pitch */
  speed: number
  /** One value per sound track, 0..2. With several tracks, the first (everything mixed) is ignored when any other one differs from 1 */
  volumes: number[]
  /** Cuts to another shape. `x` and `y` are where the middle of the cut lies, 0..1 */
  crop: { aspect: Aspect; x: number; y: number } | null
  /** A transparent PNG as a data URL, laid over the whole finished picture; how the interface adds text */
  overlay: string | null
}

export type ExportFormat = 'mp4' | 'gif' | 'mp3'
export interface ExportOptions {
  format: ExportFormat
  /** Largest file size; null = keep the quality of the original */
  maxBytes: number | null
  /** Largest height; null = keep */
  maxHeight: number | null
  fps: 15 | 30 | 60 | null
  /** library = a new clip next to the original; file = ask where to save it */
  to: 'library' | 'file'
}

export interface JobProgress {
  jobId: string
  /** 0..1 */
  progress: number
}

export interface ClipQuery {
  search?: string
  filter?: 'all' | 'favourites' | 'not_uploaded' | 'too_big' | 'recordings'
}

/* ---------- Settings ---------- */

/** fit = quality chosen so clips fit Discord's limit; high = best picture, many clips will not fit; custom = `video` decides */
export type QualityMode = 'fit' | 'high' | 'custom'
export type VideoHeight = 720 | 1080 | 1440 | 2160
export type VideoCodec = 'h264' | 'hevc' | 'av1'
/** quality = the same look throughout, size varies; vbr = about this many Mbps; cbr = exactly this many */
export type RateControl = 'quality' | 'vbr' | 'cbr'
export type EncoderEffort = 'speed' | 'balanced' | 'quality'

/** Used in 'custom' mode; `encoder` and `effort` count in every mode. */
export interface VideoSettings {
  height: VideoHeight
  codec: VideoCodec
  rateControl: RateControl
  /** For vbr and cbr */
  kbps: number
  /** For quality: 1 (smallest) .. 100 (best) */
  quality: number
  /** 'auto' or the id of an EncoderOption */
  encoder: string
  effort: EncoderEffort
}
export type DiscordLimit = 'standard' | 'level2' | 'level3'

/** Electron accelerator strings, for example "Alt+F10" or "CommandOrControl+Shift+S" */
export interface Hotkeys {
  saveClip: string | null
  /** Saves only the last `shortClipSec` */
  saveShortClip: string | null
  toggleRecording: string | null
  addMarker: string | null
  screenshot: string | null
  toggleClipping: string | null
  toggleMic: string | null
  toggleAutoUpload: string | null
}

export type Theme = 'dark' | 'black' | 'light' | 'system'
export type Accent = 'glacier' | 'afterglow' | 'apex' | 'velvet' | 'blue' | 'violet' | 'green' | 'orange' | 'pink' | 'grey'
export type Corner = 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right'
/** none = everything in one folder; month = "2026-12"; app = one folder per game or app */
export type Organise = 'none' | 'month' | 'app'

export interface Settings {
  setupComplete: boolean
  /** Shows the settings most people never need */
  advanced: boolean

  /* Capturing */
  clipLengthSec: number
  shortClipSec: number
  /** Empties what was kept after every saved clip, so two clips never overlap */
  freshAfterClip: boolean
  /** Turn clipping on whenever the app opens */
  clippingOnLaunch: boolean
  showCursor: boolean
  sceneTransition: 'cut' | 'fade'

  /* Picture and sound */
  qualityMode: QualityMode
  fps: 30 | 60 | 120
  video: VideoSettings
  /** same = like clips; high = its own, better picture, because recordings do not have to fit anywhere */
  recordingQuality: 'same' | 'high'
  recordingFormat: 'mp4' | 'mkv'
  audioKbps: 96 | 128 | 160 | 192 | 256 | 320
  /** Also keeps computer sound and microphone apart, so the editor can change them later */
  separateTracks: boolean

  /* Files */
  saveFolder: string
  organise: Organise
  /** Tokens: {type} {date} {time} {app} */
  fileName: string
  /** Oldest clips go first once the library is larger than this; null = no limit. Never favourites or collections */
  storageLimitGb: number | null
  /** Clips older than this are deleted; null = kept. Never favourites or collections */
  deleteAfterDays: number | null
  /** Skips the Trash / Recycle Bin */
  deleteForGood: boolean
  confirmDelete: boolean
  /** "Don't ask for 24 hours": no question before this moment */
  confirmDeleteAfter: number | null

  /* Discord */
  /** The start/stop auto-upload switch. A pause for this session is separate: see UploadsState */
  autoUpload: boolean
  discordLimit: DiscordLimit
  /** What is posted with a clip. Tokens: {title} {app} {date} {length} */
  uploadMessage: string
  /** When a clip is too big, post a smaller copy instead of only saying so */
  shrinkToFit: boolean

  /* Telling the person */
  playSound: boolean
  /** 0..1 */
  soundVolume: number
  showNotifications: boolean
  /** A small message over the game. Windows leaves it out of clips; newer versions of macOS do not */
  overlay: boolean
  overlayCorner: Corner

  /* App */
  hotkeys: Hotkeys
  theme: Theme
  accent: Accent
  previewOnHover: boolean
  /** The live picture stops while another app is in front. Clips are not affected */
  pausePreview: boolean
  launchAtLogin: boolean
  /** Closing the window keeps the app running in the tray or menu bar */
  closeToTray: boolean
}

export interface SettingsBackup {
  id: string
  createdAt: number
}

/* ---------- Discord ---------- */

/** Somebody signed in with Discord, and the servers where they can post through Clipline's bot. See shared/discord.ts */
export interface DiscordConnection {
  /** Their name on Discord */
  name: string
  /** revoked = the sign-in no longer works; moved = connected to a single channel by a version before 0.4.0, which had no bot */
  status: 'ok' | 'revoked' | 'moved'
  /** Stays the same when the same person signs in again, so a different time means somebody else */
  connectedAt: number
  /** The servers they are in that have a clips channel, by name. The main one stays in the list when it stops working */
  servers: DiscordServer[]
  /** Automatic uploads go to this server. Null until one is chosen; the only one is chosen by itself */
  mainId: string | null
}

export interface DiscordServer {
  id: string
  name: string
  /** Name of the clips channel, without #. Null when unknown */
  channel: string | null
  /** https://discord.com/channels/<server>/<channel> */
  channelUrl: string | null
  /** Why clips cannot be posted there right now. The words mean the same as in UploadErrorCode */
  problem: 'no_channel' | 'not_allowed' | null
}

export interface UploadsState {
  /** No new clips are posted until the app is closed or this is turned off again. Clips saved meanwhile are never posted by themselves */
  paused: boolean
}

/* ---------- Engine ---------- */

export type EngineState =
  | 'missing' // engine files are not installed
  | 'stopped'
  | 'starting'
  | 'ready'
  | 'crashed' // gave up after repeated restarts

/** Things the person should know about while capturing goes on. */
export type CaptureWarning =
  | 'disk_low' // under 5 GB free where clips are saved; recording stops by itself under 1 GB
  | 'struggling' // too many pictures lost lately
  | 'mic_silent' // the microphone is on but has given no sound at all since it was chosen or switched on

export interface EngineStatus {
  state: EngineState
  /** Plain-language problem, or null */
  error: string | null
  clipping: boolean
  /** When the current rolling buffer began filling; null when clipping is off */
  bufferStartedAt: number | null
  recording: boolean
  recordingStartedAt: number | null
  /** e.g. "Apple hardware (H.264)"; null until known */
  encoder: string | null
  /** What is being written right now; null until the engine has started */
  output: { width: number; height: number; fps: number; codec: VideoCodec; videoKbps: number | null } | null
  warnings: CaptureWarning[]
  /** Moments marked in the recording that is running */
  markers: number
  /** True for the development stand-in that saves test videos instead of the screen */
  isFake: boolean
}

/** Sent every two seconds while the window is visible and the engine runs. */
export interface EngineStats {
  fps: number
  /** Of the whole computer's processor, 0..100 */
  cpuPercent: number
  memoryMb: number
  /** Pictures lost since clipping or recording began, 0..100: drawing them took too long / compressing them did */
  renderLostPercent: number
  encodeLostPercent: number
  diskFreeBytes: number | null
}

export interface EncoderOption {
  id: string
  /** "NVIDIA graphics card", "Processor" */
  name: string
  codec: VideoCodec
  hardware: boolean
}

export interface DisplayOption {
  id: string
  name: string
  width: number
  height: number
  primary: boolean
}
export interface WindowOption {
  id: string
  title: string
  app: string
}
export interface DeviceOption {
  id: string
  name: string
}

export interface CaptureOptions {
  displays: DisplayOption[]
  windows: WindowOption[]
  cameras: DeviceOption[]
  microphones: DeviceOption[]
  audioOutputs: DeviceOption[]
  /** Programs whose sound can be recorded on its own; empty when this system cannot do that */
  audioApps: DeviceOption[]
  encoders: EncoderOption[]
  /** Windows only */
  gameCapture: boolean
  /** False on macOS versions that cannot capture system sound */
  systemAudio: boolean
}

/* ---------- Scenes ---------- */

export type LayerSource =
  | { kind: 'display'; displayId: string }
  | { kind: 'window'; windowId: string }
  | { kind: 'game'; windowId: string | null } // null = whichever game is full screen
  | { kind: 'webcam'; deviceId: string }
  | { kind: 'image'; path: string }
  | { kind: 'text'; text: string; color: string; fontSize: number }
  | { kind: 'color'; color: string }
export type LayerKind = LayerSource['kind']

/** Position and size on the 1920x1080 canvas, in canvas pixels */
export interface Rect {
  x: number
  y: number
  width: number
  height: number
}

/** Everything is optional: a missing value means "unchanged". */
export interface LayerEffects {
  /** Cut away from each side, as a share of the source, 0..0.9 */
  crop?: { left: number; top: number; right: number; bottom: number }
  mirror?: boolean
  /** 0..1 */
  opacity?: number
  shape?: 'rounded' | 'circle'
  /** Makes one colour see-through. strength 0..1 */
  removeColor?: { color: string; strength: number }
  /** Each -1..1 */
  brightness?: number
  contrast?: number
  saturation?: number
}

export interface Layer {
  id: string
  name: string
  source: LayerSource
  rect: Rect
  effects?: LayerEffects
  visible: boolean
  locked: boolean
}

export interface Scene {
  id: string
  name: string
  hotkey: string | null
  /** First entry is the topmost layer, as shown in the layer list */
  layers: Layer[]
}

/** One screen or window that clips show instead of a scene */
export interface QuickSource {
  name: string
  source: Extract<LayerSource, { kind: 'display' | 'window' }>
}

export interface SceneCollection {
  scenes: Scene[]
  activeSceneId: string
  /** While there is one, no scene is in clips. Making a scene active takes it away (see src/shared/scenes.ts) */
  quick?: QuickSource | null
}

export interface AudioChannel {
  /** null = the system default device */
  deviceId: string | null
  /** 0..1 */
  volume: number
  muted: boolean
}
export interface SystemAudio extends AudioChannel {
  /** Null = everything the computer plays; otherwise only these programs (ids from CaptureOptions.audioApps) */
  apps: string[] | null
}
export interface MicAudio extends AudioChannel {
  /** Removes fans, keyboards and hiss */
  noiseSuppression: boolean
  /** Makes quiet speech louder and stops loud speech from distorting */
  leveling: boolean
  /** Added before everything else, -20..30 dB */
  gainDb: number
  /** Silence below this level, -70..-20 dB; null = always open */
  gateDb: number | null
  /** Moves the voice later to match the picture, 0..1000 ms */
  delayMs: number
}
export interface AudioSettings {
  system: SystemAudio
  mic: MicAudio
}
/** The loudest moment per channel since the last news, as a place on a meter: 0 is −60 dB or less, 1 is 0 dB */
export interface AudioLevels {
  system: number
  mic: number
}

/* ---------- System ---------- */

export type PermissionKind = 'screen' | 'microphone' | 'camera'
export type PermissionState = 'granted' | 'denied' | 'not_asked' | 'not_needed'
export type Permissions = Record<PermissionKind, PermissionState>

export interface AppInfo {
  name: string
  version: string
  platform: Platform
  /** False when DISCORD_CLIENT_ID has not been filled in yet */
  discordConfigured: boolean
  /** All the memory of this computer, which limits how much can be kept ready for clips */
  memoryBytes: number
}

export interface HotkeyCheck {
  ok: boolean
  /** Plain-language reason when not ok */
  reason: string | null
}

export interface Toast {
  tone: 'info' | 'success' | 'warning' | 'error'
  message: string
  /** Opens this clip in the library when clicked */
  clipId?: string
  /** One button. Handled in src/renderer/src/lib/store.tsx */
  action?: { label: string; do: ToastAction }
}
export type ToastAction = { undoDelete: string } | { upload: string } | { shrinkUpload: string } | { openSettings: string }

export type PageId = 'home' | 'library' | 'scenes' | 'settings'
