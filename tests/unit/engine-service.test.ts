import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { BrowserWindow } from 'electron'
import type { EngineAdapter, EngineConfig, FinishedRecording } from '../../src/main/contracts'
import { Emitter } from '../../src/main/emitter'
import { createEngineService } from '../../src/main/engine/service'
import { chooseQuality, estimateBytes, type Quality } from '@shared/bitrate'
import { DISK_LOW_BYTES, DISK_STOP_BYTES, MIB } from '@shared/constants'
import { defaultAudio } from '@shared/defaults'
import { AppError } from '@shared/errors'
import type { AudioLevels, AudioSettings, EngineStats, EngineStatus, MicAudio, SceneCollection } from '@shared/types'

const PLENTY = 100 * 1024 * MIB
const QUALITY = chooseQuality({ mode: 'high', clipLengthSec: 30, limit: 'standard', fps: 60 })
const never = (): Promise<never> => new Promise(() => undefined)
const code = (expected: string) => expect.objectContaining({ name: 'AppError', code: expected })

/** Throws like a real engine would if the service ever calls it in the wrong order or at the same time. */
class ScriptedAdapter implements EngineAdapter {
  readonly isFake = true
  installed = true
  calls: string[] = []
  configs: EngineConfig[] = []
  encoder = 'Test encoder'
  scenes: string[] = []
  running = false
  buffering = false
  recording = false
  saves = 0
  private busy = false
  /** Replaces what a method does, once per entry */
  script: Partial<Record<string, (() => unknown)[]>> = {}
  readonly crashed = new Emitter<[string]>()
  readonly levels = new Emitter<[AudioLevels]>()
  /** Unlike everything else, this may be asked at any moment, also during another call */
  stats = vi.fn(async (): Promise<Omit<EngineStats, 'diskFreeBytes'> | null> => ({
    fps: 60, cpuPercent: 3, memoryMb: 400, renderLostPercent: 0, encodeLostPercent: 0,
  }))

  crash(): void {
    this.running = this.buffering = this.recording = this.busy = false
    this.crashed.emit('killed by the test')
  }

  private async does<T>(name: string, allowed: boolean, effect: () => T): Promise<T> {
    this.calls.push(name)
    if (this.busy) throw new Error(`${name} overlapped another call`)
    if (!allowed) throw new Error(`${name} is not allowed now`)
    this.busy = true
    try {
      const scripted = this.script[name]?.shift()
      if (scripted) await scripted()
      else await new Promise((done) => setTimeout(done, 10))
      return effect()
    } finally {
      this.busy = false
    }
  }

  isInstalled = () => this.installed
  start = (config: EngineConfig) =>
    this.does('start', !this.running, () => {
      this.configs.push(config)
      this.running = true
      return { encoder: this.encoder }
    })
  async stop() {
    this.calls.push('stop')
    this.running = this.buffering = this.recording = this.busy = false
    await this.script['stop']?.shift()?.()
  }
  configure = (config: EngineConfig) =>
    this.does('configure', this.running && !this.buffering && !this.recording, () => (this.configs.push(config), { encoder: this.encoder }))
  startBuffer = () => this.does('startBuffer', this.running && !this.buffering, () => ((this.buffering = true), { encoder: this.encoder }))
  stopBuffer = () => this.does('stopBuffer', this.buffering, () => void (this.buffering = false))
  saveBuffer = () => this.does('saveBuffer', this.buffering, () => `clip-${++this.saves}.mp4`)
  startRecording = () => this.does('startRecording', this.running && !this.recording, () => void (this.recording = true))
  stopRecording = () =>
    this.does('stopRecording', this.recording, () => {
      this.recording = false
      return 'recording.mp4'
    })
  screenshot = () => this.does('screenshot', this.running, () => 'screenshot.png')
  captureOptions = () => this.does('captureOptions', this.running, () => ({}) as never)
  applyScenes = (scenes: SceneCollection) => this.does('applyScenes', this.running, () => void this.scenes.push(scenes.activeSceneId))
  applyAudio = (_: AudioSettings) => this.does('applyAudio', this.running, () => undefined)
  showPreview = () => this.does('showPreview', this.running, () => undefined)
  hidePreview = () => this.does('hidePreview', this.running, () => undefined)
  onLevels = this.levels.on
  onCrash = this.crashed.on
}

function setup(adapter = new ScriptedAdapter()) {
  const settings: EngineConfig = {
    quality: QUALITY, recordingQuality: null, recordingFormat: 'mp4', encoder: 'auto', effort: 'balanced', showCursor: true,
    transition: 'cut', clipLengthSec: 30, saveFolder: 'clips', scenes: { activeSceneId: 'a', scenes: [] }, audio: defaultAudio(),
  }
  const config = vi.fn(() => ({ ...settings }))
  const log = vi.fn()
  const freeSpace = vi.fn(async (_folder: string): Promise<number | null> => PLENTY)
  const service = createEngineService({ adapter, config, log, freeSpace })
  const seen: EngineStatus[] = []
  service.onStatus((status) => seen.push(status))
  return { adapter, service, seen, config, settings, log, freeSpace, setLength: (value: number) => (settings.clipLengthSec = value) }
}

/** Lets scripted calls finish. Rejections are handled at once so that none count as unhandled. */
async function finish<T>(promise: Promise<T>, ms = 100): Promise<T> {
  promise.catch(() => undefined)
  await vi.advanceTimersByTimeAsync(ms)
  return promise
}

async function clipping() {
  const context = setup()
  await finish(context.service.start())
  await finish(context.service.setClipping(true))
  await vi.advanceTimersByTimeAsync(5_000)
  context.adapter.calls = []
  return context
}

beforeEach(() => void vi.useFakeTimers({ now: new Date('2026-12-21T12:00:00Z') }))
afterEach(() => void vi.useRealTimers())

describe('status', () => {
  it('goes from stopped through starting to ready, then to clipping', async () => {
    const { service, seen } = setup()
    expect(service.status()).toEqual({
      state: 'stopped', error: null, clipping: false, bufferStartedAt: null,
      recording: false, recordingStartedAt: null, encoder: null, output: null, warnings: [], markers: 0, isFake: true,
    })
    await finish(service.start())
    await finish(service.setClipping(true))
    expect(seen.map((status) => [status.state, status.clipping])).toEqual([['starting', false], ['ready', false], ['ready', true]])
    expect(service.status()).toMatchObject({ encoder: 'Test encoder', bufferStartedAt: Date.now() - 90 })
    await finish(service.setClipping(false))
    expect(service.status()).toMatchObject({ clipping: false, bufferStartedAt: null })
  })

  it('ignores repeated requests for the state it is already in', async () => {
    const { service, adapter, seen } = await clipping()
    seen.length = 0
    await finish(Promise.all([service.start(), service.setClipping(true), service.setRecording(false)]))
    expect(adapter.calls).toEqual([])
    expect(seen).toEqual([])
  })

  it('keeps working when a status listener throws', async () => {
    const { service } = setup()
    service.onStatus(() => {
      throw new Error('window is gone')
    })
    expect(await finish(service.start())).toMatchObject({ state: 'ready' })
  })

  it('is missing when the engine files are absent, and says so on every call', async () => {
    const adapter = new ScriptedAdapter()
    adapter.installed = false
    const { service } = setup(adapter)
    expect(service.status().state).toBe('missing')
    const attempts = [
      service.start(), service.restart(), service.setClipping(true), service.saveClip(), service.setRecording(true),
      service.screenshot(), service.captureOptions(), service.reconfigure(), service.applyScenes({} as SceneCollection), service.applyAudio({} as AudioSettings),
    ]
    for (const attempt of attempts) await expect(attempt).rejects.toEqual(code('engine_missing'))
    await service.hidePreview()
    await service.shutdown()
    expect(service.status().state).toBe('missing')
    adapter.installed = true
    expect(await finish(service.start())).toMatchObject({ state: 'ready' })
  })

  it('shows what the adapter explained, without trying again', async () => {
    const { service, adapter } = setup()
    adapter.script['start'] = [() => Promise.reject(new AppError('no_permission', 'Allow screen recording first.'))]
    await expect(finish(service.start())).rejects.toEqual(code('no_permission'))
    expect(service.status()).toMatchObject({ state: 'stopped', error: 'Allow screen recording first.' })
    expect(adapter.calls).toEqual(['start', 'stop'])
    expect(await finish(service.start())).toMatchObject({ state: 'ready', error: null })
  })

  it('points at the save folder when the config cannot be prepared', async () => {
    const { service, config } = setup()
    config.mockImplementationOnce(() => {
      throw new Error('EACCES')
    })
    await expect(finish(service.start())).rejects.toEqual(code('save_folder'))
    expect(service.status()).toMatchObject({ state: 'stopped', error: expect.stringContaining('save folder') })
  })
})

describe('saving clips', () => {
  it('needs clipping to be on for at least a second', async () => {
    const { service } = setup()
    await expect(finish(service.saveClip())).rejects.toEqual(code('engine_not_running'))
    await finish(service.start())
    await expect(finish(service.saveClip())).rejects.toEqual(code('clipping_off'))
    const early = Promise.all([service.setClipping(true), service.saveClip()])
    await expect(finish(early)).rejects.toEqual(code('clip_too_short'))
    await vi.advanceTimersByTimeAsync(1_000)
    expect(await finish(service.saveClip())).toBe('clip-1.mp4')
  })

  it('saves two clips one after the other when asked twice quickly', async () => {
    const { service } = await clipping()
    expect(await finish(Promise.all([service.saveClip(), service.saveClip()]))).toEqual(['clip-1.mp4', 'clip-2.mp4'])
  })

  it('stays usable after a failed save', async () => {
    const { service, adapter } = await clipping()
    adapter.script['saveBuffer'] = [() => Promise.reject(new Error('ENOSPC'))]
    const before = service.status().bufferStartedAt!
    await vi.advanceTimersByTimeAsync(5_000)
    await expect(finish(service.saveClip())).rejects.toEqual(code('save_failed'))
    expect(service.status()).toMatchObject({ state: 'ready', clipping: true })
    // The buffer began again, so nothing from before the failure can be promised.
    expect(service.status().bufferStartedAt).toBeGreaterThan(before)
    await vi.advanceTimersByTimeAsync(5_000)
    expect(await finish(service.saveClip())).toBe('clip-1.mp4')
  })

  it('never overlaps calls, however fast the clicks', async () => {
    const { service, adapter } = await clipping()
    const clicks = [
      service.saveClip(), service.setClipping(false), service.setClipping(true), service.setRecording(true),
      service.setRecording(true), service.reconfigure(), service.setClipping(false), service.setRecording(false), service.setClipping(true),
    ]
    await finish(Promise.all(clicks), 500)
    expect(service.status()).toMatchObject({ state: 'ready', clipping: true, recording: false })
    expect(adapter).toMatchObject({ buffering: true, recording: false })
  })
})

describe('starting fresh after a clip', () => {
  it('empties the buffer right behind the save, before anything else that is waiting', async () => {
    const { service, adapter, seen } = await clipping()
    seen.length = 0
    const both = Promise.all([service.saveClip({ startFresh: true }), service.screenshot()])
    expect(await finish(both)).toEqual(['clip-1.mp4', 'screenshot.png'])
    expect(adapter.calls).toEqual(['saveBuffer', 'stopBuffer', 'startBuffer', 'screenshot'])
    // Clipping never looks switched off in between.
    expect(seen.map(({ clipping, bufferStartedAt }) => [clipping, bufferStartedAt])).toEqual([[true, Date.now() - 70]])
    // Nothing is left of what the first clip holds.
    await expect(finish(service.saveClip())).rejects.toEqual(code('clip_too_short'))
  })

  it('still returns the clip when the buffer does not start again, and says so', async () => {
    const { service, adapter } = await clipping()
    adapter.script['startBuffer'] = [() => Promise.reject(new Error('encoder is busy'))]
    expect(await finish(service.saveClip({ startFresh: true }))).toBe('clip-1.mp4')
    expect(service.status()).toMatchObject({ clipping: false, bufferStartedAt: null, error: expect.stringContaining('Turn it on again') })
    expect(await finish(service.setClipping(true))).toMatchObject({ clipping: true, error: null })
  })

  it('still returns the clip when the engine crashes on the way, and recovers', async () => {
    const { service, adapter } = await clipping()
    adapter.script['stopBuffer'] = [() => (adapter.crash(), never())]
    expect(await finish(service.saveClip({ startFresh: true }))).toBe('clip-1.mp4')
    expect(service.status()).toMatchObject({ state: 'ready', clipping: true, error: null })
  })

  it('keeps what there was when nothing could be saved', async () => {
    const { service, adapter } = await clipping()
    adapter.script['saveBuffer'] = [() => Promise.reject(new Error('EIO'))]
    await expect(finish(service.saveClip({ startFresh: true }))).rejects.toEqual(code('save_failed'))
    expect(adapter.calls).toEqual(['saveBuffer'])
  })
})

describe('recordings', () => {
  it('come with the moments that were marked, counted from the real beginning', async () => {
    const { service, adapter } = await clipping()
    expect(() => service.addMarker()).toThrow(expect.objectContaining({ code: 'not_recording' }))
    adapter.script['startRecording'] = [() => new Promise((done) => setTimeout(done, 700))]
    await finish(service.setRecording(true), 700)
    await vi.advanceTimersByTimeAsync(3_000)
    expect(service.addMarker()).toBe(1)
    await vi.advanceTimersByTimeAsync(4_500)
    expect(service.addMarker()).toBe(2)
    expect(service.status().markers).toBe(2)

    const ending = service.setRecording(false)
    await vi.advanceTimersByTimeAsync(5)
    // The file ends here, so a moment marked now would lie behind its end.
    expect(() => service.addMarker()).toThrow(expect.objectContaining({ code: 'not_recording' }))
    expect(await finish(ending)).toEqual({ path: 'recording.mp4', markers: [3_000, 7_500] })
    expect(service.status().markers).toBe(0)
    await finish(service.setRecording(true))
    expect(await finish(service.setRecording(false))).toEqual({ path: 'recording.mp4', markers: [] })
  })

  it('forget their moments when the engine crashes', async () => {
    const { service, adapter } = await clipping()
    await finish(service.setRecording(true))
    service.addMarker()
    adapter.crash()
    expect(service.status().markers).toBe(0)
    expect(() => service.addMarker()).toThrow(expect.objectContaining({ code: 'not_recording' }))
  })
})

describe('screenshots', () => {
  it('need only a running engine', async () => {
    const { service, adapter } = setup()
    await expect(service.screenshot()).rejects.toEqual(code('engine_not_running'))
    await finish(service.start())
    expect(await finish(service.screenshot())).toBe('screenshot.png')
    adapter.script['screenshot'] = [() => Promise.reject(new Error('EACCES'))]
    await expect(finish(service.screenshot())).rejects.toEqual(code('screenshot_failed'))
  })
})

describe('what is being written', () => {
  it('is known while the engine runs and follows the settings', async () => {
    const { service, settings } = setup()
    await finish(service.start())
    expect(service.status().output).toEqual({ width: 1920, height: 1080, fps: 60, codec: 'h264', videoKbps: 20_000 })
    settings.quality = { ...QUALITY, codec: 'av1', rateControl: 'quality', width: 2560, height: 1440 }
    await finish(service.reconfigure())
    expect(service.status().output).toEqual({ width: 2560, height: 1440, fps: 60, codec: 'av1', videoKbps: null })
    await finish(service.shutdown())
    expect(service.status().output).toBeNull()
  })
})

describe('statistics', () => {
  it('are read every two seconds, only while someone listens and the engine runs', async () => {
    const { service, adapter, freeSpace } = setup()
    const got: EngineStats[] = []
    const first = service.onStats((stats) => got.push(stats))
    await vi.advanceTimersByTimeAsync(10_000)
    expect(adapter.stats).not.toHaveBeenCalled()
    await finish(service.start(), 10)
    await vi.advanceTimersByTimeAsync(20_000)
    expect(adapter.stats).toHaveBeenCalledTimes(11)
    expect(got.at(-1)).toEqual({ fps: 60, cpuPercent: 3, memoryMb: 400, renderLostPercent: 0, encodeLostPercent: 0, diskFreeBytes: PLENTY })
    expect(freeSpace.mock.calls).toEqual([['clips'], ['clips'], ['clips']])

    const second = service.onStats(() => undefined)
    first()
    first()
    await vi.advanceTimersByTimeAsync(4_000)
    expect(adapter.stats).toHaveBeenCalledTimes(13)
    second()
    await vi.advanceTimersByTimeAsync(60_000)
    expect(adapter.stats).toHaveBeenCalledTimes(13)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('never hold up a clip, however slow or broken they are', async () => {
    const { service, adapter, log } = await clipping()
    const got = vi.fn()
    service.onStats(got)
    adapter.stats.mockImplementationOnce(never)
    await vi.advanceTimersByTimeAsync(4_000)
    const asked = adapter.stats.mock.calls.length
    expect(await finish(service.saveClip(), 10)).toBe('clip-1.mp4')
    await vi.advanceTimersByTimeAsync(20_000)
    // One question at a time.
    expect(adapter.stats).toHaveBeenCalledTimes(asked)

    adapter.crash()
    await vi.advanceTimersByTimeAsync(100)
    got.mockClear()
    log.mockClear()
    adapter.stats.mockRejectedValue(new Error('no numbers'))
    await vi.advanceTimersByTimeAsync(10_000)
    expect(await finish(service.saveClip(), 10)).toBe('clip-2.mp4')
    expect(log).toHaveBeenCalledTimes(1)
    adapter.stats.mockResolvedValue(null)
    await vi.advanceTimersByTimeAsync(4_000)
    expect(got).not.toHaveBeenCalled()
    expect(service.status()).toMatchObject({ state: 'ready', clipping: true, error: null })
  })
})

describe('disk space', () => {
  it('warns when it runs low while capturing, without anyone listening to statistics', async () => {
    const { service, adapter, seen, freeSpace } = setup()
    freeSpace.mockResolvedValue(DISK_LOW_BYTES - 1)
    await finish(service.start())
    adapter.levels.emit({ system: 0, mic: 0.2 })
    await vi.advanceTimersByTimeAsync(30_000)
    expect(service.status().warnings).toEqual([])
    expect(freeSpace).not.toHaveBeenCalled()

    await finish(service.setClipping(true))
    expect(service.status().warnings).toEqual(['disk_low'])
    seen.length = 0
    // Going up and down around the limit does not make it flicker.
    for (const free of [DISK_LOW_BYTES + MIB, DISK_LOW_BYTES - MIB, null, DISK_LOW_BYTES + MIB]) {
      freeSpace.mockResolvedValue(free)
      await vi.advanceTimersByTimeAsync(10_000)
    }
    expect(seen.map(({ warnings }) => warnings)).toEqual([[]])
    freeSpace.mockResolvedValue(DISK_LOW_BYTES - 1)
    await vi.advanceTimersByTimeAsync(10_000)
    expect(service.status().warnings).toEqual(['disk_low'])
    await finish(service.setClipping(false))
    expect(service.status().warnings).toEqual([])
    expect(vi.getTimerCount()).toBe(0)
  })

  it('finishes a recording before the disk is full, once, and hands it over with an explanation', async () => {
    const { service, adapter, freeSpace } = await clipping()
    const ended: [FinishedRecording, string][] = []
    service.onRecordingEnded((recording, reason) => ended.push([recording, reason]))
    await finish(service.setRecording(true))
    await vi.advanceTimersByTimeAsync(1_000)
    service.addMarker()
    adapter.calls = []
    adapter.script['stopRecording'] = [() => new Promise((done) => setTimeout(done, 15_000))]
    freeSpace.mockResolvedValue(DISK_STOP_BYTES - 1)
    await vi.advanceTimersByTimeAsync(40_000)
    expect(adapter.calls).toEqual(['stopRecording'])
    expect(ended).toEqual([[{ path: 'recording.mp4', markers: [expect.closeTo(1_090, -2)] }, expect.stringContaining('almost full')]])
    expect(service.status()).toMatchObject({ recording: false, clipping: true, warnings: ['disk_low'] })
    await expect(finish(service.setRecording(true))).rejects.toEqual(code('disk_full'))
    expect(await finish(service.setRecording(false))).toBeNull()
  })

  it('says when that recording could not be finished', async () => {
    const { service, adapter, freeSpace } = await clipping()
    const ended = vi.fn()
    service.onRecordingEnded(ended)
    await finish(service.setRecording(true))
    adapter.script['stopRecording'] = [() => Promise.reject(new Error('ENOSPC'))]
    freeSpace.mockResolvedValue(0)
    await vi.advanceTimersByTimeAsync(12_000)
    expect(ended).not.toHaveBeenCalled()
    expect(service.status()).toMatchObject({ recording: false, error: expect.stringContaining('could not be saved') })
  })

  it('refuses a clip only when it cannot fit, and then keeps the buffer', async () => {
    const { service, adapter, settings, freeSpace } = await clipping()
    await vi.advanceTimersByTimeAsync(60_000)
    freeSpace.mockResolvedValue(estimateBytes(QUALITY, 30))
    await vi.advanceTimersByTimeAsync(10_000)
    expect(await finish(service.saveClip())).toBe('clip-1.mp4')
    freeSpace.mockResolvedValue(estimateBytes(QUALITY, 30) / 4)
    const before = service.status().bufferStartedAt
    adapter.calls = []
    await expect(finish(service.saveClip())).rejects.toEqual(code('disk_full'))
    expect(adapter.calls).toEqual([])
    expect(service.status().bufferStartedAt).toBe(before)
    // Space was made meanwhile: that counts at once.
    freeSpace.mockResolvedValue(PLENTY)
    expect(await finish(service.saveClip())).toBe('clip-2.mp4')

    // Nobody can say how large these become.
    settings.quality = { ...QUALITY, rateControl: 'quality' } satisfies Quality
    await finish(service.reconfigure())
    freeSpace.mockResolvedValue(5 * MIB)
    await vi.advanceTimersByTimeAsync(30_000)
    expect(await finish(service.saveClip())).toBe('clip-3.mp4')
  })

  it('is read from the real drive unless told otherwise', async () => {
    vi.useRealTimers()
    const context = setup()
    const freeAt = async (saveFolder: string): Promise<number | null> => {
      const service = createEngineService({ adapter: new ScriptedAdapter(), log: vi.fn(), config: () => ({ ...context.settings, saveFolder }) })
      const got: EngineStats[] = []
      service.onStats((stats) => got.push(stats))
      await service.start()
      await vi.waitFor(() => expect(got).toHaveLength(2), 5_000)
      await service.shutdown()
      return got[1]!.diskFreeBytes
    }
    const [here, nowhere] = await Promise.all([freeAt(tmpdir()), freeAt(join(tmpdir(), 'no', 'such', 'folder'))])
    expect(here).toBeGreaterThan(0)
    expect(nowhere).toBeNull()
  })

  it('is asked once at a time, and a drive that does not answer stops nothing', async () => {
    const { service, freeSpace } = await clipping()
    freeSpace.mockImplementation(never)
    await vi.advanceTimersByTimeAsync(60_000)
    expect(freeSpace).toHaveBeenCalledTimes(2)
    expect(await finish(service.saveClip(), 10)).toBe('clip-1.mp4')
    await finish(service.setRecording(true), 1_010)
    expect(service.status().recording).toBe(true)
  })

  it('is looked up for the new folder after it changed', async () => {
    const { service, settings, freeSpace } = await clipping()
    freeSpace.mockImplementation(async (folder) => (folder === 'clips' ? 0 : PLENTY))
    await vi.advanceTimersByTimeAsync(10_000)
    expect(service.status().warnings).toEqual(['disk_low'])
    settings.saveFolder = 'other'
    await finish(service.reconfigure())
    expect(service.status().warnings).toEqual([])
    await vi.advanceTimersByTimeAsync(10_000)
    expect(freeSpace).toHaveBeenLastCalledWith('other')
    expect(service.status().warnings).toEqual([])
  })
})

describe('a computer that cannot keep up', () => {
  /** Counts like the engine: a share of all pictures since the beginning. Returns how to change what is lost from now on */
  async function losing() {
    const context = await clipping()
    const { adapter, service } = context
    let lost = 0
    let rate = 0
    let begunAt = service.status().bufferStartedAt!
    let countedAt = begunAt
    const count = (): void => {
      lost += rate * (Date.now() - countedAt)
      countedAt = Date.now()
    }
    adapter.stats.mockImplementation(async () => {
      count()
      const percent = (lost / Math.max(1, Date.now() - begunAt)) * 100
      return { fps: 60, cpuPercent: 3, memoryMb: 400, renderLostPercent: percent / 2, encodeLostPercent: percent / 2 }
    })
    service.onStats(() => undefined)
    context.seen.length = 0
    return {
      ...context,
      lose: (share: number) => (count(), (rate = share)),
      countAgain: () => ((lost = 0), (begunAt = countedAt = Date.now())),
      struggling: () => service.status().warnings.includes('struggling'),
    }
  }
  const minutes = (count: number): Promise<unknown> => vi.advanceTimersByTimeAsync(count * 60_000)

  it('is noticed after an hour without trouble, and forgotten after a calm minute', async () => {
    const { lose, struggling, seen, adapter } = await losing()
    adapter.levels.emit({ system: 0, mic: 0.2 })
    await minutes(60)
    expect(struggling()).toBe(false)
    lose(0.2)
    await vi.advanceTimersByTimeAsync(20_000)
    expect(struggling()).toBe(true)
    lose(0)
    await vi.advanceTimersByTimeAsync(55_000)
    expect(struggling()).toBe(true)
    await vi.advanceTimersByTimeAsync(30_000)
    expect(struggling()).toBe(false)
    expect(seen).toHaveLength(2)
  })

  it('is not suspected because of a hiccup or a few lost pictures', async () => {
    const { lose, struggling } = await losing()
    lose(0.04)
    await minutes(3)
    lose(0)
    await minutes(3)
    lose(0.3)
    await vi.advanceTimersByTimeAsync(2_000)
    lose(0)
    await minutes(1)
    expect(struggling()).toBe(false)
  })

  it('is noticed as well when the engine begins counting again', async () => {
    const { lose, struggling, countAgain, service } = await losing()
    lose(0.03)
    await minutes(10)
    await finish(service.saveClip({ startFresh: true }))
    countAgain()
    await minutes(1)
    expect(struggling()).toBe(false)
    lose(0.5)
    await vi.advanceTimersByTimeAsync(20_000)
    expect(struggling()).toBe(true)
  })
})

describe('a silent microphone', () => {
  const plainMic: Partial<MicAudio> = { noiseSuppression: false, gateDb: null }
  async function withMic(mic: Partial<MicAudio>) {
    const context = setup()
    const audio = (changes: Partial<MicAudio>): AudioSettings => ({ ...defaultAudio(), mic: { ...defaultAudio().mic, ...mic, ...changes } })
    context.settings.audio = audio({})
    await finish(context.service.start())
    await finish(context.service.setClipping(true))
    return {
      ...context,
      hear: (level: number) => context.adapter.levels.emit({ system: 0, mic: level }),
      change: (changes: Partial<MicAudio>) => finish(context.service.applyAudio(audio(changes))),
      silent: () => context.service.status().warnings.includes('mic_silent'),
    }
  }

  it('is reported after a minute without any sound, and never again once there was some', async () => {
    const { hear, silent, seen } = await withMic(plainMic)
    seen.length = 0
    await vi.advanceTimersByTimeAsync(57_000)
    expect(silent()).toBe(false)
    await vi.advanceTimersByTimeAsync(5_000)
    expect(silent()).toBe(true)
    hear(0.01)
    await vi.advanceTimersByTimeAsync(2_000)
    expect(silent()).toBe(false)
    hear(0)
    await vi.advanceTimersByTimeAsync(300_000)
    expect(silent()).toBe(false)
    expect(seen).toHaveLength(2)
  })

  it('is expected when it is muted or turned down, and gets a new minute when it is switched on', async () => {
    const { change, silent } = await withMic({ ...plainMic, muted: true })
    await vi.advanceTimersByTimeAsync(120_000)
    expect(silent()).toBe(false)
    await change({ muted: false })
    await vi.advanceTimersByTimeAsync(50_000)
    expect(silent()).toBe(false)
    await vi.advanceTimersByTimeAsync(12_000)
    expect(silent()).toBe(true)
    await change({ muted: false, volume: 0 })
    expect(silent()).toBe(false)
  })

  it.each([{ noiseSuppression: true, gateDb: null }, { noiseSuppression: false, gateDb: -40 }])('is not mistaken for someone who says nothing: %o', async (mic) => {
    const { change, hear, silent } = await withMic(mic)
    await vi.advanceTimersByTimeAsync(240_000)
    expect(silent()).toBe(false)
    await vi.advanceTimersByTimeAsync(62_000)
    expect(silent()).toBe(true)
    hear(0.3)
    hear(0)
    await vi.advanceTimersByTimeAsync(300_000)
    expect(silent()).toBe(false)
    // Another microphone has to prove itself again.
    await change({ deviceId: 'headset' })
    await vi.advanceTimersByTimeAsync(302_000)
    expect(silent()).toBe(true)
  })
})

describe('crashes', () => {
  it('restarts by itself and restores clipping with a new buffer', async () => {
    const { service, adapter, seen } = await clipping()
    const before = service.status().bufferStartedAt!
    seen.length = 0
    adapter.crash()
    expect(service.status()).toMatchObject({ state: 'starting', clipping: false, bufferStartedAt: null })
    await vi.advanceTimersByTimeAsync(100)
    expect(adapter.calls).toEqual(['stop', 'start', 'startBuffer'])
    expect(service.status()).toMatchObject({ state: 'ready', clipping: true, error: null })
    expect(service.status().bufferStartedAt).toBeGreaterThan(before)
    await vi.advanceTimersByTimeAsync(5_000)
  })

  it('fails the save in progress, recovers first, then runs what was waiting', async () => {
    const { service, adapter } = await clipping()
    adapter.script['saveBuffer'] = [never]
    const results = Promise.allSettled([service.saveClip(), service.saveClip(), service.captureOptions()])
    adapter.crash()
    expect(await finish(results)).toEqual([
      { status: 'rejected', reason: code('engine_crashed') },
      { status: 'rejected', reason: code('clip_too_short') },
      { status: 'fulfilled', value: {} },
    ])
    expect(adapter.calls).toEqual(['saveBuffer', 'stop', 'start', 'startBuffer', 'captureOptions'])
  })

  it('says that a recording was lost, until the next recording starts', async () => {
    const { service, adapter } = await clipping()
    await finish(service.setRecording(true))
    adapter.crash()
    await vi.advanceTimersByTimeAsync(100)
    expect(service.status()).toMatchObject({
      state: 'ready', clipping: true, recording: false, recordingStartedAt: null, error: expect.stringContaining('recording ended early'),
    })
    expect(await finish(service.setRecording(false))).toBeNull()
    await finish(service.setRecording(true))
    expect(service.status()).toMatchObject({ recording: true, error: null })
  })

  it('gives up after three crashes within a minute, and restores clipping on restart', async () => {
    const { service, adapter } = await clipping()
    for (let crash = 0; crash < 3; crash++) {
      expect(service.status().state).toBe('ready')
      adapter.crash()
      await vi.advanceTimersByTimeAsync(10_000)
    }
    expect(service.status()).toMatchObject({ state: 'crashed', clipping: false, error: expect.stringContaining('several times') })
    await expect(finish(service.saveClip())).rejects.toEqual(code('engine_crashed'))
    await vi.advanceTimersByTimeAsync(600_000)
    expect(service.status().state).toBe('crashed')
    expect(await finish(service.restart())).toMatchObject({ state: 'ready', clipping: true, error: null })
  })

  it('keeps going when crashes are more than a minute apart', async () => {
    const { service, adapter } = await clipping()
    for (let crash = 0; crash < 6; crash++) {
      adapter.crash()
      await vi.advanceTimersByTimeAsync(31_000)
      expect(service.status()).toMatchObject({ state: 'ready', clipping: true })
    }
  })

  it('counts crashes and failures while starting', async () => {
    const { service, adapter } = setup()
    const dieWhileStarting = () => (adapter.crash(), never())
    adapter.script['start'] = [dieWhileStarting, () => Promise.reject(new Error('no answer')), dieWhileStarting]
    await expect(finish(service.start())).rejects.toEqual(code('engine_crashed'))
    expect(service.status().state).toBe('crashed')
    expect(adapter.calls.filter((name) => name === 'start')).toHaveLength(3)
  })

  it('gives up when restoring clipping is what kills it', async () => {
    const { service, adapter } = await clipping()
    const die = () => (adapter.crash(), never())
    adapter.script['startBuffer'] = [die, die, die]
    adapter.crash()
    await vi.advanceTimersByTimeAsync(1_000)
    expect(service.status()).toMatchObject({ state: 'crashed', clipping: false })
    expect(adapter.calls.filter((name) => name === 'start')).toHaveLength(2)
  })

  it('brings the preview back', async () => {
    const { service, adapter } = await clipping()
    const window = { isDestroyed: () => false } as BrowserWindow
    await finish(service.showPreview(window, { x: 0, y: 0, width: 100, height: 50 }))
    adapter.crash()
    await vi.advanceTimersByTimeAsync(100)
    expect(adapter.calls.at(-1)).toBe('showPreview')
    await finish(service.hidePreview())
    adapter.crash()
    await vi.advanceTimersByTimeAsync(100)
    expect(adapter.calls.at(-1)).toBe('startBuffer')
  })
})

describe('new settings', () => {
  it('restarts the buffer, once for several quick changes', async () => {
    const { service, adapter, setLength } = await clipping()
    const changes = [15, 60, 120].map((length) => (setLength(length), service.reconfigure()))
    await finish(Promise.all(changes))
    // The first change is already under way when the others arrive, so those two share one more restart.
    expect(adapter.calls).toEqual(['stopBuffer', 'configure', 'startBuffer', 'stopBuffer', 'configure', 'startBuffer'])
    expect(adapter.configs.at(-1)).toMatchObject({ clipLengthSec: 120 })
    expect(service.status()).toMatchObject({ clipping: true, bufferStartedAt: expect.any(Number) })
  })

  it('says which encoder is used from then on', async () => {
    const { service, adapter } = await clipping()
    adapter.encoder = 'Another encoder'
    await finish(service.reconfigure())
    expect(service.status().encoder).toBe('Another encoder')
    // The best one refused to work, which only shows when the buffer starts.
    adapter.encoder = 'Processor'
    await finish(service.setClipping(false))
    await finish(service.setClipping(true))
    expect(service.status().encoder).toBe('Processor')
  })

  it('waits until a recording ends', async () => {
    const { service, adapter, setLength } = await clipping()
    await finish(service.setRecording(true))
    setLength(60)
    await finish(service.reconfigure())
    await finish(service.reconfigure())
    expect(adapter.calls).toEqual(['startRecording'])
    expect(await finish(service.setRecording(false))).toEqual({ path: 'recording.mp4', markers: [] })
    expect(adapter.calls).toEqual(['startRecording', 'stopRecording', 'stopBuffer', 'configure', 'startBuffer'])
    expect(adapter.configs.at(-1)).toMatchObject({ clipLengthSec: 60 })
  })

  it('keeps clipping with the old settings when the new ones are refused', async () => {
    const { service, adapter } = await clipping()
    adapter.script['configure'] = [() => Promise.reject(new Error('unsupported'))]
    await expect(finish(service.reconfigure())).rejects.toEqual(code('settings_failed'))
    expect(service.status()).toMatchObject({ clipping: true, error: expect.stringContaining('new settings') })
  })

  it('does nothing until the engine runs, because starting reads the newest settings', async () => {
    const { service, adapter, setLength } = setup()
    setLength(15)
    await service.reconfigure()
    expect(adapter.calls).toEqual([])
    await finish(service.start())
    expect(adapter.configs).toEqual([expect.objectContaining({ clipLengthSec: 15 })])
  })

  it('applies only the newest of many quick scene changes', async () => {
    const { service, adapter } = await clipping()
    const scenes = ['a', 'b', 'c', 'd'].map((activeSceneId) => ({ activeSceneId, scenes: [] }))
    await finish(Promise.all(scenes.map((scene) => service.applyScenes(scene))))
    expect(adapter.scenes).toEqual(['a', 'd'])
  })
})

describe('shutdown', () => {
  it('finishes the recording, then stops everything', async () => {
    const { service, adapter } = await clipping()
    await finish(service.setRecording(true))
    await finish(service.shutdown())
    expect(adapter.calls).toEqual(['startRecording', 'stopRecording', 'stopBuffer', 'stop'])
    expect(service.status()).toMatchObject({ state: 'stopped', clipping: false, recording: false, error: null })
  })

  it('lets a save that is under way finish first', async () => {
    const { service } = await clipping()
    const saving = service.saveClip()
    await finish(service.shutdown())
    expect(await saving).toBe('clip-1.mp4')
  })

  it('never hangs, even if the engine stopped answering', async () => {
    const { service, adapter } = await clipping()
    adapter.script['saveBuffer'] = [never]
    adapter.script['stop'] = [never]
    const saving = service.saveClip()
    saving.catch(() => undefined)
    await finish(service.shutdown(), 13_000)
    await expect(saving).rejects.toEqual(code('engine_closing'))
    expect(adapter.calls).toContain('stop')
    expect(service.status()).toMatchObject({ state: 'stopped', clipping: false })
  })

  it('does not restart an engine that crashes while closing', async () => {
    const { service, adapter } = await clipping()
    await finish(service.setRecording(true))
    adapter.script['stopRecording'] = [() => (adapter.crash(), never())]
    await finish(service.shutdown())
    expect(adapter.calls).not.toContain('start')
    expect(service.status()).toMatchObject({ state: 'stopped', recording: false })
  })

  it('stops a start that is still going', async () => {
    const { service, adapter } = setup()
    adapter.script['start'] = [never]
    const starting = service.start()
    starting.catch(() => undefined)
    await finish(service.shutdown(), 11_000)
    await expect(starting).rejects.toEqual(code('engine_closing'))
    await vi.advanceTimersByTimeAsync(60_000)
    expect(service.status().state).toBe('stopped')
    expect(adapter.calls.filter((name) => name === 'start')).toHaveLength(1)
  })

  it('wins over a restart that is stuck, and the engine can be started again later', async () => {
    const { service, adapter } = await clipping()
    adapter.script['stopBuffer'] = [never]
    const restarting = service.restart()
    restarting.catch(() => undefined)
    await finish(service.shutdown(), 11_000)
    await expect(restarting).rejects.toEqual(code('engine_closing'))
    expect(adapter.calls).not.toContain('start')
    expect(await finish(service.start())).toMatchObject({ state: 'ready', clipping: false })
  })

  it('is final when the app quits, whatever the window still asks for', async () => {
    const { service, adapter } = await clipping()
    await finish(service.shutdown({ forGood: true }))
    await expect(finish(service.start())).rejects.toEqual(code('engine_closing'))
    await expect(finish(service.restart())).rejects.toEqual(code('engine_closing'))
    expect(adapter.calls).not.toContain('start')
    expect(service.status().state).toBe('stopped')
  })
})
