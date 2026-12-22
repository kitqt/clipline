// Things that change by themselves and that only some parts of the interface show. App-wide state is in store.tsx.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { clipQuality, estimateBytes, recordingQuality } from '@shared/bitrate'
import type { AudioSettings, CaptureOptions, EngineStats, SceneCollection, StorageInfo } from '@shared/types'
import { call, on } from './api'
import { useApp } from './store'

/** Numbers from the recorder, every two seconds; null until the first ones arrive. */
export function useStats(): EngineStats | null {
  const [stats, setStats] = useState<EngineStats | null>(null)
  useEffect(() => on('engine:stats', setStats), [])
  return stats
}

/** The scenes as they are used right now. The Scenes page has its own copy with undo. */
export function useScenes(): SceneCollection | null {
  const [scenes, setScenes] = useState<SceneCollection | null>(null)
  useEffect(() => {
    const stop = on('scenes:changed', setScenes)
    call('scenes:get').then(setScenes, () => undefined)
    return stop
  }, [])
  return scenes
}

/** Space used by clips and left on the disk. Read again whenever the library changes. */
export function useStorage(): StorageInfo | null {
  const { clips } = useApp()
  const [storage, setStorage] = useState<StorageInfo | null>(null)
  const bytes = useMemo(() => clips.reduce((sum, clip) => sum + clip.sizeBytes, 0), [clips])
  useEffect(() => {
    let left = false
    const timer = setTimeout(() => void call('library:storage').then((info) => left || setStorage(info), () => undefined), 150)
    return () => {
      left = true
      clearTimeout(timer)
    }
  }, [bytes, clips.length])
  return storage
}

/** 0..1 while the job runs, otherwise null. Uploads of smaller copies use the clip's id as job. */
export function useJobProgress(jobId: string | null): number | null {
  const [progress, setProgress] = useState<number | null>(null)
  useEffect(() => {
    setProgress(null)
    if (jobId) return on('edit:progress', (job) => job.jobId === jobId && setProgress(job.progress >= 1 ? null : job.progress))
  }, [jobId])
  return progress
}

const SAVE_MS = 100
type Channel = keyof AudioSettings

/** Sound settings: changes show at once and are saved shortly after, so a slider can be dragged. */
export function useAudio(): [AudioSettings | null, <C extends Channel>(channel: C, patch: Partial<AudioSettings[C]>) => void] {
  const { attempt } = useApp()
  const [audio, setAudio] = useState<AudioSettings | null>(null)
  const latest = useRef<AudioSettings | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const show = useCallback((next: AudioSettings) => {
    latest.current = next
    setAudio(next)
  }, [])
  const flush = useCallback(() => {
    if (timer.current === undefined) return
    clearTimeout(timer.current)
    timer.current = undefined
    void attempt(() => call('audio:set', latest.current!))
  }, [attempt])
  useEffect(() => {
    // What is being dragged right now is newer than any news about it.
    const stop = on('audio:changed', (next) => timer.current === undefined && show(next))
    call('audio:get').then(show, () => undefined)
    window.addEventListener('pagehide', flush)
    return () => {
      stop()
      window.removeEventListener('pagehide', flush)
      flush()
    }
  }, [show, flush])
  const change = useCallback(
    <C extends Channel>(channel: C, patch: Partial<AudioSettings[C]>): void => {
      if (!latest.current) return
      show({ ...latest.current, [channel]: { ...latest.current[channel], ...patch } })
      timer.current ??= setTimeout(flush, SAVE_MS)
    },
    [show, flush],
  )
  return [audio, change]
}

/** Screens, windows, devices and encoders to choose from. Read again whenever the window gets focus, as people open and plug things in. */
export function useCaptureOptions(): { options: CaptureOptions | null; refresh: () => void } {
  const { engine } = useApp()
  const [options, setOptions] = useState<CaptureOptions | null>(null)
  // Fails while the recorder is missing or stopped by a crash; the page already says so in its own words.
  const refresh = useCallback(() => void call('engine:captureOptions').then(setOptions, () => undefined), [])
  useEffect(() => {
    refresh()
    window.addEventListener('focus', refresh)
    return () => window.removeEventListener('focus', refresh)
  }, [refresh, engine.state])
  return { options, refresh }
}

/** How clips and recordings are written with the current settings, and how large they get. */
export function useQuality() {
  const { settings } = useApp()
  return useMemo(() => {
    const clip = clipQuality(settings)
    const recording = recordingQuality(settings) ?? clip
    return {
      clip,
      recording,
      clipBytes: estimateBytes(clip, settings.clipLengthSec),
      recordingBytesPerHour: ((recording.videoKbps + recording.audioKbps * recording.audioTracks) * 1000 * 3600) / 8,
    }
  }, [settings])
}
