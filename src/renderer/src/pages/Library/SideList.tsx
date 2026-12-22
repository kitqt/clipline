// The list at the left: where to look, the person's own collections, the programs clips were made in, and how full the disk gets.
import { useMemo, useState, type ReactNode } from 'react'
import { DiscordLogo, DotsThree, FilmStrip, FolderSimple, Image, PencilSimple, Plus, Star, Trash, VideoCamera, WarningOctagon } from '@phosphor-icons/react'
import type { Collection } from '@shared/types'
import { TitleField } from '@/components/EditableTitle'
import { useMenu } from '@/components/Menu'
import { Button, Dialog, IconButton } from '@/components/ui'
import { call, mediaUrl } from '@/lib/api'
import { formatSize } from '@/lib/format'
import { useStorage } from '@/lib/live'
import { useApp } from '@/lib/store'
import type { Drops } from './useDrops'
import type { Counts, Place } from './view'

const GIB = 1024 ** 3
const APPS_SHOWN = 8

interface Props {
  place: Place
  counts: Counts
  onPlace: (place: Place) => void
  drops: Drops
}

export function SideList({ place, counts, onPlace, drops }: Props) {
  const { discord, clips, collections, attempt } = useApp()
  const gameIcons = useMemo(() => {
    const icons = new Map<string, string>()
    for (const clip of clips) {
      if (clip.app && !icons.has(clip.app) && clip.hasThumbnail && !clip.fileMissing) icons.set(clip.app, clip.id)
    }
    return icons
  }, [clips])
  const [adding, setAdding] = useState(false)
  const [allApps, setAllApps] = useState(false)
  const entry = (to: Place, label: string, icon: ReactNode) => (
    <li><Entry label={label} icon={icon} count={counts.places.get(to)} current={place === to} onClick={() => onPlace(to)} /></li>
  )
  const create = (name: string | null): void => {
    setAdding(false)
    if (name) void attempt(async () => onPlace(`collection:${(await call('collections:create', name)).id}`))
  }
  // The one being looked at is never hidden behind "Show all".
  const apps = allApps ? counts.apps : counts.apps.filter(({ name }, index) => index < APPS_SHOWN || place === `app:${name}`)
  return (
    <>
      <nav className="lib-places" aria-label="Places in the library">
        <div className="lib-places-head"><h2>Library</h2></div>
        <ul>
          {entry('all', 'All clips', <FilmStrip />)}
          {entry('favourites', 'Favourites', <Star />)}
          {entry('recordings', 'Recordings', <VideoCamera />)}
          {entry('screenshots', 'Screenshots', <Image />)}
          {/* Without Discord that would be every clip there is. */}
          {discord && entry('not_uploaded', 'Not on Discord', <DiscordLogo />)}
          {counts.places.has('missing') && entry('missing', 'Missing files', <WarningOctagon />)}
        </ul>
        <div className="lib-places-head">
          <h2>Collections</h2>
          <IconButton label="New collection" icon={<Plus />} onClick={() => setAdding(true)} />
        </div>
        <ul data-dropping={drops.over === 'own' || undefined}>
          {collections.map((collection) => (
            <CollectionEntry
              key={collection.id} collection={collection} count={counts.places.get(`collection:${collection.id}`)} current={place === `collection:${collection.id}`}
              onOpen={() => onPlace(`collection:${collection.id}`)} drops={drops}
            />
          ))}
          {adding && <li className="lib-place-field"><TitleField title="" label="Name of the new collection" placeholder="Name" maxLength={60} onDone={create} /></li>}
          {!adding && collections.length === 0 && <li className="lib-places-hint">Group clips that belong together. A clip can be in several.</li>}
        </ul>
        {counts.apps.length > 0 && (
          <>
            <div className="lib-places-head"><h2>Games and apps</h2></div>
            <ul>
              {apps.map(({ name, count }) => (
                <li key={name}><Entry label={name} icon={<GameIcon id={gameIcons.get(name)} />} count={count} current={place === `app:${name}`} onClick={() => onPlace(`app:${name}`)} /></li>
              ))}
              {counts.apps.length > APPS_SHOWN && (
                <li><button type="button" className="lib-place lib-place-more" onClick={() => setAllApps(!allApps)}>{allApps ? 'Show fewer' : `Show all ${counts.apps.length}`}</button></li>
              )}
            </ul>
          </>
        )}
      </nav>
      <Storage />
    </>
  )
}

function GameIcon({id}: {id?: string}) {
  const [failed,setFailed] = useState(false)
  return !id || failed ? <FilmStrip /> : <img className="game-icon" src={mediaUrl('thumb',id)} alt="" onError={() => setFailed(true)} />
}

function Entry({ label, icon, count, current, onClick }: { label: string; icon?: ReactNode; count?: number; current: boolean; onClick: () => void }) {
  return (
    <button type="button" className="lib-place" aria-current={current || undefined} onClick={onClick}>
      {icon}
      <span>{label}</span>
      {!!count && <small>{count.toLocaleString()}</small>}
    </button>
  )
}

function CollectionEntry({ collection: { id, name }, count = 0, current, onOpen, drops }: { collection: Collection; count?: number; current: boolean; onOpen: () => void; drops: Drops }) {
  const { attempt } = useApp()
  const [renaming, setRenaming] = useState(false)
  const [removing, setRemoving] = useState(false)
  const [over, setOver] = useState(false)
  const { open, menu, isOpen } = useMenu(name, () => [
    { label: 'Rename', icon: <PencilSimple />, onSelect: () => setRenaming(true) },
    { label: 'Delete collection', icon: <Trash />, danger: true, onSelect: () => setRemoving(true) },
  ])
  if (renaming) {
    return (
      <li className="lib-place-field">
        <TitleField
          title={name} label="Name of the collection" maxLength={60}
          onDone={(next) => {
            setRenaming(false)
            if (next) void attempt(() => call('collections:rename', id, next))
          }}
        />
      </li>
    )
  }
  const { onDragOver, onDrop } = drops.dropOn(id)
  return (
    <li
      className="lib-collection" data-over={(over && drops.over !== null) || undefined} data-menu={isOpen || undefined} onContextMenu={open} onDragOver={onDragOver}
      onDragEnter={() => setOver(true)} onDragLeave={(event) => !event.currentTarget.contains(event.relatedTarget as Node | null) && setOver(false)}
      onDrop={(event) => {
        setOver(false)
        onDrop(event)
      }}
    >
      <Entry label={name} icon={<FolderSimple weight={current ? 'fill' : 'regular'} />} count={count} current={current} onClick={onOpen} />
      <IconButton label="Rename or delete" aria-haspopup="menu" aria-expanded={isOpen} icon={<DotsThree weight="bold" />} onClick={open} />
      {menu}
      {removing && (
        <Dialog
          title={`Delete “${name}”?`} onClose={() => setRemoving(false)}
          actions={
            <>
              <Button data-autofocus="" onClick={() => setRemoving(false)}>Cancel</Button>
              <Button
                tone="danger"
                onClick={() => {
                  setRemoving(false)
                  void attempt(() => call('collections:remove', id))
                }}
              >
                Delete collection
              </Button>
            </>
          }
        >
          <p>{count === 0 ? 'It is empty.' : `The ${count === 1 ? 'clip' : `${count} clips`} in it ${count === 1 ? 'stays' : 'stay'} in your library. Only the collection goes away.`}</p>
        </Dialog>
      )}
    </li>
  )
}

/** Measured against the person's own limit when there is one, otherwise against the space that is still free. */
function Storage() {
  const { settings, go } = useApp()
  const storage = useStorage()
  if (!storage) return null
  const { clipBytes, diskFreeBytes } = storage
  const limit = settings.storageLimitGb === null ? null : settings.storageLimitGb * GIB
  const whole = limit ?? (diskFreeBytes === null ? null : clipBytes + diskFreeBytes)
  const left = whole === null ? null : Math.max(0, whole - clipBytes)
  const share = whole ? Math.min(1, clipBytes / whole) : 0
  return (
    <button type="button" className="lib-storage" data-tip="Choose where clips go and when old ones are cleaned up" onClick={() => go('settings', 'storage')}>
      <span>{clipBytes ? <><strong>{formatSize(clipBytes)}</strong> used</> : 'Nothing saved yet'}</span>
      <span>{left === null ? 'Drive not found' : limit === null ? `${formatSize(left)} free` : `${formatSize(left)} left of ${settings.storageLimitGb} GB`}</span>
      <i data-full={share > 0.9 || undefined}><b style={{ transform: `scaleX(${clipBytes ? Math.max(share, 0.01) : 0})` }} /></i>
    </button>
  )
}
