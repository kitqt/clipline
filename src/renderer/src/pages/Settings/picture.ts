// What a choice of quality means in megabytes.
import { clipQuality, estimateBytes, recordingQuality, type Quality } from '@shared/bitrate'
import type { QualityMode, Settings } from '@shared/types'
import { formatSize } from '@/lib/format'

export const bytesPerHour = ({ videoKbps, audioKbps, audioTracks }: Quality): number => ((videoKbps + audioKbps * audioTracks) * 1000 * 3600) / 8

/** What choosing this would mean for a clip of the current length and for an hour of recording. */
export function sizesOf(mode: QualityMode, settings: Settings): { clip: string; hour: string } {
  const chosen = { ...settings, qualityMode: mode }
  const clip = clipQuality(chosen)
  return { clip: formatSize(estimateBytes(clip, settings.clipLengthSec)), hour: formatSize(bytesPerHour(recordingQuality(chosen) ?? clip)) }
}
