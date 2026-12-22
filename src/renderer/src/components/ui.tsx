// Shared building blocks. Use these before writing new controls so every page behaves the same.
import { useEffect, useId, useRef, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode } from 'react'
import {
  ArrowFatUp, CaretUp, CheckCircle, CloudArrowUp, Command, Info, MagnifyingGlass, Option, Warning, WarningOctagon, X, type Icon,
} from '@phosphor-icons/react'
import type { Clip } from '@shared/types'
import { useCover } from '@/lib/covers'
import { keyCaps } from '@/lib/format'
import { useApp } from '@/lib/store'
import './ui.css'

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  tone?: 'default' | 'primary' | 'danger' | 'quiet'
  size?: 'm' | 'l'
  icon?: ReactNode
}

export function Button({ tone = 'default', size = 'm', icon, children, ...rest }: ButtonProps) {
  return (
    <button type="button" className="btn" data-tone={tone} data-size={size} {...rest}>
      {icon}
      {children}
    </button>
  )
}

/** A button with only an icon. The label is read aloud and shown as a tooltip. */
export function IconButton({ label, icon, tone = 'quiet', ...rest }: Omit<ButtonProps, 'children' | 'size'> & { label: string }) {
  return (
    <button type="button" className="btn" data-tone={tone} data-icon-only="" aria-label={label} data-tip={label} {...rest}>
      {icon}
    </button>
  )
}

export function Switch({ checked, onChange, label, disabled }: { checked: boolean; onChange: (on: boolean) => void; label: string; disabled?: boolean }) {
  return (
    <button type="button" role="switch" className="switch" aria-checked={checked} aria-label={label} disabled={disabled} onClick={() => onChange(!checked)} />
  )
}

export function Checkbox({ label, checked, mixed = false, onChange, ...rest }: {
  label: ReactNode
  checked: boolean
  /** Some of what it stands for is chosen, but not all */
  mixed?: boolean
  onChange: (on: boolean) => void
} & Omit<InputHTMLAttributes<HTMLInputElement>, 'onChange' | 'checked' | 'type'>) {
  return (
    <label className="check">
      <input
        {...rest} type="checkbox" checked={checked} onChange={(event) => onChange(event.target.checked)}
        ref={(input) => void (input && (input.indeterminate = mixed && !checked))}
      />
      {label}
    </label>
  )
}

/** Volume, strength and the like. */
export function Slider({ label, value, min, max, step = 1, disabled, onChange }: {
  label: string
  value: number
  min: number
  max: number
  step?: number
  disabled?: boolean
  onChange: (value: number) => void
}) {
  return (
    <input
      className="slider" type="range" aria-label={label} min={min} max={max} step={step} value={value} disabled={disabled}
      onChange={(event) => onChange(Number(event.target.value))}
    />
  )
}

export function Select<T extends string | number>({ label, value, options, disabled, onChange }: {
  label: string
  value: T
  options: { value: T; label: string }[]
  disabled?: boolean
  onChange: (value: T) => void
}) {
  return (
    <select
      className="select" aria-label={label} value={String(value)} disabled={disabled}
      onChange={(event) => {
        const chosen = options.find((option) => String(option.value) === event.target.value)
        if (chosen) onChange(chosen.value)
      }}
    >
      {options.map((option) => <option key={option.value} value={String(option.value)}>{option.label}</option>)}
    </select>
  )
}

/** `data-search` lets Ctrl or Command + F find it. */
export function SearchField({ label, value, onChange }: { label: string; value: string; onChange: (text: string) => void }) {
  return (
    <div className="search" role="search">
      <MagnifyingGlass />
      <input
        className="input" type="search" data-search="" aria-label={label} placeholder={label} value={value} spellCheck={false}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => event.key === 'Escape' && value && (event.stopPropagation(), onChange(''))}
      />
      {value && <IconButton label="Clear" icon={<X />} onClick={() => onChange('')} />}
    </div>
  )
}

export function Progress({ value, label }: { value: number; label: string }) {
  return (
    <div className="progress" role="progressbar" aria-label={label} aria-valuenow={Math.round(value * 100)}>
      <div style={{ transform: `scaleX(${value})` }} />
    </div>
  )
}

/** The title of a page, and what can be done to the page as a whole at its right end. */
export function PageHead({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <header className="page-head">
      <h1>{title}</h1>
      {children}
    </header>
  )
}

/** One setting: title and hint on the left, control on the right. */
export function Row({ title, hint, children }: { title: string; hint?: ReactNode; children?: ReactNode }) {
  return (
    <div className="row">
      <div className="row-text">
        <h3>{title}</h3>
        {hint && <div className="row-hint">{hint}</div>}
      </div>
      {children && <div className="row-control">{children}</div>}
    </div>
  )
}

/** A setting that needs the full width: title above, control below. */
export function Block({ title, hint, children }: { title: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <div className="block">
      <h3>{title}</h3>
      {hint && <div className="row-hint">{hint}</div>}
      <div className="block-control">{children}</div>
    </div>
  )
}

export function Segmented<T extends string | number>({ value, options, onChange, label }: { value: T; options: { value: T; label: string }[]; onChange: (value: T) => void; label: string }) {
  return (
    <div className="segmented" role="radiogroup" aria-label={label}>
      {options.map((option) => (
        <button key={option.value} type="button" role="radio" aria-checked={option.value === value} onClick={() => onChange(option.value)}>
          {option.label}
        </button>
      ))}
    </div>
  )
}

/** Drawn, because fonts put these signs at different heights. */
const MAC_SIGNS: Record<string, [Icon, string]> = { '⌘': [Command, 'Command'], '⌥': [Option, 'Option'], '⌃': [CaretUp, 'Control'], '⇧': [ArrowFatUp, 'Shift'] }

export function KeyCaps({ accelerator }: { accelerator: string }) {
  const { info } = useApp()
  const caps = keyCaps(accelerator, info.platform)
  return (
    <span className="keycaps" role="img" aria-label={caps.map((cap) => MAC_SIGNS[cap]?.[1] ?? cap).join(' ')}>
      {caps.map((cap) => {
        const Sign = MAC_SIGNS[cap]?.[0]
        return <kbd key={cap}>{Sign ? <Sign size={12} weight="bold" /> : cap}</kbd>
      })}
    </span>
  )
}

/** Where a clip stands with Discord, in words. Returns null when there is nothing to say. */
export function UploadBadge({ clip }: { clip: Clip }) {
  const { state, progress, error } = clip.upload
  if (clip.fileMissing) return <span className="badge" data-tone="bad"><WarningOctagon weight="fill" />File missing</span>
  switch (state) {
    case 'uploaded':
      return <span className="badge" data-tone="good"><CheckCircle weight="fill" />On Discord</span>
    case 'uploading':
      return <span className="badge" data-tone="info"><CloudArrowUp weight="fill" />Uploading {Math.round(progress * 100)}%</span>
    case 'queued':
      return (
        <span className="badge" data-tone="info">
          <CloudArrowUp />
          {error === 'offline' ? 'Waiting for internet' : error === 'rate_limited' ? 'Discord asked to wait' : 'Waiting to upload'}
        </span>
      )
    case 'too_big':
      return <span className="badge" data-tone="warn"><Warning weight="fill" />Too big for Discord</span>
    case 'failed':
      return (
        <span className="badge" data-tone="bad">
          <WarningOctagon weight="fill" />
          {error === 'revoked' || error === 'not_connected' ? 'Sign in to Discord' : 'Upload failed'}
        </span>
      )
    case 'none':
      return null
  }
}

export function Note({ tone = 'info', children }: { tone?: 'info' | 'warn' | 'bad'; children: ReactNode }) {
  const Sign = tone === 'info' ? Info : tone === 'warn' ? Warning : WarningOctagon
  return (
    <div className="note" data-tone={tone} role={tone === 'info' ? undefined : 'alert'}>
      <Sign weight="fill" />
      <div>{children}</div>
    </div>
  )
}

export function Empty({ title, children, action }: { title: string; children: ReactNode; action?: ReactNode }) {
  return (
    <div className="empty">
      <h2>{title}</h2>
      <p>{children}</p>
      {action}
    </div>
  )
}

/** A question that must be answered. Escape and clicking outside both cancel. */
export function Dialog({ title, children, actions, onClose }: { title: string; children?: ReactNode; actions: ReactNode; onClose: () => void }) {
  const titleId = useId()
  const scrim = useRef<HTMLDivElement>(null)
  const ref = useRef<HTMLDivElement>(null)
  const close = useRef(onClose)
  close.current = onClose
  useCover(scrim)
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null
    const focusables = () => [...(ref.current?.querySelectorAll<HTMLElement>('button:not(:disabled),input,select,textarea,[tabindex="0"]') ?? [])]
    ;(ref.current?.querySelector<HTMLElement>('[data-autofocus]') ?? focusables()[0])?.focus()
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        event.stopPropagation()
        close.current()
      } else if (event.key === 'Tab') {
        const all = focusables()
        const edge = event.shiftKey ? all[0] : all.at(-1)
        if (document.activeElement === edge) {
          event.preventDefault()
          ;(event.shiftKey ? all.at(-1) : all[0])?.focus()
        }
      }
    }
    document.addEventListener('keydown', onKey, true)
    return () => {
      document.removeEventListener('keydown', onKey, true)
      before?.focus()
    }
  }, [])
  return (
    <div className="scrim" ref={scrim} onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <div className="dialog" role="dialog" aria-modal="true" aria-labelledby={titleId} ref={ref}>
        <h2 id={titleId}>{title}</h2>
        {children}
        <div className="dialog-actions">{actions}</div>
      </div>
    </div>
  )
}
