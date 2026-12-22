// A library in a temporary folder with a stand-in for ffmpeg, shared by the library tests.
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, vi } from 'vitest'
import { defaultSettings } from '@shared/defaults'
import type { Clip, ClipQuery, Settings } from '@shared/types'
import type { MediaInfo, MediaTools } from '../../src/main/contracts'
import { createLibrary, type LibraryOptions } from '../../src/main/library/library'

export const INFO: MediaInfo = { durationMs: 30_000, width: 1920, height: 1080, fps: 60, codec: 'h264', audioTracks: 1 }

const mocks = () => ({
  log: vi.fn(),
  onProblem: vi.fn<(message: string) => void>(),
  trashItem: vi.fn<(path: string) => Promise<void>>(),
  media: { probe: vi.fn<MediaTools['probe']>(), thumbnail: vi.fn<MediaTools['thumbnail']>(), trim: vi.fn<MediaTools['trim']>() },
})

interface Context extends ReturnType<typeof mocks> {
  dir: string
  saveFolder: string
  settings: Settings
  library: ReturnType<typeof createLibrary>
  dbFile(): string
  thumbnailDir(): string
  open(extra?: Partial<LibraryOptions>): void
  set(patch: Partial<Settings>): void
  /** `ageMs`: how long ago it was last written to */
  video(name: string, folder?: string, content?: string, ageMs?: number): string
  add(name: string, title?: string): Promise<Clip>
  titles(query?: ClipQuery): string[]
}

export function setUp(): Context {
  const context: Context = {
    ...mocks(),
    dir: '',
    saveFolder: '',
    settings: defaultSettings('darwin', ''),
    library: null as unknown as Context['library'],
    dbFile: () => join(context.dir, 'data', 'library.db'),
    thumbnailDir: () => join(context.dir, 'data', 'thumbnails'),
    open(extra) {
      context.library = createLibrary({
        dbFile: context.dbFile(), thumbnailDir: context.thumbnailDir(), settings: { get: () => context.settings },
        media: context.media, trashItem: context.trashItem, onProblem: context.onProblem, log: context.log, ...extra,
      })
    },
    set: (patch) => void (context.settings = { ...context.settings, ...patch }),
    video(name, folder = context.saveFolder, content = 'video', ageMs = 0) {
      const file = join(folder, name)
      writeFileSync(file, content)
      if (ageMs) utimesSync(file, new Date(Date.now() - ageMs), new Date(Date.now() - ageMs))
      return file
    },
    add: (name, title) => context.library.add(context.video(name), 'clip', title ? { title } : undefined),
    titles: (query = {}) => context.library.list(query).map((clip) => clip.title),
  }

  beforeEach(() => {
    vi.resetAllMocks()
    context.dir = mkdtempSync(join(tmpdir(), 'clipline library '))
    context.saveFolder = join(context.dir, 'clips')
    mkdirSync(context.saveFolder)
    context.settings = defaultSettings('darwin', context.saveFolder)
    context.media.probe.mockResolvedValue(INFO)
    context.media.thumbnail.mockImplementation(async (_file, output) => {
      writeFileSync(output, 'jpeg')
      return { black: false }
    })
    context.media.trim.mockImplementation(async (_file, output) => writeFileSync(output, 'trimmed'))
    context.trashItem.mockImplementation(async (path) => rmSync(path))
    context.open()
  })
  afterEach(async () => {
    vi.useRealTimers()
    await context.library.close()
    rmSync(context.dir, { recursive: true, force: true })
  })
  return context
}
