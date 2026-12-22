import { execFileSync, spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { rename } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import ffmpegStatic from 'ffmpeg-static'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { createMediaTools, parseMediaInfo } from '../../src/main/library/media'

vi.mock('node:fs/promises', async (original) => {
  const real = await original<typeof import('node:fs/promises')>()
  return { ...real, rename: vi.fn(real.rename) }
})

/** Set CLIPLINE_TEST_FFMPEG to try the copy that comes with the engine. */
const encoder = ffmpegStatic as unknown as string
const ffmpeg = process.env['CLIPLINE_TEST_FFMPEG'] ?? encoder
const quotes = process.platform === 'win32' ? '' : `"`
const awkwardName = `-it's ${quotes}große${quotes} 100%03d クリップ; $(x).mp4`

let dir: string
const at = (name: string): string => join(dir, name)
const log = vi.fn()
const media = createMediaTools({ ffmpegPath: ffmpeg, log })

const run = (...args: string[]): string => execFileSync(encoder, ['-v', 'error', '-nostdin', '-y', ...args], { encoding: 'utf8', maxBuffer: 1e8 })
const encode = ['-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p']

/** Decodes the video and returns [presentation time, checksum] of every frame shown. */
function frames(file: string, ...inputOptions: string[]): [number, string][] {
  return run(...inputOptions, '-i', file, '-map', '0:v', '-fps_mode', 'passthrough', '-enc_time_base', '1:1000', '-f', 'framemd5', '-')
    .split('\n')
    .filter((line) => line && !line.startsWith('#'))
    .map((line) => line.split(',').map((part) => part.trim()))
    .map((parts) => [Number(parts[2]), parts[5]!])
}

/** What `ffmpeg -i` prints. */
const printed = (file: string): string => spawnSync(encoder, ['-hide_banner', '-i', file], { encoding: 'utf8' }).stderr

const brightness = (image: string): number =>
  execFileSync(encoder, ['-v', 'error', '-i', image, '-vf', 'scale=1:1,format=gray', '-f', 'rawvideo', '-'])[0]!

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'clipline media '))
  // B-frames and a keyframe every second, like a real recording.
  run(
    '-f', 'lavfi', '-i', 'testsrc2=s=320x180:r=30', '-f', 'lavfi', '-i', 'sine=r=48000', '-t', '6',
    '-c:v', 'libx264', '-preset', 'veryfast', '-bf', '2', '-g', '30', '-keyint_min', '30', '-sc_threshold', '0', '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', at('source.mp4'),
  )
  run('-f', 'lavfi', '-i', 'color=black:s=320x180:r=30:d=1.5', '-f', 'lavfi', '-i', 'color=white:s=320x180:r=30:d=1',
    '-filter_complex', '[0][1]concat=n=2', ...encode, at('black-start.mp4'))
  run('-f', 'lavfi', '-i', 'color=black:s=320x180:r=30:d=12', ...encode, at('black.mp4'))
  // A night scene: nearly everything is black, with a few dim stars.
  run('-f', 'lavfi', '-i', 'color=black:s=320x180:r=30:d=12', '-vf', 'drawbox=x=60:y=40:w=6:h=6:color=0x303030:t=fill', ...encode, at('night.mp4'))
  run('-f', 'lavfi', '-i', 'color=black:s=320x180:r=30:d=12', '-vf', `drawbox=x=0:y=0:w=320:h=180:color=white:t=fill:enable='between(t,2.2,3.2)'`,
    ...encode, at('short-flash.mp4'))
  // Three sound tracks, as the engine writes them when computer sound and microphone are kept apart.
  run('-f', 'lavfi', '-i', 'testsrc2=s=320x180:r=60', ...[300, 600, 900].flatMap((tone) => ['-f', 'lavfi', '-i', `sine=f=${tone}:r=48000`]),
    '-map', '0', '-map', '1', '-map', '2', '-map', '3', '-t', '6', ...encode, '-bf', '2', '-g', '60', '-c:a', 'aac', at('tracks.mkv'))
  run('-i', at('tracks.mkv'), '-map', '0', '-c', 'copy', at('tracks.mov'))
  run('-f', 'lavfi', '-i', 'testsrc2=s=320x180:r=30:d=4', '-c:v', 'libx265', '-x265-params', 'log-level=none:keyint=30', '-pix_fmt', 'yuv420p', at('hevc.mkv'))
  run('-f', 'lavfi', '-i', 'testsrc2=s=1280x720', '-frames:v', '1', at('picture.png'))
  run('-f', 'lavfi', '-i', 'color=black:s=1280x720', '-frames:v', '1', at('black.png'))
  run('-f', 'lavfi', '-i', 'sine=d=1', '-c:a', 'aac', at('sound-only.mp4'))
  writeFileSync(at('broken.mp4'), 'this is not a video')
})
afterAll(() => rmSync(dir, { recursive: true, force: true }))
beforeEach(() => log.mockClear())

describe('probe', () => {
  it('reads length, size, speed, kind and sound tracks', async () => {
    const info = await media.probe(at('source.mp4'))
    expect(info).toMatchObject({ width: 320, height: 180, fps: 30, codec: 'h264', audioTracks: 1 })
    expect(Math.abs(info.durationMs - 6000)).toBeLessThan(60)
    expect(await media.probe(at('black.mp4'))).toMatchObject({ audioTracks: 0 })
    expect(await media.probe(at('tracks.mkv'))).toMatchObject({ fps: 60, codec: 'h264', audioTracks: 3 })
    expect(await media.probe(at('hevc.mkv'))).toMatchObject({ width: 320, height: 180, fps: 30, codec: 'hevc' })
    expect(await media.probe(at('picture.png'))).toMatchObject({ width: 1280, height: 720, durationMs: 0 })
  })

  it('rejects files without a video and logs what ffmpeg said', async () => {
    await expect(media.probe(at('broken.mp4'))).rejects.toThrow('no video found')
    expect(log.mock.calls[0]![2]).toMatch(/Invalid data/)
    await expect(media.probe(at('sound-only.mp4'))).rejects.toThrow('no video found')
    await expect(media.probe(at('missing.mp4'))).rejects.toThrow()
  })

  it('rejects when ffmpeg itself is missing', async () => {
    const tools = createMediaTools({ ffmpegPath: at('no-such-program'), log })
    await expect(tools.probe(at('source.mp4'))).rejects.toThrow('ENOENT')
  })

  it('is not fooled by names, tags or cover art', () => {
    const info = parseMediaInfo([
      `Input #0, mov,mp4, from 'file:/clips/Duration: 09:09:09.00, Video: h264, 99x99.mp4':`,
      '  Metadata:',
      '    title           : Stream #0:0: Video: h264, 11x11',
      '  Duration: 01:02:03.45, start: 0.000000, bitrate: 846 kb/s',
      '  Stream #0:0[0x1]: Video: mjpeg (Baseline), yuvj420p, 600x600, 90k tbr (attached pic)',
      '  Stream #0:1[0x2](und): Video: h264 (High) (avc1 / 0x31637661), yuv420p(tv, bt709), 2560x1440 [SAR 1:1 DAR 16:9], 60 fps',
    ].join('\n'))
    expect(info).toEqual({ durationMs: 3_723_450, width: 2560, height: 1440, fps: 60, codec: 'h264', audioTracks: 0 })
  })

  it.each([['rotation of -90.00 degrees', 1080, 1920], ['rotation of 90.00 degrees', 1080, 1920], ['rotation of -180.00 degrees', 1920, 1080]])(
    'gives the size as it looks on screen: %s', (note, width, height) => {
      const text = ['  Duration: 00:00:05.00, start: 0', '  Stream #0:0[0x1](und): Video: h264 (High), yuv420p, 1920x1080, 30 fps', '    Side data:', `      displaymatrix: ${note}`].join('\n')
      expect(parseMediaInfo(text)).toMatchObject({ width, height, durationMs: 5000 })
    })
})

describe('thumbnail', () => {
  it('is a 640 wide JPEG that skips a black start', async () => {
    expect(await media.thumbnail(at('black-start.mp4'), at('bright.jpg'), 0)).toEqual({ black: false })
    expect(readFileSync(at('bright.jpg')).subarray(0, 2).toString('hex')).toBe('ffd8')
    expect(parseMediaInfo(printed(at('bright.jpg')))).toMatchObject({ width: 640, height: 360 })
    expect(brightness(at('bright.jpg'))).toBeGreaterThan(200)
  })

  it('still makes a picture when the moment is past the end', async () => {
    expect(await media.thumbnail(at('source.mp4'), at('late.jpg'), 60_000)).toEqual({ black: false })
    expect(existsSync(at('late.jpg'))).toBe(true)
  })

  it('says so when there is nothing but black, in a video and in a picture', async () => {
    for (const name of ['black.mp4', 'black.png']) {
      expect(await media.thumbnail(at(name), at('dark.jpg'), 6000)).toEqual({ black: true })
      expect(existsSync(at('dark.jpg'))).toBe(true)
    }
    expect(await media.thumbnail(at('picture.png'), at('picture.jpg'), 0)).toEqual({ black: false })
  })

  it('does not call a dark game black', async () => {
    expect(await media.thumbnail(at('night.mp4'), at('night.jpg'), 6000)).toEqual({ black: false })
    expect(existsSync(at('night.jpg'))).toBe(true)
  })

  it('finds the one bright moment of a mostly black clip', async () => {
    expect(await media.thumbnail(at('short-flash.mp4'), at('flash.jpg'), 6000)).toEqual({ black: false })
    expect(brightness(at('flash.jpg'))).toBeGreaterThan(200)
  })

  it('leaves nothing behind when it fails, not even an older picture', async () => {
    writeFileSync(at('none.jpg'), 'old')
    await expect(media.thumbnail(at('broken.mp4'), at('none.jpg'), 0)).rejects.toThrow()
    expect(existsSync(at('none.jpg'))).toBe(false)
  })
})

describe('trim', () => {
  it('copies from the keyframe before the start, and really decodes', async () => {
    await media.trim(at('source.mp4'), at('cut.mp4'), 2400, 4500)

    const { durationMs, audioTracks } = await media.probe(at('cut.mp4'))
    expect(audioTracks).toBe(1)
    expect(durationMs).toBeGreaterThanOrEqual(2450)
    expect(durationMs).toBeLessThan(2650) // 2.0 to 4.5 s, and the last frames may overshoot a little

    const source = frames(at('source.mp4')).filter(([time]) => time >= 1999)
    const cut = frames(at('cut.mp4'))
    expect(cut[0]).toEqual([0, source[0]![1]])
    expect(cut.length).toBeGreaterThanOrEqual(75)
    // Same pictures in the same order. The very end may miss a B-frame.
    expect(cut.slice(0, 70).map(([, sum]) => sum)).toEqual(source.slice(0, 70).map(([, sum]) => sum))
  })

  it.each([['tracks.mkv', 'mp4'], ['tracks.mkv', 'mkv'], ['tracks.mov', 'mov'], ['tracks.mov', 'mp4']])('keeps all sound tracks from %s to %s', async (from, to) => {
    const output = at(`from-${from}.${to}`)
    await media.trim(at(from), output, 2100, 4000)
    const { durationMs, audioTracks, codec } = await media.probe(output)
    expect({ audioTracks, codec }).toEqual({ audioTracks: 3, codec: 'h264' })
    expect(Math.abs(durationMs - 2000)).toBeLessThan(100)
    // The keyframe at 2 seconds, and not one before it. Hidden pictures would show up in the second list.
    expect(frames(output)[0]![1]).toBe(frames(at(from))[120]![1])
    if (to !== 'mkv') expect(frames(output, '-ignore_editlist', '1')).toHaveLength(frames(output).length)
    // Every track still has its own tone: 300 Hz passes through zero about 600 times a second.
    const crossings = [0, 1, 2].map((track) => {
      const text = spawnSync(encoder, ['-hide_banner', '-i', output, '-map', `0:a:${track}`, '-af', 'astats', '-f', 'null', '-'], { encoding: 'utf8' }).stderr
      return Math.round((Number(/Zero crossings rate: ([\d.]+)/.exec(text)![1]) * 48_000) / 200)
    })
    expect(crossings).toEqual([3, 6, 9])
  })

  it('cuts HEVC without being able to show it, in the form Apple players accept', async () => {
    await media.trim(at('hevc.mkv'), at('hevc-cut.mp4'), 1100, 3000)
    expect(await media.probe(at('hevc-cut.mp4'))).toMatchObject({ codec: 'hevc', width: 320 })
    expect(printed(at('hevc-cut.mp4'))).toContain('hvc1')
  })

  it('hides no lead-in behind an edit list and puts the index first', async () => {
    await media.trim(at('source.mp4'), at('plain.mp4'), 2900, 5000)
    expect(frames(at('plain.mp4'), '-ignore_editlist', '1')).toHaveLength(frames(at('plain.mp4')).length)
    const bytes = readFileSync(at('plain.mp4')).toString('latin1')
    expect(bytes.indexOf('moov')).toBeLessThan(bytes.indexOf('mdat'))
  })

  it('waits for a virus scanner to let go of the new file, but not for other problems', async () => {
    const problem = (code: string) => Object.assign(new Error(code), { code })
    vi.mocked(rename).mockRejectedValueOnce(problem('EBUSY')).mockRejectedValueOnce(problem('EPERM'))
    await media.trim(at('source.mp4'), at('scanned.mp4'), 3000, 4000)
    expect(existsSync(at('scanned.mp4'))).toBe(true)

    vi.mocked(rename).mockRejectedValueOnce(problem('ENOSPC'))
    await expect(media.trim(at('source.mp4'), at('full.mp4'), 3000, 4000)).rejects.toThrow('ENOSPC')
    expect(readdirSync(dir).filter((name) => name.startsWith('full'))).toEqual([])
  })

  it('starts exactly on a keyframe when asked to', async () => {
    await media.trim(at('source.mp4'), at('exact.mp4'), 3000, 4000)
    expect((await media.probe(at('exact.mp4'))).durationMs).toBeLessThan(1150)
  })

  it('handles names with spaces, quotes, symbols and a leading dash', async () => {
    const source = at(awkwardName)
    writeFileSync(source, readFileSync(at('source.mp4')))
    await media.trim(source, at(`out ${awkwardName}`), 0, 1500)
    await media.thumbnail(at(`out ${awkwardName}`), at(`${awkwardName}.jpg`), 100)
    expect((await media.probe(at(`out ${awkwardName}`))).width).toBe(320)
    expect(existsSync(at(`${awkwardName}.jpg`))).toBe(true)
  })

  it('leaves no half file when it fails', async () => {
    const before = readdirSync(dir)
    await expect(media.trim(at('broken.mp4'), at('bad.mp4'), 0, 2000)).rejects.toThrow()
    await expect(media.trim(at('source.mp4'), join(dir, 'no such folder', 'x.mp4'), 0, 2000)).rejects.toThrow()
    expect(readdirSync(dir)).toEqual(before)
  })
})

describe.skipIf(process.platform === 'win32')('time limit', () => {
  afterEach(() => void vi.useRealTimers())

  it('stops ffmpeg when it hangs', async () => {
    writeFileSync(at('hang.sh'), '#!/bin/sh\nexec sleep 60\n')
    chmodSync(at('hang.sh'), 0o755)
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const probing = expect(createMediaTools({ ffmpegPath: at('hang.sh'), log }).probe(at('source.mp4'))).rejects.toThrow('no result after 15 s')
    await vi.advanceTimersByTimeAsync(15_000)
    await probing
  })
})
