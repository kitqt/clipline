// What stands in for the picture when there is none.
import type { ReactNode } from 'react'
import type { Clip } from '@shared/types'
import { Button } from '@/components/ui'
import type { ClipActions } from '@/components/useClipActions'
import { mediaUrl } from '@/lib/api'

function Message({ title, children, actions }: { title: string; children: ReactNode; actions: ReactNode }) {
  return (
    <div className="clip-message" role="alert">
      <h2>{title}</h2>
      {children}
      <div className="clip-message-actions">{actions}</div>
    </div>
  )
}

export function Missing({ clip, actions, onRemove }: { clip: Clip; actions: ClipActions; onRemove: () => void }) {
  return (
    <div className="clip-screen">
      {clip.hasThumbnail && <img src={mediaUrl('thumb', clip.id)} alt="" />}
      <Message
        title="The file for this clip is gone"
        actions={
          <>
            <Button tone="primary" onClick={() => actions.locate(clip)}>Find the file…</Button>
            <Button onClick={onRemove}>Remove from library</Button>
          </>
        }
      >
        <p>It was deleted, renamed or moved to another folder. If you know where it is now, show Clipline the way.</p>
        <p className="clip-path">It was at {clip.filePath}</p>
      </Message>
    </div>
  )
}

export function Unplayable({ clip, actions, onRetry }: { clip: Clip; actions: ClipActions; onRetry: () => void }) {
  const hevc = clip.codec === 'hevc'
  return (
    <Message
      title={hevc ? 'This computer can’t show this clip here' : 'This clip can’t be played'}
      actions={
        <>
          <Button tone="primary" onClick={() => actions.openFile(clip)}>Open in another app</Button>
          <Button onClick={onRetry}>Try again</Button>
        </>
      }
    >
      <p>
        {hevc
          ? 'It is saved as HEVC, which not every computer can play inside Clipline. The file itself is fine, and another video player may open it.'
          : 'The file may be damaged, or another program may be using it. Another video player may still be able to open it.'}
      </p>
    </Message>
  )
}
