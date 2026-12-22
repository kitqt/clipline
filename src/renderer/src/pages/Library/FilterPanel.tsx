// Everything the clips can be narrowed down by, in one place, and the chips that say what is on.
import type { ReactNode } from 'react'
import { X } from '@phosphor-icons/react'
import type { ClipKind } from '@shared/types'
import { Button } from '@/components/ui'
import { formatSize } from '@/lib/format'
import { KIND_NAMES } from './ClipSigns'
import { isFiltered, NO_FILTERS, type DateFilter, type Filters, type LengthFilter, type SizeFilter } from './view'

const KINDS: ClipKind[] = ['clip', 'recording', 'trim', 'import', 'screenshot']
const DATES: Record<Extract<DateFilter, string>, string> = { today: 'Today', week: 'Last 7 days', month: 'Last 30 days' }
const LENGTHS: Record<LengthFilter, string> = { short: 'Up to 30 s', medium: '30 s to 2 min', long: '2 to 10 min', very_long: 'Over 10 min' }
const SIZES: Record<SizeFilter, string> = { fits: 'Fits Discord', too_big: 'Too big for Discord', large: 'Over 100 MB', huge: 'Over 1 GB' }

const keysOf = <K extends string>(record: Record<K, unknown>): K[] => Object.keys(record) as K[]
const day = (text: string): string => new Date(`${text}T00:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })

function dateWords(date: DateFilter): string {
  if (typeof date === 'string') return DATES[date]
  if (date.from && date.to) return date.from === date.to ? day(date.from) : `${day(date.from)} to ${day(date.to)}`
  return date.from ? `Since ${day(date.from)}` : `Until ${day(date.to)}`
}

interface Props {
  filters: Filters
  onChange: (filters: Filters) => void
}

export function FilterPanel({ filters, limitBytes, onChange }: Props & { limitBytes: number }) {
  const { kinds, date, length, size } = filters
  const range = typeof date === 'object' && date ? date : { from: '', to: '' }
  const setRange = (next: { from: string; to: string }): void => onChange({ ...filters, date: next.from || next.to ? next : null })
  return (
    <>
      <Group title="Type">
        {KINDS.map((kind) => {
          const on = kinds.includes(kind)
          return <Choice key={kind} on={on} onClick={() => onChange({ ...filters, kinds: on ? kinds.filter((other) => other !== kind) : [...kinds, kind] })}>{KIND_NAMES[kind].many}</Choice>
        })}
      </Group>
      <Group title="Date">
        {keysOf(DATES).map((key) => <Choice key={key} on={date === key} onClick={() => onChange({ ...filters, date: date === key ? null : key })}>{DATES[key]}</Choice>)}
        <div className="lib-range">
          <input className="input" type="date" aria-label="From" max={range.to || undefined} value={range.from} onChange={(event) => setRange({ ...range, from: event.target.value })} />
          <span>to</span>
          <input className="input" type="date" aria-label="To" min={range.from || undefined} value={range.to} onChange={(event) => setRange({ ...range, to: event.target.value })} />
        </div>
      </Group>
      <Group title="Length">
        {keysOf(LENGTHS).map((key) => <Choice key={key} on={length === key} onClick={() => onChange({ ...filters, length: length === key ? null : key })}>{LENGTHS[key]}</Choice>)}
      </Group>
      <Group title="Size">
        {keysOf(SIZES).map((key) => (
          <Choice key={key} on={size === key} tip={key === 'fits' ? `Up to ${formatSize(limitBytes)}, the limit you chose in Settings` : undefined} onClick={() => onChange({ ...filters, size: size === key ? null : key })}>
            {SIZES[key]}
          </Choice>
        ))}
      </Group>
      <div className="lib-filters-end">
        <Button tone="quiet" disabled={!isFiltered(filters)} onClick={() => onChange(NO_FILTERS)}>Clear filters</Button>
      </div>
    </>
  )
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="lib-filter" role="group" aria-label={title}>
      <h3>{title}</h3>
      <div>{children}</div>
    </div>
  )
}

function Choice({ on, tip, onClick, children }: { on: boolean; tip?: string; onClick: () => void; children: ReactNode }) {
  return <button type="button" className="lib-choice" aria-pressed={on} data-tip={tip} onClick={onClick}>{children}</button>
}

/** One chip for every filter that is on. A click takes it off. */
export function FilterChips({ filters, onChange }: Props) {
  if (!isFiltered(filters)) return null
  const { kinds, date, length, size } = filters
  const chips: { words: string; without: Filters }[] = [
    ...kinds.map((kind) => ({ words: KIND_NAMES[kind].many, without: { ...filters, kinds: kinds.filter((other) => other !== kind) } })),
    ...(date ? [{ words: dateWords(date), without: { ...filters, date: null } }] : []),
    ...(length ? [{ words: LENGTHS[length], without: { ...filters, length: null } }] : []),
    ...(size ? [{ words: SIZES[size], without: { ...filters, size: null } }] : []),
  ]
  return (
    <div className="lib-chips" role="group" aria-label="Filters that are on">
      {chips.map(({ words, without }) => (
        <button key={words} type="button" className="lib-chip" aria-label={`Remove filter: ${words}`} onClick={() => onChange(without)}>
          {words}
          <X weight="bold" />
        </button>
      ))}
      {chips.length > 1 && <button type="button" className="lib-chip" data-clear="" onClick={() => onChange(NO_FILTERS)}>Clear all</button>}
    </div>
  )
}
