// Tiles or lines, however many there are. Only what is near the screen exists; layout.ts knows where the rest would be.
//
// Keys   arrows, Home, End, Page Up and Page Down move (with Shift they select on the way); Enter opens; Space selects;
//        F2 renames; Delete or Backspace deletes. Ctrl or Command + A and Escape are handled by the page.
import {
  useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type Ref,
} from 'react'
import { Check, CaretDown, CaretUp } from '@phosphor-icons/react'
import type { Clip } from '@shared/types'
import { formatWhen } from '@/lib/format'
import { whenUnderDay } from '@/lib/words'
import { ClipTile, type TileEvents } from './ClipTile'
import { columnsFor, layOut, rowBelow, rowOf, step, type Layout, type Measures } from './layout'
import type { Selection } from './selection'
import { visit, type Size } from './useView'
import { groupByDay, isByDate, type Sort } from './view'

/** The narrowest a tile gets, and the lines of text under its picture */
const TILES: Record<Exclude<Size, 'list'>, { smallest: number; text: number }> = {
  s: { smallest: 148, text: 42 },
  m: { smallest: 225, text: 82 },
  l: { smallest: 312, text: 82 },
}
const GAP = 18
const ROW_GAP = 18
const DAY_HEAD = 46
const DAY_GAP = 16
const LINE = 44
/** The names of the columns stay on top of the lines. */
const LIST_HEAD = 32
/** Drawing starts this far outside the screen and moves on in steps, so that most scrolling draws nothing at all. */
const MARGIN = 500
const BAND = 300
const PREVIEW_AFTER_MS = 400

export interface GridHandle {
  /** Moves there and scrolls just enough to show it. Without an id: wherever it was last */
  focus: (id?: string) => void
}
export interface GridKeys {
  enter: (id: string) => void
  toggle: (id: string) => void
  /** Selects from the last chosen clip to this one, or from `from` when there is none */
  extend: (id: string, from: string) => void
  rename: (id: string) => void
  remove: (id: string) => void
  pickDay: (ids: string[]) => void
  sort: (sort: Sort) => void
}

interface Props {
  ref: Ref<GridHandle>
  clips: Clip[]
  /** Changes when something else is shown altogether, which starts at the top again */
  scope: string
  label: string
  size: Size
  sort: Sort
  now: number
  selection: Selection
  renamingId: string | null
  menuId: string | null
  fresh: ReadonlySet<string>
  previews: boolean
  on: Omit<TileEvents, 'hover'>
  keys: GridKeys
}

function measuresFor(size: Size, width: number, grouped: boolean): Measures {
  if (size === 'list') return { columns: 1, rowHeight: LINE, rowGap: 0, headHeight: 0, blockGap: 0 }
  const { smallest, text } = TILES[size]
  const columns = columnsFor(width, smallest, GAP)
  const picture = (((width - GAP * (columns - 1)) / columns) * 9) / 16
  return { columns, rowHeight: picture + text, rowGap: ROW_GAP, headHeight: grouped ? DAY_HEAD : 0, blockGap: DAY_GAP }
}

export function ClipGrid({ ref, clips, scope, label, size, sort, now, selection, renamingId, menuId, fresh, previews, on, keys }: Props) {
  const scroller = useRef<HTMLDivElement>(null)
  const [box, setBox] = useState({ width: 0, height: 0 })
  const [band, setBand] = useState(0)
  const [currentId, setCurrentId] = useState<string | null>(null)
  const { playingId, hover, still } = useHoverPreview(clips, previews && !menuId)

  const list = size === 'list'
  const grouped = !list && isByDate(sort)
  const today = new Date(now).toDateString()
  const days = useMemo(() => (grouped ? groupByDay(clips, now) : [{ key: 'all', label: '', count: clips.length }]), [clips, grouped, today])
  const measures = useMemo(() => measuresFor(size, box.width, grouped), [size, box.width, grouped])
  const layout = useMemo(() => layOut(days, measures), [days, measures])
  const indexes = useMemo(() => new Map(clips.map(({ id }, index) => [id, index])), [clips])

  /** Falls to a neighbour when the clip itself has gone. */
  const last = useRef(0)
  const current = (currentId !== null ? indexes.get(currentId) : undefined) ?? Math.min(last.current, clips.length - 1)
  last.current = current
  const column = useRef<number | null>(null)
  const wantsFocus = useRef(false)

  const cover = list ? LIST_HEAD : grouped ? DAY_HEAD : 0
  const offset = list ? LIST_HEAD : 0
  const top = useRef(0)
  const scrollTo = useCallback((line: number): void => {
    const element = scroller.current!
    element.scrollTop = line
    top.current = visit.scrollTop = element.scrollTop
    setBand(Math.floor(element.scrollTop / BAND))
  }, [])
  const reveal = (index: number): void => {
    const row = layout.rows[rowOf(layout.rows, index)]
    if (!row) return
    const { clientHeight } = scroller.current!
    const y = row.top + offset
    if (y - cover - 8 < top.current) scrollTo(y - cover - 8)
    else if (y + layout.rowHeight + 12 > top.current + clientHeight) scrollTo(y + layout.rowHeight + 12 - clientHeight)
  }
  const goTo = (index: number): void => {
    wantsFocus.current = true
    setCurrentId(clips[index]!.id)
    reveal(index)
  }
  useImperativeHandle(ref, () => ({
    focus: (id) => {
      const index = id === undefined ? current : indexes.get(id)
      column.current = null
      if (index !== undefined && clips[index]) goTo(index)
    },
  }))
  useLayoutEffect(() => {
    if (!wantsFocus.current) return
    wantsFocus.current = false
    scroller.current!.querySelector<HTMLElement>(`[data-clip="${CSS.escape(clips[current]?.id ?? '')}"]`)?.focus({ preventScroll: true })
  })

  useLayoutEffect(() => {
    const element = scroller.current!
    const measure = (): void => {
      const style = getComputedStyle(element)
      const width = element.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)
      setBox((before) => (before.width === width && before.height === element.clientHeight ? before : { width, height: element.clientHeight }))
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [])
  // The bar for chosen clips takes some height away, which must not hide the tile it was opened from.
  useEffect(() => {
    if (scroller.current!.contains(document.activeElement)) reveal(current)
  }, [box.height])

  useHeldPlace({ layout, clips, scope, indexes, top, scrollTo, ready: box.width > 0 })

  const events = useMemo(() => ({ ...on, hover }), [on, hover])
  const from = band * BAND - MARGIN
  const to = (band + 1) * BAND + box.height + MARGIN
  const currentRow = rowOf(layout.rows, current)
  const isNear = (y: number, height: number): boolean => y + offset < to && y + offset + height > from

  const onKeyDown = (event: KeyboardEvent): void => {
    const id = clips[current]?.id
    if (id === undefined || event.nativeEvent.isComposing) return
    const plain = !(event.metaKey || event.ctrlKey || event.altKey)
    const spot = { index: current, column: column.current ?? current - layout.rows[currentRow]!.start }
    const next = plain ? step(layout, spot, event.key, Math.max(1, Math.floor((box.height - cover) / (measures.rowHeight + measures.rowGap)))) : null
    const onTile = (event.target as Element).hasAttribute('data-clip')
    if (next) {
      goTo(next.index)
      column.current = next.column
      if (event.shiftKey) keys.extend(clips[next.index]!.id, id)
    } else if (event.key === 'Enter' && onTile && plain) keys.enter(id)
    else if (event.key === ' ' && onTile) keys.toggle(id)
    else if (event.key === 'F2') keys.rename(id)
    else if (event.key === 'Delete' || event.key === 'Backspace') keys.remove(id)
    else return
    event.preventDefault()
  }

  return (
    <div
      className="lib-scroll" ref={scroller} tabIndex={-1}
      onScroll={({ currentTarget: { scrollTop } }) => {
        top.current = visit.scrollTop = scrollTop
        setBand(Math.floor(scrollTop / BAND))
        still()
      }}
      onPointerDownCapture={still}
    >
      {list && <ListHead sort={sort} onSort={keys.sort} />}
      <div
        className="lib-grid" role="grid" aria-label={label} aria-multiselectable="true" aria-rowcount={layout.rows.length}
        data-size={size} data-choosing={selection.ids.size > 0 || undefined} style={{ height: layout.height, '--columns': measures.columns } as CSSProperties}
        onKeyDown={onKeyDown}
        onFocus={(event) => {
          const id = (event.target as Element).closest('[data-clip]')?.getAttribute('data-clip')
          if (id && id !== currentId) {
            column.current = null
            setCurrentId(id)
          }
        }}
      >
        {box.width > 0 && layout.blocks.map((block) => {
          const holdsCurrent = current >= block.start && current < block.end
          if (!holdsCurrent && !isNear(block.top, block.height)) return null
          const firstRow = rowOf(layout.rows, block.start)
          return (
            <div key={block.key} role="rowgroup" className="lib-day" style={{ top: block.top, height: block.height }}>
              {block.label !== null && (
                <DayHead label={block.label} ids={() => clips.slice(block.start, block.end).map(({ id }) => id)} selection={selection} onPick={keys.pickDay} />
              )}
              {block.rows.map((row, index) => {
                if (firstRow + index !== currentRow && !isNear(row.top, layout.rowHeight)) return null
                return (
                  <div key={row.start - block.start} role="row" className="lib-row" aria-rowindex={firstRow + index + 1} style={{ top: row.top - block.top, height: layout.rowHeight }}>
                    {clips.slice(row.start, row.end).map((clip, at) => (
                      <ClipTile
                        key={clip.id} clip={clip} size={size} when={list ? formatWhen(clip.createdAt, now) : grouped ? whenUnderDay(clip.createdAt, now) : dayOnly(clip.createdAt, now)}
                        current={row.start + at === current} selected={selection.ids.has(clip.id)} renaming={renamingId === clip.id}
                        menuOpen={menuId === clip.id} playing={playingId === clip.id} fresh={fresh.has(clip.id)} on={events}
                      />
                    ))}
                  </div>
                )
              })}
            </div>
          )
        })}
      </div>
    </div>
  )
}

/** Without a heading for the day: "Today", "3 Dec", "3 Dec 2025" */
const dayOnly = (at: number, now: number): string => {
  const words = formatWhen(at, now)
  return words.includes(' at ') ? words.slice(0, words.lastIndexOf(' at ')) : words
}

/** A day can be chosen as a whole. */
function DayHead({ label, ids, selection, onPick }: { label: string; ids: () => string[]; selection: Selection; onPick: (ids: string[]) => void }) {
  const all = selection.ids.size > 0 && ids().every((id) => selection.ids.has(id))
  return (
    <div role="row" className="lib-day-head">
      <div role="rowheader">
        <h2>{label}</h2>
        <button type="button" className="lib-tick" role="checkbox" aria-checked={all} aria-label={`Select all from ${label}`} data-tip={all ? 'Clear this day' : 'Select this day'} tabIndex={-1} onClick={() => onPick(ids())}>
          <Check weight="bold" />
        </button>
      </div>
    </div>
  )
}

const COLUMNS: { label: string; sort?: Sort; cell?: string }[] = [
  { label: 'Name', sort: 'name' }, { label: 'App', cell: 'app' }, { label: 'Length', sort: 'longest', cell: 'number' }, { label: 'Size', sort: 'largest', cell: 'number' },
  { label: 'Saved', sort: 'newest', cell: 'when' }, { label: 'Discord' },
]
/** The names of the columns, which also sort. Outside the grid itself, whose rows are all clips. */
function ListHead({ sort, onSort }: { sort: Sort; onSort: (sort: Sort) => void }) {
  return (
    <div className="lib-list-head" role="group" aria-label="Sort by">
      {COLUMNS.map(({ label, sort: by, cell }) => {
        const on = by === sort || (by === 'newest' && sort === 'oldest')
        return by ? (
          <button key={label} type="button" data-cell={cell} aria-pressed={on} onClick={() => onSort(by === 'newest' && sort === 'newest' ? 'oldest' : by)}>
            {label}
            {on && (sort === 'oldest' || sort === 'name' ? <CaretUp weight="bold" /> : <CaretDown weight="bold" />)}
          </button>
        ) : <span key={label} data-cell={cell}>{label}</span>
      })}
    </div>
  )
}

/** A clip plays without sound after the pointer has rested on it for a moment. One at a time, and it stops at once. */
function useHoverPreview(clips: Clip[], allowed: boolean) {
  const [playingId, setPlayingId] = useState<string | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const latest = useRef({ clips, allowed })
  latest.current = { clips, allowed }
  const hover = useCallback((id: string | null): void => {
    clearTimeout(timer.current)
    setPlayingId(null)
    if (id === null || !latest.current.allowed || matchMedia('(prefers-reduced-motion: reduce)').matches) return
    timer.current = setTimeout(() => {
      const clip = latest.current.clips.find((item) => item.id === id)
      if (clip && latest.current.allowed && !clip.fileMissing && clip.kind !== 'screenshot') setPlayingId(id)
    }, PREVIEW_AFTER_MS)
  }, [])
  const still = useCallback(() => hover(null), [hover])
  useEffect(() => {
    window.addEventListener('blur', still)
    return () => {
      window.removeEventListener('blur', still)
      clearTimeout(timer.current)
    }
  }, [still])
  return { playingId: allowed ? playingId : null, hover, still }
}

/** Keeps the same clips in view when tiles change size, the window changes or a clip arrives; starts at the top when something else is shown. */
function useHeldPlace({ layout, clips, scope, indexes, top, scrollTo, ready }: {
  layout: Layout
  clips: Clip[]
  scope: string
  indexes: Map<string, number>
  top: { current: number }
  scrollTo: (line: number) => void
  ready: boolean
}): void {
  const before = useRef<{ layout: Layout; clips: Clip[]; scope: string } | null>(null)
  useLayoutEffect(() => {
    if (!ready) return
    const old = before.current
    before.current = { layout, clips, scope }
    if (!old) scrollTo(visit.scrollTop)
    else if (old.scope !== scope) scrollTo(0)
    else if (old.layout !== layout && top.current > 1) {
      const row = old.layout.rows[rowBelow(old.layout, top.current)]
      const index = row && indexes.get(old.clips[row.start]!.id)
      const now = index === undefined ? undefined : layout.rows[rowOf(layout.rows, index)]
      if (row && now && now.top !== row.top) scrollTo(top.current + now.top - row.top)
    }
  }, [layout, scope, ready])
}
