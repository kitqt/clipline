import { spawn, type ChildProcess } from 'node:child_process'
import { mkdir, open, rm } from 'node:fs/promises'
import { join } from 'node:path'
import type { Quality } from '@shared/bitrate'

const pad = (value: number): string => String(value).padStart(2, '0')

/** "2026-12-21 14-31-05" in local time; colons are not allowed in Windows file names. */
function timestamp(date: Date): string {
  const day = [date.getFullYear(), pad(date.getMonth() + 1), pad(date.getDate())].join('-')
  return `${day} ${[date.getHours(), date.getMinutes(), date.getSeconds()].map(pad).join('-')}`
}

/** Creates an empty file under an unused name, so two saves in the same second cannot pick the same one. */
export async function reserveFile(folder: string, prefix: string, extension: string, date = new Date()): Promise<string> {
  await mkdir(folder, { recursive: true })
  for (let copy = 1; ; copy++) {
    const file = join(folder, `${prefix} ${timestamp(date)}${copy > 1 ? ` (${copy})` : ''}.${extension}`)
    try {
      await (await open(file, 'wx')).close()
      return file
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
    }
  }
}

const QUIET = ['-hide_banner', '-loglevel', 'error', '-y']

/**
 * Moving test pattern (with its own running timer), padded to exactly the asked-for bitrate and always H.264. The low tone
 * stands for the computer's sound, the high one for the microphone.
 */
function videoArguments(file: string, seconds: number, quality: Quality): string[] {
  const { width, height, fps, videoKbps, audioKbps, audioTracks } = quality
  const duration = seconds.toFixed(3)
  const rate = `${videoKbps}k`
  const tone = (frequency: number): string[] => ['-f', 'lavfi', '-i', `sine=frequency=${frequency}:sample_rate=48000:duration=${duration}`]
  return [
    ...QUIET,
    '-f', 'lavfi', '-i', `testsrc2=size=${width}x${height}:rate=${fps}:duration=${duration}`,
    ...tone(440), ...tone(880),
    '-filter_complex', '[1:a][2:a]amix=inputs=2[mixed]',
    '-map', '0:v', '-map', '[mixed]', ...(audioTracks === 3 ? ['-map', '1:a', '-map', '2:a'] : []),
    '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
    '-b:v', rate, '-minrate', rate, '-maxrate', rate, '-bufsize', rate, '-x264-params', 'nal-hrd=cbr',
    '-g', String(fps), '-keyint_min', String(fps), '-sc_threshold', '0',
    '-c:a', 'aac', '-b:a', `${audioKbps}k`, '-ac', '2',
    file,
  ]
}

/** One picture of the same pattern, a different one every tenth of a second. */
function pictureArguments(file: string, { width, height }: Quality): string[] {
  const at = ((Date.now() / 1000) % 10).toFixed(1)
  return [...QUIET, '-ss', at, '-f', 'lavfi', '-i', `testsrc2=size=${width}x${height}:rate=10`, '-frames:v', '1', '-update', '1', file]
}

/** Runs ffmpeg jobs and can end them all at once, as happens when a real engine dies. */
export class Renderer {
  private readonly running = new Set<ChildProcess>()

  constructor(private readonly ffmpegPath: string) {}

  killAll(): void {
    for (const child of this.running) child.kill('SIGKILL')
  }

  video(file: string, seconds: number, quality: Quality): Promise<void> {
    return this.write(file, videoArguments(file, seconds, quality))
  }

  picture(file: string, quality: Quality): Promise<void> {
    return this.write(file, pictureArguments(file, quality))
  }

  private async write(file: string, args: string[]): Promise<void> {
    try {
      await this.run(args)
    } catch (error) {
      await rm(file, { force: true })
      throw error
    }
  }

  private run(args: string[]): Promise<void> {
    return new Promise((resolve, reject) => {
      const child = spawn(this.ffmpegPath, args, { stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true })
      let problem = ''
      this.running.add(child)
      child.stderr.on('data', (chunk) => (problem = (problem + chunk).slice(-2000)))
      child.on('error', (error) => {
        this.running.delete(child)
        reject(error)
      })
      child.on('close', (code) => {
        this.running.delete(child)
        if (code === 0) resolve()
        else reject(new Error(`ffmpeg ended with ${code ?? 'a signal'}: ${problem.trim()}`))
      })
    })
  }
}
