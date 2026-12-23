import { statfs } from 'node:fs/promises'
import type { BrowserWindow } from 'electron'
import type { EngineAdapter, EngineConfig, EngineService, FinishedRecording, Log, Unsubscribe } from '../contracts'
import type { AudioSettings, CaptureWarning, EngineStats, EngineStatus, MicAudio, Rect, SceneCollection } from '@shared/types'
import { estimateBytes, type Quality } from '@shared/bitrate'
import { DISK_LOW_BYTES, DISK_STOP_BYTES } from '@shared/constants'
import { AppError } from '@shared/errors'
import { Emitter } from '../emitter'

const MAX_CRASHES = 3
const CRASH_WINDOW_MS = 60_000
const MIN_BUFFER_MS = 1_000
const STOP_LIMIT_MS = 3_000
const SHUTDOWN_LIMIT_MS = 10_000

const LOOK_EVERY_MS = 2_000
const DISK_EVERY_MS = 10_000
/** How long a person may have to wait for a slow drive to say how much space is left */
const DISK_ANSWER_MS = 1_000
/** Once shown, 'disk_low' stays until there is clearly more space again. */
const DISK_CLEAR = 1.05
const LOSS_SPAN_MS = 20_000
const LOSS_LIMIT = 0.05
const CALM_MS = 60_000
const SILENT_MS = 60_000
/** With noise removal or a gate, silence only means that nobody has spoken yet, so it gets more time. */
const SILENT_CLEANED_MS = 5 * 60_000

const MESSAGES = {
  missing: 'The recorder is not installed. Reinstall the app, then try again.',
  notRunning: 'The recorder is not running yet. Wait a moment, then try again.',
  folderFailed: 'Your save folder cannot be used. Choose another one in Settings, then try again.',
  restarting: 'The recorder stopped unexpectedly and is starting again. Try again in a moment.',
  gaveUp: 'The recorder stopped several times in a row. Restart it to try again. If it keeps happening, restart your computer.',
  recordingLost: 'The recorder stopped unexpectedly, so your recording ended early and may not have been saved.',
  recordingCutShort: 'Your recording ended early and may not have been saved.',
  clippingOff: 'Clipping is off. Turn it on, then save a clip.',
  tooSoon: 'Clipping only just started. Wait a second, then save again.',
  clippingFailed: 'Clipping could not be turned on. Try again, or restart the recorder.',
  clippingEnded: 'Your clip was saved, but clipping could not start again. Turn it on again.',
  stopClippingFailed: 'Clipping could not be turned off. Try again, or restart the recorder.',
  saveFailed: 'The clip could not be saved. Check that your save folder still exists and has free space.',
  recordingFailed: 'Recording could not start. Try again, or restart the recorder.',
  stopRecordingFailed: 'The recording could not be saved. Check that your save folder still exists and has free space.',
  notRecording: 'Start a recording first. Then you can mark moments in it.',
  noRoomForClip: 'There is not enough free space to save this clip. Free up some space or choose another folder in Settings, then save again.',
  noRoomForRecording: 'There is less than 1 GB of free space where your clips are saved. Free up some space or choose another folder in Settings, then record again.',
  recordingFilledDisk: 'Your disk is almost full, so your recording was stopped and saved. Free up some space before you record again.',
  screenshotFailed: 'The screenshot could not be saved. Check that your save folder still exists and has free space.',
  settingsFailed: 'The recorder could not use your new settings. Try again, or restart the recorder.',
  scenesFailed: 'The recorder could not update your scene. Try again, or restart the recorder.',
  soundFailed: 'The recorder could not change the sound settings. Try again, or restart the recorder.',
  optionsFailed: 'The list of screens, windows and devices could not be loaded. Try again.',
  previewFailed: 'The live preview could not be shown. Try again.',
  closing: 'The recorder is shutting down.',
} as const

const IDLE = { clipping: false, bufferStartedAt: null, recording: false, recordingStartedAt: null, markers: 0 }

/** The time between one engine start and its end. Calls in progress fail as soon as it ends. */
interface Run {
  ended: AppError | null
  end(error: AppError): void
  untilEnd: Promise<never>
}

function createRun(): Run {
  let reject!: (error: AppError) => void
  const untilEnd = new Promise<never>((_, fail) => (reject = fail))
  untilEnd.catch(() => undefined)
  const run: Run = {
    ended: null,
    untilEnd,
    end(error) {
      run.ended ??= error
      reject(error)
    },
  }
  return run
}

type Enqueue = <T>(task: () => Promise<T>, first?: boolean) => Promise<T>

/** Runs one task at a time. `first` jumps ahead of everything still waiting. */
function createQueue(): Enqueue {
  const waiting: (() => Promise<void>)[] = []
  let busy = false
  async function drain(): Promise<void> {
    if (busy) return
    busy = true
    for (let job = waiting.shift(); job; job = waiting.shift()) await job()
    busy = false
  }
  return (task, first = false) =>
    new Promise((resolve, reject) => {
      const job = (): Promise<void> => task().then(resolve, reject)
      if (first) waiting.unshift(job)
      else waiting.push(job)
      void drain()
    })
}

/** While a call is still waiting its turn, newer calls replace its value instead of queueing up. */
function latestOnly<T>(enqueue: Enqueue, task: (value: T) => Promise<void>): (value: T) => Promise<void> {
  let waiting: { value: T; done: Promise<void> } | null = null
  return (value) => {
    if (waiting) {
      waiting.value = value
      return waiting.done
    }
    const mine = { value, done: Promise.resolve() }
    waiting = mine
    mine.done = enqueue(async () => {
      waiting = null
      await task(mine.value)
    })
    return mine.done
  }
}

/** Null when the answer takes longer than this. */
async function within<T>(limitMs: number, answer: Promise<T>): Promise<T | null> {
  let timer: NodeJS.Timeout | undefined
  const late = new Promise<null>((resolve) => (timer = setTimeout(resolve, limitMs, null)))
  try {
    return await Promise.race([answer, late])
  } finally {
    clearTimeout(timer)
  }
}

async function freeOnDisk(folder: string): Promise<number | null> {
  try {
    const { bavail, bsize } = await statfs(folder)
    return bavail * bsize
  } catch {
    return null
  }
}

/** The engine only tells how much was lost since it began counting. This works out whether a lot was lost lately. */
function createLossMeter() {
  let begunAt = Date.now()
  /** `lost`: how many ms of pictures were lost since `begunAt` */
  let samples: { at: number; lost: number }[] = []
  let badAt = -Infinity

  function begin(at: number): void {
    begunAt = at
    samples = [{ at, lost: 0 }]
  }

  return {
    begin,
    add(now: number, percent: number): void {
      const last = samples.at(-1)
      let lost = (percent / 100) * (now - begunAt)
      if (last && lost < last.lost / 2) {
        // Less than before, so the engine has begun counting again.
        begin(last.at)
        lost = (percent / 100) * (now - last.at)
      }
      samples = [...samples.filter(({ at }) => now - at <= LOSS_SPAN_MS + LOOK_EVERY_MS), { at: now, lost }]
      const first = samples[0]!
      const span = now - first.at
      if (span >= LOSS_SPAN_MS && (lost - first.lost) / span > LOSS_LIMIT) badAt = now
    },
    isStruggling: (now: number): boolean => now - badAt < CALM_MS,
  }
}

/** Half of what is asked for, because some encoders write less while the picture stands still. The others promise nothing. */
function fewestBytes(quality: Quality, seconds: number): number {
  return estimateBytes({ ...quality, videoKbps: quality.rateControl === 'cbr' ? quality.videoKbps / 2 : 0 }, seconds)
}

const outputOf = ({ width, height, fps, codec, rateControl, videoKbps }: Quality): EngineStatus['output'] =>
  ({ width, height, fps, codec, videoKbps: rateControl === 'quality' ? null : videoKbps })

/** Null when nothing can be heard from it by choice. */
const openMic = ({ deviceId, muted, volume }: MicAudio): string | null => (muted || volume === 0 ? null : (deviceId ?? 'default'))

interface Preview {
  window: BrowserWindow
  area: Rect
}

type Phase =
  | 'idle' // no engine: never started, stopped, or between a crash and the restart
  | 'starting'
  | 'running'
  | 'stopping'

export function createEngineService(options: {
  adapter: EngineAdapter
  config: () => EngineConfig
  log: Log
  /** Free bytes on the drive this folder is on, or null when it cannot be read. Replaced in tests */
  freeSpace?: (folder: string) => Promise<number | null>
}): EngineService {
  const { adapter, log, freeSpace = freeOnDisk } = options
  const statusChanged = new Emitter<[EngineStatus]>()
  const statsRead = new Emitter<[EngineStats]>()
  const recordingEnded = new Emitter<[FinishedRecording, string]>()
  const enqueue = createQueue()

  let phase: Phase = 'idle'
  let run = createRun()
  let crashTimes: number[] = []
  let closing: Promise<void> | null = null
  let closedForGood = false
  /** What the person asked for, which a crash does not change */
  let wantClipping = false
  let previewWanted: Preview | null = null
  /** Settings changed during a recording and still have to be applied */
  let configWaiting = false
  let recordingLost = false
  /** What the engine works with now, or did when it last ran */
  let used: EngineConfig | null = null
  /** Null while there is no recording to mark moments in */
  let markers: number[] | null = null
  let status: EngineStatus = {
    state: adapter.isInstalled() ? 'stopped' : 'missing',
    error: null, ...IDLE, encoder: null, output: null, warnings: [], isFake: adapter.isFake,
  }

  function update(patch: Partial<EngineStatus>): void {
    const next = { ...status, ...patch }
    next.output = next.state === 'ready' && used ? outputOf(used.quality) : null
    next.warnings = warningsFor(next)
    if (JSON.stringify(next) === JSON.stringify(status)) return
    status = next
    tell(statusChanged, next)
    keepLooking()
  }

  function tell<Args extends unknown[]>(news: Emitter<Args>, ...args: Args): void {
    try {
      news.emit(...args)
    } catch (error) {
      log('engine', 'A listener failed', error)
    }
  }

  /** Calls the adapter, but stops waiting if the engine dies meanwhile. */
  async function call<T>(task: () => Promise<T>): Promise<T> {
    const current = run
    if (current.ended) throw current.ended
    const value = await Promise.race([task(), current.untilEnd])
    if (current.ended) throw current.ended
    return value
  }

  /** Like call(), with failures turned into something a person can act on. */
  async function attempt<T>(code: string, message: string, task: () => Promise<T>): Promise<T> {
    try {
      return await call(task)
    } catch (error) {
      throw explain(error, code, message)
    }
  }

  function explain(error: unknown, code: string, message: string): AppError {
    if (error instanceof AppError) return error
    log('engine', message, error)
    return new AppError(code, message)
  }

  /** Preparing the config creates the save folder, which fails when its drive is gone or read-only. */
  function readConfig(): EngineConfig {
    try {
      return options.config()
    } catch (error) {
      throw explain(error, 'save_folder', MESSAGES.folderFailed)
    }
  }

  function ensureInstalled(): void {
    if (adapter.isInstalled()) return
    if (phase === 'idle') update({ state: 'missing' })
    throw new AppError('engine_missing', MESSAGES.missing)
  }

  function ensureRunning(): void {
    if (phase === 'running') return
    ensureInstalled()
    if (status.state === 'crashed') throw new AppError('engine_crashed', MESSAGES.gaveUp)
    throw new AppError('engine_not_running', MESSAGES.notRunning)
  }

  async function startBuffer(): Promise<void> {
    const { encoder } = await attempt('clipping_failed', MESSAGES.clippingFailed, () => adapter.startBuffer())
    if (!status.recording) losses.begin(Date.now())
    update({ encoder, clipping: true, bufferStartedAt: Date.now() })
  }

  function use(config: EngineConfig): void {
    if (config.saveFolder !== used?.saveFolder) forgetDisk()
    if (!used || openMic(config.audio.mic) !== openMic(used.audio.mic)) {
      micHeard = false
      micQuietSince = Date.now()
    }
    used = config
  }

  /* ---------- Watching over the capture ---------- */

  const losses = createLossMeter()
  const statsListeners = new Set<Unsubscribe>()
  let lookTimer: NodeJS.Timeout | undefined
  /** The run whose answer about statistics is still on its way */
  let statsAsked: Run | null = null
  let statsFailed = false

  let diskFree: number | null = null
  let diskLow = false
  let diskCheckedAt = -Infinity
  let diskAsked: { folder: string; answer: Promise<number | null> } | null = null
  let endingRecording = false

  let micHeard = false
  let micQuietSince = Date.now()

  // Levels arrive only when they change, and are 0 below -60 dB.
  adapter.onLevels(({ mic }) => {
    if (mic > 0) micHeard = true
  })

  function warningsFor({ state, clipping, recording }: EngineStatus): CaptureWarning[] {
    if (state !== 'ready' || !(clipping || recording)) return []
    const now = Date.now()
    return [
      ...(diskLow ? (['disk_low'] as const) : []),
      ...(losses.isStruggling(now) ? (['struggling'] as const) : []),
      ...(isMicSilent(now) ? (['mic_silent'] as const) : []),
    ]
  }

  function isMicSilent(now: number): boolean {
    const mic = used?.audio.mic
    // One sound proves that it works. After that, silence is someone who says nothing.
    if (!mic || !openMic(mic) || micHeard) return false
    return now - micQuietSince >= (mic.noiseSuppression || mic.gateDb !== null ? SILENT_CLEANED_MS : SILENT_MS)
  }

  /** Runs only while there is something to watch over, or someone to tell. */
  function keepLooking(): void {
    const needed = status.state === 'ready' && (status.clipping || status.recording || statsListeners.size > 0)
    if (needed === !!lookTimer) return
    if (needed) {
      lookTimer = setInterval(look, LOOK_EVERY_MS)
      look()
    } else {
      clearInterval(lookTimer)
      lookTimer = undefined
      forgetDisk()
    }
  }

  /** Never waits in the queue, so nothing here can hold up a clip. */
  function look(): void {
    if (phase !== 'running') return
    if (Date.now() - diskCheckedAt >= DISK_EVERY_MS) void checkDisk()
    if (statsListeners.size) void readStats()
    update({})
  }

  async function readStats(): Promise<void> {
    const current = run
    if (statsAsked === current) return
    statsAsked = current
    try {
      const stats = await adapter.stats()
      if (!stats || current.ended || current !== run || phase !== 'running') return
      statsFailed = false
      if (status.clipping || status.recording) losses.add(Date.now(), stats.renderLostPercent + stats.encodeLostPercent)
      tell(statsRead, { ...stats, diskFreeBytes: diskFree })
      update({})
    } catch (error) {
      if (!statsFailed && !current.ended) log('engine', 'The statistics could not be read', error)
      statsFailed = true
    } finally {
      if (statsAsked === current) statsAsked = null
    }
  }

  function forgetDisk(): void {
    diskFree = null
    diskLow = false
    diskCheckedAt = -Infinity
  }

  /** One question at a time: a drive that does not answer would otherwise block all other work with files. */
  function askFreeSpace(folder: string): Promise<number | null> {
    if (diskAsked?.folder === folder) return diskAsked.answer
    const asked = { folder, answer: freeSpace(folder).catch(() => null) }
    diskAsked = asked
    void asked.answer.then(() => {
      if (diskAsked === asked) diskAsked = null
    })
    return asked.answer
  }

  async function checkDisk(): Promise<number | null> {
    if (!used) return null
    const { saveFolder } = used
    diskCheckedAt = Date.now()
    const free = await askFreeSpace(saveFolder)
    if (saveFolder !== used.saveFolder) return null
    diskFree = free
    diskLow = free !== null && free < DISK_LOW_BYTES * (diskLow ? DISK_CLEAR : 1)
    update({})
    if (free !== null && free < DISK_STOP_BYTES && status.recording && phase === 'running') endFullRecording()
    return free
  }

  /** Finishes the recording while there is still room for the end of its file. */
  function endFullRecording(): void {
    if (endingRecording) return
    endingRecording = true
    const task = async (): Promise<void> => {
      if (phase === 'running' && status.recording) tell(recordingEnded, await finishRecording(), MESSAGES.recordingFilledDisk)
    }
    enqueue(task, true)
      .catch((error: AppError) => {
        if (!run.ended) update({ error: error.message })
      })
      .finally(() => (endingRecording = false))
  }

  /* ---------- Starting, stopping and crashes ---------- */

  /** Resolves within the limit whatever the task does; false when time ran out. */
  async function settlesWithin(limitMs: number, task: () => Promise<unknown>): Promise<boolean> {
    let timer: NodeJS.Timeout | undefined
    const settled = Promise.resolve().then(task).then(
      () => true,
      (error) => (log('engine', 'Stopping the engine reported a problem', error), true),
    )
    const timeUp = new Promise<boolean>((resolve) => (timer = setTimeout(resolve, limitMs, false)))
    const inTime = await Promise.race([settled, timeUp])
    clearTimeout(timer)
    return inTime
  }

  async function stopAdapter(): Promise<void> {
    const inTime = await settlesWithin(STOP_LIMIT_MS, () => adapter.stop())
    if (!inTime) log('engine', 'The engine did not stop in time')
  }

  /** Counts a crash and says whether to stop trying. */
  function isOneCrashTooMany(): boolean {
    const now = Date.now()
    crashTimes = [...crashTimes.filter((time) => now - time < CRASH_WINDOW_MS), now]
    return crashTimes.length >= MAX_CRASHES
  }

  function giveUp(): AppError {
    const message = recordingLost ? `${MESSAGES.gaveUp} ${MESSAGES.recordingCutShort}` : MESSAGES.gaveUp
    update({ ...IDLE, state: 'crashed', error: message })
    return new AppError('engine_crashed', MESSAGES.gaveUp)
  }

  /** Starts the engine and puts back clipping and the preview. Tries again after a crash until there were too many. */
  async function bringUp(): Promise<void> {
    for (;;) {
      if (closing || closedForGood) throw new AppError('engine_closing', MESSAGES.closing)
      const notice = recordingLost ? MESSAGES.recordingLost : null
      phase = 'starting'
      run = createRun()
      update({ ...IDLE, state: 'starting', error: notice })
      try {
        const config = readConfig()
        const { encoder } = await call(() => adapter.start(config))
        use(config)
        micQuietSince = Date.now()
        configWaiting = false
        const problem = await restore()
        phase = 'running'
        update({ state: 'ready', encoder, error: problem ?? notice })
        return
      } catch (error) {
        log('engine', 'The engine did not start', error)
        phase = 'idle'
        await stopAdapter()
        // The adapter explained what is wrong (a missing permission, say), so trying again would not help.
        if (error instanceof AppError && !run.ended) {
          update({ ...IDLE, state: 'stopped', error: error.message })
          throw error
        }
        if (isOneCrashTooMany()) throw giveUp()
      }
    }
  }

  /** Returns a problem to show, or null. Throws only when the engine died. */
  async function restore(): Promise<string | null> {
    let problem: string | null = null
    if (wantClipping) {
      try {
        await startBuffer()
      } catch (error) {
        if (run.ended) throw run.ended
        wantClipping = false
        problem = (error as AppError).message
      }
    }
    if (previewWanted) await renderPreview().catch((error) => log('engine', 'The preview did not come back', error))
    if (run.ended) throw run.ended
    return problem
  }

  /** Finishes a recording, then stops everything. */
  async function takeDown(): Promise<void> {
    if (phase === 'running') {
      phase = 'stopping'
      if (status.recording) await call(() => adapter.stopRecording()).catch((error) => log('engine', MESSAGES.stopRecordingFailed, error))
      if (status.clipping) await call(() => adapter.stopBuffer()).catch((error) => log('engine', MESSAGES.stopClippingFailed, error))
    }
    await stopAdapter()
    phase = 'idle'
  }

  function handleCrash(reason: string): void {
    if (phase === 'idle') return
    log('engine', 'The engine crashed', reason)
    if (phase !== 'running') {
      // The task that is starting or stopping the engine notices that the run ended and deals with it.
      run.end(new AppError('engine_crashed', MESSAGES.restarting))
      return
    }
    phase = 'idle'
    recordingLost ||= status.recording
    const tooMany = isOneCrashTooMany()
    run.end(new AppError('engine_crashed', tooMany ? MESSAGES.gaveUp : MESSAGES.restarting))
    if (closing) return
    if (tooMany) {
      giveUp()
      void enqueue(stopAdapter, true)
      return
    }
    update({ ...IDLE, state: 'starting', error: recordingLost ? MESSAGES.recordingLost : null })
    enqueue(async () => {
      await stopAdapter()
      await bringUp()
    }, true).catch((error) => log('engine', 'The engine did not come back after a crash', error))
  }

  adapter.onCrash(handleCrash)

  async function begin(): Promise<EngineStatus> {
    crashTimes = []
    recordingLost = false
    await bringUp()
    return status
  }

  async function shutDownWithinLimit(): Promise<void> {
    const down = enqueue(takeDown)
    if (!(await settlesWithin(SHUTDOWN_LIMIT_MS, () => down))) {
      log('engine', 'Shutting down took too long, so the engine is being stopped at once')
      // Every call in progress fails now, which lets the queue reach takeDown. Only stopAdapter is left, and it has its own limit.
      run.end(new AppError('engine_closing', MESSAGES.closing))
      await down
    }
    wantClipping = false
    previewWanted = null
    configWaiting = false
    recordingLost = false
    if (status.state !== 'missing') update({ ...IDLE, state: 'stopped', error: null })
  }

  /* ---------- Settings, scenes and preview ---------- */

  async function applyConfig(): Promise<void> {
    if (phase !== 'running') return ensureInstalled()
    // Resolves now rather than when the recording ends, so that changing a setting never appears stuck.
    if (status.recording) {
      configWaiting = true
      return
    }
    configWaiting = false
    const wasClipping = status.clipping
    try {
      if (wasClipping) await attempt('settings_failed', MESSAGES.settingsFailed, () => adapter.stopBuffer())
      let problem: unknown
      await attempt('settings_failed', MESSAGES.settingsFailed, async () => {
        const config = readConfig()
        const { encoder } = await adapter.configure(config)
        use(config)
        update({ encoder })
      }).catch((error) => (problem = error))
      // Clipping goes on with the old settings if the new ones were refused.
      if (wasClipping) await startBuffer()
      if (problem) throw problem
      update({ error: null })
    } catch (error) {
      const known = explain(error, 'settings_failed', MESSAGES.settingsFailed)
      if (!run.ended) update({ error: known.message })
      throw known
    }
  }

  const reconfigure = latestOnly<void>(enqueue, applyConfig)

  /** When the engine is not running there is nothing to change: starting it reads the newest settings. */
  const applyScenes = latestOnly<SceneCollection>(enqueue, async (collection) => {
    if (phase !== 'running') return ensureInstalled()
    await attempt('scenes_failed', MESSAGES.scenesFailed, () => adapter.applyScenes(collection))
  })

  const applyAudio = latestOnly<AudioSettings>(enqueue, async (audio) => {
    if (phase !== 'running') return ensureInstalled()
    await attempt('audio_failed', MESSAGES.soundFailed, () => adapter.applyAudio(audio))
    use({ ...used!, audio })
    update({})
  })

  async function renderPreview(): Promise<void> {
    if (previewWanted && !previewWanted.window.isDestroyed()) {
      const { window, area } = previewWanted
      await call(() => adapter.showPreview(window, area))
    } else {
      previewWanted = null
      await call(() => adapter.hidePreview())
    }
  }

  // Showing and hiding share one slot, so the last request always wins.
  const applyPreview = latestOnly<Preview | null>(enqueue, async (wanted) => {
    previewWanted = wanted
    if (phase !== 'running' && !wanted) return
    ensureRunning()
    await attempt('preview_failed', MESSAGES.previewFailed, renderPreview)
  })

  /* ---------- Clipping and recording ---------- */

  async function setClipping(on: boolean): Promise<EngineStatus> {
    if (!on && phase !== 'running') {
      ensureInstalled()
      wantClipping = false
      return status
    }
    ensureRunning()
    if (on === status.clipping) return status
    wantClipping = on
    try {
      if (on) {
        await startBuffer()
        update({ error: null })
      } else {
        await attempt('clipping_failed', MESSAGES.stopClippingFailed, () => adapter.stopBuffer())
        update({ clipping: false, bufferStartedAt: null })
      }
    } catch (error) {
      if (!run.ended) wantClipping = status.clipping
      throw error
    }
    return status
  }

  async function saveClip(startFresh: boolean): Promise<string> {
    ensureRunning()
    if (!status.clipping || status.bufferStartedAt === null) throw new AppError('clipping_off', MESSAGES.clippingOff)
    const keptMs = Date.now() - status.bufferStartedAt
    if (keptMs < MIN_BUFFER_MS) throw new AppError('clip_too_short', MESSAGES.tooSoon)
    if (diskFree !== null && diskFree < DISK_STOP_BYTES) await ensureRoomForClip(keptMs / 1000)
    let path: string
    try {
      path = await attempt('save_failed', MESSAGES.saveFailed, () => adapter.saveBuffer())
    } catch (error) {
      // A clip that could not be written usually ends the buffer too, and the adapter begins a new, empty one.
      if (status.clipping && !run.ended) update({ bufferStartedAt: Date.now() })
      throw error
    }
    if (startFresh) await emptyBuffer()
    return path
  }

  /** Saying no before trying keeps the buffer, so the clip can still be saved once there is space. */
  async function ensureRoomForClip(keptSec: number): Promise<void> {
    const { quality, clipLengthSec } = used!
    const free = await within(DISK_ANSWER_MS, checkDisk())
    if (free !== null && free < fewestBytes(quality, Math.min(keptSec, clipLengthSec))) throw new AppError('disk_full', MESSAGES.noRoomForClip)
  }

  /** Never throws: the clip before it is safely on the disk, and that is what counts. */
  async function emptyBuffer(): Promise<void> {
    await call(() => adapter.stopBuffer()).catch((error) => log('engine', MESSAGES.stopClippingFailed, error))
    await startBuffer().catch(() => {
      if (run.ended) return
      wantClipping = false
      update({ clipping: false, bufferStartedAt: null, error: MESSAGES.clippingEnded })
    })
  }

  async function finishRecording(): Promise<FinishedRecording> {
    const marked = markers ?? []
    markers = null
    try {
      const path = await attempt('recording_failed', MESSAGES.stopRecordingFailed, () => adapter.stopRecording())
      return { path, markers: marked }
    } finally {
      if (!run.ended) {
        update({ recording: false, recordingStartedAt: null, markers: 0 })
        if (configWaiting) reconfigure().catch((error) => log('engine', MESSAGES.settingsFailed, error))
      }
    }
  }

  function addMarker(): number {
    if (!markers || status.recordingStartedAt === null) throw new AppError('not_recording', MESSAGES.notRecording)
    markers.push(Date.now() - status.recordingStartedAt)
    update({ markers: markers.length })
    return markers.length
  }

  async function setRecording(on: boolean): Promise<FinishedRecording | null> {
    if (!on && !status.recording) {
      ensureInstalled()
      return null
    }
    ensureRunning()
    if (!on) return finishRecording()
    if (status.recording) return null
    const free = await within(DISK_ANSWER_MS, checkDisk())
    if (free !== null && free < DISK_STOP_BYTES) throw new AppError('disk_full', MESSAGES.noRoomForRecording)
    await attempt('recording_failed', MESSAGES.recordingFailed, () => adapter.startRecording())
    recordingLost = false
    markers = []
    if (!status.clipping) losses.begin(Date.now())
    update({ recording: true, recordingStartedAt: Date.now(), error: null })
    return null
  }

  return {
    status: () => status,
    onStatus: statusChanged.on,
    onLevels: (listener) => adapter.onLevels(listener),
    onStats(listener) {
      const stop = statsRead.on(listener)
      statsListeners.add(stop)
      keepLooking()
      return () => {
        stop()
        statsListeners.delete(stop)
        keepLooking()
      }
    },
    onRecordingEnded: recordingEnded.on,
    start: () =>
      enqueue(async () => {
        if (phase === 'running') return status
        ensureInstalled()
        return begin()
      }),
    restart: () =>
      enqueue(async () => {
        ensureInstalled()
        await takeDown()
        return begin()
      }),
    shutdown({ forGood = false } = {}) {
      // While the app quits, its window may still ask for something that would otherwise start the engine once more.
      closedForGood ||= forGood
      return (closing ??= shutDownWithinLimit().finally(() => (closing = null)))
    },
    setClipping: (on) => enqueue(() => setClipping(on)),
    saveClip: ({ startFresh = false } = {}) => enqueue(() => saveClip(startFresh)),
    setRecording: (on) => enqueue(() => setRecording(on)),
    addMarker,
    screenshot: () =>
      enqueue(async () => {
        ensureRunning()
        return attempt('screenshot_failed', MESSAGES.screenshotFailed, () => adapter.screenshot())
      }),
    captureOptions: () =>
      enqueue(async () => {
        ensureRunning()
        return attempt('options_failed', MESSAGES.optionsFailed, () => adapter.captureOptions())
      }),
    reconfigure: () => reconfigure(),
    applyScenes,
    applyAudio,
    showPreview: (window, area) => applyPreview({ window, area }),
    hidePreview: () => applyPreview(null),
  }
}
