// Live copies of the app-wide state. Pages read these hooks instead of fetching on their own.
import { createContext, use, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { UNDO_MS } from '@shared/constants'
import { openServers } from '@shared/discord'
import type { EventMap, SettingsPatch } from '@shared/ipc'
import type { AppInfo, Clip, Collection, DiscordConnection, EngineStatus, PageId, Settings, Toast, ToastAction, UploadsState } from '@shared/types'
import { call, on } from './api'
import { likelyServer, sureServer } from './servers'
import { useSignIn, type SignIn } from './useSignIn'

/** Messages made by the interface itself can also run something of their own */
export interface OwnToast extends Omit<Toast, 'action'> {
  action?: { label: string; do: ToastAction | (() => void) }
}
export interface ShownToast extends OwnToast {
  id: number
}
/** Clips somebody wants to delete, while the app asks whether they are sure */
export interface DeleteQuestion {
  clips: Clip[]
  onDeleted?: () => void
}

export type ClipMode = 'watch' | 'edit'

interface AppState {
  info: AppInfo
  settings: Settings
  /** What a new installation starts with, for "reset" and to mark what was changed */
  defaults: Settings
  updateSettings: (patch: SettingsPatch) => Promise<void>
  engine: EngineStatus
  discord: DiscordConnection | null
  signIn: SignIn
  /** Starts signing in with Discord and goes to Settings, where the rest of it happens */
  openSignIn: () => void
  uploads: UploadsState
  /** Every clip, newest first, kept up to date */
  clips: Clip[]
  collections: Collection[]
  page: PageId
  /** Clip to open when the library page shows; cleared with openClip(null) */
  openClipId: string | null
  /** Whether it opens in the player or in the editor */
  clipMode: ClipMode
  /** `section` scrolls Settings to one of its parts */
  go: (page: PageId, section?: string) => void
  /** A new object for every request, so asking for the same section twice works */
  wanted: { section: string } | null
  openClip: (clipId: string | null, mode?: ClipMode) => void
  /**
   * The one way to delete clips. Asks first, unless the person said not to; the files leave the folder too.
   * `onDeleted` runs right after they are gone from the library
   */
  deleteClips: (clips: Clip[], onDeleted?: () => void) => void
  deleting: DeleteQuestion | null
  /** Answers the question: null = keep them. `quiet` = do not ask again for 24 hours */
  answerDelete: (answer: { quiet: boolean } | null) => Promise<void>
  toasts: ShownToast[]
  toast: (toast: OwnToast) => void
  dismissToast: (id: number) => void
  runToast: (toast: ShownToast) => void
  /** Runs an action and shows its error, if any, as a toast. Resolves to undefined on failure */
  attempt: <T>(action: () => Promise<T>) => Promise<T | undefined>
}

const Context = createContext<AppState | null>(null)

let nextToastId = 1
const TOAST_MS = { success: 4500, info: 4500, warning: 9000, error: 9000 }
const DAY_MS = 24 * 60 * 60 * 1000

/** The mock interface can start on any page with ?page= */
const initialPage = ((typeof __MOCK_API__ !== 'undefined' && __MOCK_API__ && new URLSearchParams(location.search).get('page')) || 'home') as PageId

export function AppProvider({ children, fallback }: { children: ReactNode; fallback: ReactNode }) {
  const [info, setInfo] = useState<AppInfo>()
  const [settings, setSettings] = useState<Settings>()
  const [defaults, setDefaults] = useState<Settings>()
  const [engine, setEngine] = useState<EngineStatus>()
  // Undefined until it is known, so that starting the app never looks like signing in.
  const [discord, setDiscord] = useState<DiscordConnection | null>()
  const signIn = useSignIn()
  const [uploads, setUploads] = useState<UploadsState>({ paused: false })
  const [clips, setClips] = useState<Clip[]>([])
  const [collections, setCollections] = useState<Collection[]>([])
  const [page, setPage] = useState<PageId>(initialPage)
  const [openClipId, setOpenClipId] = useState<string | null>(null)
  const [clipMode, setClipMode] = useState<ClipMode>('watch')
  const [wanted, setWanted] = useState<{ section: string } | null>(null)
  const [deleting, setDeleting] = useState<DeleteQuestion | null>(null)
  const [toasts, setToasts] = useState<ShownToast[]>([])

  const dismissToast = useCallback((id: number) => setToasts((all) => all.filter((t) => t.id !== id)), [])
  const toast = useCallback(
    (item: OwnToast) => {
      const id = nextToastId++
      const undo = typeof item.action?.do === 'object' && 'undoDelete' in item.action.do
      setToasts((all) => [...all.slice(-2), { ...item, id }])
      setTimeout(() => dismissToast(id), undo ? UNDO_MS - 500 : TOAST_MS[item.tone])
    },
    [dismissToast],
  )
  const attempt = useCallback(
    async <T,>(action: () => Promise<T>): Promise<T | undefined> => {
      try {
        return await action()
      } catch (error) {
        const { code, message } = error instanceof Error ? (error as Error & { code?: string }) : { code: '', message: String(error) }
        // Somebody pressed Cancel, so there is nothing to tell them.
        if (code !== 'cancelled') toast({ tone: 'error', message })
        return undefined
      }
    },
    [toast],
  )
  const go = useCallback((target: PageId, section?: string) => {
    setPage(target)
    setWanted(section ? { section } : null)
  }, [])
  const { start } = signIn
  const openSignIn = useCallback(() => {
    go('settings', 'discord')
    start()
  }, [go, start])
  const openClip = useCallback((clipId: string | null, mode: ClipMode = 'watch') => {
    setOpenClipId(clipId)
    setClipMode(mode)
    if (clipId) setPage('library')
  }, [])
  const updateSettings = useCallback(
    async (patch: SettingsPatch) => {
      const next = await attempt(() => call('settings:update', patch))
      if (next) setSettings(next)
    },
    [attempt],
  )

  const trash = useCallback(
    async ({ clips: chosen, onDeleted }: DeleteQuestion): Promise<void> => {
      const undoId = await attempt(() => call('library:trash', chosen.map((clip) => clip.id)))
      if (undoId === undefined) return
      const what = chosen.length === 1 ? (chosen[0]!.kind === 'screenshot' ? 'Screenshot' : 'Clip') : `${chosen.length} clips`
      toast({ tone: 'info', message: `${what} deleted.`, action: { label: 'Undo', do: { undoDelete: undoId } } })
      onDeleted?.()
    },
    [attempt, toast],
  )
  const asks = settings ? settings.confirmDelete && (settings.confirmDeleteAfter ?? 0) <= Date.now() : true
  const asksRef = useRef(asks)
  asksRef.current = asks
  const deleteClips = useCallback(
    (chosen: Clip[], onDeleted?: () => void) => {
      if (!chosen.length) return
      // A clip whose file is already gone only leaves the list, so there is nothing to ask about.
      if (asksRef.current && !chosen.every((clip) => clip.fileMissing)) setDeleting({ clips: chosen, onDeleted })
      else void trash({ clips: chosen, onDeleted })
    },
    [trash],
  )
  const answerDelete = useCallback(
    async (answer: { quiet: boolean } | null): Promise<void> => {
      const question = deleting
      setDeleting(null)
      if (!answer || !question) return
      if (answer.quiet) await updateSettings({ confirmDeleteAfter: Date.now() + DAY_MS })
      await trash(question)
    },
    [deleting, trash, updateSettings],
  )

  const runToast = useCallback(
    ({ id, action }: ShownToast) => {
      dismissToast(id)
      if (typeof action?.do === 'function') return action.do()
      const send = (clipId: string, upload: (serverId?: string) => Promise<Clip>): void => {
        const connection = discord ?? null
        const clip = clips.find((item) => item.id === clipId)
        const serverId = (clip && sureServer(clip, connection)) ?? likelyServer(connection) ?? undefined
        // With no server chosen yet, the page of the clip asks for one.
        if (!serverId && openServers(connection).length) openClip(clipId)
        else void attempt(() => upload(serverId))
      }
      const run: { [K in ToastAction extends infer A ? (A extends A ? keyof A : never) : never]: (value: string) => void } = {
        undoDelete: (undoId) => void attempt(() => call('library:undoTrash', undoId)),
        upload: (clipId) => send(clipId, (serverId) => call('uploads:enqueue', clipId, { serverId })),
        shrinkUpload: (clipId) => send(clipId, (serverId) => call('uploads:shrink', clipId, serverId)),
        openSettings: (section) => go('settings', section),
      }
      for (const [key, value] of Object.entries(action?.do ?? {})) run[key as keyof typeof run](value)
    },
    [attempt, dismissToast, go, openClip, clips, discord],
  )

  useEffect(() => {
    const visit = ({ page: target, clipId }: EventMap['navigate']): void => (clipId ? openClip(clipId) : setPage(target))
    // Subscribe before fetching so nothing is missed in between.
    const stops = [
      on('settings:changed', setSettings),
      on('engine:status', setEngine),
      on('discord:changed', setDiscord),
      on('uploads:changed', setUploads),
      on('collections:changed', setCollections),
      on('library:upserted', (clip) =>
        setClips((all) =>
          all.some((c) => c.id === clip.id)
            ? all.map((c) => (c.id === clip.id ? clip : c))
            : [clip, ...all].sort((a, b) => b.createdAt - a.createdAt),
        ),
      ),
      on('library:removed', ({ id }) => setClips((all) => all.filter((c) => c.id !== id))),
      on('toast', toast),
      on('navigate', visit),
    ]
    void call('app:firstPlace').then((place) => place && visit(place))
    void call('app:info').then(setInfo)
    void call('settings:get').then(setSettings)
    void call('settings:defaults').then(setDefaults)
    void call('engine:status').then(setEngine)
    void call('discord:get').then(setDiscord)
    void call('uploads:state').then(setUploads)
    void call('library:list', {}).then(setClips)
    void call('collections:list').then(setCollections)
    return () => stops.forEach((stop) => stop())
  }, [toast, openClip])

  const value = useMemo<AppState | null>(
    () =>
      info && settings && defaults && engine && discord !== undefined
        ? {
            info, settings, defaults, updateSettings, engine, discord, signIn, openSignIn, uploads, clips, collections, page, openClipId, clipMode, go, wanted,
            openClip, deleteClips, deleting, answerDelete, toasts, toast, dismissToast, runToast, attempt,
          }
        : null,
    [
      info, settings, defaults, updateSettings, engine, discord, signIn, openSignIn, uploads, clips, collections, page, openClipId, clipMode, go, wanted,
      openClip, deleteClips, deleting, answerDelete, toasts, toast, dismissToast, runToast, attempt,
    ],
  )
  if (!value) return fallback
  return <Context value={value}>{children}</Context>
}

export function useApp(): AppState {
  const value = use(Context)
  if (!value) throw new Error('useApp must be used inside AppProvider')
  return value
}
