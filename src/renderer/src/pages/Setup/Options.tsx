import { useId, type ReactNode } from 'react'
import type { Icon } from '@phosphor-icons/react'

export interface Option<T> {
  value: T
  Sign: Icon
  title: string
  hint: ReactNode
  disabled?: boolean
  /** Shown under the option while it is picked */
  extra?: ReactNode
}

/** One question with a few explained answers. `value` is null while the answer is not known. */
export function Options<T extends string>({ label, value, options, onChange }: { label: string; value: T | null; options: Option<T>[]; onChange: (value: T) => void }) {
  const name = useId()
  return (
    <div className="setup-options" role="radiogroup" aria-label={label}>
      {options.map(({ value: own, Sign, title, hint, disabled, extra }) => (
        <div key={own} className="setup-option" data-picked={own === value || undefined} data-disabled={disabled || undefined}>
          <label>
            <Sign size={20} />
            <span className="setup-option-text">
              <strong>{title}</strong>
              <span>{hint}</span>
            </span>
            <input type="radio" name={name} checked={own === value} disabled={disabled} onChange={() => onChange(own)} />
          </label>
          {own === value && extra && <div className="setup-option-extra">{extra}</div>}
        </div>
      ))}
    </div>
  )
}
