import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MIB } from '@shared/constants'
import type { Clip, Settings, Toast, UploadErrorCode } from '@shared/types'
import { createNotifier } from '../../src/main/system/notifier'

const clip = (id: string, mb = 27, error: UploadErrorCode | null = null, more: Partial<Clip> = {}): Clip => ({
  id, kind: 'clip', title: 'A clip', filePath: '/clips/a.mp4', hasThumbnail: true, createdAt: 0, durationMs: 30_000,
  sizeBytes: Math.round(mb * MIB), width: 1920, height: 1080, fps: 60, codec: 'h264', audioTracks: 1, app: null, markers: [],
  collectionIds: [], favourite: false, sourceClipId: null, fileMissing: false, black: false,
  upload: { state: 'none', progress: 0, error, messageUrl: null, uploadedAt: null, server: null },
  ...more,
})

function setup(prefs: Partial<Settings> = {}) {
  const system: FakeNotification[] = []
  class FakeNotification {
    static isSupported = () => true
    handlers = new Map<string, (...args: unknown[]) => void>()
    visible = false
    constructor(readonly options: { title: string; body: string; silent: boolean }) {}
    on(event: string, handler: (...args: unknown[]) => void) {
      this.handlers.set(event, handler)
      return this
    }
    show() {
      this.visible = true
      system.push(this)
    }
    close() {
      this.visible = false
    }
  }
  const sounds: string[] = []
  const toasts: Toast[] = []
  const clicks: (string | null)[] = []
  const pills: string[] = []
  const notifier = createNotifier({
    settings: { get: () => ({ playSound: true, showNotifications: true, overlay: false, ...prefs }) as never },
    Notification: FakeNotification as unknown as typeof Electron.Notification,
    playSound: (name) => sounds.push(name),
    overlay: { show: ({ title, detail, tone }) => void pills.push([tone, title, detail].filter(Boolean).join(' | ')) },
    log: () => undefined,
  })
  notifier.onToast((toast) => toasts.push(toast))
  notifier.onClick((id) => clicks.push(id))
  return { notifier, system, sounds, toasts, clicks, pills, text: () => system.map(({ options }) => `${options.title} | ${options.body}`) }
}

beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

const TOO_BIG = "Clip saved, but it's too big for Discord | It's 27 MB and the limit is 20 MB. Click to trim it."

describe('a saved clip', () => {
  it.each([[true, 'Uploading to Discord.'], [false, 'Saved to your library.']])('is announced (uploading: %s)', (willUpload, body) => {
    const { notifier, sounds, toasts, text } = setup()
    notifier.clipSaved(clip('a', 18), willUpload)
    vi.runAllTimers()
    expect(text()).toEqual([`Clip saved | ${body}`])
    expect(sounds).toEqual(['saved'])
    expect(toasts).toEqual([{ tone: 'success', message: willUpload ? `Clip saved. ${body}` : 'Clip saved to your library.', clipId: 'a' }])
  })

  it('respects the sound and notification switches', () => {
    const { notifier, system, sounds, toasts } = setup({ playSound: false, showNotifications: false })
    notifier.clipSaved(clip('a'), false)
    vi.runAllTimers()
    expect([system.length, sounds.length, toasts.length]).toEqual([0, 0, 1])
  })
})

describe('a clip that is too big', () => {
  it.each(['tooBig first', 'clipSaved first'])('gives one notice, not two: %s', (order) => {
    const { notifier, sounds, toasts, text } = setup()
    const steps = [() => notifier.tooBig(clip('a'), 20 * MIB, false), () => notifier.clipSaved(clip('a'), false)]
    if (order === 'clipSaved first') steps.reverse()
    steps.forEach((step) => step())
    vi.runAllTimers()
    expect(text()).toEqual([TOO_BIG])
    expect(sounds).toEqual(['problem'])
    expect(toasts).toHaveLength(1)
  })

  it('is always reported in both places, even with notifications off', () => {
    const { notifier, toasts, sounds, text } = setup({ showNotifications: false, playSound: false })
    notifier.tooBig(clip('a'), 20 * MIB, false)
    expect(text()).toEqual([TOO_BIG])
    expect(toasts).toEqual([{
      tone: 'warning', message: TOO_BIG.replace(' | ', '. '), clipId: 'a', action: { label: 'Upload smaller copy', do: { shrinkUpload: 'a' } },
    }])
    expect(sounds).toEqual([])
  })

  it('replaces the older notice when Discord refuses it later, and does not affect other clips', () => {
    const { notifier, system, text } = setup()
    notifier.clipSaved(clip('a', 18), true)
    notifier.clipSaved(clip('b', 18), true)
    vi.advanceTimersByTime(5000)
    notifier.tooBig(clip('a', 18), 20 * MIB, false)
    expect(system.map((item) => item.visible)).toEqual([false, true, true])
    expect(text()[2]).toContain("It's 18 MB and Discord did not accept it. Click to trim it.")
  })

  it('never claims that 20 MB is over a limit of 20 MB', () => {
    const { notifier, text } = setup()
    notifier.tooBig(clip('a', 20.02), 20 * MIB, false)
    expect(text()[0]).toContain("It's 20.1 MB and the limit is 20 MB.")
  })

  it('says that a smaller copy is on its way when the app makes one by itself', () => {
    const { notifier, sounds, toasts, pills, text } = setup({ overlay: true })
    notifier.tooBig(clip('a'), 20 * MIB, true)
    notifier.clipSaved(clip('a'), false)
    vi.runAllTimers()
    expect(text()).toEqual([expect.stringMatching(/A smaller copy is being made and will be posted instead\.$/)])
    expect(toasts).toEqual([{ tone: 'info', message: expect.stringContaining('smaller copy'), clipId: 'a' }])
    expect(sounds).toEqual(['saved'])
    expect(pills).toEqual(['info | Too big for Discord | Clip saved, a smaller copy will be posted'])
  })

  it.each<[string, Partial<Clip>]>([['HEVC', { codec: 'hevc' }], ['a black clip', { black: true }], ['a picture', { kind: 'screenshot', codec: '' }]])(
    'never offers a smaller copy of %s', (_name, more) => {
      const { notifier, toasts, sounds } = setup()
      notifier.tooBig(clip('a', 27, null, more), 20 * MIB, false)
      expect(toasts[0]!.action).toBeUndefined()
      expect(toasts[0]!.message).not.toContain('smaller copy')
      expect(sounds).toEqual(['problem'])
    })
})

describe('a black clip', () => {
  it('is a problem, not a success, and comes with what to do', () => {
    const { notifier, sounds, toasts, pills, text } = setup({ overlay: true })
    notifier.clipSaved(clip('a', 1, null, { black: true }), true)
    vi.runAllTimers()
    expect(text()).toEqual([expect.stringMatching(/^Clip saved, but it is completely black \| Open Scenes/)])
    expect(sounds).toEqual(['problem'])
    expect(toasts).toEqual([{ tone: 'warning', message: expect.stringMatching(/completely black\. Open Scenes/), clipId: 'a' }])
    expect(pills).toEqual([expect.stringMatching(/^bad \| Clip is completely black/)])
  })

  it('that is also too big says both in one notice', () => {
    const { notifier, text } = setup()
    notifier.clipSaved(clip('a', 27, null, { black: true }), false)
    notifier.tooBig(clip('a', 27, null, { black: true }), 20 * MIB, false)
    vi.runAllTimers()
    expect(text()).toEqual([expect.stringMatching(/too big for Discord \| .*completely black/)])
  })
})

describe('the message over the game', () => {
  const everything = (notifier: ReturnType<typeof setup>['notifier']): void => {
    notifier.clipSaved(clip('a'), true)
    vi.runAllTimers()
    notifier.screenshotSaved(clip('b', 1, null, { kind: 'screenshot' }))
    notifier.clipping(true)
    notifier.clipping(false)
    notifier.recording(true)
    notifier.recording(false)
    notifier.marked(2)
    notifier.micMuted(true)
    notifier.micMuted(false)
    notifier.uploading(true)
    notifier.uploading(false)
    notifier.tooBig(clip('c'), 20 * MIB, false)
    notifier.uploadFailed(clip('d', 1, 'offline'))
    notifier.problem('Turn clipping on first.')
  }

  it('is shown for everything that happens during a game', () => {
    const { notifier, pills, sounds, text } = setup({ overlay: true })
    everything(notifier)
    expect(pills).toEqual([
      'good | Clip saved | Uploading to Discord', 'good | Screenshot saved', 'info | Clipping is on', 'info | Clipping is off',
      'info | Recording started', 'info | Recording stopped',
      'info | Moment marked | 2 in this recording', 'info | Microphone muted', 'info | Microphone on',
      'info | Uploads on | New clips go to Discord', 'info | Uploads off | New clips stay on this computer',
      'bad | Too big for Discord | The clip is saved in your library', 'bad | Not posted to Discord | There is no internet connection',
      'bad | Something needs your attention | Turn clipping on first.',
    ])
    expect(sounds).toEqual(['saved', 'saved', 'start', 'stop', 'start', 'stop', 'problem', 'problem', 'problem'])
    // Short answers are not given twice.
    expect(text().map((line) => line.split(' | ')[0])).toEqual([
      'Clip saved', 'Screenshot saved', "Clip saved, but it's too big for Discord", 'Your clip was not posted to Discord', 'Something needs your attention',
    ])
  })

  it('is replaced by system notifications when it is off, and by nothing when both are', () => {
    const off = setup({ overlay: false })
    everything(off.notifier)
    expect(off.pills).toEqual([])
    expect(off.system).toHaveLength(14)
    const quiet = setup({ overlay: false, showNotifications: false })
    everything(quiet.notifier)
    expect(quiet.text().map((line) => line.split(' | ')[0])).toEqual(["Clip saved, but it's too big for Discord", 'Your clip was not posted to Discord'])
  })

  it('says inside the app as well that clipping or recording was switched, and respects the sound switch', () => {
    const { notifier, toasts, sounds } = setup({ playSound: false })
    notifier.clipping(true)
    notifier.clipping(false)
    notifier.recording(true)
    notifier.recording(false)
    expect(toasts.map(({ message }) => message)).toEqual(['Clipping is on.', 'Clipping is off.', 'Recording started.', 'Recording stopped.'])
    expect(sounds).toEqual([])
  })
})

describe('other news', () => {
  it('always reports a failed upload, with what to do next', () => {
    const { notifier, toasts, text } = setup({ showNotifications: false })
    notifier.uploadFailed(clip('a', 18, 'revoked'))
    notifier.uploadFailed(clip('b', 18, null))
    expect(text()[0]).toMatch(/not posted to Discord \| .*Sign in again in Settings/)
    expect(toasts.map((toast) => toast.tone)).toEqual(['error', 'error'])
  })

  it.each<[UploadErrorCode, Toast['action']]>([
    ['offline', { label: 'Try again', do: { upload: 'a' } }],
    ['rejected', { label: 'Try again', do: { upload: 'a' } }],
    ['rate_limited', { label: 'Try again', do: { upload: 'a' } }],
    ['revoked', { label: 'Open settings', do: { openSettings: 'discord' } }],
    ['not_connected', { label: 'Open settings', do: { openSettings: 'discord' } }],
    ['no_channel', { label: 'Open settings', do: { openSettings: 'discord' } }],
    ['not_allowed', { label: 'Open settings', do: { openSettings: 'discord' } }],
    ['file_missing', undefined],
  ])('offers the way out of a failed upload: %s', (error, action) => {
    const { notifier, toasts } = setup()
    notifier.uploadFailed(clip('a', 18, error))
    expect(toasts[0]!.action).toEqual(action)
  })

  it.each<[UploadErrorCode, RegExp]>([
    ['no_channel', /^(.+) has no clips channel that works/],
    ['not_allowed', /^(.+) does not let you post clips right now/],
  ])('says which server is to blame: %s', (error, expected) => {
    const { notifier, text, pills } = setup({ overlay: true })
    const { upload } = clip('a', 18, error)
    notifier.uploadFailed(clip('a', 18, error, { upload: { ...upload, server: { id: '1', name: 'Friday Night Squad' } } }))
    notifier.uploadFailed(clip('b', 18, error))
    expect(text().map((line) => expected.exec(line.split(' | ')[1]!)?.[1])).toEqual(['Friday Night Squad', 'That server'])
    // Short enough to read in passing, however long the name is.
    for (const pill of pills) expect(pill).toMatch(/^bad \| Not posted to Discord \| That server /)
  })

  it('does not say "uploading" after an upload that failed at once', () => {
    const { notifier, text } = setup()
    notifier.clipSaved(clip('a', 18), true)
    notifier.uploadFailed(clip('a', 18, 'revoked'))
    vi.runAllTimers()
    expect(text()).toEqual([expect.stringMatching(/^Your clip was not posted/)])
  })

  it('shows a finished upload only inside the app', () => {
    const { notifier, system, toasts } = setup()
    notifier.uploaded(clip('a'))
    expect(system).toHaveLength(0)
    expect(toasts).toEqual([{ tone: 'success', message: 'Uploaded to Discord.', clipId: 'a' }])
    const { upload } = clip('b')
    notifier.uploaded(clip('b', 18, null, { upload: { ...upload, server: { id: '1', name: 'Friday Night Squad' } } }))
    expect(toasts[1]!.message).toBe('Uploaded to Friday Night Squad.')
  })

  it('says that the app goes on after its window is closed, even with notifications off', () => {
    const { notifier, clicks, sounds, system, text, toasts } = setup({ showNotifications: false })
    notifier.stillRunning()
    expect(text()).toEqual([expect.stringMatching(/^Clipline is still running \| .*To quit, right-click its icon near the clock/)])
    // The window it was closed from cannot show a message.
    expect([toasts, sounds]).toEqual([[], []])
    system[0]!.handlers.get('click')!()
    expect(clicks).toEqual([null])
  })

  it('passes on clicks, and does not pile up copies of the same problem', () => {
    const { notifier, system, clicks } = setup()
    notifier.tooBig(clip('a'), 20 * MIB, false)
    notifier.problem('Turn clipping on first.')
    notifier.problem('Turn clipping on first.')
    system[0]!.handlers.get('click')!()
    system[2]!.handlers.get('click')!()
    expect(clicks).toEqual(['a', null])
    expect(system.map((item) => item.visible)).toEqual([true, false, true])
  })

  it('still shows the message inside the app when the system refuses notifications', () => {
    const toasts: Toast[] = []
    const notifier = createNotifier({
      settings: { get: () => ({ playSound: false, showNotifications: true, overlay: false }) as never },
      Notification: class { static isSupported = () => { throw new Error('no') } } as unknown as typeof Electron.Notification,
      playSound: () => undefined,
      overlay: { show: () => undefined },
      log: () => undefined,
    })
    notifier.onToast((toast) => toasts.push(toast))
    notifier.tooBig(clip('a'), 20 * MIB, false)
    expect(toasts).toHaveLength(1)
  })
})
