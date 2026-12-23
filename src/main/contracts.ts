// Interfaces between main-process modules. Each module implements its own and depends only on these,
// so modules can be built and tested separately. src/main/index.ts creates and connects them.
import type { BrowserWindow } from 'electron'
import type { Quality } from '@shared/bitrate'
import type {
  AudioLevels, AudioSettings, CaptureOptions, Clip, ClipKind, ClipQuery, ClipUpload, Collection, DiscordConnection, DiscordServer, Edit,
  EncoderEffort, EngineStats, EngineStatus, ExportOptions, Hotkeys, HotkeyCheck, JobProgress, PermissionKind, Permissions, QuickSource, Rect, SceneCollection, Settings,
  SettingsBackup, StorageInfo, Toast, UploadsState,
} from '@shared/types'
import type { SettingsPatch, UploadOptions } from '@shared/ipc'

export type Unsubscribe = () => void

/** Writes to the app's log file. Never pass tokens, authorization codes or names of people and servers. */
export type Log = (area: string, message: string, detail?: unknown) => void

/* ---------- Engine ---------- */

export interface EngineConfig {
  quality: Quality
  /** Null = recordings are written exactly like clips. Its picture may be larger than that of clips */
  recordingQuality: Quality | null
  recordingFormat: Settings['recordingFormat']
  /** 'auto' or an EncoderOption id. One that does not exist here or cannot write quality.codec counts as 'auto' */
  encoder: string
  effort: EncoderEffort
  showCursor: boolean
  transition: Settings['sceneTransition']
  clipLengthSec: number
  saveFolder: string
  scenes: SceneCollection
  audio: AudioSettings
}

/**
 * One capture engine. Implementations: src/main/engine/obs (real) and src/main/engine/fake (development and tests).
 * Adapters do not restart themselves; they report 'crashed' and the EngineService decides.
 */
export interface EngineAdapter {
  readonly isFake: boolean
  /** Are the files this engine needs present? */
  isInstalled(): boolean
  start(config: EngineConfig): Promise<{ encoder: string }>
  /** Safe to call in any state */
  stop(): Promise<void>
  /** Apply new quality, length or folder. Only called while neither clipping nor recording */
  configure(config: EngineConfig): Promise<{ encoder: string }>
  /** `encoder`: the one that is really used, which is another when the best one refused to work */
  startBuffer(): Promise<{ encoder: string }>
  stopBuffer(): Promise<void>
  /** Writes the buffer to disk and resolves with the finished file's path. The buffer keeps running */
  saveBuffer(): Promise<string>
  /** Writes what the active scene shows right now as a PNG in the save folder. Works whenever the engine runs */
  screenshot(): Promise<string>
  /** Null when the engine cannot say. The free disk space is added by the EngineService */
  stats(): Promise<Omit<EngineStats, 'diskFreeBytes'> | null>
  startRecording(): Promise<void>
  /** Resolves with the finished file's path */
  stopRecording(): Promise<string>
  captureOptions(): Promise<CaptureOptions>
  /** Bring the engine in line with this collection, touching only what changed */
  applyScenes(collection: SceneCollection): Promise<void>
  applyAudio(audio: AudioSettings): Promise<void>
  /** area is in CSS pixels relative to the window's content */
  showPreview(window: BrowserWindow, area: Rect): Promise<void>
  hidePreview(): Promise<void>
  onLevels(listener: (levels: AudioLevels) => void): Unsubscribe
  /** The engine process died or stopped answering */
  onCrash(listener: (reason: string) => void): Unsubscribe
}

export interface FinishedRecording {
  path: string
  /** ms from the start */
  markers: number[]
}

/** Wraps an adapter: serialises calls, tracks status, restarts after crashes and restores clipping. */
export interface EngineService {
  status(): EngineStatus
  onStatus(listener: (status: EngineStatus) => void): Unsubscribe
  onLevels(listener: (levels: AudioLevels) => void): Unsubscribe
  /** Every two seconds while someone listens and the engine runs */
  onStats(listener: (stats: EngineStats) => void): Unsubscribe
  /** The recording ended although nobody asked for it, but its file is fine, e.g. because the disk was nearly full */
  onRecordingEnded(listener: (recording: FinishedRecording, reason: string) => void): Unsubscribe
  start(): Promise<EngineStatus>
  restart(): Promise<EngineStatus>
  /** `forGood`: the app is quitting, so nothing may start the engine again */
  shutdown(options?: { forGood?: boolean }): Promise<void>
  setClipping(on: boolean): Promise<EngineStatus>
  /** Path of the saved file. Throws AppError('clipping_off') when clipping is off. `startFresh` then empties what was kept */
  saveClip(options?: { startFresh?: boolean }): Promise<string>
  /** Null when turning on */
  setRecording(on: boolean): Promise<FinishedRecording | null>
  /** Returns how many moments are marked now. Throws AppError('not_recording') */
  addMarker(): number
  /** Path of the picture */
  screenshot(): Promise<string>
  captureOptions(): Promise<CaptureOptions>
  /** Re-reads config. If clipping is on the buffer restarts; if recording, waits until it ends */
  reconfigure(): Promise<void>
  applyScenes(collection: SceneCollection): Promise<void>
  applyAudio(audio: AudioSettings): Promise<void>
  showPreview(window: BrowserWindow, area: Rect): Promise<void>
  hidePreview(): Promise<void>
}

/** Persists scenes and audio settings; creates the ready-made scene on first run. */
export interface SceneStore {
  get(): SceneCollection
  /** Validates (at least one scene, active scene exists, unique ids) and saves */
  save(collection: SceneCollection): SceneCollection
  activate(sceneId: string): SceneCollection
  /** One screen or window instead of a scene, until a scene is made active */
  showSource(source: QuickSource): SceneCollection
  getAudio(): AudioSettings
  setAudio(audio: AudioSettings): AudioSettings
  /** Replaces everything, for restoring a copy. Throws AppError when it cannot be used, and then changes nothing */
  replace(saved: unknown): void
}

/* ---------- Library ---------- */

export interface MediaInfo {
  durationMs: number
  width: number
  height: number
  fps: number
  /** ffmpeg's name for it: "h264", "hevc", "av1", ... */
  codec: string
  audioTracks: number
}

/** Everything that runs ffmpeg. */
export interface MediaTools {
  probe(file: string): Promise<MediaInfo>
  /** Writes a JPEG about 640px wide. `black`: nothing but black was found around that moment */
  thumbnail(file: string, output: string, atMs: number): Promise<{ black: boolean }>
  /** Lossless cut. The start may move back to the nearest keyframe (up to about 1 s) */
  trim(file: string, output: string, startMs: number, endMs: number): Promise<void>
}

/** Everything that changes pictures or sound. Every job reports to onProgress and can be cancelled: then it throws AppError('cancelled') */
export interface Editor {
  /** Writes `output` in the asked format. Uses a lossless cut when the edit allows it */
  export(jobId: string, clip: Clip, edit: Edit, options: Omit<ExportOptions, 'to'>, output: string): Promise<void>
  /** Joins clips of any size into one MP4 as large as the largest of them */
  combine(jobId: string, clips: Clip[], output: string): Promise<void>
  /** The best MP4 under this size. Throws AppError('too_long') when it could not look acceptable */
  shrink(jobId: string, clip: Clip, maxBytes: number, output: string): Promise<void>
  /** One picture as PNG or JPEG, depending on the name of `output` */
  frame(clip: Clip, atMs: number, output: string): Promise<void>
  cancel(jobId: string): void
  onProgress(listener: (progress: JobProgress) => void): Unsubscribe
  /** Ends all jobs and removes unfinished files */
  dispose(): void
}

export interface Library {
  /**
   * Gives the file its name and place from the settings, then probes it, makes a thumbnail and stores it. Emits 'upserted'.
   * `lastSec` first cuts away everything before the last seconds
   */
  add(filePath: string, kind: ClipKind, extra?: { title?: string; sourceClipId?: string; app?: string | null; markers?: number[]; lastSec?: number }): Promise<Clip>
  /** Picks a free name next to `source`, lets `make` write that file, and adds it. `label` ends up in the title and the name */
  create(source: Clip, how: { kind: ClipKind; label: string; extension: string }, make: (output: string) => Promise<void>): Promise<Clip>
  get(id: string): Clip | null
  list(query: ClipQuery): Clip[]
  rename(id: string, title: string): Clip
  setFavourite(id: string, favourite: boolean): Clip
  setMarkers(id: string, markers: number[]): Clip
  setUpload(id: string, patch: Partial<ClipUpload>): Clip
  /** Removes clips from the library at once, and their files after UNDO_MS (or when closing, or at the next start). Returns an id for undoTrash */
  trash(ids: string[]): Promise<string>
  undoTrash(undoId: string): Promise<void>
  collections(): Collection[]
  createCollection(name: string): Collection
  renameCollection(id: string, name: string): Collection
  removeCollection(id: string): void
  putInCollection(id: string, clipIds: string[], included: boolean): void
  onCollections(listener: (collections: Collection[]) => void): Unsubscribe
  storage(): Promise<StorageInfo>
  /** Applies `storageLimitGb` and `deleteAfterDays`. Returns how many clips were deleted. Never touches protected clips */
  cleanUp(): Promise<number>
  import(paths: string[]): Promise<Clip[]>
  rescan(): Promise<number>
  relocate(id: string, filePath: string): Promise<Clip>
  trim(id: string, startMs: number, endMs: number): Promise<Clip>
  thumbnailPath(id: string): string | null
  onUpserted(listener: (clip: Clip) => void): Unsubscribe
  onRemoved(listener: (id: string) => void): Unsubscribe
  /** Finishes deleting, so wait for it before the app ends */
  close(): Promise<void>
}

/* ---------- Discord ---------- */

export type SendResult =
  /** messageId is null when the clip was posted but the answer could not be read */
  | { ok: true; messageId: string | null; channelId: string | null }
  | { ok: false; reason: 'too_big' | 'revoked' | 'no_channel' | 'not_allowed' | 'offline' | 'rejected'; detail: string }
  /** Applies to this server only */
  | { ok: false; reason: 'rate_limited'; retryAfterMs: number; detail: string }

export type ServersResult =
  | { ok: true; personId: string; name: string; servers: DiscordServer[] }
  | { ok: false; reason: 'revoked' | 'offline' | 'rate_limited' | 'rejected'; detail: string }

/** Talks to Clipline's bot service (bot/), which posts as the bot. `token` is the person's Discord sign-in: never logged */
export interface BotClient {
  servers(token: string): Promise<ServersResult>
  /** Streams the file from disk. Rejects with an AbortError if the signal fires */
  sendClip(
    token: string,
    serverId: string,
    file: { path: string; name: string; message: string },
    options: { signal: AbortSignal; onProgress: (fraction: number) => void },
  ): Promise<SendResult>
}

export interface DiscordService {
  connection(): DiscordConnection | null
  /**
   * The sign-in for one upload, renewed when it is about to run out, or when it is the one that was just `refused`.
   * Never sent to the interface, never logged
   */
  access(refused?: string): Promise<{ ok: true; token: string } | { ok: false; reason: 'revoked' | 'offline' }>
  /** Runs the browser sign-in. Throws AppError: 'cancelled' | 'denied' | 'timeout' | 'offline' | 'not_configured' | 'failed' */
  connect(): Promise<DiscordConnection>
  cancelConnect(): void
  /** Signs out, here and at Discord */
  disconnect(): Promise<void>
  /** Asks which servers have the bot. Throws AppError: 'offline' | 'rate_limited' | 'failed'; the connection stays as it was */
  refresh(): Promise<DiscordConnection | null>
  setMain(serverId: string): DiscordConnection
  /** The upload queue found out that the sign-in no longer works */
  markRevoked(): void
  /** The upload queue found out that a server does not take clips. Cleared by the next refresh that says otherwise */
  markServer(serverId: string, problem: NonNullable<DiscordServer['problem']>): void
  onChange(listener: (connection: DiscordConnection | null) => void): Unsubscribe
}

export interface UploadQueue {
  /** Called for every newly saved clip. Queues it for the main server only when auto-upload is on, that server works and kind is 'clip' */
  offer(clip: Clip): Clip
  /** Upload by hand, whatever the auto-upload switch says */
  enqueue(clipId: string, options?: UploadOptions): Clip
  state(): UploadsState
  /** For this session only: clips saved while paused are never posted by themselves, not even later */
  pause(paused: boolean): UploadsState
  onState(listener: (state: UploadsState) => void): Unsubscribe
  cancel(clipId: string): Clip
  /** Reload queued clips after a restart, then begin working */
  start(): void
  /** Aborts the current upload; it stays queued for next time */
  stop(): Promise<void>
  onTooBig(listener: (clip: Clip, limitBytes: number) => void): Unsubscribe
  onUploaded(listener: (clip: Clip) => void): Unsubscribe
  onFailed(listener: (clip: Clip) => void): Unsubscribe
}

/* ---------- System ---------- */

export interface SettingsStore {
  get(): Settings
  defaults(): Settings
  /** Replaces everything, for restoring a copy. Unusable values keep their default */
  replace(settings: unknown): Settings
  update(patch: SettingsPatch): Settings
  onChange(listener: (next: Settings, previous: Settings) => void): Unsubscribe
}

/** Small encrypted values, kept with Electron safeStorage. */
export interface SecretStore {
  get(key: string): string | null
  set(key: string, value: string): void
  delete(key: string): void
}

export type HotkeyAction = keyof Hotkeys | { scene: string }

export interface HotkeyService {
  /** Registers exactly these; returns the ones the system refused */
  apply(bindings: { accelerator: string; action: HotkeyAction }[]): { accelerator: string; action: HotkeyAction }[]
  check(accelerator: string): HotkeyCheck
  onPressed(listener: (action: HotkeyAction) => void): Unsubscribe
  dispose(): void
}

export interface PermissionService {
  get(): Permissions
  request(kind: PermissionKind): Promise<Permissions>
  openSystemSettings(kind: PermissionKind): void
}

/** Keeps dated copies of the app's own small files: at most one an hour while things change, and one before every risky step. */
export interface Backups {
  list(): SettingsBackup[]
  /** Copies now. Called before restoring, importing and resetting */
  make(): void
  /** The contents of the copied files, by file name */
  read(id: string): Record<string, unknown>
  /** Call whenever something changed */
  touched(): void
}

/** The name people know the program in front by ("Hades"), without its window title; null when unknown or when it is this app. Never throws */
export type FrontApp = () => Promise<string | null>

/** Puts files on the clipboard the way Finder and Explorer do, so they can be pasted into Discord or a folder. */
export type CopyFiles = (paths: string[]) => Promise<void>

/** The small message over the game. */
export interface Overlay {
  show(message: { title: string; detail?: string; tone: 'good' | 'bad' | 'info' }): void
  dispose(): void
}

export interface Notifier {
  clipSaved(clip: Clip, willUpload: boolean): void
  screenshotSaved(clip: Clip): void
  /** Clipping was switched by a shortcut or from the tray */
  clipping(on: boolean): void
  recording(on: boolean): void
  marked(count: number): void
  micMuted(muted: boolean): void
  /** Uploads were turned on, off or paused by a shortcut or from the tray */
  uploading(on: boolean): void
  /** Always shown, even when other notifications are off: the user asked to be told. `shrinking`: a smaller copy is posted instead */
  tooBig(clip: Clip, limitBytes: number, shrinking: boolean): void
  uploaded(clip: Clip): void
  uploadFailed(clip: Clip): void
  problem(message: string): void
  onClick(listener: (clipId: string | null) => void): Unsubscribe
  onToast(listener: (toast: Toast) => void): Unsubscribe
}

export interface TrayState {
  clipping: boolean
  recording: boolean
  autoUpload: boolean
  uploadsPaused: boolean
  discordConnected: boolean
}
export interface TrayActions {
  open(): void
  setClipping(on: boolean): void
  saveClip(): void
  setRecording(on: boolean): void
  setAutoUpload(on: boolean): void
  pauseUploads(paused: boolean): void
  screenshot(): void
  openFolder(): void
  quit(): void
}
export interface TrayService {
  update(state: TrayState): void
  dispose(): void
}
