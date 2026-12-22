// The pieces every section is made of.
import { useEffect, useId, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react'
import { ArrowCounterClockwise, Faders } from '@phosphor-icons/react'
import { useApp } from '@/lib/store'
import { entryOf, say, type ItemId, type SectionId } from './catalog'
import { useData, useDraft } from './data'
import { readNumber, type NumberRule } from './numbers'
import { insertToken, type Token } from './tokens'
import { inWords, isChanged } from './values'

/** One setting. Its words come from the catalog; `note` adds what is true right now. */
export function Setting({ id, wide = false, off, note, below, children }: {
  id: ItemId
  /** The control needs the full width, so it goes under the words */
  wide?: boolean
  /** Why it has no effect at the moment. Takes the place of the hint and switches the control off */
  off?: string | false | null
  note?: ReactNode
  below?: ReactNode
  children?: ReactNode
}) {
  const { about } = useData()
  const entry = entryOf(id)
  const hint = off || (entry.hint && say(entry.hint, about))
  const control = children && <fieldset disabled={!!off}>{children}</fieldset>
  return (
    <div className="set-item" data-setting={id} data-off={off ? '' : undefined}>
      <div className="row">
        <div className="row-text">
          <div className="set-title">
            <h3>{say(entry.title, about)}</h3>
            {entry.term && <span className="set-term">{entry.term}</span>}
            {entry.advanced && <span className="set-mark" role="img" aria-label="Advanced" data-tip="Advanced"><Faders /></span>}
            <Changed id={id} />
          </div>
          {(hint || note) && <div className="row-hint">{hint}{note && <span className="set-note">{note}</span>}</div>}
        </div>
        {!wide && control && <div className="row-control">{control}</div>}
      </div>
      {wide && <div className="set-below">{control}</div>}
      {below && <div className="set-below">{below}</div>}
    </div>
  )
}

/** Says that a value is not the usual one, and brings that back. */
function Changed({ id }: { id: ItemId }) {
  const { about, now, defaults, reset } = useData()
  const { title, keys = [] } = entryOf(id)
  const changed = keys.filter((key) => isChanged(now, defaults, key))
  if (!changed.length) return null
  const usual = changed.map((key) => inWords(defaults, key, about.platform)).join(', ')
  const onClick = (event: MouseEvent<HTMLButtonElement>): void => {
    // The button goes away, so the keyboard goes on at the control next to it.
    const item = event.currentTarget.closest('.set-item')
    reset(changed)
    item?.querySelector<HTMLElement>('fieldset :is(button, input, select)')?.focus({ preventScroll: true })
  }
  return (
    <button type="button" className="set-changed" aria-label={`${say(title, about)} was changed. Go back to ${usual}`} data-tip={`Go back to the default: ${usual}`} onClick={onClick}>
      <ArrowCounterClockwise />
      Changed
    </button>
  )
}

export function Panel({ title, children }: { title: string; children: ReactNode }) {
  const id = useId()
  return (
    <section className="set-panel" aria-labelledby={id}>
      <h2 id={id}>{title}</h2>
      <div className="group">{children}</div>
    </section>
  )
}

/** Names on the left, what is true on the right. */
export function Facts({ rows }: { rows: ([string, ReactNode] | null | false)[] }) {
  return (
    <dl className="set-facts">
      {rows.map((row) => row && <div key={row[0]}><dt>{row[0]}</dt><dd>{row[1]}</dd></div>)}
    </dl>
  )
}

/** Words that lead somewhere: another section, another page. */
export function Leap({ to, children }: { to: SectionId | 'scenes'; children: ReactNode }) {
  const { go } = useApp()
  return <button type="button" className="set-leap" onClick={() => (to === 'scenes' ? go('scenes') : go('settings', to))}>{children}</button>
}

/** A number typed by hand. It counts once the person is done with it; until then, or when it cannot be used, the old one does. */
export function NumberField({ label, value, step = 1, width = 64, onDraft, onChange, ...rule }: NumberRule & {
  label: string
  value: number
  step?: number
  width?: number
  /** Every usable value while typing */
  onDraft?: (value: number) => void
  onChange: (value: number) => void
}) {
  const [text, setText] = useState<string | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const helpId = useId()
  // Escape gives the old number back, and the blur that follows must not save the typed one.
  const givenUp = useRef(false)
  const shown = String(value)
  const edit = (next: string): void => {
    setText(next)
    setProblem(null)
    const read = readNumber(next, rule)
    if ('value' in read) onDraft?.(read.value)
  }
  const finish = (): void => {
    if (text === null || givenUp.current) return
    const read = readNumber(text, rule)
    if ('problem' in read) return setProblem(read.problem)
    setText(null)
    if (read.value !== value) onChange(read.value)
  }
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>): void => {
    if (event.key === 'Enter') finish()
    else if (event.key === 'Escape' && text !== null) {
      event.stopPropagation()
      givenUp.current = true
      setText(null)
      setProblem(null)
      onDraft?.(value)
      event.currentTarget.blur()
      givenUp.current = false
    } else if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
      event.preventDefault()
      const read = readNumber(text ?? shown, rule)
      const from = 'value' in read ? read.value : value
      edit(String(Math.min(rule.max, Math.max(rule.min, Number((from + (event.key === 'ArrowUp' ? step : -step)).toFixed(rule.digits ?? 0))))))
    }
  }
  return (
    <span className="set-number">
      <span className="set-number-line">
        <input
          className="input" inputMode="decimal" style={{ width }} aria-label={`${label}, in ${rule.unit}`} aria-invalid={!!problem} aria-describedby={helpId}
          value={text ?? shown} onChange={(event) => edit(event.target.value)} onFocus={(event) => event.target.select()} onBlur={finish} onKeyDown={onKeyDown}
        />
        {rule.unit}
      </span>
      <span className="set-problem" id={helpId} role="status">{problem}</span>
    </span>
  )
}

/** Text with parts that are filled in for every clip. Saved while typing, as long as it can be used. */
export function TokenField({ label, value, tokens, lines = false, maxLength, check = () => null, onChange, children }: {
  label: string
  value: string
  tokens: Token[]
  /** More than one line is allowed */
  lines?: boolean
  maxLength: number
  check?: (text: string) => string | null
  onChange: (text: string) => void
  /** The example, made from what is typed right now */
  children: (text: string) => ReactNode
}) {
  const [text, setText] = useDraft(value, (next: string) => void (check(next) === null && onChange(next)), 400)
  const field = useRef<HTMLInputElement & HTMLTextAreaElement>(null)
  const caret = useRef<number | null>(null)
  const helpId = useId()
  const problem = check(text)
  useEffect(() => {
    if (caret.current === null) return
    field.current?.focus()
    field.current?.setSelectionRange(caret.current, caret.current)
    caret.current = null
  }, [text])
  const insert = (token: string): void => {
    const { selectionStart, selectionEnd } = field.current!
    const next = insertToken(text, token, selectionStart ?? text.length, selectionEnd ?? text.length)
    if (next.text.length > maxLength) return
    caret.current = next.caret
    setText(next.text)
  }
  const shared = {
    ref: field, className: 'input', value: text, maxLength, spellCheck: false, 'aria-label': label, 'aria-invalid': !!problem, 'aria-describedby': helpId,
    onChange: (event: { target: { value: string } }) => setText(event.target.value),
  }
  return (
    <div className="set-tokens">
      {lines ? <textarea {...shared} rows={2} /> : <input {...shared} />}
      <div className="set-token-list">
        <span>Fill in</span>
        {tokens.map(({ token, label: name }) => (
          // Pressing it must not take the caret out of the text.
          <button key={token} type="button" onMouseDown={(event) => event.preventDefault()} onClick={() => insert(token)}>{name}</button>
        ))}
      </div>
      <div id={helpId} role="status">{problem ? <span className="set-problem">{problem}</span> : children(text)}</div>
    </div>
  )
}
