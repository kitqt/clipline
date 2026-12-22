import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AppError } from '@shared/errors'
import { createLink, type Question } from '../../src/main/engine/obs/link'
import { createObsEngine } from '../../src/main/engine/obs/index'
import { SignalWaiter } from '../../src/main/engine/obs/outputs'
import { endLeftover, serverEnvironment, startProblem, startServer } from '../../src/main/engine/obs/server'

describe('questions to the helper process', () => {
  const setup = () => {
    const asked: Question[] = []
    const failures: string[] = []
    const link = createLink({ post: (question) => asked.push(question), onLevels: () => undefined, onFailure: (reason) => failures.push(reason), onLog: () => undefined })
    return { asked, failures, link }
  }
  afterEach(() => vi.useRealTimers())

  it('matches answers to questions, in any order', async () => {
    const { asked, link } = setup()
    const first = link.call('saveBuffer', 1000)
    const second = link.call('stopRecording', 1000)
    expect(asked.map((question) => question.method)).toEqual(['saveBuffer', 'stopRecording'])
    link.receive({ answer: asked[1]!.id, value: 'b' })
    link.receive({ answer: asked[0]!.id, value: 'a' })
    expect(await Promise.all([first, second])).toEqual(['a', 'b'])
    expect(link.isIdle()).toBe(true)
  })
  it('keeps messages meant for people recognisable', async () => {
    const { asked, link } = setup()
    const call = link.call('startBuffer', 1000)
    link.receive({ answer: asked[0]!.id, problem: { message: 'Free some space', code: 'disk_full' } })
    const error = await call.catch((reason: unknown) => reason)
    expect(error).toBeInstanceOf(AppError)
    expect(error).toMatchObject({ code: 'disk_full', message: 'Free some space' })
  })
  it('reports an engine that stopped answering', async () => {
    vi.useFakeTimers()
    const { failures, link } = setup()
    const call = expect(link.call('ping', 5000)).rejects.toThrow('did not answer')
    await vi.advanceTimersByTimeAsync(5000)
    await call
    expect(failures).toHaveLength(1)
  })
  it('fails everything at once when the engine is gone', async () => {
    const { failures, link } = setup()
    const waiting = expect(link.call('saveBuffer', 1000)).rejects.toThrow('gone')
    link.close('gone')
    await waiting
    await expect(link.call('ping', 1000)).rejects.toThrow('gone')
    expect(failures).toEqual([])
  })
})

describe('without the engine', () => {
  it('says it is missing, and stopping is harmless', async () => {
    const engine = createObsEngine({ engineDir: '/nowhere', dataDir: '/nowhere', log: () => undefined })
    expect(engine.isInstalled()).toBe(false)
    await engine.stop()
    await engine.hidePreview()
    await expect(engine.start({} as never)).rejects.toMatchObject({ code: 'engine_missing' })
    await expect(engine.saveBuffer()).rejects.toThrow('not running')
  })
})

describe('what the engine reports about its files', () => {
  const failed = { type: 'replay-buffer', signal: 'stop', code: -8, error: 'cannot write' }
  const nextTurn = () => new Promise((resolve) => setImmediate(resolve))
  const setup = () => {
    const events: string[] = []
    const waiter = new SignalWaiter('Clip', (reason) => events.push(reason))
    const watch = (request: Promise<void>) => void request.then(() => events.push('done'), () => events.push('refused'))
    return { events, waiter, watch }
  }

  it('reports an output that stops while nobody is waiting for it', () => {
    const { events, waiter } = setup()
    waiter.receive(failed)
    expect(events).toEqual(['Clip: stop (code -8) cannot write'])
  })
  it('leaves it to the caller when a start, a clip or a wanted stop fails', async () => {
    const { events, waiter, watch } = setup()
    for (const goal of ['start', 'wrote']) {
      watch(waiter.request(() => undefined, goal, 1000))
      waiter.receive(failed)
      await nextTurn()
    }
    watch(waiter.request(() => undefined, 'wrote', 1000, true))
    waiter.receive(failed)
    await nextTurn()
    expect(events).toEqual(['refused', 'refused', 'refused'])
  })
})

describe('the engine program on Windows', () => {
  it('is told not to look for newer lists online', () => {
    expect(serverEnvironment('win32')).toEqual({ ...process.env, OBS_WIN_CAPTURE_DISABLE_COMPAT_UPDATE: '1' })
    expect(serverEnvironment('darwin')).toEqual(process.env)
  })
  it('says what to install when Microsoft files are missing', () => {
    // 0xC0000135 and 0xC0000139
    for (const code of [0xc0000135, 0xc0000139]) {
      const problem = startProblem(`exit code ${code}`)
      expect(problem).toBeInstanceOf(AppError)
      expect(problem.message).toContain('Microsoft')
    }
    expect(startProblem('exit code 3')).not.toBeInstanceOf(AppError)
  })
})

/** A small stand-in for obs64 that keeps the same promises: it checks the version, then creates its two pipes. */
const STAND_IN = `#!${process.execPath}
const fs = require('node:fs')
const [pipe, version] = process.argv.slice(2)
if (process.env.STAND_IN === 'broken') process.exit(3)
if (version !== (process.env.STAND_IN_VERSION ?? version)) {
  console.error('Versions mismatch. Server version: ' + process.env.STAND_IN_VERSION + ' but received client version: ' + version)
  process.exit(252)
}
for (const end of ['req', 'rep']) fs.writeFileSync('/tmp/' + pipe + '-' + end, '')
setInterval(() => {}, 1000)
`
describe.skipIf(process.platform === 'win32')('the engine program', () => {
  let folder: string
  const options = () => ({ module: join(folder, 'engine'), dataDir: join(folder, 'data'), platform: process.platform })
  const alive = (pid: number): boolean => {
    try {
      return process.kill(pid, 0)
    } catch {
      return false
    }
  }
  beforeEach(() => {
    folder = mkdtempSync(join(tmpdir(), 'clipline-server-'))
    mkdirSync(join(folder, 'engine', 'bin'), { recursive: true })
    writeFileSync(join(folder, 'engine', 'bin', 'obs64'), STAND_IN)
    chmodSync(join(folder, 'engine', 'bin', 'obs64'), 0o755)
  })
  afterEach(() => {
    vi.unstubAllEnvs()
    rmSync(folder, { recursive: true, force: true })
  })

  it('leaves nothing behind after stopping, and does not call that a crash', async () => {
    const server = await startServer(options())
    const onExit = vi.fn()
    server.onExit(onExit)
    expect(existsSync(`/tmp/${server.pipe}-req`)).toBe(true)
    await server.stop(0)
    expect(alive(server.pid)).toBe(false)
    expect([`/tmp/${server.pipe}-req`, `/tmp/${server.pipe}-rep`, join(folder, 'data', 'engine.json')].filter(existsSync)).toEqual([])
    expect(onExit).not.toHaveBeenCalled()
  })
  it('notices when the program dies', async () => {
    const server = await startServer(options())
    const reason = new Promise((resolve) => server.onExit(resolve))
    process.kill(server.pid, 'SIGKILL')
    expect(await reason).toBe('ended by SIGKILL')
  })
  it('learns the version the program was built as', async () => {
    vi.stubEnv('STAND_IN_VERSION', '9.9.9')
    const server = await startServer(options())
    await server.stop(0)
  })
  it('fails clearly when the program ends at once or is missing', async () => {
    vi.stubEnv('STAND_IN', 'broken')
    await expect(startServer(options())).rejects.toThrow('exit code 3')
    await expect(startServer({ ...options(), module: join(folder, 'nothing') })).rejects.toThrow('did not start')
  })
  it('at the next start, never ends another program that got the same process id', async () => {
    const pidFile = join(folder, 'data', 'engine.json')
    mkdirSync(join(folder, 'data'))
    // If this went wrong, it would end the test run itself.
    writeFileSync(pidFile, JSON.stringify({ pid: process.pid, program: join(folder, 'engine', 'bin', 'obs64') }))
    await endLeftover(options())
    expect(existsSync(pidFile)).toBe(false)
  })
})
