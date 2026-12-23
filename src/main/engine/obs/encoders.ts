// Which video encoders to use and how to set them up. Graphics hardware does the work without slowing down a game.
import type { Quality } from '@shared/bitrate'
import type { EncoderEffort, EncoderOption, VideoCodec } from '@shared/types'

type Family = 'apple' | 'nvidia' | 'amd' | 'intel' | 'processor'

export interface EncoderChoice {
  type: string
  family: Family
  codec: VideoCodec
  /** The same encoder under the name that can write a picture of another size. Only osn's rules make one necessary */
  resizing?: string
}

const NAMES: Record<Family, string> = {
  apple: 'Apple hardware', nvidia: 'NVIDIA graphics card', amd: 'AMD graphics card', intel: 'Intel graphics', processor: 'Processor',
}
const CODEC_NAMES: Record<VideoCodec, string> = { h264: 'H.264', hevc: 'HEVC', av1: 'AV1' }

/** Best first. Encoders that are too slow to keep up with a live picture are left out. */
const ENCODERS: EncoderChoice[] = [
  { type: 'com.apple.videotoolbox.videoencoder.ave.avc', family: 'apple', codec: 'h264' },
  { type: 'com.apple.videotoolbox.videoencoder.h264.gva', family: 'apple', codec: 'h264' },
  { type: 'obs_nvenc_h264_tex', family: 'nvidia', codec: 'h264', resizing: 'ffmpeg_nvenc' },
  { type: 'h264_texture_amf', family: 'amd', codec: 'h264' },
  { type: 'obs_qsv11_v2', family: 'intel', codec: 'h264' },
  { type: 'com.apple.videotoolbox.videoencoder.ave.hevc', family: 'apple', codec: 'hevc' },
  { type: 'obs_nvenc_hevc_tex', family: 'nvidia', codec: 'hevc' },
  { type: 'h265_texture_amf', family: 'amd', codec: 'hevc' },
  { type: 'obs_qsv11_hevc', family: 'intel', codec: 'hevc' },
  { type: 'obs_nvenc_av1_tex', family: 'nvidia', codec: 'av1' },
  { type: 'av1_texture_amf', family: 'amd', codec: 'av1' },
  { type: 'obs_qsv11_av1', family: 'intel', codec: 'av1' },
]
/** Always there, and always works, at the cost of processor time. */
const PROCESSOR: EncoderChoice = { type: 'obs_x264', family: 'processor', codec: 'h264' }

const usable = (available: readonly string[]): EncoderChoice[] => [...ENCODERS.filter(({ type }) => available.includes(type)), PROCESSOR]

/** Shown to the person, for example "Apple hardware (H.264)" */
export const encoderName = ({ family, codec }: EncoderChoice): string => `${NAMES[family]} (${CODEC_NAMES[codec]})`

export const encoderOptions = (available: readonly string[]): EncoderOption[] =>
  usable(available).map(({ type, family, codec }) => ({ id: type, name: NAMES[family], codec, hardware: family !== 'processor' }))

/** What to try, in this order. `wanted` counts only when it can write this codec. H.264 is the way out for the other codecs. */
export function rankEncoders(available: readonly string[], codec: VideoCodec = 'h264', wanted = 'auto'): EncoderChoice[] {
  const all = usable(available)
  const ranked = [...all.filter((choice) => choice.codec === codec), ...(codec === 'h264' ? [] : all.filter((choice) => choice.codec === 'h264'))]
  const chosen = ranked.find((choice) => choice.type === wanted && choice.codec === codec)
  return chosen ? [chosen, ...ranked.filter((choice) => choice !== chosen)] : ranked
}

/**
 * All of this happens while a game wants the same graphics card, so the balanced choice is well below OBS's own, which is
 * made for streams. On an NVIDIA card it takes less than half of the encoder's time: preset 3 instead of 5, and one pass.
 * Looking ahead, and OBS's "adaptive quantization", are not even done by the encoder: they take shaders and video memory.
 * Without B-frames, the fastest choice keeps 4 pictures in video memory instead of 12.
 */
const EFFORTS: Record<Family, Partial<Record<EncoderEffort, object>>> = {
  apple: { speed: { bframes: false }, quality: { spatial_aq_mode: 3 } },
  nvidia: { speed: { ...nvidia('p1', 'disabled', false), bf: 0 }, balanced: nvidia('p3', 'disabled', false), quality: nvidia('p5', 'qres', true) },
  amd: { speed: { preset: 'speed' }, balanced: { preset: 'balanced' }, quality: { preset: 'quality' } },
  intel: { speed: { target_usage: 'TU7' }, balanced: { target_usage: 'TU6' }, quality: { target_usage: 'TU4' } },
  processor: { speed: { preset: 'superfast' }, balanced: { preset: 'veryfast' }, quality: { preset: 'fast' } },
}
function nvidia(preset: string, multipass: string, adaptive: boolean): object {
  // The encoder that resizes knows two of these under a second name.
  return { preset, preset2: preset, multipass, lookahead: false, adaptive_quantization: adaptive, psycho_aq: adaptive }
}
/** Intel's encoder counts no further. */
const INTEL_MAX_KBPS = 65_000

/** x264's scale, where 6 less doubles the data. 16 levels do the same, as in shared/bitrate.ts. */
const quantizer = (level: number): number => 45.5 - level * 0.375

export function encoderSettings({ family, codec }: EncoderChoice, quality: Quality, effort: EncoderEffort): Record<string, unknown> {
  const limit = (kbps: number): number => Math.round(family === 'intel' ? Math.min(kbps, INTEL_MAX_KBPS) : kbps)
  return {
    ...rateControl(family, codec, quality),
    // Older Macs have no quality mode and then use this rate instead.
    bitrate: limit(quality.videoKbps),
    ...(quality.rateControl === 'vbr' ? { max_bitrate: limit(quality.videoKbps * 1.5) } : {}),
    // A key frame every second lets clips start close to the wanted moment.
    keyint_sec: 1,
    profile: codec === 'h264' ? 'high' : 'main',
    ...EFFORTS[family][effort],
  }
}

function rateControl(family: Family, codec: VideoCodec, { rateControl: kind, level }: Quality): object {
  const own = family === 'apple' || family === 'processor'
  if (kind === 'vbr') return { rate_control: own ? 'ABR' : 'VBR' }
  if (kind !== 'quality') return { rate_control: 'CBR' }
  // Measured to look like x264 at the same level.
  if (family === 'apple') return { rate_control: 'CRF', quality: Math.round(9 + level * 0.8) }
  if (family === 'processor') return { rate_control: 'CRF', crf: Math.round(quantizer(level)) }
  // AV1 counts to 63 where the others count to 51.
  return { rate_control: 'CQP', cqp: Math.round(quantizer(level) * (codec === 'av1' ? 63 / 51 : 1)) }
}
