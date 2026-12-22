// What the mixer says about sound, as plain functions.
import type { CaptureOptions } from '@shared/types'

/** Where a noise gate starts: above the hum of a room, below somebody talking */
export const DEFAULT_GATE_DB = -45

const minus = (text: string): string => text.replace('-', '−')

/** The engine turns the slider's 0..1 into loudness by its third power (toLoudness in src/main/engine/obs/levels.ts). */
export const inDecibels = (volume: number): string => (volume <= 0 ? '−∞ dB' : `${minus((60 * Math.log10(volume)).toFixed(1)).replace(/^−0\.0$/, '0.0')} dB`)

export const signedDb = (db: number): string => `${db > 0 ? '+' : ''}${minus(String(db))} dB`

export const toggleApp = (apps: string[], id: string, on: boolean): string[] => [...apps.filter((other) => other !== id), ...(on ? [id] : [])]

/** What of the computer's sound is in clips: "Everything it plays", "Only Discord and Spotify", "Only 4 programs" */
export function soundSummary(apps: string[] | null, options: CaptureOptions | null): string {
  if (!apps) return 'Everything it plays'
  if (!apps.length) return 'No program chosen'
  if (apps.length > 2) return `Only ${apps.length} programs`
  return `Only ${apps.map((id) => options?.audioApps.find((app) => app.id === id)?.name ?? id).join(' and ')}`
}
