// Questions and answers between the app and the engine's own process, where every call blocks.
import type { AudioLevels } from '@shared/types'
import { AppError } from '@shared/errors'
import type { Session } from './session'

export interface HostSetup {
  /** The unpacked obs-studio-node folder */
  module: string
  pipe: string
  /** Where the engine keeps its own settings and logs */
  dataDir: string
}

/** What the app can ask. `open` comes first, `stop` last; the rest are the session's own methods. */
export type HostMethods = { open(setup: HostSetup): void } & Pick<
  Session,
  | 'start' | 'configure' | 'startBuffer' | 'stopBuffer' | 'saveBuffer' | 'startRecording' | 'stopRecording'
  | 'screenshot' | 'stats' | 'captureOptions' | 'applyScenes' | 'applyAudio' | 'refreshScreens' | 'refreshAppSound' | 'showPreview' | 'hidePreview' | 'ping' | 'stop'
>
export type HostMethod = keyof HostMethods

export interface Question {
  id: number
  method: HostMethod
  args: unknown[]
}
export type FromHost =
  | { answer: number; value: unknown }
  | { answer: number; problem: { message: string; code: string | null } }
  | { levels: AudioLevels }
  | { failure: string }
  | { log: string; detail?: string }

interface Pending {
  resolve(value: unknown): void
  reject(error: Error): void
  timer: NodeJS.Timeout
}

export interface Link {
  call<M extends HostMethod>(method: M, limitMs: number, ...args: Parameters<HostMethods[M]>): Promise<Awaited<ReturnType<HostMethods[M]>>>
  receive(message: FromHost): void
  /** Fails everything still waiting, and every later call */
  close(reason: string): void
  isIdle(): boolean
}

export function createLink(options: {
  post: (question: Question) => void
  onLevels: (levels: AudioLevels) => void
  onFailure: (reason: string) => void
  onLog: (message: string, detail?: string) => void
}): Link {
  const pending = new Map<number, Pending>()
  let nextId = 0
  let closed: string | null = null

  function settle(id: number): Pending | undefined {
    const waiting = pending.get(id)
    clearTimeout(waiting?.timer)
    pending.delete(id)
    return waiting
  }

  return {
    call: (method, limitMs, ...args) =>
      new Promise((resolve, reject) => {
        if (closed !== null) return reject(new Error(closed))
        const id = ++nextId
        // A dead engine leaves calls hanging for good, so no answer in time means it has to be replaced.
        const timer = setTimeout(() => {
          const reason = `The engine did not answer "${method}" within ${limitMs / 1000} s`
          settle(id)?.reject(new Error(reason))
          options.onFailure(reason)
        }, limitMs)
        pending.set(id, { resolve: resolve as (value: unknown) => void, reject, timer })
        options.post({ id, method, args })
      }),
    receive(message) {
      if ('levels' in message) options.onLevels(message.levels)
      else if ('failure' in message) options.onFailure(message.failure)
      else if ('log' in message) options.onLog(message.log, message.detail)
      else if ('problem' in message) {
        const { code, message: text } = message.problem
        settle(message.answer)?.reject(code ? new AppError(code, text) : new Error(text))
      } else settle(message.answer)?.resolve(message.value)
    },
    close(reason) {
      closed = reason
      for (const id of [...pending.keys()]) settle(id)?.reject(new Error(reason))
    },
    isIdle: () => pending.size === 0,
  }
}
