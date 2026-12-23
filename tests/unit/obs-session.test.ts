import { existsSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Quality } from '@shared/bitrate'
import type { AudioLevels, AudioSettings, Layer, LayerSource, SceneCollection } from '@shared/types'
import type { EngineConfig } from '../../src/main/contracts'
import type { Osn, OsnLevel, OsnOutput, OsnSignal } from '../../src/main/engine/obs/osn'
import { fileName } from '../../src/main/engine/obs/outputs'
import { Session } from '../../src/main/engine/obs/session'

const ALL = { screen: true, microphone: true, camera: true }
const NONE = { screen: false, microphone: false, camera: false }
const MAC_TYPES = ['mac_screen_capture', 'sck_audio_capture', 'coreaudio_input_capture', 'macos_avcapture', 'image_source', 'text_ft2_source_v2', 'color_source_v3']
const WINDOWS_TYPES = ['monitor_capture', 'window_capture', 'game_capture', 'dshow_input', 'wasapi_input_capture', 'wasapi_output_capture', 'wasapi_process_output_capture']
const SCREENS = [{ name: ' ', value: ' ' }, { name: 'Main: 1512x982 @ 0,0', value: 'MAIN' }, { name: 'Side: 1920x1080 @ 1512,0', value: 'SIDE' }]

/** Behaves like osn where it matters: signals arrive later, and calls to released things are mistakes. */
function fakeOsn(options: { encoders?: string[]; types?: string[]; brokenEncoders?: string[]; brokenInputs?: string[]; blankDisplays?: boolean } = {}) {
  const log: string[] = []
  const inputs: { type: string; name: string; settings: any; muted: boolean; volume: number; showing: boolean; released: boolean }[] = []
  const channels = new Map<number, unknown>()
  const filters: { type: string; settings: any; enabled: boolean; updates: number; released: boolean }[] = []
  const holders: { name: string; child: any; fades: number; released: boolean }[] = []
  const tracks = new Map<number, { kbps: number; name: string }>()
  const counts = { totalFrames: 0, laggedFrames: 0 }
  const outputs: Record<'recording' | 'replay', any> = { recording: null, replay: null }
  const sessionVideo = { video: null as any, encodedFrames: 0, skippedFrames: 0 }
  const spare = { ...sessionVideo }
  const videos = [spare, sessionVideo]
  let onMeters: (levels: OsnLevel[]) => void = () => undefined
  const signal = (output: OsnOutput, type: string, code = 0, error = ''): void =>
    output.signalHandler({ type: 'x', signal: type, code, error } satisfies OsnSignal)
  const later = (action: () => void): void => void Promise.resolve().then(action)

  function output(kind: 'recording' | 'replay') {
    let active = false
    const created: any = {
      kind,
      files: [] as string[],
      start() {
        log.push(`${kind} start`)
        const encoder = (kind === 'replay' ? created.recording : created).videoEncoder.type
        later(() => {
          if (options.brokenEncoders?.includes(encoder)) return signal(created, 'stop', -8, 'encoder')
          active = true
          signal(created, 'start')
        })
      },
      stop() {
        log.push(`${kind} stop`)
        active = false
        later(() => {
          signal(created, 'stopping')
          signal(created, 'stop')
          if (kind === 'recording') signal(created, 'wrote')
        })
      },
      save() {
        if (!active) throw new Error('not running')
        later(() => {
          signal(created, 'writing')
          created.files.push(join(created.path, fileName(created.prefix, Date.now())))
          signal(created, 'wrote')
        })
      },
      lastFile: () => (kind === 'recording' ? join(created.path, 'Recording x.mp4') : created.files.at(-1)),
    }
    outputs[kind] = created
    return created
  }
  const osn = {
    NodeObs: {
      IPC: { connect: () => undefined, disconnect: () => log.push('disconnect') },
      OBS_settings_getInputAudioDevices: () => [{ id: 'default', description: 'Default' }, { id: 'm1', description: 'Desk mic' }],
      OBS_settings_getOutputAudioDevices: () => { throw new Error('not here') },
      OBS_settings_getVideoDevices: () => [{ id: 'c1', description: 'Camera' }],
      RegisterSourceCallback: () => undefined,
      RemoveSourceCallback: () => undefined,
      RegisterVolmeterCallback: (listener: typeof onMeters) => (onMeters = listener),
      RemoveVolmeterCallback: () => undefined,
      OBS_content_createDisplay: () => log.push('display create'),
      OBS_content_setPaddingSize: () => undefined,
      OBS_content_setShouldDrawUI: () => undefined,
      OBS_content_setDrawGuideLines: () => undefined,
      OBS_content_resizeDisplay: (_key: string, width: number, height: number) => log.push(`display ${width}x${height}`),
      OBS_content_moveDisplay: (_key: string, x: number, y: number) => log.push(`display at ${x},${y}`),
      OBS_content_createIOSurface: () => 77,
      OBS_content_destroyDisplay: () => log.push('display destroy'),
      OBS_content_takeScreenshot: async (_video: unknown, folder: string) => ({ path: join(folder, 'Screenshot x.png') }),
      OBS_API_getPerformanceStatistics: () => ({ CPU: 7.25, frameRate: 59.9, memoryUsage: 300 }),
    },
    Global: { multipleRendering: true, get totalFrames() { return counts.totalFrames }, get laggedFrames() { return counts.laggedFrames }, setOutputSource: (channel: number, source: unknown) => channels.set(channel, source) },
    AudioFactory: { audioContext: null },
    VideoFactory: { create: () => videos.shift() },
    SceneFactory: {
      create: (name: string) => {
        const items: any[] = []
        let id = 0
        return {
          source: { scene: name, items },
          add(input: any) {
            const item = { id: ++id, input, visible: false, transformInfo: null, crop: null, remove: () => items.splice(items.indexOf(item), 1) }
            items.unshift(item)
            return item
          },
          orderItems: (ids: number[]) => items.sort((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id)),
          release: () => log.push('scene release'),
        }
      },
    },
    InputFactory: {
      types: () => options.types ?? MAC_TYPES,
      create(type: string, name: string, settings: object) {
        if (options.brokenInputs?.includes(type)) throw new Error('broken')
        let volume = 1
        const input = {
          type, name, settings, muted: false, released: false, showing: true, height: 1080, audioMixers: 0, syncOffset: null,
          addFilter: () => undefined, removeFilter: () => undefined,
          get width() { return options.blankDisplays && (this.settings as any).method !== 2 ? 0 : 1920 },
          update(change: object) { this.settings = { ...this.settings, ...change } },
          get volume() { return volume },
          // As in the real osn: whatever is set here, the engine ends up with 0.
          set volume(_value) { volume = 0 },
          fade: (value: number) => (volume = value),
          properties: {
            get: (key: string) => ({
              details: {
                items: key === 'window' ? [{ name: '[Notes] List', value: 5 }]
                  : key === 'application' ? [{ name: 'Notes', value: 'com.notes' }]
                  : key === 'resolution' ? [{ name: '640x480', value: '640x480' }, { name: '1280x720', value: '1280x720' }]
                    : SCREENS,
              },
            }),
          },
          release: () => (input.released = true),
        }
        inputs.push(input as any)
        return input
      },
      fromName: (name: string) => ({ holder: holders.find((holder) => holder.name === name), addFilter: () => undefined, removeFilter: () => undefined }),
    },
    TransitionFactory: {
      create(type: string, name: string) {
        const holder = {
          type, name, child: null as any, fades: 0, released: false,
          set(source: any) { this.child = source },
          start(_ms: number, source: any) { this.fades++; this.child = source },
          clear() { this.child = null },
          release() { this.released = true },
        }
        holders.push(holder)
        return holder
      },
    },
    FilterFactory: {
      create(type: string) {
        const filter = { type, settings: null as any, enabled: true, updates: 0, released: false, update(settings: object) { this.settings = settings; this.updates++ }, release() { this.released = true } }
        filters.push(filter)
        return filter
      },
    },
    VideoEncoderFactory: {
      types: () => options.encoders ?? ['obs_x264', 'com.apple.videotoolbox.videoencoder.ave.avc'],
      create: (type: string, _name: string, settings: object) => ({ type, settings, release: () => log.push('encoder release') }),
    },
    AudioTrackFactory: { audioBitrates: [64, 96, 128, 160, 192, 320], create: (kbps: number, name: string) => ({ kbps, name }), setAtIndex: (track: any, index: number) => tracks.set(index, track) },
    FaderFactory: {
      create: () => {
        let attached: { fade(value: number): void } | null = null
        return {
          set mul(value: number) { attached!.fade(value) },
          attach: (input: { fade(value: number): void }) => void (attached = input),
          detach: () => void (attached = null),
          destroy: () => log.push('fader destroy'),
        }
      },
    },
    VolmeterFactory: { create: () => ({ attach: () => undefined, detach: () => undefined, destroy: () => undefined }) },
    AdvancedRecordingFactory: { create: () => output('recording'), destroy: () => undefined },
    AdvancedReplayBufferFactory: { create: () => output('replay'), destroy: () => log.push('replay destroy') },
  }
  const open = (type: string) => inputs.filter((input) => input.type === type && !input.released)
  return {
    osn: osn as unknown as Osn, log, inputs, channels, outputs, open, signal, filters, holders, tracks, counts,
    video: sessionVideo, spare,
    meters: (levels: OsnLevel[]) => onMeters(levels),
    onScreen: () => (channels.get(0) as { items: any[] }).items,
  }
}

const layer = (id: string, source: LayerSource, extra: Partial<Layer> = {}): Layer =>
  ({ id, name: id, source, rect: { x: 0, y: 0, width: 640, height: 360 }, visible: true, locked: false, ...extra })
const scenesOf = (...layers: Layer[]): SceneCollection => ({ activeSceneId: 's', scenes: [{ id: 's', name: 'S', hotkey: null, layers }] })
const DISPLAY = layer('d', { kind: 'display', displayId: 'primary' })
const CAMERA = layer('c', { kind: 'webcam', deviceId: 'c1' })
const PICTURE = layer('p', { kind: 'image', path: '/a.png' })
const audio = (change: Partial<Record<'system' | 'mic', object>> = {}): AudioSettings => ({
  system: { deviceId: null, volume: 1, muted: false, apps: null, ...change.system },
  mic: { deviceId: null, volume: 0.5, muted: false, noiseSuppression: false, leveling: false, gainDb: 0, gateDb: null, delayMs: 0, ...change.mic },
})

const QUALITY: Quality = { codec: 'h264', rateControl: 'cbr', level: 80, videoKbps: 5000, audioKbps: 128, audioTracks: 1, width: 1280, height: 720, fps: 60, rating: 'good' }

let folder: string
let failures: string[]
let levels: AudioLevels[]
beforeEach(() => {
  folder = realpathSync(mkdtempSync(join(tmpdir(), 'clipline-session-')))
  failures = []
  levels = []
})
afterEach(() => {
  vi.useRealTimers()
  rmSync(folder, { recursive: true, force: true })
})

const configOf = (change: Partial<EngineConfig> = {}): EngineConfig => ({
  quality: QUALITY, recordingQuality: null, recordingFormat: 'mp4', encoder: 'auto', effort: 'balanced', showCursor: true, transition: 'cut',
  clipLengthSec: 30, saveFolder: folder, scenes: scenesOf(DISPLAY), audio: audio(), ...change,
})
function sessionOn(fake: ReturnType<typeof fakeOsn>, platform: 'darwin' | 'win32' = 'darwin', memory = 16e9): Session {
  return new Session({ osn: fake.osn, platform, memory, dataDir: join(folder, 'data'), log: () => undefined, onLevels: (next) => levels.push(next), onFailure: (reason) => failures.push(reason) })
}

describe('recording and clips', () => {
  it('uses one hardware encoder for both files and says which', async () => {
    const fake = fakeOsn()
    const session = sessionOn(fake)
    expect(session.start(configOf(), ALL)).toEqual({ encoder: 'Apple hardware (H.264)' })
    const { recording, replay } = fake.outputs
    expect(replay.recording).toBe(recording)
    expect(recording.videoEncoder.settings).toMatchObject({ rate_control: 'CBR', bitrate: 5000 })
    expect([replay.prefix, replay.duration, recording.prefix, recording.overwrite, replay.path]).toEqual(['Clip', 31, 'Recording', false, folder])
    expect(fake.video.video).toMatchObject({ baseWidth: 1920, baseHeight: 1080, outputWidth: 1280, outputHeight: 720, fpsNum: 60 })
  })

  it('answers a save only after the file was written', async () => {
    const fake = fakeOsn()
    const session = sessionOn(fake)
    session.start(configOf(), ALL)
    await expect(session.saveBuffer()).rejects.toThrow('not running')
    await session.startBuffer()
    expect(await session.saveBuffer()).toBe(fake.outputs.replay.files[0])
  })

  it('never lets a clip replace a file from the same second', async () => {
    vi.useFakeTimers({ now: new Date(2026, 11, 21, 15, 8, 37, 200) })
    const fake = fakeOsn()
    const session = sessionOn(fake)
    session.start(configOf(), ALL)
    await session.startBuffer()
    writeFileSync(join(folder, 'Clip 2026-12-21 15-08-37.mp4'), 'first')
    const saving = session.saveBuffer()
    await vi.advanceTimersByTimeAsync(790)
    expect(fake.outputs.replay.files).toEqual([])
    await vi.advanceTimersByTimeAsync(20)
    expect(await saving).toBe(join(folder, 'Clip 2026-12-21 15-08-38.mp4'))
  })

  it('gives up when the engine never says the file is written', async () => {
    vi.useFakeTimers()
    const fake = fakeOsn()
    const session = sessionOn(fake)
    session.start(configOf(), ALL)
    await session.startBuffer()
    fake.outputs.replay.save = () => undefined
    const result = expect(session.saveBuffer()).rejects.toThrow('within 31 s')
    await vi.advanceTimersByTimeAsync(32_000)
    await result
  })

  it('reports a write error instead of a file, and keeps a buffer that goes on', async () => {
    vi.useFakeTimers()
    const fake = fakeOsn()
    const session = sessionOn(fake)
    session.start(configOf(), ALL)
    await session.startBuffer()
    const { replay } = fake.outputs
    const { save } = replay
    replay.save = () => fake.signal(replay, 'writing_error', 0, 'disk full')
    const result = expect(session.saveBuffer()).rejects.toThrow('disk full')
    await vi.advanceTimersByTimeAsync(1_000)
    await result
    replay.save = save
    expect(await session.saveBuffer()).toBe(replay.files[0])
    expect(fake.outputs.replay).toBe(replay)
  })

  describe('when a failed clip ends the buffer', () => {
    const failing = async (recordingToo: boolean) => {
      const fake = fakeOsn()
      const session = sessionOn(fake)
      session.start(configOf(), ALL)
      await session.startBuffer()
      if (recordingToo) await session.startRecording()
      const { replay, recording } = fake.outputs
      replay.save = () => fake.signal(replay, 'stop', -8, 'cannot write')
      fake.log.length = 0
      return { fake, session, replay, recording }
    }

    it.each([false, true])('begins only the buffer again (recording: %s)', async (recordingToo) => {
      const { fake, session, replay, recording } = await failing(recordingToo)
      await expect(session.saveBuffer()).rejects.toThrow('cannot write')
      expect(fake.log).toEqual(['replay destroy', 'replay start'])
      expect(fake.outputs.replay).not.toBe(replay)
      expect(fake.outputs.replay).toMatchObject({ recording, duration: 31, prefix: 'Clip', path: folder, usesStream: true })
      expect(await session.saveBuffer()).toBe(fake.outputs.replay.files[0])
      if (recordingToo) expect(await session.stopRecording()).toBe(join(folder, 'Recording x.mp4'))
      expect(failures).toEqual([])
    })

    it('even while the save folder is missing, so that a recording is not lost', async () => {
      const { fake, session } = await failing(true)
      rmSync(folder, { recursive: true })
      await expect(session.saveBuffer()).rejects.toThrow('cannot write')
      expect(fake.log).toEqual(['replay destroy', 'replay start'])
      await new Promise((resolve) => setImmediate(resolve))
      expect(failures).toEqual([])
    })

    it('also when the end is reported after the error', async () => {
      const { fake, session, replay } = await failing(true)
      replay.save = () => {
        fake.signal(replay, 'writing_error', 0, 'cannot write')
        setTimeout(() => fake.signal(replay, 'stop', -8), 20)
      }
      await expect(session.saveBuffer()).rejects.toThrow('writing_error')
      expect(fake.log).toEqual(['replay destroy', 'replay start'])
      expect(failures).toEqual([])
    })

    it('asks for a new engine when the buffer does not start, after answering', async () => {
      const { fake, session } = await failing(true)
      fake.osn.AdvancedReplayBufferFactory.create = () => { throw new Error('no') }
      const known = await session.saveBuffer().catch((error: Error) => [error.message, [...failures]])
      expect(known).toEqual(['Clip: stop (code -8) cannot write', []])
      await new Promise((resolve) => setImmediate(resolve))
      expect(failures).toHaveLength(1)
    })
  })

  it('records next to the running buffer', async () => {
    const fake = fakeOsn()
    const session = sessionOn(fake)
    session.start(configOf(), ALL)
    await session.startBuffer()
    await session.startRecording()
    expect(await session.stopRecording()).toBe(join(folder, 'Recording x.mp4'))
    await session.saveBuffer()
    await expect(session.stopRecording()).rejects.toThrow('No recording')
    expect(failures).toEqual([])
  })

  it('moves on to the next encoder when one refuses to work', async () => {
    const fake = fakeOsn({ encoders: ['obs_nvenc_h264_tex', 'obs_qsv11_v2'], brokenEncoders: ['obs_nvenc_h264_tex', 'obs_qsv11_v2'] })
    const session = sessionOn(fake)
    session.start(configOf(), ALL)
    await session.startBuffer()
    expect(fake.outputs.recording.videoEncoder.type).toBe('obs_x264')
  })

  it('fails when every encoder refuses', async () => {
    const fake = fakeOsn({ encoders: [], brokenEncoders: ['obs_x264'] })
    const session = sessionOn(fake)
    session.start(configOf(), ALL)
    await expect(session.startBuffer()).rejects.toThrow('code -8')
    expect(failures).toEqual([])
  })

  it('reports a buffer that stops by itself', async () => {
    const fake = fakeOsn()
    const session = sessionOn(fake)
    session.start(configOf(), ALL)
    await session.startBuffer()
    fake.signal(fake.outputs.replay, 'stop', -7, 'no space')
    expect(failures).toEqual(['Clip: stop (code -7) no space'])
    await session.stopRecording().catch(() => undefined)
  })

  it('does not take a wanted stop for a failure, and can start again', async () => {
    const fake = fakeOsn()
    const session = sessionOn(fake)
    session.start(configOf(), ALL)
    await session.startBuffer()
    await session.stopBuffer()
    await session.stopBuffer()
    session.configure(configOf({ clipLengthSec: 60 }))
    await session.startBuffer()
    expect(fake.outputs.replay.duration).toBe(61)
    expect(failures).toEqual([])
  })

  it('finishes the files before letting go of the engine', async () => {
    const fake = fakeOsn()
    const session = sessionOn(fake)
    session.start(configOf(), ALL)
    await session.startBuffer()
    await session.startRecording()
    await session.stop()
    expect(fake.log.slice(-5)).toEqual(['recording stop', 'replay stop', 'replay destroy', 'encoder release', 'disconnect'])
  })
})

describe('quality', () => {
  const start = async (change: Partial<EngineConfig>, options: Parameters<typeof fakeOsn>[0] = {}, memory?: number) => {
    const fake = fakeOsn(options)
    const session = sessionOn(fake, 'darwin', memory)
    session.start(configOf(change), ALL)
    await session.startBuffer()
    return { fake, session, clips: fake.outputs.replay.recording }
  }
  const LARGE: Quality = { ...QUALITY, width: 2560, height: 1440, videoKbps: 20_000, audioKbps: 320, audioTracks: 3 }

  it('gives recordings an encoder and a size of their own, and leaves clips as they are', async () => {
    const { fake, session, clips } = await start({ recordingQuality: LARGE, recordingFormat: 'mkv' })
    await session.startRecording()
    const { recording, replay } = fake.outputs
    expect(recording).not.toBe(clips)
    expect(recording).toMatchObject({ rescaling: true, outputWidth: 2560, outputHeight: 1440, format: 'mkv', mixer: 0b111, videoEncoder: { settings: { bitrate: 20_000 } } })
    expect(clips.videoEncoder.settings.bitrate).toBe(5000)
    expect([replay.format, replay.mixer]).toEqual(['mp4', 1])
    // Drawn large enough for both, written in the size of the clips.
    expect(fake.video.video).toMatchObject({ baseWidth: 2560, baseHeight: 1440, outputWidth: 1280, outputHeight: 720 })
  })

  it('shares one encoder when both are to look the same', async () => {
    const { fake, clips } = await start({ recordingQuality: { ...QUALITY } })
    expect(fake.outputs.recording).toBe(clips)
  })

  it('resizes with the one NVIDIA encoder that can', async () => {
    const { fake } = await start({ recordingQuality: LARGE }, { encoders: ['obs_nvenc_h264_tex', 'ffmpeg_nvenc'] })
    expect([fake.outputs.replay.recording.videoEncoder.type, fake.outputs.recording.videoEncoder.type]).toEqual(['obs_nvenc_h264_tex', 'ffmpeg_nvenc'])
  })

  it('replaces only the encoder that refuses, while the buffer runs on', async () => {
    const hevc = 'com.apple.videotoolbox.videoencoder.ave.hevc'
    const { fake, session, clips } = await start({ recordingQuality: { ...LARGE, codec: 'hevc' } }, { encoders: ['com.apple.videotoolbox.videoencoder.ave.avc', hevc], brokenEncoders: [hevc] })
    const { replay } = fake.outputs
    await session.startRecording()
    expect(fake.outputs.recording.videoEncoder.type).toBe('com.apple.videotoolbox.videoencoder.ave.avc')
    expect([fake.outputs.replay, fake.outputs.replay.recording]).toEqual([replay, clips])
    expect(await session.saveBuffer()).toBe(replay.files[0])
  })

  it('names the sound tracks and uses only rates the engine knows', async () => {
    const { fake } = await start({ quality: { ...QUALITY, audioTracks: 3, audioKbps: 113 } })
    expect([...fake.tracks]).toEqual([[1, { kbps: 96, name: 'All sound' }], [2, { kbps: 96, name: 'Computer sound' }], [3, { kbps: 96, name: 'Microphone' }]])
    expect([fake.channels.get(1), fake.channels.get(2)]).toMatchObject([{ audioMixers: 0b011 }, { audioMixers: 0b101 }])
  })

  it('keeps ten minutes, or as much as half of the memory holds', async () => {
    expect((await start({ clipLengthSec: 600 })).fake.outputs.replay).toMatchObject({ duration: 601, usesStream: true })
    expect((await start({ clipLengthSec: 600 }, {}, 5e8)).fake.outputs.replay.duration).toBe(390)
  })

  it('writes a screenshot without any output running, even into a new folder', async () => {
    const session = sessionOn(fakeOsn())
    session.start(configOf({ saveFolder: join(folder, 'new') }), ALL)
    expect(await session.screenshot()).toBe(join(folder, 'new', 'Screenshot x.png'))
    expect(existsSync(join(folder, 'new'))).toBe(true)
  })

  it('counts losses exactly, from the moment clipping began', async () => {
    const fake = fakeOsn()
    const session = sessionOn(fake)
    Object.assign(fake.counts, { totalFrames: 1000, laggedFrames: 900 })
    session.start(configOf(), ALL)
    expect(session.stats()).toEqual({ fps: 59.9, cpuPercent: 7.25, memoryMb: 300, renderLostPercent: 0, encodeLostPercent: 0 })
    await session.startBuffer()
    Object.assign(fake.counts, { totalFrames: 4000, laggedFrames: 901 })
    Object.assign(fake.video, { encodedFrames: 7000, skippedFrames: 3 })
    // A recording that begins later does not start the count again.
    await session.startRecording()
    const { renderLostPercent, encodeLostPercent } = session.stats()
    expect([renderLostPercent, encodeLostPercent]).toEqual([(1 / 3000) * 100, (3 / 7000) * 100])
    await session.stopRecording()
    await session.stopBuffer()
    expect(session.stats()).toMatchObject({ renderLostPercent: 0, encodeLostPercent: 0 })
  })
})

describe('scenes', () => {
  it('fits pictures inside their box without sound of their own', () => {
    const fake = fakeOsn()
    sessionOn(fake).start(configOf({ scenes: scenesOf(CAMERA, DISPLAY) }), ALL)
    expect(fake.onScreen().map((item) => item.input.type)).toEqual(['macos_avcapture', 'mac_screen_capture'])
    expect(fake.onScreen()[0].transformInfo).toMatchObject({ boundsType: 2, bounds: { x: 640, y: 360 }, boundsAlignment: 0 })
    expect(fake.onScreen().every((item) => item.input.muted && item.visible)).toBe(true)
    expect(fake.onScreen()[1].input.settings.display_uuid).toBe('MAIN')
  })

  it('never opens anything that is not allowed, and adds it once it is', () => {
    const fake = fakeOsn()
    const session = sessionOn(fake)
    session.start(configOf({ scenes: scenesOf(CAMERA, PICTURE, DISPLAY) }), NONE)
    expect(fake.inputs.map((input) => input.type)).toEqual(['image_source'])
    session.applyScenes(scenesOf(CAMERA, PICTURE, DISPLAY), ALL)
    expect(fake.onScreen().map((item) => item.input.type)).toEqual(['macos_avcapture', 'image_source', 'mac_screen_capture'])
  })

  it('leaves out a broken camera and tries it again next time', () => {
    const broken = ['macos_avcapture']
    const fake = fakeOsn({ brokenInputs: broken })
    const session = sessionOn(fake)
    session.start(configOf({ scenes: scenesOf(CAMERA, DISPLAY) }), ALL)
    expect(fake.onScreen()).toHaveLength(1)
    broken.pop()
    session.applyScenes(scenesOf(CAMERA, DISPLAY), ALL)
    expect(fake.onScreen().map((item) => item.input.type)).toEqual(['macos_avcapture', 'mac_screen_capture'])
  })

  it('skips kinds this computer does not have', () => {
    const fake = fakeOsn()
    sessionOn(fake).start(configOf({ scenes: scenesOf(layer('g', { kind: 'game', windowId: null }), DISPLAY) }), ALL)
    expect(fake.onScreen()).toHaveLength(1)
  })

  it('closes what is no longer used', () => {
    const fake = fakeOsn()
    const session = sessionOn(fake)
    session.start(configOf({ scenes: scenesOf(CAMERA, DISPLAY) }), ALL)
    session.applyScenes(scenesOf(DISPLAY), ALL)
    expect(fake.open('macos_avcapture')).toEqual([])
    // The short-lived ones used for lists are closed too: only the captured display is left.
    expect(fake.open('mac_screen_capture')).toHaveLength(1)
  })

  it('captures displays anew when they change, leaving the rest alone', () => {
    const fake = fakeOsn()
    const session = sessionOn(fake)
    const scenes = scenesOf(CAMERA, DISPLAY)
    session.start(configOf({ scenes }), ALL)
    const [camera] = fake.open('macos_avcapture')
    const [display] = fake.open('mac_screen_capture')
    session.refreshScreens(scenes, audio(), ALL)
    expect(display!.released).toBe(true)
    expect(fake.open('macos_avcapture')).toEqual([camera])
    expect(fake.onScreen().map((item) => item.input.type)).toEqual(['macos_avcapture', 'mac_screen_capture'])
    expect(fake.open('sck_audio_capture')).toHaveLength(1)
  })
})

describe('looks', () => {
  const rect = { x: 100, y: 0, width: 640, height: 360 }
  const crop = { left: 0.5, top: 0, right: 0, bottom: 0 }
  const SILENT = audio({ mic: { muted: true } })
  const enabled = (fake: ReturnType<typeof fakeOsn>) => fake.filters.filter((filter) => filter.enabled && !filter.released).map((filter) => filter.type)

  it('gives only the layer with a look its own source, and one input to both', () => {
    const fake = fakeOsn()
    sessionOn(fake).start(configOf({ scenes: scenesOf(CAMERA, layer('c2', CAMERA.source, { effects: { opacity: 0.5, shape: 'circle' } })) }), ALL)
    const [plain, looked] = fake.onScreen()
    expect(fake.open('macos_avcapture')).toHaveLength(1)
    expect(looked.input.holder.child).toBe(plain.input)
    expect(enabled(fake)).toEqual(['color_filter', 'mask_filter_v2'])
    expect(existsSync(fake.filters.find(({ type }) => type === 'mask_filter_v2')!.settings.image_path)).toBe(true)
  })

  it('touches only what changed', () => {
    const fake = fakeOsn()
    const session = sessionOn(fake)
    const scene = (opacity: number) => scenesOf(layer('c', CAMERA.source, { effects: { opacity, removeColor: { color: '#00ff00', strength: 0.5 } } }))
    session.start(configOf({ scenes: scene(0.5), audio: SILENT }), ALL)
    const [item] = fake.onScreen()
    session.applyScenes(scene(0.6), ALL)
    expect(fake.onScreen()).toEqual([item])
    expect(fake.filters.map(({ type, updates }) => [type, updates])).toEqual([['chroma_key_filter_v2', 1], ['color_key_filter_v2', 0], ['color_filter', 2], ['mask_filter_v2', 0]])
  })

  it('lets go of a look that is no longer needed', () => {
    const fake = fakeOsn()
    const session = sessionOn(fake)
    session.start(configOf({ scenes: scenesOf(layer('c', CAMERA.source, { effects: { opacity: 0.5 } })), audio: SILENT }), ALL)
    session.applyScenes(scenesOf(CAMERA), ALL)
    expect(fake.filters.every((filter) => filter.released) && fake.holders.every((holder) => holder.released)).toBe(true)
    expect(fake.onScreen()[0].input).toBe(fake.open('macos_avcapture')[0])
  })

  it('waits for the size of a picture before cutting it, and follows it', () => {
    vi.useFakeTimers()
    const fake = fakeOsn()
    const session = sessionOn(fake)
    let width = 0
    const create = fake.osn.InputFactory.create.bind(fake.osn.InputFactory)
    fake.osn.InputFactory.create = (...args) => Object.defineProperty(create(...args), 'width', { get: () => width })
    session.start(configOf({ scenes: scenesOf(layer('c', CAMERA.source, { rect, effects: { crop } })) }), ALL)
    const [item] = fake.onScreen()
    expect(item.transformInfo.pos.x).toBeLessThan(-10_000)
    width = 1280
    vi.advanceTimersByTime(300)
    expect([item.crop.left, item.transformInfo.pos.x]).toEqual([640, 100])
    width = 800
    vi.advanceTimersByTime(300)
    expect(item.crop.left).toBe(400)
    const watching = vi.getTimerCount()
    session.applyScenes(scenesOf(CAMERA), ALL)
    expect(vi.getTimerCount()).toBe(watching - 1)
  })

  it('moves everything along when files become larger', () => {
    const fake = fakeOsn()
    const session = sessionOn(fake)
    session.start(configOf({ scenes: scenesOf(layer('c', CAMERA.source, { rect })) }), ALL)
    session.configure(configOf({ quality: { ...QUALITY, width: 3840, height: 2160 } }))
    expect(fake.onScreen()[0].transformInfo).toMatchObject({ pos: { x: 200, y: 0 }, bounds: { x: 1280, y: 720 } })
  })

  it('hides the mouse pointer without beginning the capture again', () => {
    const fake = fakeOsn()
    const session = sessionOn(fake)
    session.start(configOf(), ALL)
    const [display] = fake.open('mac_screen_capture')
    session.configure(configOf({ showCursor: false }))
    expect(fake.open('mac_screen_capture')).toEqual([display])
    expect(display!.settings.show_cursor).toBe(false)
  })

  it('fades between scenes, but never from one that is being deleted', () => {
    const fake = fakeOsn()
    const session = sessionOn(fake)
    const scene = (id: string) => ({ id, name: id, hotkey: null, layers: [] })
    session.start(configOf({ transition: 'fade', scenes: { activeSceneId: 'a', scenes: [scene('a'), scene('b')] } }), ALL)
    const fade = fake.channels.get(0) as { child: any; fades: number }
    session.applyScenes({ activeSceneId: 'b', scenes: [scene('a'), scene('b')] }, ALL)
    expect([fake.channels.get(0), fade.fades]).toEqual([fade, 1])
    session.applyScenes({ activeSceneId: 'a', scenes: [scene('a')] }, ALL)
    expect(fade.fades).toBe(1)
    const { child } = fade
    session.configure(configOf({ transition: 'cut' }))
    expect(fake.channels.get(0)).toBe(child)
  })
})

describe('scenes on Windows', () => {
  const WEBCAM = layer('w', { kind: 'webcam', deviceId: 'cam:path' })

  it('joins a window of the app before anything is captured', () => {
    const fake = fakeOsn({ types: WINDOWS_TYPES })
    const open: number[] = []
    fake.osn.NodeObs.OBS_content_destroyDisplay = () => void open.push(fake.inputs.length)
    sessionOn(fake, 'win32').start(configOf(), ALL, new Uint8Array(8))
    expect(open).toEqual([0])
    expect(fake.log[0]).toBe('display create')
    expect(fake.open('monitor_capture')).toHaveLength(1)
  })

  it('starts all the same when it cannot join the window', () => {
    const fake = fakeOsn({ types: WINDOWS_TYPES })
    fake.osn.NodeObs.OBS_content_destroyDisplay = () => { throw new Error('no such display') }
    sessionOn(fake, 'win32').start(configOf(), ALL, new Uint8Array(8))
    expect(fake.onScreen()).toHaveLength(1)
  })

  it('captures a display the other way when it stays black', () => {
    vi.useFakeTimers()
    const fake = fakeOsn({ types: WINDOWS_TYPES, blankDisplays: true })
    const session = sessionOn(fake, 'win32')
    session.start(configOf(), ALL)
    session.showPreview({ window: new Uint8Array(8), area: { x: 0, y: 0, width: 160, height: 90 } })
    const [display] = fake.open('monitor_capture')
    display!.showing = false
    vi.advanceTimersByTime(5_000)
    // Out of sight it has no picture either way, so it is looked at again once it is shown.
    expect(display!.settings.method).toBeUndefined()
    display!.showing = true
    session.applyScenes(scenesOf(DISPLAY), ALL)
    vi.advanceTimersByTime(4_900)
    expect(display!.settings.method).toBeUndefined()
    vi.advanceTimersByTime(200)
    expect(display!.settings).toMatchObject({ method: 2, monitor_id: 'MAIN' })
  })

  it('leaves a display with a picture alone, and never looks at one that is gone', () => {
    vi.useFakeTimers()
    const fake = fakeOsn({ types: WINDOWS_TYPES })
    const session = sessionOn(fake, 'win32')
    session.start(configOf(), ALL)
    const [display] = fake.open('monitor_capture')
    vi.advanceTimersByTime(6_000)
    expect(display!.settings.method).toBeUndefined()
    session.refreshScreens(scenesOf(DISPLAY), audio(), ALL)
    const [again] = fake.open('monitor_capture')
    Object.defineProperty(again, 'showing', { get: () => { throw new Error('released') } })
    session.applyScenes(scenesOf(PICTURE), ALL)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('asks a camera for a wide picture, without opening it to find out', () => {
    const fake = fakeOsn({ types: WINDOWS_TYPES })
    sessionOn(fake, 'win32').start(configOf({ scenes: scenesOf(WEBCAM) }), ALL)
    expect(fake.inputs.filter((input) => input.type === 'dshow_input').map(({ settings, released }) => ({ settings, released }))).toEqual([
      { settings: { video_device_id: 'cam:path', active: false }, released: true },
      { settings: { video_device_id: 'cam:path', res_type: 1, resolution: '1280x720' }, released: false },
    ])
  })
})

describe('sound', () => {
  it('opens each sound once, on its own channel', () => {
    const fake = fakeOsn()
    const session = sessionOn(fake)
    session.start(configOf(), ALL)
    expect(fake.channels.get(2)).toMatchObject({ volume: 0.125 })
    session.applyAudio(audio({ mic: { volume: 1 } }), ALL)
    expect(fake.channels.get(1)).toMatchObject({ type: 'sck_audio_capture', volume: 1 })
    expect(fake.channels.get(2)).toMatchObject({ type: 'coreaudio_input_capture', volume: 1 })
    expect(fake.open('coreaudio_input_capture')).toHaveLength(1)
  })

  it('closes the microphone while muted and changes devices', () => {
    const fake = fakeOsn()
    const session = sessionOn(fake)
    session.start(configOf(), ALL)
    session.applyAudio(audio({ mic: { muted: true } }), ALL)
    expect(fake.open('coreaudio_input_capture')).toEqual([])
    expect(fake.log).toContain('fader destroy')
    expect(fake.channels.get(2)).toBeNull()
    session.applyAudio(audio({ mic: { deviceId: 'm1' } }), ALL)
    expect(fake.open('coreaudio_input_capture')[0]!.settings).toEqual({ device_id: 'm1' })
  })

  it('changes the microphone filters without opening it again', () => {
    const fake = fakeOsn()
    const session = sessionOn(fake)
    session.start(configOf(), ALL)
    const on = () => fake.filters.filter((filter) => filter.enabled).map((filter) => filter.type)
    expect(on()).toEqual([])
    session.applyAudio(audio({ mic: { noiseSuppression: true, leveling: true, gainDb: 6, gateDb: -40, delayMs: 1500 } }), ALL)
    expect(on()).toEqual(['gain_filter', 'noise_suppress_filter_v2', 'noise_gate_filter', 'compressor_filter', 'limiter_filter'])
    expect(fake.channels.get(2)).toMatchObject({ syncOffset: { sec: 1, nsec: 500_000_000 } })
    session.applyAudio(audio({ mic: { gateDb: -40 } }), ALL)
    expect(on()).toEqual(['noise_gate_filter'])
    expect(fake.inputs.filter((input) => input.type === 'coreaudio_input_capture')).toHaveLength(1)
  })

  it('records only the chosen programs, on the track of the computer', () => {
    const fake = fakeOsn({ types: WINDOWS_TYPES })
    const session = sessionOn(fake, 'win32')
    session.start(configOf({ audio: audio({ system: { apps: ['game.exe', 'Discord.exe'] } }) }), ALL)
    const [game, chat] = fake.open('wasapi_process_output_capture')
    expect([game, chat]).toMatchObject([{ settings: { window: '::game.exe' }, audioMixers: 0b011 }, { settings: { window: '::Discord.exe' } }])
    expect(fake.open('wasapi_output_capture')).toEqual([])
    fake.meters([{ sourceName: game!.name, peak: [-30] }, { sourceName: chat!.name, peak: [-15] }])
    expect(levels).toEqual([{ system: 0.75, mic: 0 }])
    session.applyAudio(audio({ system: { apps: ['game.exe'] } }), ALL)
    expect(fake.open('wasapi_process_output_capture')).toEqual([game])
    session.applyAudio(audio({ system: { apps: [] } }), ALL)
    expect(fake.open('wasapi_process_output_capture')).toEqual([])
  })

  it('begins again with a program on macOS that was opened later', () => {
    const fake = fakeOsn()
    const session = sessionOn(fake)
    const chosen = audio({ system: { apps: ['com.a', 'com.b'] } })
    session.start(configOf({ audio: chosen }), ALL)
    const [a, b] = fake.open('sck_audio_capture')
    session.refreshAppSound('com.b', chosen, ALL)
    expect([a!.released, b!.released]).toEqual([false, true])
    expect(fake.open('sck_audio_capture').map(({ settings }) => settings.application)).toEqual(['com.a', 'com.b'])
  })

  it('tells the two meters apart', () => {
    const fake = fakeOsn()
    sessionOn(fake).start(configOf(), ALL)
    fake.meters([{ sourceName: fake.open('coreaudio_input_capture')[0]!.name, peak: [-30] }, { sourceName: 'layer 1', peak: [0] }])
    expect(levels).toEqual([{ system: 0, mic: 0.5 }])
  })
})

describe('resting', () => {
  const AREA = { window: new Uint8Array(8), area: { x: 0, y: 0, width: 160, height: 90 } }
  const onAir = (fake: ReturnType<typeof fakeOsn>): boolean => !!fake.channels.get(0)
  const begin = (change: Partial<EngineConfig> = {}) => {
    vi.useFakeTimers()
    const fake = fakeOsn()
    const session = sessionOn(fake)
    session.start(configOf(change), ALL)
    return { fake, session }
  }

  it('draws and captures nothing while nobody clips, records or looks', async () => {
    const { fake, session } = begin()
    expect(onAir(fake)).toBe(true)
    vi.advanceTimersByTime(5_000)
    expect(onAir(fake)).toBe(false)
    session.showPreview(AREA)
    expect(onAir(fake)).toBe(true)
    vi.advanceTimersByTime(60_000)
    expect(onAir(fake)).toBe(true)
    session.hidePreview()
    vi.advanceTimersByTime(4_900)
    expect(onAir(fake)).toBe(true)
    vi.advanceTimersByTime(100)
    expect(onAir(fake)).toBe(false)
    // Everything is kept, so that it is back at once.
    expect(fake.open('mac_screen_capture')).toHaveLength(1)
  })

  it('never rests during clipping or a recording', async () => {
    const { fake, session } = begin()
    await session.startBuffer()
    vi.advanceTimersByTime(60_000)
    expect(onAir(fake)).toBe(true)
    await session.startRecording()
    await session.stopBuffer()
    vi.advanceTimersByTime(60_000)
    expect(onAir(fake)).toBe(true)
    await session.stopRecording()
    vi.advanceTimersByTime(5_000)
    expect(onAir(fake)).toBe(false)
  })

  it('gives the captures a moment before a clip, a recording or a screenshot begins', async () => {
    const { fake, session } = begin()
    vi.advanceTimersByTime(5_000)
    const starting = session.startBuffer()
    expect(onAir(fake)).toBe(true)
    await vi.advanceTimersByTimeAsync(290)
    expect(fake.log).not.toContain('replay start')
    await vi.advanceTimersByTimeAsync(20)
    await starting
    expect(fake.log).toContain('replay start')
    await session.stopBuffer()
    vi.advanceTimersByTime(5_000)
    const shooting = session.screenshot()
    await vi.advanceTimersByTimeAsync(310)
    expect(await shooting).toBe(join(folder, 'Screenshot x.png'))
    vi.advanceTimersByTime(5_000)
    expect(onAir(fake)).toBe(false)
  })

  it('comes back with the scene that was chosen meanwhile', () => {
    const { fake, session } = begin({ transition: 'fade' })
    vi.advanceTimersByTime(5_000)
    const two: SceneCollection = { activeSceneId: 't', scenes: [...scenesOf(DISPLAY).scenes, { id: 't', name: 'T', hotkey: null, layers: [PICTURE] }] }
    session.applyScenes(two, ALL)
    expect(onAir(fake)).toBe(false)
    session.showPreview(AREA)
    const fade = fake.channels.get(0) as { child: { items: any[] }; fades: number }
    expect(fade.child.items[0].input.type).toBe('image_source')
    expect(fade.fades).toBe(0)
  })

  it('makes a tiny first output, because the engine draws that one twice', () => {
    const { fake } = begin()
    expect(fake.spare.video).toMatchObject({ baseWidth: 64, outputHeight: 64, fpsNum: 60 })
    expect(fake.video.video).toMatchObject({ baseWidth: 1920, outputHeight: 720 })
  })
})

describe('choices and preview', () => {
  it('lists what there is, even when one list fails', () => {
    const session = sessionOn(fakeOsn())
    expect(session.captureOptions(ALL)).toEqual({
      displays: [
        { id: 'MAIN', name: 'Main', width: 1512, height: 982, primary: true },
        { id: 'SIDE', name: 'Side', width: 1920, height: 1080, primary: false },
      ],
      windows: [{ id: '5', app: 'Notes', title: 'List' }],
      cameras: [{ id: 'c1', name: 'Camera' }],
      microphones: [{ id: 'm1', name: 'Desk mic' }],
      audioOutputs: [],
      audioApps: [{ id: 'com.notes', name: 'Notes' }],
      encoders: [
        { id: 'com.apple.videotoolbox.videoencoder.ave.avc', name: 'Apple hardware', codec: 'h264', hardware: true },
        { id: 'obs_x264', name: 'Processor', codec: 'h264', hardware: false },
      ],
      gameCapture: false,
      systemAudio: true,
    })
    expect(session.captureOptions(NONE)).toMatchObject({ displays: [], windows: [], cameras: [{ id: 'c1' }] })
  })

  it('makes a new surface on macOS only when the size changes', () => {
    const fake = fakeOsn()
    const session = sessionOn(fake)
    const show = (x: number, width: number) => session.showPreview({ window: new Uint8Array(8), area: { x, y: 0, width, height: 90 } })
    expect([show(0, 160), show(5, 160), show(5, 200)]).toEqual([77, null, 77])
    session.hidePreview()
    session.hidePreview()
    expect(fake.log).toEqual(['display create', 'display 160x90', 'display 200x90', 'display destroy'])
  })

  it('puts the engine\'s own window in its place on Windows before it appears', () => {
    const fake = fakeOsn({ types: ['monitor_capture'] })
    const session = sessionOn(fake, 'win32')
    const show = (x: number) => session.showPreview({ window: new Uint8Array(8), area: { x, y: 4, width: 160, height: 90 } })
    expect([show(3), show(5)]).toEqual([null, null])
    expect(fake.log).toEqual(['display create', 'display at 3,4', 'display 160x90', 'display at 5,4'])
  })
})
