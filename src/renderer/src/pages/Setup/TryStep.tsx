import { useCallback, useEffect, useState } from 'react'
import { Play } from '@phosphor-icons/react'
import { canPost, mainServer, placeName } from '@shared/discord'
import type { Clip } from '@shared/types'
import { HotkeyField } from '@/components/HotkeyField'
import { Button, IconButton, KeyCaps, Note, Row, Switch, UploadBadge } from '@/components/ui'
import { call, mediaUrl } from '@/lib/api'
import { formatSize, lengthInWords } from '@/lib/format'
import { useApp } from '@/lib/store'
import { needsFnKey } from '../Settings/accelerator'
import { Step, type StepNav } from './Step'

export function TryStep({ nav, since }: { nav: StepNav; since: number }) {
  const { engine, clips, settings, discord, info } = useApp()
  const first = clips.findLast((clip) => clip.kind === 'clip' && clip.createdAt >= since)
  const { problem, turnOn } = useClipping()
  const broken = engine.state === 'missing' || engine.state === 'crashed'
  const goesTo = settings.autoUpload && canPost(discord) ? mainServer(discord) : null

  if (first) {
    return (
      <Step nav={nav} title="That’s your first clip" intro={<p>Play it to check the picture and the sound. It’s in your library, ready to watch, trim or share.</p>} next={{ label: 'Finish setup' }}>
        <FirstClip clip={first} />
        <AtLogin />
      </Step>
    )
  }
  if (broken) {
    return (
      <Step nav={nav} title="You’re nearly done" intro={<p>Your choices are saved. The one thing that isn’t working yet is the recorder.</p>} next={{ label: 'Finish setup' }}>
        {engine.state === 'missing' ? (
          <Note tone="bad">The recorder isn’t part of this copy of {info.name}, so it can’t save clips yet. Installing {info.name} again should fix it.</Note>
        ) : (
          <Problem text={engine.error ?? 'The recorder stopped working.'} action="Start it again" run={async () => void (await call('engine:restart'), await turnOn())} />
        )}
      </Step>
    )
  }
  return (
    <Step
      nav={nav}
      title="Try it now"
      intro={
        <>
          <p>Do something on your screen, then save it. You can press the shortcut from any app.</p>
          {goesTo && <p>This one goes to {placeName(goesTo)} too, so check what’s on your screen first.</p>}
        </>
      }
      next={{ label: 'Finish without trying', secondary: true }}
    >
      {problem ? <Problem text={problem} action="Try again" run={turnOn} /> : <Stage ready={engine.clipping} />}
      <AtLogin />
    </Step>
  )
}

/** Turns clipping on when the step opens, or as soon as the recorder is able to. */
function useClipping() {
  const { engine } = useApp()
  const [problem, setProblem] = useState<string | null>(null)
  const usable = engine.state === 'ready' || engine.state === 'stopped'
  const turnOn = useCallback(async () => {
    setProblem(null)
    try {
      await call('engine:setClipping', true)
    } catch (error) {
      setProblem(error instanceof Error ? error.message : String(error))
    }
  }, [])
  useEffect(() => {
    if (usable && !engine.clipping) void turnOn()
    // Only when the recorder becomes usable: someone may turn clipping off again on purpose.
  }, [usable, turnOn])
  return { problem, turnOn }
}

function Stage({ ready }: { ready: boolean }) {
  const { settings, info, attempt, updateSettings } = useApp()
  const [saving, setSaving] = useState(false)
  const { saveClip } = settings.hotkeys
  const save = async (): Promise<void> => {
    setSaving(true)
    await attempt(() => call('engine:saveClip'))
    setSaving(false)
  }
  return (
    <>
      <div className="setup-stage" role="status">
        {!ready ? (
          <p>Starting the recorder</p>
        ) : saveClip ? (
          <>
            <p>Clipping is on. To save the last {lengthInWords(settings.clipLengthSec * 1000)}, press</p>
            <KeyCaps accelerator={saveClip} />
            {needsFnKey(saveClip, info.platform) && <p>On most Mac keyboards, hold fn as well.</p>}
          </>
        ) : (
          <p>Clipping is on.</p>
        )}
      </div>
      <div className="group">
        <Row title="Nothing happening?" hint="Another app may be using those keys. Choose others, or save a clip with the button.">
          <Button disabled={!ready || saving} onClick={() => void save()}>{saving ? 'Saving…' : 'Save clip'}</Button>
        </Row>
        <Row title="Shortcut" hint="Works in any app or game. Click it to choose different keys.">
          <HotkeyField label="Save a clip" value={saveClip} onChange={(keys) => void updateSettings({ hotkeys: { saveClip: keys } })} />
        </Row>
      </div>
    </>
  )
}

/** Without this, many people find out too late that nothing was being kept. */
function AtLogin() {
  const { info, settings, updateSettings } = useApp()
  const title = `Open ${info.name} when I turn on my computer`
  return (
    <div className="group">
      <Row title={title} hint="So it is ready before you play. It keeps running when you close the window.">
        <Switch label={title} checked={settings.launchAtLogin} onChange={(launchAtLogin) => void updateSettings({ launchAtLogin })} />
      </Row>
    </div>
  )
}

function FirstClip({ clip }: { clip: Clip }) {
  const [playing, setPlaying] = useState(false)
  return (
    <section className="setup-panel setup-first">
      <div className="setup-player">
        {playing ? (
          <video src={mediaUrl('video', clip.id)} controls autoPlay />
        ) : (
          <>
            {clip.hasThumbnail && <img src={mediaUrl('thumb', clip.id)} alt="" />}
            <IconButton label="Play your clip" icon={<Play weight="fill" />} onClick={() => setPlaying(true)} />
          </>
        )}
      </div>
      <div className="setup-line" role="status">
        <div>
          <h2>{clip.title}</h2>
          <p>{lengthInWords(clip.durationMs)}, {formatSize(clip.sizeBytes)}</p>
        </div>
        <UploadBadge clip={clip} />
      </div>
    </section>
  )
}

function Problem({ text, action, run }: { text: string; action: string; run: () => Promise<void> }) {
  const { attempt } = useApp()
  const [busy, setBusy] = useState(false)
  const go = async (): Promise<void> => {
    setBusy(true)
    await attempt(run)
    setBusy(false)
  }
  return (
    <Note tone="bad">
      {text}
      <Button disabled={busy} onClick={() => void go()}>{busy ? 'Starting' : action}</Button>
    </Note>
  )
}
