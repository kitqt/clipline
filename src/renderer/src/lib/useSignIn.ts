import { useCallback, useMemo, useRef, useState } from 'react'
import { AppError } from '@shared/errors'
import { call } from './api'

export interface SignIn {
  /** Discord is open in the browser */
  waiting: boolean
  /** Why the last try failed */
  problem: string | null
  start: () => void
  cancel: () => void
}

/** Signing in with Discord. There is one for the whole app, so it goes on while people look at another page. */
export function useSignIn(): SignIn {
  const [waiting, setWaiting] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const running = useRef(false)
  const start = useCallback(async (): Promise<void> => {
    if (running.current) return
    running.current = true
    setProblem(null)
    setWaiting(true)
    try {
      await call('discord:connect')
    } catch (error) {
      if (!(error instanceof AppError && error.code === 'cancelled')) setProblem(error instanceof Error ? error.message : String(error))
    }
    running.current = false
    setWaiting(false)
  }, [])
  return useMemo(
    () => ({ waiting, problem, start: () => void start(), cancel: () => void call('discord:cancelConnect').catch(() => undefined) }),
    [waiting, problem, start],
  )
}
