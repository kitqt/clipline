// Starts and stops the engine program itself (obs64). Being its parent is the only dependable way to notice that it died.
import { spawn, execFile, type ChildProcess } from 'node:child_process'
import { closeSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { promisify } from 'node:util'
import { APP_NAME } from '@shared/constants'
import { AppError } from '@shared/errors'

const READY_LIMIT_MS = 30_000
const POLL_MS = 20
/** How Windows ends a program whose Microsoft runtime is missing (first) or too old. Nothing is written to the log then. */
const RUNTIME_PROBLEMS = ['exit code 3221225781', 'exit code 3221225785']

export interface Server {
  readonly pipe: string
  readonly pid: number
  /** Called once, with the reason, when the program ends in any way other than stop() */
  onExit(listener: (reason: string) => void): void
  /** Gives the program this long to end by itself, then ends it */
  stop(graceMs: number): Promise<void>
}

export interface ServerOptions {
  /** The unpacked obs-studio-node folder */
  module: string
  dataDir: string
  platform: NodeJS.Platform
}

class WrongVersion extends Error {
  constructor(readonly expected: string) {
    super(`The engine expects version "${expected}"`)
  }
}

/** The engine only accepts callers that name the version it was built as, and says which one when they get it wrong. */
let version = 'DEVMODE_VERSION'

export const serverProgram = (module: string, platform: NodeJS.Platform): string =>
  platform === 'win32' ? join(module, 'obs64.exe') : join(module, 'bin', 'obs64')

export async function startServer(options: ServerOptions): Promise<Server> {
  try {
    return await launch(options)
  } catch (error) {
    if (!(error instanceof WrongVersion) || error.expected === version) throw error
    version = error.expected
    return launch(options)
  }
}

const fifos = (pipe: string): string[] => [`/tmp/${pipe}-req`, `/tmp/${pipe}-rep`]

/** Looks without connecting: a connection would use up the engine's first client. */
function isListening(pipe: string, platform: NodeJS.Platform): boolean {
  if (platform !== 'win32') return fifos(pipe).every((file) => existsSync(file))
  try {
    return readdirSync('\\\\.\\pipe\\').includes(pipe)
  } catch {
    // The list cannot be read. Go on: the helper keeps trying to connect until the engine is there.
    return true
  }
}

/** On Windows the engine would ask obsproject.com for a newer list of games at every start. The list it comes with will do. */
export const serverEnvironment = (platform: NodeJS.Platform): NodeJS.ProcessEnv =>
  platform === 'win32' ? { ...process.env, OBS_WIN_CAPTURE_DISABLE_COMPAT_UPDATE: '1' } : process.env

/**
 * macOS ends a program that writes to another one that has just quit, as the engine does when a clip cannot be saved. Its
 * recording would be lost too. A shell can switch that off and then turn into the engine, which keeps the process id.
 */
const command = (program: string, args: string[], platform: NodeJS.Platform): [string, string[]] =>
  platform === 'win32' ? [program, args] : ['/bin/sh', ['-c', `trap '' PIPE; exec "$0" "$@"`, program, ...args]]

async function launch({ module, dataDir, platform }: ServerOptions): Promise<Server> {
  mkdirSync(dataDir, { recursive: true })
  const program = serverProgram(module, platform)
  const pipe = `clipline-${process.pid}-${Date.now().toString(36)}`
  const logFile = join(dataDir, 'engine.log')
  const pidFile = join(dataDir, 'engine.json')

  // A file rather than a pipe: the engine would stand still whenever the app is too busy to read.
  const output = openSync(logFile, 'w')
  const child = spawn(...command(program, [pipe, version, ...(platform === 'win32' ? [] : [program])], platform), {
    cwd: platform === 'win32' ? module : join(module, 'bin'),
    stdio: ['ignore', output, output],
    windowsHide: true,
    env: serverEnvironment(platform),
  })
  closeSync(output)
  const ended = whenEnded(child)
  const killNow = (): void => void child.kill('SIGKILL')
  process.once('exit', killNow)

  const cleanUp = (): void => {
    process.off('exit', killNow)
    for (const file of [pidFile, ...(platform === 'win32' ? [] : fifos(pipe))]) rmSync(file, { force: true })
  }
  const stop = async (graceMs: number): Promise<void> => {
    if (graceMs > 0) await Promise.race([ended.promise, sleep(graceMs)])
    if (!ended.reason) child.kill('SIGKILL')
    await ended.promise
  }
  void ended.promise.then(cleanUp)

  try {
    const deadline = Date.now() + READY_LIMIT_MS
    while (!isListening(pipe, platform)) {
      if (ended.reason) throw versionProblem(logFile) ?? startProblem(ended.reason)
      if (Date.now() > deadline) throw new Error('The engine took too long to start')
      await sleep(POLL_MS)
    }
  } catch (error) {
    await stop(0)
    throw error
  }
  writeFileSync(pidFile, JSON.stringify({ pid: child.pid, program }))

  let stopping = false
  return {
    pipe,
    pid: child.pid!,
    onExit: (listener) => void ended.promise.then((reason) => stopping || listener(reason)),
    stop(graceMs) {
      stopping = true
      return stop(graceMs)
    },
  }
}

function whenEnded(child: ChildProcess): { promise: Promise<string>; reason: string | null } {
  const state = { reason: null as string | null, promise: Promise.resolve('') }
  state.promise = new Promise((resolve) => {
    const end = (reason: string): void => {
      state.reason ??= reason
      resolve(state.reason)
    }
    child.once('exit', (code, signal) => end(signal ? `ended by ${signal}` : `exit code ${code}`))
    // The program is missing or may not be run.
    child.once('error', (error) => end(error.message))
  })
  return state
}

function versionProblem(logFile: string): WrongVersion | null {
  const expected = /Server version: (\S+) but/.exec(readFileSync(logFile, 'utf8'))?.[1]
  return expected ? new WrongVersion(expected) : null
}

export function startProblem(reason: string): Error {
  if (!RUNTIME_PROBLEMS.includes(reason)) return new Error(`The engine did not start: ${reason}`)
  return new AppError(
    'runtime_missing',
    `${APP_NAME} needs a free Microsoft component to record. Install it from https://aka.ms/vs/17/release/vc_redist.x64.exe, then open ${APP_NAME} again.`,
  )
}

/**
 * On macOS the engine keeps running after the app was killed. Ends it at the next start, but only if that
 * process id still belongs to our own copy of the program.
 */
export async function endLeftover(options: ServerOptions): Promise<void> {
  const pidFile = join(options.dataDir, 'engine.json')
  if (options.platform === 'win32' || !existsSync(pidFile)) return
  try {
    const { pid, program } = JSON.parse(readFileSync(pidFile, 'utf8')) as { pid: number; program: string }
    const { stdout } = await promisify(execFile)('/bin/ps', ['-p', String(pid), '-o', 'comm='])
    if (stdout.trim() === program && program === serverProgram(options.module, options.platform)) process.kill(pid, 'SIGKILL')
  } catch {
    // It is gone already.
  }
  rmSync(pidFile, { force: true })
}
