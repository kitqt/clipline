import { useState } from 'react'
import { canPost } from '@shared/discord'
import { useApp } from '@/lib/store'
import { usePermissions } from '@/lib/usePermissions'
import { DiscordStep } from './DiscordStep'
import { LengthStep } from './LengthStep'
import { PermissionsStep } from './PermissionsStep'
import { SoundStep } from './SoundStep'
import { SourceStep } from './SourceStep'
import type { StepNav } from './Step'
import { resume, STEP_NAMES, stepsFor, type StepId } from './steps'
import { TryStep } from './TryStep'
import { Welcome } from './Welcome'
import './setup.css'

const STEP_KEY = 'setup.step'

/** First-run setup. Every choice is saved as it is made, so going back or reopening the app loses nothing. */
export function SetupPage() {
  const { discord, settings, updateSettings } = useApp()
  const access = usePermissions()
  const steps = stepsFor(access.state?.screen)
  const [wanted, setWanted] = useState<string | null>(() => localStorage.getItem(STEP_KEY))
  const [since] = useState(Date.now)

  const step = resume(wanted, steps)
  const at = steps.indexOf(step)
  const show = (next: StepId): void => {
    localStorage.setItem(STEP_KEY, next)
    setWanted(next)
  }
  const finish = (): void => {
    localStorage.removeItem(STEP_KEY)
    // Without a server nobody said yes to posting there, also if one is added later on.
    void updateSettings({ setupComplete: true, autoUpload: settings.autoUpload && canPost(discord) })
  }
  const nav: StepNav = {
    parts: steps.flatMap((id) => (id === 'welcome' ? [] : STEP_NAMES[id])),
    current: at - 1,
    back: () => show(steps[at - 1]!),
    next: () => (step === 'try' ? finish() : show(steps[at + 1]!)),
    visit: (part) => show(steps[part + 1]!),
  }

  switch (step) {
    case 'welcome':
      return <Welcome steps={steps.length - 1} start={nav.next} skip={finish} />
    case 'permissions':
      return <PermissionsStep nav={nav} access={access} />
    case 'source':
      return <SourceStep nav={nav} access={access} />
    case 'length':
      return <LengthStep nav={nav} />
    case 'discord':
      return <DiscordStep nav={nav} />
    case 'sound':
      return <SoundStep nav={nav} access={access} />
    case 'try':
      return <TryStep nav={nav} since={since} />
  }
}
