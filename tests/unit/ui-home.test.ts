import { describe, expect, it } from 'vitest'
import { defaultSettings } from '@shared/defaults'
import type { CaptureOptions, DiscordConnection, DiscordServer, EngineStatus, Layer, LayerSource, Permissions, Scene } from '@shared/types'
import {
  columnsIn, describeLength, firstWindows, isShown, lastWords, layerProblem, lengthChoices, lengthHint, memoryWords, postingOf, sizeWords, storageWords, viewOf,
} from '@/pages/Home/home'
import { resume, stepsFor } from '@/pages/Setup/steps'
import { forRecorder, shownScene } from '@shared/scenes'

const settings = defaultSettings('darwin', '/clips')
const layer = (source: LayerSource, visible = true): Layer => ({
  id: 'l', name: 'Thing', source, rect: { x: 0, y: 0, width: 10, height: 10 }, visible, locked: false,
})
const scene = (...layers: Layer[]): Scene => ({ id: 's', name: 'Main', hotkey: null, layers })
const screen = layer({ kind: 'display', displayId: 'primary' })

describe('what stands in place of the live picture', () => {
  const running = { state: 'ready', clipping: true, recording: false, isFake: false } as const
  const calm = { blocked: false, scene: scene(screen), hidden: false, failed: false, away: false }
  const view = (engine: Partial<EngineStatus>, rest: Partial<typeof calm> = {}) => viewOf({ ...running, ...engine }, { ...calm, ...rest })

  it('shows the picture while something is recorded', () => {
    expect(view({})).toBe('live')
    expect(view({ clipping: false, recording: true })).toBe('live')
    expect(view({}, { scene: undefined })).toBe('live')
  })

  it('names what is most wrong first, whatever the person chose', () => {
    expect(view({ state: 'crashed', clipping: false }, { blocked: true, hidden: true })).toBe('crashed')
    expect(view({ state: 'missing', clipping: false }, { blocked: true })).toBe('missing')
    expect(view({ clipping: false }, { blocked: true, hidden: true })).toBe('no_screen')
    expect(view({ clipping: false }, { hidden: true, failed: true })).toBe('off')
    expect(view({}, { scene: scene(layer(screen.source, false)), hidden: true })).toBe('empty')
    expect(view({}, { hidden: true, failed: true })).toBe('hidden')
    expect(view({}, { failed: true, away: true })).toBe('failed')
    expect(view({ isFake: true })).toBe('test')
  })

  it('pauses while another app is in front, unless there is something more important to say', () => {
    expect(view({}, { away: true })).toBe('paused')
    expect(view({}, { away: true, hidden: true })).toBe('hidden')
    expect(view({ clipping: false }, { away: true })).toBe('off')
  })
})

describe('choosing what clips show', () => {
  const display = (id: string, primary: boolean) => ({ id, name: id, width: 1, height: 1, primary })
  it('marks the screen that is shown, also when it is only known as the main one', () => {
    const quick = (displayId: string) => ({ name: 'x', source: { kind: 'display', displayId } }) as const
    expect([display('a', true), display('b', false)].map((item) => isShown(quick('primary'), item))).toEqual([true, false])
    expect([display('a', true), display('b', false)].map((item) => isShown(quick('b'), item))).toEqual([false, true])
    expect(isShown({ name: 'x', source: { kind: 'window', windowId: 'a' } }, display('a', true))).toBe(false)
    expect(isShown(null, display('a', true))).toBe(false)
  })

  it('starts with a few windows, among them the chosen one', () => {
    const windows = Array.from({ length: 9 }, (_, index) => ({ id: `w${index}`, title: '', app: '' }))
    const first = (chosen?: number) => firstWindows(windows, chosen === undefined ? undefined : windows[chosen]).map(({ id }) => id)
    expect(first()).toEqual(['w0', 'w1', 'w2', 'w3', 'w4', 'w5'])
    expect(first(2)).toEqual(first())
    expect(first(8)).toEqual(['w8', 'w0', 'w1', 'w2', 'w3', 'w4'])
    expect(firstWindows([])).toEqual([])
  })

  it('gives the recorder a scene of its own for it, and leaves the others alone', () => {
    const scenes = { scenes: [scene(screen)], activeSceneId: 's' }
    expect(shownScene(scenes)).toBe(scenes.scenes[0])
    expect(forRecorder({ ...scenes, quick: null })).toEqual(scenes)
    const quick = { name: 'Chat', source: { kind: 'window', windowId: 'w1' } } as const
    const given = forRecorder({ ...scenes, quick })
    expect(given.scenes[0]).toBe(scenes.scenes[0])
    expect(given.scenes.find(({ id }) => id === given.activeSceneId)).toEqual(shownScene({ ...scenes, quick }))
    expect(shownScene({ ...scenes, quick })).toMatchObject({ name: 'Chat', layers: [{ source: quick.source, rect: { x: 0, y: 0, width: 1920, height: 1080 }, visible: true }] })
  })
})

describe('parts missing from the picture', () => {
  const options = { displays: [{ id: 'd1' }], windows: [{ id: 'w1' }], cameras: [{ id: 'c1' }] } as CaptureOptions
  const may = (patch: Partial<Permissions> = {}): Permissions => ({ screen: 'granted', microphone: 'granted', camera: 'granted', ...patch })

  it('finds closed windows and unplugged devices', () => {
    expect(layerProblem(layer({ kind: 'window', windowId: 'gone' }), options, may())).toMatchObject({ allow: null })
    expect(layerProblem(layer({ kind: 'webcam', deviceId: 'gone' }), options, may())?.text).toContain('not connected')
    expect(layerProblem(layer({ kind: 'display', displayId: 'gone' }), options, may())).not.toBeNull()
    expect(layerProblem(layer({ kind: 'window', windowId: 'w1' }), options, may())).toBeNull()
    expect(layerProblem(screen, options, may())).toBeNull()
  })

  it('asks for the permission that would solve it', () => {
    expect(layerProblem(screen, options, may({ screen: 'denied' }))?.allow).toBe('screen')
    expect(layerProblem(layer({ kind: 'webcam', deviceId: 'c1' }), options, may({ camera: 'not_asked' }))?.allow).toBe('camera')
    expect(layerProblem(screen, options, may({ screen: 'not_needed' }))).toBeNull()
  })

  it('says nothing while it cannot know', () => {
    expect(layerProblem(layer({ kind: 'window', windowId: 'gone' }), null, undefined)).toBeNull()
  })
})

describe('length and quality in words', () => {
  it('speaks of the last seconds or minutes', () => {
    expect([15, 60, 90, 120].map(lastWords)).toEqual(['the last 15 seconds', 'the last minute', 'the last 90 seconds', 'the last 2 minutes'])
  })

  it('offers a length of the person’s own between the usual ones', () => {
    expect(lengthChoices(30)).toEqual([15, 30, 60, 120])
    expect(lengthChoices(45)).toEqual([15, 30, 45, 60, 120])
  })

  it('compares the size with Discord’s limit', () => {
    expect(sizeWords(settings)).toMatchObject({ fits: true, text: 'About 19 MB, fits Discord' })
    expect(sizeWords({ ...settings, qualityMode: 'high' })).toMatchObject({ fits: false, text: 'About 75 MB, too big for Discord' })
    expect(sizeWords({ ...settings, qualityMode: 'high', discordLimit: 'level3' }).fits).toBe(true)
  })

  it('counts the person’s own settings', () => {
    const custom = { ...settings, qualityMode: 'custom' as const, video: { ...settings.video, rateControl: 'cbr' as const, kbps: 2000 } }
    expect(sizeWords(custom).fits).toBe(true)
    expect(sizeWords({ ...custom, video: { ...custom.video, kbps: 50_000 } }).fits).toBe(false)
  })

  it('warns about long clips that have to fit, and about size otherwise', () => {
    expect(describeLength(settings, 30)).toEqual({ tone: 'good', text: 'Looks sharp. About 19 MB, fits Discord.' })
    expect(describeLength(settings, 60)).toMatchObject({ tone: 'soft', text: expect.stringContaining('choose 30 seconds or less') })
    expect(describeLength(settings, 120).tone).toBe('poor')
    expect(describeLength({ ...settings, qualityMode: 'high' }, 30)).toEqual({ tone: 'poor', text: 'About 75 MB, too big for Discord.' })
    expect(lengthHint(settings, 15)).toBe('Sharp')
    expect(lengthHint({ ...settings, qualityMode: 'high' }, 30)).toBe('About 75 MB')
  })

  it('says when the memory of this computer cannot hold that much', () => {
    const GB = 1024 ** 3
    const own = { ...settings, qualityMode: 'custom' as const, video: { ...settings.video, height: 2160 as const, rateControl: 'cbr' as const, kbps: 60_000 } }
    expect(memoryWords(settings, 600, 8 * GB)).toBeNull()
    expect(memoryWords({ ...settings, qualityMode: 'high' }, 600, 16 * GB)).toBeNull()
    expect(memoryWords(own, 120, 4 * GB)).toBeNull()
    expect(memoryWords(own, 600, 4 * GB)).toContain('holds about 4 min 40 s at this quality')
  })
})

describe('where clips go', () => {
  const server: DiscordServer = { id: '1', name: 'Squad', channel: 'clips', channelUrl: null, problem: null }
  const discord: DiscordConnection = { name: 'Robin', status: 'ok', connectedAt: 1, servers: [server], mainId: '1' }

  it('tells off, paused and broken apart', () => {
    expect(postingOf(null, { autoUpload: true }, { paused: false })).toBe('none')
    expect(postingOf({ ...discord, status: 'revoked' }, { autoUpload: true }, { paused: false })).toBe('broken')
    expect(postingOf({ ...discord, status: 'moved', servers: [], mainId: null }, { autoUpload: true }, { paused: false })).toBe('broken')
    expect(postingOf(discord, { autoUpload: false }, { paused: true })).toBe('off')
    expect(postingOf(discord, { autoUpload: true }, { paused: true })).toBe('paused')
    expect(postingOf(discord, { autoUpload: true }, { paused: false })).toBe('on')
  })

  it('needs a main server that works before anything is posted by itself', () => {
    const posting = (patch: Partial<DiscordConnection>) => [true, false].map((autoUpload) => postingOf({ ...discord, ...patch }, { autoUpload }, { paused: true }))
    expect(posting({ servers: [], mainId: null })).toEqual(['blocked', 'blocked'])
    expect(posting({ servers: [server, { ...server, id: '2' }], mainId: null })).toEqual(['blocked', 'blocked'])
    expect(posting({ servers: [{ ...server, problem: 'no_channel' }, { ...server, id: '2' }] })).toEqual(['blocked', 'blocked'])
    expect(posting({ servers: [server, { ...server, id: '2', problem: 'no_channel' }] })).toEqual(['paused', 'off'])
  })

  it('says what is used and what is left', () => {
    const GB = 1024 ** 3
    const storage = { folder: '', clipBytes: 2 * GB, clipCount: 1, protectedBytes: 0, diskFreeBytes: 100 * GB, diskTotalBytes: null }
    expect(storageWords(storage, null)).toEqual({ used: '2.0 GB used by 1 clip', free: '100 GB free' })
    expect(storageWords({ ...storage, clipCount: 3 }, 50).used).toBe('2.0 GB of 50 GB used by 3 clips')
    expect(storageWords({ ...storage, clipBytes: 0, clipCount: 0, diskFreeBytes: null }, null)).toEqual({ used: 'No clips yet', free: null })
  })
})

it('counts the clips that fit side by side', () => {
  expect([100, 463, 464, 704, 1184].map(columnsIn)).toEqual([1, 1, 2, 3, 5])
})

describe('the steps of setup', () => {
  it('asks for screen access only where the system does', () => {
    expect(stepsFor('not_needed')).not.toContain('permissions')
    expect(stepsFor(undefined)).not.toContain('permissions')
    expect(stepsFor('not_asked')[1]).toBe('permissions')
    expect(stepsFor('granted')).toContain('permissions')
  })

  it('goes on where it was, but only at a step that exists', () => {
    expect(resume('permissions', stepsFor('granted'))).toBe('permissions')
    expect(resume('permissions', stepsFor('not_needed'))).toBe('welcome')
    expect(resume('nonsense', stepsFor('granted'))).toBe('welcome')
    expect(resume(null, stepsFor('granted'))).toBe('welcome')
  })
})
