// Everything that runs ffmpeg. There is no ffprobe, so files are inspected by reading what `ffmpeg -i` prints.
import { spawn } from 'node:child_process'
import { rmSync } from 'node:fs'
import { rename, rm, stat } from 'node:fs/promises'
import { extname, resolve } from 'node:path'
import type { Log, MediaInfo, MediaTools } from '../contracts'
import { whenFree } from './files'

const PROBE_TIMEOUT_MS = 15_000
const THUMBNAIL_TIMEOUT_MS = 20_000
/** A recording that was never finished has no index, so all of it is read. */
const SEARCH_TIMEOUT_MS = 60_000
/** Copying a long recording on a slow external drive takes minutes. */
const TRIM_TIMEOUT_MS = 15 * 60_000

const MAX_OUTPUT_CHARS = 200_000
const LOG_TAIL_CHARS = 1_500

const THUMBNAIL_WIDTH = 640
/** How far past the requested moment to look for a picture that is not dark, and how far at other moments. */
const SEARCH_SEC = 10
const GLANCE_SEC = 1
/** Where else to look, as shares of the length. */
const GLANCES = [0, 0.2, 0.4, 0.6, 0.8, 0.97]
/** Black is 16 in video. A little more allows for noise from compressing, and is still invisible on a screen. */
const BLACK_LEVEL = 20

/** Lets a picture through when less than this share of it (in percent) is darker than `level`. */
const brighterThan = (level: number, share: number): string =>
  `blackframe=amount=0:threshold=${level},metadata=mode=select:key=lavfi.blackframe.pblack:value=${share}:function=less`
/** Not just a loading screen or a fade. */
const NOT_DARK = brighterThan(24, 95)
/** Has at least one point that is not black: the share is a whole number, rounded down. ffmpeg's "less" also lets equal values through. */
const NOT_BLACK = brighterThan(BLACK_LEVEL + 1, 99.5)

/** ffmpeg starts at the keyframe before the wanted one unless it is asked for slightly more: in MP4 files because times are rounded... */
const ROUNDING_MARGIN_US = 2_000
/** ...and in MKV and WebM files because it goes back 3/23 of a second when there are B-frames. */
const MKV_MARGIN_US = 131_000

/** ffmpeg's name for what these files are; everything else becomes an MP4. */
const FORMATS: Record<string, string> = { '.mkv': 'matroska', '.webm': 'webm', '.mov': 'mov' }

interface RunOptions {
  timeoutMs: number
  /** `ffmpeg -i` without an output always exits with 1 */
  anyExitCode?: boolean
  /** Deleted if the app quits while ffmpeg is still writing it */
  partialFile?: string
}

export function createMediaTools({ ffmpegPath, log }: { ffmpegPath: string; log: Log }): MediaTools {
  function run(task: string, args: string[], options: RunOptions): Promise<{ stdout: string; stderr: string }> {
    return new Promise((done, fail) => {
      const child = spawn(ffmpegPath, ['-hide_banner', '-nostdin', '-nostats', ...args], {
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
      })
      let stdout = ''
      let stderr = ''
      let timedOut = false
      child.stdout.setEncoding('utf8').on('data', (text: string) => (stdout = (stdout + text).slice(-MAX_OUTPUT_CHARS)))
      child.stderr.setEncoding('utf8').on('data', (text: string) => (stderr = (stderr + text).slice(-MAX_OUTPUT_CHARS)))

      const timer = setTimeout(() => {
        timedOut = true
        child.kill('SIGKILL')
      }, options.timeoutMs)
      const onAppExit = (): void => {
        child.kill('SIGKILL')
        if (options.partialFile) rmSync(options.partialFile, { force: true })
      }
      process.once('exit', onAppExit)

      const settle = (problem: string | null): void => {
        clearTimeout(timer)
        process.off('exit', onAppExit)
        if (!problem) return done({ stdout, stderr })
        log('media', `${task} failed: ${problem}`, stderr.slice(-LOG_TAIL_CHARS))
        fail(new Error(`ffmpeg ${task} failed: ${problem}`))
      }
      child.on('error', (error) => settle(error.message))
      // 'close' rather than 'exit': by then all output has arrived and the files are released.
      child.on('close', (code) => {
        if (timedOut) settle(`no result after ${options.timeoutMs / 1000} s`)
        else settle(code === 0 || options.anyExitCode ? null : `exit code ${code}`)
      })
    })
  }

  async function probe(file: string): Promise<MediaInfo> {
    const { stderr } = await run('probe', input(file), { timeoutMs: PROBE_TIMEOUT_MS, anyExitCode: true })
    const info = parseMediaInfo(stderr)
    if (info) return info
    log('media', 'probe failed: no video found', stderr.slice(-LOG_TAIL_CHARS))
    throw new Error('ffmpeg probe failed: no video found')
  }

  /** Writes the first picture near this moment that passes the filter. False when none does. */
  async function picture(file: string, output: string, atMs: number, spanSec: number, filter = 'null'): Promise<boolean> {
    await run('thumbnail', [
      '-ss', seconds(atMs), '-t', String(spanSec), ...input(file),
      '-map', '0:v:0', '-vf', `${filter},scale=${THUMBNAIL_WIDTH}:-2`, '-frames:v', '1', '-pix_fmt', 'yuvj420p', '-q:v', '4',
      '-f', 'image2', '-update', '1', '-y', fileUrl(output),
    ], { timeoutMs: THUMBNAIL_TIMEOUT_MS })
    // ffmpeg also exits with 0 when no picture matched.
    return hasContent(output)
  }

  async function thumbnail(file: string, output: string, atMs: number): Promise<{ black: boolean }> {
    try {
      // A picture from an earlier time must not pass for a new one.
      await rm(output, { force: true })
      if (await picture(file, output, atMs, SEARCH_SEC, NOT_DARK)) return { black: false }
      const { durationMs } = await probe(file)
      const glances = [...new Set(GLANCES.map((share) => Math.round(share * durationMs)))]
      for (const at of glances) if (await picture(file, output, at, GLANCE_SEC, NOT_DARK)) return { black: false }
      // Dark everywhere. It may just be a dark game, so look for anything at all.
      if (await picture(file, output, atMs, SEARCH_SEC, NOT_BLACK)) return { black: false }
      for (const at of glances) if (await picture(file, output, at, GLANCE_SEC, NOT_BLACK)) return { black: false }
      if ((await picture(file, output, atMs, SEARCH_SEC)) || (await picture(file, output, 0, SEARCH_SEC))) return { black: true }
      throw new Error('ffmpeg thumbnail failed: no picture found')
    } catch (error) {
      await rm(output, { force: true })
      throw error
    }
  }

  /** The keyframe ffmpeg starts with when it is asked for this moment. Both in microseconds */
  async function keyframeFor(file: string, us: number): Promise<number> {
    const { stdout } = await run('keyframe search', [
      '-ss', (us / 1e6).toFixed(6), ...input(file),
      '-map', '0:v:0', '-c', 'copy', '-copyts', '-start_at_zero', '-frames:v', '1', '-f', 'framecrc', 'pipe:1',
    ], { timeoutMs: SEARCH_TIMEOUT_MS })
    const timebase = /^#tb 0: (\d+)\/(\d+)/m.exec(stdout)
    const packet = /^0,\s*-?\d+,\s*(-?\d+),/m.exec(stdout)
    if (!timebase || !packet) throw new Error('ffmpeg keyframe search failed: no keyframe found')
    // Rounded up, because seeking to even slightly before a keyframe lands on the one before it.
    return Math.max(0, Math.ceil((Number(packet[1]) * Number(timebase[1]) * 1e6) / Number(timebase[2])))
  }

  /** What to ask ffmpeg for so that it starts with the keyframe at or before this moment, and how much later than that keyframe it is. */
  async function startOfCut(file: string, ms: number): Promise<{ startUs: number; margin: number }> {
    const us = Math.max(0, ms) * 1000
    const [near, later] = await Promise.all([keyframeFor(file, us), keyframeFor(file, us + MKV_MARGIN_US)])
    const keyframe = later <= us + 1000 ? later : near
    for (const margin of [0, ROUNDING_MARGIN_US, MKV_MARGIN_US]) {
      if ((await keyframeFor(file, keyframe + margin)) === keyframe) return { startUs: keyframe + margin, margin }
    }
    throw new Error('ffmpeg keyframe search failed: no way to start there')
  }

  /**
   * Cutting anywhere but on a keyframe makes ffmpeg store the extra lead-in and hide it with an edit list or
   * negative timestamps, which some players show as a frozen or black start. So the cut begins exactly on a keyframe.
   */
  async function trim(file: string, output: string, startMs: number, endMs: number): Promise<void> {
    const partialFile = `${output}.part`
    const format = FORMATS[extname(output).toLowerCase()] ?? 'mp4'
    try {
      const { codec } = await probe(file)
      const { startUs, margin } = await startOfCut(file, startMs)
      await run('trim', [
        '-ss', (startUs / 1e6).toFixed(6), '-to', seconds(endMs), ...input(file),
        '-map', '0:v:0', '-map', '0:a?', '-c', 'copy',
        // Moves the beginning back onto the keyframe.
        ...(margin ? ['-avoid_negative_ts', 'make_zero'] : []),
        ...(format === 'mp4' || format === 'mov' ? ['-movflags', '+faststart'] : []),
        // Apple's players only accept HEVC under this name.
        ...(format === 'mp4' && codec === 'hevc' ? ['-tag:v', 'hvc1'] : []),
        '-f', format, '-y', fileUrl(partialFile),
      ], { timeoutMs: TRIM_TIMEOUT_MS, partialFile })
      if ((await probe(partialFile)).durationMs === 0) throw new Error('ffmpeg trim failed: the result is empty')
      await whenFree(() => rename(partialFile, output))
    } catch (error) {
      await rm(partialFile, { force: true })
      throw error
    }
  }

  return { probe, thumbnail, trim }
}

/** The explicit prefix stops names such as "-x.mp4" or "a:b.mp4" being read as an option or a protocol. */
const fileUrl = (path: string): string => `file:${resolve(path)}`

/** The whitelist stops a playlist disguised as a video from opening other files or web addresses. */
const input = (path: string): string[] => ['-protocol_whitelist', 'file', '-i', fileUrl(path)]

const seconds = (ms: number): string => (Math.max(0, ms) / 1000).toFixed(3)

const hasContent = (file: string): Promise<boolean> => stat(file).then((info) => info.size > 0, () => false)

/** Reads the description that ffmpeg prints for an input file. Null when it has no video. */
export function parseMediaInfo(text: string): MediaInfo | null {
  const streams = text.split(/\r?\n/).filter((line) => /^\s*Stream #0:\d+/.test(line))
  const video = streams.find((line) => line.includes(': Video: ') && !line.includes('(attached pic)')) ?? ''
  const size = /, (\d{2,5})x(\d{2,5})(?=[ ,]|$)/.exec(video)
  if (!size) return null
  const rate = /, (\d+(?:\.\d+)?)(k?) (?:fps|tbr)/.exec(video)
  // Phones store upright videos lying down, with a note to turn them.
  const [width, height] = /displaymatrix: rotation of -?(90|270)\./.test(text) ? [size[2], size[1]] : [size[1], size[2]]
  const time = /^ {2}Duration: (\d+):(\d\d):(\d\d(?:\.\d+)?),/m.exec(text)
  return {
    durationMs: time ? Math.round((Number(time[1]) * 3600 + Number(time[2]) * 60 + Number(time[3])) * 1000) : 0,
    width: Number(width),
    height: Number(height),
    fps: rate ? Number(rate[1]) * (rate[2] ? 1000 : 1) : 0,
    codec: /: Video: (\w+)/.exec(video)![1]!,
    audioTracks: streams.filter((line) => line.includes(': Audio: ')).length,
  }
}
