import { estimateBytes } from '@shared/bitrate'
import { DISCORD_LIMIT_BYTES, MAX_CLIP_SEC, MIN_CLIP_SEC } from '@shared/constants'
import { ClipLengthField } from '@/components/ClipLengthField'
import { KeyCaps, Segmented, Switch } from '@/components/ui'
import { formatSize, lengthInWords } from '@/lib/format'
import { useQuality } from '@/lib/live'
import { useData } from './data'
import { Facts, Leap, NumberField, Panel, Setting } from './parts'
import { HEIGHT_NAMES } from './values'

function ClipLength() {
  const { now: { settings }, change } = useData()
  return (
    <Setting id="clipLength" wide>
      <ClipLengthField value={settings.clipLengthSec} onChange={(clipLengthSec) => change({ clipLengthSec })} />
    </Setting>
  )
}

function ShortClip() {
  const { now: { settings }, change } = useData()
  const { shortClipSec, clipLengthSec, hotkeys } = settings
  const note = shortClipSec >= clipLengthSec ? 'This is as long as a whole clip, so both save the same.' : hotkeys.saveShortClip ? null : <>It has no shortcut yet. <Leap to="shortcuts">Choose one</Leap></>
  return (
    <Setting id="shortClip" note={note}>
      <NumberField label="Short clip length" unit="seconds" min={MIN_CLIP_SEC} max={MAX_CLIP_SEC} step={5} value={shortClipSec} onChange={(seconds) => change({ shortClipSec: seconds })} />
    </Setting>
  )
}

function OnLaunch() {
  const { about, now: { settings }, change } = useData()
  return (
    <Setting id="clippingOnLaunch">
      <Switch label={`Start clipping when ${about.name} opens`} checked={settings.clippingOnLaunch} onChange={(clippingOnLaunch) => change({ clippingOnLaunch })} />
    </Setting>
  )
}

function Fresh() {
  const { now: { settings }, change } = useData()
  return (
    <Setting id="freshAfterClip">
      <Switch label="Start fresh after each clip" checked={settings.freshAfterClip} onChange={(freshAfterClip) => change({ freshAfterClip })} />
    </Setting>
  )
}

function Pointer() {
  const { now: { settings }, change } = useData()
  return (
    <Setting id="showCursor">
      <Switch label="Show the mouse pointer" checked={settings.showCursor} onChange={(showCursor) => change({ showCursor })} />
    </Setting>
  )
}

function Transition() {
  const { now: { settings }, change } = useData()
  return (
    <Setting id="sceneTransition">
      <Segmented
        label="When the scene changes" value={settings.sceneTransition} options={[{ value: 'cut', label: 'Cut' }, { value: 'fade', label: 'Fade' }]}
        onChange={(sceneTransition) => change({ sceneTransition })}
      />
    </Setting>
  )
}

export const CLIPS = { clipLength: ClipLength, shortClip: ShortClip, clippingOnLaunch: OnLaunch, freshAfterClip: Fresh, showCursor: Pointer, sceneTransition: Transition }

export function ClipsAside() {
  const { now: { settings }, storage } = useData()
  const { clip, clipBytes } = useQuality()
  const { clipLengthSec, shortClipSec, discordLimit, hotkeys } = settings
  const limit = DISCORD_LIMIT_BYTES[discordLimit]
  const room = storage?.diskFreeBytes ? Math.floor(storage.diskFreeBytes / clipBytes) : null
  const shortSec = Math.min(shortClipSec, clipLengthSec)
  return (
    <Panel title="What you get">
      <Facts
        rows={[
          ['A clip', `${lengthInWords(clipLengthSec * 1000)}, about ${formatSize(clipBytes)}`],
          ['A short clip', `${lengthInWords(shortSec * 1000)}, about ${formatSize(estimateBytes(clip, shortSec))}`],
          ['Picture', `${HEIGHT_NAMES[clip.height as keyof typeof HEIGHT_NAMES]}, ${clip.fps} fps`],
          ['Fits on Discord', clipBytes <= limit ? `Yes, the limit is ${formatSize(limit)}` : `No, the limit is ${formatSize(limit)}`],
          ['Memory while clipping', `About ${formatSize(clipBytes)}`],
          room !== null && ['Room on this disk', `About ${room.toLocaleString('en')} clips`],
          hotkeys.saveClip !== null && ['Shortcut', <KeyCaps accelerator={hotkeys.saveClip} />],
        ]}
      />
      <p className="set-aside-text">The picture and the file size are set under <Leap to="quality">Quality</Leap>.</p>
    </Panel>
  )
}
