// Files going out of the window and coming in.
//
// The system takes over once a tile is dragged, so that it can be dropped into Discord, a folder or a video editor. When it
// is dropped on this window instead, it comes back as ordinary files, just like something from Finder or Explorer. So every
// drop is told apart by the paths of its files: those of clips we already have are only put into the collection they were
// dropped on, and everything else is brought in first.
import { useEffect, useRef, useState, type DragEvent } from 'react'
import type { Clip } from '@shared/types'
import { call, pathOf } from '@/lib/api'
import { useApp } from '@/lib/store'
import { sortDropped } from './dropped'

const videos = (count: number): string => (count === 1 ? '1 video' : `${count} videos`)
const alreadyHere = (count: number): string => (count === 1 ? 'That video is already in your library.' : 'Those videos are already in your library.')
const hasFiles = (event: DragEvent): boolean => event.dataTransfer.types.includes('Files')

/** `collectionId`: the collection being looked at, which is where files dropped on the clips go as well. */
export function useDrops({ collectionId, onAdded }: { collectionId: string | null; onAdded: (clips: Clip[]) => void }) {
  const { clips, collections, attempt, toast } = useApp()
  const [importing, setImporting] = useState(false)
  /** Something is being dragged over the page. Our own clips have nowhere to go but the collections */
  const [over, setOver] = useState<'own' | 'files' | null>(null)
  const dragged = useRef(false)

  // The system does not say when a drag ends. The pointer moving freely again, or another window taking over, does.
  useEffect(() => {
    const end = (): void => {
      dragged.current = false
      setOver(null)
    }
    const onMove = ({ buttons }: PointerEvent): void => {
      if (dragged.current && !buttons) end()
    }
    document.addEventListener('pointermove', onMove)
    window.addEventListener('blur', end)
    return () => {
      document.removeEventListener('pointermove', onMove)
      window.removeEventListener('blur', end)
    }
  }, [])

  const nameOf = (id: string): string => collections.find((collection) => collection.id === id)?.name ?? ''

  /** Null = ask which ones */
  const bringIn = async (paths: string[] | null, into: string | null): Promise<void> => {
    const before = new Set(clips.map(({ id }) => id))
    setImporting(true)
    const answer = await attempt(() => call('library:import', paths))
    // One bad file is reported as a failure, although the others were added. Those still go where they belong.
    const added = answer ?? (await call('library:list', {}).catch(() => [])).filter((clip) => clip.kind === 'import' && !before.has(clip.id))
    setImporting(false)
    if (!added.length) {
      if (!answer) return
      // An empty answer without paths means that the person changed their mind.
      if (paths) toast({ tone: 'info', message: alreadyHere(paths.length) })
      return
    }
    if (into) await attempt(() => call('collections:put', into, added.map(({ id }) => id), true))
    toast({ tone: 'success', message: `${videos(added.length)} added${into ? ` to “${nameOf(into)}”` : ' to your library'}.`, clipId: added.length === 1 ? added[0]!.id : undefined })
    onAdded(added)
  }

  const rescan = async (): Promise<void> => {
    setImporting(true)
    const count = await attempt(() => call('library:rescan'))
    setImporting(false)
    if (count !== undefined) toast({ tone: count ? 'success' : 'info', message: count ? `${videos(count)} found in your clips folder and added.` : 'Nothing new in your clips folder.' })
  }

  const drop = (event: DragEvent, target: string | null): void => {
    event.preventDefault()
    event.stopPropagation()
    setOver(null)
    const own = dragged.current
    dragged.current = false
    const { known, foreign } = sortDropped([...event.dataTransfer.files].map(pathOf).filter(Boolean), clips)
    if (target && known.length) {
      void attempt(async () => {
        await call('collections:put', target, known, true)
        toast({ tone: 'success', message: `${known.length === 1 ? 'Clip' : `${known.length} clips`} added to “${nameOf(target)}”.` })
      })
    }
    if (foreign.length) void bringIn(foreign, target)
    else if (!known.length) toast({ tone: 'warning', message: 'That cannot be added. Drop video files from a folder on your computer.' })
    else if (!target && !own) toast({ tone: 'info', message: alreadyHere(known.length) })
  }

  return {
    importing,
    over,
    bringIn: (paths: string[] | null) => void bringIn(paths, collectionId),
    rescan: () => void rescan(),
    /** Call from a dragstart event */
    dragOut: (event: DragEvent, chosen: Clip[]): void => {
      event.preventDefault()
      const here = chosen.filter((clip) => !clip.fileMissing)
      if (!here.length) return
      dragged.current = true
      void attempt(() => call('library:dragFiles', here.map(({ id }) => id)))
    },
    /** For the whole page, so that a file dropped anywhere is taken in */
    page: {
      onDragOver: (event: DragEvent): void => {
        if (!hasFiles(event)) return
        event.preventDefault()
        event.dataTransfer.dropEffect = dragged.current ? 'none' : 'copy'
        setOver(dragged.current ? 'own' : 'files')
      },
      onDragLeave: (event: DragEvent): void => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOver(null)
      },
      onDrop: (event: DragEvent): void => drop(event, dragged.current ? null : collectionId),
    },
    /** For a collection in the list */
    dropOn: (id: string) => ({
      onDragOver: (event: DragEvent): void => {
        if (!hasFiles(event)) return
        event.preventDefault()
        event.stopPropagation()
        event.dataTransfer.dropEffect = 'copy'
        setOver(dragged.current ? 'own' : 'files')
      },
      onDrop: (event: DragEvent): void => drop(event, id),
    }),
  }
}

export type Drops = ReturnType<typeof useDrops>
