import { execFile } from 'node:child_process'
import { existsSync, mkdtempSync, readdirSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import ffmpegStatic from 'ffmpeg-static'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { EngineConfig } from '../../src/main/contracts'
import { createFakeEngine } from '../../src/main/engine/fake'
import { createEngineService } from '../../src/main/engine/service'
import type { Quality } from '@shared/bitrate'
import { MIB } from '@shared/constants'
import { defaultAudio } from '@shared/defaults'
import type { AudioLevels, EngineStats } from '@shared/types'

const ffmpegPath = ffmpegStatic as unknown as string
const run = promisify(execFile)
const log = (): void => undefined

const QUALITY: Quality = {
  codec: 'h264', rateControl: 'cbr', videoKbps: 2000, level: 80, audioKbps: 160, audioTracks: 1, width: 640, height: 360, fps: 30, rating: 'good',
}

let folder: string
const config = (changes: Partial<EngineConfig> = {}): EngineConfig => ({
  quality: QUALITY,
  recordingQuality: null,
  recordingFormat: 'mp4',
  encoder: 'auto',
  effort: 'balanced',
  showCursor: true,
  transition: 'cut',
  clipLengthSec: 5,
  saveFolder: join(folder, 'clips'),
  scenes: { activeSceneId: 'a', scenes: [] },
  audio: { ...defaultAudio(), mic: { ...defaultAudio().mic, muted: true } },
  ...changes,
})

/** What ffmpeg says about a file, after decoding all of it. */
async function inspect(file: string) {
  const { stderr } = await run(ffmpegPath, ['-hide_banner', '-i', file, '-f', 'null', '-'])
  const [, hours, minutes, seconds] = /Duration: (\d+):(\d+):([\d.]+)/.exec(stderr)!
  return { seconds: Number(hours) * 3600 + Number(minutes) * 60 + Number(seconds), text: stderr }
}

async function keyframeTimes(file: string): Promise<number[]> {
  const { stdout } = await run(ffmpegPath, ['-v', 'error', '-skip_frame', 'nokey', '-i', file, '-map', '0:v', '-fps_mode', 'passthrough', '-enc_time_base', '1:1000', '-f', 'framecrc', '-'])
  return stdout.split('\n').filter((line) => /^0,/.test(line)).map((line) => Number(line.split(',')[2]))
}

/** Only the clock is pretend: ffmpeg really runs. */
const pass = (seconds: number): void => void vi.setSystemTime(Date.now() + seconds * 1000)

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'clipline-fake-'))
  vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 11, 21, 14, 31, 5) })
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllEnvs()
  rmSync(folder, { recursive: true, force: true })
})

describe('stand-in engine', () => {
  it('saves a playable clip with sound, a keyframe every second and the asked-for size', async () => {
    const engine = createFakeEngine({ ffmpegPath, log })
    await engine.start(config())
    await engine.startBuffer()
    pass(60)
    const file = await engine.saveBuffer()
    expect(file).toBe(join(folder, 'clips', 'Clip 2026-12-21 14-32-05.mp4'))
    const { seconds, text } = await inspect(file)
    expect(seconds).toBeCloseTo(5, 1)
    expect(text).toMatch(/Video: h264.*640x360.*30 fps/)
    expect(text).toMatch(/Audio: aac.*48000 Hz, stereo/)
    expect(await keyframeTimes(file)).toEqual([0, 1000, 2000, 3000, 4000])
    const expected = (2160 * 1000 * 5) / 8
    expect(statSync(file).size / expected).toBeGreaterThan(0.9)
    expect(statSync(file).size / expected).toBeLessThan(1.1)
    await engine.stop()
  })

  it('saves only what was buffered so far, and at least a second', async () => {
    const engine = createFakeEngine({ ffmpegPath, log })
    await engine.start(config())
    await engine.startBuffer()
    expect((await inspect(await engine.saveBuffer())).seconds).toBeCloseTo(1, 1)
    pass(2.5)
    expect((await inspect(await engine.saveBuffer())).seconds).toBeCloseTo(2.5, 1)
    await engine.stop()
  })

  it('never overwrites: saves in the same second get different names', async () => {
    const engine = createFakeEngine({ ffmpegPath, log })
    await engine.start(config())
    await engine.startBuffer()
    const files = await Promise.all([engine.saveBuffer(), engine.saveBuffer(), engine.saveBuffer()])
    expect(readdirSync(join(folder, 'clips')).sort()).toEqual([
      'Clip 2026-12-21 14-31-05 (2).mp4', 'Clip 2026-12-21 14-31-05 (3).mp4', 'Clip 2026-12-21 14-31-05.mp4',
    ])
    for (const file of files) expect((await inspect(file)).seconds).toBeCloseTo(1, 1)
    await engine.stop()
  })

  it('records for as long as the recording really lasted, while the buffer keeps running', async () => {
    const engine = createFakeEngine({ ffmpegPath, log })
    await engine.start(config())
    await engine.startBuffer()
    await engine.startRecording()
    pass(12.3)
    const file = await engine.stopRecording()
    expect(file).toContain('Recording 2026-12-21 14-31-17.mp4')
    expect((await inspect(file)).seconds).toBeCloseTo(12.3, 1)
    expect((await inspect(await engine.saveBuffer())).seconds).toBeCloseTo(5, 1)
    await engine.stop()
  })

  it('writes recordings in their own quality and kind of file, with the sounds apart', async () => {
    const recordingQuality: Quality = { ...QUALITY, width: 1280, height: 720, fps: 60, audioTracks: 3 }
    const engine = createFakeEngine({ ffmpegPath, log })
    await engine.start(config({ recordingQuality, recordingFormat: 'mkv' }))
    await engine.startBuffer()
    await engine.startRecording()
    pass(2)
    const recording = await inspect(await engine.stopRecording())
    expect(recording.text).toMatch(/Input #0, matroska.*Recording .*\.mkv/)
    expect(recording.text).toMatch(/Video: h264.*1280x720.*60 fps/)
    expect(recording.text.split('Stream mapping')[0]!.match(/Audio: aac.*stereo/g)).toHaveLength(3)
    expect(recording.seconds).toBeCloseTo(2, 1)
    const clip = await inspect(await engine.saveBuffer())
    expect(clip.text).toMatch(/Input #0, mov,mp4.*Clip .*\.mp4/)
    expect(clip.text.split('Stream mapping')[0]!.match(/Audio: aac/g)).toHaveLength(1)
    await engine.stop()
  })

  it('takes screenshots, also while nothing is buffered', async () => {
    const engine = createFakeEngine({ ffmpegPath, log })
    await expect(engine.screenshot()).rejects.toThrow()
    await engine.start(config())
    const file = await engine.screenshot()
    expect(file).toBe(join(folder, 'clips', 'Screenshot 2026-12-21 14-31-05.png'))
    expect((await run(ffmpegPath, ['-hide_banner', '-i', file, '-f', 'null', '-'])).stderr).toMatch(/Video: png.*640x360/)
    await engine.stop()
  })

  it('has statistics while it runs, and offers only encoders it has', async () => {
    const engine = createFakeEngine({ ffmpegPath, log })
    await expect(engine.stats()).rejects.toThrow()
    await engine.start(config())
    const stats = await engine.stats()
    expect(stats!.fps).toBeCloseTo(30, 0)
    expect(stats!.cpuPercent).toBeGreaterThan(0)
    const { encoders, audioApps } = await engine.captureOptions()
    expect(new Set(encoders.map(({ codec }) => codec))).toEqual(new Set(['h264']))
    expect(audioApps.length).toBeGreaterThan(0)
    await engine.stop()
  })

  it('makes clips of a forced size, but leaves recordings alone', async () => {
    vi.stubEnv('CLIPLINE_FAKE_CLIP_MB', '24')
    const engine = createFakeEngine({ ffmpegPath, log })
    await engine.start(config())
    await engine.startBuffer()
    await engine.startRecording()
    pass(5)
    const clip = statSync(await engine.saveBuffer()).size / MIB
    expect(clip).toBeGreaterThan(21)
    expect(clip).toBeLessThan(26)
    expect(statSync(await engine.stopRecording()).size / MIB).toBeLessThan(2)
    await engine.stop()
  })

  it('reports one crash when asked to, and works again after a restart', async () => {
    vi.stubEnv('CLIPLINE_FAKE_CRASH_AFTER_SEC', '0.05')
    const engine = createFakeEngine({ ffmpegPath, log })
    const crashes: string[] = []
    engine.onCrash((reason) => crashes.push(reason))
    const pause = (ms: number) => new Promise((done) => setTimeout(done, ms))
    await engine.start(config())
    await engine.startBuffer()
    await pause(150)
    expect(crashes).toHaveLength(1)
    await expect(engine.saveBuffer()).rejects.toThrow()
    await engine.start(config())
    await engine.startBuffer()
    await pause(150)
    expect(crashes).toHaveLength(1)
    expect(existsSync(await engine.saveBuffer())).toBe(true)
    await engine.stop()
  })

  it('leaves no broken file behind when it is stopped halfway through a save', async () => {
    const engine = createFakeEngine({ ffmpegPath, log })
    await engine.start(config({ clipLengthSec: 300 }))
    await engine.startBuffer()
    pass(300)
    const saving = engine.saveBuffer()
    const failed = expect(saving).rejects.toThrow('ffmpeg')
    await vi.waitUntil(() => existsSync(join(folder, 'clips')) && readdirSync(join(folder, 'clips')).length === 1)
    await new Promise((done) => setTimeout(done, 100))
    await engine.stop()
    await failed
    expect(readdirSync(join(folder, 'clips'))).toEqual([])
  })

  it('reports moving levels that follow the sound settings', async () => {
    const engine = createFakeEngine({ ffmpegPath, log })
    const first = new Promise<AudioLevels>((resolve) => void engine.onLevels(resolve))
    await engine.start(config())
    const levels = await first
    expect(levels.system).toBeGreaterThan(0)
    expect(levels.system).toBeLessThanOrEqual(1)
    expect(levels.mic).toBe(0)
    await engine.stop()
  })

  it('does everything the recorder service asks for', async () => {
    const service = createEngineService({ adapter: createFakeEngine({ ffmpegPath, log }), config: () => config({ recordingFormat: 'mkv' }), log })
    const stats = new Promise<EngineStats>((resolve) => void service.onStats(resolve))
    await service.start()
    await service.setClipping(true)
    await service.setRecording(true)
    pass(3)
    expect(service.addMarker()).toBe(1)
    const clip = await service.saveClip({ startFresh: true })
    expect((await inspect(clip)).seconds).toBeCloseTo(3, 1)
    await expect(service.saveClip()).rejects.toMatchObject({ code: 'clip_too_short' })
    pass(2)
    expect((await inspect(await service.saveClip())).seconds).toBeCloseTo(2, 1)
    const picture = await service.screenshot()
    const recording = await service.setRecording(false)
    expect(recording).toEqual({ path: expect.stringMatching(/\.mkv$/), markers: [expect.closeTo(3000, -2)] })
    expect((await inspect(recording!.path)).seconds).toBeCloseTo(5, 1)
    expect([clip, picture, recording!.path].every((file) => existsSync(file))).toBe(true)
    expect((await stats).fps).toBeCloseTo(30, 0)
    expect(service.status()).toMatchObject({ clipping: true, recording: false, error: null, output: { width: 640, height: 360, fps: 30 } })
    await service.shutdown()
  })

  it('is not installed when ffmpeg is absent', () => {
    expect(createFakeEngine({ ffmpegPath, log }).isInstalled()).toBe(true)
    expect(createFakeEngine({ ffmpegPath: join(folder, 'nothing'), log }).isInstalled()).toBe(false)
  })
})
