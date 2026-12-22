import { useId, type ReactNode } from 'react'
import './choices.css'

export interface Choice<T> {
  value: T
  title: string
  /** Small, right after the title */
  tag?: string
  hint?: ReactNode
  /** Figures at the right end, under the headings in `columns` */
  figures?: string[]
  /** Shown under the choice while it is picked */
  extra?: ReactNode
}

/** Pick one from a list of explained choices. */
export function Choices<T extends string>({ label, value, options, columns, onChange }: {
  label: string
  value: T
  options: Choice<T>[]
  columns?: string[]
  onChange: (value: T) => void
}) {
  const name = useId()
  return (
    <div className="choices" role="radiogroup" aria-label={label}>
      {columns && <div className="choice-columns" aria-hidden="true">{columns.map((column) => <span key={column}>{column}</span>)}</div>}
      {options.map((option) => (
        <div className="choice" key={option.value} data-picked={option.value === value}>
          <label>
            <input type="radio" name={name} checked={option.value === value} onChange={() => onChange(option.value)} />
            <span className="choice-text">
              <span className="choice-title">{option.title}{option.tag && <span className="choice-tag">{option.tag}</span>}</span>
              {option.hint && <span className="choice-hint">{option.hint}</span>}
            </span>
            {option.figures?.map((figure, index) => (
              <span key={columns?.[index] ?? index} className="choice-figure"><span className="unseen">{columns?.[index]}: </span>{figure}</span>
            ))}
          </label>
          {option.value === value && option.extra && <div className="choice-extra">{option.extra}</div>}
        </div>
      ))}
    </div>
  )
}
