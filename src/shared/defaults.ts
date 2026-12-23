// What a new installation starts with. Used by the app itself, by "reset" in Settings, and by the interface preview.
import type { AudioSettings, Hotkeys, Platform, Settings } from './types'

/**
 * Mac: function keys need Fn on most Macs, so letters. Control+Command is not used by macOS for C or R.
 * Windows: the keys NVIDIA users know (F9 record, F10 clip) with Ctrl instead of Alt, which none of
 * Game Bar, NVIDIA, AMD, Steam, Discord or Medal use by default.
 */
const NO_KEYS = { saveShortClip: null, addMarker: null, screenshot: null, toggleClipping: null, toggleMic: null, toggleAutoUpload: null }
const HOTKEYS: Record<'mac' | 'other', Hotkeys> = {
  mac: { ...NO_KEYS, saveClip: 'Control+Command+C', toggleRecording: 'Control+Command+R' },
  other: { ...NO_KEYS, saveClip: 'Control+F10', toggleRecording: 'Control+F9' },
}

export function defaultSettings(platform: Platform, saveFolder: string): Settings {
  return {
    setupComplete: false,
    advanced: false,

    clipLengthSec: 30,
    shortClipSec: 15,
    freshAfterClip: false,
    clippingOnLaunch: true,
    showCursor: true,
    sceneTransition: 'cut',

    qualityMode: 'fit',
    fps: 60,
    video: { height: 1080, codec: 'h264', rateControl: 'vbr', kbps: 20_000, quality: 70, encoder: 'auto', effort: 'balanced' },
    recordingQuality: 'high',
    recordingFormat: 'mp4',
    audioKbps: 160,
    separateTracks: false,

    saveFolder,
    organise: 'none',
    fileName: '{type} {date} {time}',
    storageLimitGb: null,
    deleteAfterDays: null,
    deleteForGood: false,
    confirmDelete: true,
    confirmDeleteAfter: null,

    // Posting someone's screen is always their own explicit choice, made in setup.
    autoUpload: false,
    discordLimit: 'standard',
    uploadMessage: '{title}',
    shrinkToFit: false,

    playSound: true,
    soundVolume: 0.8,
    showNotifications: true,
    // Windows holds notifications back while a game is in full screen, so there the message over the game is what people see.
    overlay: platform === 'win32',
    overlayCorner: 'top-right',

    hotkeys: { ...HOTKEYS[platform === 'darwin' ? 'mac' : 'other'] },
    theme: 'dark',
    accent: 'glacier',
    previewOnHover: true,
    pausePreview: true,
    launchAtLogin: false,
    closeToTray: true,
  }
}

export const defaultAudio = (): AudioSettings => ({
  system: { deviceId: null, volume: 1, muted: false, apps: null },
  mic: { deviceId: null, volume: 1, muted: false, noiseSuppression: true, leveling: true, gainDb: 0, gateDb: null, delayMs: 0 },
})
