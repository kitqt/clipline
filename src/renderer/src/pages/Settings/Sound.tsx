import { useEffect, useRef, type ReactNode } from 'react'
import type { AudioSettings, DeviceOption } from '@shared/types'
import { Meter } from '@/components/Meter'
import { Button, Checkbox, Note, Segmented, Select, Slider, Switch } from '@/components/ui'
import { useApp } from '@/lib/store'
import { allowed } from '@/lib/usePermissions'
import { useData } from './data'
import { NumberField, Panel, Setting } from './parts'
import { decibels } from './values'

const DEFAULT_DEVICE = ''

/** Volume with the live level right below it, on the same width, so the two can be compared. */
function Loudness({ channel, name }: { channel: keyof AudioSettings; name: string }) {
  const { now: { audio }, changeAudio } = useData()
  const { volume, muted } = audio[channel]
  const percent = Math.round(volume * 100)
  return (
    <div className="set-loudness" data-off={muted || undefined}>
      <span>Volume</span>
      <Slider label={`${name} volume`} min={0} max={100} value={percent} onChange={(value) => changeAudio(channel, { volume: value / 100, muted: false })} />
      <span className="set-value">{percent}%</span>
      <span>Level now</span>
      <Meter channel={channel} />
    </div>
  )
}

function Devices({ label, value, devices, onChange }: { label: string; value: string | null; devices: DeviceOption[]; onChange: (id: string | null) => void }) {
  const known = value === null || devices.some(({ id }) => id === value)
  return (
    <Select
      label={label} value={value ?? DEFAULT_DEVICE}
      options={[
        { value: DEFAULT_DEVICE, label: 'Default device' }, ...devices.map(({ id, name }) => ({ value: id, label: name })),
        ...(known ? [] : [{ value: value!, label: 'Not plugged in' }]),
      ]}
      onChange={(id) => onChange(id || null)}
    />
  )
}

function System() {
  const { about, now: { audio }, changeAudio, options, access } = useData()
  const mac = about.platform === 'darwin'
  if (options?.systemAudio === false) {
    return <Setting id="system" off={mac ? 'Recording what the computer plays needs macOS 13 or newer. Update macOS to hear your game in clips.' : 'This computer cannot record what it plays.'} />
  }
  const { state, asking, request, openSettings } = access
  const blocked = mac && !!state && !allowed(state, 'screen')
  return (
    <Setting
      id="system"
      below={blocked ? (
        <Note tone="warn">
          macOS lets an app hear the computer only together with seeing the screen. Allow {about.name} to see the screen to have sound in your clips.
          <Button disabled={asking === 'screen'} onClick={() => (state.screen === 'denied' ? openSettings('screen') : void request('screen'))}>
            {state.screen === 'denied' ? 'Open System Settings' : 'Allow screen access'}
          </Button>
        </Note>
      ) : <Loudness channel="system" name="Computer" />}
    >
      <Switch label="Computer sound in clips" checked={!audio.system.muted} onChange={(on) => changeAudio('system', { muted: !on })} />
    </Setting>
  )
}

function SystemDevice() {
  const { now: { audio }, changeAudio, options } = useData()
  return (
    <Setting id="systemDevice">
      <Devices label="Listen to" value={audio.system.deviceId} devices={options?.audioOutputs ?? []} onChange={(deviceId) => changeAudio('system', { deviceId })} />
    </Setting>
  )
}

function SystemApps() {
  const { about, now: { audio }, changeAudio, options } = useData()
  const { apps } = audio.system
  const open = options?.audioApps ?? []
  if (options && !open.length && apps === null) {
    const needs = about.platform === 'darwin' ? 'macOS 13 or newer' : 'Windows 10 version 2004 or newer'
    return <Setting id="systemApps" off={`There is no program to choose. Recording single programs needs ${needs}, and at least one program that is open.`} />
  }
  const gone = (apps ?? []).filter((id) => !open.some((app) => app.id === id)).map((id) => ({ id, name: `${id.replace(/\.exe$/i, '')} (not open)` }))
  return (
    <Setting
      id="systemApps"
      below={apps !== null && (
        <div className="set-apps">
          {[...open, ...gone].map(({ id, name }) => (
            <Checkbox key={id} label={name} checked={apps.includes(id)} onChange={(on) => changeAudio('system', { apps: on ? [...apps, id] : apps.filter((other) => other !== id) })} />
          ))}
          <p className="set-soft">{apps.length ? 'Programs you open later are left out until you choose them here.' : <span className="set-warn">Nothing is chosen, so clips have no computer sound.</span>}</p>
        </div>
      )}
    >
      <Segmented
        label="Programs in clips" value={apps === null ? 'all' : 'some'} options={[{ value: 'all', label: 'Everything' }, { value: 'some', label: 'Choose' }]}
        // Starts with what is open, so nothing falls silent before a choice is made.
        onChange={(value) => changeAudio('system', { apps: value === 'all' ? null : (apps ?? open.map(({ id }) => id)) })}
      />
    </Setting>
  )
}

/** Null when the microphone can be used. */
function useMicProblem(): ReactNode {
  const { about, access: { state, asking, request, openSettings } } = useData()
  const { engine, settings } = useApp()
  if (state && !allowed(state, 'microphone')) {
    const windows = about.platform === 'win32'
    const ask = !windows && state.microphone === 'not_asked'
    return (
      <Note tone="warn">
        {ask ? `${about.name} has not been allowed to use your microphone yet. Until then, your voice is missing from clips.`
          : windows ? 'Windows is blocking the microphone. In its privacy settings, turn on microphone access and “Let desktop apps access your microphone”.'
          : `macOS is blocking the microphone. Turn on ${about.name} under Privacy & Security, Microphone.`}
        <Button disabled={asking === 'microphone'} onClick={() => (ask ? void request('microphone') : openSettings('microphone'))}>
          {ask ? 'Allow microphone' : windows ? 'Open Windows settings' : 'Open System Settings'}
        </Button>
      </Note>
    )
  }
  if (settings.setupComplete && engine.warnings.includes('mic_silent')) {
    return <Note tone="warn">Your microphone is on, but nothing has been heard from it. Check that it is plugged in and not muted on its own switch, or choose another one below.</Note>
  }
  return null
}

function Mic() {
  const { now: { audio }, changeAudio, access } = useData()
  const problem = useMicProblem()
  const usable = !access.state || allowed(access.state, 'microphone')
  return (
    <Setting id="mic" below={<>{problem}{usable && <Loudness channel="mic" name="Microphone" />}</>}>
      <Switch label="Microphone in clips" checked={usable && !audio.mic.muted} disabled={!usable} onChange={(on) => changeAudio('mic', { muted: !on })} />
    </Setting>
  )
}

function MicDevice() {
  const { now: { audio }, changeAudio, options } = useData()
  return (
    <Setting id="micDevice">
      <Devices label="Microphone" value={audio.mic.deviceId} devices={options?.microphones ?? []} onChange={(deviceId) => changeAudio('mic', { deviceId })} />
    </Setting>
  )
}

function Noise() {
  const { now: { audio }, changeAudio } = useData()
  return (
    <Setting id="noiseSuppression">
      <Switch label="Remove background noise" checked={audio.mic.noiseSuppression} onChange={(noiseSuppression) => changeAudio('mic', { noiseSuppression })} />
    </Setting>
  )
}

function Leveling() {
  const { now: { audio }, changeAudio } = useData()
  return (
    <Setting id="leveling">
      <Switch label="Even out my voice" checked={audio.mic.leveling} onChange={(leveling) => changeAudio('mic', { leveling })} />
    </Setting>
  )
}

function Gain() {
  const { now: { audio }, changeAudio } = useData()
  const { gainDb } = audio.mic
  return (
    <Setting id="gain">
      <div className="set-slider">
        <Slider label="Extra loudness in decibels" min={-20} max={30} value={gainDb} onChange={(value) => changeAudio('mic', { gainDb: value })} />
        <span className="set-value">{decibels(gainDb)}</span>
      </div>
    </Setting>
  )
}

/** The meter shows -60 to 0 dB, and the line moves on the same scale. */
const METER_FLOOR = -60
const GATE = { min: -70, max: -20, start: -45 }

function Gate() {
  const { now: { audio }, changeAudio } = useData()
  const { gateDb } = audio.mic
  // Turning it off and on again brings the same line back.
  const last = useRef(gateDb ?? GATE.start)
  useEffect(() => {
    if (gateDb !== null) last.current = gateDb
  }, [gateDb])
  return (
    <Setting
      id="gate"
      below={gateDb !== null && (
        <div className="set-gate">
          <div className="set-gate-meter">
            <Meter channel="mic" />
            <input
              type="range" aria-label="The microphone opens above" aria-valuetext={decibels(gateDb)} min={METER_FLOOR} max={0} value={Math.max(METER_FLOOR, gateDb)}
              onChange={(event) => changeAudio('mic', { gateDb: Math.min(GATE.max, Math.max(GATE.min, Number(event.target.value))) })}
            />
          </div>
          <span className="set-value">{decibels(gateDb)}</span>
          <p className="set-soft">Stay quiet and drag the line just above the level you see. Then talk: your voice should pass it easily.</p>
        </div>
      )}
    >
      <Switch label="Silence between words" checked={gateDb !== null} onChange={(on) => changeAudio('mic', { gateDb: on ? last.current : null })} />
    </Setting>
  )
}

function Delay() {
  const { now: { audio }, changeAudio } = useData()
  return (
    <Setting id="delay">
      <NumberField label="Delay" unit="ms" min={0} max={1000} step={10} value={audio.mic.delayMs} onChange={(delayMs) => changeAudio('mic', { delayMs })} />
    </Setting>
  )
}

function Tracks() {
  const { now: { settings }, change } = useData()
  return (
    <Setting id="separateTracks">
      <Switch label="Keep computer and microphone apart" checked={settings.separateTracks} onChange={(separateTracks) => change({ separateTracks })} />
    </Setting>
  )
}

export const SOUND = {
  system: System, systemDevice: SystemDevice, systemApps: SystemApps, mic: Mic, micDevice: MicDevice, noiseSuppression: Noise, leveling: Leveling,
  gain: Gain, gate: Gate, delay: Delay, separateTracks: Tracks,
}

export function SoundAside() {
  const { about } = useData()
  const { engine } = useApp()
  return (
    <Panel title="Getting it right">
      <ul className="set-legend">
        <li data-tone="low">Green is quiet to normal. Your game may stay here.</li>
        <li data-tone="good">Yellow is where your voice should land when you talk.</li>
        <li data-tone="high">Red is too loud and starts to crackle. Turn the volume down a little.</li>
      </ul>
      <p className="set-aside-text">
        {engine.state === 'ready'
          ? `Talk the way you do in a game and watch the bars. What you change here is only heard in clips and recordings.${about.platform === 'darwin' ? ' Clips have everything your Mac plays, whichever speakers you use.' : ''}`
          : 'The bars move once the recorder is running.'}
      </p>
    </Panel>
  )
}
