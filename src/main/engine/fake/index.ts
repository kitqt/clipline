// Stand-in engine: saves test videos instead of the screen, so the rest of the app can be built and tested.
//   CLIPLINE_FAKE_CLIP_MB=60          every clip comes out at roughly this size
//   CLIPLINE_FAKE_CRASH_AFTER_SEC=20  reports one crash this long after starting
import { existsSync } from 'node:fs'
import type { EngineAdapter, EngineConfig, Log } from '../../contracts'
import type { AudioChannel, AudioLevels, CaptureOptions, EngineStats } from '@shared/types'
import type { Quality } from '@shared/bitrate'
import { MIB } from '@shared/constants'
import { Emitter } from '../../emitter'
import { Renderer, reserveFile } from './render'

const LEVEL_INTERVAL_MS = 100
const MIN_CLIP_SEC = 1
const MIN_RECORDING_SEC = 0.1

const CAPTURE_OPTIONS: CaptureOptions = {
  displays: [
    { id: 'test-display-1', name: 'Test display', width: 1920, height: 1080, primary: true },
    { id: 'test-display-2', name: 'Second test display', width: 2560, height: 1440, primary: false },
  ],
  windows: [
    { id: 'test-window-1', title: 'Test game', app: 'Test game' },
    { id: 'test-window-2', title: 'Notes', app: 'Test editor' },
  ],
  cameras: [{ id: 'test-camera', name: 'Test camera' }],
  microphones: [{ id: 'test-mic', name: 'Test microphone' }],
  audioOutputs: [{ id: 'test-speakers', name: 'Test speakers' }],
  audioApps: [
    { id: 'test-game', name: 'Test game' },
    { id: 'test-music', name: 'Test music' },
  ],
  // Only what the stand-in really writes
  encoders: [
    { id: 'test-graphics-h264', name: 'Test graphics card', codec: 'h264', hardware: true },
    { id: 'test-processor-h264', name: 'Processor', codec: 'h264', hardware: false },
  ],
  gameCapture: process.platform === 'win32',
  systemAudio: true,
}

const positiveNumber = (text: string | undefined): number | null => (Number(text) > 0 ? Number(text) : null)

function withSize(quality: Quality, megabytes: number | null, seconds: number): Quality {
  if (!megabytes) return quality
  const totalKbps = (megabytes * MIB * 8) / 1000 / seconds
  return { ...quality, videoKbps: Math.max(100, Math.round(totalKbps - quality.audioKbps * quality.audioTracks)) }
}

/** A gently moving level, scaled the way the real mixer would. */
function level(channel: AudioChannel, base: number, periodMs: number): number {
  if (channel.muted) return 0
  const wave = Math.abs(Math.sin(Date.now() / periodMs)) * 0.35 + Math.random() * 0.1
  return Math.min(1, (base + wave) * channel.volume)
}

/** A computer that keeps up well. What was lost counts from the beginning, so it must not jump up and down like the rest. */
function healthyStats(fps: number): Omit<EngineStats, 'diskFreeBytes'> {
  const about = (value: number, spread: number): number => value + (Math.random() - 0.5) * spread
  return { fps: about(fps, 0.2), cpuPercent: about(5, 3), memoryMb: about(420, 10), renderLostPercent: 0.1, encodeLostPercent: 0 }
}

const ENCODER = { encoder: 'Test video (H.264)' }

export function createFakeEngine(options: { ffmpegPath: string; log: Log }): EngineAdapter {
  const { ffmpegPath, log } = options
  const clipMegabytes = positiveNumber(process.env.CLIPLINE_FAKE_CLIP_MB)
  let crashAfterSec = positiveNumber(process.env.CLIPLINE_FAKE_CRASH_AFTER_SEC)
  const renderer = new Renderer(ffmpegPath)
  const levels = new Emitter<[AudioLevels]>()
  const crashed = new Emitter<[string]>()

  let config: EngineConfig | null = null
  let bufferStartedAt: number | null = null
  let recordingStartedAt: number | null = null
  let levelTimer: NodeJS.Timeout | undefined
  let crashTimer: NodeJS.Timeout | undefined

  function started(): EngineConfig {
    if (!config) throw new Error('The stand-in engine has not been started')
    return config
  }

  function halt(): void {
    clearInterval(levelTimer)
    clearTimeout(crashTimer)
    renderer.killAll()
    config = bufferStartedAt = recordingStartedAt = null
  }

  function crash(): void {
    crashAfterSec = null
    halt()
    crashed.emit('Stand-in crash asked for by CLIPLINE_FAKE_CRASH_AFTER_SEC')
  }

  async function save(prefix: string, seconds: number, quality: Quality, extension: string): Promise<string> {
    const file = await reserveFile(started().saveFolder, prefix, extension)
    const begunAt = Date.now()
    await renderer.video(file, seconds, quality)
    log('engine', `Stand-in saved ${seconds.toFixed(1)} s of test video in ${Date.now() - begunAt} ms`)
    return file
  }

  return {
    isFake: true,
    isInstalled: () => existsSync(ffmpegPath),
    async start(next) {
      halt()
      config = next
      levelTimer = setInterval(() => {
        const { system, mic } = started().audio
        levels.emit({ system: level(system, 0.35, 700), mic: level(mic, 0.05, 450) })
      }, LEVEL_INTERVAL_MS)
      if (crashAfterSec) crashTimer = setTimeout(crash, crashAfterSec * 1000)
      return ENCODER
    },
    async stop() {
      halt()
    },
    async configure(next) {
      started()
      config = next
      return ENCODER
    },
    async startBuffer() {
      started()
      bufferStartedAt = Date.now()
      return ENCODER
    },
    async stopBuffer() {
      bufferStartedAt = null
    },
    async saveBuffer() {
      const { clipLengthSec, quality } = started()
      if (bufferStartedAt === null) throw new Error('The stand-in buffer is not running')
      const seconds = Math.max(MIN_CLIP_SEC, Math.min(clipLengthSec, (Date.now() - bufferStartedAt) / 1000))
      return save('Clip', seconds, withSize(quality, clipMegabytes, seconds), 'mp4')
    },
    async screenshot() {
      const { saveFolder, quality } = started()
      const file = await reserveFile(saveFolder, 'Screenshot', 'png')
      await renderer.picture(file, quality)
      return file
    },
    stats: async () => healthyStats(started().quality.fps),
    async startRecording() {
      started()
      recordingStartedAt = Date.now()
    },
    async stopRecording() {
      if (recordingStartedAt === null) throw new Error('The stand-in is not recording')
      const seconds = Math.max(MIN_RECORDING_SEC, (Date.now() - recordingStartedAt) / 1000)
      recordingStartedAt = null
      const { quality, recordingQuality, recordingFormat } = started()
      return save('Recording', seconds, recordingQuality ?? quality, recordingFormat)
    },
    captureOptions: async () => structuredClone(CAPTURE_OPTIONS),
    async applyScenes(scenes) {
      config = { ...started(), scenes }
    },
    async applyAudio(audio) {
      config = { ...started(), audio }
    },
    async showPreview() {},
    async hidePreview() {},
    onLevels: levels.on,
    onCrash: crashed.on,
  }
}
