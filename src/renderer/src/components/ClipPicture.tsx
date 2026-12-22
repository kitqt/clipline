import { useState, type ReactNode } from 'react'
import { FilmSlate } from '@phosphor-icons/react'
import type { Clip } from '@shared/types'
import { mediaUrl } from '@/lib/api'
import { formatDuration } from '@/lib/format'
import './ClipPicture.css'

/** A clip as a picture: one frame, how long it is and, while it uploads, how far along it is. `children` lie on top. */
export function ClipPicture({ clip, children }: { clip: Clip; children?: ReactNode }) {
  const [broken, setBroken] = useState(false)
  const { state, progress } = clip.upload
  return (
    <span className="clip-picture" data-missing={clip.fileMissing || undefined}>
      {clip.hasThumbnail && !broken ? (
        <img src={mediaUrl('thumb', clip.id)} alt="" decoding="async" draggable={false} onError={() => setBroken(true)} />
      ) : (
        <FilmSlate size={24} />
      )}
      {children}
      {clip.durationMs > 0 && <span className="clip-duration">{formatDuration(clip.durationMs)}</span>}
      {state === 'uploading' && <span className="clip-progress" style={{ transform: `scaleX(${progress})` }} />}
    </span>
  )
}
