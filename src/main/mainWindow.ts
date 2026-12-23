// The app's window can be closed while clipping goes on. After a while it is let go altogether, because even out of sight
// a page and its pictures take over a hundred megabytes, some of them on the graphics card. Opening it again makes a new one.
import type { BrowserWindow } from 'electron'
import type { EventChannel, EventMap } from '@shared/ipc'

/** Not at once, so that a second look is instant */
const LET_GO_MS = 60_000

type Place = EventMap['navigate']

export interface MainWindow {
  /** Null while there is none */
  current(): BrowserWindow | null
  /** Brings it in front of the person, at this place if one is given */
  open(place?: Place): void
  /** Makes sure that there is one, out of sight if need be */
  prepare(): void
  /** Neither closed nor in the taskbar */
  isVisible(): boolean
  /** News for the page. Without one nobody misses anything: a new page asks for everything itself */
  send<C extends EventChannel>(channel: C, payload: EventMap[C]): void
  /** For a new page that is ready to listen: where it should begin, if not at the start */
  takePlace(): Place | null
}

export function createMainWindow({ make, inUse }: {
  /** Makes the window and connects it to the rest of the app */
  make: (show: boolean) => BrowserWindow
  /** Whether a closed window still holds something that would be lost */
  inUse: (window: BrowserWindow) => boolean | Promise<boolean>
}): MainWindow {
  let window: BrowserWindow | null = null
  let listening = false
  let place: Place | null = null
  let timer: NodeJS.Timeout | undefined

  const letGoLater = (): void => {
    clearTimeout(timer)
    timer = setTimeout(() => void letGo(), LET_GO_MS)
  }
  const letGo = async (): Promise<void> => {
    const closed = window
    if (!closed || closed.isVisible()) return
    const busy = await Promise.resolve(closed).then(inUse).catch(() => false)
    if (closed !== window || closed.isVisible()) return
    if (busy) letGoLater()
    else closed.destroy()
  }

  const ensure = (show: boolean): BrowserWindow => {
    if (window) return window
    const made = make(show)
    window = made
    listening = false
    made.on('hide', letGoLater)
    made.on('show', () => clearTimeout(timer))
    made.on('closed', () => {
      if (window !== made) return
      clearTimeout(timer)
      window = null
    })
    if (!show) letGoLater()
    return made
  }

  const send: MainWindow['send'] = (channel, payload) => window?.webContents.send(channel, payload)
  return {
    current: () => window,
    prepare: () => void ensure(false),
    isVisible: () => !!window?.isVisible() && !window.isMinimized(),
    send,
    open(wanted) {
      const isNew = !window
      const opened = ensure(true)
      if (wanted && listening) send('navigate', wanted)
      else if (wanted) place = wanted
      // A new one shows itself as soon as there is something to see.
      if (isNew) return
      if (opened.isMinimized()) opened.restore()
      opened.show()
      opened.focus()
    },
    takePlace() {
      listening = true
      const wanted = place
      place = null
      return wanted
    },
  }
}
