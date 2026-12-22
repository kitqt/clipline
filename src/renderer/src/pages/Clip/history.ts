// Undo and redo. Changes with the same tag that follow each other count as one, so a whole drag is one step.
export interface History<T> {
  past: T[]
  present: T
  future: T[]
  tag: string | null
}

const MOST_STEPS = 200

export const begin = <T>(present: T): History<T> => ({ past: [], present, future: [], tag: null })

export function change<T>(history: History<T>, next: T, tag: string | null = null): History<T> {
  if (next === history.present) return history
  const past = tag !== null && tag === history.tag ? history.past : [...history.past.slice(1 - MOST_STEPS), history.present]
  return { past, present: next, future: [], tag }
}

/** The drag is over: whatever comes next is a step of its own. */
export const settle = <T>(history: History<T>): History<T> => (history.tag === null ? history : { ...history, tag: null })

export function undo<T>({ past, present, future }: History<T>): History<T> {
  if (!past.length) return { past, present, future, tag: null }
  return { past: past.slice(0, -1), present: past.at(-1)!, future: [present, ...future], tag: null }
}

export function redo<T>({ past, present, future }: History<T>): History<T> {
  const [next, ...rest] = future
  return next === undefined ? { past, present, future, tag: null } : { past: [...past, present], present: next, future: rest, tag: null }
}
