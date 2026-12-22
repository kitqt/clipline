import type { Clip } from '@shared/types'
import { formatSize } from '@/lib/format'
import { ClipPicture } from './ClipPicture'
import './ClipSummary.css'

const SHOWN = 4

/** Which clips a question is about, in a dialog */
export function ClipSummary({ clips }: { clips: Clip[] }) {
  return (
    <div className="clip-summary">
      <div className="clip-summary-pictures" data-count={Math.min(clips.length, SHOWN)}>
        {clips.slice(0, SHOWN).map((clip) => <ClipPicture key={clip.id} clip={clip} />)}
      </div>
      <div>
        <div className="clip-summary-name">{clips.length === 1 ? clips[0]!.title : `${clips.length.toLocaleString()} clips`}</div>
        <div className="clip-summary-size">{formatSize(clips.reduce((sum, clip) => sum + clip.sizeBytes, 0))}</div>
      </div>
    </div>
  )
}
