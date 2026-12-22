// What every part of this page works with. One copy for the whole page, so a slider and the numbers next to it always agree.
import { createContext, use, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { defaultAudio } from '@shared/defaults'
import type { SettingsPatch } from '@shared/ipc'
import type { AudioSettings, CaptureOptions, SceneCollection, StorageInfo } from '@shared/types'
import { useAudio, useCaptureOptions, useScenes, useStorage } from '@/lib/live'
import { useApp } from '@/lib/store'
import { usePermissions, type PermissionAccess } from '@/lib/usePermissions'
import { ENTRIES, entryFor, say, type About } from './catalog'
import { findClash, inWords, isChanged, resetPatch, restartsRecorder, type Key, type Values } from './values'

interface SettingsData {
  about: About
  now: Values
  defaults: Values
  /** Every value that differs from its default */
  changed: Key[]
  /** Changes settings, and says so when the recorder begins again because of it */
  change: (patch: SettingsPatch) => void
  changeAudio: <C extends keyof AudioSettings>(channel: C, patch: Partial<AudioSettings[C]>) => void
  reset: (keys: Key[]) => void
  options: CaptureOptions | null
  access: PermissionAccess
  storage: StorageInfo | null
  scenes: SceneCollection | null
  /** What the last change meant for the recorder; gone after a few seconds */
  news: string | null
  /** Settings are shown as answers to a search */
  searching: boolean
}

const Context = createContext<SettingsData | null>(null)
const NEWS_MS = 6000
const START: AudioSettings = defaultAudio()

export function SettingsDataProvider({ searching, children }: { searching: boolean; children: ReactNode }) {
  const { info, settings, defaults: plain, updateSettings, engine, toast } = useApp()
  const [audio, changeAudio] = useAudio()
  const { options } = useCaptureOptions()
  const access = usePermissions()
  const storage = useStorage()
  const scenes = useScenes()
  const [news, setNews] = useState<string | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [])

  const about = useMemo<About>(() => ({ name: info.name, platform: info.platform, discordConfigured: info.discordConfigured }), [info])
  const now = useMemo<Values>(() => ({ settings, audio: audio ?? START }), [settings, audio])
  const defaults = useMemo<Values>(() => ({ settings: plain, audio: START }), [plain])

  const changed = useMemo(() => ENTRIES.filter(({ when }) => !when || when(about)).flatMap(({ keys = [] }) => keys).filter((key) => isChanged(now, defaults, key)), [about, now, defaults])

  const change = useCallback((patch: SettingsPatch): void => {
    if ((engine.clipping || engine.recording) && restartsRecorder(settings, patch)) {
      setNews(engine.recording ? 'This counts from the end of the recording.' : 'What was kept so far starts again.')
      clearTimeout(timer.current)
      timer.current = setTimeout(() => setNews(null), NEWS_MS)
    }
    void updateSettings(patch)
  }, [engine.clipping, engine.recording, settings, updateSettings])

  const reset = useCallback((keys: Key[]): void => {
    const clash = findClash(keys, now, defaults, scenes?.scenes ?? [], about.platform)
    if (clash) {
      const { key, usedBy } = clash
      const other = typeof usedBy === 'string' ? `“${say(entryFor(usedBy).title, about)}”` : `the scene “${usedBy.scene}”`
      toast({ tone: 'warning', message: `${inWords(defaults, key, about.platform)} is used for ${other} now. Give that a different shortcut first.` })
      return
    }
    const patch = resetPatch(keys, defaults)
    if (Object.keys(patch.settings).length) change(patch.settings)
    if (Object.keys(patch.audio.system).length) changeAudio('system', patch.audio.system)
    if (Object.keys(patch.audio.mic).length) changeAudio('mic', patch.audio.mic)
  }, [now, defaults, scenes, about, toast, change, changeAudio])

  const value = useMemo<SettingsData>(
    () => ({ about, now, defaults, changed, change, changeAudio, reset, options, access, storage, scenes, news, searching }),
    [about, now, defaults, changed, change, changeAudio, reset, options, access, storage, scenes, news, searching],
  )
  return <Context value={value}>{children}</Context>
}

export function useData(): SettingsData {
  const value = use(Context)
  if (!value) throw new Error('useData must be used inside SettingsDataProvider')
  return value
}

/** Shows a change at once and saves it a moment later, so sliders can be dragged and text can be typed. */
export function useDraft<T>(saved: T, save: (value: T) => void, waitMs = 200): [T, (next: T) => void] {
  const [draft, setDraft] = useState<{ value: T } | null>(null)
  const pending = useRef<{ value: T; timer: ReturnType<typeof setTimeout> } | null>(null)
  const latest = useRef(save)
  latest.current = save
  const flush = useCallback((): void => {
    if (!pending.current) return
    clearTimeout(pending.current.timer)
    const { value } = pending.current
    pending.current = null
    latest.current(value)
  }, [])
  useEffect(() => {
    if (!pending.current) setDraft(null)
  }, [saved])
  useEffect(() => flush, [flush])
  const change = useCallback((value: T): void => {
    setDraft({ value })
    clearTimeout(pending.current?.timer)
    pending.current = { value, timer: setTimeout(flush, waitMs) }
  }, [flush, waitMs])
  return [draft ? draft.value : saved, change]
}
