/** The product name lives here only. Rename the app by changing this and package.json/electron-builder. */
export const APP_NAME = 'Clipline'
export const APP_ID = 'app.clipline.desktop'

export const MIB = 1024 * 1024

/**
 * Discord upload limits per file. The default (20 MiB) is from Discord's API reference.
 * The boosted values are only reported by third parties, so Discord's own answer (HTTP 413)
 * always wins: a rejected upload marks the clip as too big whatever this table says.
 */
export const DISCORD_LIMIT_BYTES = {
  standard: 20 * MIB,
  level2: 50 * MIB,
  /** Discord may allow 100 MiB there, but the bot's host accepts at most 100 MB (100,000,000 bytes) */
  level3: 95 * MIB,
} as const

export const CLIP_LENGTHS_SEC = [15, 30, 60, 120] as const
export const MIN_CLIP_SEC = 5
export const MAX_CLIP_SEC = 600

/** How long a deleted clip can be brought back inside the app. */
export const UNDO_MS = 10_000
export const DAY_MS = 24 * 60 * 60 * 1000

/** Free space where clips are saved */
export const DISK_LOW_BYTES = 5 * 1024 * MIB
export const DISK_STOP_BYTES = 1024 * MIB

export const VIDEO_WIDTH = { 720: 1280, 1080: 1920, 1440: 2560, 2160: 3840 } as const
export const VIDEO_KBPS = { min: 1_000, max: 150_000 } as const

/** What can be added to the library from elsewhere */
export const VIDEO_EXTENSIONS = ['mp4', 'mkv', 'mov', 'm4v', 'webm'] as const

/** Loopback ports for the Discord sign-in redirect. Each must be registered in the Discord app. */
export const OAUTH_PORTS = [53682, 53683, 53684] as const
export const OAUTH_PATH = '/discord/callback'

/** Public identifier of the Discord app (not a secret). Left empty, the Connect button says Discord is not set up. */
export const DISCORD_CLIENT_ID: string = '1584981018828480645'

/** Where Clipline's bot runs: see bot/README.md. Its address is public, its token is not and never belongs in here. */
export const BOT_SERVICE = 'https://clipline-bot.clipline-app.workers.dev'
/** Discord's page for adding the bot to a server. Only for people who manage that server. */
export const ADD_BOT_URL = `https://discord.com/oauth2/authorize?client_id=${DISCORD_CLIENT_ID}`

/** Scene coordinates are always expressed on this canvas, whatever the output size is. */
export const CANVAS = { width: 1920, height: 1080 } as const

export const MEDIA_SCHEME = 'clip'

/** A display layer with this displayId follows whichever display is the main one. */
export const PRIMARY_DISPLAY = 'primary'
