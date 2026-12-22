import { useCallback, useEffect, useState } from 'react'
import type { PermissionKind, Permissions } from '@shared/types'
import { call } from './api'
import { useApp } from './store'

export interface PermissionAccess {
  /** Undefined until first read */
  state: Permissions | undefined
  /** Waiting for an answer to the system's question */
  asking: PermissionKind | null
  /** Asked at least once since the page opened */
  asked: ReadonlySet<PermissionKind>
  request: (kind: PermissionKind) => Promise<boolean>
  openSettings: (kind: PermissionKind) => void
}

export const allowed = (state: Permissions | undefined, kind: PermissionKind): boolean => state?.[kind] === 'granted' || state?.[kind] === 'not_needed'

/** Permissions are given outside the app, so they are read again whenever the window comes back to the front. */
export function usePermissions(): PermissionAccess {
  const { attempt } = useApp()
  const [state, setState] = useState<Permissions>()
  const [asking, setAsking] = useState<PermissionKind | null>(null)
  const [asked, setAsked] = useState<ReadonlySet<PermissionKind>>(new Set())

  useEffect(() => {
    const refresh = (): void => void attempt(() => call('permissions:get')).then((next) => next && setState(next))
    refresh()
    window.addEventListener('focus', refresh)
    return () => window.removeEventListener('focus', refresh)
  }, [attempt])

  const request = useCallback(
    async (kind: PermissionKind) => {
      setAsking(kind)
      const next = await attempt(() => call('permissions:request', kind))
      setAsking(null)
      setAsked((all) => new Set(all).add(kind))
      if (next) setState(next)
      return allowed(next, kind)
    },
    [attempt],
  )
  const openSettings = useCallback((kind: PermissionKind) => void attempt(() => call('permissions:openSystemSettings', kind)), [attempt])
  return { state, asking, asked, request, openSettings }
}
