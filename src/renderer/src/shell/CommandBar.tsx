// The bar at the top of every page: what the app is for, always one click away.
import {
  Camera, CaretDown, DiscordLogo, HardDrives, GearSix, EyeSlash, Flag, Microphone, MicrophoneSlash, PauseCircle, Record as RecordIcon, Scissors, Stack, Stop, WarningOctagon,
} from '@phosphor-icons/react'
import { estimateBytes } from '@shared/bitrate'
import { CLIP_LENGTHS_SEC } from '@shared/constants'
import { mainServer, openServers, placeName } from '@shared/discord'
import { shownScene } from '@shared/scenes'
import { useMenu, usePopover, type MenuEntry } from '@/components/Menu'
import { Button, IconButton, KeyCaps, Switch } from '@/components/ui'
import { useCapture, useRecordingTime } from '@/components/useCapture'
import { call } from '@/lib/api'
import { formatDuration, formatSize, lengthInWords } from '@/lib/format'
import { useAudio, useQuality, useScenes } from '@/lib/live'
import { noAutomatic, signedInWords } from '@/lib/servers'
import { useApp } from '@/lib/store'
import { postingOf } from '@/pages/Home/home'
import { Brand } from './Brand'
import { useFit } from './useFit'
import { useRef, type ReactNode } from 'react'
import './CommandBar.css'

export function CommandBar({ children }: { children: ReactNode }) {
  const capture = useCapture()
  const space = useRef<HTMLDivElement>(null)
  const bar = useFit(space)
  return (
    <header className="bar" aria-label="Capture" ref={bar}>
      <Brand />
      {children}
      <div className="bar-space" ref={space} />
      <Uploads />
      <div className="bar-line" />
      <Mic />
      <IconButton label="Take a screenshot" icon={<Camera />} disabled={!capture.canShoot} onClick={capture.screenshot} />
      <Recording capture={capture} />
      <SaveClip capture={capture} />
    </header>
  )
}

export function BufferSwitch() {
  const capture = useCapture()
  return <Clipping capture={capture} />
}

type Capture = ReturnType<typeof useCapture>

function Clipping({ capture: { screen, canSwitch, setClipping } }: { capture: Capture }) {
  const { engine, settings, go } = useApp()
  const broken = engine.state === 'crashed' || engine.state === 'missing'
  if (screen.blocked || broken) {
    return (
      <button type="button" className="bar-problem" onClick={() => go('home')}>
        {broken ? <WarningOctagon weight="fill" /> : <EyeSlash weight="fill" />}
        {broken ? 'The recorder is not running' : 'Can’t see your screen'}
      </button>
    )
  }
  const { clipping } = engine
  return (
    <div className="bar-clipping" data-on={clipping}>
      <span className="bar-dot" data-tone={clipping ? 'on' : 'off'} />
      <span className="bar-words">
        {clipping ? 'Clipping on' : 'Clipping off'}
        {clipping && <small>{settings.clipLengthSec}s buffer</small>}
      </span>
      <Switch label="Clipping" checked={clipping} disabled={!canSwitch} onChange={setClipping} />
    </div>
  )
}

function SaveClip({ capture: { canSave, saving, saveClip } }: { capture: Capture }) {
  const { settings, go } = useApp()
  const { clip } = useQuality()
  const { clipLengthSec, shortClipSec, hotkeys } = settings
  const size = (seconds: number): string => `About ${formatSize(estimateBytes(clip, seconds))}`
  const { open, menu, isOpen } = useMenu('Save a different length', (): MenuEntry[] => {
    const shorter = [...new Set([...CLIP_LENGTHS_SEC, shortClipSec])].filter((seconds) => seconds < clipLengthSec).sort((a, b) => a - b)
    return [
      { heading: 'Save the last' },
      ...shorter.map((seconds) => ({ label: lengthInWords(seconds * 1000), hint: size(seconds), onSelect: () => saveClip(seconds) })),
      { label: `${lengthInWords(clipLengthSec * 1000)} (everything kept)`, hint: size(clipLengthSec), onSelect: () => saveClip() },
      'line',
      { label: 'Change clip length', onSelect: () => go('settings', 'clips') },
    ]
  })
  return (
    <div className="split" data-disabled={!canSave || undefined}>
      <Button tone="primary" icon={<Scissors weight="bold" />} disabled={!canSave} onClick={() => saveClip()}>
        {saving ? 'Saving…' : 'Save clip'}
        {hotkeys.saveClip && <KeyCaps accelerator={hotkeys.saveClip} />}
      </Button>
      <button type="button" className="btn split-more" data-tone="primary" aria-label="Save a different length" data-tip="Save a different length" aria-haspopup="menu" aria-expanded={isOpen} disabled={!canSave} onClick={open}>
        <CaretDown weight="bold" />
      </button>
      {menu}
    </div>
  )
}

function Recording({ capture: { canRecord, toggleRecording, addMarker } }: { capture: Capture }) {
  const { engine, settings } = useApp()
  const time = useRecordingTime()
  if (!engine.recording) {
    return (
      <Button className="btn bar-record" aria-label="Record" icon={<RecordIcon weight="fill" className="bar-record-sign" />} disabled={!canRecord} data-tip="Record until you stop, for longer videos" onClick={() => void toggleRecording()}>
        Record
      </Button>
    )
  }
  const keys = settings.hotkeys.addMarker
  return (
    <>
      <button type="button" className="btn bar-stop" disabled={!canRecord} aria-label="Stop recording" onClick={() => void toggleRecording()}>
        <Stop weight="fill" />
        <span>{formatDuration(time)}</span>
      </button>
      <Button className="btn bar-mark" aria-label={engine.markers ? `Mark (${engine.markers})` : 'Mark'} icon={<Flag />} data-tip="Mark this moment, so you can jump to it later" onClick={addMarker}>
        {engine.markers ? `Mark (${engine.markers})` : 'Mark'}
        {keys && <KeyCaps accelerator={keys} />}
      </Button>
    </>
  )
}

/** Only for people who made a second scene. */
export function SceneChoice() {
  const { attempt, page } = useApp()
  const scenes = useScenes()
  const { open, menu, isOpen } = useMenu('Scene', () =>
    (scenes?.scenes ?? []).map((scene) => ({
      label: scene.name,
      checked: !scenes?.quick && scene.id === scenes?.activeSceneId,
      hint: scene.hotkey && <KeyCaps accelerator={scene.hotkey} />,
      onSelect: () => void attempt(() => call('scenes:activate', scene.id)),
    })), 'end')
  // The Scenes page has them all in full view.
  if (!scenes || scenes.scenes.length < 2 || page === 'scenes') return null
  return (
    <>
      <Button tone="quiet" icon={<Stack />} data-tip="Switch scene" aria-haspopup="menu" aria-expanded={isOpen} onClick={open}>
        <span className="bar-scene">{shownScene(scenes)?.name}</span>
        <CaretDown className="caret" weight="bold" />
      </Button>
      {menu}
    </>
  )
}

function Mic() {
  const [audio, change] = useAudio()
  if (!audio) return null
  const { muted } = audio.mic
  return (
    <IconButton
      label={muted ? 'Your microphone is off in clips. Turn it on' : 'Turn your microphone off in clips'} aria-pressed={muted} data-tone={muted ? 'danger' : 'quiet'}
      icon={muted ? <MicrophoneSlash weight="fill" /> : <Microphone />} onClick={() => change('mic', { muted: !muted })}
    />
  )
}

/** Says whether new clips are posted, and changes it, on every page. */
function Uploads() {
  const { settings, discord, uploads, clips, info } = useApp()
  const { open, popover, isOpen } = usePopover('Discord uploads', (close) => <UploadsPanel close={close} />, 'end')
  const active = clips.filter(({ upload }) => upload.state === 'uploading' || upload.state === 'queued').length

  const posting = postingOf(discord, settings, uploads)
  // Whoever only uploads by hand needs no main server, so that is no reason for a warning.
  const state = posting !== 'blocked' ? posting : settings.autoUpload ? 'broken' : openServers(discord).length ? 'off' : 'none'
  const words = {
    none: info.discordConfigured ? noAutomatic(discord)?.short : 'Local only', broken: noAutomatic(discord)?.short,
    off: 'Auto-upload off', paused: 'Uploads paused', on: active ? `Uploading ${active}` : 'Auto-upload on',
  }[state]
  return (
    <>
      <button type="button" className="btn bar-uploads" aria-label={words} data-tip={words} data-state={state} aria-haspopup="dialog" aria-expanded={isOpen} onClick={open}>
        {!info.discordConfigured ? <HardDrives /> : state === 'paused' ? <PauseCircle weight="fill" /> : <DiscordLogo weight="fill" />}
        <span>{words}</span>
        <CaretDown className="caret" weight="bold" />
      </button>
      {popover}
    </>
  )
}

function UploadsPanel({ close }: { close: () => void }) {
  const { settings, updateSettings, discord, openSignIn, uploads, attempt, go, info } = useApp()
  const leave = (then: () => void) => (): void => {
    close()
    then()
  }
  if (!info.discordConfigured) {
    return <><h2>Local capture</h2><p>Clips are saved on this computer. Discord sharing is unavailable in this build.</p><Button onClick={leave(() => go('settings', 'storage'))}>Manage storage</Button></>
  }
  if (discord?.status !== 'ok') {
    const revoked = discord?.status === 'revoked'
    return (
      <>
        <h2>{revoked ? 'Your Discord sign-in has run out' : discord ? 'Sharing on Discord has changed' : 'Share clips in your Discord servers'}</h2>
        <p>
          {revoked ? 'Clips stay on this computer until you sign in again.'
            : discord ? 'Clipline now posts through its own bot. Sign in once to carry on.'
            : 'Sign in once. Then clips can be posted there automatically, or one at a time.'}
        </p>
        <Button tone="primary" icon={<DiscordLogo weight="fill" />} onClick={leave(openSignIn)}>{revoked ? 'Sign in again' : 'Sign in with Discord'}</Button>
      </>
    )
  }
  const main = mainServer(discord)
  const off = noAutomatic(discord)
  const autoUpload = settings.autoUpload && !off
  return (
    <>
      <div className="uploads-destination">
        <DiscordLogo className="discord-color" size={24} weight="fill" />
        <div><h2>Discord uploads</h2><p>{main ? placeName(main) : signedInWords(discord)}</p></div>
      </div>
      <div className="uploads-line">
        <div>
          <h3>Upload new clips automatically</h3>
          <p>{off?.full ?? (!autoUpload ? 'Choose clips to share from your library.' : uploads.paused ? 'On hold for this session.' : 'New clips are shared with everyone in the channel.')}</p>
        </div>
        <Switch label="Upload new clips automatically" checked={autoUpload} disabled={!!off} onChange={(on) => void updateSettings({ autoUpload: on })} />
      </div>
      <div className="uploads-line" data-off={!autoUpload || undefined}>
        <div>
          <h3>Pause for this session</h3>
          <p>Clips saved during the pause stay local. Reopening Clipline resumes uploads.</p>
        </div>
        <Switch label="Pause for this session" checked={autoUpload && uploads.paused} disabled={!autoUpload} onChange={(on) => void attempt(() => call('uploads:pause', on))} />
      </div>
      <Button icon={<GearSix />} onClick={leave(() => go('settings', 'discord'))}>Discord settings</Button>
    </>
  )
}
