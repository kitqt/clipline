// Numbers and dates as people say them.
import type { Clip } from '@shared/types'
import { formatDuration, formatSize, formatWhen, lengthInWords } from './format'

export { lengthInWords, placeNames } from './format'

/** "0:12.4" */
export function timeWithTenths(ms: number): string {
  const tenths = Math.round(ms / 100)
  return `${formatDuration(Math.floor(tenths / 10) * 1000)}.${tenths % 10}`
}

/** formatWhen for the middle of a sentence: "today at 14:05", "9 min ago", "3 Dec at 18:22" */
export function whenInSentence(at: number, now: number): string {
  return formatWhen(at, now).replace(/^(Just|Today|Yesterday)/, (word) => word.toLowerCase())
}

/** Under a day heading the date is already known, so only the time is left to say. */
export function whenUnderDay(at: number, now: number): string {
  if (now - at < 3_600_000) return formatWhen(at, now)
  return new Date(at).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
}

/** "This clip is 41 MB. Discord's limit for your server is 20 MB." */
export function overLimitSentence(bytes: number, limitBytes: number): string {
  const size = formatSize(bytes)
  const limit = formatSize(limitBytes)
  return size === limit
    ? `This clip is just over ${limit}, which is Discord's limit for your server.`
    : `This clip is ${size}. Discord's limit for your server is ${limit}.`
}

export function factsSentence(clip: Clip, now: number): string {
  const verb = clip.kind === 'recording' ? 'Recorded' : 'Saved'
  // The length is 0 when the file could not be read.
  const length = clip.durationMs ? `${lengthInWords(clip.durationMs)}, ` : ''
  return `${verb} ${whenInSentence(clip.createdAt, now)}. ${length}${formatSize(clip.sizeBytes)}.`
}
