import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createBackups } from '../../src/main/system/backups'

const HOUR = 60 * 60 * 1000
const START = new Date(2026, 11, 1, 12).getTime()
let root: string
let dir: string
let settings: string
let scenes: string

beforeEach(() => {
  vi.useFakeTimers({ now: START })
  root = mkdtempSync(join(tmpdir(), 'clipline-backups-'))
  dir = join(root, 'backups')
  settings = join(root, 'settings.json')
  scenes = join(root, 'scenes.json')
})
afterEach(() => {
  vi.useRealTimers()
  rmSync(root, { recursive: true, force: true })
})
const save = (value: unknown, file = settings): void => writeFileSync(file, JSON.stringify(value))
const create = (log: (...all: unknown[]) => void = () => undefined) => createBackups({ dir, files: [settings, scenes], log })
/** Without files there is nothing to catch up on when it is created. */
function setup() {
  const backups = create()
  save({ step: 0 })
  save({ scenes: [] }, scenes)
  return backups
}
const steps = (backups: ReturnType<typeof create>): unknown[] =>
  backups.list().map(({ id }) => (backups.read(id)['settings.json'] as { step: number }).step)

describe('making copies', () => {
  it('keeps both files together and gives them back by name', () => {
    const backups = setup()
    backups.make()
    const [copy] = backups.list()
    expect(copy!.createdAt).toBe(START)
    expect(backups.read(copy!.id)).toEqual({ 'settings.json': { step: 0 }, 'scenes.json': { scenes: [] } })
    expect(readdirSync(dir)).toEqual([`${copy!.id}.json`])
    expect(copy!.id).not.toMatch(/[:\\/]/)
  })

  it('copies at most once an hour while things change, but never misses the last change', () => {
    const backups = setup()
    for (let step = 1; step <= 30; step++) {
      save({ step })
      backups.touched()
      vi.advanceTimersByTime(60_000)
    }
    expect(steps(backups)).toEqual([1])
    vi.advanceTimersByTime(HOUR)
    expect(steps(backups)).toEqual([30, 1])
    vi.advanceTimersByTime(10 * HOUR)
    expect(steps(backups)).toHaveLength(2)
  })

  it('always copies before a risky step', () => {
    const backups = setup()
    for (let step = 1; step <= 3; step++) {
      save({ step })
      backups.make()
      vi.advanceTimersByTime(1000)
    }
    expect(steps(backups)).toEqual([3, 2, 1])
  })

  it('catches up at the next start on what changed just before the app was closed', () => {
    vi.useRealTimers()
    save({ step: 7 })
    expect(steps(create())).toEqual([7])
    expect(create().list()).toHaveLength(1)
  })

  it('goes on after the clock was set back', () => {
    const backups = setup()
    backups.make()
    vi.setSystemTime(START - 48 * HOUR)
    save({ step: 1 })
    backups.touched()
    expect(backups.list()).toHaveLength(2)
  })
})

describe('what is not copied', () => {
  it.each(['{"step": 1', '', '[]', 'null'])('a damaged file: %j', (text) => {
    const log = vi.fn()
    const backups = create(log)
    writeFileSync(settings, text)
    save({ scenes: [] }, scenes)
    backups.make()
    expect(backups.list()).toEqual([])
    expect(log).toHaveBeenCalledOnce()
  })

  it('anything that was not named, such as the secrets', () => {
    save({ discord: 'SECRET' }, join(root, 'secrets.json'))
    const backups = setup()
    backups.make()
    expect(readFileSync(join(dir, readdirSync(dir)[0]!), 'utf8')).not.toContain('SECRET')
  })

  it('files that do not exist yet', () => {
    const backups = create()
    backups.make()
    expect(existsSync(dir)).toBe(false)
    save({ step: 0 })
    backups.make()
    expect(Object.keys(backups.read(backups.list()[0]!.id))).toEqual(['settings.json'])
  })
})

describe('old copies', () => {
  it('keeps the newest 20, and one a day for 30 days', () => {
    const backups = setup()
    for (let hour = 0; hour < 60 * 24; hour += 6) {
      vi.setSystemTime(START + hour * HOUR)
      backups.make()
    }
    const kept = backups.list()
    const days = kept.map(({ createdAt }) => new Date(createdAt).toDateString())
    expect(kept.slice(0, 20).every((copy, i) => i === 0 || kept[i - 1]!.createdAt - copy.createdAt === 6 * HOUR)).toBe(true)
    expect(new Set(days.slice(20)).size).toBe(days.length - 20)
    expect(new Set(days).size).toBeGreaterThanOrEqual(30)
    expect(new Set(days).size).toBeLessThanOrEqual(31)
  })

  it('leaves other files in the folder alone', () => {
    const backups = setup()
    backups.make()
    writeFileSync(join(dir, 'notes.json'), '{}')
    vi.advanceTimersByTime(1000)
    backups.make()
    expect(backups.list()).toHaveLength(2)
    expect(existsSync(join(dir, 'notes.json'))).toBe(true)
  })
})

describe('reading', () => {
  it.each(['../settings', '..\\settings', 'notes', '', '2026-12-01T12-00-00.000Z/../../settings', '2020-01-01T00-00-00.000Z'])('refuses the id %j', (id) => {
    const backups = setup()
    backups.make()
    writeFileSync(join(dir, 'notes.json'), '{}')
    expect(() => backups.read(id)).toThrow(expect.objectContaining({ code: 'backup_missing' }))
  })

  it('says so when a copy is damaged', () => {
    const backups = setup()
    backups.make()
    const { id } = backups.list()[0]!
    writeFileSync(join(dir, `${id}.json`), '{"settings.json":')
    expect(() => backups.read(id)).toThrow(expect.objectContaining({ code: 'backup_damaged' }))
  })
})

describe('when the disk refuses', () => {
  it('stops a risky step, but never an ordinary change', () => {
    const log = vi.fn()
    const backups = createBackups({ dir: join(settings, 'not-a-folder'), files: [settings], log })
    save({ step: 0 })
    expect(() => backups.touched()).not.toThrow()
    expect(log).toHaveBeenCalled()
    expect(() => backups.make()).toThrow(expect.objectContaining({ code: 'backup_failed' }))
  })
})
