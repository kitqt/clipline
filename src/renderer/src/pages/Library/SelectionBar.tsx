import { ClipboardText, CloudArrowUp, FilmStrip, FolderSimplePlus, Star, Trash, X } from '@phosphor-icons/react'
import { openServers } from '@shared/discord'
import type { Clip } from '@shared/types'
import type { ClipActions } from '@/components/useClipActions'
import { Button, IconButton } from '@/components/ui'
import { formatSize } from '@/lib/format'
import { useApp } from '@/lib/store'

/** What can be done to the chosen clips. It takes its own line under the clips, so it never covers one. */
export function SelectionBar({ clips, total, actions, onAll, onClear, onDelete }: {
  clips: Clip[]
  /** How many clips are shown */
  total: number
  actions: ClipActions
  onAll: () => void
  onClear: () => void
  onDelete: () => void
}) {
  const { discord } = useApp()
  const here = clips.filter((clip) => !clip.fileMissing)
  const videos = here.filter((clip) => clip.kind !== 'screenshot')
  const starred = clips.every((clip) => clip.favourite)
  const bytes = here.reduce((sum, clip) => sum + clip.sizeBytes, 0)
  return (
    <div className="lib-chosen" role="toolbar" aria-label="Chosen clips">
      <IconButton label="Clear selection" icon={<X />} onClick={onClear} />
      <p role="status"><strong>{clips.length.toLocaleString()} selected</strong>{bytes > 0 && <span>{formatSize(bytes)}</span>}</p>
      <hr />
      <Button tone="quiet" aria-label={starred ? 'Remove from favourites' : 'Add to favourites'} data-tip={starred ? 'Remove from favourites' : 'Add to favourites'} icon={<Star weight={starred ? 'fill' : 'regular'} />} onClick={() => actions.favourite(clips, !starred)}>
        <span>Favourite</span>
      </Button>
      <Button tone="quiet" aria-label="Add to collection" data-tip="Add to collection" icon={<FolderSimplePlus />} onClick={() => actions.collect(clips)}><span>Collect</span></Button>
      {openServers(discord).length > 0 && (
        <Button tone="quiet" aria-label="Upload to Discord" data-tip="Upload to Discord" icon={<CloudArrowUp />} disabled={!here.length} onClick={() => actions.post(here)}><span>Upload</span></Button>
      )}
      <Button tone="quiet" aria-label="Copy files" data-tip="Copy the files, to paste them elsewhere" icon={<ClipboardText />} disabled={!here.length} onClick={() => actions.copy(here)}><span>Copy</span></Button>
      <Button tone="quiet" aria-label="Join into one video" data-tip={videos.length > 1 ? `Join ${videos.length} into one video, oldest first` : 'Choose two or more videos to join them'} icon={<FilmStrip />} disabled={videos.length < 2} onClick={() => actions.combine(videos)}><span>Join</span></Button>
      <Button tone="quiet" aria-label="Delete" data-tip="Delete" className="btn lib-chosen-delete" icon={<Trash />} onClick={onDelete}><span>Delete</span></Button>
      {clips.length < total && (
        <>
          <hr />
          <Button tone="quiet" className="btn lib-chosen-all" onClick={onAll}>Select all {total.toLocaleString()}</Button>
        </>
      )}
    </div>
  )
}
