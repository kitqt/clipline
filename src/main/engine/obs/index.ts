/// <reference types="electron-vite/node" />
// The real capture engine: Streamlabs' build of OBS. Three processes take part. This one (the app) starts the
// engine program and a small helper process, and talks only to the helper, so nothing the engine does can freeze the app.
import { existsSync, readdirSync, rmSync, statSync } from 'node:fs'
import { basename, join, sep } from 'node:path'
import type { UtilityProcess } from 'electron'
import type { AudioLevels, AudioSettings, SceneCollection } from '@shared/types'
import { AppError } from '@shared/errors'
import type { EngineAdapter, EngineConfig, Log, Unsubscribe } from '../../contracts'
import { Emitter } from '../../emitter'
import { createLink, type FromHost, type HostMethod, type HostMethods, type Link } from './link'
import { saveLimitMs } from './outputs'
import { Preview } from './preview'
import { watchPrograms } from './programs'
import { endLeftover, serverProgram, startServer, type Server } from './server'
import type { Grants } from './sources'

const LIMIT_MS = 15_000
/** The first start after installing takes several seconds longer than the next ones. */
const START_LIMIT_MS = 60_000
/** These wait for the engine inside the helper, which gives up first and gives the better reason. */
const BEGIN_LIMIT_MS = 45_000
const FINISH_LIMIT_MS = 75_000
const EXTRA_MS = 15_000
const HEARTBEAT_MS = 10_000
const GOODBYE_MS = 1_800
/** Windows sends several display changes in a row, and a woken display needs a moment. */
const SETTLE_MS = 2_000
const KEPT_LOGS = 5
/**
 * After any of these, macOS has to be asked for the screen and its sound again. Windows has the first two, and there the
 * engine mostly recovers by itself, but beginning again is quicker and also helps when it does not.
 */
const WAKE_EVENTS = ['resume', 'unlock-screen', 'user-did-become-active'] as const

export interface ObsEngineOptions {
  /** Holds the unpacked obs-studio-node and, on macOS, node-window-rendering */
  engineDir: string
  dataDir: string
  log: Log
  /** The built host.ts; only needed when it was not built together with the app */
  hostPath?: string
}

interface Run {
  server: Server
  host: UtilityProcess
  link: Link
  preview: Preview
  cleanUp: (() => void)[]
  started: boolean
  ending: Promise<void> | null
}

/**
 * The engine also lists menu bar icons, the Dock and other pieces of macOS. Chromium's list has only the windows a
 * person would recognise, so only these, and the programs they belong to, are offered. Both use the system's window
 * numbers. The app's own window is left out as well.
 */
async function ordinaryWindows(): Promise<Set<string>> {
  const { BrowserWindow, desktopCapturer } = await import('electron')
  const own = new Set(BrowserWindow.getAllWindows().map((window) => window.getMediaSourceId()))
  const sources = await desktopCapturer.getSources({ types: ['window'], thumbnailSize: { width: 0, height: 0 } })
  return new Set(sources.filter(({ id }) => !own.has(id)).map(({ id }) => id.split(':')[1]!))
}

/** Runs a task with the native handle of a window of the app, for the engine to join on Windows. Without a window, one is made for it. */
async function withOwnWindow<T>(task: (handle: Uint8Array) => Promise<T>): Promise<T> {
  const { BrowserWindow } = await import('electron')
  // Not the message over the game or the one that plays sounds: those can be gone in a moment.
  const open = BrowserWindow.getAllWindows().find((window) => window.isFocusable())
  if (open) return task(open.getNativeWindowHandle())
  const made = new BrowserWindow({ title: '', show: false, focusable: false, skipTaskbar: true, width: 100, height: 100 })
  try {
    return await task(made.getNativeWindowHandle())
  } finally {
    made.destroy()
  }
}

/** Programs cannot run from inside the app's archive; they are kept in a folder next to it. */
const outsideArchive = (path: string): string => path.replace(`app.asar${sep}`, `app.asar.unpacked${sep}`)

export function createObsEngine({ engineDir, dataDir, log, hostPath }: ObsEngineOptions): EngineAdapter {
  const module = join(outsideArchive(engineDir), 'obs-studio-node')
  const platform = process.platform
  const mac = platform === 'darwin'
  const levels = new Emitter<[AudioLevels]>()
  const crash = new Emitter<[string]>()
  let run: Run | null = null
  /** The latest wishes, to repeat them when displays or permissions change */
  let wanted: { scenes: SceneCollection; audio: AudioSettings } | null = null
  let granted = ''
  let saveLimit = 0

  const isInstalled = (): boolean => [join(module, 'package.json'), serverProgram(module, platform)].every((file) => existsSync(file))

  function call<M extends HostMethod>(method: M, limitMs: number, ...args: Parameters<HostMethods[M]>) {
    if (!run || run.ending) return Promise.reject<Awaited<ReturnType<HostMethods[M]>>>(new Error('The engine is not running'))
    return run.link.call(method, limitMs, ...args)
  }

  async function readGrants(): Promise<Grants> {
    if (!mac) return { screen: true, microphone: true, camera: true }
    const { systemPreferences } = await import('electron')
    const allowed = (kind: 'screen' | 'microphone' | 'camera'): boolean => systemPreferences.getMediaAccessStatus(kind) === 'granted'
    return { screen: allowed('screen'), microphone: allowed('microphone'), camera: allowed('camera') }
  }

  async function open(): Promise<Run> {
    const { screen, utilityProcess } = await import('electron')
    const place = { module, dataDir, platform }
    await endLeftover(place)
    pruneLogs(join(dataDir, 'slobs-client', 'node-obs', 'logs'))
    const file = hostPath ?? (await import('./host?modulePath')).default
    const host = utilityProcess.fork(file, [], {
      serviceName: 'Clipline engine helper',
      stdio: 'pipe',
      // The engine's module is not signed by us.
      ...(mac ? { allowLoadingUnsignedLibraries: true } : {}),
    })
    const server = await startServer(place).catch((error: unknown) => {
      host.kill()
      throw error
    })
    let complaint = ''
    host.stdout?.resume()
    host.stderr?.on('data', (chunk: Buffer) => (complaint = `${complaint}${chunk}`.slice(-2000)))

    const link = createLink({
      post: (question) => host.postMessage(question),
      onLevels: (next) => levels.emit(next),
      onFailure: (reason) => fail(opened, reason),
      onLog: (message, detail) => log('engine', message, detail),
    })
    const opened: Run = {
      server, host, link, started: false, ending: null, cleanUp: [],
      preview: new Preview({
        mac,
        module: join(outsideArchive(engineDir), 'node-window-rendering'),
        displayScale: (window) => screen.getDisplayMatching((window as Electron.BrowserWindow).getBounds()).scaleFactor,
        draw: (request) => link.call('showPreview', LIMIT_MS, request),
      }),
    }
    host.on('message', (message: FromHost) => link.receive(message))
    host.once('exit', (code) => fail(opened, `The engine helper ended (code ${code}) ${complaint}`.trim()))
    server.onExit((reason) => fail(opened, `The engine ended: ${reason}`))
    return opened
  }

  /** Whatever goes wrong, the whole run is over: a half-working engine cannot be repaired from outside. */
  function fail(broken: Run, reason: string): void {
    if (broken.ending) return
    void end(broken, reason, false)
    if (broken.started) crash.emit(reason)
  }

  function end(ended: Run, reason: string, politely: boolean): Promise<void> {
    ended.ending ??= (async () => {
      for (const action of ended.cleanUp) action()
      ended.preview.hide()
      if (politely) await ended.link.call('stop', GOODBYE_MS).catch((error: unknown) => log('engine', 'The engine did not stop by itself', error))
      ended.link.close(reason)
      ended.host.kill()
      // On Windows the engine ends itself once its last client has left.
      await ended.server.stop(politely && !mac ? 500 : 0)
      if (run === ended) run = null
    })()
    return ended.ending
  }

  async function applyWanted(): Promise<void> {
    const grants = await readGrants()
    granted = JSON.stringify(grants)
    if (!wanted) return
    await call('applyScenes', LIMIT_MS, wanted.scenes, grants)
    await call('applyAudio', LIMIT_MS, wanted.audio, grants)
  }

  /** Captures of a display end for good when it is unplugged or sleeps, so begin them again. */
  async function followDisplays(current: Run): Promise<void> {
    const { powerMonitor, screen } = await import('electron')
    let timer: NodeJS.Timeout | undefined
    const refresh = async (): Promise<void> => {
      if (wanted) await call('refreshScreens', LIMIT_MS, wanted.scenes, wanted.audio, await readGrants())
    }
    const soon = (): void => {
      clearTimeout(timer)
      timer = setTimeout(() => void refresh().catch((error: unknown) => log('engine', 'The displays could not be captured again', error)), SETTLE_MS)
    }
    const onMetrics = (_event: unknown, _display: unknown, changed: string[]): void => {
      if (changed.includes('bounds') || changed.includes('rotation')) soon()
    }
    screen.on('display-added', soon)
    screen.on('display-removed', soon)
    screen.on('display-metrics-changed', onMetrics)
    for (const event of WAKE_EVENTS) powerMonitor.on(event as 'resume', soon)
    current.cleanUp.push(() => {
      clearTimeout(timer)
      screen.off('display-added', soon)
      screen.off('display-removed', soon)
      screen.off('display-metrics-changed', onMetrics)
      for (const event of WAKE_EVENTS) powerMonitor.off(event as 'resume', soon)
    })
  }

  /** A chosen program that is opened later, or plays through a new part, is recorded from then on. Windows does this by itself. */
  function followPrograms(current: Run): void {
    if (!mac) return
    const refresh = async (app: string): Promise<void> => {
      if (wanted) await call('refreshAppSound', LIMIT_MS, app, wanted.audio, await readGrants())
    }
    current.cleanUp.push(watchPrograms({
      apps: () => (wanted?.audio.system.muted ? null : (wanted?.audio.system.apps ?? null)),
      onChange: (app) => void refresh(app).catch((error: unknown) => log('engine', 'The sound of a program could not be recorded', error)),
      log,
    }))
  }

  /** The engine can hang without ending, and an idle app would never notice. */
  function watch(current: Run): void {
    const timer = setInterval(() => {
      // A call that gets no answer reports itself.
      if (current.link.isIdle()) current.link.call('ping', LIMIT_MS).catch(() => undefined)
    }, HEARTBEAT_MS)
    current.cleanUp.push(() => clearInterval(timer))
  }

  return {
    isFake: false,
    isInstalled,

    async start(config: EngineConfig) {
      if (run) await end(run, 'The engine is starting again', true)
      if (!isInstalled()) throw new AppError('engine_missing', 'The recording engine is not installed.')
      const current = await open()
      run = current
      try {
        const grants = await readGrants()
        granted = JSON.stringify(grants)
        wanted = { scenes: config.scenes, audio: config.audio }
        await current.link.call('open', START_LIMIT_MS, { module, pipe: current.server.pipe, dataDir })
        const begin = (window: Uint8Array | null) => current.link.call('start', LIMIT_MS, config, grants, window)
        const result = await (mac ? begin(null) : withOwnWindow(begin))
        saveLimit = saveLimitMs(config) + EXTRA_MS
        await followDisplays(current)
        followPrograms(current)
        watch(current)
        current.started = true
        return result
      } catch (error) {
        await end(current, 'The engine did not start', false)
        throw error
      }
    },
    async stop() {
      if (run) await end(run, 'The engine was stopped', true)
    },
    async configure(config) {
      const result = await call('configure', LIMIT_MS, config)
      saveLimit = saveLimitMs(config) + EXTRA_MS
      return result
    },
    startBuffer: () => call('startBuffer', BEGIN_LIMIT_MS),
    stopBuffer: () => call('stopBuffer', LIMIT_MS),
    saveBuffer: () => call('saveBuffer', saveLimit),
    startRecording: () => call('startRecording', BEGIN_LIMIT_MS),
    stopRecording: () => call('stopRecording', FINISH_LIMIT_MS),
    screenshot: () => call('screenshot', LIMIT_MS),
    stats: () => call('stats', LIMIT_MS),
    async captureOptions() {
      const grants = await readGrants()
      // Access given while the app is open takes effect here: the lists are read again as soon as it changes.
      if (JSON.stringify(grants) !== granted) await applyWanted()
      const options = await call('captureOptions', LIMIT_MS, grants)
      if (!mac) {
        // Windows lists windows by program, and the engine leaves out only its own.
        const own = basename(process.execPath, '.exe')
        return { ...options, windows: options.windows.filter(({ app }) => app !== own), audioApps: options.audioApps.filter(({ name }) => name !== own) }
      }
      if (!options.windows.length) return options
      const ordinary = await ordinaryWindows().catch((error: unknown) => log('engine', 'The windows could not be checked', error))
      if (!ordinary) return options
      const windows = options.windows.filter(({ id }) => ordinary.has(id))
      const programs = new Set(windows.map(({ app }) => app))
      return { ...options, windows, audioApps: options.audioApps.filter(({ name }) => programs.has(name)) }
    },
    async applyScenes(scenes) {
      if (wanted) wanted.scenes = scenes
      await call('applyScenes', LIMIT_MS, scenes, await readGrants())
    },
    async applyAudio(audio) {
      if (wanted) wanted.audio = audio
      await call('applyAudio', LIMIT_MS, audio, await readGrants())
    },
    async showPreview(window, area) {
      if (!run || run.ending) throw new Error('The engine is not running')
      await run.preview.show(window, area)
    },
    async hidePreview() {
      if (!run || run.ending) return
      run.preview.hide()
      await call('hidePreview', LIMIT_MS)
    },
    onLevels: (listener): Unsubscribe => levels.on(listener),
    onCrash: (listener): Unsubscribe => crash.on(listener),
  }
}

/** The engine writes a new log at every start and never removes one. */
function pruneLogs(folder: string): void {
  if (!existsSync(folder)) return
  const files = readdirSync(folder).map((name) => join(folder, name))
  const newestFirst = files.map((file) => ({ file, at: statSync(file).mtimeMs })).sort((a, b) => b.at - a.at)
  for (const { file } of newestFirst.slice(KEPT_LOGS)) rmSync(file, { force: true })
}
