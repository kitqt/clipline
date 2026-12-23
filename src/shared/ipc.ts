// The complete list of calls between the interface and the main process.
// Main handles every InvokeMap channel in src/main/ipc.ts; the interface calls them through src/renderer/src/lib/api.ts.
import type {
  AppInfo, AudioLevels, AudioSettings, CaptureOptions, Clip, ClipQuery, Collection, DiscordConnection, Edit, EngineStats, EngineStatus,
  ExportOptions, HotkeyCheck, JobProgress, PageId, PermissionKind, Permissions, QuickSource, Rect, SceneCollection, Settings, SettingsBackup,
  StorageInfo, Toast, UploadsState,
} from './types'

export interface InvokeMap {
  'app:info': () => AppInfo
  /** Where the window should begin when it was opened for something, such as a clip. Asked once the page listens to 'navigate' */
  'app:firstPlace': () => EventMap['navigate'] | null
  /** Opens the folder with the log files */
  'app:openLogs': () => void
  /** Asks where to save one text file that helps to find a problem. Null when cancelled. It never contains anything secret */
  'app:saveReport': () => string | null

  'settings:get': () => Settings
  /** What a new installation starts with, for "reset" and to mark what was changed */
  'settings:defaults': () => Settings
  /** Merges the patch (hotkeys and video are merged one level deep) and returns the result */
  'settings:update': (patch: SettingsPatch) => Settings
  /** Keeps a copy now, before something large changes */
  'settings:backUp': () => void
  /** Opens the folder picker; null when cancelled. Does not change settings by itself */
  'settings:chooseFolder': () => string | null
  /** Copies of settings, scenes and sound that the app keeps by itself, newest first */
  'settings:backups': () => SettingsBackup[]
  /** Goes back to a copy. What is there now is kept as a new copy first */
  'settings:restore': (id: string) => Settings
  /** One file with settings, scenes and sound, to move them to another computer. Null when cancelled */
  'settings:exportFile': () => string | null
  'settings:importFile': () => Settings | null
  /** Can this key combination be registered right now? */
  'hotkeys:check': (accelerator: string) => HotkeyCheck
  /** True while the person is choosing new keys, so that pressing a current shortcut does not trigger it */
  'hotkeys:pause': (paused: boolean) => void

  'permissions:get': () => Permissions
  /** Triggers the system prompt where one exists, then returns the new state */
  'permissions:request': (kind: PermissionKind) => Permissions
  'permissions:openSystemSettings': (kind: PermissionKind) => void

  'engine:status': () => EngineStatus
  /** Start again after a crash */
  'engine:restart': () => EngineStatus
  'engine:setClipping': (on: boolean) => EngineStatus
  /** Without a length, everything that was kept */
  'engine:saveClip': (lastSec?: number) => Clip
  'engine:screenshot': () => Clip
  /** Marks this moment in the recording that is running. Returns how many there are now */
  'engine:addMarker': () => number
  /** Returns the finished recording when turning off, otherwise null */
  'engine:setRecording': (on: boolean) => Clip | null
  'engine:captureOptions': () => CaptureOptions

  /** Small pictures of the screens and windows in the capture options, as data URLs by their id. Some may be missing */
  'engine:thumbnails': () => Record<string, string>

  'scenes:get': () => SceneCollection
  /** Replaces the whole collection and applies it to the engine */
  'scenes:save': (collection: SceneCollection) => SceneCollection
  'scenes:activate': (sceneId: string) => SceneCollection
  /** Clips show just this from now on, whatever the scenes are */
  'scenes:showSource': (source: QuickSource) => SceneCollection
  'scenes:chooseImage': () => string | null
  'audio:get': () => AudioSettings
  'audio:set': (audio: AudioSettings) => AudioSettings

  /** Shows the live picture over this area of the window (CSS pixels). Call again to move or resize it */
  'preview:show': (area: Rect) => void
  'preview:hide': () => void

  /** Newest first */
  'library:list': (query: ClipQuery) => Clip[]
  'library:rename': (id: string, title: string) => Clip
  'library:setFavourite': (ids: string[], favourite: boolean) => void
  'library:setMarkers': (id: string, markers: number[]) => Clip
  /**
   * Takes clips out of the library and their files off the disk: to the system Trash / Recycle Bin, or for good if
   * `deleteForGood` is on. Can be undone for UNDO_MS with the id it returns
   */
  'library:trash': (ids: string[]) => string
  /** Brings clips back. Throws AppError('too_late') when the time is up */
  'library:undoTrash': (undoId: string) => void
  'library:showInFolder': (id: string) => void
  /** Where new clips are saved */
  'library:openFolder': () => void
  /** Opens the file in the computer's own player */
  'library:openFile': (id: string) => void
  /** Puts the files on the clipboard, ready to paste into Discord or a folder */
  'library:copyFiles': (ids: string[]) => void
  /** Call from a dragstart event (after preventDefault) to drag the files out of the window */
  'library:dragFiles': (ids: string[]) => void
  /** Copies videos into the clips folder and adds them. Null = ask which ones */
  'library:import': (paths: string[] | null) => Clip[]
  /** Adds videos that are in the clips folder but not in the library. Returns how many */
  'library:rescan': () => number
  /** Asks where a missing file is now. Null when cancelled */
  'library:locate': (id: string) => Clip | null
  'library:storage': () => StorageInfo
  /** Saves one picture of a clip as a screenshot in the library, or puts it on the clipboard */
  'library:saveFrame': (id: string, atMs: number) => Clip
  'library:copyFrame': (id: string, atMs: number) => void
  /** Saves the selected part as a new clip; the original is untouched */
  'library:trim': (id: string, startMs: number, endMs: number) => Clip

  'collections:list': () => Collection[]
  'collections:create': (name: string) => Collection
  'collections:rename': (id: string, name: string) => Collection
  'collections:remove': (id: string) => void
  /** Adds clips to a collection or takes them out */
  'collections:put': (id: string, clipIds: string[], included: boolean) => void

  /**
   * Makes a new file from a clip. The caller chooses `jobId` and follows 'edit:progress'. Returns the new clip, the path
   * of the saved file, or null when the person cancelled. Throws AppError('cancelled') after 'edit:cancel'
   */
  'edit:export': (jobId: string, clipId: string, edit: Edit, options: ExportOptions) => Clip | string | null
  /** Joins clips in this order into a new one */
  'edit:combine': (jobId: string, clipIds: string[]) => Clip
  'edit:cancel': (jobId: string) => void

  'discord:get': () => DiscordConnection | null
  /** Opens Discord's sign-in in the browser and resolves once the person has approved */
  'discord:connect': () => DiscordConnection
  'discord:cancelConnect': () => void
  'discord:disconnect': () => void
  /** Asks again which servers have the bot. Throws 'offline', 'rate_limited' or 'failed' and then changes nothing */
  'discord:refresh': () => DiscordConnection | null
  'discord:setMain': (serverId: string) => DiscordConnection
  /** Opens a server's clips channel in Discord */
  'discord:openChannel': (serverId: string) => void
  /** Opens Discord's page for adding the bot to a server */
  'discord:addBot': () => void
  /** Copies a message to send to somebody who manages a server, with the link and the command they need */
  'discord:copyRequest': () => void

  /** Upload by hand; works whether or not auto-upload is on */
  'uploads:enqueue': (clipId: string, options?: UploadOptions) => Clip
  /** Makes a smaller copy that fits Discord's limit and uploads that. Follow it with 'edit:progress', jobId = clipId */
  'uploads:shrink': (clipId: string, serverId?: string) => Clip
  'uploads:state': () => UploadsState
  /** "Not this session": see UploadsState */
  'uploads:pause': (paused: boolean) => UploadsState
  'uploads:cancel': (clipId: string) => Clip
  /** Open the posted message in Discord */
  'uploads:openMessage': (clipId: string) => void
}

export type SettingsPatch = Partial<Omit<Settings, 'hotkeys' | 'video'>> & { hotkeys?: Partial<Settings['hotkeys']>; video?: Partial<Settings['video']> }

export interface UploadOptions {
  /** Without one, `uploadMessage` from the settings is used */
  message?: string
  /** Without one, it goes to the main server, or to the only one that works */
  serverId?: string
}

export interface EventMap {
  'settings:changed': Settings
  'engine:status': EngineStatus
  'engine:stats': EngineStats
  'scenes:changed': SceneCollection
  'audio:changed': AudioSettings
  'audio:levels': AudioLevels
  'library:upserted': Clip
  'library:removed': { id: string }
  'collections:changed': Collection[]
  'edit:progress': JobProgress
  'uploads:changed': UploadsState
  'discord:changed': DiscordConnection | null
  toast: Toast
  /** Main has no audio of its own, so the window plays the short sounds (it keeps running while hidden) */
  'sound:play': 'saved' | 'problem' | 'start' | 'stop'
  /** The main process asks the window to show something, e.g. after a notification is clicked */
  navigate: { page: PageId; clipId?: string }
}

export type InvokeChannel = keyof InvokeMap
export type EventChannel = keyof EventMap

/** Runtime copies of the channel names, used by the preload script as an allowlist. */
export const INVOKE_CHANNELS = [
  'app:info', 'app:firstPlace', 'app:openLogs', 'app:saveReport',
  'settings:get', 'settings:defaults', 'settings:update', 'settings:backUp', 'settings:chooseFolder', 'settings:backups', 'settings:restore',
  'settings:exportFile', 'settings:importFile', 'hotkeys:check', 'hotkeys:pause',
  'permissions:get', 'permissions:request', 'permissions:openSystemSettings',
  'engine:status', 'engine:restart', 'engine:setClipping', 'engine:saveClip', 'engine:screenshot', 'engine:addMarker', 'engine:setRecording',
  'engine:captureOptions',
  'engine:thumbnails', 'scenes:get', 'scenes:save', 'scenes:activate', 'scenes:showSource', 'scenes:chooseImage', 'audio:get', 'audio:set',
  'preview:show', 'preview:hide',
  'library:list', 'library:rename', 'library:setFavourite', 'library:setMarkers', 'library:trash', 'library:undoTrash', 'library:showInFolder', 'library:openFolder',
  'library:openFile', 'library:copyFiles', 'library:dragFiles', 'library:import', 'library:rescan', 'library:locate', 'library:storage',
  'library:saveFrame', 'library:copyFrame', 'library:trim',
  'collections:list', 'collections:create', 'collections:rename', 'collections:remove', 'collections:put',
  'edit:export', 'edit:combine', 'edit:cancel',
  'discord:get', 'discord:connect', 'discord:cancelConnect', 'discord:disconnect', 'discord:refresh', 'discord:setMain', 'discord:openChannel',
  'discord:addBot', 'discord:copyRequest',
  'uploads:enqueue', 'uploads:shrink', 'uploads:state', 'uploads:pause', 'uploads:cancel', 'uploads:openMessage',
] as const satisfies readonly InvokeChannel[]

export const EVENT_CHANNELS = [
  'settings:changed', 'engine:status', 'engine:stats', 'scenes:changed', 'audio:changed', 'audio:levels', 'library:upserted', 'library:removed',
  'collections:changed', 'edit:progress', 'uploads:changed', 'discord:changed', 'toast', 'sound:play', 'navigate',
] as const satisfies readonly EventChannel[]

/** Every reply is wrapped so that error codes survive the trip between processes. */
export type Reply<T> = { ok: true; value: T } | { ok: false; error: { code: string; message: string } }

/** What the preload script exposes as window.clipline */
export interface Bridge {
  invoke<C extends InvokeChannel>(channel: C, ...args: Parameters<InvokeMap[C]>): Promise<Reply<ReturnType<InvokeMap[C]>>>
  on<C extends EventChannel>(channel: C, listener: (payload: EventMap[C]) => void): () => void
  /** Where a file dropped on the window lives on the disk; empty when it did not come from there */
  pathOf(file: File): string
}
