import { memo, useEffect, useRef, useState, type DragEvent, type MouseEvent } from 'react'
import { Check, DotsThree, EyeSlash, Star } from '@phosphor-icons/react'
import type { Clip } from '@shared/types'
import { ClipPicture } from '@/components/ClipPicture'
import { TitleField } from '@/components/EditableTitle'
import { IconButton } from '@/components/ui'
import { mediaUrl } from '@/lib/api'
import { formatDuration, formatSize, lengthInWords } from '@/lib/format'
import { KIND_NAMES, KindSign, Marks, StateSign } from './ClipSigns'
import type { Size } from './useView'

/** One set for the whole grid that never changes, so tiles only draw again when their own clip does. */
export interface TileEvents {
  open: (id: string, event: MouseEvent) => void
  pick: (id: string, event: MouseEvent) => void
  menu: (id: string, event: MouseEvent) => void
  favourite: (clip: Clip) => void
  renamed: (id: string, title: string | null) => void
  drag: (id: string, event: DragEvent) => void
  hover: (id: string | null) => void
}

interface Props {
  clip: Clip
  when: string
  size: Size
  /** The one tile that Tab goes to; the arrow keys lead to the others */
  current: boolean
  selected: boolean
  renaming: boolean
  menuOpen: boolean
  /** Plays without sound in place of the picture */
  playing: boolean
  /** Just brought in, so it is pointed out */
  fresh: boolean
  on: TileEvents
}

/** Long enough to cover the time a clip spends being read and photographed before it appears */
const NEW_FOR_MS = 15_000

/** Memoised: an upload in progress redraws its own tile, not the whole library. */
export const ClipTile = memo(function ClipTile({ clip, when, size, current, selected, renaming, menuOpen, playing, fresh, on }: Props) {
  const { id, title, app, kind, favourite } = clip
  // Decided once, when the tile appears, so the highlight plays a single time.
  const [isNew] = useState(() => Date.now() - clip.createdAt < NEW_FOR_MS)
  const list = size === 'list'
  const inner = current ? 0 : -1

  const tick = (
    <button type="button" className="lib-tick" role="checkbox" aria-checked={selected} aria-label={`Select ${title}`} tabIndex={inner} onClick={(event) => on.pick(id, event)}>
      <Check weight="bold" />
    </button>
  )
  const star = (
    <IconButton
      label={favourite ? 'Remove from favourites' : 'Add to favourites'} aria-pressed={favourite} tabIndex={inner} className="btn lib-star"
      icon={<Star weight={favourite ? 'fill' : 'regular'} />} onClick={() => on.favourite(clip)}
    />
  )
  const more = (
    <IconButton
      label="More actions" aria-haspopup="menu" aria-expanded={menuOpen} tabIndex={inner} className="btn lib-more"
      icon={<DotsThree weight="bold" />} onClick={(event) => on.menu(id, event)}
    />
  )
  const picture = (
    <ClipPicture clip={clip}>
      {playing && <Preview id={id} />}
      {!list && <KindSign clip={clip} />}
      <Marks clip={clip} />
      {clip.black && !list && <span className="lib-black"><EyeSlash />Nothing but black</span>}
    </ClipPicture>
  )
  const name = renaming
    ? <span className="lib-renaming" onClick={(event) => event.stopPropagation()}><TitleField title={title} onDone={(next) => on.renamed(id, next)} /></span>
    : <span className="clip-title">{title}</span>
  const length = clip.durationMs > 0 ? formatDuration(clip.durationMs) : ''

  return (
    <div
      role="gridcell" className={list ? 'lib-line' : 'lib-tile'} data-clip={id} data-new={isNew || fresh || undefined} data-menu={menuOpen || undefined}
      tabIndex={current ? 0 : -1} aria-selected={selected} draggable={!renaming}
      aria-label={[title, KIND_NAMES[kind].one, app, clip.durationMs > 0 && lengthInWords(clip.durationMs), when, clip.fileMissing && 'file missing'].filter(Boolean).join(', ')}
      onClick={(event) => !(event.target as Element).closest('button') && on.open(id, event)}
      onContextMenu={(event) => on.menu(id, event)}
      onDragStart={(event) => on.drag(id, event)}
      onPointerEnter={(event) => {
        // The full title as a tooltip, only where it does not fit.
        const text = event.currentTarget.querySelector<HTMLElement>('.clip-title')
        if (text) text.scrollWidth > text.clientWidth ? text.setAttribute('data-tip', title) : text.removeAttribute('data-tip')
        on.hover(id)
      }}
      onPointerLeave={() => on.hover(null)}
    >
      {list ? (
        <>
          {tick}
          {picture}
          <span className="lib-line-name">{name}<KindSign clip={clip} /></span>
          <span className="lib-cell" data-cell="app">{app}</span>
          <span className="lib-cell" data-cell="number">{length}</span>
          <span className="lib-cell" data-cell="number">{formatSize(clip.sizeBytes)}</span>
          <span className="lib-cell" data-cell="when">{when}</span>
          <span className="lib-cell"><StateSign clip={clip} /></span>
          <span className="lib-line-do">{star}{more}</span>
        </>
      ) : (
        <>
          <span className="lib-picture">
            {picture}
            {tick}
            {more}
            {star}
          </span>
          {name}
          {size !== 's' && <span className="lib-app">{app ?? KIND_NAMES[kind].one}</span>}
          <span className="clip-facts lib-facts">
            <span>{when}</span>
            {size !== 's' && <span>{formatSize(clip.sizeBytes)}</span>}
            <StateSign clip={clip} />
          </span>
        </>
      )}
    </div>
  )
})

/** Covers the picture only once it really plays, so there is never a black flash. */
function Preview({ id }: { id: string }) {
  const ref = useRef<HTMLVideoElement>(null)
  const [ready, setReady] = useState(false)
  useEffect(() => {
    const video = ref.current!
    video.src = mediaUrl('video', id)
    // Refused when the file cannot be played or the pointer has left again. The picture simply stays.
    video.play().catch(() => undefined)
    return () => {
      // Lets go of the file at once; Windows would not delete it otherwise.
      video.removeAttribute('src')
      video.load()
    }
  }, [id])
  return <video className="lib-preview" ref={ref} data-ready={ready || undefined} muted loop playsInline disablePictureInPicture onPlaying={() => setReady(true)} />
}
