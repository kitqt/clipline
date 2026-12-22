import { lazy, Suspense, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react'
import { X } from '@phosphor-icons/react'
import type { Clip } from '@shared/types'
import { useMenu } from '@/components/Menu'
import { Button, IconButton, Note } from '@/components/ui'
import { useClipActions } from '@/components/useClipActions'
import { formatSize } from '@/lib/format'
import { useApp } from '@/lib/store'
import { whenInSentence } from '@/lib/words'
import { ClipGrid, type GridHandle, type GridKeys } from './ClipGrid'
import type { TileEvents } from './ClipTile'
import { FirstUse, NothingHere } from './EmptyLibrary'
import { FilterChips } from './FilterPanel'
import { extendTo, keepOnly, NOTHING, selectAll, toggle, toggleAll } from './selection'
import { SelectionBar } from './SelectionBar'
import { SideList } from './SideList'
import { Head, Toolbar } from './Toolbar'
import { useDrops } from './useDrops'
import { useLook, useNarrow, useNow, visit } from './useView'
import { collectionOf, countPlaces, filterClips, isFiltered, isRecent, NO_FILTERS, placeName, sortClips, stillThere, type Filters, type Place } from './view'
import './library.css'
import './grid.css'

const loadClipPage = () => import('@/pages/Clip/ClipPage')
const ClipPage = lazy(() => loadClipPage().then(({ ClipPage: default_ }) => ({ default: default_ })))

const FRESH_MS = 3000

export function LibraryPage() {
  const { clips, collections, settings, openClipId, openClip, deleteClips } = useApp()
  const now = useNow()
  const [look, setLook] = useLook()
  const narrow = useNarrow()
  const [drawer, setDrawer] = useState(false)
  const [wantedPlace, setWantedPlace] = useState<Place>(visit.place)
  const [search, setSearch] = useState(visit.search)
  const [filters, setFilters] = useState<Filters>(visit.filters)
  const [chosen, setChosen] = useState(NOTHING)
  const [renamingId, setRenamingId] = useState<string | null>(null)
  const [fresh, setFresh] = useState<ReadonlySet<string>>(new Set())
  const grid = useRef<GridHandle>(null)
  const actions = useClipActions()
  const { limitBytes } = actions

  const counts = useMemo(() => countPlaces(clips), [clips])
  const place = stillThere(wantedPlace, collections, counts) ? wantedPlace : 'all'
  // Typing goes first; the clips follow as fast as they can.
  const words = useDeferredValue(search).trim()
  Object.assign(visit, { place, search, filters })
  const today = new Date(now).toDateString()
  const shown = useMemo(
    () => sortClips(filterClips(clips, { place, search: words, filters }, { limitBytes, now }), look.sort),
    [clips, place, words, filters, limitBytes, look.sort, today],
  )
  const order = useMemo(() => shown.map(({ id }) => id), [shown])
  const selection = useMemo(() => keepOnly(chosen, order), [chosen, order])
  const selected = useMemo(() => shown.filter(({ id }) => selection.ids.has(id)), [shown, selection])
  useEffect(() => setChosen((before) => keepOnly(before, order)), [order])

  const open = openClipId ? clips.find((clip) => clip.id === openClipId) : undefined
  const isOpen = open !== undefined
  const lastOpen = useRef<string | null>(null)
  useEffect(() => {
    if (openClipId) lastOpen.current = openClipId
    else if (lastOpen.current) {
      grid.current?.focus(lastOpen.current)
      lastOpen.current = null
    }
  }, [openClipId])
  // So that the first clip opens without a pause.
  useEffect(() => void loadClipPage().catch(() => undefined), [])

  const goTo = (next: Place): void => {
    setWantedPlace(next)
    setChosen(NOTHING)
    setDrawer(false)
  }
  const drops = useDrops({
    collectionId: collectionOf(place),
    onAdded: (added) => {
      setFresh(new Set(added.map(({ id }) => id)))
      setTimeout(() => setFresh(new Set()), FRESH_MS)
      if (collectionOf(place) === null) goTo('all')
      setSearch('')
      setFilters(NO_FILTERS)
      // They have to be in the grid before it can go there.
      setTimeout(() => grid.current?.focus(added[0]!.id), 100)
    },
  })

  /** Deleting leaves you where you were: at the clip that takes the place of the first one that goes. */
  const neighbourOf = (gone: Clip[]): string | undefined => {
    const ids = new Set(gone.map(({ id }) => id))
    const first = shown.findIndex(({ id }) => ids.has(id))
    return (shown.slice(first).find(({ id }) => !ids.has(id)) ?? shown.slice(0, first).at(-1))?.id
  }
  const focusAfter = (gone: Clip[]): (() => void) => {
    const next = neighbourOf(gone)
    return () => next && grid.current?.focus(next)
  }
  /** One of the chosen clips stands for all of them. */
  const meantBy = (id: string): Clip[] => (selection.ids.has(id) ? selected : shown.filter((clip) => clip.id === id))
  const pick = (id: string, range: boolean): void => setChosen((before) => (range ? extendTo(before, id, order) : toggle(before, id)))

  const [menuId, setMenuId] = useState<string | null>(null)
  const menu = useMenu('Clip actions', () => {
    const meant = menuId ? meantBy(menuId) : []
    return actions.menuFor(meant, { onRename: () => setRenamingId(menuId), onDeleted: focusAfter(meant) })
  })

  const on = useStable<Omit<TileEvents, 'hover'>>({
    open: (id, event) => {
      // While clips are being chosen, a click chooses as well, so nobody loses a selection by opening a clip.
      if (event.shiftKey || event.metaKey || event.ctrlKey || selection.ids.size) pick(id, event.shiftKey)
      else openClip(id)
    },
    pick: (id, event) => pick(id, event.shiftKey),
    menu: (id, event) => {
      setMenuId(id)
      menu.open(event)
    },
    favourite: (clip) => actions.favourite([clip], !clip.favourite),
    renamed: (id, title) => {
      setRenamingId(null)
      const clip = clips.find((item) => item.id === id)
      if (title && clip) actions.rename(clip, title)
      grid.current?.focus(id)
    },
    drag: (id, event) => drops.dragOut(event, meantBy(id)),
  })
  const keys = useStable<GridKeys>({
    enter: (id) => openClip(id),
    toggle: (id) => pick(id, false),
    extend: (id, from) => setChosen((before) => extendTo(before, id, order, from)),
    rename: setRenamingId,
    remove: (id) => {
      const gone = selected.length ? selected : meantBy(id)
      deleteClips(gone, focusAfter(gone))
    },
    pickDay: (ids) => setChosen((before) => toggleAll(before, ids)),
    sort: (sort) => setLook({ sort }),
  })

  // These work wherever the focus is, as long as nothing is being typed and nothing lies on top.
  const onKey = useStable({
    down: (event: KeyboardEvent): void => {
      const { target } = event
      if (isOpen || event.defaultPrevented || (target instanceof Element && target.matches('input:not([type="checkbox"]), textarea, select')) || document.querySelector('[aria-modal]')) return
      if (event.key === 'Escape' && drawer) setDrawer(false)
      else if (event.key === 'Escape' && selection.ids.size) setChosen(NOTHING)
      else if (event.key.toLowerCase() === 'a' && (event.metaKey || event.ctrlKey) && !event.shiftKey && !event.altKey) setChosen(selectAll(order))
      else if (/^Arrow/.test(event.key) && target === document.body) grid.current?.focus()
      else if (/^(Delete|Backspace)$/.test(event.key) && target === document.body && selected.length) deleteClips(selected, focusAfter(selected))
      else return
      event.preventDefault()
    },
  })
  useEffect(() => {
    document.addEventListener('keydown', onKey.down)
    return () => document.removeEventListener('keydown', onKey.down)
  }, [onKey])

  const sideShown = narrow ? drawer : look.side
  const name = placeName(place, collections)
  const around = shown.some((clip) => clip.id === openClipId) ? shown : clips
  const at = around.findIndex((clip) => clip.id === openClipId)

  return (
    <div className="lib">
      <div className="lib-body" inert={isOpen} data-covered={isOpen || undefined} {...drops.page}>
        {narrow && drawer && <div className="lib-shade" onClick={() => setDrawer(false)} />}
        {sideShown && <aside className="lib-side" data-drawer={narrow || undefined}><SideList place={place} counts={counts} onPlace={goTo} drops={drops} /></aside>}
        <section className="lib-main" aria-label={name}>
          <Head
            title={name} count={clips.length ? countWords(shown, counts.places.get(place) ?? 0, place) : ''} drops={drops}
            sideShown={sideShown} onSide={() => (narrow ? setDrawer(!drawer) : setLook({ side: !look.side }))}
          />
          {clips.length === 0 ? <FirstUse drops={drops} /> : (
            <>
              <Toolbar search={search} onSearch={setSearch} filters={filters} onFilters={setFilters} limitBytes={limitBytes} look={look} onLook={setLook} />
              <FilterChips filters={filters} onChange={setFilters} />
              <BlackClip clips={clips} now={now} />
              {shown.length > 0 ? (
                <ClipGrid
                  ref={grid} clips={shown} scope={JSON.stringify([place, words, filters, look.sort])} label={name} size={look.size} sort={look.sort} now={now}
                  selection={selection} renamingId={renamingId} menuId={menu.isOpen ? menuId : null} fresh={fresh} previews={settings.previewOnHover && !isOpen}
                  on={on} keys={keys}
                />
              ) : (
                <div className="lib-nothing">
                  <NothingHere
                    place={place} name={name} search={words} filtered={isFiltered(filters)} limitBytes={limitBytes}
                    elsewhere={words ? filterClips(clips, { place: 'all', search: words, filters: NO_FILTERS }, { limitBytes, now }).length : 0}
                    onClearSearch={() => setSearch('')} onClearFilters={() => setFilters(NO_FILTERS)}
                    onEverywhere={() => {
                      goTo('all')
                      setFilters(NO_FILTERS)
                    }}
                  />
                </div>
              )}
            </>
          )}
          {selected.length > 0 && (
            <SelectionBar
              clips={selected} total={shown.length} actions={actions} onAll={() => setChosen(selectAll(order))} onClear={() => setChosen(NOTHING)}
              onDelete={() => deleteClips(selected, focusAfter(selected))}
            />
          )}
          {drops.over === 'files' && (
            <div className="lib-drop"><p>{collectionOf(place) !== null ? `Drop videos to add them to “${name}”` : 'Drop videos to add them to your library'}</p></div>
          )}
        </section>
      </div>
      {open && (
        <div className="lib-over">
          <Suspense>
            <ClipPage clip={open} previousId={around[at - 1]?.id ?? null} nextId={around[at + 1]?.id ?? null} onBack={() => openClip(null)} />
          </Suspense>
        </div>
      )}
      {menu.menu}
      {actions.dialogs}
    </div>
  )
}

/** "240 clips, 8.1 GB", or "12 of 240 clips" while something is left out */
function countWords(shown: Clip[], here: number, place: Place): string {
  const [one, many] = place === 'recordings' ? ['recording', 'recordings'] : place === 'screenshots' ? ['screenshot', 'screenshots'] : ['clip', 'clips']
  if (shown.length < here) return `${shown.length.toLocaleString()} of ${here.toLocaleString()} ${many}`
  if (!shown.length) return ''
  return `${here.toLocaleString()} ${here === 1 ? one : many}, ${formatSize(shown.reduce((sum, clip) => sum + clip.sizeBytes, 0))}`
}

/** Everything saved after a black clip is likely to be black too, so the newest one is pointed out until it is waved away. */
function BlackClip({ clips, now }: { clips: Clip[]; now: number }) {
  const { go } = useApp()
  const [hidden, setHidden] = useState(() => localStorage.getItem('library.blackClip'))
  const newest = clips.find((clip) => clip.kind !== 'screenshot' && clip.kind !== 'import' && clip.kind !== 'trim')
  if (!newest?.black || newest.fileMissing || !isRecent(newest, now) || newest.id === hidden) return null
  const hide = (): void => {
    localStorage.setItem('library.blackClip', newest.id)
    setHidden(newest.id)
  }
  return (
    <div className="lib-warning">
      <Note tone="warn">
        <p>
          The clip saved {whenInSentence(newest.createdAt, now)} is black, so your screen or game was not being recorded. Check the picture on the Scenes page before you play on.
        </p>
        <Button onClick={() => go('scenes')}>Open Scenes</Button>
      </Note>
      <IconButton label="Hide this" icon={<X />} onClick={hide} />
    </div>
  )
}

/** The same object for good, whose functions always see the latest state. Keeps thousands of tiles from drawing again. */
function useStable<T extends { [K in keyof T]: (...args: never[]) => void }>(functions: T): T {
  const latest = useRef(functions)
  latest.current = functions
  return useMemo(() => {
    const names = Object.keys(functions) as (keyof T)[]
    return Object.fromEntries(names.map((name) => [name, (...args: never[]) => latest.current[name](...args)])) as T
  }, [])
}
