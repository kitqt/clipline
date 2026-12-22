import { useEffect, useRef, type ReactNode } from 'react'
import { Check } from '@phosphor-icons/react'
import { Button } from '@/components/ui'
import { Brand } from '@/shell/Brand'

export interface StepNav {
  /** Every step after the welcome, in order, and where the person is */
  parts: string[]
  current: number
  back: () => void
  next: () => void
  /** Back to a step that was already done */
  visit: (part: number) => void
}

interface NextButton {
  label?: string
  /** Quiet weight for moving on without doing the step's main thing */
  secondary?: boolean
  disabled?: boolean
}

/** The frame of the app while it has no pages yet: a bar that moves the window, and the steps where the pages will be. */
export function SetupFrame({ side, children }: { side?: ReactNode; children: ReactNode }) {
  return (
    <div className="setup" data-wide={!side || undefined}>
      <header className="setup-top">
        <Brand />
        {side && <span>Setup</span>}
      </header>
      {side}
      {children}
    </div>
  )
}

export function Step({ nav, title, intro, next = {}, children }: { nav: StepNav; title: string; intro: ReactNode; next?: NextButton; children: ReactNode }) {
  const heading = useStepFocus()
  return (
    <SetupFrame side={<Progress nav={nav} />}>
      <main className="setup-page">
        <div className="setup-body">
          <h1 ref={heading} tabIndex={-1} onKeyDown={(event) => event.key === 'Enter' && !next.disabled && nav.next()}>{title}</h1>
          <div className="setup-intro">{intro}</div>
          <div className="setup-decision">{children}</div>
        </div>
        <footer className="setup-foot">
          <Button size="l" onClick={nav.back}>Back</Button>
          <Button size="l" tone={next.secondary ? 'default' : 'primary'} disabled={next.disabled} onClick={nav.next}>{next.label ?? 'Continue'}</Button>
        </footer>
      </main>
    </SetupFrame>
  )
}

/** Each step mounts fresh, so this moves keyboard and screen reader users to its heading. */
export function useStepFocus() {
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => heading.current?.focus(), [])
  return heading
}

function Progress({ nav: { parts, current, visit } }: { nav: StepNav }) {
  return (
    <ol className="setup-progress" aria-label="Setup steps">
      {parts.map((part, i) => (
        <li key={part} data-state={i < current ? 'done' : i === current ? 'current' : 'ahead'} aria-current={i === current ? 'step' : undefined}>
          {i < current ? (
            <button type="button" onClick={() => visit(i)}>
              <span className="setup-sign"><Check weight="bold" /></span>
              {part}
              <span className="unseen"> (done)</span>
            </button>
          ) : (
            <>
              <span className="setup-sign" aria-hidden="true">{i + 1}</span>
              {part}
            </>
          )}
        </li>
      ))}
    </ol>
  )
}

/** Three short answers side by side, for whoever wonders how it works. */
export function Three({ children }: { children: { title: string; text: ReactNode }[] }) {
  return (
    <ul className="setup-three">
      {children.map(({ title, text }) => (
        <li key={title}>
          <h2>{title}</h2>
          <p>{text}</p>
        </li>
      ))}
    </ul>
  )
}
