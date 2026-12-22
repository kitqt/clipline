// Notices when a chosen program begins to play through something new. macOS records only the parts of a program that ran
// when its capture began, but Discord, browsers and many launchers start the part that plays the sound much later.
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import type { Log } from '../../contracts'

const LOOK_EVERY_MS = 2_000
/** Programs start most of their parts in this time. After it, a new one is usually just another web page. */
const STARTING_MS = 60_000
/** What browsers, and programs built like them, play all their sound with */
const SOUND_PART = '--utility-sub-type=audio.mojom.AudioService'

type Run = (file: string, args: string[]) => Promise<string>
const start: Run = async (file, args) => (await promisify(execFile)(file, args, { timeout: 5_000, maxBuffer: 16 * 1024 * 1024 })).stdout

interface Program {
  /** Null until it has been seen running */
  folder: string | null
  /** The parts seen last time; null before the first look */
  parts: Set<string> | null
  startedAt: number
}

export function watchPrograms(options: {
  /** The chosen programs by their bundle id, or null when everything is recorded */
  apps: () => string[] | null
  /** The capture of this program has to begin again */
  onChange: (app: string) => void
  log: Log
  run?: Run
}): () => void {
  const { apps, onChange, log, run = start } = options
  const programs = new Map<string, Program>()
  let looking = false
  let failed = false

  async function folderOf(app: string): Promise<string | null> {
    const [found] = (await run('/usr/bin/lsappinfo', ['find', `bundleid=${app}`])).match(/ASN:[^\s"-]+-[^\s"-]+/) ?? []
    if (!found) return null
    return /"LSBundlePath"="(.+)"/.exec(await run('/usr/bin/lsappinfo', ['info', '-only', 'bundlepath', found]))?.[1] ?? null
  }

  async function look(): Promise<void> {
    const chosen = apps() ?? []
    for (const app of programs.keys()) if (!chosen.includes(app)) programs.delete(app)
    if (!chosen.length) return
    const lines = (await run('/bin/ps', ['-axo', 'pid=,command='])).split('\n').map((line) => /^\s*(\d+) (.*)$/.exec(line))
    for (const app of chosen) {
      const program = programs.get(app) ?? { folder: null, parts: null, startedAt: -Infinity }
      programs.set(app, program)
      program.folder ??= await folderOf(app)
      const own = lines.filter((line) => program.folder && line?.[2]!.startsWith(`${program.folder}/`))
      const before = program.parts
      program.parts = new Set(own.map((line) => line![1]!))
      if (!before) continue
      if (!before.size && own.length) program.startedAt = Date.now()
      const isStarting = Date.now() - program.startedAt < STARTING_MS
      if (own.some((line) => !before.has(line![1]!) && (isStarting || line![2]!.includes(SOUND_PART)))) onChange(app)
    }
  }

  const timer = setInterval(() => {
    if (looking) return
    looking = true
    look()
      .then(() => (failed = false))
      .catch((error: unknown) => {
        if (!failed) log('engine', 'The chosen programs could not be watched', error)
        failed = true
      })
      .finally(() => (looking = false))
  }, LOOK_EVERY_MS)
  return () => clearInterval(timer)
}
