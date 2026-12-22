// Tells people what happened: a sound, a system notification, a short message over the game and one inside the app.
import { canEditPicture } from '@shared/clips'
import { APP_NAME, MIB } from '@shared/constants'
import type { EventMap } from '@shared/ipc'
import type { Clip, ClipUpload, Toast, UploadErrorCode } from '@shared/types'
import type { Log, Notifier, Overlay, SettingsStore } from '../contracts'
import { Emitter } from '../emitter'

/** "Clip saved" waits this long, so a "too big" that follows straight away replaces it. Too short to notice. */
const HOLD_MS = 250
/** Older notifications are let go, which also stops them reacting to clicks. */
const KEEP = 20

const FAILED_TITLE = 'Your clip was not posted to Discord'
/** `short` has to be read in passing, during a game. */
const whyFailed = (server: string): Record<UploadErrorCode, { body: string; short: string; fix: 'retry' | 'settings' | null }> => ({
  not_connected: { body: 'You are not signed in to Discord. Sign in in Settings, then upload the clip again.', short: 'Sign in with Discord in Settings', fix: 'settings' },
  revoked: { body: 'Your Discord sign-in no longer works. Sign in again in Settings.', short: 'Sign in with Discord again in Settings', fix: 'settings' },
  no_channel: {
    body: `${server} has no clips channel that works. Someone who manages it has to choose one.`, short: 'That server has no working clips channel', fix: 'settings',
  },
  not_allowed: {
    body: `${server} does not let you post clips right now. You may have left it, or its admins stopped you.`, short: 'That server does not let you post', fix: 'settings',
  },
  offline: { body: 'There is no internet connection. Upload the clip again when you are back online.', short: 'There is no internet connection', fix: 'retry' },
  rate_limited: { body: 'Discord is busy. Upload the clip again in a few minutes.', short: 'Discord is busy, try again later', fix: 'retry' },
  file_missing: { body: 'The file was moved or deleted.', short: 'The file was moved or deleted', fix: null },
  rejected: { body: 'Discord did not accept it. The clip is still in your library, so you can try again.', short: 'Discord did not accept it', fix: 'retry' },
})
const reasonFor = ({ error, server }: ClipUpload) => whyFailed(server?.name ?? 'That server')[error ?? 'rejected']
const ATTENTION = 'Something needs your attention'
const BLACK_FIX = 'Open Scenes to see what is being captured, and choose your screen or your game there.'

type Sound = EventMap['sound:play']
type Message = Parameters<Overlay['show']>[0]

interface Notice {
  /** A newer notice with the same key replaces the older one */
  key: string
  title: string
  body: string
  clipId: string | null
}

export function createNotifier(options: {
  settings: Pick<SettingsStore, 'get'>
  Notification: typeof Electron.Notification
  playSound: (name: Sound) => void
  overlay: Pick<Overlay, 'show'>
  log: Log
}): Notifier & {
  /** For Windows, where closing the window usually ends an app. Always shown, because it is shown only once. */
  stillRunning(): void
} {
  const { settings, Notification, playSound, overlay, log } = options
  const clicked = new Emitter<[string | null]>()
  const toasted = new Emitter<[Toast]>()
  /** Oldest first. Electron forgets a notification, and its click, once nothing refers to it. */
  const shown = new Map<string, Electron.Notification>()
  const held = new Map<string, NodeJS.Timeout>()
  const knownTooBig = new Set<string>()

  const show = ({ key, title, body, clipId }: Notice): void => {
    try {
      shown.get(key)?.close()
      shown.delete(key)
      if (!Notification.isSupported()) return
      // Silent because the app plays its own sound.
      const notification = new Notification({ title, body, silent: true })
      notification.on('click', () => clicked.emit(clipId))
      notification.on('failed', (_event, error) => log('notifier', 'the system did not show a notification', error))
      notification.show()
      shown.set(key, notification)
      if (shown.size > KEEP) shown.delete(shown.keys().next().value!)
    } catch (error) {
      log('notifier', 'could not show a notification', error)
    }
  }
  const sound = (name: Sound): void => {
    if (settings.get().playSound) playSound(name)
  }
  const overGame = (message: Message): void => {
    if (settings.get().overlay) overlay.show(message)
  }
  /** Answers to a shortcut: one message is enough, so a system notification only stands in when the one over the game is off. */
  const brief = (key: string, title: string, body = ''): void => {
    const { overlay: on, showNotifications } = settings.get()
    if (on) overlay.show({ title, detail: body || undefined, tone: 'info' })
    else if (showNotifications) show({ key, title, body, clipId: null })
  }
  const switched = (key: string, on: boolean, title: string): void => {
    sound(on ? 'start' : 'stop')
    brief(key, title)
    toasted.emit({ tone: 'info', message: `${title}.` })
  }
  /** Worse news takes the place of a "clip saved" that is still waiting. */
  const replaceHeld = (clipId: string): boolean => {
    clearTimeout(held.get(clipId))
    return held.delete(clipId)
  }
  const saved = (clip: Clip, what: 'Clip' | 'Screenshot', willUpload: boolean): void => {
    const title = clip.black ? `${what} saved, but it is completely black` : `${what} saved`
    const body = clip.black ? BLACK_FIX : willUpload ? 'Uploading to Discord.' : 'Saved to your library.'
    sound(clip.black ? 'problem' : 'saved')
    if (settings.get().showNotifications) show({ key: clip.id, title, body, clipId: clip.id })
    if (clip.black) overGame({ title: `${what} is completely black`, detail: 'Open Scenes and check what is captured', tone: 'bad' })
    else overGame({ title, detail: willUpload ? 'Uploading to Discord' : undefined, tone: 'good' })
    const message = clip.black || willUpload ? `${title}. ${body}` : `${title} to your library.`
    toasted.emit({ tone: clip.black ? 'warning' : 'success', message, clipId: clip.id })
  }

  return {
    clipSaved(clip, willUpload) {
      // The upload queue may have found it too big before this call; that notice already says it was saved.
      if (knownTooBig.delete(clip.id)) return
      const announce = (): void => {
        held.delete(clip.id)
        saved(clip, 'Clip', willUpload)
      }
      held.set(clip.id, setTimeout(announce, HOLD_MS))
    },
    screenshotSaved: (clip) => saved(clip, 'Screenshot', false),
    clipping: (on) => switched('clipping', on, on ? 'Clipping is on' : 'Clipping is off'),
    recording: (on) => switched('recording', on, on ? 'Recording started' : 'Recording stopped'),
    marked: (count) => brief('marked', 'Moment marked', `${count} in this recording`),
    micMuted: (muted) => brief('mic', muted ? 'Microphone muted' : 'Microphone on'),
    uploading: (on) => brief('uploading', on ? 'Uploads on' : 'Uploads off', on ? 'New clips go to Discord' : 'New clips stay on this computer'),
    tooBig(clip, limitBytes, shrinking) {
      if (!replaceHeld(clip.id)) knownTooBig.add(clip.id)
      const canShrink = canEditPicture(clip) && !clip.black
      const title = "Clip saved, but it's too big for Discord"
      const next = shrinking ? 'A smaller copy is being made and will be posted instead.' : clip.kind === 'screenshot' ? '' : 'Click to trim it.'
      const body = [whyTooBig(clip.sizeBytes, limitBytes), clip.black ? `It is also completely black. ${BLACK_FIX}` : next].filter(Boolean).join(' ')
      sound(shrinking ? 'saved' : 'problem')
      show({ key: clip.id, title, body, clipId: clip.id })
      overGame({
        title: 'Too big for Discord',
        detail: shrinking ? 'Clip saved, a smaller copy will be posted' : 'The clip is saved in your library',
        tone: shrinking ? 'info' : 'bad',
      })
      toasted.emit({
        tone: shrinking ? 'info' : 'warning', message: `${title}. ${body}`, clipId: clip.id,
        ...(canShrink && !shrinking && { action: { label: 'Upload smaller copy', do: { shrinkUpload: clip.id } } }),
      })
    },
    // Only inside the app: "Uploading to Discord" was already announced, and failures always are.
    uploaded(clip) {
      toasted.emit({ tone: 'success', message: `Uploaded to ${clip.upload.server?.name ?? 'Discord'}.`, clipId: clip.id })
    },
    uploadFailed(clip) {
      const { body, short, fix } = reasonFor(clip.upload)
      replaceHeld(clip.id)
      sound('problem')
      show({ key: clip.id, title: FAILED_TITLE, body, clipId: clip.id })
      overGame({ title: 'Not posted to Discord', detail: short, tone: 'bad' })
      toasted.emit({
        tone: 'error', message: `${FAILED_TITLE}. ${body}`, clipId: clip.id,
        ...(fix === 'retry' && { action: { label: 'Try again', do: { upload: clip.id } } }),
        ...(fix === 'settings' && { action: { label: 'Open settings', do: { openSettings: 'discord' } } }),
      })
    },
    problem(message) {
      sound('problem')
      if (settings.get().showNotifications) show({ key: message, title: ATTENTION, body: message, clipId: null })
      overGame({ title: ATTENTION, detail: message, tone: 'bad' })
      toasted.emit({ tone: 'error', message })
    },
    stillRunning() {
      const body = 'Your shortcuts keep working. To quit, right-click its icon near the clock, or under the small arrow there.'
      show({ key: 'still-running', title: `${APP_NAME} is still running`, body, clipId: null })
    },
    onClick: clicked.on,
    onToast: toasted.on,
  }
}

function whyTooBig(sizeBytes: number, limitBytes: number): string {
  const size = sizeBytes / MIB
  const limit = Math.round(limitBytes / MIB)
  // Discord itself has the last word and can refuse a clip that is under the usual limit.
  if (sizeBytes <= limitBytes) return `It's ${Math.round(size)} MB and Discord did not accept it.`
  // Never "It's 20 MB and the limit is 20 MB".
  const shownSize = Math.round(size) > limit ? Math.round(size) : Math.ceil(size * 10) / 10
  return `It's ${shownSize} MB and the limit is ${limit} MB.`
}
