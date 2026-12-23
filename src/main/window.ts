import { join } from 'node:path'
import { BrowserWindow, nativeTheme, screen, shell } from 'electron'
import { APP_NAME } from '@shared/constants'
import type { Accent, Settings } from '@shared/types'

/** --top in tokens.css: the bar at the top of every page is also the title bar. */
const BAR_HEIGHT = 68
/** --frame-fill and --ink-soft of each theme in tokens.css */
const COLOURS = {
  dark: { frame: '#111317', signs: '#afb5c0' },
  black: { frame: '#000000', signs: '#afb5c0' },
  light: { frame: '#e9e9ec', signs: '#54545f' },
}
/** The same two for the palettes that tint the dark theme. tests/unit/ui-windows.test.ts fails when they differ from tokens.css */
const PALETTES: Partial<Record<Accent, (typeof COLOURS)['dark']>> = {
  glacier: { frame: '#0c1927', signs: '#b3c5da' },
  afterglow: { frame: '#181421', signs: '#bfb8ce' },
  apex: { frame: '#151914', signs: '#c0c9bb' },
  velvet: { frame: '#20131d', signs: '#d1b9c8' },
}

type Look = Pick<Settings, 'theme' | 'accent'>
function coloursOf({ theme, accent }: Look): (typeof COLOURS)['dark'] {
  const shown = theme === 'system' ? (nativeTheme.shouldUseDarkColors ? 'dark' : 'light') : theme
  return (shown === 'dark' && PALETTES[accent]) || COLOURS[shown]
}
/** Windows draws its own minimise, maximise and close buttons over the bar. Clear, so that they take on whatever is behind them. */
const windowsButtons = (look: Look) => ({ color: '#00000000', symbolColor: coloursOf(look).signs, height: BAR_HEIGHT })

/** The parts of the window that the page cannot draw: its edge, native menus and, on Windows, its buttons. */
export function applyLook(window: BrowserWindow, look: Look): void {
  nativeTheme.themeSource = look.theme === 'black' ? 'dark' : look.theme
  window.setBackgroundColor(coloursOf(look).frame)
  if (process.platform === 'win32') window.setTitleBarOverlay(windowsButtons(look))
}

export function createWindow(options: { show: boolean; look: Look; icon?: string }): BrowserWindow {
  const windows = process.platform === 'win32'
  const { look } = options
  nativeTheme.themeSource = look.theme === 'black' ? 'dark' : look.theme
  // A laptop at 150% has less room than the window would like, and Windows would let it hang off the screen.
  const room = screen.getPrimaryDisplay().workAreaSize
  const window = new BrowserWindow({
    width: Math.min(1280, room.width),
    height: Math.min(820, room.height),
    minWidth: Math.min(960, room.width),
    minHeight: Math.min(620, room.height),
    show: false,
    title: APP_NAME,
    icon: options.icon,
    backgroundColor: coloursOf(look).frame,
    titleBarStyle: windows ? 'hidden' : process.platform === 'darwin' ? 'hiddenInset' : 'default',
    titleBarOverlay: windows && windowsButtons(look),
    // In the middle of the bar's height, left of the name
    trafficLightPosition: { x: 18, y: 27 },
    webPreferences: {
      preload: join(import.meta.dirname, '../preload/index.cjs'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      // The window plays the "clip saved" sound while hidden or behind a game. Nothing else goes on there: Chromium
      // stops drawing a window that is covered, minimised or closed, so that the graphics card is left to the game.
      autoplayPolicy: 'no-user-gesture-required',
    },
  })
  // Otherwise Alt drops Electron's own menu over the page. Copy, paste and undo in text fields do not depend on it.
  if (windows) window.removeMenu()
  if (options.show) {
    window.once('ready-to-show', () => {
      window.show()
      window.focus()
    })
  }

  // The interface never navigates. Web links open in the person's browser.
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://')) void shell.openExternal(url)
    return { action: 'deny' }
  })
  window.webContents.on('will-navigate', (event) => event.preventDefault())
  window.webContents.session.setPermissionRequestHandler((_contents, permission, allow) => allow(permission === 'fullscreen'))

  const devUrl = process.env['ELECTRON_RENDERER_URL']
  if (devUrl) void window.loadURL(devUrl)
  else void window.loadFile(join(import.meta.dirname, '../renderer/index.html'))
  return window
}
