import { useState, type FormEvent } from 'react'
import { Plus } from '@phosphor-icons/react'
import type { Clip } from '@shared/types'
import { call } from '@/lib/api'
import { useApp } from '@/lib/store'
import { Button, Checkbox, Dialog } from './ui'
import './CollectionPicker.css'

/** Puts clips into collections, takes them out again, or starts a new collection with them. Every tick counts at once. */
export function CollectionPicker({ clips: chosen, onClose }: { clips: Clip[]; onClose: () => void }) {
  const { collections, clips: all, attempt } = useApp()
  const [name, setName] = useState('')
  const ids = chosen.map((clip) => clip.id)
  // The chosen clips as they are now, so that a tick shows what it did.
  const clips = all.filter((clip) => ids.includes(clip.id))
  const put = (id: string, included: boolean): void => void attempt(() => call('collections:put', id, ids, included))
  const create = (event: FormEvent): void => {
    event.preventDefault()
    void attempt(async () => {
      const made = await call('collections:create', name)
      await call('collections:put', made.id, ids, true)
      setName('')
    })
  }
  return (
    <Dialog title={clips.length === 1 ? 'Add to collection' : `Add ${clips.length} clips to a collection`} onClose={onClose} actions={<Button tone="primary" onClick={onClose}>Done</Button>}>
      {collections.length > 0 && (
        <ul className="pick-list">
          {collections.map((collection) => {
            const inside = clips.filter((clip) => clip.collectionIds.includes(collection.id)).length
            return (
              <li key={collection.id}>
                <Checkbox label={collection.name} checked={inside > 0 && inside === clips.length} mixed={inside > 0} onChange={(on) => put(collection.id, on)} />
              </li>
            )
          })}
        </ul>
      )}
      <form className="pick-new" onSubmit={create}>
        <input className="input" data-autofocus={collections.length ? undefined : ''} aria-label="Name of a new collection" placeholder="New collection" maxLength={60} value={name} onChange={(event) => setName(event.target.value)} />
        <Button type="submit" icon={<Plus />} disabled={!name.trim()}>Create</Button>
      </form>
    </Dialog>
  )
}
