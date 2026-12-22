// What the library shows: which place, which filters, in what order and under which day. No React in here.
import { DAY_MS, MIB } from '@shared/constants'
import type { Clip, ClipKind, Collection } from '@shared/types'
import { isTooBig } from '@/lib/discordStatus'

/** One entry of the list at the left */
export type Place = 'all' | 'favourites' | 'recordings' | 'screenshots' | 'not_uploaded' | 'missing' | `collection:${string}` | `app:${string}`
export type Sort = 'newest' | 'oldest' | 'largest' | 'longest' | 'name'
export type DateFilter = 'today' | 'week' | 'month' | { from: string; to: string }
export type LengthFilter = 'short' | 'medium' | 'long' | 'very_long'
export type SizeFilter = 'fits' | 'too_big' | 'large' | 'huge'

export interface Filters {
  /** Empty = every kind */
  kinds: ClipKind[]
  date: DateFilter | null
  length: LengthFilter | null
  size: SizeFilter | null
}
export const NO_FILTERS: Filters = { kinds: [], date: null, length: null, size: null }
export const isFiltered = ({ kinds, date, length, size }: Filters): boolean => kinds.length > 0 || !!(date || length || size)

/** What the answers depend on besides the clips */
export interface Context {
  limitBytes: number
  now: number
}

export const collectionOf = (place: Place): string | null => (place.startsWith('collection:') ? place.slice(11) : null)
export const appOf = (place: Place): string | null => (place.startsWith('app:') ? place.slice(4) : null)

function placeTest(place: Place): (clip: Clip) => boolean {
  const collection = collectionOf(place)
  const app = appOf(place)
  if (collection !== null) return (clip) => clip.collectionIds.includes(collection)
  if (app !== null) return (clip) => clip.app === app
  switch (place) {
    case 'favourites': return (clip) => clip.favourite
    case 'recordings': return (clip) => clip.kind === 'recording'
    case 'screenshots': return (clip) => clip.kind === 'screenshot'
    case 'not_uploaded': return (clip) => clip.upload.state !== 'uploaded' && !clip.fileMissing
    case 'missing': return (clip) => clip.fileMissing
    default: return () => true
  }
}

const startOfDay = (at: number, days = 0): number => {
  const date = new Date(at)
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + days).getTime()
}
/** "2026-12-21", as a date field has it, in local time */
const fromField = (text: string, days = 0): number => startOfDay(new Date(`${text}T00:00`).getTime(), days)

/** From the first moment up to, but not including, the second */
export function dateRange(date: DateFilter, now: number): [number, number] {
  if (date === 'today') return [startOfDay(now), Infinity]
  if (date === 'week') return [startOfDay(now, -6), Infinity]
  if (date === 'month') return [startOfDay(now, -29), Infinity]
  return [date.from ? fromField(date.from) : -Infinity, date.to ? fromField(date.to, 1) : Infinity]
}

/** In whole seconds, because a 30 second clip is never exactly that long. */
const LENGTHS: Record<LengthFilter, (seconds: number) => boolean> = {
  short: (seconds) => seconds <= 30,
  medium: (seconds) => seconds > 30 && seconds <= 120,
  long: (seconds) => seconds > 120 && seconds <= 600,
  very_long: (seconds) => seconds > 600,
}
const SIZES: Record<SizeFilter, (clip: Clip, limitBytes: number) => boolean> = {
  fits: (clip, limitBytes) => clip.sizeBytes <= limitBytes && clip.upload.state !== 'too_big',
  too_big: isTooBig,
  large: (clip) => clip.sizeBytes > 100 * MIB,
  huge: (clip) => clip.sizeBytes > 1024 * MIB,
}

const plain = (text: string): string => text.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase()
/** What a search looks at, kept for as long as the clip stays the same. */
const texts = new WeakMap<Clip, string>()
function textOf(clip: Clip): string {
  let text = texts.get(clip)
  if (text === undefined) texts.set(clip, (text = plain(`${clip.title} ${clip.app ?? ''}`)))
  return text
}

/** Every word must appear in the title or the app, in any order; capitals and accents do not matter. */
export function filterClips(clips: Clip[], { place, search, filters }: { place: Place; search: string; filters: Filters }, { limitBytes, now }: Context): Clip[] {
  const { kinds, date, length, size } = filters
  const words = plain(search).split(/\s+/).filter(Boolean)
  const isHere = placeTest(place)
  const [first, end] = date ? dateRange(date, now) : [-Infinity, Infinity]
  return clips.filter((clip) =>
    isHere(clip) &&
    (!kinds.length || kinds.includes(clip.kind)) &&
    clip.createdAt >= first && clip.createdAt < end &&
    // Pictures have no length, and neither have files that could not be read.
    (!length || (clip.durationMs > 0 && LENGTHS[length](Math.round(clip.durationMs / 1000)))) &&
    (!size || SIZES[size](clip, limitBytes)) &&
    words.every((word) => textOf(clip).includes(word)))
}

const names = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })
const ORDERS: Record<Sort, (a: Clip, b: Clip) => number> = {
  newest: (a, b) => b.createdAt - a.createdAt,
  oldest: (a, b) => a.createdAt - b.createdAt,
  largest: (a, b) => b.sizeBytes - a.sizeBytes,
  longest: (a, b) => b.durationMs - a.durationMs,
  name: (a, b) => names.compare(a.title, b.title),
}
export const isByDate = (sort: Sort): boolean => sort === 'newest' || sort === 'oldest'

/** Equal ones stay as they come, which is newest first. */
export const sortClips = (clips: Clip[], sort: Sort): Clip[] => [...clips].sort(ORDERS[sort])

export interface Day {
  key: string
  label: string
  count: number
}

const thisYear = new Intl.DateTimeFormat(undefined, { weekday: 'long', day: 'numeric', month: 'long' })
const otherYear = new Intl.DateTimeFormat(undefined, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })

/** Splits clips that are in order of time into days, without looking a day up again for every clip. */
export function groupByDay(clips: Clip[], now: number): Day[] {
  const today = startOfDay(now)
  const yesterday = startOfDay(now, -1)
  const year = new Date(now).getFullYear()
  const days: Day[] = []
  let start = NaN
  let end = NaN
  for (const { createdAt } of clips) {
    if (createdAt >= start && createdAt < end) {
      days.at(-1)!.count++
      continue
    }
    start = startOfDay(createdAt)
    end = startOfDay(createdAt, 1)
    const label = start === today ? 'Today' : start === yesterday ? 'Yesterday' : (new Date(start).getFullYear() === year ? thisYear : otherYear).format(start)
    days.push({ key: String(start), label, count: 1 })
  }
  return days
}

export interface Counts {
  places: Map<Place, number>
  /** Most used first */
  apps: { name: string; count: number }[]
}

/** How many clips each entry of the list at the left holds, in one go. */
export function countPlaces(clips: Clip[]): Counts {
  const places = new Map<Place, number>([['all', clips.length]])
  const apps = new Map<string, number>()
  const add = (place: Place): unknown => places.set(place, (places.get(place) ?? 0) + 1)
  for (const clip of clips) {
    if (clip.favourite) add('favourites')
    if (clip.kind === 'recording') add('recordings')
    if (clip.kind === 'screenshot') add('screenshots')
    if (clip.fileMissing) add('missing')
    else if (clip.upload.state !== 'uploaded') add('not_uploaded')
    for (const id of clip.collectionIds) add(`collection:${id}`)
    if (clip.app) apps.set(clip.app, (apps.get(clip.app) ?? 0) + 1)
  }
  return { places, apps: [...apps].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count || names.compare(a.name, b.name)) }
}

const PLACE_NAMES: Partial<Record<Place, string>> = {
  all: 'All clips', favourites: 'Favourites', recordings: 'Recordings', screenshots: 'Screenshots', not_uploaded: 'Not on Discord', missing: 'Missing files',
}
export function placeName(place: Place, collections: Collection[]): string {
  const collection = collectionOf(place)
  return PLACE_NAMES[place] ?? appOf(place) ?? collections.find(({ id }) => id === collection)?.name ?? ''
}

/** A place can disappear while you are in it: its collection is deleted, or its last clip. */
export const stillThere = (place: Place, collections: Collection[], { places, apps }: Counts): boolean =>
  collectionOf(place) !== null ? collections.some(({ id }) => id === collectionOf(place))
  : appOf(place) !== null ? apps.some(({ name }) => name === appOf(place))
  : place !== 'missing' || places.has('missing')

/** How many days ago counts as "lately" for a warning about a clip */
export const isRecent = (clip: Clip, now: number): boolean => now - clip.createdAt < DAY_MS
