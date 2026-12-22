import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { watchPrograms } from '../../src/main/engine/obs/programs'

const HOME = '/Applications/Talk Now.app'
const MAIN = `${HOME}/Contents/MacOS/Talk Now`
const PAGE = `${HOME}/Contents/Frameworks/Talk Helper (Renderer).app/Contents/MacOS/Talk Helper (Renderer) --type=renderer`
const SOUND = `${HOME}/Contents/Frameworks/Talk Helper.app/Contents/MacOS/Talk Helper --type=utility --utility-sub-type=audio.mojom.AudioService --lang=en`

let processes: [pid: number, command: string][]
let chosen: string[] | null
let changed: string[]
let log: ReturnType<typeof vi.fn<(...args: unknown[]) => void>>
let run: ReturnType<typeof vi.fn<(file: string, args: string[]) => Promise<string>>>
let stop: () => void

beforeEach(() => {
  vi.useFakeTimers()
  processes = [[1, '/sbin/launchd'], [50, '/Applications/Other.app/Contents/MacOS/Other --utility-sub-type=audio.mojom.AudioService']]
  chosen = ['com.talk']
  changed = []
  log = vi.fn()
  run = vi.fn(async (file: string, [what]: string[]) => {
    if (file.endsWith('ps')) return processes.map(([pid, command]) => `${String(pid).padStart(5)} ${command}`).join('\n')
    if (what === 'find') return processes.some(([, command]) => command === MAIN) ? 'ASN:0x0-0x797797-"Talk Now": \n' : '\n'
    return `"LSBundlePath"="${HOME}"\n`
  })
  stop = watchPrograms({ apps: () => chosen, onChange: (app) => changed.push(app), log, run })
})
afterEach(() => {
  stop()
  vi.useRealTimers()
})
const look = (times = 1): Promise<unknown> => vi.advanceTimersByTimeAsync(2_000 * times)

describe('a chosen program', () => {
  it('that already runs needs nothing until it plays through a new part', async () => {
    processes.push([100, MAIN], [101, PAGE])
    await look(40)
    expect(changed).toEqual([])
    processes.push([102, SOUND])
    await look()
    expect(changed).toEqual(['com.talk'])
    await look(5)
    expect(changed).toHaveLength(1)
  })

  it('is recorded when it is opened later, with everything it starts at first', async () => {
    await look(2)
    processes.push([100, MAIN])
    await look()
    processes.push([101, PAGE])
    await look()
    expect(changed).toEqual(['com.talk', 'com.talk'])
  })

  it('is left alone when it only opens another page later on', async () => {
    await look(2)
    processes.push([100, MAIN])
    await look(40)
    processes.push([101, PAGE])
    await look(2)
    expect(changed).toHaveLength(1)
  })

  it('counts again after it was closed and opened', async () => {
    processes.push([100, MAIN])
    await look(2)
    processes.pop()
    await look()
    processes.push([200, MAIN])
    await look()
    expect(changed).toEqual(['com.talk'])
  })
})

it('costs nothing while no programs are chosen', async () => {
  chosen = null
  await look(5)
  expect(run).not.toHaveBeenCalled()
})

it('reports a failure once and carries on', async () => {
  run.mockRejectedValue(new Error('no'))
  await look(4)
  expect(log).toHaveBeenCalledTimes(1)
})
