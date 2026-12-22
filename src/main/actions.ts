// What the app does, whoever asks: the interface, a shortcut or the tray.
import { clipQuality, recordingQuality } from '@shared/bitrate'
import { canEditPicture } from '@shared/clips'
import { APP_NAME, DISCORD_LIMIT_BYTES, MIN_CLIP_SEC } from '@shared/constants'
import { AppError } from '@shared/errors'
import { wouldBeBlack } from '@shared/screenAccess'
import type { Clip, EngineStatus, SceneCollection, Settings } from '@shared/types'
import type {
  Editor, EngineConfig, EngineService, FrontApp, HotkeyAction, Library, Log, Notifier, PermissionService, SceneStore, SettingsStore, UploadQueue,
} from './contracts'

/** Discord's limit counts the whole message, and a clip made to fit should not be refused for a few bytes. */
const SHRINK_TO = 0.97

/** Everything about the recorder that comes from the settings. A change in any of it means the rolling recording has to restart. */
export function captureSettings(settings: Settings): Omit<EngineConfig, 'scenes' | 'audio'> {
  const { video, recordingFormat, showCursor, sceneTransition, clipLengthSec, saveFolder } = settings
  return {
    quality: clipQuality(settings),
    recordingQuality: recordingQuality(settings),
    recordingFormat, showCursor, clipLengthSec, saveFolder,
    encoder: video.encoder,
    effort: video.effort,
    transition: sceneTransition,
  }
}

export function createActions(options: {
  settings: SettingsStore
  scenes: SceneStore
  engine: EngineService
  library: Library
  editor: Editor
  uploads: UploadQueue
  notifier: Notifier
  permissions: PermissionService
  frontApp: FrontApp
  /** Tells the interface about scenes changed from outside of it */
  onScenes: (scenes: SceneCollection) => void
  log: Log
}) {
  const { settings, scenes, engine, library, editor, uploads, notifier, permissions, frontApp, onScenes, log } = options

  /** Without the engine files, scenes and settings can still be edited; they are used once it is installed. */
  const installed = (): boolean => engine.status().state !== 'missing'
  const started = async (): Promise<void> => {
    if (engine.status().state === 'stopped') await engine.start()
  }
  /** Without screen access macOS hands over a black, silent picture, and the clip would look saved but be useless. */
  const requireScreen = (): void => {
    const { scenes: all, activeSceneId } = scenes.get()
    if (engine.status().isFake || !wouldBeBlack(all.find(({ id }) => id === activeSceneId), permissions.get().screen)) return
    throw new AppError(
      'no_screen_access',
      `${APP_NAME} is not allowed to see your screen, so clips would be black. Allow it in System Settings under Privacy & Security, Screen & System Audio Recording. Then reopen ${APP_NAME}.`,
    )
  }
  const clipOf = (id: string): Clip => {
    const clip = library.get(id)
    if (!clip) throw new AppError('not_found', 'That clip is no longer in your library.')
    return clip
  }

  const setClipping = async (on: boolean): Promise<EngineStatus> => {
    if (on) {
      requireScreen()
      await started()
    }
    return engine.setClipping(on)
  }

  const saveClip = async (lastSec?: number): Promise<Clip> => {
    const { clipLengthSec, freshAfterClip } = settings.get()
    const shorter = Number.isFinite(lastSec) && lastSec! >= MIN_CLIP_SEC && lastSec! < clipLengthSec ? lastSec : undefined
    // Asked first, because saving takes a moment and the person may switch to this app meanwhile.
    const app = frontApp()
    const path = await engine.saveClip({ startFresh: freshAfterClip })
    const clip = uploads.offer(await library.add(path, 'clip', { app: await app, lastSec: shorter }))
    notifier.clipSaved(clip, clip.upload.state === 'queued' || clip.upload.state === 'uploading')
    return clip
  }

  let recordedApp: Promise<string | null> = Promise.resolve(null)
  const addRecording = async ({ path, markers }: { path: string; markers: number[] }): Promise<Clip> =>
    // Whoever begins in our own window is in the game by the end.
    library.add(path, 'recording', { markers, app: (await recordedApp) ?? (await frontApp()) })
  const setRecording = async (on: boolean): Promise<Clip | null> => {
    if (on) {
      requireScreen()
      await started()
      recordedApp = frontApp()
    }
    const finished = await engine.setRecording(on)
    notifier.recording(on)
    return finished && addRecording(finished)
  }

  const addMarker = (): number => {
    const count = engine.addMarker()
    notifier.marked(count)
    return count
  }

  const screenshot = async (): Promise<Clip> => {
    requireScreen()
    await started()
    const app = frontApp()
    const clip = await library.add(await engine.screenshot(), 'screenshot', { app: await app })
    notifier.screenshotSaved(clip)
    return clip
  }

  const activateScene = async (id: string): Promise<SceneCollection> => {
    const next = scenes.activate(id)
    if (installed()) await engine.applyScenes(next)
    onScenes(next)
    return next
  }

  const toggleMic = async (): Promise<void> => {
    const { system, mic } = scenes.getAudio()
    const next = scenes.setAudio({ system, mic: { ...mic, muted: !mic.muted } })
    if (installed()) await engine.applyAudio(next)
    notifier.micMuted(next.mic.muted)
  }

  /** Copies made to fit. Making another one of them would not help if Discord refuses it. */
  const shrunk = new Set<string>()
  /** Discord has the last word on what is too big, whatever the settings say. */
  const refused = new Map<string, number>()
  const limitFor = ({ id, upload, sizeBytes }: Clip): number => {
    const chosen = DISCORD_LIMIT_BYTES[settings.get().discordLimit]
    const real = refused.get(id) ?? (upload.state === 'too_big' && sizeBytes <= chosen ? DISCORD_LIMIT_BYTES.standard : chosen)
    return Math.floor(Math.min(real, sizeBytes) * SHRINK_TO)
  }
  /** Without a server, the copy goes where the clip was meant to go. */
  const shrinkAndUpload = async (id: string, serverId = clipOf(id).upload.server?.id): Promise<Clip> => {
    const clip = clipOf(id)
    const made = await library.create(clip, { kind: 'trim', label: 'smaller', extension: 'mp4' }, (output) => editor.shrink(id, clip, limitFor(clip), output))
    shrunk.add(made.id)
    // On Discord it should carry the name the person gave it.
    library.rename(made.id, clip.title)
    return uploads.enqueue(made.id, { serverId })
  }

  /** For actions with no window in front of the person: problems become notifications. */
  const inBackground = (action: () => unknown): void => {
    void (async () => action())().catch((error: unknown) => {
      if (error instanceof AppError && error.code === 'cancelled') return
      log('app', 'background action failed', error)
      notifier.problem(error instanceof AppError ? error.message : 'That did not work. Open the app to see what is wrong.')
    })
  }
  const switchClipping = async (on: boolean): Promise<void> => {
    await setClipping(on)
    notifier.clipping(on)
  }
  const setAutoUpload = (autoUpload: boolean): void => {
    settings.update({ autoUpload })
    notifier.uploading(autoUpload)
  }

  const byHotkey: Record<Exclude<HotkeyAction, object>, () => unknown> = {
    saveClip: () => saveClip(),
    saveShortClip: () => saveClip(settings.get().shortClipSec),
    toggleRecording: () => setRecording(!engine.status().recording),
    addMarker,
    screenshot,
    toggleClipping: () => switchClipping(!engine.status().clipping),
    toggleMic,
    toggleAutoUpload: () => setAutoUpload(!settings.get().autoUpload),
  }
  return {
    installed, started, clipOf,
    setClipping, switchClipping, saveClip, setRecording, addRecording, addMarker, screenshot, activateScene, toggleMic, setAutoUpload,
    shrinkAndUpload,
    tooBig: (clip: Clip, limitBytes: number): void => {
      refused.set(clip.id, limitBytes)
      const shrinking = settings.get().shrinkToFit && !shrunk.has(clip.id) && canEditPicture(clip) && !clip.black
      notifier.tooBig(clip, limitBytes, shrinking)
      if (shrinking) inBackground(() => shrinkAndUpload(clip.id))
    },
    inBackground,
    onHotkey: (action: HotkeyAction): void => inBackground(typeof action === 'object' ? () => activateScene(action.scene) : byHotkey[action]),
  }
}

export type Actions = ReturnType<typeof createActions>
