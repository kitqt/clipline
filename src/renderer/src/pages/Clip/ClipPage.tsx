// One clip on its own: the player or, in 'edit' mode, the editor. It covers the whole page.
import { useRef, type MouseEvent, type RefObject } from 'react'
import type { Clip } from '@shared/types'
import { useApp } from '@/lib/store'
import { EditView } from './EditView'
import { WatchView } from './WatchView'
import './clip.css'
import './editor.css'

export interface ClipPageProps {
  clip: Clip
  previousId: string | null
  nextId: string | null
  onBack: () => void
}

export function ClipPage(props: ClipPageProps) {
  const { clip } = props
  const { clipMode } = useApp()
  const root = useRef<HTMLDivElement>(null)
  const editing = clipMode === 'edit' && clip.kind !== 'screenshot' && !clip.fileMissing && clip.durationMs > 0
  const key = `${clip.id} ${editing}`
  // Going from the player to the editor and back stays at the same moment. It is read while the old view is still there.
  const place = useRef<() => number>(() => 0)
  const shown = useRef({ key, id: clip.id, startMs: 0 })
  if (shown.current.key !== key) shown.current = { key, id: clip.id, startMs: shown.current.id === clip.id ? place.current() : 0 }

  // Clicked buttons do not keep the focus, so Space goes on meaning play and pause.
  const keepFocus = (event: MouseEvent): void => {
    const target = event.target as Element
    if (!root.current!.contains(target) || !target.closest('button')) return
    event.preventDefault()
    root.current!.focus({ preventScroll: true })
  }
  const View = editing ? EditView : WatchView
  return (
    <div className="clip-page" ref={root} tabIndex={-1} role="region" aria-label={clip.title} onMouseDown={keepFocus}>
      <View key={key} {...props} startMs={shown.current.startMs} place={place} />
    </div>
  )
}

export interface ViewProps extends ClipPageProps {
  startMs: number
  /** Holds a function that tells where the player is */
  place: RefObject<() => number>
}
