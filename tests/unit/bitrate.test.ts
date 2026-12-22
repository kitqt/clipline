import { mkdtempSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import ffmpegStatic from 'ffmpeg-static'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { EngineConfig } from '../../src/main/contracts'
import { createFakeEngine } from '../../src/main/engine/fake'
import { chooseQuality, estimateBytes, KEYFRAME_SEC } from '@shared/bitrate'
import { CLIP_LENGTHS_SEC, DISCORD_LIMIT_BYTES, MAX_CLIP_SEC, MIN_CLIP_SEC } from '@shared/constants'
import { defaultAudio, defaultSettings } from '@shared/defaults'
import type { DiscordLimit } from '@shared/types'

const limits = Object.keys(DISCORD_LIMIT_BYTES) as DiscordLimit[]
const fit = (clipLengthSec: number, limit: DiscordLimit = 'standard') => chooseQuality({ mode: 'fit', clipLengthSec, limit, fps: 60 })

describe('choosing a quality that fits', () => {
  it('stays under the limit for every length and limit the app offers', () => {
    for (const limit of limits) {
      for (let seconds = MIN_CLIP_SEC; seconds <= MAX_CLIP_SEC; seconds++) {
        expect(estimateBytes(fit(seconds, limit), seconds), `${seconds} s, ${limit}`).toBeLessThan(DISCORD_LIMIT_BYTES[limit] * 0.95)
      }
    }
  })

  it('uses the room there is, up to the high-quality bitrate', () => {
    for (const seconds of CLIP_LENGTHS_SEC) {
      expect(estimateBytes(fit(seconds), seconds)).toBeGreaterThan(DISCORD_LIMIT_BYTES.standard * 0.9)
    }
    expect(fit(5).videoKbps).toBe(chooseQuality({ mode: 'high', clipLengthSec: 5, limit: 'standard', fps: 60 }).videoKbps)
  })

  it('steps down in picture size and says so as clips get longer', () => {
    expect(fit(15)).toMatchObject({ width: 1920, height: 1080, rating: 'good' })
    expect(fit(30)).toMatchObject({ width: 1920, height: 1080, rating: 'good' })
    expect(fit(60)).toMatchObject({ width: 1280, height: 720, rating: 'soft' })
    expect(fit(120)).toMatchObject({ width: 1280, height: 720, rating: 'poor' })
    expect(fit(60, 'level3')).toMatchObject({ width: 1920, height: 1080, rating: 'good' })
  })

  it('never gets better as clips get longer', () => {
    for (let seconds = MIN_CLIP_SEC; seconds < MAX_CLIP_SEC; seconds++) {
      expect(fit(seconds + 1).videoKbps).toBeLessThanOrEqual(fit(seconds).videoKbps)
    }
  })

  it('ignores the limit in high quality', () => {
    const quality = chooseQuality({ mode: 'high', clipLengthSec: 30, limit: 'standard', fps: 30 })
    expect(quality).toMatchObject({ width: 1920, height: 1080, fps: 30, rating: 'good' })
    expect(estimateBytes(quality, 30)).toBeGreaterThan(DISCORD_LIMIT_BYTES.standard)
  })
})

describe('choosing everything yourself', () => {
  const { video } = defaultSettings('darwin', '/clips')
  const custom = (changes: Partial<typeof video>, fps: 30 | 60 | 120 = 60) =>
    chooseQuality({ mode: 'custom', clipLengthSec: 30, limit: 'standard', fps, video: { ...video, ...changes } })

  it('does what was asked', () => {
    expect(custom({ height: 1440, codec: 'hevc', kbps: 12_000 })).toMatchObject({ width: 2560, height: 1440, codec: 'hevc', rateControl: 'vbr', videoKbps: 12_000 })
    expect(chooseQuality({ mode: 'custom', clipLengthSec: 30, limit: 'standard', fps: 60, video, audioKbps: 256, separateTracks: true })).toMatchObject({ audioKbps: 256, audioTracks: 3 })
  })

  it('guesses sizes for a constant look: more for better, bigger and faster pictures, less for newer kinds', () => {
    const guess = (changes: Partial<typeof video>, fps?: 30 | 60 | 120) => custom({ rateControl: 'quality', ...changes }, fps).videoKbps
    expect(guess({ quality: 60 })).toBeGreaterThan(5_000)
    expect(guess({ quality: 60 })).toBeLessThan(10_000)
    expect(guess({ quality: 80 })).toBeGreaterThan(guess({ quality: 60 }))
    expect(guess({ height: 2160 })).toBeGreaterThan(guess({ height: 1080 }))
    expect(guess({}, 120)).toBeGreaterThan(guess({}, 60))
    expect(guess({ codec: 'av1' })).toBeLessThan(guess({ codec: 'h264' }))
  })
})

describe('real files', () => {
  const folder = mkdtempSync(join(tmpdir(), 'clipline-fit-'))
  afterEach(() => {
    vi.useRealTimers()
    rmSync(folder, { recursive: true, force: true })
  })

  it.each([15, 30, 60])('a %i s clip is under the standard limit', async (seconds) => {
    vi.useFakeTimers({ toFake: ['Date'] })
    const engine = createFakeEngine({ ffmpegPath: ffmpegStatic as unknown as string, log: () => undefined })
    // A real replay starts on the keyframe before, so allow for the longest clip that setting can produce.
    const longest = seconds + KEYFRAME_SEC
    const config: EngineConfig = {
      quality: fit(seconds), clipLengthSec: longest, saveFolder: folder,
      scenes: { activeSceneId: 'a', scenes: [] }, audio: defaultAudio(),
      recordingQuality: null, recordingFormat: 'mp4', encoder: 'auto', effort: 'balanced', showCursor: true, transition: 'cut',
    }
    await engine.start(config)
    await engine.startBuffer()
    vi.setSystemTime(Date.now() + 120_000)
    const { size } = statSync(await engine.saveBuffer())
    await engine.stop()
    expect(size).toBeLessThan(DISCORD_LIMIT_BYTES.standard)
    expect(size).toBeGreaterThan(DISCORD_LIMIT_BYTES.standard * 0.85)
    expect(size / estimateBytes(config.quality, seconds)).toBeCloseTo(1, 1)
  })
})
