// Creates every module and connects them. The modules themselves do not know about each other.
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { arch, release, totalmem } from 'node:os'
import { join } from 'node:path'
import {
  app, BrowserWindow, clipboard, desktopCapturer, globalShortcut, Menu, nativeImage, nativeTheme, Notification, safeStorage, screen, shell, systemPreferences, Tray,
} from 'electron'
import { APP_ID, APP_NAME, DISCORD_CLIENT_ID } from '@shared/constants'
import { canPost } from '@shared/discord'
import { AppError } from '@shared/errors'
import { forRecorder } from '@shared/scenes'
import type { AppInfo, CaptureWarning, Platform, SceneCollection, Settings } from '@shared/types'
import { captureSettings, createActions, type Actions } from './actions'
import { createCalls } from './calls'
import type { EngineConfig, HotkeyAction } from './contracts'
import { createBotClient } from './discord/botClient'
import { createDiscordService } from './discord/service'
import { createUploadQueue } from './discord/uploadQueue'
import { createFakeEngine } from './engine/fake'
import { createObsEngine } from './engine/obs'
import { createEngineService } from './engine/service'
import { handleCalls } from './ipc'
import { createEditor } from './library/editor'
import { createLibrary } from './library/library'
import { createMediaTools } from './library/media'
import { handleMediaProtocol } from './library/protocol'
import { createMainWindow } from './mainWindow'
import { paths } from './paths'
import { createSceneStore } from './scenes/sceneStore'
import { createBackups } from './system/backups'
import { createCopyFiles } from './system/copyFiles'
import { createFrontApp } from './system/frontApp'
import { createHotkeyService } from './system/hotkeys'
import { createLog } from './system/log'
import { createLoginItem } from './system/loginItem'
import { createNotifier } from './system/notifier'
import { createOverlay } from './system/overlay'
import { clearScreenAccess, createPermissionService } from './system/permissions'
import { createReport } from './system/report'
import { createSecretStore } from './system/secrets'
import { createSettingsStore } from './system/settings'
import { createSoundPlayer } from './system/soundPlayer'
import { takeThumbnails } from './system/thumbnails'
import { createTray } from './system/tray'
import { applyLook, createWindow } from './window'

/** How long quitting may wait for a recording to be written. */
const QUIT_WAIT_MS = 15_000
/** Old clips are cleaned up some time after the start and after changing the limits, never while somebody is still choosing. */
const CLEAN_UP_AFTER_MS = 2 * 60_000
const CLEAN_UP_EVERY_MS = 60 * 60_000
/** Which servers have the bot is asked again a little after the start, and when the window is used again. */
const REFRESH_AFTER_MS = 5_000
const REFRESH_EVERY_MS = 60_000

export async function runApp(): Promise<void> {
  const platform = process.platform as Platform
  const data = paths.data()
  const log = createLog({ dir: join(data, 'logs') })
  process.on('uncaughtException', (error) => log('app', 'uncaught exception', error))
  process.on('unhandledRejection', (error) => log('app', 'unhandled rejection', error))
  // Windows shows notifications only for the id that the installer gave to the Start menu shortcut.
  if (platform === 'win32') app.setAppUserModelId(APP_ID)

  /* ---------- Modules ---------- */

  const settings = createSettingsStore({
    file: join(data, 'settings.json'),
    defaults: { saveFolder: paths.defaultSaveFolder(), platform },
    log,
  })
  const scenes = createSceneStore({ file: join(data, 'scenes.json'), platform, log })
  const secrets = createSecretStore({ file: join(data, 'secrets.json'), safeStorage, log })
  const permissions = createPermissionService({
    platform, systemPreferences, desktopCapturer, shell, log,
    // During development the entry belongs to Electron itself, which other projects may share.
    forgetScreenAccess: app.isPackaged ? () => clearScreenAccess(APP_ID) : null,
  })
  const hotkeys = createHotkeyService({ globalShortcut, log })

  const backups = createBackups({ dir: join(data, 'backups'), files: [join(data, 'settings.json'), join(data, 'scenes.json')], log })

  const ffmpegPath = paths.ffmpeg()
  const media = createMediaTools({ ffmpegPath, log })
  const library = createLibrary({
    dbFile: join(data, 'library.db'),
    thumbnailDir: join(data, 'thumbnails'),
    settings, media, log,
    trashItem: (path) => shell.trashItem(path),
    onProblem: (message) => notifier.problem(message),
    // For videos our own tool cannot read, the system may still know how.
    systemThumbnail: async (file, output) => {
      const picture = await nativeImage.createThumbnailFromPath(file, { width: 640, height: 360 })
      await writeFile(output, picture.toJPEG(85))
    },
  })
  const editor = createEditor({ ffmpegPath, media, log })
  handleMediaProtocol(library)

  // The stand-in engine, the test Discord server and the test bot exist only in development.
  const testing = !app.isPackaged
  const { CLIPLINE_TEST_DISCORD_API: apiBase, CLIPLINE_TEST_DISCORD_AUTHORIZE: authorizeUrl, CLIPLINE_TEST_BOT_SERVICE: address } = process.env
  const testDiscord = testing && apiBase && authorizeUrl && address ? { apiBase, authorizeUrl } : undefined
  const bot = createBotClient(testDiscord ? { address } : {})
  const clientId = testDiscord ? 'test-client' : DISCORD_CLIENT_ID
  const discord = createDiscordService({
    clientId,
    secrets,
    bot,
    openExternal: (url) => shell.openExternal(url),
    log,
    ...testDiscord,
  })
  const uploads = createUploadQueue({ library, bot, discord, settings, log, file: join(data, 'by-hand.json') })

  const engineConfig = (): EngineConfig => {
    const { saveFolder } = settings.get()
    // Windows refuses to "create" the top of a drive, such as D:\, although it is there.
    if (!existsSync(saveFolder)) mkdirSync(saveFolder, { recursive: true })
    return { ...captureSettings(settings.get()), scenes: forRecorder(scenes.get()), audio: scenes.getAudio() }
  }
  const engine = createEngineService({
    adapter:
      testing && process.env['CLIPLINE_FAKE_ENGINE'] === '1'
        ? createFakeEngine({ ffmpegPath, log })
        : createObsEngine({ engineDir: paths.engine, dataDir: join(data, 'engine'), log }),
    config: engineConfig,
    log,
  })

  const loginItem = createLoginItem({ app, platform })
  const startHidden = loginItem.openedByIt() && settings.get().setupComplete
  const window = createMainWindow({
    make: (show) => connectWindow(createWindow({ show, look: settings.get() })),
    inUse: (closed) =>
      !settings.get().setupComplete || engine.status().recording || closed.webContents.executeJavaScript('!!document.querySelector("[data-keep], [aria-modal]")'),
  })
  const { send } = window
  const overlay = createOverlay({ BrowserWindow, screen, settings, platform, log })
  const sounds = createSoundPlayer({ BrowserWindow, settings, dir: join(paths.resources, 'sounds'), log })
  const notifier = createNotifier({
    settings, Notification, overlay, log,
    playSound: (name) => (window.current() ? send('sound:play', name) : sounds.play(name)),
  })

  const actions: Actions = createActions({
    settings, scenes, engine, library, editor, uploads, notifier, permissions, log,
    frontApp: createFrontApp({
      platform, ownName: APP_NAME, log,
      windows: () => desktopCapturer.getSources({ types: ['window'], thumbnailSize: { width: 0, height: 0 } }),
    }),
    onScenes: (next) => send('scenes:changed', next),
  })
  const { installed, inBackground } = actions

  /* ---------- Shortcuts and tray ---------- */

  /** The shortcuts already reported as taken, so the same news is not repeated on every change. */
  let reported = ''
  let choosingKeys = false
  const applyHotkeys = (): void => {
    if (choosingKeys) return
    const wanted: { accelerator: string | null; action: HotkeyAction }[] = [
      ...Object.entries(settings.get().hotkeys).map(([action, accelerator]) => ({ accelerator, action: action as keyof Settings['hotkeys'] })),
      ...scenes.get().scenes.map((scene) => ({ accelerator: scene.hotkey, action: { scene: scene.id } })),
    ]
    const refused = hotkeys.apply(wanted.filter((item): item is { accelerator: string; action: HotkeyAction } => !!item.accelerator))
    const list = refused.map((item) => item.accelerator).join(', ')
    const keys = platform === 'darwin' ? list : list.replaceAll('Control', 'Ctrl')
    if (keys && keys !== reported) {
      notifier.problem(`Another app is using this shortcut: ${keys}. Choose a different one in Settings.`)
    }
    reported = keys
  }
  const pauseHotkeys = (paused: boolean): void => {
    choosingKeys = paused
    if (paused) hotkeys.apply([])
    else applyHotkeys()
  }
  hotkeys.onPressed(actions.onHotkey)

  const tray = createTray({
    Tray, Menu, nativeImage, platform,
    iconDir: join(paths.resources, 'tray'),
    appName: APP_NAME,
    actions: {
      open: () => window.open(),
      setClipping: (on) => inBackground(() => actions.switchClipping(on)),
      saveClip: () => inBackground(actions.saveClip),
      setRecording: (on) => inBackground(() => actions.setRecording(on)),
      setAutoUpload: actions.setAutoUpload,
      pauseUploads: (paused) => uploads.pause(paused),
      screenshot: () => inBackground(actions.screenshot),
      openFolder: () => void shell.openPath(settings.get().saveFolder),
      quit: () => app.quit(),
    },
  })
  const refreshTray = (): void => {
    const { clipping, recording } = engine.status()
    tray.update({
      clipping, recording,
      autoUpload: settings.get().autoUpload,
      uploadsPaused: uploads.state().paused,
      discordConnected: canPost(discord.connection()),
    })
  }

  /* ---------- Cleaning up old clips ---------- */

  let cleaning: NodeJS.Timeout | undefined
  const cleanUpLater = (): void => {
    clearTimeout(cleaning)
    cleaning = setTimeout(() => {
      cleaning = setInterval(cleanUp, CLEAN_UP_EVERY_MS)
      cleanUp()
    }, CLEAN_UP_AFTER_MS)
  }
  const cleanUp = (): void =>
    inBackground(async () => {
      const count = await library.cleanUp()
      if (count) send('toast', { tone: 'info', message: `${count === 1 ? 'One old clip was' : `${count} old clips were`} deleted to stay within your storage limit.` })
    })

  /* ---------- Servers that have the bot ---------- */

  let refreshedAt = 0
  /** Nobody asked for this, so problems only go to the log. */
  const refreshServers = (): void => {
    if (discord.connection()?.status !== 'ok' || Date.now() - refreshedAt < REFRESH_EVERY_MS) return
    refreshedAt = Date.now()
    discord.refresh().catch((error: unknown) => log('discord', 'The servers could not be checked', error instanceof AppError ? error.code : error))
  }
  // Whoever has just signed in comes back from the browser with a fresh list. Discord refuses to be asked twice in a row.
  discord.onChange((connection) => {
    if (connection?.status === 'ok') refreshedAt = Date.now()
  })

  /* ---------- News from the modules ---------- */

  settings.onChange((next, previous) => {
    send('settings:changed', next)
    refreshTray()
    backups.touched()
    const changed = (key: keyof Settings): boolean => JSON.stringify(next[key]) !== JSON.stringify(previous[key])
    // Many settings only matter together, so what counts is whether anything is captured differently.
    const recorder = JSON.stringify(captureSettings(next)) !== JSON.stringify(captureSettings(previous))
    if (installed() && recorder) inBackground(() => engine.reconfigure())
    if (changed('hotkeys')) applyHotkeys()
    if (changed('launchAtLogin')) loginItem.set(next.launchAtLogin)
    if (changed('theme') || changed('accent')) window.current() && applyLook(window.current()!, next)
    if (changed('storageLimitGb') || changed('deleteAfterDays')) cleanUpLater()
  })
  nativeTheme.on('updated', () => settings.get().theme === 'system' && window.current() && applyLook(window.current()!, settings.get()))

  /** Shortcuts, the engine and the interface follow the saved scenes and sound. */
  const onScenes = async (next: SceneCollection): Promise<void> => {
    applyHotkeys()
    backups.touched()
    send('scenes:changed', next)
    if (installed()) await engine.applyScenes(forRecorder(next))
  }
  const onAudio = async (): Promise<void> => {
    backups.touched()
    const audio = scenes.getAudio()
    send('audio:changed', audio)
    if (installed()) await engine.applyAudio(audio)
  }

  let warned: CaptureWarning[] = []
  engine.onStatus((status) => {
    send('engine:status', status)
    refreshTray()
    // Only through a window does Windows say that it is about to shut down. See below.
    if (status.recording) window.prepare()
    // The other warnings are shown in the window, where they can be acted on.
    if (status.warnings.includes('disk_low') && !warned.includes('disk_low')) {
      notifier.problem('Your disk is nearly full. Free some space, because recording stops when it runs out.')
    }
    warned = status.warnings
  })
  engine.onLevels((levels) => window.isVisible() && send('audio:levels', levels))
  engine.onRecordingEnded((recording, reason) => {
    notifier.problem(reason)
    inBackground(() => actions.addRecording(recording))
  })
  // Counted even while nobody looks, because a computer struggles most when a game is in front.
  engine.onStats((stats) => window.isVisible() && send('engine:stats', stats))

  library.onUpserted((clip) => send('library:upserted', clip))
  library.onRemoved((id) => send('library:removed', { id }))
  library.onCollections((collections) => send('collections:changed', collections))
  editor.onProgress((progress) => send('edit:progress', progress))
  discord.onChange((connection) => {
    send('discord:changed', connection)
    refreshTray()
  })
  uploads.onState((state) => {
    send('uploads:changed', state)
    refreshTray()
  })
  uploads.onTooBig(actions.tooBig)
  uploads.onUploaded((clip) => notifier.uploaded(clip))
  uploads.onFailed((clip) => notifier.uploadFailed(clip))
  notifier.onToast((toast) => send('toast', toast))
  notifier.onClick((clipId) => window.open(clipId ? { page: 'library', clipId } : { page: 'home' }))

  /* ---------- Calls from the interface ---------- */

  const info: AppInfo = { name: APP_NAME, version: app.getVersion(), platform, discordConfigured: clientId !== '', memoryBytes: totalmem() }
  const report = createReport({
    logDir: join(data, 'logs'),
    collect: () => ({
      app: `${APP_NAME} ${info.version}`, system: `${platform} ${release()} ${arch()}`, displays: screen.getAllDisplays().map(({ size, scaleFactor }) => ({ ...size, scaleFactor })),
      permissions: permissions.get(), recorder: engine.status(), settings: settings.get(), clips: library.list({}).length,
      discord: discord.connection()?.status ?? 'not connected',
    }),
  })
  handleCalls(
    window.current,
    createCalls({
      window, info, settings, scenes, backups, permissions, hotkeys, engine, library, editor, discord, uploads, report, actions, pauseHotkeys, onScenes, onAudio,
      thumbnails: (of) => takeThumbnails(of, { desktopCapturer, screen, platform }),
      logDir: join(data, 'logs'),
      dragIcon: join(paths.resources, 'icon.png'),
      copyFiles: createCopyFiles({ platform, clipboard, log }),
    }),
    log,
  )

  /* ---------- Life of the app ---------- */

  /** Once, on Windows: closing the window ends most apps there. On a Mac it never does. */
  const explainClosing = (): void => {
    const explained = join(data, 'closing-explained')
    if (platform !== 'win32' || existsSync(explained)) return
    notifier.stillRunning()
    writeFileSync(explained, '')
  }

  let quitting = false
  let readyToQuit = false
  /** What every window needs: there is a new one each time it is opened after having been closed for a while. */
  function connectWindow(made: BrowserWindow): BrowserWindow {
    made.on('focus', refreshServers)
    // Closing the window keeps clipping in the background; the tray icon stays. Unless the person wants it to end.
    made.on('close', (event) => {
      if (readyToQuit) return
      event.preventDefault()
      if (!quitting && !settings.get().closeToTray) return app.quit()
      made.hide()
      if (!quitting) explainClosing()
    })
    // The live picture must not linger over other windows.
    for (const name of ['hide', 'minimize'] as const) made.on(name as 'hide', () => void engine.hidePreview().catch(() => undefined))
    // Shortcuts must work again the moment another app is in front, whatever the window was doing.
    for (const name of ['blur', 'closed'] as const) made.on(name as 'blur', () => choosingKeys && pauseHotkeys(false))
    // Windows shuts down or signs out without "before-quit" and ends the app at once. That is fine, except during a
    // recording. Windows then waits, but only for apps with a visible window, and goes on when the app has quit.
    made.on('query-session-end', (event) => {
      if (!engine.status().recording) return
      event.preventDefault()
      window.open()
      app.quit()
    })
    return made
  }

  app.on('second-instance', () => window.open())
  app.on('activate', () => window.open())
  // Without this, Electron would end the app together with its last window.
  app.on('window-all-closed', () => undefined)
  app.on('before-quit', (event) => {
    if (readyToQuit) return
    event.preventDefault()
    // Choosing Quit again must not cut off a recording that is still being written.
    if (quitting) return
    quitting = true
    void (async () => {
      hotkeys.dispose()
      if (engine.status().recording) {
        const finished = actions.setRecording(false).catch((error: unknown) => log('app', 'could not finish the recording while quitting', error))
        await Promise.race([finished, new Promise((done) => setTimeout(done, QUIT_WAIT_MS))])
      }
      clearTimeout(cleaning)
      editor.dispose()
      await Promise.allSettled([engine.shutdown({ forGood: true }), uploads.stop()])
      await library.close()
      overlay.dispose()
      sounds.dispose()
      tray.dispose()
    })().finally(() => {
      readyToQuit = true
      app.quit()
    })
  })
  applyHotkeys()
  refreshTray()
  loginItem.repair(settings.get().launchAtLogin)
  const status = discord.connection()?.status
  // Clips now go through the bot, maybe to another place, so the person decides again whether that happens by itself.
  if (status === 'moved' && settings.get().autoUpload) settings.update({ autoUpload: false })
  uploads.start()
  if (status === 'ok') setTimeout(refreshServers, REFRESH_AFTER_MS)
  cleanUpLater()
  if (settings.get().setupComplete && settings.get().clippingOnLaunch) inBackground(() => actions.setClipping(true))
  if (!startHidden) window.open()
  log('app', `started ${app.getVersion()} on ${platform} ${process.arch}`)
}
