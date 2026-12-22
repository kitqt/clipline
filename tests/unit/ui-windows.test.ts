import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Accent, Theme } from '@shared/types'
import { keyCaps } from '@/lib/format'
import { windowLabel } from '@/pages/Scenes/model'

const made = vi.hoisted(() => ({ options: {} as Electron.BrowserWindowConstructorOptions, removeMenu: vi.fn(), room: { width: 1280, height: 672 } }))
vi.mock('electron', () => ({
  shell: {},
  nativeTheme: {},
  screen: { getPrimaryDisplay: () => ({ workAreaSize: made.room }) },
  BrowserWindow: class {
    webContents = { setWindowOpenHandler: vi.fn(), on: vi.fn(), session: { setPermissionRequestHandler: vi.fn() } }
    removeMenu = made.removeMenu
    loadFile = vi.fn()
    constructor(options: Electron.BrowserWindowConstructorOptions) {
      made.options = options
    }
  },
}))
const { createWindow } = await import('../../src/main/window')

const system = process.platform
const on = (platform: NodeJS.Platform, theme: Theme = 'dark', accent: Accent = 'blue'): void => {
  Object.defineProperty(process, 'platform', { value: platform })
  made.removeMenu.mockClear()
  createWindow({ show: false, look: { theme, accent } })
}
/** A value as one theme ends up with it: its own, or else the one of the dark theme */
const css = readFileSync('src/renderer/src/styles/tokens.css', 'utf8')
const token = (name: string, theme: Theme): string | undefined => {
  const block = (start: string): string => css.slice(css.indexOf(start)).split('}')[0]!
  const find = (text: string): string | undefined => new RegExp(`${name}: ([^;]+);`).exec(text)?.[1]
  return find(theme === 'dark' ? '' : block(`:root[data-theme='${theme}']`)) ?? find(block(':root {'))
}
afterEach(() => void Object.defineProperty(process, 'platform', { value: system }))

describe('the window frame', () => {
  it.each(['dark', 'black', 'light'] as const)('matches the stylesheet in the %s theme', (theme) => {
    on('win32', theme)
    const { height, symbolColor } = made.options.titleBarOverlay as Electron.TitleBarOverlay
    expect(made.options.titleBarStyle).toBe('hidden')
    expect(token('--top', theme)).toBe(`${height}px`)
    expect(token('--ink-soft', theme)).toBe(symbolColor)
    expect(token('--frame-fill', theme)).toBe(made.options.backgroundColor)
    expect(made.removeMenu).toHaveBeenCalled()
  })

  /** What `color-mix(in srgb, var(--window) 62%, var(--surface))` gives for a palette */
  const palette = (accent: Accent): { frame: string; signs: string } => {
    const block = css.slice(css.indexOf(`:root[data-accent='${accent}'], [data-palette='${accent}'] {`)).split('}')[0]!
    const value = (name: string): string => new RegExp(`--palette-${name}: #([0-9A-Fa-f]{6});`).exec(block)![1]!
    const parts = (hex: string): number[] => [0, 2, 4].map((at) => parseInt(hex.slice(at, at + 2), 16))
    const [back, front] = [parts(value('window')), parts(value('panel'))]
    return { frame: `#${back.map((part, index) => Math.round(part * 0.62 + front[index]! * 0.38).toString(16).padStart(2, '0')).join('')}`, signs: `#${value('soft').toLowerCase()}` }
  }
  it.each(['glacier', 'afterglow', 'apex', 'velvet'] as const)('takes on the %s palette, but only in the dark theme', (accent) => {
    expect(css).toContain('--frame-fill: color-mix(in srgb, var(--window) 62%, var(--surface));')
    on('win32', 'dark', accent)
    expect(made.options.backgroundColor).toBe(palette(accent).frame)
    expect((made.options.titleBarOverlay as Electron.TitleBarOverlay).symbolColor).toBe(palette(accent).signs)
    for (const theme of ['black', 'light'] as const) {
      on('win32', theme, accent)
      expect(made.options.backgroundColor).toBe(token('--frame-fill', theme))
    }
  })

  it('keeps the macOS title bar and menu', () => {
    on('darwin')
    expect(made.options).toMatchObject({ titleBarStyle: 'hiddenInset', titleBarOverlay: false })
    expect(made.removeMenu).not.toHaveBeenCalled()
  })

  it('fits a laptop screen at 150%', () => {
    on('win32')
    expect(made.options).toMatchObject({ width: 1280, height: 672, minHeight: 620 })
  })
})

describe('words on Windows', () => {
  it('names keys as they are printed', () => {
    expect(keyCaps('Control+F10', 'win32')).toEqual(['Ctrl', 'F10'])
    expect(keyCaps('Alt+PageUp', 'win32')).toEqual(['Alt', 'Page Up'])
    expect(keyCaps('Shift+Return', 'win32')).toEqual(['Shift', 'Enter'])
    expect(keyCaps('Alt+numadd', 'win32')).toEqual(['Alt', 'Num +'])
    expect(keyCaps('Control+num5', 'win32')).toEqual(['Ctrl', 'Num 5'])
  })

  it('names windows by their title, because Windows only knows an app by its file', () => {
    expect(windowLabel({ id: 'Minecraft 1.21:GLFW30:javaw.exe', app: 'javaw', title: 'Minecraft 1.21' })).toBe('Minecraft 1.21')
    expect(windowLabel({ id: 'x:y:game.exe', app: 'game', title: '' })).toBe('game')
    expect(windowLabel({ id: '4021', app: 'Safari', title: 'Start page' })).toBe('Safari: Start page')
  })
})
