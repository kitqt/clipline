// The two outputs that write files. osn reports what happens to them only through signals, never through exceptions.
import { estimateBytes } from '@shared/bitrate'
import type { EngineConfig } from '../../contracts'
import type { OsnSignal } from './osn'

/** Even a slow drive writes this much, so waiting longer for a clip makes no sense. */
const SLOW_BYTES_PER_SEC = 20_000_000

/** How long saving a clip may take: half a minute, and more for long clips at a high rate. */
export const saveLimitMs = ({ quality, clipLengthSec }: Pick<EngineConfig, 'quality' | 'clipLengthSec'>): number =>
  (30 + Math.ceil(estimateBytes(quality, clipLengthSec) / SLOW_BYTES_PER_SEC)) * 1000

export class OutputError extends Error {
  constructor(readonly signal: string, readonly code: number, message: string) {
    super(message)
    this.name = 'OutputError'
  }
}

interface Waiting {
  goal: string
  stopIsFine: boolean
  resolve(): void
  reject(error: Error): void
}

/** Lets one caller at a time wait for a signal, and reports an output that stops when nobody asked it to. */
export class SignalWaiter {
  private waiting: Waiting | null = null

  constructor(
    private readonly label: string,
    private readonly stoppedByItself: (reason: string) => void,
  ) {}

  /** Runs the action and waits for its signal. `stopIsFine`: a clean stop on the way to the goal is expected. */
  request(action: () => void, goal: string, limitMs: number, stopIsFine = false): Promise<void> {
    this.waiting?.reject(new Error(`${this.label}: a newer request took over`))
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => waiting.reject(new Error(`${this.label}: no "${goal}" within ${limitMs / 1000} s`)), limitMs)
      const settle = <T extends unknown[]>(finish: (...args: T) => void) => (...args: T): void => {
        clearTimeout(timer)
        if (this.waiting === waiting) this.waiting = null
        finish(...args)
      }
      const waiting: Waiting = { goal, stopIsFine, resolve: settle(resolve), reject: settle(reject) }
      this.waiting = waiting
      try {
        action()
      } catch (error) {
        waiting.reject(error as Error)
      }
    })
  }

  receive({ signal, code, error }: OsnSignal): void {
    const { waiting } = this
    const failure = (): OutputError => new OutputError(signal, code, `${this.label}: ${signal} (code ${code}) ${error}`.trim())
    if (signal === waiting?.goal && (code === 0 || signal === 'stop')) waiting.resolve()
    else if (signal === 'writing_error') waiting?.reject(failure())
    else if (signal === 'stop' && !(waiting?.stopIsFine && code === 0)) {
      if (waiting) waiting.reject(failure())
      else this.stoppedByItself(failure().message)
    }
  }
}

const pad = (value: number): string => String(value).padStart(2, '0')

/** What the engine calls a file it starts at this moment, for example "Clip 2026-12-21 15-08-37.mp4". */
export function fileName(prefix: string, at: number): string {
  const time = new Date(at)
  const day = [time.getFullYear(), pad(time.getMonth() + 1), pad(time.getDate())].join('-')
  return `${prefix} ${day} ${[time.getHours(), time.getMinutes(), time.getSeconds()].map(pad).join('-')}.mp4`
}
export const FILE_TIME = '%CCYY-%MM-%DD %hh-%mm-%ss'
