// The small message over the game. It never takes the keyboard or the mouse.
import type { Corner, Platform } from '@shared/types'
import type { Log, Overlay, SettingsStore } from '../contracts'

type Message = Parameters<Overlay['show']>[0]

/** The window is larger than the card in it: the rest is see-through and leaves room for the shadow. */
const SIZE = { width: 400, height: 150 }
const SHOW_MS = 2500
/** Nobody reads a long explanation in the time a short one takes. */
const SHOW_LONG_MS = 5000
const LONG_TEXT = 60
/** The window costs memory, so it goes when nothing more is said for a while. */
const CLOSE_MS = 60_000

export function createOverlay(options: {
  BrowserWindow: typeof Electron.BrowserWindow
  screen: Pick<Electron.Screen, 'getCursorScreenPoint' | 'getDisplayNearestPoint'>
  settings: Pick<SettingsStore, 'get'>
  platform: Platform
  log: Log
}): Overlay {
  const { BrowserWindow, screen, settings, platform, log } = options
  let window: Electron.BrowserWindow | null = null
  let timer: NodeJS.Timeout | undefined
  let latest = 0

  const close = (): void => {
    clearTimeout(timer)
    latest++
    if (window && !window.isDestroyed()) window.destroy()
    window = null
  }
  const open = (): Electron.BrowserWindow => {
    if (window && !window.isDestroyed()) return window
    window = new BrowserWindow({
      ...SIZE,
      // Without a name it stays out of every list of windows, also the one that tells which game is in front.
      title: '',
      show: false, frame: false, transparent: true, backgroundColor: '#00000000', hasShadow: false, thickFrame: false,
      focusable: false, skipTaskbar: true, resizable: false, movable: false, minimizable: false, maximizable: false, fullscreenable: false,
      // A panel can lie over the full-screen apps of a Mac without the app losing its Dock icon.
      type: platform === 'darwin' ? 'panel' : 'toolbar',
      hiddenInMissionControl: true,
      webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, javascript: false, devTools: false, backgroundThrottling: false },
    })
    window.on('page-title-updated', (event) => event.preventDefault())
    window.setIgnoreMouseEvents(true)
    if (platform === 'darwin') window.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true })
    return window
  }

  const present = (target: Electron.BrowserWindow, forMs: number): void => {
    // Every time: Windows can forget the first when a window hides, and games put themselves on top as well.
    target.setContentProtection(true)
    target.setAlwaysOnTop(true, 'screen-saver')
    target.showInactive()
    timer = setTimeout(() => {
      if (!target.isDestroyed()) target.hide()
      timer = setTimeout(close, CLOSE_MS)
    }, forMs)
  }

  return {
    show(message) {
      const failed = (error: unknown): void => log('overlay', 'could not show a message', error)
      try {
        clearTimeout(timer)
        const current = ++latest
        const corner = settings.get().overlayCorner
        const forMs = (message.detail?.length ?? 0) > LONG_TEXT ? SHOW_LONG_MS : SHOW_MS
        const target = open()
        target.setBounds(place(screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea, corner))
        const url = `data:text/html;base64,${Buffer.from(overlayPage(message, corner, forMs)).toString('base64')}`
        target.loadURL(url).then(
          () => void (current === latest && present(target, forMs)),
          // A newer message ends the loading of an older one.
          (error: unknown) => void (current === latest && failed(error)),
        ).catch(failed)
      } catch (error) {
        failed(error)
      }
    },
    dispose: close,
  }
}

function place(area: Electron.Rectangle, corner: Corner): Electron.Rectangle {
  const x = corner.endsWith('left') ? area.x : area.x + area.width - SIZE.width
  const y = corner.startsWith('top') ? area.y : area.y + area.height - SIZE.height
  return { x: Math.round(x), y: Math.round(y), ...SIZE }
}

const TONES: Record<Message['tone'], { colour: string; sign: string }> = {
  good: { colour: '#74c08f', sign: '<path d="M5.6 9.3l2.3 2.3 4.6-5"/>' },
  bad: { colour: '#ee8f88', sign: '<path d="M9 5v4.6M9 12.7v.1"/>' },
  info: { colour: '#79a8ff', sign: '<path d="M9 8.4V13M9 5.3v-.1"/>' },
}
const HTML_SIGNS: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }
const safe = (text: string): string => text.replace(/[&<>"']/g, (sign) => HTML_SIGNS[sign]!)

/** A page without any script. Colours are those of the app's dark look in tokens.css. */
export function overlayPage({ title, detail, tone }: Message, corner: Corner, forMs: number): string {
  const { colour, sign } = TONES[tone]
  const [vertical, horizontal] = corner.split('-') as ['top' | 'bottom', 'left' | 'right']
  const end = (side: string): string => (side === 'top' || side === 'left' ? 'flex-start' : 'flex-end')
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<title></title><style>
html, body { height: 100%; margin: 0; background: transparent; overflow: hidden; }
body { box-sizing: border-box; padding: 20px; display: flex; align-items: ${end(vertical)}; justify-content: ${end(horizontal)};
  font: 400 12px/16px system-ui, sans-serif; color: #b0b0b8; -webkit-font-smoothing: antialiased; user-select: none; }
.card { box-sizing: border-box; max-width: 100%; display: flex; gap: 10px; padding: 11px 18px 11px 12px; border-radius: 20px;
  background: rgb(26 26 28 / 0.95); box-shadow: 0 0 0 1px rgb(255 255 255 / 0.12), 0 6px 18px rgb(0 0 0 / 0.36);
  animation: in 160ms cubic-bezier(0.2, 0, 0, 1) both, out 200ms ease-in ${forMs - 200}ms forwards; }
svg { flex: none; width: 18px; height: 18px; }
.text { min-width: 0; }
b { display: block; font: 600 13px/18px system-ui, sans-serif; color: #ececef; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.detail { margin-top: 1px; display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 3; overflow: hidden; overflow-wrap: anywhere; }
@keyframes in { from { opacity: 0; transform: translateY(${vertical === 'top' ? -6 : 6}px); } }
@keyframes out { to { opacity: 0; } }
@media (prefers-reduced-motion: reduce) { .card { animation: out 1ms ${forMs}ms forwards; } }
</style></head><body><div class="card">
<svg viewBox="0 0 18 18" fill="none" stroke="#1a1a1c" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="9" cy="9" r="9" fill="${colour}" stroke="none"/>${sign}</svg>
<div class="text"><b dir="auto">${safe(title)}</b>${detail ? `<div class="detail" dir="auto">${safe(detail)}</div>` : ''}</div>
</div></body></html>`
}
