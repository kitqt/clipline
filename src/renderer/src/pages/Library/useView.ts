// How the person likes to see the library (kept for good), and where they were in it (kept until the app closes).
import { useCallback, useEffect, useState } from 'react'
import { NO_FILTERS, type Filters, type Place, type Sort } from './view'

export type Size = 's' | 'm' | 'l' | 'list'
export interface Look {
  size: Size
  sort: Sort
  /** The list at the left. Narrow windows have no room for it, and show it on top when asked */
  side: boolean
}

const KEY = 'library.look'
const ALLOWED: { [K in keyof Look]: readonly Look[K][] } = {
  size: ['m', 's', 'l', 'list'],
  sort: ['newest', 'oldest', 'largest', 'longest', 'name'],
  side: [true, false],
}

/** The first allowed value stands in for anything missing or unknown. */
export function readLook(saved: string | null): Look {
  let parsed: Partial<Record<keyof Look, unknown>> = {}
  try {
    parsed = (JSON.parse(saved ?? '{}') as typeof parsed) ?? {}
  } catch {
    // Not ours any more, so start again.
  }
  const pick = <K extends keyof Look>(key: K): Look[K] => ALLOWED[key].find((value) => value === parsed[key]) ?? ALLOWED[key][0]!
  return { size: pick('size'), sort: pick('sort'), side: pick('side') }
}

export function useLook(): [Look, (patch: Partial<Look>) => void] {
  const [look, setLook] = useState(() => readLook(localStorage.getItem(KEY)))
  useEffect(() => localStorage.setItem(KEY, JSON.stringify(look)), [look])
  return [look, useCallback((patch) => setLook((before) => ({ ...before, ...patch })), [])]
}

/** Going to another page and back finds the library as it was left. */
export const visit = { place: 'all' as Place, search: '', filters: NO_FILTERS as Filters, scrollTop: 0 }

const NARROW = '(max-width: 1079px)'
export function useNarrow(): boolean {
  const [narrow, setNarrow] = useState(() => matchMedia(NARROW).matches)
  useEffect(() => {
    const query = matchMedia(NARROW)
    const onChange = (): void => setNarrow(query.matches)
    query.addEventListener('change', onChange)
    return () => query.removeEventListener('change', onChange)
  }, [])
  return narrow
}

const REFRESH_MS = 30_000
/** The time, renewed often enough for "12 min ago" and "Today" to stay true. */
export function useNow(): number {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), REFRESH_MS)
    return () => clearInterval(timer)
  }, [])
  return now
}
