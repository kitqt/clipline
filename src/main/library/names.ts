// What clips and their files are called.
import { extname } from 'node:path'
import type { ClipKind } from '@shared/types'

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const WORDS: Record<ClipKind, string> = { clip: 'Clip', recording: 'Recording', trim: 'Clip', import: 'Video', screenshot: 'Screenshot' }
const PLAIN_NAME = '{type} {date} {time}'

const MAX_APP = 60
/** Leaves room for " (trimmed) (2).mp4.part" within the 255 that both systems allow. */
export const MAX_NAME = 100
const MAX_NAME_BYTES = 180
/** Windows keeps these for devices, whatever follows the first dot. */
const RESERVED = /^(con|prn|aux|nul|conin\$|conout\$|com[0-9¹²³]|lpt[0-9¹²³]) *(\.|$)/i

interface Naming {
  kind: ClipKind
  when: number
  app: string | null
}

const two = (value: number): string => String(value).padStart(2, '0')

/** "Clip 21 Dec, 14:31", or "Hades, 21 Dec 14:31" when the program is known. In local time */
export function defaultTitle({ kind, when, app }: Naming): string {
  const date = new Date(when)
  const day = `${date.getDate()} ${MONTHS[date.getMonth()]}`
  const time = `${two(date.getHours())}:${two(date.getMinutes())}`
  return app ? `${app.slice(0, MAX_APP).trim()}, ${day} ${time}` : `${WORDS[kind]} ${day}, ${time}`
}

/** Fills in the tokens of the `fileName` setting. Without an app, its token goes together with the separator next to it. */
export function fileNameFor(template: string, { kind, when, app }: Naming, room = MAX_NAME): string {
  const date = new Date(when)
  const values: Record<string, string> = {
    type: WORDS[kind],
    date: `${monthOf(when)}-${two(date.getDate())}`,
    time: [date.getHours(), date.getMinutes(), date.getSeconds()].map(two).join('-'),
    app: app?.slice(0, MAX_APP) ?? '',
  }
  const wanted = app ? template : template.replace(/([\s\-_,.]*)[([]*\{app\}[)\]]*([\s\-_,.]*)/g, (all, before: string, after: string, at: number) =>
    at === 0 || at + all.length === template.length ? '' : before || after)
  const fill = (text: string): string => safeName(text.replace(/\{(type|date|time|app)\}/g, (_, token: string) => values[token]!), room)
  return fill(wanted) || fill(PLAIN_NAME)
}

/** "2026-12" */
export function monthOf(when: number): string {
  const date = new Date(when)
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}`
}
export const isMonth = (name: string): boolean => /^\d{4}-\d\d$/.test(name)

/** A name that both systems accept for a file or folder; empty when nothing usable is left. */
export function safeName(text: string, room = MAX_NAME): string {
  const clean = text.normalize('NFC').replace(/[<>:"/\\|?*\p{Cc}\p{Cs}]/gu, ' ').replace(/\s+/g, ' ')
  let name = ''
  for (const character of clean) {
    if (name.length + character.length > room || Buffer.byteLength(name + character) > MAX_NAME_BYTES) break
    name += character
  }
  // Windows drops dots and spaces at the end, and a dot at the start hides a file on a Mac.
  name = name.replace(/^[\s.]+|[\s.]+$/g, '')
  return RESERVED.test(name) ? `_${name}` : name
}

/** The moment in a name such as "Clip 2026-12-21 15-08-37.mp4", which is how the engine names what it writes. */
export function momentInName(name: string): number | null {
  const parts = /(\d{4})-(\d\d)-(\d\d) (\d\d)-(\d\d)-(\d\d)/.exec(name)?.slice(1).map(Number)
  if (!parts) return null
  const [year, month, ...rest] = parts as [number, number, number, number, number, number]
  return new Date(year, month - 1, ...rest).getTime()
}

/** Best guess for a file found in the clips folder. Recordings must not pass as clips, nor other people's videos as ours. */
export function kindFromName(name: string): ClipKind {
  const stem = name.slice(0, name.length - extname(name).length)
  const hasTime = /\b\d\d-\d\d-\d\d\b/.test(stem)
  const word = (/^(clip|recording|screenshot)\b/i.exec(stem) ?? (hasTime ? /\b(clip|recording|screenshot)\b/i.exec(stem) : null))?.[1]?.toLowerCase()
  if (word === 'screenshot') return word
  if (/ \(trim(med)?( \d+)?\)( \(\d+\))?$/i.test(stem)) return 'trim'
  if (!word) return 'import'
  // "(2)" only keeps names apart, but "(edited)" is something made from a clip.
  return / \((?!\d+\))[^()]+\)( \(\d+\))?$/.test(stem) ? 'trim' : (word as ClipKind)
}
