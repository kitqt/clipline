import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import type { TrayState } from '../../src/main/contracts'
import { createTray } from '../../src/main/system/tray'
import type { Platform } from '@shared/types'

const iconDir = join(import.meta.dirname, '../../resources/tray')
type Item = Electron.MenuItemConstructorOptions

function setup(platform: Platform = 'darwin') {
  const seen = { image: '', tip: '', menu: [] as Item[], images: 0, destroyed: false, click: null as null | (() => void) }
  class FakeTray {
    setImage = (image: string) => void ((seen.image = image), seen.images++)
    setToolTip = (tip: string) => void (seen.tip = tip)
    setContextMenu = (menu: Item[]) => void (seen.menu = menu)
    on = (_event: string, handler: () => void) => void (seen.click = handler)
    destroy = () => void (seen.destroyed = true)
  }
  const actions = {
    open: vi.fn(), setClipping: vi.fn(), saveClip: vi.fn(), setRecording: vi.fn(), setAutoUpload: vi.fn(), pauseUploads: vi.fn(),
    screenshot: vi.fn(), openFolder: vi.fn(), quit: vi.fn(),
  }
  const tray = createTray({
    Tray: FakeTray as never,
    Menu: { buildFromTemplate: (items: Item[]) => items } as never,
    nativeImage: { createFromPath: (path: string) => path } as never,
    iconDir, platform, actions, appName: 'Clipline',
  })
  const item = (label: RegExp): Item => seen.menu.find((entry) => label.test(entry.label ?? ''))!
  const click = (label: RegExp): void => (item(label).click as () => void)()
  return { tray, seen, actions, item, click }
}
const state = (patch: Partial<TrayState> = {}): TrayState => ({
  clipping: true, recording: false, autoUpload: true, uploadsPaused: false, discordConnected: true, ...patch,
})

describe('tray', () => {
  it.each<[Platform]>([['darwin'], ['win32']])('has a different icon file for every state on %s', (platform) => {
    const { tray, seen } = setup(platform)
    const files = new Set<string>()
    for (const clipping of [true, false]) for (const recording of [true, false]) for (const autoUpload of [true, false]) {
      tray.update(state({ clipping, recording, autoUpload }))
      expect(existsSync(seen.image), seen.image).toBe(true)
      if (platform === 'darwin') expect(existsSync(seen.image.replace('.png', '@2x.png'))).toBe(true)
      files.add(seen.image)
    }
    expect(files.size).toBe(6)
  })

  it('is sharp on Windows at every usual display scale, from 100% to 200%', () => {
    const { seen } = setup('win32')
    const ico = readFileSync(seen.image)
    const sizes = Array.from({ length: ico.readUInt16LE(4) }, (_, index) => ico[6 + index * 16])
    expect(sizes).toEqual(expect.arrayContaining([16, 20, 24, 32]))
  })

  it('says what is on, and does not draw again when nothing changed', () => {
    const { tray, seen } = setup()
    tray.update(state({ recording: true }))
    expect(seen.tip).toBe('Clipline: recording, clipping is on, auto-upload is on')
    const drawn = seen.images
    tray.update(state({ recording: true }))
    expect(seen.images).toBe(drawn)
  })

  it('switches things the other way round', () => {
    const { tray, actions, click, item } = setup()
    tray.update(state({ recording: true }))
    expect(item(/^Clipping$/).checked).toBe(true)
    click(/^Save clip$/)
    click(/^Take screenshot$/)
    click(/^Clipping$/)
    click(/^Stop recording$/)
    click(/^Auto-upload/)
    click(/^Pause uploads/)
    click(/^Open Clipline$/)
    click(/^Open clips folder$/)
    click(/^Quit Clipline$/)
    expect(actions.saveClip).toHaveBeenCalledOnce()
    expect(actions.setClipping).toHaveBeenCalledWith(false)
    expect(actions.setRecording).toHaveBeenCalledWith(false)
    expect(actions.setAutoUpload).toHaveBeenCalledWith(false)
    expect(actions.pauseUploads).toHaveBeenCalledWith(true)
    expect(actions.screenshot).toHaveBeenCalledOnce()
    expect(actions.openFolder).toHaveBeenCalledOnce()
    expect(actions.open).toHaveBeenCalledOnce()
    expect(actions.quit).toHaveBeenCalledOnce()
  })

  it('keeps its order', () => {
    const { tray, seen } = setup()
    tray.update(state())
    expect(seen.menu.map((entry) => entry.label ?? '-')).toEqual([
      'Save clip', 'Take screenshot', 'Start recording', '-', 'Clipping', '-', 'Auto-upload to Discord', 'Pause uploads this session', '-',
      'Open Clipline', 'Open clips folder', 'Quit Clipline',
    ])
  })

  it('shows uploads as off while they are paused, and lets go of the pause whatever else changed', () => {
    const { tray, seen, item } = setup()
    tray.update(state({ uploadsPaused: true }))
    expect(seen.image).toMatch(/clippingTemplate\.png$/)
    expect(seen.tip).toBe('Clipline: clipping is on, uploads are paused')
    expect(item(/^Auto-upload/).checked).toBe(true)
    tray.update(state({ uploadsPaused: true, autoUpload: false }))
    expect(item(/^Pause uploads/)).toMatchObject({ checked: true, enabled: true })
    tray.update(state({ autoUpload: false }))
    expect(item(/^Pause uploads/)).toMatchObject({ checked: false, enabled: false })
  })

  it('explains what is not possible yet', () => {
    const { tray, item, seen } = setup()
    tray.update(state({ clipping: false, discordConnected: false }))
    expect(item(/^Save clip/)).toMatchObject({ enabled: false, label: 'Save clip (turn on clipping first)' })
    expect(item(/^Auto-upload/)).toMatchObject({ enabled: false, checked: false, label: 'Auto-upload to Discord (set up Discord first)' })
    expect(seen.image).toMatch(/idleTemplate\.png$/)
  })

  it('opens the app on a click on Windows, but leaves a Mac click to the menu', () => {
    const windows = setup('win32')
    windows.seen.click!()
    expect(windows.actions.open).toHaveBeenCalledOnce()
    expect(setup('darwin').seen.click).toBeNull()
    windows.tray.dispose()
    expect(windows.seen.destroyed).toBe(true)
  })
})

describe('sounds', () => {
  it.each(['saved', 'problem', 'start', 'stop'])('%s.wav is a WAV file shorter than half a second', (name) => {
    const wav = readFileSync(join(iconDir, `../sounds/${name}.wav`))
    expect(wav.toString('latin1', 0, 4) + wav.toString('latin1', 8, 12)).toBe('RIFFWAVE')
    expect(wav.readUInt32LE(40) / wav.readUInt32LE(28)).toBeLessThan(0.5)
  })
})
