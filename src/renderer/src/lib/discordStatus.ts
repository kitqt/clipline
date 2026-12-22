// Where a clip stands with Discord, as a sentence and the things you can do about it.
import { mainServer, openServers } from '@shared/discord'
import type { Clip, DiscordConnection } from '@shared/types'
import { formatSize } from './format'
import { problemWords } from './servers'
import { overLimitSentence, whenInSentence } from './words'

export type StatusAction =
  | 'upload' | 'uploadNow' | 'again' | 'retry' | 'elsewhere' | 'cancel' | 'open' | 'connect' | 'reconnect' | 'check' | 'setUp' | 'shrink' | 'trimToFit' | 'changeLimit'

export const ACTION_LABELS: Record<StatusAction, string> = {
  upload: 'Upload to Discord',
  uploadNow: 'Upload now',
  again: 'Upload again',
  retry: 'Try again',
  elsewhere: 'Upload to another server',
  cancel: 'Cancel upload',
  open: 'Open in Discord',
  connect: 'Sign in with Discord',
  reconnect: 'Sign in again',
  check: 'Check again',
  setUp: 'Open Discord settings',
  shrink: 'Upload smaller copy',
  trimToFit: 'Trim to fit',
  changeLimit: 'Change limit',
}

export interface DiscordStatus {
  tone: 'plain' | 'good' | 'info' | 'warn' | 'bad'
  text: string
  /** The first one is the main one */
  actions: StatusAction[]
}

export interface DiscordContext {
  discord: DiscordConnection | null
  limitBytes: number
  /** The auto-upload switch. While it is off, only clips uploaded by hand leave the queue */
  autoUpload: boolean
  now: number
}

/** Discord said no, or the file is over the limit and has not been tried yet. */
export function isTooBig(clip: Clip, limitBytes: number): boolean {
  const { state } = clip.upload
  return state === 'too_big' || (state !== 'uploaded' && clip.sizeBytes > limitBytes)
}

/** Can go out now, without making a smaller copy first */
export const canUpload = (clip: Clip, limitBytes: number): boolean =>
  !clip.fileMissing && ['none', 'failed'].includes(clip.upload.state) && !isTooBig(clip, limitBytes)

export function discordStatus(clip: Clip, context: DiscordContext): DiscordStatus {
  const { discord, limitBytes, autoUpload, now } = context
  const { state, error, messageUrl, uploadedAt, server } = clip.upload
  const open = openServers(discord)

  if (state === 'uploaded') {
    const text = `Uploaded to ${server?.name ?? 'Discord'}${uploadedAt ? ` ${whenInSentence(uploadedAt, now)}` : ''}.`
    return { tone: 'good', text, actions: [...(messageUrl ? ['open' as const] : []), ...(open.length && !clip.fileMissing ? ['again' as const] : [])] }
  }
  if (clip.fileMissing) return { tone: 'plain', text: '', actions: [] }
  if (state === 'uploading') {
    return { tone: 'info', text: `Uploading${server ? ` to ${server.name}` : ''}, ${Math.round(clip.upload.progress * 100)}% done.`, actions: ['cancel'] }
  }
  if (state === 'queued' && !error && !autoUpload) {
    return { tone: 'info', text: 'Waiting to upload. Uploads are off, so it stays here until you upload it yourself.', actions: ['uploadNow', 'cancel'] }
  }
  if (state === 'queued') {
    const text =
      error === 'offline' ? 'Waiting for the internet. It uploads as soon as you’re back online.'
      : error === 'rate_limited' ? 'Discord asked us to slow down. It uploads in a moment.'
      : 'Waiting for its turn to upload.'
    return { tone: 'info', text, actions: ['cancel'] }
  }
  if (state === 'too_big' && clip.sizeBytes <= limitBytes) {
    // Either Discord's real limit is lower than the setting, or the setting was raised afterwards.
    return {
      tone: 'warn',
      text: `This clip (${formatSize(clip.sizeBytes)}) was too big for Discord last time. Your limit is set to ${formatSize(limitBytes)}, so you can trim it or try again.`,
      actions: ['shrink', 'trimToFit', 'retry'],
    }
  }
  if (state === 'too_big') return { tone: 'warn', text: overLimitSentence(clip.sizeBytes, limitBytes), actions: ['shrink', 'trimToFit', 'changeLimit'] }
  if (!discord) return { tone: 'plain', text: 'Sign in with Discord to upload clips to your servers.', actions: ['connect'] }
  if (discord.status === 'moved') return { tone: 'plain', text: 'Sign in with Discord once more to go on uploading clips.', actions: ['connect'] }
  if (discord.status === 'revoked') return { tone: 'bad', text: 'Your Discord sign-in has run out. Sign in again to upload clips.', actions: ['reconnect'] }

  const closed = state === 'failed' && server && !open.some(({ id }) => id === server.id)
  if (closed) {
    // A server that is gone from the list has lost the bot, or the person has left it.
    const problem = discord.servers.find(({ id }) => id === server.id)?.problem ?? (error === 'not_allowed' ? error : 'no_channel')
    return { tone: 'bad', text: problemWords(problem, server.name), actions: [problem === 'no_channel' ? 'check' : 'retry', ...(open.length ? ['elsewhere' as const] : [])] }
  }
  if (!open.length) {
    const blocked = mainServer(discord) ?? discord.servers[0]
    return blocked?.problem
      ? { tone: 'warn', text: problemWords(blocked.problem, blocked.name), actions: ['check'] }
      : { tone: 'plain', text: 'To upload clips, one of your servers needs the Clipline bot.', actions: ['setUp'] }
  }
  if (isTooBig(clip, limitBytes)) return { tone: 'warn', text: overLimitSentence(clip.sizeBytes, limitBytes), actions: ['shrink', 'trimToFit', 'changeLimit'] }
  if (state === 'failed') return { tone: 'bad', text: failure(error), actions: ['retry'] }
  // With only one of several servers working, nobody is asked which one, so it is said.
  const only = discord.servers.length > 1 && open.length === 1 ? ` It would go to ${open[0]!.name}.` : ''
  return { tone: 'plain', text: `Not on Discord yet.${only}`, actions: ['upload'] }
}

function failure(error: Clip['upload']['error']): string {
  switch (error) {
    case 'revoked':
    case 'not_connected':
      return 'This did not upload because you were not signed in to Discord. You are signed in now.'
    case 'no_channel':
      return 'This did not upload because the server had no clips channel. It has one now.'
    case 'not_allowed':
      return 'This did not upload because the server did not let you post. It may work now.'
    case 'offline':
      return 'This did not upload because there was no internet.'
    case 'file_missing':
      return 'This did not upload because its file could not be found at the time.'
    default:
      return 'Discord did not accept this clip.'
  }
}
