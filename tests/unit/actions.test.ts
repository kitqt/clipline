import { beforeEach, describe, expect, it, vi } from 'vitest'
import { DISCORD_LIMIT_BYTES, MIB } from '../../src/shared/constants'
import { defaultAudio, defaultSettings } from '../../src/shared/defaults'
import type { Clip, ClipUpload, Settings } from '../../src/shared/types'
import { captureSettings, createActions } from '../../src/main/actions'

vi.mock('electron', () => ({}))

const upload: ClipUpload = { state: 'none', progress: 0, error: null, messageUrl: null, uploadedAt: null, server: null }
const makeClip = (id: string, more: Partial<Clip> = {}): Clip => ({
  id, kind: 'clip', title: `Clip ${id}`, filePath: `/clips/${id}.mp4`, hasThumbnail: true, createdAt: 1, durationMs: 30_000, sizeBytes: 30 * MIB,
  width: 1920, height: 1080, fps: 60, codec: 'h264', audioTracks: 1, app: null, markers: [], collectionIds: [], favourite: false, sourceClipId: null,
  upload, fileMissing: false, black: false, ...more,
})

function setUp(prefs: Partial<Settings> = {}) {
  const settings = { ...defaultSettings('darwin', '/clips'), ...prefs }
  const status = { state: 'ready', clipping: true, recording: false, isFake: false }
  const clips = new Map<string, Clip>()
  const put = (clip: Clip): Clip => (clips.set(clip.id, clip), clip)
  const screen = { id: 'main', name: 'Main', hotkey: null, layers: [{ id: 'l', name: 'Screen', visible: true, source: { kind: 'display' } }] }
  const audio = defaultAudio()
  const fakes = {
    settings: { get: () => settings, update: vi.fn((patch: Partial<Settings>) => Object.assign(settings, patch)) },
    scenes: {
      get: () => ({ scenes: [screen], activeSceneId: 'main' }),
      activate: vi.fn(() => ({ scenes: [screen], activeSceneId: 'main' })),
      getAudio: () => audio, setAudio: vi.fn((next: typeof audio) => next),
    },
    engine: {
      status: () => status,
      start: vi.fn(async () => Object.assign(status, { state: 'ready' })),
      setClipping: vi.fn(async (clipping: boolean) => Object.assign(status, { clipping })),
      saveClip: vi.fn(async () => '/clips/raw.mp4'),
      setRecording: vi.fn(async (on: boolean) => (on ? null : { path: '/clips/rec.mp4', markers: [1000] })),
      addMarker: vi.fn(() => 2), screenshot: vi.fn(async () => '/clips/shot.png'),
      applyScenes: vi.fn(async () => undefined), applyAudio: vi.fn(async () => undefined),
    },
    library: {
      get: (id: string) => clips.get(id) ?? null,
      add: vi.fn(async (filePath: string, kind: Clip['kind'], extra: { app?: string | null }) => put(makeClip('new', { filePath, kind, app: extra.app ?? null }))),
      create: vi.fn(async (source: Clip, _how: unknown, write: (output: string) => Promise<void>) => {
        await write('/clips/small.mp4')
        return put(makeClip('small', { title: `${source.title} (smaller)`, sizeBytes: MIB }))
      }),
      rename: vi.fn((id: string, title: string) => put({ ...clips.get(id)!, title })),
    },
    editor: { shrink: vi.fn(async () => undefined) },
    uploads: { offer: vi.fn((clip: Clip) => clip), enqueue: vi.fn((id: string) => clips.get(id)!) },
    notifier: Object.fromEntries(
      ['clipSaved', 'tooBig', 'recording', 'marked', 'screenshotSaved', 'micMuted', 'clipping', 'uploading', 'problem'].map((name) => [name, vi.fn()]),
    ) as Record<string, ReturnType<typeof vi.fn>>,
    permissions: { get: vi.fn(() => ({ screen: 'granted', microphone: 'granted', camera: 'granted' })) },
    frontApp: vi.fn(async (): Promise<string | null> => 'Hades'),
    onScenes: vi.fn(),
    log: vi.fn(),
  }
  return { ...fakes, status, put, preferences: settings, actions: createActions(fakes as never) }
}

let app: ReturnType<typeof setUp>
beforeEach(() => void (app = setUp()))
const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 5))

describe('saving a clip', () => {
  it('names it after the program in front, offers it for upload and says so', async () => {
    app.uploads.offer.mockImplementation((clip) => ({ ...clip, upload: { ...upload, state: 'queued' } }))
    await app.actions.saveClip()
    expect(app.library.add).toHaveBeenCalledWith('/clips/raw.mp4', 'clip', { app: 'Hades', lastSec: undefined })
    expect(app.notifier['clipSaved']).toHaveBeenCalledWith(expect.objectContaining({ id: 'new' }), true)
  })

  it('keeps only the end when a shorter one is asked for, and ignores lengths that make no sense', async () => {
    await app.actions.saveClip(15)
    for (const length of [60, 0, -5, Number.NaN]) await app.actions.saveClip(length)
    expect(app.library.add.mock.calls.map(([, , extra]) => (extra as { lastSec?: number }).lastSec)).toEqual([15, undefined, undefined, undefined, undefined])
  })
})

describe('without permission to see the screen', () => {
  beforeEach(() => app.permissions.get.mockReturnValue({ screen: 'denied', microphone: 'granted', camera: 'granted' }))

  it('refuses to clip, record or take a picture, because all of it would be black', async () => {
    for (const attempt of [() => app.actions.setClipping(true), () => app.actions.setRecording(true), () => app.actions.screenshot()]) {
      await expect(attempt()).rejects.toMatchObject({ code: 'no_screen_access' })
    }
    expect(app.engine.setClipping).not.toHaveBeenCalled()
    expect(app.engine.setRecording).not.toHaveBeenCalled()
  })

  it('can still stop', async () => {
    await app.actions.setClipping(false)
    await app.actions.setRecording(false)
    expect(app.engine.setClipping).toHaveBeenCalledWith(false)
    expect(app.engine.setRecording).toHaveBeenCalledWith(false)
  })
})

it('switching to a scene tells the recorder and the window', async () => {
  await app.actions.activateScene('main')
  expect(app.engine.applyScenes).toHaveBeenCalledWith(expect.objectContaining({ activeSceneId: 'main' }))
  expect(app.onScenes).toHaveBeenCalledWith(expect.objectContaining({ activeSceneId: 'main' }))
})

describe('a recording', () => {
  it('begun in our own window is named after the program in front at the end', async () => {
    app.frontApp.mockResolvedValueOnce(null).mockResolvedValue('Celeste')
    await app.actions.setRecording(true)
    await app.actions.setRecording(false)
    expect(app.library.add).toHaveBeenCalledWith('/clips/rec.mp4', 'recording', { markers: [1000], app: 'Celeste' })
  })

  it('is never offered to Discord by itself', async () => {
    await app.actions.setRecording(true)
    await app.actions.setRecording(false)
    expect(app.uploads.offer).not.toHaveBeenCalled()
    expect(app.uploads.enqueue).not.toHaveBeenCalled()
  })
})

describe('a clip that is too big for Discord', () => {
  const limit = DISCORD_LIMIT_BYTES.standard

  it('only leads to a notice unless smaller copies are wanted', async () => {
    app.actions.tooBig(app.put(makeClip('a')), limit)
    await settle()
    expect(app.notifier['tooBig']).toHaveBeenCalledWith(expect.objectContaining({ id: 'a' }), limit, false)
    expect(app.editor.shrink).not.toHaveBeenCalled()
  })

  it('is replaced by a smaller copy that keeps its name', async () => {
    app = setUp({ shrinkToFit: true })
    app.actions.tooBig(app.put(makeClip('a')), limit)
    await settle()
    expect(app.notifier['tooBig']).toHaveBeenCalledWith(expect.anything(), limit, true)
    const target = (app.editor.shrink.mock.calls as unknown as [string, Clip, number, string][])[0]![2]
    expect(target).toBeLessThan(limit)
    expect(target).toBeGreaterThan(limit * 0.9)
    expect(app.library.rename).toHaveBeenCalledWith('small', 'Clip a')
    expect(app.uploads.enqueue).toHaveBeenCalledWith('small', { serverId: undefined })
  })

  it('goes, as a smaller copy, to the server the clip was meant for, unless another one is chosen', async () => {
    app.put(makeClip('a', { upload: { ...upload, state: 'too_big', server: { id: '10', name: 'Friends' } } }))
    await app.actions.shrinkAndUpload('a')
    expect(app.uploads.enqueue).toHaveBeenLastCalledWith('small', { serverId: '10' })
    await app.actions.shrinkAndUpload('a', '11')
    expect(app.uploads.enqueue).toHaveBeenLastCalledWith('small', { serverId: '11' })
    await expect(app.actions.shrinkAndUpload('gone')).rejects.toMatchObject({ code: 'not_found' })
  })

  it('is made to fit the limit Discord really has, not the one in the settings', async () => {
    app = setUp({ shrinkToFit: true, discordLimit: 'level3' })
    app.actions.tooBig(app.put(makeClip('a')), limit)
    await settle()
    expect((app.editor.shrink.mock.calls as unknown as [string, Clip, number][])[0]![2]).toBeLessThan(limit)
  })

  it('does not go round in circles when the smaller copy is refused as well', async () => {
    app = setUp({ shrinkToFit: true })
    app.actions.tooBig(app.put(makeClip('a')), limit)
    await settle()
    app.actions.tooBig(app.library.get('small')!, limit)
    await settle()
    expect(app.editor.shrink).toHaveBeenCalledTimes(1)
    expect(app.notifier['tooBig']).toHaveBeenLastCalledWith(expect.objectContaining({ id: 'small' }), limit, false)
  })

  it.each<[string, Partial<Clip>]>([['HEVC', { codec: 'hevc' }], ['black', { black: true }], ['a picture', { kind: 'screenshot', codec: '' }]])(
    'is left alone when it is %s', async (_what, more) => {
      app = setUp({ shrinkToFit: true })
      app.actions.tooBig(app.put(makeClip('a', more)), limit)
      await settle()
      expect(app.editor.shrink).not.toHaveBeenCalled()
    })
})

describe('shortcuts', () => {
  it('turn uploading off and on, and say which', () => {
    app.preferences.autoUpload = true
    app.actions.onHotkey('toggleAutoUpload')
    return settle().then(() => {
      expect(app.settings.update).toHaveBeenCalledWith({ autoUpload: false })
      expect(app.notifier['uploading']).toHaveBeenCalledWith(false)
    })
  })

  it('turn a failure into a notice, since nobody is looking at the window', async () => {
    app.engine.saveClip.mockRejectedValue(new Error('secret path'))
    app.actions.onHotkey('saveClip')
    await settle()
    expect(app.notifier['problem']).toHaveBeenCalledWith(expect.not.stringContaining('secret path'))
  })
})

it('only changes that concern the recorder count as such', () => {
  const before = defaultSettings('darwin', '/clips')
  const same = (patch: Partial<Settings>): boolean => JSON.stringify(captureSettings({ ...before, ...patch })) === JSON.stringify(captureSettings(before))
  expect(same({ theme: 'light', accent: 'green', autoUpload: !before.autoUpload, confirmDelete: false, fileName: '{app}' })).toBe(true)
  expect(same({ clipLengthSec: 60 })).toBe(false)
  expect(same({ showCursor: !before.showCursor })).toBe(false)
})
