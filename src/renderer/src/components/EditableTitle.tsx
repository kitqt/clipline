import { PencilSimple } from '@phosphor-icons/react'
import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import './EditableTitle.css'

/** A text field in place of a name. Enter or clicking away saves, Escape puts the old name back. */
export function TitleField({ title, label = 'Clip title', placeholder, maxLength = 120, onDone }: {
  title: string
  label?: string
  placeholder?: string
  maxLength?: number
  /** Null when nothing changed */
  onDone: (title: string | null) => void
}) {
  const [draft, setDraft] = useState(title)
  const ref = useRef<HTMLInputElement>(null)
  /** Taking the field away also makes it lose focus, which must not count as an answer of its own */
  const answered = useRef(false)
  useEffect(() => {
    ref.current?.focus()
    ref.current?.select()
  }, [])
  const answer = (next: string | null): void => {
    if (answered.current) return
    answered.current = true
    onDone(next)
  }
  const save = (): void => {
    const next = draft.trim()
    answer(next && next !== title ? next : null)
  }
  const onKeyDown = (event: KeyboardEvent): void => {
    event.stopPropagation()
    // While an accented or Asian character is being composed, Enter only finishes that character.
    if (event.nativeEvent.isComposing) return
    if (event.key === 'Enter') save()
    if (event.key === 'Escape') answer(null)
  }
  return (
    <input
      className="input title-field" aria-label={label} placeholder={placeholder} ref={ref} maxLength={maxLength} value={draft} spellCheck={false}
      onChange={(event) => setDraft(event.target.value)} onBlur={save} onKeyDown={onKeyDown}
    />
  )
}

/** The title of an open clip, which can be changed where it stands. */
export function EditableTitle({ title, onRename }: { title: string; onRename: (title: string) => void }) {
  const [editing, setEditing] = useState(false)
  const done = (next: string | null): void => {
    setEditing(false)
    if (next) onRename(next)
  }
  return (
    <h1 className="title-edit">
      {editing ? (
        <TitleField title={title} onDone={done} />
      ) : (
        <button type="button" data-tip="Rename" aria-label={`Rename ${title}`} onClick={() => setEditing(true)}>
          <span>{title}</span>
          <PencilSimple size={14} />
        </button>
      )}
    </h1>
  )
}
