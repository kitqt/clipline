// What the system lets the app see and hear, and how to ask for it.
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import type { PermissionKind, PermissionState, Platform } from '@shared/types'
import type { Log, PermissionService } from '../contracts'

const SETTINGS_PAGES: Record<Platform, Partial<Record<PermissionKind, string>>> = {
  darwin: {
    screen: 'x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture',
    microphone: 'x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone',
    camera: 'x-apple.systempreferences:com.apple.preference.security?Privacy_Camera',
  },
  win32: { microphone: 'ms-settings:privacy-microphone', camera: 'ms-settings:privacy-webcam' },
  linux: {},
}

/**
 * macOS only says whether screen access is on (CGPreflightScreenCaptureAccess): "never asked" and "refused"
 * look the same. So the app remembers, in its own macOS preferences, that it has asked once.
 */
const ASKED_FOR_SCREEN = 'askedForScreenAccess'

/**
 * On macOS, screen access given while the app is open is often reported only after the app restarts
 * (macOS itself offers "Quit & Reopen"). Until then `screen` stays 'denied', so the interface should say so.
 */
export function createPermissionService(options: {
  platform: Platform
  systemPreferences: Pick<Electron.SystemPreferences, 'getMediaAccessStatus' | 'askForMediaAccess' | 'getUserDefault' | 'setUserDefault'>
  desktopCapturer: Pick<Electron.DesktopCapturer, 'getSources'>
  shell: Pick<Electron.Shell, 'openExternal'>
  /** Removes this app's own entry from the macOS screen recording list. Null where the app has no entry of its own. */
  forgetScreenAccess: (() => Promise<unknown>) | null
  log: Log
}): PermissionService {
  const { platform, systemPreferences, desktopCapturer, shell, forgetScreenAccess, log } = options

  const read = (kind: PermissionKind): PermissionState => {
    if (platform === 'linux' || (platform === 'win32' && kind === 'screen')) return 'not_needed'
    const status = systemPreferences.getMediaAccessStatus(kind)
    if (status === 'granted') return 'granted'
    if (platform === 'win32') {
      // Windows never asks on behalf of desktop apps: unless access is switched off, it works.
      return status === 'denied' || status === 'restricted' ? 'denied' : 'granted'
    }
    if (kind === 'screen') return systemPreferences.getUserDefault(ASKED_FOR_SCREEN, 'boolean') ? 'denied' : 'not_asked'
    return status === 'denied' || status === 'restricted' ? 'denied' : 'not_asked'
  }
  const get: PermissionService['get'] = () => ({ screen: read('screen'), microphone: read('microphone'), camera: read('camera') })

  /**
   * Without a developer certificate, macOS ties screen access to one exact build. After an update the switch in System
   * Settings still looks on but counts for nothing, and turning it off and on again does not help: only a new entry does.
   * So the first request in a run that began without access clears the old one. Later requests in the same run leave it
   * alone, because by then the person may have turned the switch on, which this run would not notice.
   */
  let mayBeOutdated = platform === 'darwin' && read('screen') !== 'granted'

  const openPage = (kind: PermissionKind): void => {
    const page = SETTINGS_PAGES[platform][kind]
    if (page) shell.openExternal(page).catch((error: unknown) => log('permissions', `could not open the ${kind} settings`, error))
  }
  /** There is no "ask" call for the screen. Requesting a list of screens makes macOS prompt and adds the app to its list. */
  const askForScreen = async (): Promise<void> => {
    systemPreferences.setUserDefault(ASKED_FOR_SCREEN, 'boolean', true)
    if (mayBeOutdated) {
      mayBeOutdated = false
      await forgetScreenAccess?.().catch((error: unknown) => log('permissions', 'could not clear the old screen access', error))
    }
    try {
      await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 0, height: 0 } })
    } catch {
      // Expected: Electron refuses until access is given.
    }
  }

  return {
    get,
    openSystemSettings(kind) {
      if (kind === 'screen' && mayBeOutdated) void askForScreen().then(() => openPage(kind))
      else openPage(kind)
    },
    async request(kind) {
      const before = read(kind)
      if (before === 'not_asked' && kind !== 'screen') await systemPreferences.askForMediaAccess(kind)
      if (platform === 'darwin' && kind === 'screen' && before !== 'granted') await askForScreen()
      // macOS asks only once. After a refusal, the switch in System Settings is the only way.
      if (before === 'denied' && read(kind) === 'denied') openPage(kind)
      return get()
    },
  }
}

/** Needs no password: every app's entry may be removed by the person it belongs to. The next request adds it again, switched off. */
export const clearScreenAccess = (bundleId: string): Promise<unknown> =>
  promisify(execFile)('/usr/bin/tccutil', ['reset', 'ScreenCapture', bundleId], { timeout: 5000 })
