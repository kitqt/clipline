import type { ReactNode } from 'react'
import { DownloadSimple } from '@phosphor-icons/react'
import { Button, Empty, KeyCaps } from '@/components/ui'
import { useCapture } from '@/components/useCapture'
import { formatSize, lengthInWords } from '@/lib/format'
import { useApp } from '@/lib/store'
import type { Drops } from './useDrops'
import { appOf, collectionOf, type Place } from './view'

/** Nothing saved yet: the ways to fill the library, starting with whatever is in the way. */
export function FirstUse({ drops: { bringIn, importing } }: { drops: Drops }) {
  const { engine, settings, go } = useApp()
  const { screen, canSave, canSwitch, canRecord, saving, saveClip, setClipping, toggleRecording } = useCapture()
  const { saveClip: saveKeys, toggleRecording: recordKeys } = settings.hotkeys
  const length = lengthInWords(settings.clipLengthSec * 1000)
  const broken = engine.state === 'crashed' || engine.state === 'missing' || screen.blocked
  return (
    <div className="lib-first">
      <h2>Your clips will be here</h2>
      <p>
        {broken ? 'The recorder cannot see your screen at the moment. Sort that out first, then come back.'
        : engine.clipping ? 'Clipping is on, so the last moments of your screen are ready to be saved.'
        : 'Clipping is off. Turn it on, and you can save what just happened at any time.'}
      </p>
      <div className="group">
        <Way title={`Save the last ${length}`} hint={saveKeys ? <>Press <KeyCaps accelerator={saveKeys} /> when something good happens</> : 'Pick a shortcut in Settings, so you can do it while you play'}>
          {broken ? <Button tone="primary" onClick={() => go('home')}>See what is wrong</Button>
          : engine.clipping ? <Button tone="primary" disabled={!canSave} onClick={() => saveClip()}>{saving ? 'Saving…' : 'Save a clip'}</Button>
          : <Button tone="primary" disabled={!canSwitch} onClick={() => setClipping(true)}>Turn clipping on</Button>}
        </Way>
        <Way title="Record for longer" hint={recordKeys ? <>Press <KeyCaps accelerator={recordKeys} /> to start, and again to stop</> : 'For whole matches and anything else that takes a while'}>
          <Button disabled={!canRecord} onClick={() => void toggleRecording()}>{engine.recording ? 'Stop recording' : 'Record'}</Button>
        </Way>
        <Way title="Bring in videos you have" hint="They are copied to your clips folder. You can also drop them on this page">
          <Button icon={<DownloadSimple />} disabled={importing} onClick={() => bringIn(null)}>{importing ? 'Importing…' : 'Import'}</Button>
        </Way>
      </div>
    </div>
  )
}

function Way({ title, hint, children }: { title: string; hint: ReactNode; children: ReactNode }) {
  return (
    <div className="row">
      <div className="row-text">
        <h3>{title}</h3>
        <div className="row-hint">{hint}</div>
      </div>
      <div className="row-control">{children}</div>
    </div>
  )
}

/** Why nothing is shown, and the way out. */
export function NothingHere({ place, name, search, filtered, elsewhere, limitBytes, onClearSearch, onClearFilters, onEverywhere }: {
  place: Place
  name: string
  search: string
  filtered: boolean
  /** How many clips in the whole library match the search when place and filters are ignored */
  elsewhere: number
  limitBytes: number
  onClearSearch: () => void
  onClearFilters: () => void
  onEverywhere: () => void
}) {
  const { settings } = useApp()
  if (search) {
    return elsewhere > 0 ? (
      <Empty title={`Nothing called “${search}” ${filtered ? 'with these filters' : 'here'}`} action={<Button onClick={onEverywhere}>Search the whole library</Button>}>
        {elsewhere === 1 ? 'One other clip matches.' : `${elsewhere.toLocaleString()} other clips match.`}
      </Empty>
    ) : (
      <Empty title={`Nothing called “${search}”`} action={<Button onClick={onClearSearch}>Clear search</Button>}>
        Search looks at the titles of clips and the games or apps they were made in. Try a shorter word.
      </Empty>
    )
  }
  if (filtered) {
    return (
      <Empty title="No clips match these filters" action={<Button onClick={onClearFilters}>Clear filters</Button>}>
        {place === 'all' ? 'Take one off, or clear them all.' : `Nothing in ${name} fits all of them at once.`}
      </Empty>
    )
  }
  if (collectionOf(place) !== null) {
    return <Empty title="This collection is empty">Drag clips onto its name in the list, or right-click a clip and choose Add to collection. Videos you drop here are added as well.</Empty>
  }
  if (appOf(place) !== null) return <Empty title={`Nothing from ${name} any more`}>New clips from it show up here.</Empty>
  const { toggleRecording, screenshot } = settings.hotkeys
  switch (place) {
    case 'favourites':
      return <Empty title="No favourites yet">Select the star on a clip you love and it shows up here. Favourites are never cleaned up automatically.</Empty>
    case 'recordings':
      return <Empty title="No recordings yet">{toggleRecording ? <>Press <KeyCaps accelerator={toggleRecording} /> to start recording, and again to stop.</> : 'Select Record at the top when you want more than a clip.'}</Empty>
    case 'screenshots':
      return <Empty title="No screenshots yet">{screenshot ? <>Press <KeyCaps accelerator={screenshot} /> to take one.</> : 'Select the camera at the top to take one, or save a picture from a clip while you watch it.'}</Empty>
    case 'not_uploaded':
      return <Empty title="Everything is on Discord">Clips that have not been posted show up here. The limit for your server is {formatSize(limitBytes)}.</Empty>
    default:
      return <Empty title="Nothing here">Clips show up here as soon as there are some.</Empty>
  }
}
