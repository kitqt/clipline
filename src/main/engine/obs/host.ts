// The process that holds osn. It is separate from the app because osn's calls block, freeze for good when the
// engine dies (macOS), and end the whole process when there is no connection.
import { mkdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { inspect } from 'node:util'
import type { Platform } from '@shared/types'
import { AppError } from '@shared/errors'
import type { FromHost, HostSetup, Question } from './link'
import type { Osn } from './osn'
import { Session } from './session'

const post = (message: FromHost): void => process.parentPort.postMessage(message)
let session: Session | null = null

function open({ module, pipe, dataDir }: HostSetup): void {
  const osn = createRequire(import.meta.url)(module) as Osn
  // The engine expects its data folder to have this name.
  const appDataPath = join(dataDir, 'slobs-client')
  mkdirSync(appDataPath, { recursive: true })
  // Never IPC.host(): on macOS it kills every OBS-based program's engine. The app starts its own instead.
  osn.NodeObs.IPC.connect(pipe)
  osn.NodeObs.SetWorkingDirectory(module)
  const code = osn.NodeObs.OBS_API_initAPI({
    language: 'en-US',
    appDataPath,
    version: '1.0.0',
    // Left empty, crash reports would go to Streamlabs. Nothing listens at this address.
    crashServerUrl: 'http://127.0.0.1:9/',
  })
  if (code !== 0) throw new Error(`The engine could not set itself up (code ${code})`)
  session = new Session({
    osn,
    platform: process.platform as Platform,
    dataDir: appDataPath,
    log: (message, detail) => post({ log: message, ...(detail === undefined ? {} : { detail: inspect(detail) }) }),
    onLevels: (levels) => post({ levels }),
    onFailure: (reason) => post({ failure: reason }),
  })
}

async function answer({ method, args }: Question): Promise<unknown> {
  if (method === 'open') return open(args[0] as HostSetup)
  if (!session) throw new Error('The engine is not open')
  return (session[method] as (...args: unknown[]) => unknown).apply(session, args)
}

process.parentPort.on('message', ({ data }: { data: Question }) => {
  answer(data).then(
    (value) => post({ answer: data.id, value }),
    (error: unknown) => {
      const message = error instanceof Error ? error.message : String(error)
      post({ answer: data.id, problem: { message, code: error instanceof AppError ? error.code : null } })
    },
  )
})
