import { DISCORD_LIMIT_BYTES, VIDEO_WIDTH } from './constants'
import type { DiscordLimit, QualityMode, RateControl, Settings, VideoCodec, VideoHeight, VideoSettings } from './types'

/** Exactly how pictures and sound are to be written. */
export interface Quality {
  codec: VideoCodec
  rateControl: RateControl
  /** With rateControl 'quality' this is only a guess, for telling people about file sizes */
  videoKbps: number
  /** 1..100, used with rateControl 'quality' */
  level: number
  audioKbps: number
  /** Sound tracks in the file: 1, or 3 when computer sound and microphone are also kept apart */
  audioTracks: 1 | 3
  width: number
  height: number
  fps: Settings['fps']
  /** good; soft = noticeably softer picture; poor = too long to look good at this limit */
  rating: 'good' | 'soft' | 'poor'
}

const AUDIO_KBPS = 160
/** Leaves room for container overhead and encoder overshoot. */
const FILL = 0.93
/** A replay starts on the keyframe before the requested moment, so it can run up to this much long. */
export const KEYFRAME_SEC = 1
const HIGH_VIDEO_KBPS = 20_000
const FULL_HD_MIN_KBPS = 4_000
const POOR_KBPS = 1_500
const FLOOR_KBPS = 300
/** For very long clips: sound gives way first, then the picture. */
const LOWEST_AUDIO_KBPS = 96
const LOWEST_VIDEO_KBPS = 120

/** Newer kinds of video need fewer bits for the same look. */
const CODEC_SHARE: Record<VideoCodec, number> = { h264: 1, hevc: 0.7, av1: 0.6 }

export interface QualityRequest {
  mode: QualityMode
  clipLengthSec: number
  limit: DiscordLimit
  fps: Settings['fps']
  /** Decides in 'custom' mode */
  video?: VideoSettings
  audioKbps?: number
  separateTracks?: boolean
}

export function chooseQuality({ mode, clipLengthSec, limit, fps, video, audioKbps = AUDIO_KBPS, separateTracks = false }: QualityRequest): Quality {
  const audioTracks = separateTracks ? 3 : 1
  const base: Omit<Quality, 'videoKbps' | 'width' | 'height'> = { codec: 'h264', rateControl: 'cbr', level: 80, audioKbps, audioTracks, fps, rating: 'good' }
  if (mode === 'custom' && video) {
    const { height, codec, rateControl, kbps, quality: level } = video
    const videoKbps = rateControl === 'quality' ? guessKbps(level, height, fps, codec) : kbps
    return { ...base, codec, rateControl, level, videoKbps, ...sizeOf(height) }
  }
  if (mode !== 'fit') return { ...base, videoKbps: HIGH_VIDEO_KBPS * (fps === 120 ? 1.5 : 1), ...sizeOf(1080) }

  const total = (DISCORD_LIMIT_BYTES[limit] * 8 * FILL) / (clipLengthSec + KEYFRAME_SEC) / 1000
  // Three sound tracks cost as much as a good part of the picture, so they have to go first.
  const tracks: Quality['audioTracks'] = total - audioKbps * audioTracks < FLOOR_KBPS ? 1 : audioTracks
  const sound = Math.round(Math.min(audioKbps, Math.max(LOWEST_AUDIO_KBPS, total - FLOOR_KBPS)))
  const videoKbps = Math.round(Math.min(HIGH_VIDEO_KBPS, Math.max(LOWEST_VIDEO_KBPS, total - sound * tracks)))
  const fullHd = videoKbps >= FULL_HD_MIN_KBPS
  return {
    ...base, audioKbps: sound, audioTracks: tracks, videoKbps, ...sizeOf(fullHd ? 1080 : 720),
    rating: videoKbps < POOR_KBPS ? 'poor' : fullHd ? 'good' : 'soft',
  }
}

/** How clips are written with these settings. */
export function clipQuality(settings: Settings): Quality {
  const { qualityMode: mode, clipLengthSec, discordLimit: limit, fps, video, audioKbps, separateTracks } = settings
  return chooseQuality({ mode, clipLengthSec, limit, fps, video, audioKbps, separateTracks })
}

/** Only clips squeezed under Discord's limit look worse than they have to, so only then recordings can be better. Null = like clips. */
export function recordingQuality(settings: Settings): Quality | null {
  if (settings.recordingQuality === 'same' || settings.qualityMode !== 'fit') return null
  return clipQuality({ ...settings, qualityMode: 'high' })
}

const sizeOf = (height: VideoHeight): { width: number; height: number } => ({ width: VIDEO_WIDTH[height], height })

/** Doubles every 16 steps; level 60 is about 7 Mbps at 1080p60. Real files depend on how much moves. */
function guessKbps(level: number, height: VideoHeight, fps: number, codec: VideoCodec): number {
  const bitsPerPixel = 0.01 * 2 ** ((level - 20) / 16)
  return Math.round((VIDEO_WIDTH[height] * height * fps * bitsPerPixel * CODEC_SHARE[codec]) / 1000)
}

/** Expected file size of a full-length clip at this quality. */
export function estimateBytes(quality: Quality, clipLengthSec: number): number {
  return Math.round((totalKbps(quality) * 1000 * (clipLengthSec + KEYFRAME_SEC)) / 8)
}
const totalKbps = ({ videoKbps, audioKbps, audioTracks }: Quality): number => videoKbps + audioKbps * audioTracks

/** What is kept for clips lives in memory. Beyond this share of it the computer would slow down, so clips get shorter instead. */
const MEMORY_SHARE = 0.5
/** The longest clip that this computer can keep ready at this quality. */
export const longestClipSec = (quality: Quality, memoryBytes: number): number => Math.floor((memoryBytes * MEMORY_SHARE * 8) / 1000 / totalKbps(quality))
