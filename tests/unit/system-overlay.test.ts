import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Corner, Platform } from '@shared/types'
import { createOverlay, overlayPage } from '../../src/main/system/overlay'

const SCREENS = [{ x: 0, y: 25, width: 1512, height: 900 }, { x: -1920, y: -100, width: 1920, height: 1040 }]

class FakeWindow {
  static made: FakeWindow[] = []
  static failing = false
  calls: string[] = []
  pages: string[] = []
  loads: { done: () => void; fail: (error: Error) => void }[] = []
  bounds = {}
  visible = false
  destroyed = false
  constructor(readonly options: Electron.BrowserWindowConstructorOptions) {
    if (FakeWindow.failing) throw new Error('no window')
    FakeWindow.made.push(this)
  }
  on() {}
  isDestroyed = () => this.destroyed
  destroy = () => void ((this.destroyed = true), (this.visible = false))
  hide = () => void (this.visible = false)
  showInactive = () => void ((this.visible = true), this.calls.push('showInactive'))
  setBounds = (bounds: object) => void (this.bounds = bounds)
  setIgnoreMouseEvents = (on: boolean) => void this.calls.push(`ignoreMouse ${on}`)
  setContentProtection = (on: boolean) => void this.calls.push(`protect ${on}`)
  setAlwaysOnTop = (on: boolean, level: string) => void this.calls.push(`top ${on} ${level}`)
  setVisibleOnAllWorkspaces = (on: boolean, options: object) => void this.calls.push(`everywhere ${on} ${JSON.stringify(options)}`)
  loadURL(url: string) {
    this.loads.at(-1)?.fail(new Error('ERR_ABORTED'))
    this.pages.push(Buffer.from(url.split('base64,')[1]!, 'base64').toString())
    return new Promise<void>((done, fail) => void this.loads.push({ done, fail }))
  }
}

function setup(corner: Corner = 'top-right', platform: Platform = 'win32', screen = 0) {
  const log = vi.fn()
  const overlay = createOverlay({
    BrowserWindow: FakeWindow as unknown as typeof Electron.BrowserWindow,
    screen: { getCursorScreenPoint: () => ({ x: 1, y: 1 }), getDisplayNearestPoint: () => ({ workArea: SCREENS[screen] }) as Electron.Display },
    settings: { get: () => ({ overlayCorner: corner }) as never },
    platform, log,
  })
  const loaded = async (): Promise<void> => {
    FakeWindow.made.at(-1)!.loads.at(-1)!.done()
    await vi.advanceTimersByTimeAsync(0)
  }
  return { overlay, log, loaded }
}

beforeEach(() => {
  vi.useFakeTimers()
  FakeWindow.made = []
  FakeWindow.failing = false
})
afterEach(() => void vi.useRealTimers())

describe('the message over the game', () => {
  it('costs nothing until it is needed, shows for a moment, and later gives its memory back', async () => {
    const { overlay, loaded } = setup()
    expect(FakeWindow.made).toHaveLength(0)
    overlay.show({ title: 'Clip saved', tone: 'good' })
    const [window] = FakeWindow.made
    expect(window!.visible).toBe(false)
    await loaded()
    expect(window!.visible).toBe(true)
    vi.advanceTimersByTime(2400)
    expect(window!.visible).toBe(true)
    vi.advanceTimersByTime(200)
    expect([window!.visible, window!.destroyed]).toEqual([false, false])
    vi.advanceTimersByTime(60_000)
    expect(window!.destroyed).toBe(true)
    overlay.show({ title: 'Again', tone: 'good' })
    expect(FakeWindow.made).toHaveLength(2)
  })

  it('gives long explanations more time', async () => {
    const { overlay, loaded } = setup()
    overlay.show({ title: 'Something needs your attention', detail: 'x'.repeat(100), tone: 'bad' })
    await loaded()
    vi.advanceTimersByTime(4900)
    expect(FakeWindow.made[0]!.visible).toBe(true)
    vi.advanceTimersByTime(200)
    expect(FakeWindow.made[0]!.visible).toBe(false)
  })

  it('replaces the old message with the new one, which gets its full time', async () => {
    const { overlay, loaded, log } = setup()
    overlay.show({ title: 'First', tone: 'good' })
    await loaded()
    vi.advanceTimersByTime(2000)
    overlay.show({ title: 'Second', tone: 'good' })
    overlay.show({ title: 'Third', tone: 'good' })
    await loaded()
    const [window] = FakeWindow.made
    vi.advanceTimersByTime(2000)
    expect(window!.visible).toBe(true)
    expect(window!.pages.at(-1)).toContain('Third')
    expect(FakeWindow.made).toHaveLength(1)
    // The one that never got to load is not a problem worth logging.
    expect(log).not.toHaveBeenCalled()
  })

  it.each<[Corner, number, object]>([
    ['top-left', 0, { x: 0, y: 25 }], ['top-right', 0, { x: 1112, y: 25 }], ['bottom-left', 0, { x: 0, y: 775 }],
    ['bottom-right', 0, { x: 1112, y: 775 }], ['bottom-right', 1, { x: -400, y: 790 }],
  ])('sits in the corner %s of the screen with the pointer (%i)', (corner, screen, place) => {
    setup(corner, 'win32', screen).overlay.show({ title: 'Clip saved', tone: 'good' })
    expect(FakeWindow.made[0]!.bounds).toEqual({ ...place, width: 400, height: 150 })
  })

  it('never takes the keyboard, the mouse or a place in the task bar, and stays out of recordings every time', async () => {
    const { overlay, loaded } = setup()
    for (const title of ['One', 'Two']) {
      overlay.show({ title, tone: 'info' })
      await loaded()
      vi.advanceTimersByTime(3000)
    }
    const { options, calls } = FakeWindow.made[0]!
    expect(options).toMatchObject({ focusable: false, skipTaskbar: true, show: false, transparent: true, title: '' })
    expect(options.webPreferences).toMatchObject({ sandbox: true, nodeIntegration: false, javascript: false })
    expect(options.webPreferences).not.toHaveProperty('preload')
    const shown = ['protect true', 'top true screen-saver', 'showInactive']
    expect(calls).toEqual(['ignoreMouse true', ...shown, ...shown])
  })

  it('lies over full-screen apps on a Mac without the app losing its Dock icon', () => {
    setup('top-right', 'darwin').overlay.show({ title: 'Clip saved', tone: 'good' })
    const { options, calls } = FakeWindow.made[0]!
    expect(options.type).toBe('panel')
    expect(calls).toContain('everywhere true {"visibleOnFullScreen":true,"skipTransformProcessType":true}')
  })

  it('never throws, and shows nothing after it was disposed', async () => {
    const { overlay, loaded, log } = setup()
    overlay.show({ title: 'Clip saved', tone: 'good' })
    const [window] = FakeWindow.made
    overlay.dispose()
    await loaded()
    expect([window!.visible, window!.destroyed]).toEqual([false, true])
    FakeWindow.failing = true
    expect(() => overlay.show({ title: 'Clip saved', tone: 'good' })).not.toThrow()
    expect(log).toHaveBeenCalledOnce()
  })
})

describe('its page', () => {
  it('shows what people typed as text, and could not run or load anything', () => {
    const page = overlayPage({ title: '<img src=x onerror=alert(1)>', detail: '"&\'</div><script>', tone: 'bad' }, 'top-right', 2500)
    expect(page).toContain('&lt;img src=x onerror=alert(1)&gt;')
    expect(page).toContain('&quot;&amp;&#39;&lt;/div&gt;&lt;script&gt;')
    expect(page).not.toMatch(/<script|<img/)
    expect(page).toContain(`content="default-src 'none'; style-src 'unsafe-inline'"`)
  })

  it('does not move for people who asked for less motion', () => {
    expect(overlayPage({ title: 'Clip saved', tone: 'good' }, 'top-right', 2500)).toMatch(/prefers-reduced-motion: reduce\) \{ \.card \{ animation: out 1ms/)
  })
})
