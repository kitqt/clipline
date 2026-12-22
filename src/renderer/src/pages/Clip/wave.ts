// The loudness of a clip over time, for the timeline.
import { useEffect, useState } from 'react'
import type { Clip } from '@shared/types'
import { mediaUrl } from '@/lib/api'
import { fromFraction, type View } from './view'

/** Reading the sound means loading the whole file, so only for files that take a moment and not a minute. */
const LONGEST_MS = 5 * 60_000
const LARGEST_BYTES = 250 * 1024 * 1024
const RATE = 8000
export const PEAKS_PER_SEC = 100

export const hasWave = ({ audioTracks, durationMs, sizeBytes }: Clip): boolean => audioTracks > 0 && durationMs <= LONGEST_MS && sizeBytes <= LARGEST_BYTES

export function peaksOf(samples: Float32Array, rate: number): Float32Array {
  const size = rate / PEAKS_PER_SEC
  return Float32Array.from({ length: Math.ceil(samples.length / size) }, (_, index) => {
    let peak = 0
    for (let at = Math.floor(index * size), end = Math.min(samples.length, (index + 1) * size); at < end; at++) peak = Math.max(peak, Math.abs(samples[at]!))
    return peak
  })
}

/** Null until it is known, and for good when it cannot be read: then the timeline does without. */
export function useWave(clip: Clip): Float32Array | null {
  const [peaks, setPeaks] = useState<Float32Array | null>(null)
  const wanted = hasWave(clip)
  useEffect(() => {
    if (!wanted) return
    const stop = new AbortController()
    const read = async (): Promise<void> => {
      const file = await (await fetch(mediaUrl('video', clip.id), { signal: stop.signal })).arrayBuffer()
      const sound = await new OfflineAudioContext(1, 1, RATE).decodeAudioData(file)
      if (!stop.signal.aborted) setPeaks(peaksOf(sound.getChannelData(0), RATE))
    }
    read().catch(() => undefined)
    return () => {
      stop.abort()
      setPeaks(null)
    }
  }, [clip.id, wanted])
  return peaks
}

/** An outline around the middle of a box, one step every two pixels. `gain` is the volume the editor gives it. */
export function wavePath(peaks: Float32Array, view: View, width: number, height: number, gain: number): string {
  const steps = Math.max(1, Math.floor(width / 2))
  const heights = Array.from({ length: steps }, (_, index) => {
    const from = Math.floor((fromFraction(index / steps, view) / 1000) * PEAKS_PER_SEC)
    const to = Math.max(from + 1, Math.floor((fromFraction((index + 1) / steps, view) / 1000) * PEAKS_PER_SEC))
    let peak = 0
    for (let at = from; at < to && at < peaks.length; at++) peak = Math.max(peak, peaks[at]!)
    // Never quite nothing, so silence still reads as a line.
    return Math.max(0.5, (Math.min(1, peak * gain) * height) / 2)
  })
  const line = (sign: number) => heights.map((half, index) => `${index * 2} ${(height / 2 + sign * half).toFixed(1)}`)
  return `M${[...line(-1), ...line(1).reverse()].join('L')}Z`
}
