// The icon in the menu bar (Mac) or notification area (Windows), and its menu.
import { join } from 'node:path'
import type { Platform } from '@shared/types'
import type { TrayActions, TrayService, TrayState } from '../contracts'

export function createTray(options: {
  Tray: typeof Electron.Tray
  Menu: Pick<typeof Electron.Menu, 'buildFromTemplate'>
  nativeImage: Pick<typeof Electron.nativeImage, 'createFromPath'>
  iconDir: string
  platform: Platform
  actions: TrayActions
  appName: string
}): TrayService {
  const { Tray, Menu, nativeImage, iconDir, platform, actions, appName } = options
  let state: TrayState = { clipping: false, recording: false, autoUpload: false, uploadsPaused: false, discordConnected: false }

  const image = (): Electron.NativeImage => nativeImage.createFromPath(join(iconDir, iconFile(state, platform)))
  const tray = new Tray(image())

  const render = (): void => {
    tray.setImage(image())
    tray.setToolTip(`${appName}: ${describe(state)}`)
    tray.setContextMenu(Menu.buildFromTemplate(menu()))
  }
  /** Windows and macOS flip a checkbox by themselves, even if the action then fails. Drawing again shows the truth. */
  const then = (action: () => void) => (): void => {
    action()
    render()
  }
  const menu = (): Electron.MenuItemConstructorOptions[] => {
    const { clipping, recording, autoUpload, uploadsPaused, discordConnected } = state
    return [
      { label: clipping ? 'Save clip' : 'Save clip (turn on clipping first)', enabled: clipping, click: () => actions.saveClip() },
      { label: 'Take screenshot', click: () => actions.screenshot() },
      { label: recording ? 'Stop recording' : 'Start recording', click: () => actions.setRecording(!state.recording) },
      { type: 'separator' },
      { label: 'Clipping', type: 'checkbox', checked: clipping, click: then(() => actions.setClipping(!state.clipping)) },
      { type: 'separator' },
      {
        label: discordConnected ? 'Auto-upload to Discord' : 'Auto-upload to Discord (set up Discord first)',
        type: 'checkbox',
        checked: autoUpload && discordConnected,
        enabled: discordConnected,
        click: then(() => actions.setAutoUpload(!state.autoUpload)),
      },
      {
        label: 'Pause uploads this session',
        type: 'checkbox',
        checked: uploadsPaused,
        enabled: uploadsPaused || (autoUpload && discordConnected),
        click: then(() => actions.pauseUploads(!state.uploadsPaused)),
      },
      { type: 'separator' },
      { label: `Open ${appName}`, click: () => actions.open() },
      { label: 'Open clips folder', click: () => actions.openFolder() },
      { label: `Quit ${appName}`, click: () => actions.quit() },
    ]
  }

  // On a Mac a click opens the menu. On Windows the menu is on the right button and a click opens the app.
  if (platform !== 'darwin') tray.on('click', () => actions.open())
  render()

  return {
    update(next) {
      if (JSON.stringify(next) === JSON.stringify(state)) return
      state = { ...next }
      render()
    },
    dispose: () => tray.destroy(),
  }
}

const uploading = (state: TrayState): boolean => state.autoUpload && state.discordConnected && !state.uploadsPaused

/** File names come from scripts/make-tray-icons.mjs. macOS recolours any image whose name ends in "Template". */
function iconFile(state: TrayState, platform: Platform): string {
  const name = `${state.recording ? 'recording' : state.clipping ? 'clipping' : 'idle'}${uploading(state) ? '-upload' : ''}`
  return platform === 'darwin' ? `${name}Template.png` : `${name}.ico`
}

function describe(state: TrayState): string {
  const parts = [
    state.recording ? 'recording' : null,
    state.clipping ? 'clipping is on' : 'clipping is off',
    uploading(state) ? 'auto-upload is on' : state.uploadsPaused ? 'uploads are paused' : 'auto-upload is off',
  ]
  return parts.filter(Boolean).join(', ')
}
