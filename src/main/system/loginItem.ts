// Opening the app when the person signs in to the computer.
import type { Platform } from '@shared/types'

/** macOS says that it opened the app at sign-in. Windows does not, so there the sign-in entry starts the app with this word. */
const AT_LOGIN = '--at-login'

export interface LoginItem {
  /** Did signing in open the app, rather than the person? */
  openedByIt(): boolean
  set(on: boolean): void
  /** Windows only: puts the entry back if it is gone, as after removing and reinstalling the app. */
  repair(wanted: boolean): void
}

export function createLoginItem(options: {
  app: Pick<Electron.App, 'isPackaged' | 'getLoginItemSettings' | 'setLoginItemSettings'>
  platform: Platform
  argv?: readonly string[]
}): LoginItem {
  const { app, platform, argv = process.argv } = options
  const windows = platform === 'win32'
  const entry = windows ? { args: [AT_LOGIN] } : {}
  const set = (on: boolean): void => {
    if (app.isPackaged) app.setLoginItemSettings({ openAtLogin: on, ...entry })
  }
  return {
    openedByIt: () => (windows ? argv.includes(AT_LOGIN) : app.getLoginItemSettings().wasOpenedAtLogin),
    set,
    repair(wanted) {
      // An entry switched off in Task Manager still exists. Writing it again would switch it back on.
      if (windows && wanted && !app.getLoginItemSettings(entry).openAtLogin) set(true)
    },
  }
}
