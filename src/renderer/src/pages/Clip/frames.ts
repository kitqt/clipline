// Small pictures from a clip for timelines, fetched one at a time from a second, silent copy of the video.
import { useEffect, useRef, useState } from 'react'
import type { Clip } from '@shared/types'
import { mediaUrl } from '@/lib/api'

const FRAME_HEIGHT = 90
/** About 60 KB each */
const MOST_FRAMES = 400

const once = (video: HTMLVideoElement, event: string): Promise<void> =>
  new Promise((done, fail) => {
    video.addEventListener(event, () => done(), { once: true })
    video.addEventListener('error', () => fail(new Error('unreadable')), { once: true })
  })

export class FrameSource {
  private readonly video = document.createElement('video')
  private readonly frames = new Map<number, HTMLCanvasElement>()
  private readonly loaded: Promise<void>
  private readonly watchers = new Set<() => void>()
  private wanted: number[] = []
  private busy = false
  private closed = false

  constructor(private readonly clip: Clip) {
    this.video.muted = true
    this.video.preload = 'auto'
    this.loaded = once(this.video, 'loadeddata')
    this.loaded.catch(() => undefined)
    this.video.src = mediaUrl('video', clip.id)
  }

  /** Runs whenever another picture has arrived */
  watch(run: () => void): () => void {
    this.watchers.add(run)
    return () => void this.watchers.delete(run)
  }

  /** The picture at exactly this moment, or the closest one there is within `reachMs`. */
  get(ms: number, reachMs: number): HTMLCanvasElement | null {
    const exact = this.frames.get(ms)
    if (exact) return exact
    let best: number | null = null
    for (const at of this.frames.keys()) if (Math.abs(at - ms) <= reachMs && (best === null || Math.abs(at - ms) < Math.abs(best - ms))) best = at
    return best === null ? null : this.frames.get(best)!
  }

  /** Replaces what was asked for before, so nothing is fetched for a view that is gone. */
  want(moments: number[]): void {
    this.wanted = moments.filter((ms) => !this.frames.has(ms))
    // Without pictures the timeline still works, so a failure here needs no message.
    void this.fetch().catch(() => undefined)
  }

  close(): void {
    this.closed = true
    this.wanted = []
    this.video.removeAttribute('src')
    this.video.load()
  }

  private async fetch(): Promise<void> {
    if (this.busy) return
    this.busy = true
    try {
      await this.loaded
      for (let ms = this.wanted.shift(); ms !== undefined && !this.closed; ms = this.wanted.shift()) {
        const landed = once(this.video, 'seeked')
        this.video.currentTime = ms / 1000
        await landed
        if (this.closed) return
        const size = { width: Math.round((FRAME_HEIGHT * this.clip.width) / this.clip.height), height: FRAME_HEIGHT }
        const canvas = Object.assign(document.createElement('canvas'), size)
        canvas.getContext('2d')!.drawImage(this.video, 0, 0, size.width, size.height)
        if (this.frames.size >= MOST_FRAMES) this.frames.delete(this.frames.keys().next().value!)
        this.frames.set(ms, canvas)
        this.watchers.forEach((run) => run())
      }
    } finally {
      this.busy = false
    }
  }
}

/** One source for as long as the clip is open. */
export function useFrames(clip: Clip, wanted: boolean): FrameSource | null {
  const [source, setSource] = useState<FrameSource | null>(null)
  const latest = useRef(clip)
  latest.current = clip
  useEffect(() => {
    if (!wanted) return
    const made = new FrameSource(latest.current)
    setSource(made)
    return () => {
      setSource(null)
      made.close()
    }
  }, [clip.id, wanted])
  return source
}
