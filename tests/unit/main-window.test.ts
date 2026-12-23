import { EventEmitter } from 'node:events'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createMainWindow } from '../../src/main/mainWindow'
import { createSoundPlayer } from '../../src/main/system/soundPlayer'

class FakeWindow extends EventEmitter {
  static made: FakeWindow[] = []
  static failing = false
  sent: unknown[][] = []
  pages: string[] = []
  destroyed = false
  minimised = false
  visible: boolean
  webContents = { send: (...news: unknown[]) => void this.sent.push(news) }
  constructor(options: boolean | object = true) {
    super()
    if (FakeWindow.failing) throw new Error('no window')
    this.visible = options === true
    FakeWindow.made.push(this)
  }
  isVisible = () => this.visible
  isMinimized = () => this.minimised
  isDestroyed = () => this.destroyed
  restore = () => void (this.minimised = false)
  focus = vi.fn()
  show = () => void ((this.visible = true), this.emit('show'))
  hide = () => void ((this.visible = false), this.emit('hide'))
  destroy = () => void ((this.destroyed = true), (this.visible = false), this.emit('closed'))
  loadURL = async (url: string) => void this.pages.push(Buffer.from(url.split('base64,')[1]!, 'base64').toString())
}
const made = (): FakeWindow => FakeWindow.made.at(-1)!

beforeEach(() => {
  vi.useFakeTimers()
  FakeWindow.made = []
  FakeWindow.failing = false
})
afterEach(() => void vi.useRealTimers())

describe('the window of the app', () => {
  const setUp = (inUse: () => boolean | Promise<boolean> = () => false) =>
    createMainWindow({ make: (show) => new FakeWindow(show) as never, inUse })

  it('is let go a minute after it was closed, and made again when it is opened', async () => {
    const window = setUp()
    window.open()
    const first = made()
    first.hide()
    await vi.advanceTimersByTimeAsync(59_000)
    expect(window.current()).toBe(first)
    await vi.advanceTimersByTimeAsync(1_000)
    expect([first.destroyed, window.current(), window.isVisible()]).toEqual([true, null, false])
    // Nobody is there to hear it.
    window.send('toast', { tone: 'info', message: 'Hello' })
    window.open()
    expect(window.current()).toBe(made())
    expect(made()).not.toBe(first)
  })

  it('stays when it is opened again in time', async () => {
    const window = setUp()
    window.open()
    made().hide()
    await vi.advanceTimersByTimeAsync(30_000)
    window.open()
    await vi.advanceTimersByTimeAsync(600_000)
    expect(FakeWindow.made).toHaveLength(1)
    expect(made()).toMatchObject({ destroyed: false, visible: true })
    expect(made().focus).toHaveBeenCalledOnce()
  })

  it('stays for as long as something in it would be lost', async () => {
    let busy = true
    const window = setUp(async () => busy)
    window.open()
    made().hide()
    await vi.advanceTimersByTimeAsync(300_000)
    expect(made().destroyed).toBe(false)
    busy = false
    await vi.advanceTimersByTimeAsync(60_000)
    expect(window.current()).toBeNull()
  })

  it('goes also when its page no longer answers', async () => {
    const window = setUp(() => Promise.reject(new Error('gone')))
    window.open()
    made().hide()
    await vi.advanceTimersByTimeAsync(60_000)
    expect(window.current()).toBeNull()
  })

  it('takes a new page where it should begin, and tells an open one', () => {
    const window = setUp()
    window.open({ page: 'library', clipId: 'c1' })
    expect(made().sent).toEqual([])
    expect(window.takePlace()).toEqual({ page: 'library', clipId: 'c1' })
    expect(window.takePlace()).toBeNull()
    window.open({ page: 'home' })
    expect(made().sent).toEqual([['navigate', { page: 'home' }]])
  })

  it('can be there without being seen, and then goes by itself as well', async () => {
    const window = setUp()
    window.prepare()
    window.prepare()
    expect(FakeWindow.made).toHaveLength(1)
    expect(window.isVisible()).toBe(false)
    await vi.advanceTimersByTimeAsync(60_000)
    expect(window.current()).toBeNull()
  })

  it('comes back from the taskbar', () => {
    const window = setUp()
    window.open()
    made().minimised = true
    expect(window.isVisible()).toBe(false)
    window.open()
    expect(window.isVisible()).toBe(true)
    expect(made().minimised).toBe(false)
  })
})

describe('sounds without a window', () => {
  const setUp = () => {
    const log = vi.fn()
    const player = createSoundPlayer({
      BrowserWindow: FakeWindow as unknown as typeof Electron.BrowserWindow, dir: 'resources/sounds', log, settings: { get: () => ({ soundVolume: 0.4 }) as never },
    })
    return { player, log }
  }

  it('play in a hidden window that is gone again shortly after', () => {
    const { player, log } = setUp()
    player.play('saved')
    player.play('stop')
    expect(FakeWindow.made).toHaveLength(1)
    expect(made().visible).toBe(false)
    expect(made().pages).toHaveLength(2)
    expect(made().pages[0]).toMatch(/new Audio\('data:audio\/wav;base64,UklGR.*sound\.volume = 0\.4; sound\.play\(\)/)
    vi.advanceTimersByTime(5_000)
    expect(made().destroyed).toBe(true)
    expect(log).not.toHaveBeenCalled()
  })

  it('never stop the app', () => {
    const { player, log } = setUp()
    FakeWindow.failing = true
    player.play('problem')
    expect(log).toHaveBeenCalledOnce()
    player.dispose()
  })
})
