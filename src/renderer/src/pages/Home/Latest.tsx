import { useCallback, useState, type DragEvent } from 'react'
import { ArrowRight, DotsThree, Star } from '@phosphor-icons/react'
import type { Clip } from '@shared/types'
import { ClipPicture } from '@/components/ClipPicture'
import { useMenu } from '@/components/Menu'
import { Button, IconButton, KeyCaps } from '@/components/ui'
import { useClipActions, type ClipActions } from '@/components/useClipActions'
import type { useCapture } from '@/components/useCapture'
import { call } from '@/lib/api'
import { formatDuration, formatWhen } from '@/lib/format'
import { useApp } from '@/lib/store'
import { StateSign } from '@/pages/Library/ClipSigns'
import { columnsIn, lastWords } from './home'

const ROWS = 1

export function Latest({ capture }: { capture: ReturnType<typeof useCapture> }) {
  const { clips, go } = useApp()
  const actions = useClipActions()
  const [list, columns] = useColumns()
  if (clips.length === 0) return <FirstDay capture={capture} />
  return (
    <section className="home-latest" aria-labelledby="home-latest">
      <header>
        <h2 id="home-latest">Recent clips</h2>
        <Button tone="quiet" onClick={() => go('library')}>View all clips <ArrowRight /></Button>
      </header>
      <ul className="home-tiles" ref={list}>
        {clips.slice(0, columns * ROWS).map((clip) => <Tile key={clip.id} clip={clip} actions={actions} />)}
      </ul>
      {actions.dialogs}
    </section>
  )
}

/** Only whole rows, however wide the window is. */
function useColumns() {
  const [columns, setColumns] = useState(5)
  const ref = useCallback((list: HTMLUListElement) => {
    const measure = (): void => setColumns(columnsIn(list.clientWidth))
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(list)
    return () => observer.disconnect()
  }, [])
  return [ref, columns] as const
}

function Tile({ clip, actions }: { clip: Clip; actions: ClipActions }) {
  const { openClip, attempt } = useApp()
  const { open, menu, isOpen } = useMenu(clip.title, () => actions.menuFor([clip]))
  const { favourite, title, durationMs, createdAt } = clip
  // Both have to fit on one short line.
  const badge = clip.fileMissing || clip.upload.state !== 'none'
  const drag = (event: DragEvent): void => {
    event.preventDefault()
    if (!clip.fileMissing) void attempt(() => call('library:dragFiles', [clip.id]))
  }
  return (
    <li className="home-tile" data-menu={isOpen || undefined} onContextMenu={open}>
      <button type="button" className="home-tile-open" draggable aria-label={durationMs ? `${title}, ${formatDuration(durationMs)}` : title} onDragStart={drag} onClick={() => openClip(clip.id)}>
        <ClipPicture clip={clip} />
        <span className="clip-title">{title}</span>
      </button>
      <div className="home-tile-quick" data-kept={favourite || undefined}>
        <IconButton
          label={favourite ? 'Remove from favourites' : 'Add to favourites'} aria-pressed={favourite} icon={<Star weight={favourite ? 'fill' : 'regular'} />}
          onClick={() => actions.favourite([clip], !favourite)}
        />
        <IconButton label="More" aria-haspopup="menu" aria-expanded={isOpen} icon={<DotsThree weight="bold" />} onClick={open} />
      </div>
      <div className="clip-facts">
        <span>{formatWhen(createdAt).replace(/ at .*/, '')}</span>
        {!badge && <span>{clip.app}</span>}
        <StateSign clip={clip} />
      </div>
      {menu}
    </li>
  )
}

/** Before the first clip: how to get one, with the shortcut that really works here. */
function FirstDay({ capture: { canSave, saving, saveClip } }: { capture: ReturnType<typeof useCapture> }) {
  const { engine, settings } = useApp()
  const keys = settings.hotkeys.saveClip
  const span = lastWords(settings.clipLengthSec)
  return (
    <section className="home-latest" aria-labelledby="home-first">
      <header>
        <h2 id="home-first">Save your first clip</h2>
      </header>
      <div className="first-clip">
        <div>
          <h3>{engine.clipping ? <>Use {keys ? <KeyCaps accelerator={keys} /> : 'Save clip'} to keep {span}.</> : 'Turn on clipping to start capturing.'}</h3>
          <p>Clips appear here as soon as you save them. Open one to edit it or share it.</p>
        </div>
        <Button disabled={!canSave} onClick={() => saveClip()}>{saving ? 'Saving…' : 'Save first clip'}</Button>
      </div>
    </section>
  )
}
