// Small parts that the panels of this page share.
import { useEffect, useId, useRef, useState, type KeyboardEvent, type MouseEvent, type PointerEvent, type ReactNode } from 'react'
import { ArrowCounterClockwise, CaretRight, DotsThree } from '@phosphor-icons/react'
import { IconButton } from '@/components/ui'
import { keyCaps } from '@/lib/format'
import { useApp } from '@/lib/store'

/** "⌥↑" or "Alt+↑", for tooltips and menus */
export function useKeyText(): (accelerator: string) => string {
  const { info } = useApp()
  return (accelerator) =>
    keyCaps(accelerator, info.platform).join(info.platform === 'darwin' ? '' : '+').replace('Up', '↑').replace('Down', '↓').replace('Backspace', '⌫')
}

export function Panel({ area, title, actions, children }: { area: string; title: string; actions?: ReactNode; children: ReactNode }) {
  const id = useId()
  return (
    <section className="scenes-panel" data-area={area} aria-labelledby={id}>
      <header>
        <h2 id={id}>{title}</h2>
        {actions}
      </header>
      {children}
    </section>
  )
}

/* ---------- A list that can be put in order ---------- */

export interface ListRow {
  id: string
  name: string
  /** Read aloud instead of the name alone */
  label: string
  icon: ReactNode
  tip?: string
  /** Drawn quietly, because it is not in the picture */
  off?: boolean
  /** Buttons and signs at the right end. Only the chosen row can be reached with Tab; arrow keys go to the others */
  end?: (tabIndex: number) => ReactNode
}

const DRAG_START = 4

export function RowList({ label, rows, chosenId, renamingId, chooseWithArrows, moreButton, onChoose, onRename, onRenaming, onMove, onRemove, onMenu }: {
  label: string
  rows: ListRow[]
  chosenId: string | null
  renamingId: string | null
  /** Otherwise arrow keys only move the focus, and Enter chooses */
  chooseWithArrows: boolean
  /** Opens the menu of a row, for people who do not know about right-clicking */
  moreButton?: boolean
  onChoose: (id: string) => void
  onRename: (id: string, name: string) => void
  onRenaming: (id: string | null) => void
  onMove: (id: string, to: number) => void
  /** Answers whether the row is gone */
  onRemove: (id: string) => boolean
  onMenu: (event: MouseEvent, id: string) => void
}) {
  const list = useRef<HTMLUListElement>(null)
  const press = useRef<{ id: string; startY: number } | null>(null)
  /** slot = the gap the dragged row would drop into, counted from the top */
  const [drag, setDrag] = useState<{ id: string; slot: number } | null>(null)
  const refocus = useRef<string | null>(null)
  const tabbable = rows.some((row) => row.id === chosenId) ? chosenId : rows[0]?.id

  const focusRow = (id: string | undefined): void => list.current?.querySelector<HTMLElement>(`[data-row="${id}"] .scenes-row-pick`)?.focus()
  useEffect(() => {
    if (refocus.current) focusRow(refocus.current)
    refocus.current = null
  })
  useEffect(() => {
    void list.current?.querySelector('[data-chosen="true"]')?.scrollIntoView({ block: 'nearest' })
  }, [chosenId, rows.length])

  const cancel = (): void => {
    press.current = null
    setDrag(null)
  }
  const onPointerDown = (event: PointerEvent, id: string): void => {
    if (event.button === 0 && !(event.target as HTMLElement).closest('.btn, input')) press.current = { id, startY: event.clientY }
  }
  const onPointerMove = (event: PointerEvent): void => {
    if (!press.current || (!drag && Math.abs(event.clientY - press.current.startY) < DRAG_START)) return
    event.currentTarget.setPointerCapture(event.pointerId)
    const { top, bottom } = list.current!.getBoundingClientRect()
    if (event.clientY < top || event.clientY > bottom) list.current!.scrollBy(0, event.clientY < top ? -8 : 8)
    const middles = [...list.current!.children].map((row) => {
      const box = row.getBoundingClientRect()
      return box.top + box.height / 2
    })
    setDrag({ id: press.current.id, slot: middles.filter((middle) => middle < event.clientY).length })
  }
  const onPointerUp = (): void => {
    if (drag) {
      const from = rows.findIndex((row) => row.id === drag.id)
      onMove(drag.id, drag.slot > from ? drag.slot - 1 : drag.slot)
    }
    cancel()
  }

  const onKeyDown = (event: KeyboardEvent, id: string, index: number): void => {
    const { key } = event
    const target = { ArrowUp: index - 1, ArrowDown: index + 1, Home: 0, End: rows.length - 1 }[key]
    if (target !== undefined) {
      const other = rows[target]
      if (other && event.altKey) {
        refocus.current = id
        onMove(id, target)
      } else if (other) {
        if (chooseWithArrows) onChoose(other.id)
        focusRow(other.id)
      }
    } else if (key === 'F2' || (key === 'Enter' && id === chosenId)) onRenaming(id)
    else if (key === 'Delete' || key === 'Backspace') {
      if (onRemove(id)) refocus.current = (rows[index + 1] ?? rows[index - 1])?.id ?? null
    } else if (key === 'Escape' && drag) cancel()
    else return
    event.preventDefault()
    event.stopPropagation()
  }

  return (
    <ul className="scenes-rows" ref={list} data-dragging={drag !== null} aria-label={label}>
      {rows.map(({ id, name, label: spoken, icon, tip, off, end }, index) => {
        const tabIndex = id === tabbable ? 0 : -1
        return (
          <li
            key={id} data-row={id} data-chosen={id === chosenId} data-off={off || undefined} data-moving={drag?.id === id || undefined}
            data-drop={drag?.slot === index ? 'above' : index === rows.length - 1 && drag?.slot === rows.length ? 'below' : undefined}
            onPointerDown={(event) => onPointerDown(event, id)} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={cancel}
            onContextMenu={(event) => onMenu(event, id)}
          >
            {id === renamingId ? (
              <>
                <span className="scenes-row-icon">{icon}</span>
                <NameInput
                  name={name}
                  onDone={(next, byKey) => {
                    if (byKey) refocus.current = id
                    onRenaming(null)
                    if (next) onRename(id, next)
                  }}
                />
              </>
            ) : (
              <>
                <button
                  type="button" className="scenes-row-pick" tabIndex={tabIndex} aria-current={id === chosenId || undefined} aria-label={spoken} data-tip={tip}
                  onClick={() => onChoose(id)} onDoubleClick={() => onRenaming(id)} onKeyDown={(event) => onKeyDown(event, id, index)}
                >
                  <span className="scenes-row-icon">{icon}</span>
                  <span className="scenes-row-name">{name}</span>
                </button>
                {moreButton && <IconButton className="btn scenes-row-more" tabIndex={tabIndex} label={`More for ${name}`} data-tip="More" icon={<DotsThree weight="bold" />} aria-haspopup="menu" onClick={(event) => onMenu(event, id)} />}
                {end?.(tabIndex)}
              </>
            )}
          </li>
        )
      })}
    </ul>
  )
}

/** Enter or clicking away saves, Escape puts the old name back. An empty name is never saved. */
function NameInput({ name, onDone }: { name: string; onDone: (name: string | null, byKey: boolean) => void }) {
  const [draft, setDraft] = useState(name)
  const field = useRef<HTMLInputElement>(null)
  const finished = useRef(false)
  useEffect(() => {
    field.current!.focus()
    field.current!.select()
  }, [])
  const finish = (save: boolean, byKey: boolean): void => {
    if (finished.current) return
    finished.current = true
    const next = draft.trim()
    onDone(save && next && next !== name ? next : null, byKey)
  }
  return (
    <input
      ref={field} className="input scenes-row-input" aria-label={`New name for ${name}`} maxLength={60} value={draft} spellCheck={false}
      onChange={(event) => setDraft(event.target.value)} onBlur={() => finish(true, false)}
      onKeyDown={(event) => {
        event.stopPropagation()
        if (event.key === 'Enter' || event.key === 'Escape') finish(event.key === 'Enter', true)
      }}
    />
  )
}

/* ---------- Things to choose from, each with a line that explains it ---------- */

export interface Choice {
  key: string
  icon: ReactNode
  title: string
  about?: string
  disabled?: boolean
  onChoose: () => void
}

export function Choices({ choices }: { choices: Choice[] }) {
  const list = useRef<HTMLUListElement>(null)
  const names = choices.map(({ key }) => key).join()
  const first = choices.find(({ disabled }) => !disabled)
  useEffect(() => list.current!.querySelector<HTMLElement>('button:not(:disabled)')?.focus({ preventScroll: true }), [names])
  const onKeyDown = (event: KeyboardEvent): void => {
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key]
    if (!step) return
    event.preventDefault()
    const buttons = [...list.current!.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')]
    buttons.at((buttons.indexOf(document.activeElement as HTMLButtonElement) + step) % buttons.length)?.focus()
  }
  return (
    <ul className="scenes-choices" ref={list} onKeyDown={onKeyDown}>
      {choices.map(({ key, icon, title, about, disabled, onChoose }) => (
        <li key={key}>
          <button type="button" disabled={disabled} data-autofocus={key === first?.key ? '' : undefined} onClick={onChoose}>
            {icon}
            <strong>{title}</strong>
            {about && <span>{about}</span>}
          </button>
        </li>
      ))}
    </ul>
  )
}

/* ---------- Fields ---------- */

/** One line of a panel: its name on the left, the control on the right. Controls bring their own spoken name. */
export function Field({ label, value, children }: { label: string; value?: string; children: ReactNode }) {
  return (
    <div className="scenes-field">
      <span className="scenes-field-label" aria-hidden="true">{label}</span>
      {children}
      {value !== undefined && <span className="scenes-field-value">{value}</span>}
    </div>
  )
}

/** A control that needs the full width, with its name above it if that is not clear from the group. */
export function WideField({ label, children }: { label?: string; children: ReactNode }) {
  return (
    <div className="scenes-field" data-wide="">
      {label && <span className="scenes-field-label" aria-hidden="true">{label}</span>}
      {children}
    </div>
  )
}

/** So that typing replaces the value. Letting go of the mouse would otherwise undo the selection again. */
const selectAll = (event: { currentTarget: HTMLInputElement }): void => event.currentTarget.select()

/** Changes count when the person is done typing; the arrow keys step at once. */
export function NumberField({ label, sign, unit, value, min, max, disabled, onChange }: {
  /** Read aloud */
  label: string
  /** Drawn inside the box */
  sign: string
  unit?: string
  value: number
  min: number
  max: number
  disabled?: boolean
  onChange: (value: number) => void
}) {
  const [draft, setDraft] = useState<string | null>(null)
  const change = (next: number): void => {
    const allowed = Math.min(max, Math.max(min, Math.round(next)))
    if (allowed !== value) onChange(allowed)
  }
  const commit = (): void => {
    const typed = draft?.trim() ? Number(draft.replace(',', '.')) : NaN
    if (Number.isFinite(typed)) change(typed)
    setDraft(null)
  }
  return (
    <label className="scenes-number" data-disabled={disabled || undefined}>
      <span aria-hidden="true">{sign}</span>
      <input
        type="text" inputMode="numeric" aria-label={label} disabled={disabled} value={draft ?? String(value)}
        onFocus={selectAll} onMouseUp={draft === null ? selectAll : undefined} onChange={(event) => setDraft(event.target.value)} onBlur={commit}
        onKeyDown={(event) => {
          const step = { ArrowUp: 1, ArrowDown: -1 }[event.key]
          if (event.key === 'Enter') commit()
          else if (event.key === 'Escape') setDraft(null)
          else if (step) {
            event.preventDefault()
            setDraft(null)
            change(value + step * (event.shiftKey ? 10 : 1))
          }
        }}
      />
      {unit && <span aria-hidden="true">{unit}</span>}
    </label>
  )
}

/** A colour in any of the ways people know: a swatch to click, or its code to type. */
export function ColorField({ label, value, onChange }: { label: string; value: string; onChange: (color: string) => void }) {
  const [draft, setDraft] = useState<string | null>(null)
  const commit = (): void => {
    const typed = draft?.trim().replace(/^#?/, '#').toUpperCase()
    if (typed && /^#[0-9A-F]{6}$/.test(typed)) onChange(typed)
    setDraft(null)
  }
  return (
    <span className="scenes-color">
      <input type="color" aria-label={label} value={value} onChange={(event) => onChange(event.target.value.toUpperCase())} />
      <input
        className="input" type="text" aria-label={`${label}, as a code`} maxLength={7} spellCheck={false} value={draft ?? value.toUpperCase()}
        onFocus={selectAll} onMouseUp={draft === null ? selectAll : undefined} onChange={(event) => setDraft(event.target.value)} onBlur={commit}
        onKeyDown={(event) => event.key === 'Enter' && commit()}
      />
    </span>
  )
}

/** A list of devices or windows. A choice that has gone away stays visible instead of silently changing. */
export function Picker({ label, value, choices, missing = 'Not available', onChange }: {
  label: string
  value: string
  choices: { id: string; label: string }[]
  /** Shown when the current value is not among the choices */
  missing?: string
  onChange: (id: string) => void
}) {
  const known = choices.some((choice) => choice.id === value)
  return (
    <select aria-label={label} className="select" value={value} data-missing={!known || undefined} onChange={(event) => onChange(event.target.value)}>
      {!known && <option value={value} disabled>{missing}</option>}
      {choices.map((choice) => <option key={choice.id} value={choice.id}>{choice.label}</option>)}
    </select>
  )
}

/** Which groups are open. Kept while the app is open, so it stays the same from layer to layer. */
const open = new Map<string, boolean>()

export function Group({ title, startsOpen = false, onReset, children }: {
  title: string
  startsOpen?: boolean
  /** Null while there is nothing to reset */
  onReset?: (() => void) | null
  children: ReactNode
}) {
  const [isOpen, setOpen] = useState(open.get(title) ?? startsOpen)
  const id = useId()
  const toggle = (): void => {
    open.set(title, !isOpen)
    setOpen(!isOpen)
  }
  return (
    <section className="scenes-group">
      <header>
        <h3><button type="button" aria-expanded={isOpen} aria-controls={id} onClick={toggle}><CaretRight weight="bold" />{title}</button></h3>
        {onReset && <IconButton label={`Reset ${title.toLowerCase()}`} icon={<ArrowCounterClockwise />} onClick={onReset} />}
      </header>
      <div id={id} hidden={!isOpen}>{children}</div>
    </section>
  )
}
