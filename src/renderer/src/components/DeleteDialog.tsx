import { useState } from 'react'
import { isProtected } from '@shared/clips'
import type { Clip } from '@shared/types'
import { placeNames } from '@/lib/format'
import { useApp } from '@/lib/store'
import { ClipSummary } from './ClipSummary'
import { Button, Checkbox, Dialog } from './ui'
import './DeleteDialog.css'

/** Asks before clips leave the library and the folder. Shown by the app itself; pages call deleteClips(). */
export function DeleteDialog({ clips }: { clips: Clip[] }) {
  const { info, settings, answerDelete } = useApp()
  const [quiet, setQuiet] = useState(false)
  const { trash } = placeNames(info.platform)
  const [only] = clips
  const one = clips.length === 1
  const noun = one ? (only!.kind === 'screenshot' ? 'screenshot' : 'clip') : 'clips'
  const kept = clips.filter(isProtected).length
  return (
    <Dialog
      title={one ? `Delete this ${noun}?` : `Delete ${clips.length} clips?`}
      onClose={() => void answerDelete(null)}
      actions={
        <>
          <Button data-autofocus="" onClick={() => void answerDelete(null)}>Cancel</Button>
          <Button tone="danger" onClick={() => void answerDelete({ quiet })}>{one ? `Delete ${noun}` : `Delete ${clips.length} clips`}</Button>
        </>
      }
    >
      <ClipSummary clips={clips} />
      <p>
        {settings.deleteForGood
          ? `The ${one ? 'file is' : 'files are'} also deleted from your clips folder. ${one ? 'It does' : 'They do'} not go to the ${trash}, so this cannot be undone later.`
          : `The ${one ? 'file is' : 'files are'} also removed from your clips folder and ${one ? 'goes' : 'go'} to the ${trash}.`}
        {clips.some((clip) => clip.upload.state === 'uploaded') && ' What is already on Discord stays there.'}
      </p>
      {kept > 0 && (
        <p className="delete-kept">
          {one ? 'This one is a favourite or in a collection.' : `${kept} of them ${kept === 1 ? 'is a favourite or in a collection' : 'are favourites or in collections'}.`}
        </p>
      )}
      <Checkbox label="Don’t show this again for 24 hours" checked={quiet} onChange={setQuiet} />
    </Dialog>
  )
}
