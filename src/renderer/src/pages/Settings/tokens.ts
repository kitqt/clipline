// Examples of the names and messages made from a pattern. The files themselves are named by src/main/library/names.ts and the
// posts are written by src/main/discord/uploadQueue.ts; tests/unit/ui-settings.test.ts holds the file names against the real ones.
import type { Clip, Organise } from '@shared/types'
import { formatDuration } from '@/lib/format'

export interface Token {
  token: string
  label: string
}
export const FILE_TOKENS: Token[] = [
  { token: '{type}', label: 'Kind' }, { token: '{app}', label: 'Game or app' }, { token: '{date}', label: 'Date' }, { token: '{time}', label: 'Time' },
]
export const MESSAGE_TOKENS: Token[] = [
  { token: '{title}', label: 'Title' }, { token: '{app}', label: 'Game or app' }, { token: '{length}', label: 'Length' }, { token: '{date}', label: 'Date' },
]

const MAX_NAME = 100
const MAX_NAME_BYTES = 180
const MAX_APP = 60
const two = (value: number): string => String(value).padStart(2, '0')
const monthOf = (when: Date): string => `${when.getFullYear()}-${two(when.getMonth() + 1)}`

/** A clip's file name without its ending. An unknown app disappears together with what parts it from its neighbour. */
export function fileNameExample(pattern: string, when: number, app: string | null): string {
  const date = new Date(when)
  const values: Record<string, string> = {
    type: 'Clip', app: app?.slice(0, MAX_APP) ?? '',
    date: `${monthOf(date)}-${two(date.getDate())}`,
    time: [date.getHours(), date.getMinutes(), date.getSeconds()].map(two).join('-'),
  }
  const wanted = app ? pattern : pattern.replace(/([\s\-_,.]*)[([]*\{app\}[)\]]*([\s\-_,.]*)/g, (all, before: string, after: string, at: number) =>
    at === 0 || at + all.length === pattern.length ? '' : before || after)
  const fill = (text: string): string => safeName(text.replace(/\{(type|date|time|app)\}/g, (_, token: string) => values[token]!))
  return fill(wanted) || fill('{type} {date} {time}')
}

function safeName(text: string): string {
  const clean = text.normalize('NFC').replace(/[<>:"/\\|?*\p{Cc}\p{Cs}]/gu, ' ').replace(/\s+/g, ' ')
  const bytes = new TextEncoder()
  let name = ''
  for (const character of clean) {
    if (name.length + character.length > MAX_NAME || bytes.encode(name + character).length > MAX_NAME_BYTES) break
    name += character
  }
  name = name.replace(/^[\s.]+|[\s.]+$/g, '')
  return /^(con|prn|aux|nul|conin\$|conout\$|com[0-9¹²³]|lpt[0-9¹²³]) *(\.|$)/i.test(name) ? `_${name}` : name
}

/** The folder inside the clips folder that a new clip goes to; empty = none */
export const subfolderExample = (organise: Organise, when: number, app: string | null): string =>
  organise === 'month' ? monthOf(new Date(when)) : organise === 'app' ? safeName(app ?? '') : ''

/** Why this pattern cannot be used, or null. The same rules as in src/main/system/settings.ts */
export function patternProblem(pattern: string): string | null {
  const sign = /[\\/:*?"<>|]/.exec(pattern)?.[0]
  if (sign) return `A file name cannot have ${sign} in it.`
  if (!pattern.includes('{time}')) return 'Keep the time in the name, so that no two clips are called the same.'
  return pattern.length > 120 ? 'That is too long. Keep it under 120 characters.' : null
}

/** What is posted with this clip. It has to have an app: what happens without one is left to the real thing. */
export function messageExample(pattern: string, { title, app, createdAt, durationMs }: Pick<Clip, 'title' | 'app' | 'createdAt' | 'durationMs'>): string {
  const values: Record<string, string> = {
    title, app: app ?? '', length: formatDuration(durationMs),
    date: new Date(createdAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }),
  }
  return pattern.trim().replace(/\{(title|app|date|length)\}/g, (_, token: string) => values[token]!)
}

/** Puts a token where the caret is, with a space on each side that has none. */
export function insertToken(text: string, token: string, start: number, end: number): { text: string; caret: number } {
  const before = text.slice(0, start)
  const after = text.slice(end)
  const added = `${before && !/[\s([]$/.test(before) ? ' ' : ''}${token}${after && !/^[\s)\],.]/.test(after) ? ' ' : ''}`
  return { text: before + added + after, caret: before.length + added.length }
}
