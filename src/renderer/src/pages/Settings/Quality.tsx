import { estimateBytes } from '@shared/bitrate'
import { DISCORD_LIMIT_BYTES, VIDEO_KBPS } from '@shared/constants'
import type { QualityMode, RateControl, VideoCodec, VideoSettings } from '@shared/types'
import { Segmented, Select, Slider, Switch } from '@/components/ui'
import { formatSize, lengthInWords } from '@/lib/format'
import { useQuality } from '@/lib/live'
import { useApp } from '@/lib/store'
import { entryOf, say } from './catalog'
import { Choices, type Choice } from './Choices'
import { useData, useDraft } from './data'
import { Facts, NumberField, Panel, Setting } from './parts'
import { bytesPerHour, sizesOf } from './picture'
import { HEIGHT_NAMES, mbps, VIDEO_NAMES } from './values'

function Mode() {
  const { now: { settings }, change } = useData()
  const { discordLimit, clipLengthSec } = settings
  const option = (value: QualityMode, title: string, hint: string, tag?: string): Choice<QualityMode> => {
    const { clip, hour } = sizesOf(value, settings)
    return { value, title, hint, tag, figures: [clip, hour] }
  }
  return (
    <Setting id="qualityMode" wide>
      <Choices<QualityMode>
        label="What matters most"
        value={settings.qualityMode}
        columns={[`${lengthInWords(clipLengthSec * 1000)}`, 'An hour']}
        onChange={(qualityMode) => change({ qualityMode })}
        options={[
          option('fit', 'Fits Discord', `The best picture that stays under Discord’s ${formatSize(DISCORD_LIMIT_BYTES[discordLimit])}. Longer clips look softer.`, 'Recommended'),
          option('high', 'Best picture', 'Sharp at any length. Most clips are too big for Discord, unless you post a smaller copy.'),
          option('custom', 'Choose myself', 'Set the picture size, the kind of video and the file size by hand.'),
        ]}
      />
    </Setting>
  )
}

/** The values set by hand. Found by a search while they are not in use, changing one of them puts them to use. */
function useVideo() {
  const { now: { settings }, change } = useData()
  const custom = settings.qualityMode === 'custom'
  return {
    video: settings.video,
    note: custom ? null : 'Changing this switches the picture to “Choose myself”.',
    changeVideo: (video: Partial<VideoSettings>): void => change(custom ? { video } : { qualityMode: 'custom', video }),
  }
}

function Height() {
  const { video, note, changeVideo } = useVideo()
  return (
    <Setting id="height" note={note}>
      <Segmented
        label="Picture size" value={video.height} onChange={(height) => changeVideo({ height })}
        options={([720, 1080, 1440, 2160] as const).map((value) => ({ value, label: HEIGHT_NAMES[value] }))}
      />
    </Setting>
  )
}

const CODEC_HINTS: Record<VideoCodec, string> = {
  h264: 'Plays everywhere: on Discord, on phones and on old computers.',
  hevc: 'About a third smaller for the same look. It may not play on Discord or on other computers, and here such clips can be cut but not edited in other ways.',
  av1: 'The smallest files for the same look. Older phones, computers and some Discord apps may not play it.',
}

function Codec() {
  const { options } = useData()
  const { video, note, changeVideo } = useVideo()
  const possible = new Set(options?.encoders.map(({ codec }) => codec))
  const missing = options !== null && !possible.has(video.codec)
  const shown = (['h264', 'hevc', 'av1'] as const).filter((codec) => possible.has(codec) || codec === video.codec || codec === 'h264')
  return (
    <Setting id="codec" wide note={note}>
      <Choices<VideoCodec>
        label="Kind of video" value={video.codec} onChange={(codec) => changeVideo({ codec })}
        options={shown.map((value) => ({
          value, title: VIDEO_NAMES[value], tag: value === 'h264' ? 'Recommended' : undefined,
          hint: missing && value === video.codec ? <span className="set-warn">Nothing in this computer can make {VIDEO_NAMES[value]}. Choose another one.</span> : CODEC_HINTS[value],
        }))}
      />
    </Setting>
  )
}

function Rate() {
  const { now: { settings } } = useData()
  const { video, note, changeVideo } = useVideo()
  const size = sizesOf('custom', settings).clip
  const result = `About ${size} for ${lengthInWords(settings.clipLengthSec * 1000)}`
  const rate = (
    <div className="set-inline">
      <NumberField
        label="Rate" unit="Mbps" min={VIDEO_KBPS.min / 1000} max={VIDEO_KBPS.max / 1000} digits={1} step={1} value={video.kbps / 1000}
        onChange={(value) => changeVideo({ kbps: Math.round(value * 1000) })}
      />
      <span className="set-soft">{result}</span>
    </div>
  )
  return (
    <Setting id="rateControl" wide note={note}>
      <Choices<RateControl>
        label="What decides the file size" value={video.rateControl} onChange={(rateControl) => changeVideo({ rateControl })}
        options={[
          { value: 'quality', title: 'Same look throughout', tag: 'CQP', hint: 'Every clip looks equally good. Busy scenes make larger files.', extra: <Level result={result} /> },
          { value: 'vbr', title: 'About a set rate', tag: 'VBR', hint: 'Sizes stay predictable, with some room for busy scenes.', extra: rate },
          { value: 'cbr', title: 'Exactly a set rate', tag: 'CBR', hint: 'Always the same size, even when nothing moves.', extra: rate },
        ]}
      />
    </Setting>
  )
}

function Level({ result }: { result: string }) {
  const { video, changeVideo } = useVideo()
  const [level, setLevel] = useDraft(video.quality, (quality) => changeVideo({ quality }))
  return (
    <div className="set-level">
      <Slider label="Quality" min={1} max={100} value={level} onChange={setLevel} />
      <span className="set-value">{level}</span>
      <div className="set-ends"><span>Smaller files</span><span>Better picture</span></div>
      <p className="set-soft">{result}, more when a lot moves.</p>
    </div>
  )
}

function Fps() {
  const { now: { settings }, change } = useData()
  return (
    <Setting id="fps">
      <Segmented
        label="Smoothness" value={settings.fps} options={([30, 60, 120] as const).map((value) => ({ value, label: `${value} fps` }))}
        onChange={(fps) => change({ fps })}
      />
    </Setting>
  )
}

function Recordings() {
  const { now: { settings }, change } = useData()
  const hour = (recordingQuality: 'same' | 'high'): string => sizesOf('fit', { ...settings, recordingQuality }).hour
  const squeezed = settings.qualityMode === 'fit'
  return (
    <Setting
      id="recordingQuality" off={!squeezed && 'Recordings look like clips now. This only matters while clips are made to fit Discord.'}
      note={squeezed && `An hour takes about ${hour('high')} in better quality, or ${hour('same')} like clips.`}
    >
      <Segmented
        label="Quality of recordings" value={squeezed ? settings.recordingQuality : 'same'}
        options={[{ value: 'high', label: 'Better' }, { value: 'same', label: 'Like clips' }]} onChange={(recordingQuality) => change({ recordingQuality })}
      />
    </Setting>
  )
}

function Format() {
  const { now: { settings }, change } = useData()
  return (
    <Setting id="recordingFormat">
      <Segmented
        label="File type of recordings" value={settings.recordingFormat} options={[{ value: 'mp4', label: 'MP4' }, { value: 'mkv', label: 'MKV' }]}
        onChange={(recordingFormat) => change({ recordingFormat })}
      />
    </Setting>
  )
}

function Encoder() {
  const { now: { settings }, change, options } = useData()
  const { engine } = useApp()
  const { clip } = useQuality()
  // Only these can write the kind of video that is chosen. The recorder treats any other as automatic.
  const usable = options?.encoders.filter(({ codec }) => codec === clip.codec) ?? []
  const value = usable.some(({ id }) => id === settings.video.encoder) ? settings.video.encoder : 'auto'
  return (
    <Setting id="encoder" note={engine.encoder && `In use now: ${engine.encoder}.`}>
      <Select
        label="What compresses the video" value={value}
        options={[{ value: 'auto', label: 'Automatic' }, ...usable.map(({ id, name }) => ({ value: id, label: name }))]}
        onChange={(encoder) => change({ video: { encoder } })}
      />
    </Setting>
  )
}

function PausePreview() {
  const { about, now: { settings }, change } = useData()
  return (
    <Setting id="pausePreview">
      <Switch label={say(entryOf('pausePreview').title, about)} checked={settings.pausePreview} onChange={(on) => change({ pausePreview: on })} />
    </Setting>
  )
}

function Effort() {
  const { now: { settings }, change } = useData()
  return (
    <Setting id="effort">
      <Segmented
        label="Effort" value={settings.video.effort} options={[{ value: 'speed', label: 'Fastest' }, { value: 'balanced', label: 'Balanced' }, { value: 'quality', label: 'Best' }]}
        onChange={(effort) => change({ video: { effort } })}
      />
    </Setting>
  )
}

function AudioRate() {
  const { now: { settings }, change } = useData()
  const { clip } = useQuality()
  const less = clip.audioKbps < settings.audioKbps
  return (
    <Setting id="audioKbps" note={less && `Clips this long only have room for ${clip.audioKbps} kbps when they have to fit Discord.`}>
      <Select
        label="Sound quality" value={settings.audioKbps} options={([96, 128, 160, 192, 256, 320] as const).map((value) => ({ value, label: `${value} kbps` }))}
        onChange={(audioKbps) => change({ audioKbps })}
      />
    </Setting>
  )
}

export const QUALITY = {
  qualityMode: Mode, height: Height, codec: Codec, rateControl: Rate, fps: Fps, recordingQuality: Recordings, recordingFormat: Format,
  pausePreview: PausePreview, encoder: Encoder, effort: Effort, audioKbps: AudioRate,
}

/** Clips and recordings side by side, because they can be made differently. */
export function QualityAside() {
  const { now: { settings }, storage } = useData()
  const { clip, recording, clipBytes } = useQuality()
  const { engine } = useApp()
  const both = (read: (quality: typeof clip) => string): [string, string] => [read(clip), read(recording)]
  const rows: [string, [string, string]][] = [
    ['Picture', both(({ height }) => HEIGHT_NAMES[height as keyof typeof HEIGHT_NAMES])],
    ['Smoothness', both(({ fps }) => `${fps} fps`)],
    // Set by hand, only the person can say how it looks.
    ...(settings.qualityMode === 'custom' ? [] : [['Look', both(({ rating }) => ({ good: 'Sharp', soft: 'A little soft', poor: 'Blurry' })[rating])] as [string, [string, string]]]),
    ...(settings.advanced
      ? ([
          ['Video', both(({ codec }) => VIDEO_NAMES[codec])],
          ['Video rate', both(({ videoKbps }) => mbps(videoKbps))],
          ['Sound rate', both(({ audioKbps, audioTracks }) => `${audioTracks > 1 ? `${audioTracks} × ` : ''}${audioKbps} kbps`)],
        ] as [string, [string, string]][])
      : []),
    ['A minute', both((quality) => formatSize(estimateBytes(quality, 60)))],
  ]
  const free = storage?.diskFreeBytes
  return (
    <Panel title="What you get">
      <table className="set-table">
        <thead><tr><td /><th scope="col">Clips</th><th scope="col">Recordings</th></tr></thead>
        <tbody>{rows.map(([name, values]) => <tr key={name}><th scope="row">{name}</th>{values.map((value, index) => <td key={index}>{value}</td>)}</tr>)}</tbody>
      </table>
      <Facts
        rows={[
          ['Each clip', `About ${formatSize(clipBytes)}`],
          !!free && ['Room left', `About ${Math.max(1, Math.round(free / bytesPerHour(recording))).toLocaleString('en')} h of recording`],
          !!engine.encoder && ['Made by', engine.encoder],
        ]}
      />
    </Panel>
  )
}
