// The app's sounds, for when it has no window that could play them.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { EventMap } from '@shared/ipc'
import type { Log, SettingsStore } from '../contracts'

type Sound = EventMap['sound:play']

/** The sounds are under half a second. The rest leaves a busy computer time to begin. */
const CLOSE_MS = 5_000

export function createSoundPlayer({ BrowserWindow, settings, dir, log }: {
  BrowserWindow: typeof Electron.BrowserWindow
  settings: Pick<SettingsStore, 'get'>
  /** Holds the .wav files */
  dir: string
  log: Log
}): { play(name: Sound): void; dispose(): void } {
  let window: Electron.BrowserWindow | null = null
  let timer: NodeJS.Timeout | undefined

  const dispose = (): void => {
    clearTimeout(timer)
    if (window && !window.isDestroyed()) window.destroy()
    window = null
  }
  return {
    play(name) {
      const failed = (error: unknown): void => log('sound', 'could not play a sound', error)
      try {
        const page = soundPage(readFileSync(join(dir, `${name}.wav`)), settings.get().soundVolume)
        clearTimeout(timer)
        timer = setTimeout(dispose, CLOSE_MS)
        if (!window || window.isDestroyed()) {
          window = new BrowserWindow({
            title: '', width: 100, height: 100, show: false, focusable: false, skipTaskbar: true,
            webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, devTools: false, autoplayPolicy: 'no-user-gesture-required' },
          })
        }
        window.loadURL(`data:text/html;base64,${Buffer.from(page).toString('base64')}`).catch(failed)
      } catch (error) {
        failed(error)
      }
    },
    dispose,
  }
}

const soundPage = (wav: Buffer, volume: number): string => `<!doctype html><meta charset="utf-8"><title></title>
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; media-src data:; script-src 'unsafe-inline'">
<script>const sound = new Audio('data:audio/wav;base64,${wav.toString('base64')}'); sound.volume = ${Number(volume)}; sound.play()</script>`
