import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react'

export interface Player {
  ref: RefObject<HTMLVideoElement | null>
  playing: boolean
  /** The file could not be read, or it has no picture this computer can show */
  failed: boolean
  volume: number
  muted: boolean
  rate: number
  loop: boolean
  /** Where it is now, or will be once the picture has arrived */
  at: () => number
  play: () => void
  pause: () => void
  toggle: () => void
  /** Safe to call on every pointer move: only the latest position is fetched */
  seek: (ms: number) => void
  seekBy: (ms: number) => void
  /** Goes on or back by single pictures */
  step: (frames: number) => void
  setVolume: (volume: number) => void
  toggleMute: () => void
  setRate: (rate: number) => void
  toggleLoop: () => void
  reload: () => void
}

const VOLUME_KEY = 'library.volume'
const LOOP_KEY = 'library.loop'
const savedVolume = (): number => {
  const value = Number(localStorage.getItem(VOLUME_KEY) ?? 1)
  return value >= 0 && value <= 1 ? value : 1
}

export interface PlayerOptions {
  /** From the library, which measured the file */
  durationMs: number
  fps: number
  startMs?: number
  /** What the editor does to the volume, 0..2. The player cannot go above 1 */
  gain?: number
}

/** Drives one <video>. */
export function usePlayer({ durationMs, fps, startMs = 0, gain = 1 }: PlayerOptions): Player {
  const ref = useRef<HTMLVideoElement>(null)
  const waiting = useRef<number | null>(null)
  const [playing, setPlaying] = useState(false)
  const [failed, setFailed] = useState(false)
  const [volume, setVolumeState] = useState(savedVolume)
  const [muted, setMuted] = useState(false)
  const [rate, setRate] = useState(1)
  const [loop, setLoop] = useState(() => localStorage.getItem(LOOP_KEY) === '1')

  const first = useRef(startMs)
  useEffect(() => {
    const video = ref.current
    if (!video) return
    const sync = (): void => setPlaying(!video.paused && !video.ended)
    const landed = (): void => {
      if (waiting.current === null) return
      video.currentTime = waiting.current / 1000
      waiting.current = null
    }
    const ready = (): void => {
      // Some computers play only the sound of HEVC videos, without calling that an error.
      if (!video.videoWidth) setFailed(true)
      if (first.current > 0) video.currentTime = first.current / 1000
      first.current = 0
    }
    const fail = (): void => setFailed(true)
    const listeners: [string, () => void][] = [['play', sync], ['pause', sync], ['ended', sync], ['seeked', landed], ['loadedmetadata', ready], ['error', fail]]
    listeners.forEach(([name, run]) => video.addEventListener(name, run))
    // It may have begun to play before anybody listened.
    sync()
    if (video.readyState > 0) ready()
    return () => listeners.forEach(([name, run]) => video.removeEventListener(name, run))
  }, [])

  useEffect(() => {
    if (!ref.current) return
    ref.current.volume = Math.min(1, volume * gain)
    ref.current.muted = muted
  }, [volume, muted, gain])
  useEffect(() => {
    const video = ref.current
    // Loading a file sets the speed back to the default.
    if (video) video.defaultPlaybackRate = video.playbackRate = rate
  }, [rate])

  // play() rejects when the file cannot be read; the error event already covers that.
  const play = useCallback(() => void ref.current?.play().catch(() => undefined), [])
  const pause = useCallback(() => ref.current?.pause(), [])
  const toggle = useCallback(() => (ref.current?.paused || ref.current?.ended ? play() : pause()), [play, pause])
  const at = useCallback(() => waiting.current ?? (ref.current?.currentTime ?? 0) * 1000, [])
  const seek = useCallback(
    (ms: number) => {
      const video = ref.current
      if (!video) return
      const target = Math.min(Math.max(ms, 0), durationMs)
      if (video.seeking) waiting.current = target
      else video.currentTime = target / 1000
    },
    [durationMs],
  )
  const seekBy = useCallback((ms: number) => seek(at() + ms), [seek, at])
  const step = useCallback(
    (frames: number) => {
      pause()
      // Aims at the middle of a picture, so rounding never lands on its neighbour.
      seek(((Math.floor((at() * fps) / 1000 + 0.01) + frames + 0.5) * 1000) / fps)
    },
    [pause, seek, at, fps],
  )
  const setVolume = useCallback((next: number) => {
    setVolumeState(next)
    setMuted(false)
    localStorage.setItem(VOLUME_KEY, String(next))
  }, [])
  const toggleMute = useCallback(() => setMuted((on) => !on), [])
  const toggleLoop = useCallback(() => setLoop((on) => (localStorage.setItem(LOOP_KEY, on ? '0' : '1'), !on)), [])
  const reload = useCallback(() => {
    setFailed(false)
    ref.current?.load()
  }, [])

  return useMemo(
    () => ({ ref, playing, failed, volume, muted, rate, loop, at, play, pause, toggle, seek, seekBy, step, setVolume, toggleMute, setRate, toggleLoop, reload }),
    [playing, failed, volume, muted, rate, loop, at, play, pause, toggle, seek, seekBy, step, setVolume, toggleMute, toggleLoop, reload],
  )
}

/**
 * Something that follows the video's position, which changes on every frame while playing. The component renders again
 * only when the result changes, so `read` should round as far as it can.
 */
export function useVideoTime<T extends string | number | boolean | null>(ref: RefObject<HTMLVideoElement | null>, read: (ms: number) => T): T {
  const [value, setValue] = useState(() => read((ref.current?.currentTime ?? 0) * 1000))
  const latest = useRef(read)
  latest.current = read
  useEffect(() => {
    const video = ref.current
    if (!video) return
    let frame = 0
    const update = (): void => setValue(latest.current(video.currentTime * 1000))
    const tick = (): void => {
      update()
      frame = requestAnimationFrame(tick)
    }
    const start = (): void => {
      cancelAnimationFrame(frame)
      tick()
    }
    const stop = (): void => {
      cancelAnimationFrame(frame)
      update()
    }
    const listeners: [string, () => void][] = [['play', start], ['pause', stop], ['ended', stop], ['seeking', update], ['seeked', update], ['loadedmetadata', update]]
    listeners.forEach(([name, run]) => video.addEventListener(name, run))
    if (video.paused) update()
    else start()
    return () => {
      cancelAnimationFrame(frame)
      listeners.forEach(([name, run]) => video.removeEventListener(name, run))
    }
  }, [ref])
  // What it is read from may have changed since the video last moved.
  const now = read((ref.current?.currentTime ?? 0) * 1000)
  // When a cut changes the interpretation of the current frame, the next seek
  // may return to the previous index. Synchronize before that event arrives.
  useEffect(() => {
    if (ref.current?.paused && value !== now) setValue(now)
  }, [ref, value, now])
  return ref.current?.paused !== false ? now : value
}
