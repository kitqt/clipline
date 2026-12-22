// Which steps setup has, and where to go on after the app was closed in the middle of it.
import type { PermissionState } from '@shared/types'

export type StepId = 'welcome' | 'permissions' | 'source' | 'length' | 'discord' | 'sound' | 'try'

/** What the list at the side calls each step */
export const STEP_NAMES: Record<Exclude<StepId, 'welcome'>, string> = {
  permissions: 'Screen access', source: 'Picture', length: 'Clip length', discord: 'Discord', sound: 'Sound', try: 'Try it',
}

/** Windows never asks before an app can see the screen, so there that step is left out. */
export const stepsFor = (screen: PermissionState | undefined): StepId[] => [
  'welcome', ...(screen && screen !== 'not_needed' ? ['permissions' as const] : []), 'source', 'length', 'discord', 'sound', 'try',
]

/** Macs often want the app to be opened again after giving it access. Then setup goes on where it was. */
export const resume = (saved: string | null, steps: StepId[]): StepId => steps.find((step) => step === saved) ?? 'welcome'
