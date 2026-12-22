import { ArrowRight, ClockCounterClockwise, DiscordLogo, HardDrives } from '@phosphor-icons/react'
import { Button, KeyCaps } from '@/components/ui'
import { useApp } from '@/lib/store'
import { Mark } from '@/shell/Brand'
import { lastWords } from '../Home/home'
import { SetupFrame, useStepFocus } from './Step'

export function Welcome({ steps, start, skip }: { steps: number; start: () => void; skip: () => void }) {
  const { info, settings } = useApp()
  const heading = useStepFocus()
  const keys = settings.hotkeys.saveClip
  return (
    <SetupFrame>
      <main className="setup-welcome">
        <div className="intro-copy">
          <h1 ref={heading} tabIndex={-1}>Welcome to {info.name}</h1>
          <p>Save {lastWords(settings.clipLengthSec)} of your screen with a shortcut. Choose what to capture and how much to keep.</p>
          <ul>
            <li><ClockCounterClockwise /><span>Press {keys ? <KeyCaps accelerator={keys} /> : 'Save clip'} after the moment happens.</span></li>
            <li><HardDrives />Keep and edit clips on this computer.</li>
            <li><DiscordLogo />Share to Discord only if you choose.</li>
          </ul>
          <div className="intro-actions">
            <Button size="l" tone="primary" onClick={start}>Set up {info.name} <ArrowRight weight="bold"/></Button>
            <Button size="l" tone="quiet" onClick={skip}>Use defaults</Button>
          </div>
          <p className="setup-small">{steps} steps · Change your choices anytime in Settings</p>
        </div>
        <div className="intro-art" aria-hidden="true">
          <div className="intro-emblem"><Mark size={122}/></div>
          <div className="intro-wave">{Array.from({ length: 95 }, (_, n) => <i key={n} style={{ height: 5 + 50 * Math.pow(Math.sin(n * .23) * Math.cos(n * .045) * Math.sin(.8 + n * 5),2) }} />)}</div>
        </div>
      </main>
    </SetupFrame>
  )
}
