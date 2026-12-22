// Runs ffmpeg for the editor: with progress, at low priority, and stoppable at any moment.
import { spawn } from 'node:child_process'
import { constants, setPriority } from 'node:os'
import { AppError } from '@shared/errors'
import type { Log } from '../contracts'
import { errorCode } from './files'

const MAX_OUTPUT_CHARS = 100_000
const LOG_TAIL_CHARS = 1_500

export interface Task {
  name: string
  args: string[]
  signal: AbortSignal
  /** Where relative names in `args` are looked up */
  cwd?: string
  /** `ffmpeg -i` without an output always exits with 1 */
  anyExitCode?: boolean
  /** Finding no picture is not a problem */
  mayBeEmpty?: boolean
  /** Seconds of the result that are finished */
  onTime?: (seconds: number) => void
}
/** Resolves with what ffmpeg printed. Rejects with an AppError */
export type Run = (task: Task) => Promise<string>

export const cancelled = (): AppError => new AppError('cancelled', 'Cancelled.')

export function createRunner({ ffmpegPath, log }: { ffmpegPath: string; log: Log }): Run {
  return ({ name, args, signal, cwd, anyExitCode, mayBeEmpty, onTime }) =>
    new Promise((done, fail) => {
      if (signal.aborted) return fail(cancelled())
      const child = spawn(ffmpegPath, ['-hide_banner', '-nostdin', '-nostats', '-progress', 'pipe:1', '-stats_period', '0.1', ...args], {
        cwd,
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
      })
      // Games come first.
      try {
        if (child.pid) setPriority(child.pid, constants.priority.PRIORITY_BELOW_NORMAL)
      } catch {
        // Already finished.
      }
      let printed = ''
      child.stderr.setEncoding('utf8').on('data', (text: string) => (printed = (printed + text).slice(-MAX_OUTPUT_CHARS)))
      child.stdout.setEncoding('utf8').on('data', (text: string) => {
        const time = [...text.matchAll(/^out_time_us=(\d+)/gm)].at(-1)
        if (time) onTime?.(Number(time[1]) / 1e6)
      })

      const kill = (): void => void child.kill('SIGKILL')
      signal.addEventListener('abort', kill)
      process.once('exit', kill)
      const settle = (problem: string | null): void => {
        signal.removeEventListener('abort', kill)
        process.off('exit', kill)
        if (signal.aborted) return fail(cancelled())
        if (!problem) return done(printed)
        log('editor', `${name} failed: ${problem}`, printed.slice(-LOG_TAIL_CHARS))
        fail(explain(printed))
      }
      child.on('error', (error) => settle(error.message))
      // 'close' rather than 'exit': by then all output has arrived and the files are released.
      child.on('close', (code) => {
        if (anyExitCode) settle(null)
        else if (code !== 0) settle(`exit code ${code}`)
        // Old versions of ffmpeg report success for both.
        else settle(DISK_FULL.test(printed) || (!mayBeEmpty && NOTHING.test(printed)) ? 'nothing useful was written' : null)
      })
    })
}

const DISK_FULL = /no space left on device|not enough space on the disk/i
const NOTHING = /output file is empty|nothing was (written|encoded)/i

/** What went wrong, for the person: from what ffmpeg printed, or from an error of the file system. */
export function explain(problem: unknown): AppError {
  if (problem instanceof AppError) return problem
  const text = typeof problem === 'string' ? problem : errorCode(problem)
  if (DISK_FULL.test(text) || /^(ENOSPC|EDQUOT)$/.test(text)) {
    return new AppError('disk_full', 'Your disk is full. Free some space, then try again.')
  }
  if (/permission denied|read-only file system|no such file or directory|^(EACCES|EPERM|EROFS|ENOENT)$/i.test(text)) {
    return new AppError('folder_not_writable', 'Nothing can be saved in that folder. Choose another folder and try again.')
  }
  if (/no decoder found|decoder .* not found|decoding requested, but/i.test(text)) return cannotEdit()
  if (NOTHING.test(text) || /invalid data found|moov atom not found|does not contain any stream|matches no streams/i.test(text)) return cannotRead()
  return new AppError('edit_failed', 'That did not work. Try again, and restart the app if it keeps happening.')
}

export const cannotRead = (): AppError => new AppError('cannot_read', 'This clip cannot be read. The file may be damaged or unfinished.')
export const cannotEdit = (what = 'This clip'): AppError =>
  new AppError('cannot_edit', `${what} is saved in a format that can be shortened here, but not changed in any other way. For clips you want to edit, choose H.264 in Settings.`)
